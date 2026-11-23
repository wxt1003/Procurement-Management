<script setup lang="ts">
/**
 * 调货开单追踪清单（2026-10-29）：销售单列表页横幅 / 页头入口点进来。
 *
 * 四个页签：超时未开单（默认）/ 追踪中 / 已开单（分页）/ 已忽略（分页）。
 * 只有「忽略」「恢复追踪」「不再提示（彻底隐藏）」操作（用户定，不做「去开单」）；
 * 已开单页签点击销售单号可直接跳转原单核对。
 */
import { computed, nextTick, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import Dialog from 'primevue/dialog'
import Button from 'primevue/button'
import Pagination from '../layout/Pagination.vue'
import { dismissTrack, getTrackPool, ignoreTrack, restoreTrack } from '../../services/salesService'
import { usePermissions } from '../../composables/usePermissions'
import { useAppToast } from '../../composables/useAppToast'
import { useSalesConfirm } from '../../composables/useSalesConfirm'
import { DF_CODE, useColorLabel } from '../../composables/useColorLabel'
import { LatestRequestGuard } from '../../utils/asyncCoordination'
import type { IconName } from '../common/icons'
import type { DirectTrackPool, DirectTrackRow, DirectTrackTab } from '../../types'

type PaginatedTab = 'matched' | 'ignored'

const props = defineProps<{ visible: boolean }>()
const emit = defineEmits<{ close: []; changed: [] }>()

const router = useRouter()
const { canCreateOutbound } = usePermissions()
const appToast = useAppToast()
const salesConfirm = useSalesConfirm()
const { colorLabel } = useColorLabel()

const tab = ref<DirectTrackTab>('due')
const pool = ref<DirectTrackPool | null>(null)
const loadedTab = ref<DirectTrackTab | null>(null)
const loading = ref(false)
const busyId = ref(0)
const pageSize = ref(25)
const pageByTab = ref<Record<PaginatedTab, number>>({ matched: 1, ignored: 1 })
const tabListRef = ref<HTMLElement | null>(null)
const scrollRef = ref<HTMLElement | null>(null)
const requests = new LatestRequestGuard()

const TABS: Array<{ value: DirectTrackTab; label: string; tone?: 'warn' | 'success' }> = [
  { value: 'due', label: '超时未开单', tone: 'warn' },
  { value: 'open', label: '追踪中' },
  { value: 'matched', label: '已开单', tone: 'success' },
  { value: 'ignored', label: '已忽略' },
]

const trackDays = computed(() => pool.value?.trackDays ?? 3)
const isPaginatedTab = computed(() => tab.value === 'matched' || tab.value === 'ignored')
const currentPage = computed(() => (tab.value === 'matched' || tab.value === 'ignored') ? pageByTab.value[tab.value] : 1)
const currentTotal = computed(() => pool.value?.counts[tab.value] ?? 0)
const showTable = computed(() => Boolean(pool.value && loadedTab.value === tab.value && pool.value.rows.length > 0))
const showInitialLoading = computed(() => loading.value && (!pool.value || loadedTab.value !== tab.value))
const showActionCol = computed(() => canCreateOutbound.value && tab.value !== 'matched')

const tabMetaText = computed(() => {
  if (tab.value === 'matched' || tab.value === 'ignored') return '近 30 天记录 · 按处理时间倒序'
  return '按入库时间从早到晚'
})

const footNote = computed(() => {
  if (tab.value === 'matched') return '近 30 天已自动匹配划掉的记录，点击单号可跳转核对原销售单。'
  if (tab.value === 'ignored') return '近 30 天手动忽略的记录，可恢复追踪或点「不再提示」彻底隐藏。'
  return '数量有差异（破损、多拿）或开在别的编号上不会自动匹配；确认已开单或无需开单，点「忽略」。'
})

const emptyState = computed<{ icon: IconName; tone: 'success' | 'neutral'; title: string; desc: string }>(() => {
  if (tab.value === 'due') {
    return {
      icon: 'checkmark-circle',
      tone: 'success',
      title: '超时记录已全部处理完',
      desc: `当前没有超过 ${trackDays.value} 天未开单的调货，列表页提醒横幅会自动消失。`,
    }
  }
  if (tab.value === 'open') {
    return {
      icon: 'clock',
      tone: 'neutral',
      title: '暂无追踪中的调货',
      desc: '审核入库时标记「追踪」且尚未满提醒天数的调货会显示在这里。',
    }
  }
  if (tab.value === 'matched') {
    return {
      icon: 'document-invoice',
      tone: 'neutral',
      title: '近 30 天暂无已开单记录',
      desc: '销售出库单过账后，编号与数量匹配成功的调货会自动划入此处。',
    }
  }
  return {
    icon: 'eye-off',
    tone: 'neutral',
    title: '近 30 天暂无已忽略记录',
    desc: '确认无需继续追踪而手动忽略的调货会保留在此，随时可以恢复。',
  }
})

async function load() {
  const targetTab = tab.value
  const reqId = requests.begin()
  loading.value = true
  try {
    const options = targetTab === 'matched' || targetTab === 'ignored'
      ? { page: pageByTab.value[targetTab], pageSize: pageSize.value }
      : undefined
    const result = await getTrackPool(targetTab, options)
    if (!requests.isCurrent(reqId)) return
    pool.value = result
    loadedTab.value = targetTab
    if (targetTab === 'matched' || targetTab === 'ignored') {
      pageByTab.value[targetTab] = result.page
    }
  } catch (err) {
    if (!requests.isCurrent(reqId)) return
    appToast.error('追踪清单加载失败', err)
  } finally {
    if (requests.isCurrent(reqId)) loading.value = false
  }
}

watch(() => props.visible, value => {
  if (!value) {
    requests.invalidate()
    return
  }
  tab.value = 'due'
  pageByTab.value = { matched: 1, ignored: 1 }
  loadedTab.value = null
  void load()
})

function pickTab(value: DirectTrackTab) {
  if (tab.value === value) return
  tab.value = value
  scrollRef.value?.scrollTo({ top: 0 })
  void load()
}

function onTabKeydown(event: KeyboardEvent) {
  const index = TABS.findIndex(item => item.value === tab.value)
  const last = TABS.length - 1
  let next = index
  if (event.key === 'ArrowRight') next = index >= last ? 0 : index + 1
  else if (event.key === 'ArrowLeft') next = index <= 0 ? last : index - 1
  else if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = last
  else return
  event.preventDefault()
  pickTab(TABS[next].value)
  void nextTick(() => tabListRef.value?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus())
}

function onPageChange(nextPage: number) {
  if (tab.value !== 'matched' && tab.value !== 'ignored') return
  pageByTab.value[tab.value] = nextPage
  scrollRef.value?.scrollTo({ top: 0 })
  void load()
}

function onPageSizeChange(nextSize: number) {
  pageSize.value = nextSize
  pageByTab.value = { matched: 1, ignored: 1 }
  // Pagination.vue 会在 update:pageSize 后紧接着触发 change(1)，由 onPageChange 发起单次请求
}

async function act(row: DirectTrackRow, action: 'ignore' | 'restore' | 'dismiss') {
  busyId.value = row.id
  try {
    if (action === 'ignore') await ignoreTrack(row.id)
    else if (action === 'restore') await restoreTrack(row.id)
    else await dismissTrack(row.id)
    const summary = action === 'ignore' ? '已忽略' : action === 'restore' ? '已恢复追踪' : '已设为不再提示'
    appToast.success(summary, `${row.code} × ${row.qty}${row.unit}`, 2000)
    await load()
    emit('changed')
  } catch (err) {
    const summary = action === 'ignore' ? '忽略失败' : action === 'restore' ? '恢复失败' : '操作失败'
    appToast.error(summary, err)
  } finally {
    busyId.value = 0
  }
}

function confirmDismiss(row: DirectTrackRow) {
  salesConfirm.ask({
    header: '不再提示这条记录？',
    tone: 'danger',
    body: `${row.code} × ${qtyText(row.qty)}${row.unit} 将从「已忽略」列表中彻底隐藏，之后不再显示，也无法再恢复追踪。`,
    note: '仅隐藏追踪记录，不影响对应的采购入库单、库存或销售单。',
    acceptLabel: '不再提示',
    rejectLabel: '取消',
    onAccept: () => act(row, 'dismiss'),
  })
}

function openMatchedOrder(row: DirectTrackRow) {
  if (!(row.matchedOrderId > 0)) return
  emit('close')
  void router.push(`/sales-orders/${row.matchedOrderId}`)
}

function isSevereDue(row: DirectTrackRow) {
  return row.ageDays >= Math.max(trackDays.value * 2, 7)
}

const md = (value: string) => value ? value.slice(5, 10) : '—'
const qtyText = (value: number) => value.toLocaleString('zh-CN')
</script>

<template>
  <Dialog
    :visible="visible"
    modal
    :draggable="false"
    :dismissable-mask="true"
    :style="{ width: '1080px', maxWidth: 'calc(100vw - 32px)', height: '640px', maxHeight: 'calc(100dvh - 32px)' }"
    :pt="{
      header: {
        style: {
          padding: '16px 20px 12px',
          borderBottom: '1px solid var(--fui-stroke-subtle)',
          alignItems: 'flex-start',
        },
      },
      content: {
        style: {
          display: 'flex',
          flexDirection: 'column',
          flex: '1',
          minHeight: '0',
          padding: '0',
          overflow: 'hidden',
        },
      },
    }"
    @update:visible="value => { if (!value) emit('close') }"
  >
    <template #header>
      <div class="tk-head">
        <span class="tk-head-badge" aria-hidden="true">
          <FluentIcon name="clipboard-list" :size="18" />
        </span>
        <div class="tk-head-main">
          <div class="tk-title-row">
            <h2 class="tk-title">调货开单追踪</h2>
            <span class="tk-rule-pill tnum">满 {{ trackDays }} 天提醒</span>
          </div>
          <p class="tk-desc">
            审核入库时标记「追踪」的调货，销售出库单过账后按编号与数量自动匹配划掉
          </p>
        </div>
      </div>
    </template>

    <!-- 页签导航栏 -->
    <div class="tk-tabs-bar">
      <div ref="tabListRef" class="tk-tabs" role="tablist" aria-label="追踪清单分类" @keydown="onTabKeydown">
        <button
          v-for="item in TABS"
          :key="item.value"
          type="button"
          role="tab"
          class="tk-tab"
          :class="{ on: tab === item.value }"
          :aria-selected="tab === item.value"
          :tabindex="tab === item.value ? 0 : -1"
          @click="pickTab(item.value)"
        >
          <span>{{ item.label }}</span>
          <span
            class="tk-tab-count tnum"
            :class="{
              'is-warn': item.tone === 'warn' && (pool?.counts.due ?? 0) > 0,
              'is-success': item.tone === 'success' && tab === item.value,
            }"
          >{{ pool?.counts[item.value] ?? 0 }}</span>
        </button>
      </div>

      <div class="tk-tabs-right">
        <span class="tk-tabs-meta">{{ tabMetaText }}</span>
        <button
          type="button"
          class="tk-refresh-btn"
          :disabled="loading"
          title="刷新当前列表"
          aria-label="刷新当前列表"
          @click="load()"
        >
          <FluentIcon name="arrow-clockwise" :size="14" :class="{ spin: loading }" />
        </button>
      </div>
    </div>

    <!-- 表格主体 -->
    <div ref="scrollRef" class="tk-scroll">
      <div v-if="showInitialLoading" class="tk-empty">
        <FluentIcon name="sync" :size="20" class="spin tk-spin-icon" />
        <span>正在加载追踪清单…</span>
      </div>

      <div v-else-if="!showTable" class="tk-empty">
        <span class="tk-empty-badge" :class="`is-${emptyState.tone}`">
          <FluentIcon :name="emptyState.icon" :size="20" />
        </span>
        <strong class="tk-empty-title">{{ emptyState.title }}</strong>
        <p class="tk-empty-desc">{{ emptyState.desc }}</p>
      </div>

      <table v-else class="tk-table" :class="{ 'is-loading': loading }">
        <colgroup>
          <col style="width: 84px">
          <col style="width: 176px">
          <col style="width: 82px">
          <col style="width: 96px">
          <col style="width: 128px">
          <col>
          <col v-if="tab === 'matched'" style="width: 224px">
          <col v-else-if="tab === 'ignored'" style="width: 152px">
          <col v-else style="width: 96px">
          <col v-if="showActionCol" :style="{ width: tab === 'ignored' ? '100px' : '88px' }">
        </colgroup>
        <thead>
          <tr>
            <th>入库日期</th>
            <th>编号 / 规格</th>
            <th class="ctr">色号</th>
            <th class="num">数量</th>
            <th>供货商</th>
            <th>送货地址</th>
            <th v-if="tab === 'matched'">匹配销售单</th>
            <th v-else-if="tab === 'ignored'">忽略信息</th>
            <th v-else class="ctr">已入库</th>
            <th v-if="showActionCol" class="ctr">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in pool!.rows" :key="row.id">
            <td class="tnum tk-date" :title="`入库时间：${row.pooledAt}`">{{ md(row.pooledAt) }}</td>

            <td>
              <div class="tk-goods" :title="row.spec ? `${row.code} · ${row.spec}` : row.code">
                <span class="tk-code tnum">{{ row.code }}</span>
                <span v-if="row.spec" class="tk-spec">{{ row.spec }}</span>
              </div>
            </td>

            <td class="ctr">
              <span class="tk-batch" :class="{ 'tk-batch--df': row.colorCode === DF_CODE }">
                {{ colorLabel(row.colorCode) }}
              </span>
            </td>

            <td class="num tnum">
              <span class="tk-qty">{{ qtyText(row.qty) }}</span>
              <span class="tk-unit">{{ row.unit }}</span>
            </td>

            <td class="tk-ellipsis tk-secondary" :title="row.supplierName || undefined">
              {{ row.supplierName || '—' }}
            </td>

            <td class="tk-ellipsis" :class="row.address ? 'tk-secondary' : 'tk-muted'" :title="row.address || undefined">
              {{ row.address || '—' }}
            </td>

            <!-- 已开单：可跳转原单 -->
            <td v-if="tab === 'matched'">
              <div class="tk-stack">
                <button
                  v-if="row.matchedOrderId > 0 && row.matchedOrderNo"
                  type="button"
                  class="tk-order-link tnum"
                  title="点击查看对应销售单"
                  @click="openMatchedOrder(row)"
                >
                  <span>{{ row.matchedOrderNo }}</span>
                  <FluentIcon name="arrow-up-right" :size="12" />
                </button>
                <span v-else class="tk-order-plain tnum">{{ row.matchedOrderNo || '已匹配' }}</span>
                <span class="tk-sub-meta tk-sub-meta--ok tnum" :title="`匹配时间：${row.matchedAt}`">
                  <i class="tk-dot tk-dot--ok" />
                  {{ md(row.matchedAt) }} 自动匹配
                </span>
              </div>
            </td>

            <!-- 已忽略：操作人与时间 -->
            <td v-else-if="tab === 'ignored'">
              <div class="tk-stack">
                <span class="tk-operator tk-ellipsis" :title="row.closedByName || undefined">
                  {{ row.closedByName || '手动忽略' }}
                </span>
                <span class="tk-sub-meta tnum" :title="`忽略时间：${row.closedAt}`">
                  {{ md(row.closedAt) }} 忽略
                </span>
              </div>
            </td>

            <!-- 超时未开单 / 追踪中：已入库天数 -->
            <td v-else class="ctr">
              <span
                v-if="row.due"
                class="tk-age-pill tnum"
                :class="isSevereDue(row) ? 'tk-age-pill--danger' : 'tk-age-pill--warn'"
                :title="`入库已满 ${row.ageDays} 天（超过 ${trackDays} 天提醒阈值）`"
              >
                {{ row.ageDays }} 天
              </span>
              <span
                v-else
                class="tk-age-pill tk-age-pill--open tnum"
                :title="`入库第 ${row.ageDays} 天，满 ${trackDays} 天未开单将提醒`"
              >
                {{ row.ageDays <= 0 ? '今天' : `${row.ageDays} 天` }}
              </span>
            </td>

            <!-- 操作列（已开单页签不显示） -->
            <td v-if="showActionCol" class="ctr">
              <div v-if="tab === 'ignored'" class="tk-icon-actions">
                <button
                  type="button"
                  class="tk-icon-btn"
                  v-tooltip.top="'恢复追踪'"
                  aria-label="恢复追踪"
                  :disabled="busyId === row.id"
                  @click="act(row, 'restore')"
                >
                  <FluentIcon name="arrow-undo" :size="16" />
                </button>
                <button
                  type="button"
                  class="tk-icon-btn tk-icon-btn--danger"
                  v-tooltip.top="'不再提示（彻底隐藏）'"
                  aria-label="不再提示"
                  :disabled="busyId === row.id"
                  @click="confirmDismiss(row)"
                >
                  <FluentIcon name="eye-off" :size="16" />
                </button>
              </div>
              <Button
                v-else
                size="small"
                severity="secondary"
                outlined
                class="tk-act-btn"
                :disabled="busyId === row.id"
                @click="act(row, 'ignore')"
              >
                忽略
              </Button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- 底部：已开单 / 已忽略带服务端分页，超时 / 追踪中显示说明与总数 -->
    <Pagination
      v-if="isPaginatedTab"
      class="tk-pagination"
      :total="currentTotal"
      :page="currentPage"
      :page-size="pageSize"
      @change="onPageChange"
      @update:page-size="onPageSizeChange"
    >
      <template #left>
        <span class="tk-foot-note">
          <FluentIcon name="info" :size="14" class="tk-foot-icon" />
          <span>{{ footNote }}</span>
        </span>
      </template>
    </Pagination>

    <footer v-else class="tk-foot-bar">
      <span class="tk-foot-note">
        <FluentIcon name="info" :size="14" class="tk-foot-icon" />
        <span>{{ footNote }}</span>
      </span>
      <span class="tk-foot-count tnum">共 <strong>{{ currentTotal }}</strong> 条</span>
    </footer>
  </Dialog>
