<script setup lang="ts">
/**
 * 盘点单列表（「库存管理」的「盘点单」页签）。**期初库存的唯一来源**——本项目不迁移外部进销存数据，
 * 上线那天仓里有多少货只能靠人工盘一次录进来；日常也用它处理盘盈盘亏。
 *
 * 状态流 DRAFT → POSTED / VOID。已过账的单不可改也不可删，
 * 错了只能再开一张反向盘点单——已影响库存的单据一律不物理删除。
 *
 * 页头、页签、「新建盘点单」按钮归父页面（StockView），这里只管筛选行 + 列表。
 * 筛选栏与库存台账、销售业务列表同一套：左边标签 +「＋ 添加筛选」（单据状态 / 盘点类型），右边搜索。
 * 单据的新建 / 编辑 / 查看都进盘点单页面 /stock/counts/:id（2026-09-25 替换原来的弹窗）。
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import Button from 'primevue/button'
import FilterBar from '../common/FilterBar.vue'
import SearchBox from '../common/SearchBox.vue'
import FilterMenu, { type FilterMenuField } from '../common/FilterMenu.vue'
import FilterTag from '../common/FilterTag.vue'
import Pagination from '../layout/Pagination.vue'
import {
  deleteStockCountOrder,
  getStockCountOrdersPaged,
  postStockCountOrder,
  voidStockCountOrder,
} from '../../services/stockCountService'
import { usePagedList } from '../../composables/usePagedList'
import { useDataSyncRefresh } from '../../composables/useDataSyncRefresh'
import { usePermissions } from '../../composables/usePermissions'
import { useAppToast } from '../../composables/useAppToast'
import { useConfirmDialog } from '../../composables/useConfirmDialog'
import { useCurrentWarehouse } from '../../composables/useCurrentWarehouse'
import { STOCK_COUNT_STATUS_LABEL, STOCK_COUNT_STATUS_TONE, STOCK_COUNT_TYPE_LABEL } from './stockCountLabels'
import type { StockCountFilters, StockCountOrder, StockCountStatus, StockCountType } from '../../types'

const router = useRouter()
const appToast = useAppToast()
const { confirmDanger } = useConfirmDialog()
const { canApproveCount } = usePermissions()

const busyId = ref(0)
/** 只列顶栏「当前仓库」的盘点单；仓库不放进 filters，免得被算成用户加的筛选 */
const { currentWarehouseId, ensureCurrentWarehouse } = useCurrentWarehouse()

const {
  rows: orders,
  total,
  page,
  pageSize,
  loading,
  filters,
  resultFrom,
  resultTo,
  hasFilters,
  reload,
  applyFilters,
  resetFilters,
  onPageChange,
  onPageSizeChange,
} = usePagedList<StockCountOrder, StockCountFilters>({
  defaultFilters: () => ({ search: '', status: undefined, countType: undefined }),
  defaultPageSize: 25,
  load: params => getStockCountOrdersPaged({ ...params, warehouseId: currentWarehouseId.value || undefined }),
})

/* ── 筛选：「＋ 添加筛选」的两个字段 ── */
const STATUS_OPTIONS: Array<{ label: string; value: StockCountStatus }> = [
  { label: '草稿', value: 'DRAFT' },
  { label: '已过账', value: 'POSTED' },
  { label: '已作废', value: 'VOID' },
]
const TYPE_OPTIONS: Array<{ label: string; value: StockCountType }> = [
  { label: '期初建账', value: 'OPENING' },
  { label: '日常盘点', value: 'ROUTINE' },
]
const filterFields = computed<FilterMenuField[]>(() => [
  { key: 'status', label: '单据状态', options: STATUS_OPTIONS, value: filters.value.status },
  { key: 'type', label: '盘点类型', options: TYPE_OPTIONS, value: filters.value.countType },
])
const statusLabel = computed(() => STATUS_OPTIONS.find(o => o.value === filters.value.status)?.label ?? '')
const typeLabel = computed(() => TYPE_OPTIONS.find(o => o.value === filters.value.countType)?.label ?? '')

function setStatus(status?: StockCountStatus) {
  filters.value.status = status
  void applyFilters()
}
function setCountType(countType?: StockCountType) {
  filters.value.countType = countType
  void applyFilters()
}
function onPickFilter(key: string, value: string) {
  if (key === 'status') setStatus(value as StockCountStatus)
  else setCountType(value as StockCountType)
}

const pageLoss = computed(
  () => orders.value.filter(o => o.status === 'POSTED').reduce((sum, o) => sum + o.lossQty, 0),
)

