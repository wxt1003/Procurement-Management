<script setup lang="ts">
/**
 * 费用分摊的历史记录（原型 specs/002-inventory/prototypes/freight-allocation-history.html，2026-10-14 用户确认；
 * 样式按 FreightAllocationDialog.html 改，颜色用系统主题 token）。
 * 挂在费用分摊弹窗里：左边票据列表（搜编号 / 供货商 / 入库单 / 备注，按状态筛），右边是一条记录的凭证抬头 + 明细。
 *
 * · 数字是采用时的计算结果，只读；备注随时能改
 * · 状态由后端按「挂上入库单的行数」现算：未入库 / 部分入库 / 已入库
 * · 一行都没入库的才能删（行内二次确认）
 * · 点入库单号高亮同一张单的编号，旁边的箭头打开入库单
 *
 * 根节点是 display: contents：侧栏和明细直接当弹窗 .fa-body 网格的两列，
 * 这样切到历史时侧栏能从 272px 平滑加宽到 316px（过渡写在弹窗里）。
 */
import { computed, onMounted, ref, watch } from 'vue'
import { FREIGHT_BASIS_LABELS } from '../../domain/freightAllocation'
import {
  deleteFreightAllocation,
  getFreightAllocation,
  getFreightAllocations,
  updateFreightAllocationNote,
} from '../../services/stockInboundService'
import { useAppToast } from '../../composables/useAppToast'
import { formatMoney } from '../../utils/money'
import type { FreightAllocation, FreightAllocationStatus, FreightAllocationSummary } from '../../types'

const emit = defineEmits<{
  /** 打开入库单：弹窗要先关掉再跳页，交给页面处理 */
  openOrder: [orderId: number]
  /** 记录条数变了（加载完、删了一条），页头的计数跟着变 */
  count: [total: number]
}>()

const appToast = useAppToast()

const STATUS_LABEL: Record<FreightAllocationStatus, string> = { pending: '未入库', partial: '部分入库', done: '已入库' }
const FILTERS: Array<FreightAllocationStatus | 'all'> = ['all', 'pending', 'partial', 'done']

const list = ref<FreightAllocationSummary[]>([])
const loading = ref(false)
const search = ref('')
const status = ref<FreightAllocationStatus | 'all'>('all')
const selectedId = ref<number | null>(null)
const detail = ref<FreightAllocation | null>(null)
const note = ref('')
const noteSaved = ref(false)
/** 高亮的入库单（点入库单号切换） */
const highlightOrder = ref(0)
/** 删除要再点一次「确认删除」 */
const confirmingDelete = ref(false)

/** 状态计数按全部记录算，不跟着状态筛选变 */
const counts = computed(() => {
  const result: Record<FreightAllocationStatus | 'all', number> = { all: list.value.length, pending: 0, partial: 0, done: 0 }
  for (const item of list.value) result[item.status] += 1
  return result
})
const visible = computed(() => status.value === 'all' ? list.value : list.value.filter(item => item.status === status.value))

async function load() {
  loading.value = true
  try {
    list.value = await getFreightAllocations({ search: search.value.trim() || undefined })
    if (!search.value.trim()) emit('count', list.value.length)
  } catch (err) {
    appToast.error('历史记录加载失败', err)
    list.value = []
  } finally {
    loading.value = false
  }
  if (!visible.value.some(item => item.id === selectedId.value)) selectedId.value = visible.value[0]?.id ?? null
}

let searchTimer: ReturnType<typeof setTimeout> | undefined
watch(search, () => {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => { void load() }, 300)
})
watch(status, () => {
  if (!visible.value.some(item => item.id === selectedId.value)) selectedId.value = visible.value[0]?.id ?? null
})
watch(selectedId, async id => {
  noteSaved.value = false
  highlightOrder.value = 0
  confirmingDelete.value = false
  if (!id) {
    detail.value = null
    return
  }
  try {
    const record = await getFreightAllocation(id)
    if (selectedId.value !== id) return
    detail.value = record
    note.value = record.note
  } catch (err) {
    appToast.error('记录加载失败', err)
  }
})
onMounted(load)