</template>

<style scoped>
/* ── 弹窗页头 ── */
.tk-head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  min-width: 0;
}

.tk-head-badge {
  flex: none;
  width: 36px;
  height: 36px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--fui-radius-lg);
  background: var(--fui-brand-subtle);
  border: 1px solid var(--fui-brand-border);
  color: var(--fui-brand);
}

.tk-head-main {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.tk-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.tk-title {
  margin: 0;
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  line-height: 22px;
  color: var(--fui-text-1);
}

.tk-rule-pill {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 8px;
  border-radius: var(--fui-radius-full);
  background: var(--fui-neutral-bg-3);
  border: 1px solid var(--fui-stroke-2);
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  color: var(--fui-text-2);
  white-space: nowrap;
}

.tk-desc {
  margin: 0;
  font-size: var(--fui-fs-sm);
  line-height: 18px;
  color: var(--fui-text-3);
}

/* ── 页签导航栏 ── */
.tk-tabs-bar {
  flex-shrink: 0;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
  padding: 0 20px;
  background: var(--fui-neutral-bg-1);
  border-bottom: 1px solid var(--fui-stroke-2);
}

.tk-tabs {
  display: flex;
  align-items: flex-end;
  gap: 4px;
}

.tk-tab {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 40px;
  padding: 0 12px;
  border: none;
  border-radius: var(--fui-radius-md) var(--fui-radius-md) 0 0;
  background: transparent;
  font-family: inherit;
  font-size: var(--fui-fs-base);
  font-weight: 400;
  color: var(--fui-text-2);
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.tk-tab:hover {
  color: var(--fui-text-1);
  background: var(--fui-neutral-hover);
}

.tk-tab:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: -2px;
}

.tk-tab.on {
  color: var(--fui-text-1);
  font-weight: 600;
}

.tk-tab.on::after {
  content: '';
  position: absolute;
  left: 8px;
  right: 8px;
  bottom: -1px;
  height: 2px;
  border-radius: var(--fui-radius-sm);
  background: var(--fui-brand);
}

.tk-tab-count {
  min-width: 20px;
  height: 18px;
  padding: 0 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--fui-radius-full);
  background: var(--fui-neutral-bg-3);
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  line-height: 1;
}

