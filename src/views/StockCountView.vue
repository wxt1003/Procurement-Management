<script setup lang="ts">
/**
 * 盘点单列表。**期初库存的唯一来源**——本项目不迁移外部进销存数据，
 * 上线那天仓里有多少货只能靠人工盘一次录进来；日常也用它处理盘盈盘亏。
 *
 * 状态流 DRAFT → POSTED / VOID。已过账的单不可改也不可删，
 * 错了只能再开一张反向盘点单——已影响库存的单据一律不物理删除。
 */
import { computed, onMounted, ref } from 'vue'
import Button from 'primevue/button'
import Select from 'primevue/select'
import SearchBox from '../components/common/SearchBox.vue'
import Pagination from '../components/layout/Pagination.vue'
import StockCountFormModal from '../components/stock/StockCountFormModal.vue'
import {
  deleteStockCountOrder,
  getStockCountOrder,
  getStockCountOrdersPaged,
  postStockCountOrder,
  voidStockCountOrder,
} from '../services/stockCountService'
import { usePagedList } from '../composables/usePagedList'
import { useDataSyncRefresh } from '../composables/useDataSyncRefresh'
import { usePermissions } from '../composables/usePermissions'
import { useAppToast } from '../composables/useAppToast'
import { useConfirmDialog } from '../composables/useConfirmDialog'
import type { StockCountFilters, StockCountOrder, StockCountStatus } from '../types'

const appToast = useAppToast()
const { confirmDanger } = useConfirmDialog()
const { canApproveCount } = usePermissions()

const modalVisible = ref(false)
const editingOrder = ref<StockCountOrder | null>(null)
const busyId = ref(0)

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
  defaultPageSize: 30,
  load: params => getStockCountOrdersPaged(params),
})

const statusOptions = [
  { label: '全部状态', value: undefined as StockCountStatus | undefined },
  { label: '草稿', value: 'DRAFT' as const },
  { label: '已过账', value: 'POSTED' as const },
  { label: '已作废', value: 'VOID' as const },
]

const typeOptions = [
  { label: '全部类型', value: undefined },
  { label: '期初建账', value: 'OPENING' as const },
  { label: '日常盘点', value: 'ROUTINE' as const },
]

const STATUS_LABEL: Record<StockCountStatus, string> = {
  DRAFT: '草稿', POSTED: '已过账', VOID: '已作废',
}
const STATUS_TONE: Record<StockCountStatus, string> = {
  DRAFT: 'draft', POSTED: 'done', VOID: 'reject',
}

const draftCount = computed(() => orders.value.filter(o => o.status === 'DRAFT').length)
const monthLoss = computed(
  () => orders.value.filter(o => o.status === 'POSTED').reduce((sum, o) => sum + o.lossQty, 0),
)

function openCreate() {
  editingOrder.value = null
  modalVisible.value = true
}