let savedTimer: ReturnType<typeof setTimeout> | undefined
async function saveNote() {
  const record = detail.value
  if (!record || note.value.trim() === record.note) return
  try {
    const next = await updateFreightAllocationNote(record.id, note.value)
    detail.value = next
    note.value = next.note
    const item = list.value.find(entry => entry.id === next.id)
    if (item) item.note = next.note
    noteSaved.value = true
    clearTimeout(savedTimer)
    savedTimer = setTimeout(() => { noteSaved.value = false }, 1800)
  } catch (err) {
    appToast.error('备注保存失败', err)
  }
}

async function remove() {
  const record = detail.value
  if (!record) return
  try {
    await deleteFreightAllocation(record.id)
    list.value = list.value.filter(item => item.id !== record.id)
    emit('count', list.value.length)
    selectedId.value = visible.value[0]?.id ?? null
    appToast.success('已删除', '只删了记录，已经填进卡片的单价不受影响', 2500)
  } catch (err) {
    appToast.error('删除失败', err)
  } finally {
    confirmingDelete.value = false
  }
}

function toggleHighlight(orderId: number) {
  highlightOrder.value = highlightOrder.value === orderId ? 0 : orderId
}

const multiSupplier = computed(() => new Set(detail.value?.lines.map(line => line.supplierName) ?? []).size > 1)
const orders = computed(() => {
  const map = new Map<number, string>()
  for (const line of detail.value?.lines ?? []) if (line.inboundOrderId) map.set(line.inboundOrderId, line.inboundOrderNo)
  return [...map].map(([id, orderNo]) => ({ id, orderNo }))
})
const progress = computed(() => detail.value && detail.value.lineCount
  ? Math.round(detail.value.inboundLineCount / detail.value.lineCount * 100)
  : 0)
const feeText = computed(() => detail.value?.fees.length
  ? detail.value.fees.map(fee => `${fee.name} ${fix(fee.amount)}`).join(' · ')
  : '无公共费用')
const totalKg = computed(() => (detail.value?.lines ?? []).reduce((sum, line) => sum + (line.weightKg ?? 0), 0))

const yuan = (value: number) => `¥${formatMoney(value)}`
const fix = (value: number) => value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const signed = (value: number) => `${value > 0 ? '+' : '−'}${fix(Math.abs(value))}`
const basisText = (item: FreightAllocationSummary) => item.pool > 0 ? `按${FREIGHT_BASIS_LABELS[item.basis]}` : '仅单独费用'
</script>