/** 本页盘亏交给父页面，显示在页头指标里（草稿总数由父页面自己查，页签徽标也要用） */
const emit = defineEmits<{ loss: [value: number] }>()
watch(pageLoss, loss => emit('loss', loss), { immediate: true })

function openOrder(order: StockCountOrder) {
  void router.push(`/stock/counts/${order.id}`)
}

/**
 * 过账前把影响讲清楚：盘点一旦过账就直接改库存，且不可撤销。
 * 确认框里列出行数与盈亏，比事后发现库存被改了要好。
 */
function confirmPost(order: StockCountOrder) {
  const net = order.gainQty + order.lossQty
  confirmDanger({
    header: '过账盘点单',
    message:
      `确认过账「${order.orderNo}」？\n\n`
      + `${order.itemCount} 行明细，盘盈 +${order.gainQty}、盘亏 ${order.lossQty}，净变动 ${net > 0 ? '+' : ''}${net}。\n`
      + '过账后直接影响库存，如需冲回本次差额，可在已过账单据内红冲。',
    acceptLabel: '确认过账',
    onAccept: async () => {
      busyId.value = order.id
      try {
        const result = await postStockCountOrder(order.id)
        appToast.success(
          '盘点已过账',
          `${result.postedLines} 行产生库存变动`
          + (result.skippedLines > 0 ? `，${result.skippedLines} 行无差异已跳过` : ''),
          3000,
        )
        await reload()
      } catch (err) {
        appToast.error('过账失败', err)
      } finally {
        busyId.value = 0
      }
    },
  })
}

function confirmVoid(order: StockCountOrder) {
  confirmDanger({
    header: '作废盘点单',
    message: `确认作废「${order.orderNo}」？草稿还没有影响库存，作废后不能再编辑或过账。`,
    acceptLabel: '作废',
    onAccept: async () => {
      try {
        await voidStockCountOrder(order.id)
        appToast.info('已作废', order.orderNo, 2000)
        await reload()
      } catch (err) {
        appToast.error('作废失败', err)
      }
    },
  })
}

function confirmDelete(order: StockCountOrder) {
  confirmDanger({
    message: `确认删除草稿「${order.orderNo}」？`,
    onAccept: async () => {
      try {
        await deleteStockCountOrder(order.id)
        appToast.info('已删除', order.orderNo, 2000)
        await reload()
      } catch (err) {
        appToast.error('删除失败', err)
      }
    },
  })
}

onMounted(async () => {
  await ensureCurrentWarehouse()
  await reload()
})
watch(currentWarehouseId, () => { void applyFilters() })
useDataSyncRefresh(['stock'], async () => { await reload({ silent: true }) })
</script>