.tk-tab.on .tk-tab-count {
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
}

.tk-tab-count.is-warn,
.tk-tab.on .tk-tab-count.is-warn {
  background: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
}

.tk-tab.on .tk-tab-count.is-success {
  background: var(--fui-success-bg);
  color: var(--fui-success-fg);
}

.tk-tabs-right {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-bottom: 8px;
}

.tk-tabs-meta {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  white-space: nowrap;
}

.tk-refresh-btn {
  width: 26px;
  height: 26px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-2);
  cursor: pointer;
  transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}

.tk-refresh-btn:hover:not(:disabled) {
  background: var(--fui-neutral-bg-2);
  border-color: var(--fui-stroke-1);
  color: var(--fui-text-1);
}

.tk-refresh-btn:disabled {
  color: var(--fui-text-disabled);
  cursor: default;
}

/* ── 表格主体 ── */
.tk-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  background: var(--fui-neutral-bg-1);
}

.tk-table {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
  font-size: var(--fui-fs-base);
}

.tk-table.is-loading tbody {
  opacity: 0.55;
  pointer-events: none;
  transition: opacity 0.12s ease;
}

.tk-table thead th {
  position: sticky;
  top: 0;
  z-index: 2;
  padding: 8px 12px;
  text-align: left;
  background: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-2);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  color: var(--fui-text-3);
  white-space: nowrap;
}