<template>
  <div class="fh">
    <aside class="fh-side">
      <div class="fh-filter">
        <div class="fh-search">
          <FluentIcon name="search" :size="14" class="fh-search-icon" />
          <input v-model="search" class="fh-in" placeholder="搜编号、供货商、入库单、备注…" aria-label="搜索分摊记录">
          <button v-if="search" type="button" class="fh-search-clear" title="清空搜索" @click="search = ''">
            <FluentIcon name="dismiss" :size="12" />
          </button>
        </div>
        <div class="fh-tabs" role="tablist" aria-label="按状态筛选">
          <button
            v-for="item in FILTERS" :key="item" type="button" role="tab"
            :aria-selected="status === item" :class="{ on: status === item }" @click="status = item"
          >
            <span>{{ item === 'all' ? '全部' : STATUS_LABEL[item] }}</span>
            <span class="tnum">{{ counts[item] }}</span>
          </button>
        </div>
      </div>

      <div class="fh-list">
        <div v-if="loading && !list.length" class="fh-empty">正在加载...</div>
        <div v-else-if="!visible.length" class="fh-empty">{{ search || status !== 'all' ? '没有匹配的分摊记录' : '还没有分摊记录' }}</div>
        <button
          v-for="item in visible" :key="item.id" type="button" class="fh-item"
          :class="[`is-${item.status}`, { on: item.id === selectedId }]" @click="selectedId = item.id"
        >
          <span class="fh-item-r1">
            <span class="tnum">{{ item.createdAt.slice(5, 16) }}</span>
            <span v-if="item.createdByName">· {{ item.createdByName }}</span>
            <span class="fh-chip fh-item-chip" :class="item.status">{{ STATUS_LABEL[item.status] }}</span>
          </span>
          <span class="fh-item-r2">
            <span class="fh-item-sup" :title="item.suppliers.join(' + ')">{{ item.suppliers.join(' + ') || '—' }}</span>
            <span class="fh-item-amt tnum">{{ yuan(item.total) }}</span>
          </span>
          <span class="fh-item-r3 tnum">
            {{ item.lineCount }} 个编号（{{ item.inboundLineCount }}/{{ item.lineCount }} 入库）· {{ basisText(item) }}
          </span>
          <span v-if="item.note" class="fh-item-note">
            <FluentIcon name="note" :size="12" />
            <span>{{ item.note }}</span>
          </span>
        </button>
      </div>
    </aside>

    <section class="fh-main">
      <div v-if="!detail" class="fh-empty fh-empty-main">
        {{ list.length ? '选一条记录查看' : '还没有分摊记录。算完点「采用」就会存一条。' }}
      </div>
      <template v-else>
        <!-- 凭证抬头：标题行 + 四格指标 + 备注条连成一块 -->
        <div class="fh-voucher">
          <div class="fh-v-top">
            <b class="tnum">分摊单 #{{ detail.id }} · {{ detail.createdAt.slice(0, 16) }}</b>
            <span class="muted fh-xs">{{ detail.createdByName || '—' }} 采用</span>
            <span class="fh-chip" :class="detail.status">{{ STATUS_LABEL[detail.status] }}</span>
            <span class="fh-prog" :title="`已审核入库 ${detail.inboundLineCount} 个编号，共 ${detail.lineCount} 个编号`">
              <span class="fh-prog-bar"><span class="fh-prog-fill" :class="{ done: detail.status === 'done' }" :style="{ width: `${progress}%` }" /></span>
              <span class="tnum">{{ detail.inboundLineCount }}/{{ detail.lineCount }} 已入库</span>
            </span>
            <span class="grow" />
            <template v-if="detail.inboundLineCount === 0">
              <template v-if="confirmingDelete">
                <span class="fh-xs is-warn">只删记录，不影响已填的单价？</span>
                <button type="button" class="fh-btn is-danger-solid" @click="remove">确认删除</button>
                <button type="button" class="fh-btn is-text" @click="confirmingDelete = false">取消</button>
              </template>
              <button v-else type="button" class="fh-btn is-danger" @click="confirmingDelete = true">删除这条记录</button>
            </template>
            <span v-else class="muted fh-xs fh-lock" title="已有货入库的记录是入库成本的依据">
              <FluentIcon name="lock" :size="12" />已有货入库，不可删
            </span>
          </div>

          <div class="fh-v-metrics">
            <div class="fh-v-cell">
              <div class="fh-v-lbl">公共费用</div>
              <div class="fh-v-val tnum">{{ yuan(detail.pool) }}</div>
              <div class="fh-v-sub" :title="feeText">{{ feeText }}</div>
            </div>
            <div class="fh-v-cell">
              <div class="fh-v-lbl">分法</div>
              <div class="fh-v-val">{{ detail.pool > 0 ? `按${FREIGHT_BASIS_LABELS[detail.basis]}` : '—' }}</div>
              <div class="fh-v-sub">{{ detail.pool > 0 ? '公共费用按此比例分' : '只有单独费用' }}</div>
            </div>
            <div class="fh-v-cell">
              <div class="fh-v-lbl">本车费用</div>
              <div class="fh-v-val tnum is-brand">{{ yuan(detail.total) }}</div>
              <div class="fh-v-sub tnum">公共 {{ fix(detail.pool) }} + 单独 {{ fix(detail.ownTotal) }}</div>
            </div>
            <div class="fh-v-cell">
              <div class="fh-v-lbl">入库单<span v-if="orders.length" class="muted">（点击高亮）</span></div>
              <div class="fh-v-orders">
                <button
                  v-for="order in orders" :key="order.id" type="button" class="fh-pill tnum"
                  :class="{ on: highlightOrder === order.id }" @click="toggleHighlight(order.id)"
                >{{ order.orderNo }}</button>
                <span v-if="!orders.length" class="muted fh-xs">还没审核入库</span>
              </div>
            </div>
          </div>

          <div class="fh-v-note">
            <span class="fh-v-note-lbl"><FluentIcon name="note" :size="12" />备注</span>
            <input
              v-model="note" class="fh-v-note-in" maxlength="200"
              placeholder="车牌、司机、物流公司、过磅单号…（回车或离开输入框自动保存）"
              @change="saveNote" @keydown.enter="($event.target as HTMLInputElement).blur()"
            >
            <span class="fh-saved" :class="{ show: noteSaved }">✓ 已保存</span>
          </div>
        </div>

        <div class="fh-scroll">
          <table class="fh-table">
            <thead>
              <tr>
                <th>编号</th>
                <th class="r">数量</th>
                <th class="r">重量 kg</th>
                <th class="r">公共分摊</th>
                <th class="r">单独费用</th>
                <th class="r">每单位分摊</th>
                <th class="r">分摊算出单价</th>
                <th class="r is-cost">实际入库单价</th>
                <th>入库单</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="line in detail.lines" :key="line.id" :class="{ 'is-hl': highlightOrder && line.inboundOrderId === highlightOrder }">
                <td class="fh-code">
                  <b class="tnum">{{ line.code }}</b>
                  <span v-if="multiSupplier" class="fh-tag">{{ line.supplierName }}</span>
                  <div class="muted fh-xs">{{ [line.spec, line.purchaseOrderNo || '调货记录'].filter(Boolean).join(' · ') }}</div>
                </td>
                <td class="r tnum">{{ line.qty }}{{ line.unit }}</td>
                <td class="r tnum">{{ line.weightKg == null ? '—' : Math.round(line.weightKg).toLocaleString() }}</td>
                <td class="r tnum">{{ detail.pool > 0 ? fix(line.share) : '—' }}</td>
                <td class="r tnum">{{ line.own ? fix(line.own) : '—' }}</td>
                <td class="r tnum"><b>{{ fix(line.unitFee) }}</b><span class="muted">/{{ line.unit }}</span></td>
                <td class="r tnum">{{ fix(line.calcCostPrice) }}</td>
                <td class="r tnum is-cost">
                  <span v-if="line.inboundCostPrice == null" class="muted">—</span>
                  <template v-else>
                    <b>{{ fix(line.inboundCostPrice) }}</b>
                    <div v-if="line.inboundCostPrice !== line.calcCostPrice">
                      <span class="fh-changed tnum">入库改过 {{ signed(line.inboundCostPrice - line.calcCostPrice) }}</span>
                    </div>
                  </template>
                </td>
                <td>
                  <span v-if="line.inboundOrderId" class="fh-order">
                    <button
                      type="button" class="fh-pill tnum" :class="{ on: highlightOrder === line.inboundOrderId }"
                      title="点击高亮同一入库单的编号" @click="toggleHighlight(line.inboundOrderId)"
                    >{{ line.inboundOrderNo }}</button>
                    <button type="button" class="fh-open" title="打开入库单" @click="emit('openOrder', line.inboundOrderId)">
                      <FluentIcon name="arrow-right" :size="12" />
                    </button>
                  </span>
                  <span v-else class="muted fh-xs">未入库</span>
                </td>
              </tr>
            </tbody>
            <tfoot>
              <tr>
                <td>合计 {{ detail.lines.length }} 个编号</td>
                <td />
                <td class="r tnum">{{ Math.round(totalKg).toLocaleString() }}</td>
                <td class="r tnum">{{ fix(detail.pool) }}</td>
                <td class="r tnum">{{ fix(detail.ownTotal) }}</td>
                <td class="r tnum"><span class="fh-sub fh-xs">记进成本 {{ fix(detail.booked) }}</span></td>
                <td />
                <td class="is-cost" />
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </template>
    </section>
  </div>