<template>
  <div class="sk-pane">
    <FilterBar aria-label="搜索与筛选" :clearable="hasFilters" @clear="resetFilters">
      <FilterTag v-if="filters.status" label="状态" :value="statusLabel" @clear="setStatus(undefined)" />
      <FilterTag v-if="filters.countType" label="类型" :value="typeLabel" @clear="setCountType(undefined)" />
      <FilterMenu :fields="filterFields" @pick="onPickFilter" />
      <template #search>
        <SearchBox v-model="filters.search" placeholder="单号 / 备注" :debounce="300" @search="applyFilters" />
      </template>
    </FilterBar>

    <section class="sk-card">
      <header class="sk-card-head">
        <h2 class="sk-card-title">盘点单</h2>
        <span class="sk-count">
          第 <strong>{{ resultFrom }}–{{ resultTo }}</strong> 张 / 共 {{ total }} 张
        </span>
      </header>

      <div class="sk-scroll">
        <div v-if="loading" class="sk-empty">
          <FluentIcon name="sync" :size="24" class="spin" />
          <span>正在加载...</span>
        </div>

        <div v-else-if="orders.length === 0" class="sk-empty">
          <FluentIcon :name="hasFilters ? 'search' : 'clipboard-list'" :size="32" class="sk-empty-icon" />
          <strong>{{ hasFilters ? '没有符合条件的盘点单' : '暂无盘点单' }}</strong>
          <button v-if="hasFilters" type="button" class="sk-clear" @click="resetFilters">清除筛选</button>
        </div>

        <table v-else class="sk-table sc-table">
          <thead>
            <tr>
              <th style="width: 164px">单号</th>
              <th style="width: 100px">日期</th>
              <th style="width: 96px">类型</th>
              <th style="width: 100px">仓库</th>
              <th class="num" style="width: 64px">行数</th>
              <th class="num" style="width: 84px">盘盈</th>
              <th class="num" style="width: 84px">盘亏</th>
              <th class="ctr" style="width: 84px">状态</th>
              <th style="width: 90px">制单人</th>
              <th>备注</th>
              <th style="width: 174px">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="order in orders" :key="order.id"
              tabindex="0"
              class="is-row" :class="{ 'is-muted': order.status === 'VOID' }"
              @dblclick="openOrder(order)"
              @keydown.enter="openOrder(order)"
            >
              <td>
                <button type="button" class="sk-link tnum strong" @click="openOrder(order)">{{ order.orderNo }}</button>
              </td>
              <td class="tnum muted">{{ order.date }}</td>
              <td>
                <span class="pill pill--plain" :class="order.countType === 'OPENING' ? 'pill--draft' : 'pill--info'">
                  {{ STOCK_COUNT_TYPE_LABEL[order.countType] }}
                </span>
              </td>
              <td class="muted sc-clip" :title="order.warehouseName || undefined">{{ order.warehouseName }}</td>
              <td class="num">{{ order.itemCount }}</td>
              <td class="num" :class="order.gainQty > 0 ? 'is-in' : 'muted'">
                {{ order.gainQty > 0 ? `+${order.gainQty}` : '—' }}
              </td>
              <td class="num" :class="order.lossQty < 0 ? 'is-danger' : 'muted'">
                {{ order.lossQty < 0 ? order.lossQty : '—' }}
              </td>
              <td class="ctr">
                <span class="pill" :class="`pill--${STOCK_COUNT_STATUS_TONE[order.status]}`">
                  {{ order.reversedAt ? '已红冲' : STOCK_COUNT_STATUS_LABEL[order.status] }}
                </span>
              </td>
              <td class="muted sc-clip" :title="order.createdByName || undefined">{{ order.createdByName || '—' }}</td>
              <td class="muted sk-remark" :title="order.remark || undefined">{{ order.remark || '—' }}</td>
              <td>
                <div class="sk-row-actions">
                  <Button text size="small" @click.stop="openOrder(order)">
                    <span>{{ order.status === 'DRAFT' ? '编辑' : '查看' }}</span>
                  </Button>
                  <Button
                    v-if="order.status === 'DRAFT'"
                    text size="small"
                    :disabled="!canApproveCount || busyId === order.id || order.itemCount === 0"
                    :title="canApproveCount ? '过账后直接影响库存' : '需要「审核盘点单」权限'"
                    @click.stop="confirmPost(order)"
                  >
                    <FluentIcon v-if="busyId === order.id" name="sync" :size="13" class="spin" />
                    <span>过账</span>
                  </Button>
                  <Button
                    v-if="order.status === 'DRAFT'"
                    text size="small" severity="danger"
                    @click.stop="order.itemCount > 0 ? confirmVoid(order) : confirmDelete(order)"
                  >
                    <span>{{ order.itemCount > 0 ? '作废' : '删除' }}</span>
                  </Button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <Pagination
        class="sc-pagination"
        :total="total" :page="page" :page-size="pageSize"
        @change="onPageChange" @update:page-size="onPageSizeChange"
      />
    </section>
  </div>
</template>

<style scoped src="./stock-page.css"></style>
<style scoped>
.sk-pane { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 12px; }
.sk-empty-icon { color: var(--fui-text-disabled); }
.sc-table { min-width: 1160px; table-layout: fixed; }
.sc-table thead th:first-child,
.sc-table tbody td:first-child { padding-left: 16px; }
.sc-table thead th:last-child,
.sc-table tbody td:last-child { padding-right: 16px; }
.sc-table tbody td { white-space: nowrap; overflow: hidden; }
.sc-table tbody tr:last-child td { border-bottom: none; }
.sc-table tbody tr.is-muted td,
.sc-table tbody tr.is-muted .strong,
.sc-table tbody tr.is-muted .is-in { color: var(--fui-text-3); font-weight: 400; }
.sc-table tbody tr.is-muted .sk-link { color: var(--fui-text-2); font-weight: 500; }
.sc-table .pill { border: none; }
.sc-clip { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sk-remark { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sk-row-actions { display: flex; align-items: center; gap: 2px; }
.sk-row-actions :deep(.p-button) { height: 26px; padding: 0 6px; font-size: var(--fui-fs-sm); }
.sk-card > .pg-bar.sc-pagination { padding: 6px 16px; }
</style>