async function openEdit(order: StockCountOrder) {
  if (order.status !== 'DRAFT') {
    // 已过账的单只读打开：看得到明细，但改不了
    editingOrder.value = await getStockCountOrder(order.id)
    modalVisible.value = true
    return
  }
  editingOrder.value = await getStockCountOrder(order.id)
  modalVisible.value = true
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
      + '过账后直接影响库存，且不可撤销——如需更正只能再开一张反向盘点单。',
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
    message: `确认作废「${order.orderNo}」？作废后不能再过账。`,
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

async function onSaved() {
  modalVisible.value = false
  await reload()
}

onMounted(() => reload())
useDataSyncRefresh(['stock'], async () => { await reload({ silent: true }) })
</script>

<template>
  <div class="fui-count-workspace">
    <header class="page-bar">
      <div class="page-heading">
        <h1>盘点单</h1>
        <p class="heading-desc">期初建账与日常盘盈盘亏 · 过账后直接影响库存</p>
      </div>
      <div class="stat-chips">
        <div class="stat-chip">
          <span class="stat-label">本页草稿</span>
          <span class="stat-value tnum">{{ draftCount }}</span>
        </div>
        <div class="stat-chip">
          <span class="stat-label">本页盘亏</span>
          <span class="stat-value tnum" :class="{ 'is-danger': monthLoss < 0 }">{{ monthLoss }}</span>
        </div>
      </div>
    </header>

    <div class="fui-toolbar-row">
      <section class="fui-filter-card">
        <SearchBox v-model="filters.search" placeholder="搜索单号..." :debounce="300" @search="applyFilters" />
        <Select
          v-model="filters.status" :options="statusOptions"
          option-label="label" option-value="value"
          placeholder="全部状态" class="fui-narrow-select" @change="applyFilters"
        />
        <Select
          v-model="filters.countType" :options="typeOptions"
          option-label="label" option-value="value"
          placeholder="全部类型" class="fui-narrow-select" @change="applyFilters"
        />
        <button v-if="hasFilters" type="button" class="clear-filter-btn" @click="resetFilters">
          <FluentIcon name="filter-dismiss" :size="13" />
          <span>重置筛选</span>
        </button>
      </section>

      <section class="fui-action-card">
        <Button size="small" severity="secondary" outlined @click="$router.push('/stock')">
          <FluentIcon name="box" :size="14" />
          <span>库存台账</span>
        </Button>
        <Button size="small" class="fui-btn-primary" @click="openCreate">
          <FluentIcon name="add" :size="14" />
          <span>新建盘点单</span>
        </Button>
      </section>
    </div>

    <section class="fui-list-card">
      <header class="fui-list-header">
        <div>
          <h2 class="fui-header-title">盘点单列表</h2>
          <p class="fui-header-subtitle">点击行查看明细 · 已过账的单只读</p>
        </div>
        <span class="fui-count-display">
          显示 <strong>{{ resultFrom }} - {{ resultTo }}</strong> / {{ total }} 张
        </span>
      </header>

      <div class="fui-table-scroll">
        <div v-if="loading" class="fui-empty-state">
          <FluentIcon name="sync" :size="24" class="spin" />
          <span>正在加载...</span>
        </div>

        <div v-else-if="orders.length === 0" class="fui-empty-state">
          <FluentIcon name="clipboard-list" :size="32" />
          <strong>暂无盘点单</strong>
          <span>期初库存要靠盘点建账录入，先开一张</span>
          <Button size="small" class="fui-btn-primary mt-2" @click="openCreate">
            <FluentIcon name="add" :size="14" />
            <span>新建盘点单</span>
          </Button>
        </div>

        <table v-else class="fui-count-table">
          <thead>
            <tr>
              <th style="width: 170px">单号</th>
              <th style="width: 100px">日期</th>
              <th style="width: 100px">类型</th>
              <th style="width: 110px">仓库</th>
              <th class="num" style="width: 70px">行数</th>
              <th class="num" style="width: 90px">盘盈</th>
              <th class="num" style="width: 90px">盘亏</th>
              <th class="ctr" style="width: 90px">状态</th>
              <th style="width: 100px">制单人</th>
              <th class="ctr" style="width: 210px">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="order in orders" :key="order.id" @dblclick="openEdit(order)">
              <td class="strong tnum">{{ order.orderNo }}</td>
              <td class="tnum muted">{{ order.date }}</td>
              <td>
                <span class="pill" :class="order.countType === 'OPENING' ? 'pill--draft' : 'pill--info'">
                  {{ order.countType === 'OPENING' ? '期初建账' : '日常盘点' }}
                </span>
              </td>
              <td class="muted">{{ order.warehouseName }}</td>
              <td class="num">{{ order.itemCount }}</td>
              <td class="num" :class="{ 'is-in': order.gainQty > 0, muted: order.gainQty === 0 }">
                {{ order.gainQty > 0 ? `+${order.gainQty}` : 0 }}
              </td>
              <td class="num" :class="{ 'is-out': order.lossQty < 0, muted: order.lossQty === 0 }">
                {{ order.lossQty }}
              </td>
              <td class="ctr">
                <span class="pill" :class="`pill--${STATUS_TONE[order.status]}`">
                  {{ STATUS_LABEL[order.status] }}
                </span>
              </td>
              <td class="muted">{{ order.createdByName || '—' }}</td>
              <td class="ctr">
                <div class="fui-row-actions">
                  <Button text size="small" @click.stop="openEdit(order)">
                    <FluentIcon :name="order.status === 'DRAFT' ? 'edit' : 'eye'" :size="13" />
                    <span>{{ order.status === 'DRAFT' ? '编辑' : '查看' }}</span>
                  </Button>
                  <Button
                    v-if="order.status === 'DRAFT'"
                    text size="small"
                    :disabled="!canApproveCount || busyId === order.id || order.itemCount === 0"
                    :title="canApproveCount ? '过账后直接影响库存' : '需要「审核盘点单」权限'"
                    @click.stop="confirmPost(order)"
                  >
                    <FluentIcon :name="busyId === order.id ? 'sync' : 'checkmark'" :size="13" :class="{ spin: busyId === order.id }" />
                    <span>过账</span>
                  </Button>
                  <Button
                    v-if="order.status === 'DRAFT'"
                    text size="small" severity="danger"
                    @click.stop="order.itemCount > 0 ? confirmVoid(order) : confirmDelete(order)"
                  >
                    <FluentIcon :name="order.itemCount > 0 ? 'dismiss' : 'delete'" :size="13" />
                    <span>{{ order.itemCount > 0 ? '作废' : '删除' }}</span>
                  </Button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <footer class="fui-pagination-wrap">
        <Pagination
          :total="total" :page="page" :page-size="pageSize"
          @change="onPageChange" @update:page-size="onPageSizeChange"
        />
      </footer>
    </section>
  </div>

  <StockCountFormModal
    :visible="modalVisible"
    :editing="editingOrder"
    @saved="onSaved"
    @close="modalVisible = false"
  />
</template>

<style scoped>
.fui-count-workspace {
  flex: 1; min-height: 0;
  display: flex; flex-direction: column; gap: 14px;
  padding: 0 20px 24px; overflow: hidden;
  background-color: var(--bg-app, #F8F8F8);
  color: var(--fui-text-2);
  font-family: var(--fui-font-base);
  -webkit-font-smoothing: antialiased;
}

.page-bar {
  min-height: 52px; margin: 0 -20px; padding: 0 20px;
  background-color: var(--fui-neutral-bg-1);
  border-bottom: 1px solid var(--fui-stroke-2);
  display: flex; align-items: center; justify-content: space-between; gap: 16px;
  flex: 0 0 auto;
}
.page-heading { display: flex; flex-direction: column; justify-content: center; gap: 2px; }
.page-heading h1 {
  margin: 0; font-size: 16px; font-weight: 600; color: var(--fui-text-1);
  line-height: 1.25; letter-spacing: -0.2px; white-space: nowrap;
}
.heading-desc { margin: 0; font-size: 11.5px; color: var(--fui-text-3); white-space: nowrap; }

.stat-chips {
  flex: 1 1 auto; display: flex; align-items: center; gap: 18px;
  padding-left: 20px; margin-left: 4px;
  border-left: 1px solid var(--fui-stroke-2);
  font-size: 12.5px; overflow: hidden; min-width: 0;
}
.stat-chip { display: flex; align-items: baseline; gap: 4px; white-space: nowrap; }
.stat-label { font-size: 11.5px; font-weight: 500; color: var(--fui-text-3); }
.stat-value {
  font-family: var(--fui-font-number); font-variant-numeric: tabular-nums;
  font-size: 13px; font-weight: 700; color: var(--fui-text-1);
}
.stat-value.is-danger { color: var(--fui-danger-fg); }
.tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }

.fui-toolbar-row { display: flex; align-items: center; gap: 12px; flex-shrink: 0; }
.fui-filter-card { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.fui-action-card { flex-shrink: 0; display: flex; align-items: center; gap: 8px; }
.fui-narrow-select { width: 140px; flex-shrink: 0; }

.clear-filter-btn {
  display: inline-flex; align-items: center; gap: 5px;
  border: none; background: transparent; padding: 4px 8px;
  border-radius: var(--fui-radius-md); font-family: inherit;
  font-size: 12px; color: var(--fui-brand); cursor: pointer; white-space: nowrap;
}
.clear-filter-btn:hover { background-color: var(--fui-brand-subtle); }

.fui-list-card {
  flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background-color: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-subtle);
}
.fui-list-header {
  display: flex; align-items: center; justify-content: space-between; gap: 16px;
  padding: 10px 16px; border-bottom: 1px solid var(--fui-stroke-2);
  background-color: var(--fui-neutral-bg-2); flex-shrink: 0;
}
.fui-header-title { margin: 0; color: var(--fui-text-1); font-size: 13px; font-weight: 600; line-height: 18px; }
.fui-header-subtitle { margin: 0; color: var(--fui-text-3); font-size: 11px; line-height: 14px; }
.fui-count-display {
  color: var(--fui-text-3); font-size: 12px;
  font-family: var(--fui-font-number); font-variant-numeric: tabular-nums;
}
.fui-count-display strong { color: var(--fui-text-1); font-weight: 600; }

.fui-table-scroll { flex: 1; min-height: 0; overflow: auto; }

.fui-count-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.fui-count-table thead th {
  position: sticky; top: 0; z-index: 2; padding: 7px 12px;
  background-color: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-3); font-size: 11px; font-weight: 600;
  text-align: left; white-space: nowrap;
}
.fui-count-table tbody td { padding: 6px 12px; border-bottom: 1px solid var(--fui-stroke-subtle); }
.fui-count-table tbody tr { cursor: pointer; transition: background-color 0.12s ease; }
.fui-count-table tbody tr:hover { background-color: var(--fui-neutral-hover); }
.fui-count-table .num, .fui-count-table th.num {
  text-align: right; font-family: var(--fui-font-number); font-variant-numeric: tabular-nums;
}
.fui-count-table .ctr, .fui-count-table th.ctr { text-align: center; }
.fui-count-table .muted { color: var(--fui-text-3); }
.fui-count-table .strong { font-weight: 600; color: var(--fui-text-1); }
.fui-count-table .is-in { color: var(--fui-success-fg); }
.fui-count-table .is-out { color: var(--fui-danger-fg); }