</template>

<style scoped>
.muted { color: var(--fui-text-3); }
.grow { flex: 1; }
.r { text-align: right; }
.fh-xs { font-size: var(--fui-fs-xs); }
.is-warn { color: var(--fui-warning-fg); }
.is-brand { color: var(--fui-brand); }
.tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }

/* 侧栏、明细直接当弹窗 .fa-body 网格的两列（侧栏宽度过渡写在弹窗里） */
.fh { display: contents; }
.fh-side {
  min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 10px; padding: 0 12px 12px;
  border-right: 1px solid var(--fui-stroke-2); background: var(--fui-neutral-bg-2);
}
.fh-side > * { flex: none; }

/* 搜索 + 状态页签吸顶 */
.fh-filter {
  position: sticky; top: 0; z-index: 2; display: flex; flex-direction: column; gap: 8px;
  margin: 0 -12px; padding: 12px 12px 4px; background: var(--fui-neutral-bg-2);
}
.fh-search { position: relative; display: flex; align-items: center; }
.fh-search-icon { position: absolute; left: 10px; color: var(--fui-text-3); pointer-events: none; }
.fh-in {
  width: 100%; height: 30px; padding: 0 24px 0 32px; border: 1px solid var(--fui-stroke-1); border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-1); font: inherit; font-size: var(--fui-fs-sm); outline: none;
}
.fh-in:focus { border-color: var(--fui-stroke-focus-1); }
.fh-search-clear {
  position: absolute; right: 4px; display: inline-flex; padding: 4px; border: 0; background: none;
  color: var(--fui-text-3); cursor: pointer;
}
.fh-search-clear:hover { color: var(--fui-text-1); }
.fh-tabs {
  display: grid; grid-template-columns: repeat(4, 1fr); gap: 2px; padding: 2px;
  border-radius: var(--fui-radius-md); background: var(--fui-segmented-bg);
}
.fh-tabs button {
  display: flex; align-items: center; justify-content: center; gap: 4px; height: 26px; padding: 0 2px;
  border: 0; border-radius: var(--fui-radius-sm); background: transparent;
  color: var(--fui-text-2); font: inherit; font-size: var(--fui-fs-xs); cursor: pointer; transition: background-color .15s, color .15s;
}
.fh-tabs button.on { background: var(--fui-neutral-bg-1); color: var(--fui-brand); font-weight: 600; }