.tk-table thead th:first-child,
.tk-table tbody td:first-child {
  padding-left: 20px;
}

.tk-table thead th:last-child,
.tk-table tbody td:last-child {
  padding-right: 20px;
}

.tk-table tbody td {
  padding: 10px 12px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  vertical-align: middle;
  color: var(--fui-text-1);
}

.tk-table tbody tr {
  transition: background-color 0.12s ease;
}

.tk-table tbody tr:last-child td {
  border-bottom: none;
}

.tk-table tbody tr:hover td {
  background: var(--fui-neutral-hover);
}

.tk-table .num {
  text-align: right;
}

.tk-table .ctr {
  text-align: center;
}

.tnum {
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
}

.tk-date {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-2);
  white-space: nowrap;
}

.tk-goods {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.tk-code {
  font-size: var(--fui-fs-base);
  font-weight: 600;
  line-height: 18px;
  color: var(--fui-text-1);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tk-spec {
  font-size: var(--fui-fs-xs);
  line-height: 15px;
  color: var(--fui-text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 色号徽标：对齐库存台账 .batch / .batch--df */
.tk-batch {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  max-width: 100%;
  height: 20px;
  padding: 0 6px;
  border-radius: var(--fui-radius-md);
  border: 1px solid var(--fui-brand-border);
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tk-batch--df {
  border-color: var(--fui-stroke-2);
  background: var(--fui-neutral-bg-3);
  color: var(--fui-text-3);
}

.tk-qty {
  font-size: var(--fui-fs-base);
  font-weight: 600;
  color: var(--fui-text-1);
}

.tk-unit {
  margin-left: 2px;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.tk-ellipsis {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tk-secondary {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-2);
}

.tk-muted {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}

/* ── 状态 / 匹配 / 忽略列 ── */
.tk-stack {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.tk-order-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  padding: 0;
  border: none;
  background: transparent;
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  color: var(--fui-brand);
  cursor: pointer;
  text-align: left;
  white-space: nowrap;
}

.tk-order-link span {
  overflow: hidden;
  text-overflow: ellipsis;
}

.tk-order-link:hover {
  color: var(--fui-brand-hover);
  text-decoration: underline;
  text-underline-offset: 2px;
}

.tk-order-plain {
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  color: var(--fui-text-1);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tk-operator {
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  color: var(--fui-text-2);
}

.tk-sub-meta {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  white-space: nowrap;
}

.tk-sub-meta--ok {
  color: var(--fui-success-fg);
}

.tk-dot {
  width: 6px;
  height: 6px;
  border-radius: var(--fui-radius-full);
  flex-shrink: 0;
}

.tk-dot--ok {
  background: var(--fui-success-fg);
}

.tk-age-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 22px;
  padding: 0 8px;
  border-radius: var(--fui-radius-full);
  border: 1px solid transparent;
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  white-space: nowrap;
}

.tk-age-pill--warn {
  background: var(--fui-warning-bg);
  border-color: var(--fui-warning-stroke);
  color: var(--fui-warning-fg);
}

.tk-age-pill--danger {
  background: var(--fui-danger-bg);
  border-color: var(--fui-danger-stroke);
  color: var(--fui-danger-fg);
}

.tk-age-pill--open {
  background: var(--fui-neutral-bg-3);
  border-color: var(--fui-stroke-2);
  color: var(--fui-text-2);
  font-weight: 500;
}

.tk-act-btn {
  gap: 4px;
}

.tk-icon-actions {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
}

.tk-icon-btn {
  width: 28px;
  height: 28px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-2);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}

.tk-icon-btn:hover:not(:disabled) {
  background: var(--fui-neutral-bg-3);
  color: var(--fui-text-1);
}

.tk-icon-btn--danger:hover:not(:disabled) {
  background: var(--fui-danger-bg);
  border-color: var(--fui-danger-stroke);
  color: var(--fui-danger-fg);
}

.tk-icon-btn:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: -2px;
}

.tk-icon-btn:disabled {
  color: var(--fui-text-disabled);
  cursor: default;
}

/* ── 空状态 / 加载态 ── */
.tk-empty {
  height: 100%;
  min-height: 240px;
  padding: 24px 20px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  text-align: center;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}

.tk-spin-icon {
  color: var(--fui-brand);
}

.tk-empty-badge {
  width: 40px;
  height: 40px;
  margin-bottom: 4px;
  border-radius: var(--fui-radius-full);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-2);
  color: var(--fui-text-3);
}

.tk-empty-badge.is-success {
  background: var(--fui-success-bg);
  border-color: var(--fui-success-stroke);
  color: var(--fui-success-fg);
}

.tk-empty-title {
  font-size: var(--fui-fs-md);
  font-weight: 600;
  color: var(--fui-text-1);
}

.tk-empty-desc {
  margin: 0;
  max-width: 420px;
  font-size: var(--fui-fs-sm);
  line-height: 18px;
  color: var(--fui-text-3);
}

/* ── 底部栏与分页 ── */
.tk-pagination {
  padding: 8px 20px;
}

.tk-foot-bar {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 38px;
  padding: 8px 20px;
  background: var(--fui-table-footer-bg);
  border-top: 1px solid var(--fui-stroke-2);
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}

.tk-foot-note {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  min-width: 0;
}

.tk-foot-icon {
  flex-shrink: 0;
  color: var(--fui-text-3);
}

.tk-foot-count {
  flex-shrink: 0;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  white-space: nowrap;
}

.tk-foot-count strong {
  font-weight: 600;
  color: var(--fui-text-1);
}

@media (max-width: 760px) {
  .tk-tabs-meta {
    display: none;
  }
}
</style>