.fui-row-actions { display: flex; align-items: center; justify-content: center; gap: 2px; }
.fui-row-actions :deep(.p-button) { height: 26px; padding: 0 7px; font-size: 11px; }

.pill {
  display: inline-flex; align-items: center; height: 19px; padding: 0 8px;
  border-radius: var(--fui-radius-circular, 9999px);
  font-size: 11px; font-weight: 600; white-space: nowrap;
  border: 1px solid transparent;
}
.pill--draft { background: var(--fui-neutral-bg-3); color: var(--fui-text-3); border-color: var(--fui-stroke-2); }
.pill--done { background: var(--fui-success-bg); color: var(--fui-success-fg); border-color: var(--fui-success-stroke); }
.pill--info { background: var(--fui-info-bg); color: var(--fui-info-fg); border-color: var(--fui-info-stroke); }
.pill--reject { background: var(--fui-danger-bg); color: var(--fui-danger-fg); border-color: var(--fui-danger-stroke); }

.fui-empty-state {
  min-height: 260px; display: flex; flex-direction: column;
  align-items: center; justify-content: center; gap: 8px;
  color: var(--fui-text-3); font-size: 13px;
}
.fui-empty-state strong { color: var(--fui-text-1); font-size: 14px; }

.fui-pagination-wrap {
  border-top: 1px solid var(--fui-stroke-2);
  background-color: var(--fui-neutral-bg-2);
  padding: 6px 12px; display: flex; justify-content: flex-end;
}

.dark .page-bar,
.dark .fui-list-card,
.dark .fui-list-header,
.dark .fui-pagination-wrap { background-color: var(--fui-neutral-bg-2); border-color: var(--fui-stroke-2); }
.dark .fui-count-table thead th { background-color: var(--fui-neutral-bg-2); }

@media (max-width: 1050px) {
  .fui-count-workspace { overflow-y: auto; }
  .stat-chips { display: none; }
  .fui-list-card { min-height: 520px; }
}
</style>