/* 票据列表：左边一条状态色，选中描主色 */
.fh-list { display: flex; flex-direction: column; gap: 8px; }
.fh-item {
  position: relative; overflow: hidden; display: flex; flex-direction: column; gap: 4px;
  padding: 10px 12px 10px 16px; text-align: left; cursor: pointer;
  border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-lg); background: var(--fui-neutral-bg-1);
  color: var(--fui-text-1); font: inherit; transition: border-color .15s, background-color .15s, transform .15s;
}
.fh-item::before { content: ''; position: absolute; top: 0; bottom: 0; left: 0; width: 4px; background: var(--fui-stroke-1); }
.fh-item.is-pending::before { background: var(--fui-warning-fg); }
.fh-item.is-partial::before { background: var(--fui-brand); }
.fh-item.is-done::before { background: var(--fui-success-fg); }
.fh-item:hover { border-color: var(--fui-brand-border); transform: translateY(-1px); }
.fh-item.on { border-color: var(--fui-brand); background: var(--fui-brand-subtle); }
.fh-item > span { width: 100%; }
.fh-item-r1 { display: flex; align-items: center; gap: 6px; color: var(--fui-text-3); font-size: var(--fui-fs-xs); }
/* 状态 chip 靠右：不用空占位撑开，按钮里的 flex 子项在不同环境下宽度不稳 */
.fh-item-chip { margin-left: auto; }
.fh-item-r2 { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; font-size: var(--fui-fs-sm); font-weight: 600; }
.fh-item-sup { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fh-item-amt { flex: none; color: var(--fui-brand); }
.fh-item-r3 { color: var(--fui-text-3); font-size: var(--fui-fs-xs); }
.fh-item-note {
  display: flex; align-items: center; gap: 4px; margin-top: 2px; padding: 2px 6px; overflow: hidden;
  border: 1px solid var(--fui-stroke-subtle); border-radius: var(--fui-radius-sm); background: var(--fui-neutral-bg-2);
  color: var(--fui-text-2); font-size: var(--fui-fs-xs); white-space: nowrap;
}
.fh-item-note > :first-child { flex: none; color: var(--fui-text-3); }
.fh-item-note > span { overflow: hidden; text-overflow: ellipsis; }
.fh-item.on .fh-item-note { border-color: var(--fui-brand-border); background: var(--fui-neutral-bg-1); }

.fh-chip {
  display: inline-flex; align-items: center; height: 18px; padding: 0 6px; border: 1px solid; border-radius: var(--fui-radius-full);
  font-size: var(--fui-fs-xs); font-weight: 600; white-space: nowrap;
}
.fh-chip.pending { background: var(--fui-warning-bg); border-color: var(--fui-warning-stroke); color: var(--fui-warning-fg); }
.fh-chip.partial { background: var(--fui-brand-subtle); border-color: var(--fui-brand-border); color: var(--fui-brand); }
.fh-chip.done { background: var(--fui-success-bg); border-color: var(--fui-success-stroke); color: var(--fui-success-fg); }
.fh-empty { padding: 48px 16px; text-align: center; color: var(--fui-text-3); font-size: var(--fui-fs-sm); }
.fh-empty-main { margin: auto; }

/* ── 右侧：凭证抬头 + 明细 ── */
.fh-main { min-height: 0; display: flex; flex-direction: column; }
.fh-voucher {
  flex: none; margin: 12px 16px 10px; overflow: hidden;
  border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-lg); background: var(--fui-neutral-bg-2);
}
.fh-v-top {
  display: flex; align-items: center; gap: 10px; min-height: 40px; padding: 6px 12px;
  border-bottom: 1px solid var(--fui-stroke-2); background: var(--fui-neutral-bg-1);
}
.fh-v-top b { font-size: var(--fui-fs-base); font-weight: 600; color: var(--fui-text-1); }
.fh-prog { display: inline-flex; align-items: center; gap: 6px; color: var(--fui-text-2); font-size: var(--fui-fs-xs); }
.fh-prog-bar { width: 56px; height: 6px; overflow: hidden; border-radius: var(--fui-radius-full); background: var(--fui-neutral-bg-3); }
.fh-prog-fill { display: block; height: 100%; border-radius: var(--fui-radius-full); background: var(--fui-brand); transition: width .25s ease; }
.fh-prog-fill.done { background: var(--fui-success-fg); }
.fh-lock { display: inline-flex; align-items: center; gap: 4px; }
.fh-btn {
  height: 26px; padding: 0 10px; border: 1px solid transparent; border-radius: var(--fui-radius-md);
  background: none; font: inherit; font-size: var(--fui-fs-xs); font-weight: 500; cursor: pointer;
}
.fh-btn.is-danger { border-color: var(--fui-danger-stroke); background: var(--fui-neutral-bg-1); color: var(--fui-danger-fg); }
.fh-btn.is-danger:hover { border-color: var(--fui-danger-fg); background: var(--fui-danger-bg); }
.fh-btn.is-danger-solid { border-color: var(--fui-danger-fg); background: var(--fui-danger-fg); color: var(--fui-on-brand); }
.fh-btn.is-text { color: var(--fui-text-2); }
.fh-btn.is-text:hover { background: var(--fui-neutral-bg-3); }

.fh-v-metrics {
  display: grid; grid-template-columns: 1.2fr .8fr 1fr 1.3fr;
  border-bottom: 1px solid var(--fui-stroke-2); background: var(--fui-neutral-bg-1);
}
.fh-v-cell { min-width: 0; padding: 8px 12px; border-right: 1px solid var(--fui-stroke-subtle); }
.fh-v-cell:last-child { border-right: 0; }
.fh-v-lbl { margin-bottom: 2px; color: var(--fui-text-3); font-size: var(--fui-fs-xs); }
.fh-v-val { color: var(--fui-text-1); font-size: var(--fui-fs-base); font-weight: 600; }
.fh-v-val.is-brand { color: var(--fui-brand); }
.fh-v-sub { overflow: hidden; color: var(--fui-text-3); font-size: var(--fui-fs-xs); text-overflow: ellipsis; white-space: nowrap; }
.fh-v-orders { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 2px; }
.fh-v-note { display: flex; align-items: center; gap: 8px; padding: 6px 12px; font-size: var(--fui-fs-xs); }
.fh-v-note-lbl { display: inline-flex; flex: none; align-items: center; gap: 4px; color: var(--fui-text-3); font-weight: 500; }
.fh-v-note-in {
  flex: 1; height: 26px; padding: 0 8px; outline: none;
  border: 1px solid transparent; border-radius: var(--fui-radius-sm); background: transparent;
  color: var(--fui-text-1); font: inherit; font-size: var(--fui-fs-xs); transition: background-color .15s, border-color .15s;
}
.fh-v-note-in:hover { border-color: var(--fui-stroke-1); background: var(--fui-neutral-bg-1); }
.fh-v-note-in:focus { border-color: var(--fui-stroke-focus-1); background: var(--fui-neutral-bg-1); }
.fh-saved {
  flex: none; padding: 2px 6px; border-radius: var(--fui-radius-sm); background: var(--fui-success-bg);
  color: var(--fui-success-fg); font-size: var(--fui-fs-xs); opacity: 0; transition: opacity .2s;
}
.fh-saved.show { opacity: 1; }

/* 入库单号：点击高亮同一张单的编号 */
.fh-pill {
  display: inline-flex; align-items: center; padding: 0 6px; border: 1px solid var(--fui-brand-border); border-radius: var(--fui-radius-sm);
  background: var(--fui-brand-subtle); color: var(--fui-brand); font: inherit; font-size: var(--fui-fs-xs); font-weight: 600;
  cursor: pointer; transition: background-color .15s, color .15s;
}
.fh-pill:hover, .fh-pill.on { border-color: var(--fui-brand); background: var(--fui-brand); color: var(--fui-on-brand); }
.fh-order { display: inline-flex; align-items: center; gap: 2px; }
.fh-open {
  display: inline-flex; padding: 2px; border: 0; border-radius: var(--fui-radius-sm); background: none;
  color: var(--fui-text-3); cursor: pointer;
}
.fh-open:hover { background: var(--fui-neutral-bg-3); color: var(--fui-brand); }
.fh-changed {
  display: inline-flex; margin-top: 2px; padding: 0 4px; border: 1px solid var(--fui-warning-stroke); border-radius: var(--fui-radius-sm);
  background: var(--fui-warning-bg); color: var(--fui-warning-fg); font-size: var(--fui-fs-xs); font-weight: 600;
}

.fh-scroll { flex: 1; min-height: 0; overflow: auto; margin: 0 16px 16px; border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-lg); }
.fh-table { width: 100%; border-collapse: separate; border-spacing: 0; font-size: var(--fui-fs-sm); }
.fh-table th {
  position: sticky; top: 0; z-index: 2; padding: 8px 6px; border-bottom: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-2); color: var(--fui-text-3); font-size: var(--fui-fs-xs); font-weight: 600; text-align: left; white-space: nowrap;
}
.fh-table th.r { text-align: right; }
.fh-table td {
  padding: 6px; border-bottom: 1px solid var(--fui-stroke-subtle); background: var(--fui-neutral-bg-1);
  vertical-align: middle; white-space: nowrap; transition: background-color .12s;
}
.fh-table tbody tr:hover td { background: var(--fui-neutral-hover); }
.fh-table tbody tr.is-hl td { background: var(--fui-brand-subtle); }
.fh-table tfoot td {
  position: sticky; bottom: 0; z-index: 2; padding: 8px 6px; border-top: 1px solid var(--fui-stroke-1); border-bottom: 0;
  background: var(--fui-neutral-bg-2); color: var(--fui-text-1); font-weight: 600;
}
.fh-table td b { font-weight: 600; color: var(--fui-text-1); }
.fh-table th.is-cost { background: var(--fui-neutral-bg-3); color: var(--fui-text-1); }
.fh-table td.is-cost { background: var(--fui-neutral-bg-2); }
.fh-table tbody tr.is-hl td.is-cost { background: var(--fui-brand-subtle); }
.fh-table tbody td.is-cost b { color: var(--fui-brand); }
.fh-sub { font-weight: 500; color: var(--fui-text-2); }
.fh-code { white-space: normal; }
.fh-code .fh-xs { white-space: nowrap; }
.fh-tag { margin-left: 4px; padding: 0 6px; border-radius: var(--fui-radius-sm); background: var(--fui-neutral-bg-3); color: var(--fui-text-2); font-size: var(--fui-fs-xs); font-weight: 500; }

/* 从计算视图切过来时淡入、轻微右移，配合弹窗里侧栏加宽 */
.fh-side, .fh-main { animation: fh-swap-in .22s ease; }
@keyframes fh-swap-in {
  from { opacity: 0; transform: translateX(6px); }
  to { opacity: 1; transform: none; }
}

@media (prefers-reduced-motion: reduce) {
  .fh-side, .fh-main { animation: none; }
  .fh-item, .fh-prog-fill, .fh-saved, .fh-tabs button { transition: none; }
  .fh-item:hover { transform: none; }
}
</style>
