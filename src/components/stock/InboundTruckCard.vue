<script setup lang="ts">
/**
 * 待入库审核的一张卡片 = 一车货（同一天、同一供应商）。
 *
 * 设计取自 specs/002-inventory/prototypes/inbound-review-v2.html（用户逐轮确认过）：
 * · 值平时显示成文字，悬停/聚焦才露出输入框——常态下不用改的值不该长得像要填的表
 * · 有差异才在这一行下面展开差异原因，没选完之前按钮是灰的，旁边直接写缺什么
 * · 色号 = 入库批次，列出这个编号在库存里已有的批次，写明「并入」还是「新批次」
 * · 入库单价默认进价 + 上车费，可改；看不到成本的人整列隐藏
 * · 卡片头只有折叠箭头，不放全选框（单行、多行卡片样式一致）
 * · 库位选填，选项来自设置里的库位字典；不选就沿用所并入批次现在的库位。
 *   一车货多半放一处，卡片头有「全部放到…」一次设好
 * · 分放（2026-10-27，原型 inbound-split-location.html）：同一批次这一车放在几处时，点库位下拉后面的
 *   「+」（2026-10-28 从下拉底部移出来），行下展开分放通栏，按库位填数量（最多 4 处），最后一处自动算余数；
 *   「全部放到…」跳过分放的行
 * · 批次选择（2026-10-04 重做，原型 batch-picker.html 方案 A）：一个编号会有十几、二十个批次，
 *   输入框即搜索框、键盘可选；不按结存拆成「在库 / 已出完」两组，统一列出（有结存的排前面，再按最近入库倒序），
 *   录入新色号时把写法相似的单独置顶；每个批次带结存、库位、最近入库。已禁用的批次不列出，
 *   录入的色号撞上它时拦下，弹窗里可一键启用
 *
 * 2026-09-28 按重做后的原型换版式：每车自带表头（不再全页共用一条），
 * 卡片头灰底，差异原因是整行的黄色通栏（选项是胶囊），收货差异右对齐，每行末尾「到进货记录修改」。
 *
 * 2026-10-14 调货记录的退货行（数量为负）也进队列，单独成一张「退货」卡片（group.isReturn）：
 * 审核 = 从选定批次扣库存、生成采购退货单。批次只能选库存里已有的（不能新建），
 * 不选库位、不填单价（出库成本后端按批次加权平均算），不参与费用分摊。
 */
import { computed, nextTick, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useAppToast } from '../../composables/useAppToast'
import Button from 'primevue/button'
import { formatMoney } from '../../utils/money'
import {
  DIFF_REASONS,
  MAX_LOCATION_SPLITS,
  addBatchSplit,
  addSplit,
  alignBatch,
  applyBatchSplitPick,
  batchKey,
  batchStateOf,
  canSplitReturnBatch,
  checkBatchSplit,
  checkGroup,
  checkLine,
  checkSplit,
  defaultCostPrice,
  endBatchSplit,
  endSplit,
  removeBatchSplit,
  removeSplit,
  returnBatchUnitCost,
  selectableReturnBatches,
  singleReturnBatchShortage,
  startBatchSplit,
  startSplit,
  isCostAllocated,
  effectiveLocation,
  formatCost,
  inboundGridMinWidth,
  inheritedLocation,
  isCostAdjusted,
  returnCostOf,
  isSimilarBatch,
  lineAmount,
  type InboundLineDraft,
  type InboundReceipt,
} from '../../domain/inboundReview'
import type { PendingInboundGroup, PendingInboundLine, StockBatch, StockNegativePolicy } from '../../types'
import { DF_CODE, useColorLabel } from '../../composables/useColorLabel'
import { useSpecProfiles } from '../../composables/useSpecProfiles'
import type { LocationHint } from '../../domain/locationPicker'
import LocationPicker from './LocationPicker.vue'

const { colorLabel, toColorCode, dfLabel } = useColorLabel()

const props = defineProps<{
  group: PendingInboundGroup
  draftOf: (line: PendingInboundLine) => InboundLineDraft
  canApprove: boolean
  canViewCost: boolean
  collapsed: boolean
  busy: boolean
  receipt: InboundReceipt | null
  /** 库位字典，设置里维护 */
  locations: string[]
  /** 负库存策略：退货审核时用于判定批次库存不足是拦截还是提示 */
  negativePolicy?: StockNegativePolicy
}>()

const emit = defineEmits<{
  toggle: []
  approve: []
  openOrder: [orderId: number]
  /** 录错了到进货管理改 */
  editRecord: [recordId: number]
  /** 录入的色号撞上了已禁用的批次，审核人在弹窗里点了「启用」 */
  enableBatch: [line: PendingInboundLine, colorCode: string]
}>()

const router = useRouter()
const appToast = useAppToast()

const lines = computed(() => props.group.lines)

/**
 * 采购量、实收数量下面一行的换算结果（`33箱1片`），只读、供核对。
 * 规格走商品绑定的 goodsSpecId，没有规格资料或单位对不上的行不显示
 */
const { describeRow } = useSpecProfiles()
function boxTextOf(line: PendingInboundLine, qty: unknown): string {
  const amount = Number(qty)
  if (String(qty ?? '').trim() === '' || !(amount > 0)) return ''
  return describeRow({ spec: line.spec, unit: line.unit, qty: amount, specId: line.goodsSpecId })?.boxText ?? ''
}
const isReturn = computed(() => props.group.isReturn)
const negativePolicy = computed<StockNegativePolicy>(() => props.negativePolicy ?? 'WARN')
const check = computed(() => checkGroup(lines.value, props.draftOf, props.canViewCost, negativePolicy.value))
const totalQty = computed(() => lines.value.reduce((sum, line) => sum + line.remainingQty, 0))
const buyAmount = computed(() => lines.value.reduce((sum, line) => sum + line.remainingQty * (line.price ?? 0), 0))
const unit = computed(() => {
  const units = new Set(lines.value.map(line => line.unit).filter(Boolean))
  return units.size === 1 ? [...units][0] : ''
})
/** 勾上入库、又开着「追踪开单」的行数（调货默认开、采购单默认关），卡片头显示 */
const trackedCount = computed(() => isReturn.value ? 0 : lines.value.filter(line => {
  const draft = props.draftOf(line)
  return draft.on && draft.track
}).length)
/** 入库成本和进货金额不一样（有上车费、改了单价、少收）时才在卡片头多显示一项 */
const showCost = computed(() =>
  props.canViewCost
  && !isReturn.value
  && check.value.cost != null
  && !check.value.blocker
  && check.value.selected.length === lines.value.length
  && Math.abs(check.value.cost - buyAmount.value) > 0.004,
)

/* 折起来也要看得到的要紧信息 */
const badges = computed(() => {
  const list: Array<{ text: string; tone: 'warn' | 'brand' }> = []
  const diffCount = lines.value.filter(line => {
    const state = checkLine(line, props.draftOf(line), props.canViewCost)
    return state.error || state.diff !== 0
  }).length
  const kinds = lines.value.map(line => batchStateOf(line.batches, props.draftOf(line).batch).kind)
  const newCount = kinds.filter(kind => kind === 'new').length
  if (isReturn.value) {
    // 退货：提示差异、库存里没有的批次、分批状态，以及严格禁止策略下的单批库存不足
    let noBatchCount = 0
    let splitErrCount = 0
    let splitOkCount = 0
    let shortCount = 0
    for (const line of lines.value) {
      const draft = props.draftOf(line)
      if (draft.batchSplits) {
        if (checkBatchSplit(line, draft, negativePolicy.value)?.error) splitErrCount += 1
        else splitOkCount += 1
      } else {
        if (batchStateOf(line.batches, draft.batch).kind === 'new') noBatchCount += 1
        else if (negativePolicy.value === 'FORBID' && singleReturnBatchShortage(line, draft)) shortCount += 1
      }
    }
    if (diffCount) list.push({ text: `${diffCount} 行有差异`, tone: 'warn' })
    if (noBatchCount) list.push({ text: `${noBatchCount} 行批次库存里没有`, tone: 'warn' })
    if (splitErrCount) list.push({ text: `${splitErrCount} 行分批待完善`, tone: 'warn' })
    if (shortCount) list.push({ text: `${shortCount} 行批次库存不足`, tone: 'warn' })
    if (splitOkCount) list.push({ text: `${splitOkCount} 行分批扣减`, tone: 'brand' })
    return list
  }
  const offCount = kinds.filter(kind => kind === 'disabled').length
  // 单价是费用分摊算出来的单独标出来，别的改动才算「单价有调整」
  const allocated = props.canViewCost && lines.value.some(line => isCostAllocated(line, props.draftOf(line)))
  const adjusted = props.canViewCost && lines.value.some(line =>
    isCostAdjusted(line, props.draftOf(line)) && !isCostAllocated(line, props.draftOf(line)))
  if (diffCount) list.push({ text: `${diffCount} 行有差异`, tone: 'warn' })
  if (offCount) list.push({ text: `${offCount} 行批次已禁用`, tone: 'warn' })
  if (newCount) list.push({ text: `${newCount} 个新批次`, tone: 'warn' })
  if (allocated) list.push({ text: '已分摊运费', tone: 'brand' })
  if (adjusted) list.push({ text: '单价有调整', tone: 'brand' })
  return list
})

function lineCheck(line: PendingInboundLine) {
  return checkLine(line, props.draftOf(line), props.canViewCost)
}

/** 编号下面那行小字：品牌 · 规格（没填品牌就只有规格） */
/**
 * 这一车的来源单据：备货型采购单有单号（可点开），调货记录（直发型）没有单号。
 * 同一天同一供应商的一车可能混着几张采购单和调货记录，这时每行下面也标出来源
 */
const sources = computed(() => {
  const orders = new Map<number, string>()
  let direct = false
  for (const line of lines.value) {
    if (line.orderId && line.purchaseOrderNo) orders.set(line.orderId, line.purchaseOrderNo)
    else direct = true
  }
  return {
    orders: [...orders].map(([id, orderNo]) => ({ id, orderNo })).sort((a, b) => a.orderNo.localeCompare(b.orderNo)),
    direct,
  }
})
const mixedSources = computed(() => sources.value.orders.length + (sources.value.direct ? 1 : 0) > 1)
const sourceTitle = computed(() => {
  const parts = sources.value.orders.map(order => order.orderNo)
  if (sources.value.direct) parts.push('调货记录')
  return parts.length ? `来源：${parts.join('、')}` : ''
})
const truckColsStyle = computed(() => ({
  '--ir-min-w': `${inboundGridMinWidth(props.canViewCost, props.canApprove)}px`,
}))

/** 调货记录带出客户地址，采购单不展示地址 */
function addressOf(line: PendingInboundLine): string {
  return line.orderId == null ? line.address.trim() : ''
}

function codeNote(line: PendingInboundLine) {
  const source = mixedSources.value ? (line.purchaseOrderNo || '调货记录') : ''
  return [line.brand, line.spec, source].filter(Boolean).join(' · ')
}

function openPurchaseOrder(id: number) {
  void router.push(`/purchase/orders/${id}`)
}

/** 批次格子下面那行小字要的全部信息 */
function batchInfo(line: PendingInboundLine) {
  const draft = props.draftOf(line)
  const state = batchStateOf(line.batches, draft.batch)
  const entered = toColorCode(line.colorCode) || DF_CODE
  return {
    merge: state.kind === 'merge' ? state : null,
    disabled: state.kind === 'disabled' ? state.colorCode : '',
    suggest: state.kind === 'new' ? state.suggest : '',
    /** 不含已禁用的 */
    activeCount: line.batches.filter(batch => !batch.disabled).length,
    /** 审核人改过批次时，显示录入时填的是什么 */
    changedFrom: alignBatch(line.batches, entered) !== alignBatch(line.batches, draft.batch) ? entered : '',
  }
}

function batchSubTitle(line: PendingInboundLine): string {
  const info = batchInfo(line)
  const parts: string[] = []
  if (info.changedFrom) parts.push(`录入时填的是 ${colorLabel(info.changedFrom)}`)
  if (line.isReturn) {
    const shortage = singleShortage(line)
    if (info.merge) {
      parts.push(
        shortage
          ? `从 ${colorLabel(info.merge.colorCode)} 扣 · 现有 ${info.merge.qty}（不够本次实退 ${shortage.qty}）`
          : `从 ${colorLabel(info.merge.colorCode)} 扣 · 现有 ${info.merge.qty}`,
      )
    } else if (info.disabled) parts.push(`从 ${colorLabel(info.disabled)} 扣（已禁用的批次）`)
    else parts.push(info.activeCount ? `库存里没有这个批次 · 点开选已有的 ${info.activeCount} 个批次` : '库存里没有这个批次 · 这个编号没有库存')
  } else if (info.merge) {
    parts.push(`并入 ${colorLabel(info.merge.colorCode)} · 现有 ${info.merge.qty}`)
  } else if (info.disabled) {
    parts.push(`批次 ${colorLabel(info.disabled)} 已禁用`)
  } else if (info.suggest) {
    parts.push(`新批次 · 库存有 ${colorLabel(info.suggest)}？`)
  } else {
    parts.push(info.activeCount ? `新批次 · 已有 ${info.activeCount} 个批次` : '新批次 · 库存里还没有这个编号')
  }
  return parts.join('；')
}

function lineAmountText(line: PendingInboundLine): string {
  const amount = lineAmount(props.draftOf(line))
  return lineCheck(line).error || amount == null ? '—' : `¥${formatMoney(amount)}`
}

function returnAmountText(line: PendingInboundLine): string {
  return lineCheck(line).error || line.price == null
    ? '—'
    : `¥${formatMoney(Number(props.draftOf(line).receivedQty) * line.price)}`
}

function costSubTitle(line: PendingInboundLine): string {
  const draft = props.draftOf(line)
  const amount = `入库金额 ${lineAmountText(line)}`
  if (isCostAllocated(line, draft)) return `${amount} · 按费用分摊（进价 + 上车费 + 每单位分摊）· 原 ${formatCost(defaultCostPrice(line) ?? 0)}`
  if (isCostAdjusted(line, draft)) return `${amount} · 已调整 · 原 ${formatCost(defaultCostPrice(line) ?? 0)}`
  if (line.feeRate) return `${amount} · 进价 ${formatCost(line.price ?? 0)} + 上车 ${formatCost(line.feeRate)}`
  return `${amount} · 进价 ${formatCost(line.price ?? 0)}`
}

function returnCostSubTitle(line: PendingInboundLine): string {
  const draft = props.draftOf(line)
  if (draft.batchSplits) {
    const split = checkBatchSplit(line, draft, 'OFF')
    if (split && !split.error) {
      const details = split.colorCodes.map((code, index) => {
        const unit = returnBatchUnitCost(line, code)
        const priceText = unit.cost == null ? '—' : `¥${formatCost(unit.cost)}`
        return `${colorLabel(code)} ${priceText}${unit.fallback ? '(进价)' : ''} × ${split.qtys[index]}`
      }).join('；')
      return `退货金额 ${returnAmountText(line)}（按进价）· 按各批加权平均出库：${details}`
    }
  }
  const fallback = returnCostOf(line, draft).fallback
  const note = fallback
    ? '这批货没有带成本的入库记录，审核时按进价出库'
    : '这批货历次入库成本的加权平均，审核时按它出库'
  return `退货金额 ${returnAmountText(line)}（按进价）· ${note}`
}

/* ── 库位 ── */
function locationInfo(line: PendingInboundLine) {
  const draft = props.draftOf(line)
  const inherited = inheritedLocation(line, draft)
  const chosen = draft.location.trim()
  return {
    inherited,
    effective: effectiveLocation(line, draft),
    /** 下拉里「不选」那一项怎么写 */
    emptyLabel: inherited ? `沿用 ${inherited}` : '不指定',
    /**
     * 下面那行小字。选了别的库位：这一车单独记一处，原来那处的货不动（2026-10-23 起不再整批搬过去）
     */
    note: !chosen
      ? (inherited ? '这批货现在放这' : '')
      : (inherited && inherited !== chosen ? `与 ${inherited} 分开记` : ''),
  }
}

/** 批次选择里的库位列：分放几处时都列出来 */
function batchLocationText(batch: StockBatch) {
  return batch.locations.map(split => split.location).filter(Boolean).join('、')
}

const anyLocationChosen = computed(() => lines.value.some(line => props.draftOf(line).location.trim() !== ''))

/** 这一行打开库位选择器时的智能置顶：同编号其他批次用过的 > 本车其他行已选的（组件再补最近常用） */
function lineLocationHints(line: PendingInboundLine): LocationHint[] {
  const hints: LocationHint[] = []
  for (const batch of line.batches) {
    if (batch.disabled) continue
    for (const split of batch.locations) {
      if (split.location) hints.push({ name: split.location, tag: '同款' })
    }
    if (batch.location) hints.push({ name: batch.location, tag: '同款' })
  }
  for (const other of lines.value) {
    const draft = props.draftOf(other)
    if (other.recordId !== line.recordId && draft.location.trim()) {
      hints.push({ name: draft.location.trim(), tag: '本车' })
    }
    for (const piece of draft.splits ?? []) {
      if (piece.location.trim()) hints.push({ name: piece.location.trim(), tag: '本车' })
    }
  }
  return hints
}

/** 卡片头「全部放到…」的推荐：本车各行已选的 > 本车各编号批次用过的 */
const truckLocationHints = computed<LocationHint[]>(() => {
  const hints: LocationHint[] = []
  for (const line of lines.value) {
    const draft = props.draftOf(line)
    if (draft.location.trim()) hints.push({ name: draft.location.trim(), tag: '本车' })
    for (const piece of draft.splits ?? []) {
      if (piece.location.trim()) hints.push({ name: piece.location.trim(), tag: '本车' })
    }
  }
  for (const line of lines.value) {
    for (const batch of line.batches) {
      if (batch.disabled) continue
      if (batch.location) hints.push({ name: batch.location, tag: '同款' })
    }
  }
  return hints
})

/** 分放子行里，除当前格之外其他几处已占用的库位（弹层标「已选」防误重选） */
function splitUsedLocations(line: PendingInboundLine, currentIndex: number): string[] {
  const splits = props.draftOf(line).splits ?? []
  return splits
    .filter((_, index) => index !== currentIndex)
    .map(piece => piece.location.trim())
    .filter(Boolean)
}

/** 「全部放到…」只改没分放的行：分放是一行一行手工分好的，一键冲掉不划算 */
function applyLocationToAll(value: string) {
  let skipped = 0
  for (const line of lines.value) {
    const draft = props.draftOf(line)
    if (draft.splits) { skipped += 1; continue }
    draft.location = value
  }
  if (skipped) appToast.info(`已跳过 ${skipped} 行分放的`, '分放的库位要在各行里改', 3000)
}

/* ── 分放到多个库位 ── */
/**
 * 库位下拉后面的「+」：展开分放通栏，光标落在第一处的数量上。
 * 2026-10-28 原来是下拉最底下的「分放到多个库位…」，库位一多要翻到底才找得到（用户要求移出来）
 */
function splitLine(line: PendingInboundLine) {
  startSplit(line, props.draftOf(line))
  focusSplit(line.recordId, 0, 'qty')
}

function focusSplit(recordId: number, index: number, part: 'qty' | 'loc') {
  void nextTick(() => {
    const el = document.querySelector<HTMLInputElement | HTMLSelectElement>(
      `.truck [data-split="${recordId}"][data-index="${index}"][data-part="${part}"]`,
    )
    el?.focus()
    if (el instanceof HTMLInputElement) el.select()
  })
}

/** 分放后库位格里的摘要：「A-01 80 · B-02 40」 */
function splitSummary(line: PendingInboundLine) {
  const draft = props.draftOf(line)
  const state = checkSplit(draft)
  if (!draft.splits || !state) return ''
  return draft.splits
    .map((piece, index) => `${piece.location || '?'} ${Number.isFinite(state.qtys[index]) ? state.qtys[index] : '?'}`)
    .join(' · ')
}

/** 「余下」那一处显示算出来的数，其余显示用户填的 */
function splitInputValue(line: PendingInboundLine, index: number) {
  const draft = props.draftOf(line)
  const piece = draft.splits![index]
  if (!piece.auto) return piece.qty
  const qty = checkSplit(draft)!.qtys[index]
  return Number.isFinite(qty) ? String(qty) : ''
}

function onSplitQty(line: PendingInboundLine, index: number, event: Event) {
  const piece = props.draftOf(line).splits![index]
  piece.qty = (event.target as HTMLInputElement).value
  piece.auto = false
}

function addSplitPiece(line: PendingInboundLine) {
  const draft = props.draftOf(line)
  addSplit(draft)
  focusSplit(line.recordId, draft.splits!.length - 1, 'loc')
}

function removeSplitPiece(line: PendingInboundLine, index: number) {
  removeSplit(line, props.draftOf(line), index)
}

function cancelSplit(line: PendingInboundLine) {
  endSplit(line, props.draftOf(line))
}

/* ── 退货从多个批次扣 ── */
function canSplitBatches(line: PendingInboundLine) {
  return canSplitReturnBatch(line)
}

function maxReturnBatchSplits(line: PendingInboundLine) {
  return Math.max(2, selectableReturnBatches(line).length)
}

function batchSplitCheck(line: PendingInboundLine) {
  return checkBatchSplit(line, props.draftOf(line), negativePolicy.value)
}

function singleShortage(line: PendingInboundLine) {
  return singleReturnBatchShortage(line, props.draftOf(line))
}

function isSingleReturnBatchError(line: PendingInboundLine) {
  const draft = props.draftOf(line)
  if (!line.isReturn || draft.batchSplits) return false
  const state = batchStateOf(line.batches, draft.batch)
  if (state.kind === 'new') return true
  return negativePolicy.value === 'FORBID' && !!singleShortage(line)
}

function splitReturnBatches(line: PendingInboundLine) {
  const { focusIndex, focusPart } = startBatchSplit(line, props.draftOf(line))
  focusBatchSplit(line.recordId, focusIndex, focusPart)
}

function focusBatchSplit(recordId: number, index: number, part: 'batch' | 'qty') {
  void nextTick(() => {
    const el = document.querySelector<HTMLInputElement>(
      `.truck [data-bsplit="${recordId}"][data-index="${index}"][data-part="${part}"]`,
    )
    el?.focus()
    if (el && part === 'qty') el.select()
  })
}

/** 分批后批次格里的摘要：「1 2 · 2 8」 */
function batchSplitSummary(line: PendingInboundLine) {
  const draft = props.draftOf(line)
  const state = batchSplitCheck(line)
  if (!draft.batchSplits || !state) return ''
  return draft.batchSplits
    .map((piece, index) => {
      const label = state.colorCodes[index]
        ? colorLabel(state.colorCodes[index])
        : (piece.batch.trim() ? colorLabel(piece.batch.trim()) : '?')
      return `${label} ${Number.isFinite(state.qtys[index]) ? state.qtys[index] : '?'}`
    })
    .join(' · ')
}

function batchSplitInputValue(line: PendingInboundLine, index: number) {
  const draft = props.draftOf(line)
  const piece = draft.batchSplits![index]
  if (!piece.auto) return piece.qty
  const qty = batchSplitCheck(line)!.qtys[index]
  return Number.isFinite(qty) ? String(qty) : ''
}

function batchPieceTitle(line: PendingInboundLine, index: number) {
  const state = batchSplitCheck(line)
  if (!state) return ''
  if (state.pieceErrors[index]) return state.pieceErrors[index]
  if (state.pieceWarns[index]) return state.pieceWarns[index]
  const stock = state.stockQtys[index]
  return stock != null ? `当前结存 ${stock}${line.unit}` : ''
}

function onBatchSplitQty(line: PendingInboundLine, index: number, event: Event) {
  const piece = props.draftOf(line).batchSplits![index]
  piece.qty = (event.target as HTMLInputElement).value
  piece.auto = false
}

function addBatchSplitPiece(line: PendingInboundLine) {
  const draft = props.draftOf(line)
  addBatchSplit(line, draft)
  focusBatchSplit(line.recordId, draft.batchSplits!.length - 1, 'batch')
}

function removeBatchSplitPiece(line: PendingInboundLine, index: number) {
  removeBatchSplit(line, props.draftOf(line), index)
}

function cancelBatchSplit(line: PendingInboundLine) {
  endBatchSplit(line, props.draftOf(line))
}

function diffLabel(value: number) {
  return `${value > 0 ? '+' : ''}${value}`
}

function shortNote(line: PendingInboundLine) {
  if (line.isReturn) return '少退的部分不再扣库存，与供应商线下处理'
  return line.orderId
    ? '备货型：少收的片数当场结清，不再挂在采购单上'
    : '直发：少收金额只做标记，与供应商线下结算'
}

function toggleReason(line: PendingInboundLine, reason: string) {
  const draft = props.draftOf(line)
  draft.diffReason = draft.diffReason === reason ? '' : reason
}

function onQtyInput(line: PendingInboundLine) {
  // 改回和应收一致时，之前选的差异原因作废
  if (lineCheck(line).diff === 0) props.draftOf(line).diffReason = ''
}

function onCostBlur(line: PendingInboundLine) {
  const draft = props.draftOf(line)
  const value = Number(draft.costPrice)
  if (draft.costPrice.trim() !== '' && Number.isFinite(value) && value >= 0) draft.costPrice = formatCost(value)
}

/* ── 批次选择 ───────────────────────────────────────────────
   fixed 定位 + Teleport 到 body，不然会被卡片的 overflow 裁掉。
   打开时不筛选（输入框里是录入时的色号，全选状态）；一打字才按写法筛（不分大小写，忽略空格 / 横线）。 */
const pop = reactive({
  visible: false,
  top: 0,
  left: 0,
  /** 下面放不下时往上翻，此时用 bottom 定位 */
  bottom: null as number | null,
  /** 列表区最高多少 px：按弹层这一侧剩下的空间算，往上翻时也不会顶出窗口 */
  listMax: 360,
  line: null as PendingInboundLine | null,
  /** null = 主行单个批次格；数字 = 退货分批通栏里的第几批 */
  splitIndex: null as number | null,
  /** 用户打过字才筛选 */
  dirty: false,
  /** 键盘高亮的是 popModel.flat 里的第几项 */
  hl: 0,
})
const popEl = ref<HTMLElement | null>(null)
let hideTimer: ReturnType<typeof setTimeout> | undefined

const POP_WIDTH = 440
/** 列表区最高 360px；页头 + 页脚约 80px */
const POP_LIST_MAX = 360
const POP_CHROME = 80
const POP_MIN_LIST = 160

type PopItem =
  | { type: 'batch'; batch: StockBatch; current: boolean; similar: boolean; exact: boolean; used: boolean }
  | { type: 'new'; code: string }
  | { type: 'enable'; code: string }
  | { type: 'restore'; code: string }
interface PopGroup { title: string; count: number; items: PopItem[] }

/** 有结存的在前，再按最近入库倒序——补货多半补的是最近进过的那几批 */
function byRecent(a: StockBatch, b: StockBatch) {
  return Number(b.qty !== 0) - Number(a.qty !== 0)
    || b.lastInDate.localeCompare(a.lastInDate)
    || a.colorCode.localeCompare(b.colorCode)
}

const popModel = computed(() => {
  const line = pop.line
  if (!line) return { top: [] as PopItem[], groups: [] as PopGroup[], bottom: [] as PopItem[], flat: [] as PopItem[], total: 0, filter: '' }
  const draft = props.draftOf(line)
  const splitIndex = pop.splitIndex
  const rawBatch = splitIndex == null ? draft.batch : (draft.batchSplits?.[splitIndex]?.batch ?? '')
  const typed = rawBatch.trim()
  const state = splitIndex != null && !typed ? null : batchStateOf(line.batches, rawBatch)
  const current = state?.kind === 'merge' ? state.colorCode : ''
  const usedBatches = new Set<string>()
  if (splitIndex != null && draft.batchSplits) {
    draft.batchSplits.forEach((piece, index) => {
      if (index === splitIndex || !piece.batch.trim()) return
      const pieceState = batchStateOf(line.batches, piece.batch)
      if (pieceState.kind !== 'new') usedBatches.add(pieceState.colorCode)
    })
  }
  // 已禁用的不列出；撞上了由顶上的「启用」一项说明
  const visible = line.batches.filter(batch => !batch.disabled)
  const filter = pop.dirty && typed ? typed : ''
  const toItem = (batch: StockBatch, flags: { similar?: boolean; exact?: boolean } = {}): PopItem => ({
    type: 'batch',
    batch,
    current: batch.colorCode === current,
    similar: Boolean(flags.similar),
    exact: Boolean(flags.exact),
    used: usedBatches.has(batch.colorCode),
  })
  const groups: PopGroup[] = []

  if (filter) {
    // 打字时只有一组：写法相同的第一，包含所打字的其次，写法相似的最后；零结存的也搜得到
    const key = batchKey(filter)
    const exact = visible.filter(batch => batchKey(batch.colorCode) === key)
    const contains = visible
      .filter(batch => !exact.includes(batch) && batchKey(batch.colorCode).includes(key))
      .sort(byRecent)
    const similar = visible
      .filter(batch => !exact.includes(batch) && !contains.includes(batch) && isSimilarBatch(batch.colorCode, filter))
      .sort(byRecent)
    groups.push({
      title: '匹配',
      count: exact.length + contains.length + similar.length,
      items: [
        ...exact.map(batch => toItem(batch, { exact: true })),
        ...contains.map(batch => toItem(batch)),
        ...similar.map(batch => toItem(batch, { similar: true })),
      ],
    })
  } else {
    // 录入的是新色号、库存里有写法相似的：单独一组放最上面，回答「是不是同一批」
    const similar = state?.kind === 'new'
      ? visible.filter(batch => isSimilarBatch(batch.colorCode, rawBatch)).sort(byRecent)
      : []
    if (similar.length) {
      groups.push({ title: '写法相似，可能是同一批', count: similar.length, items: similar.map(batch => toItem(batch, { similar: true })) })
    }
    const rest = visible.filter(batch => !similar.includes(batch))
    // 库存台账里登记的新色号（还没进过货）：单独一组标出来
    const fresh = rest.filter(batch => batch.qty === 0 && batch.isNew)
    const others = rest.filter(batch => !(batch.qty === 0 && batch.isNew)).sort(byRecent)
    if (others.length) {
      groups.push({
        title: similar.length ? '其他批次' : '',
        count: others.length,
        items: others.map(batch => toItem(batch)),
      })
    }
    if (fresh.length) groups.push({ title: '新色号（还没进过货）', count: fresh.length, items: fresh.map(batch => toItem(batch)) })
  }

  const top: PopItem[] = []
  // 退货只能从已有批次扣：不给「新建批次」；禁用的批次也能退，不用先启用
  if (!line.isReturn && state?.kind === 'disabled') top.push({ type: 'enable', code: state.colorCode })
  else if (!line.isReturn && state?.kind === 'new') top.push({ type: 'new', code: typed || DF_CODE })
  const entered = toColorCode(line.colorCode) || DF_CODE
  const bottom: PopItem[] = splitIndex == null && alignBatch(line.batches, entered) !== alignBatch(line.batches, draft.batch)
    ? [{ type: 'restore', code: entered }]
    : []
  return {
    top,
    groups,
    bottom,
    flat: [...top, ...groups.flatMap(group => group.items), ...bottom],
    total: visible.length,
    filter,
  }
})

/** 默认高亮：写法相同的批次；分批留空时优先高亮第一个未被其他格占用的有库存批次 */
function defaultHighlight() {
  const flat = popModel.value.flat
  const hit = flat.findIndex(item => item.type === 'batch' && (item.exact || (!pop.dirty && item.current)))
  if (hit >= 0) return hit
  if (pop.splitIndex != null && !pop.dirty) {
    const unused = flat.findIndex(item => item.type === 'batch' && !item.used)
    if (unused >= 0) return unused
  }
  return Math.max(0, flat.findIndex(item => item.type === 'new' || item.type === 'enable'))
}

function openBatchPop(event: FocusEvent, line: PendingInboundLine, splitIndex: number | null = null) {
  clearTimeout(hideTimer)
  const input = event.target as HTMLInputElement
  input.select()
  pop.dirty = false
  placePop(input, line, splitIndex)
  pop.hl = defaultHighlight()
  scrollHighlightIntoView()
}

function placePop(input: HTMLElement, line: PendingInboundLine, splitIndex: number | null = null) {
  const rect = input.getBoundingClientRect()
  const below = window.innerHeight - rect.bottom
  // 下面放不下、而上面更宽裕时才往上翻
  const above = rect.top
  // 下面连最小高度都放不下、而上面更宽裕时才往上翻；两边都按剩下的空间限高
  const flip = below - POP_CHROME - 12 < POP_MIN_LIST && above > below
  const room = (flip ? above : below) - POP_CHROME - 12
  pop.listMax = Math.max(POP_MIN_LIST, Math.min(POP_LIST_MAX, room))
  if (flip) {
    pop.bottom = window.innerHeight - rect.top + 4
  } else {
    pop.bottom = null
    pop.top = rect.bottom + 4
  }
  pop.left = Math.max(8, Math.min(rect.left, window.innerWidth - POP_WIDTH - 12))
  pop.line = line
  pop.splitIndex = splitIndex
  pop.visible = true
}

/** 输入框显示的是显示名称，存的是色号：填显示名称就是 DF */
function onBatchInput(el: HTMLInputElement, line: PendingInboundLine) {
  // 只在整个值等于显示名称时换成 DF；其余原样保留（不在打字途中去空格，免得光标乱跳）
  const raw = el.value
  props.draftOf(line).batch = raw.trim() && toColorCode(raw) === DF_CODE ? DF_CODE : raw
  pop.dirty = true
  placePop(el, line, null)
  pop.hl = defaultHighlight()
  scrollHighlightIntoView()
}

function onBatchSplitInput(el: HTMLInputElement, line: PendingInboundLine, index: number) {
  const piece = props.draftOf(line).batchSplits?.[index]
  if (!piece) return
  const raw = el.value
  piece.batch = raw.trim() && toColorCode(raw) === DF_CODE ? DF_CODE : raw
  pop.dirty = true
  placePop(el, line, index)
  pop.hl = defaultHighlight()
  scrollHighlightIntoView()
}

function closeBatchPop(line: PendingInboundLine) {
  // 离开时把写法上是同一批的对齐成库存里的写法（a2 → A2）
  const draft = props.draftOf(line)
  draft.batch = alignBatch(line.batches, draft.batch)
  hideTimer = setTimeout(() => { pop.visible = false; pop.splitIndex = null }, 120)
}

function closeBatchSplitPop(line: PendingInboundLine, index: number) {
  const piece = props.draftOf(line).batchSplits?.[index]
  if (piece) {
    piece.batch = piece.batch.trim() ? alignBatch(line.batches, piece.batch) : ''
  }
  hideTimer = setTimeout(() => { pop.visible = false; pop.splitIndex = null }, 120)
}

/** 选中一项 */
function chooseItem(index: number): boolean {
  const line = pop.line
  const item = popModel.value.flat[index]
  if (!line || !item) return false
  if (pop.splitIndex != null) {
    if (item.type !== 'batch') return false
    applyBatchSplitPick(line, props.draftOf(line), pop.splitIndex, item.batch.colorCode)
    pop.visible = false
    pop.splitIndex = null
    return true
  }
  if (item.type === 'enable') emit('enableBatch', line, item.code)
  else props.draftOf(line).batch = item.type === 'batch' ? item.batch.colorCode : item.code
  pop.visible = false
  return true
}

/** 鼠标点选：选完离开输入框（键盘 Enter 则跳到下一行，见 onKeydown） */
function pickBatch(index: number) {
  if (chooseItem(index)) (document.activeElement as HTMLElement | null)?.blur()
}

/** 行内小字「库存有 A5？」：直接采纳建议的批次 */
function adoptSuggestion(line: PendingInboundLine, value: string) {
  props.draftOf(line).batch = value
}

function scrollHighlightIntoView() {
  void nextTick(() => popEl.value?.querySelector('.is-hl')?.scrollIntoView({ block: 'nearest' }))
}

function moveHighlight(step: number) {
  const last = popModel.value.flat.length - 1
  pop.hl = Math.max(0, Math.min(last, pop.hl + step))
  scrollHighlightIntoView()
}

/** 色号里和输入相同的那一段加粗；忽略了空格横线、对不上原文时不标 */
function highlightParts(code: string) {
  const text = colorLabel(code)
  const filter = popModel.value.filter
  const at = filter ? text.toUpperCase().indexOf(batchKey(filter)) : -1
  if (at < 0) return { before: text, hit: '', after: '' }
  const end = at + batchKey(filter).length
  return { before: text.slice(0, at), hit: text.slice(at, end), after: text.slice(end) }
}

const shortDate = (date: string) => (date ? date.slice(5) : '—')

/* ── 键盘 ───────────────────────────────────────────────────
   Enter 跳到下一行同一列，Ctrl+Enter 入库这一车 */
function onKeydown(event: KeyboardEvent) {
  if (event.isComposing) return
  if (event.key === 'Escape') { pop.visible = false; pop.splitIndex = null; return }
  const target = event.target as HTMLElement
  const inBatch = (target.dataset.field === 'batch' || (target.dataset.bsplit != null && target.dataset.part === 'batch')) && pop.visible
  if (inBatch && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
    event.preventDefault()
    moveHighlight(event.key === 'ArrowDown' ? 1 : -1)
    return
  }
  if (event.key !== 'Enter') return
  if (event.ctrlKey || event.metaKey) {
    event.preventDefault()
    if (props.canApprove && !check.value.blocker && !props.busy) emit('approve')
    return
  }
  // 退货分批通栏里：Enter 先确认批次下拉（如展开），再跳到下一格（批次 → 数量 → 下一批…）
  if (target.dataset.bsplit) {
    event.preventDefault()
    if (inBatch) chooseItem(pop.hl)
    const all = [...document.querySelectorAll<HTMLElement>(`.truck [data-bsplit="${target.dataset.bsplit}"]`)]
    const next = all[all.indexOf(target) + 1]
    if (next) {
      void nextTick(() => {
        next.focus()
        if (next instanceof HTMLInputElement && next.dataset.part === 'qty') next.select()
      })
    } else target.blur()
    return
  }
  // 分放通栏里：Enter 跳到这一行的下一格（库位 → 数量 → 下一处的库位…）
  if (target.dataset.split) {
    event.preventDefault()
    const all = [...document.querySelectorAll<HTMLElement>(`.truck [data-split="${target.dataset.split}"]`)]
    const next = all[all.indexOf(target) + 1]
    if (next) {
      next.focus()
      if (next instanceof HTMLInputElement) next.select()
    } else target.blur()
    return
  }
  const field = target.dataset.field
  if (!field) return
  event.preventDefault()
  // 批次格：先选中高亮的那一项
  if (inBatch && !chooseItem(pop.hl)) return
  const all = [...document.querySelectorAll<HTMLInputElement>(`[data-field="${field}"]`)]
  const next = all[all.indexOf(target as HTMLInputElement) + 1]
  if (next) void nextTick(() => next.focus())
  else target.blur()
}
</script>

<template>
  <section
    class="truck"
    :class="{
      'is-collapsed': collapsed,
      'is-blocked': canApprove && !!check.blocker && check.selected.length > 0,
      'is-done': lines.length === 0,
    }"
    :style="truckColsStyle"
    @keydown="onKeydown"
  >
    <!-- 入库回执：原地显示，不只是闪一个 toast -->
    <div v-if="receipt" class="receipt">
      <span class="receipt-ok"><FluentIcon name="checkmark" :size="11" /></span>
      <span>
        {{ isReturn ? '已生成采购退货单' : '已生成采购入库单' }}
        <button type="button" class="receipt-link tnum" @click="emit('openOrder', receipt.orderId)">{{ receipt.orderNo }}</button>
        · <b class="tnum">{{ receipt.lineCount }}</b> 行 <b class="tnum">{{ isReturn ? '−' : '' }}{{ receipt.qty.toLocaleString() }}</b>{{ receipt.unit }}
        <template v-if="canViewCost && receipt.cost != null && !isReturn"> · 入库成本 <b class="tnum">¥{{ formatMoney(receipt.cost) }}</b></template>
        <span v-if="receipt.diff !== 0" class="tnum">（差异 {{ diffLabel(receipt.diff) }}）</span>
        <span v-if="receipt.tracked" class="receipt-track">· {{ receipt.tracked }} 行进入开单追踪</span>
      </span>
      <span v-if="receipt.left > 0" class="muted">· 剩余 {{ receipt.left }} 行待审</span>
    </div>

    <header class="truck-head">
      <div class="truck-head-left">
        <button
          v-if="lines.length > 0" type="button" class="fold"
          :title="collapsed ? '展开' : '折叠'" @click="emit('toggle')"
        >
          <FluentIcon name="chevron-down" :size="14" />
        </button>
        <span v-else class="fold-gap" />
        <button
          type="button" class="supplier" :disabled="lines.length === 0"
          :title="group.supplierName || '未填供应商'"
          @click="emit('toggle')"
        >
          {{ group.supplierName || '未填供应商' }}
        </button>
        <span v-if="isReturn" class="tag tag--return" title="调货记录里数量为负的退货：审核后从选定批次扣库存，生成采购退货单">退货 · 审核后扣库存</span>
        <span v-if="lines.length === 0" class="meta">{{ isReturn ? '已全部审核退货' : '已全部审核入库' }}</span>
        <template v-else>
          <span class="meta">
            <span>{{ lines.length }} 行明细</span><i />
            <span class="tnum">{{ totalQty.toLocaleString() }}{{ unit }}</span>
            <template v-if="canViewCost"><i /><span class="tnum">{{ isReturn ? '退货货款' : '货款总计' }} ¥{{ formatMoney(buyAmount) }}</span></template>
            <template v-if="showCost"><i /><span class="tnum is-brand">入库成本 ¥{{ formatMoney(check.cost) }}</span></template>
            <i />
            <span class="src" :title="sourceTitle || undefined">
              来源
              <template v-for="(order, index) in sources.orders" :key="order.id">
                <template v-if="index">、</template>
                <button type="button" class="receipt-link tnum" title="打开这张采购单" @click="openPurchaseOrder(order.id)">{{ order.orderNo }}</button>
              </template>
              <template v-if="sources.direct">{{ sources.orders.length ? '、' : '' }}调货记录</template>
            </span>
            <template v-if="canApprove && trackedCount">
              <i />
              <span class="is-brand" title="开销售单时按编号 + 数量自动对上；入库满几天还没开单，会在销售单页提醒">{{ trackedCount }} 行追踪开单</span>
            </template>
          </span>
          <span v-if="badges.length" class="badges">
            <span v-for="badge in badges" :key="badge.text" class="tag" :class="`tag--${badge.tone}`">{{ badge.text }}</span>
          </span>
        </template>
      </div>

      <div v-if="lines.length > 0" class="truck-head-right">
        <LocationPicker
          v-if="canApprove && !isReturn && locations.length > 0 && lines.length > 1"
          mode="action"
          :locations="locations"
          :hints="truckLocationHints"
          :allow-empty="anyLocationChosen"
          placeholder="全部放到…"
          pop-title="全部放到"
          empty-action-label="清空已选库位（恢复沿用批次库位）"
          title="把这一车的每一行都放到同一个库位"
          @select="applyLocationToAll"
        />
        <template v-if="canApprove">
          <span v-if="check.blocker" class="why">
            <FluentIcon name="warning" :size="12" />{{ check.blocker }}
          </span>
          <!-- 这一车将入库多少：放在按钮外面，按钮本身固定宽度，各卡片的按钮才一样宽 -->
          <span v-else class="approve-sum tnum">{{ check.selected.length }} 行 · {{ check.qty.toLocaleString() }}{{ unit }}</span>
          <Button
            size="small" class="approve-btn"
            :disabled="!!check.blocker || busy" title="Ctrl+Enter"
            @click="emit('approve')"
          >
            <FluentIcon :name="busy ? 'sync' : 'checkmark'" :size="13" :class="{ spin: busy }" />
            <span>{{ isReturn ? '审核退货' : '审核入库' }}</span>
          </Button>
        </template>
      </div>
    </header>

    <div v-if="!collapsed && lines.length > 0" class="truck-scroll">
      <div class="truck-grid">
        <div class="thead">
          <span />
          <span>商品编号 / 品牌 · 规格</span>
          <template v-if="isReturn">
            <span class="pad">从哪个批次扣</span>
            <span class="pad">库位</span>
            <span class="r">退货量</span>
            <span class="r">实退数量</span>
            <span v-if="canViewCost" class="r pad-r">出库成本</span>
            <span class="pad-addr">地址</span>
            <span class="r pad-r">退货差异</span>
          </template>
          <template v-else>
            <span class="pad">色号 → 入库批次</span>
            <span class="pad" :title="locations.length ? '选填；不选沿用这批货现在的库位' : '还没有库位，到 设置 → 系统字段管理 添加'">
              库位<template v-if="canApprove && !locations.length"> <button type="button" class="col-link" @click="router.push('/settings')">去添加</button></template>
            </span>
            <span class="r">采购量</span>
            <span class="r">实收数量</span>
            <span v-if="canViewCost" class="r pad-r">入库成本单价</span>
            <span class="pad-addr">地址</span>
            <span class="r pad-r">收货差异</span>
          </template>
          <span v-if="canApprove" />
        </div>
        <div
          v-for="line in lines" :key="line.recordId"
          class="line-wrap"
          :class="{
            'is-off': !draftOf(line).on,
            'has-reason': canApprove && !lineCheck(line).error && lineCheck(line).diff !== 0,
            'has-split': canApprove && ((!line.isReturn && !!draftOf(line).splits) || (line.isReturn && !!draftOf(line).batchSplits)),
          }"
        >
          <div class="line">
            <span class="cell-chk">
              <input
                v-if="canApprove" v-model="draftOf(line).on" type="checkbox" class="chk"
                title="取消勾选 = 这一行先不入库，留在队列"
              >
            </span>

            <div class="stack">
              <div class="code-row">
                <b class="code" :title="line.code">{{ line.code }}</b>
                <!-- 追踪开单：开着是品牌色小标签；关着平时不显示，悬停这一行才露出来 -->
                <button
                  v-if="canApprove && !line.isReturn" type="button" class="trk" :class="{ on: draftOf(line).track }"
                  :aria-pressed="draftOf(line).track"
                  :title="draftOf(line).track
                    ? '追踪开单：开销售单时按编号 + 数量自动对上，入库满几天还没开单会在销售单页提醒。点一下不追踪'
                    : '点一下追踪开单：开销售单时按编号 + 数量自动对上，入库满几天还没开单会在销售单页提醒'"
                  @click="draftOf(line).track = !draftOf(line).track"
                >追踪</button>
              </div>
              <span class="sub sub--flush" :title="codeNote(line) || undefined">{{ codeNote(line) }}</span>
            </div>

            <!-- 色号 = 入库批次；退货行支持从多个批次扣 -->
            <div v-if="line.isReturn && draftOf(line).batchSplits" class="stack">
              <button
                v-if="canApprove"
                type="button"
                class="loc-sum"
                :class="{ 'is-err': !!batchSplitCheck(line)?.error }"
                :title="batchSplitSummary(line)"
                @click="focusBatchSplit(line.recordId, 0, 'batch')"
              >{{ draftOf(line).batchSplits!.length }} 个批次</button>
              <span v-else class="ro">{{ draftOf(line).batchSplits!.length }} 个批次</span>
              <span class="sub" :title="batchSplitSummary(line)">
                <span v-if="batchSplitCheck(line)?.error" class="off">{{ batchSplitCheck(line)!.error }}</span>
                <template v-else>{{ batchSplitSummary(line) }}</template>
              </span>
            </div>
            <div v-else class="stack">
              <div v-if="canApprove" class="batch-row">
                <input
                  :value="colorLabel(draftOf(line).batch)"
                  class="fld fld--batch batch-row__input"
                  :class="{ 'is-err': isSingleReturnBatchError(line) }"
                  data-field="batch"
                  :placeholder="dfLabel"
                  autocomplete="off"
                  autocorrect="off"
                  autocapitalize="none"
                  spellcheck="false"
                  :aria-invalid="isSingleReturnBatchError(line) ? 'true' : undefined"
                  :data-new-batch="!line.isReturn && !batchInfo(line).merge ? '' : undefined"
                  @focus="openBatchPop($event, line)"
                  @input="onBatchInput($event.target as HTMLInputElement, line)"
                  @blur="closeBatchPop(line)"
                >
                <button
                  v-if="line.isReturn && canSplitBatches(line)"
                  type="button"
                  class="loc-add"
                  title="从多个批次扣减"
                  aria-label="从多个批次扣减"
                  @click="splitReturnBatches(line)"
                >
                  <FluentIcon name="add" :size="12" />
                </button>
              </div>
              <span v-else class="ro tnum">{{ colorLabel(draftOf(line).batch) }}</span>
              <span class="sub" :title="batchSubTitle(line)">
              <template v-if="batchInfo(line).changedFrom"><s>{{ colorLabel(batchInfo(line).changedFrom) }}</s> →</template>
              <!-- 退货：从已有批次扣，单批不够时可直接点「分批扣」 -->
              <template v-if="line.isReturn">
                <template v-if="batchInfo(line).merge">
                  <template v-if="singleShortage(line)">
                    <span :class="negativePolicy === 'FORBID' ? 'off' : 'new'">现有 {{ batchInfo(line).merge!.qty }}（不够）</span>
                    <template v-if="canApprove && canSplitBatches(line)">
                      · <button type="button" class="linkbtn" @click="splitReturnBatches(line)">分批扣</button>
                    </template>
                  </template>
                  <template v-else>
                    从 {{ colorLabel(batchInfo(line).merge!.colorCode) }} 扣 · 现有 {{ batchInfo(line).merge!.qty }}
                  </template>
                </template>
                <template v-else-if="batchInfo(line).disabled">
                  从 {{ colorLabel(batchInfo(line).disabled) }} 扣（已禁用的批次）
                  <template v-if="canApprove && canSplitBatches(line)">
                    · <button type="button" class="linkbtn" @click="splitReturnBatches(line)">分批扣</button>
                  </template>
                </template>
                <template v-else>
                  <span class="off">库存里没有这个批次</span>
                  <template v-if="canApprove && canSplitBatches(line)">
                    · <button type="button" class="linkbtn" @click="splitReturnBatches(line)">分批扣</button>
                  </template>
                  <template v-else>
                    · {{ batchInfo(line).activeCount ? `点开选已有的 ${batchInfo(line).activeCount} 个批次` : '这个编号没有库存' }}
                  </template>
                </template>
              </template>
              <template v-else-if="batchInfo(line).merge">
                <FluentIcon name="arrow-right" :size="10" class="ok" />
                并入 {{ colorLabel(batchInfo(line).merge!.colorCode) }} · 现有 {{ batchInfo(line).merge!.qty }}
              </template>
              <template v-else-if="batchInfo(line).disabled">
                <span class="off">批次 {{ colorLabel(batchInfo(line).disabled) }} 已禁用</span>
                <template v-if="canApprove">
                  ·
                  <button type="button" class="linkbtn" @click="emit('enableBatch', line, batchInfo(line).disabled)">启用</button>
                  或改批次
                </template>
              </template>
              <template v-else>
                <span class="new">新批次</span>
                <template v-if="canApprove && batchInfo(line).suggest">
                  ·
                  <button type="button" class="linkbtn" @click="adoptSuggestion(line, batchInfo(line).suggest)">
                    库存有 {{ colorLabel(batchInfo(line).suggest) }}？
                  </button>
                </template>
                <template v-else>
                  · {{ batchInfo(line).activeCount ? `已有 ${batchInfo(line).activeCount} 个批次` : '库存里还没有这个编号' }}
                </template>
              </template>
            </span>
          </div>

          <!-- 库位：选填，不选沿用批次现在的库位 -->
          <span v-if="line.isReturn" class="ro muted">—</span>
          <!-- 分放了：显示「2 处」，点一下跳到分放通栏的第一处 -->
          <div v-else-if="draftOf(line).splits" class="stack">
            <button
              v-if="canApprove" type="button" class="loc-sum" :class="{ 'is-err': !!checkSplit(draftOf(line))?.error }"
              :title="splitSummary(line)" @click="focusSplit(line.recordId, 0, 'qty')"
            >{{ draftOf(line).splits!.length }} 处</button>
            <span v-else class="ro">{{ draftOf(line).splits!.length }} 处</span>
            <span class="sub" :title="splitSummary(line)">
              <span v-if="checkSplit(draftOf(line))?.error" class="off">{{ checkSplit(draftOf(line))!.error }}</span>
              <template v-else>{{ splitSummary(line) }}</template>
            </span>
          </div>
          <div v-else class="stack">
            <div v-if="canApprove && locations.length > 0" class="loc-row">
              <LocationPicker
                v-model="draftOf(line).location"
                class="loc-row__picker"
                :locations="locations"
                :hints="lineLocationHints(line)"
                :placeholder="locationInfo(line).emptyLabel"
                :empty-action-label="locationInfo(line).inherited ? '沿用批次当前库位' : '不指定库位'"
                :empty-action-badge="locationInfo(line).inherited"
                :pop-title="`${line.code} · 选择库位`"
                :input-attrs="{ 'data-field': 'location' }"
              />
              <button
                v-if="locations.length > 1" type="button" class="loc-add"
                title="分放到多个库位" aria-label="分放到多个库位" @click="splitLine(line)"
              >
                <FluentIcon name="add" :size="12" />
              </button>
            </div>
            <span v-else class="ro" :class="{ muted: !locationInfo(line).effective }">
              {{ locationInfo(line).effective || '—' }}
            </span>
            <span class="sub" :title="locationInfo(line).note || undefined">{{ locationInfo(line).note }}</span>
          </div>

          <div class="stack">
            <span class="num muted">{{ line.remainingQty }}<span v-if="line.unit" class="unit">{{ line.unit }}</span></span>
            <span v-if="boxTextOf(line, line.remainingQty)" class="sub conv">{{ boxTextOf(line, line.remainingQty) }}</span>
          </div>

          <div class="stack">
            <div class="qty-cell">
              <input
                v-if="canApprove"
                v-model="draftOf(line).receivedQty"
                class="fld fld--num" data-field="qty" inputmode="decimal"
                :class="{ 'is-err': !!lineCheck(line).error, 'is-diff': !lineCheck(line).error && lineCheck(line).diff !== 0 }"
                @focus="($event.target as HTMLInputElement).select()"
                @input="onQtyInput(line)"
              >
              <span v-else class="ro num">{{ draftOf(line).receivedQty }}</span>
              <span v-if="line.unit" class="unit">{{ line.unit }}</span>
            </div>
            <span v-if="boxTextOf(line, draftOf(line).receivedQty)" class="sub conv">{{ boxTextOf(line, draftOf(line).receivedQty) }}</span>
          </div>

          <!-- 退货不填单价：出库成本 = 所选批次的加权平均入库成本（没有就按进价），只读；退货金额作为副标题显示在下方 -->
          <div v-if="canViewCost && line.isReturn" class="stack">
            <template v-if="draftOf(line).batchSplits ? (!!batchSplitCheck(line)?.error || returnCostOf(line, draftOf(line)).cost == null) : (batchStateOf(line.batches, draftOf(line).batch).kind === 'new' || returnCostOf(line, draftOf(line)).cost == null)">
              <span class="ro num muted">—</span>
              <span class="sub sub--r">{{ draftOf(line).batchSplits ? '先完善扣减批次' : '先选库存里的批次' }}</span>
            </template>
            <template v-else>
              <span class="ro num">{{ formatCost(returnCostOf(line, draftOf(line)).cost!) }}</span>
              <span class="sub sub--r tnum" :title="returnCostSubTitle(line)">
                退货 {{ returnAmountText(line) }} · {{ draftOf(line).batchSplits ? '各批均价' : (returnCostOf(line, draftOf(line)).fallback ? '按进价' : '均价') }}
              </span>
            </template>
          </div>
          <div v-else-if="canViewCost" class="stack">
            <input
              v-if="canApprove"
              v-model="draftOf(line).costPrice"
              class="fld fld--num" data-field="cost" inputmode="decimal"
              :class="{ 'is-err': lineCheck(line).costError, 'is-adj': !lineCheck(line).costError && isCostAdjusted(line, draftOf(line)) }"
              @focus="($event.target as HTMLInputElement).select()"
              @blur="onCostBlur(line)"
            >
            <span v-else class="ro num">{{ draftOf(line).costPrice }}</span>
            <span class="sub sub--r tnum" :title="costSubTitle(line)">
              金额 {{ lineAmountText(line) }}<template v-if="isCostAllocated(line, draftOf(line))"> · <span class="is-brand">分摊</span></template><template v-else-if="isCostAdjusted(line, draftOf(line))"> · <span class="is-brand">已调整</span></template><template v-else-if="line.feeRate"> · 含上车</template>
            </span>
          </div>

          <span
            class="addr"
            :class="{ 'is-empty': !addressOf(line) }"
            :title="addressOf(line) || undefined"
          >{{ addressOf(line) || '—' }}</span>

          <div class="diff">
            <template v-if="lineCheck(line).error">
              <span class="d1 is-err">{{ lineCheck(line).error }}</span>
              <span class="d2">{{ lineCheck(line).hint }}</span>
            </template>
            <template v-else-if="lineCheck(line).diff !== 0">
              <span class="d1 tnum">{{ diffLabel(lineCheck(line).diff) }} {{ line.unit }}</span>
              <span class="d2 tnum">
                <template v-if="canViewCost && line.price != null">
                  {{ lineCheck(line).diff < 0 ? (line.isReturn ? '少退 ' : '少收 ') : '' }}¥{{ formatMoney(Math.abs(lineCheck(line).diff) * line.price) }}（按进价）
                </template>
                <template v-else-if="line.isReturn">少退</template>
                <template v-else>{{ lineCheck(line).diff < 0 ? '少收' : '多收' }}</template>
              </span>
            </template>
            <span v-else class="muted dash">—</span>
          </div>

          <button
            v-if="canApprove" type="button" class="edit-btn"
            title="返回到进货管理修改，改完这里自动更新"
            @click="emit('editRecord', line.recordId)"
          >
            <FluentIcon name="edit" :size="14" />
          </button>

        </div>

        <!-- 退货分批通栏：点「从多个批次扣减」后展开，在差异原因上面 -->
        <div
          v-if="canApprove && line.isReturn && draftOf(line).batchSplits"
          class="split"
          :class="{ 'is-err': !!batchSplitCheck(line)?.error }"
        >
          <span class="split-label">从 {{ draftOf(line).batchSplits!.length }} 个批次扣：</span>
          <span
            v-for="(piece, index) in draftOf(line).batchSplits!" :key="index"
            class="piece piece--batch"
            :class="{
              'is-err': !!batchSplitCheck(line)!.pieceErrors[index],
              'is-warn': !batchSplitCheck(line)!.pieceErrors[index] && !!batchSplitCheck(line)!.pieceWarns[index],
            }"
            :title="batchPieceTitle(line, index)"
          >
            <input
              :value="piece.batch ? colorLabel(piece.batch) : ''"
              class="piece-batch"
              :class="{ 'is-empty': !piece.batch.trim() }"
              placeholder="选批次"
              autocomplete="off"
              autocorrect="off"
              autocapitalize="none"
              spellcheck="false"
              :aria-label="`${line.code} 第 ${index + 1} 个退货批次`"
              :aria-invalid="!!batchSplitCheck(line)!.pieceErrors[index] ? 'true' : undefined"
              :data-bsplit="line.recordId"
              :data-index="index"
              data-part="batch"
              @focus="openBatchPop($event, line, index)"
              @input="onBatchSplitInput($event.target as HTMLInputElement, line, index)"
              @blur="closeBatchSplitPop(line, index)"
            >
            <span
              v-if="batchSplitCheck(line)!.stockQtys[index] != null"
              class="piece-stock tnum"
              :class="{
                'is-short': batchSplitCheck(line)!.qtys[index] > batchSplitCheck(line)!.stockQtys[index]! && negativePolicy === 'FORBID',
                'is-warn': batchSplitCheck(line)!.qtys[index] > batchSplitCheck(line)!.stockQtys[index]! && negativePolicy !== 'FORBID',
              }"
              :title="`当前结存 ${batchSplitCheck(line)!.stockQtys[index]}${line.unit}`"
            >余{{ batchSplitCheck(line)!.stockQtys[index] }}</span>
            <input
              :value="batchSplitInputValue(line, index)"
              class="piece-qty"
              :class="{ 'is-auto': piece.auto }"
              inputmode="decimal"
              :aria-label="`${line.code} 第 ${index + 1} 个批次扣减数量`"
              :aria-invalid="!!batchSplitCheck(line)!.pieceErrors[index] ? 'true' : undefined"
              :data-bsplit="line.recordId"
              :data-index="index"
              data-part="qty"
              :title="piece.auto ? '余下：实退减去前面几批，自动算；改了就不再自动算' : ''"
              @focus="($event.target as HTMLInputElement).select()"
              @input="onBatchSplitQty(line, index, $event)"
            >
            <span v-if="line.unit" class="unit">{{ line.unit }}</span>
            <button type="button" class="piece-x" title="去掉这一批" aria-label="去掉这一批" @click="removeBatchSplitPiece(line, index)">
              <FluentIcon name="dismiss" :size="12" />
            </button>
          </span>
          <button
            v-if="draftOf(line).batchSplits!.length < maxReturnBatchSplits(line)"
            type="button" class="linkbtn" @click="addBatchSplitPiece(line)"
          >＋ 再加一批</button>
          <span class="split-sum tnum">
            <span>
              合计 <b :class="{ off: batchSplitCheck(line)!.total !== Number(draftOf(line).receivedQty) }">{{ batchSplitCheck(line)!.total }}</b>
              / 实退 {{ draftOf(line).receivedQty || '—' }}
              <span v-if="!batchSplitCheck(line)!.error" class="ok">✓</span>
              <span v-else class="off">· {{ batchSplitCheck(line)!.error }}</span>
            </span>
            <button type="button" class="linkbtn is-quiet" title="保留第一批，整行从一个批次扣" @click="cancelBatchSplit(line)">取消分批</button>
          </span>
        </div>

        <!-- 分放通栏：选了「分放到多个库位…」才展开，在差异原因上面 -->
        <div
          v-if="canApprove && !line.isReturn && draftOf(line).splits" class="split"
          :class="{ 'is-err': !!checkSplit(draftOf(line))?.error }"
        >
          <span class="split-label">分放到 {{ draftOf(line).splits!.length }} 处：</span>
          <span
            v-for="(piece, index) in draftOf(line).splits!" :key="index"
            class="piece" :class="{ 'is-err': !!checkSplit(draftOf(line))!.pieceErrors[index] }"
            :title="checkSplit(draftOf(line))!.pieceErrors[index]"
          >
            <LocationPicker
              v-model="piece.location"
              variant="piece"
              :locations="locations"
              :hints="lineLocationHints(line)"
              :used-locations="splitUsedLocations(line, index)"
              :allow-empty="false"
              :danger-when-empty="true"
              placeholder="选库位"
              :pop-title="`${line.code} · 第 ${index + 1} 处库位`"
              :input-attrs="{ 'data-split': line.recordId, 'data-index': index, 'data-part': 'loc' }"
            />
            <input
              :value="splitInputValue(line, index)" :class="{ 'is-auto': piece.auto }" inputmode="decimal"
              :data-split="line.recordId" :data-index="index" data-part="qty"
              :title="piece.auto ? '余下：实收减去前面几处，自动算；改了就不再自动算' : ''"
              @focus="($event.target as HTMLInputElement).select()"
              @input="onSplitQty(line, index, $event)"
            >
            <span v-if="line.unit" class="unit">{{ line.unit }}</span>
            <button type="button" class="piece-x" title="去掉这一处" @click="removeSplitPiece(line, index)">
              <FluentIcon name="dismiss" :size="12" />
            </button>
          </span>
          <button
            v-if="draftOf(line).splits!.length < MAX_LOCATION_SPLITS"
            type="button" class="linkbtn" @click="addSplitPiece(line)"
          >＋ 再加一处</button>
          <span class="split-sum tnum">
            <span>
              合计 <b :class="{ off: checkSplit(draftOf(line))!.total !== Number(draftOf(line).receivedQty) }">{{ checkSplit(draftOf(line))!.total }}</b>
              / 实收 {{ draftOf(line).receivedQty || '—' }}
              <span v-if="!checkSplit(draftOf(line))!.error" class="ok">✓</span>
              <span v-else class="off">· {{ checkSplit(draftOf(line))!.error }}</span>
            </span>
            <button type="button" class="linkbtn is-quiet" title="保留第一处的库位，整行放一处" @click="cancelSplit(line)">取消分放</button>
          </span>
        </div>

        <!-- 差异原因：有差异才展开 -->
        <div v-if="canApprove" class="reason">
          <div class="reason-box">
            <span class="reason-label">{{ draftOf(line).diffReason ? '差异原因：' : '差异原因必选：' }}</span>
            <button
              v-for="reason in DIFF_REASONS" :key="reason" type="button"
              class="chip" :class="{ on: draftOf(line).diffReason === reason }"
              @click="toggleReason(line, reason)"
            >{{ reason }}</button>
            <span class="reason-hint"><FluentIcon name="info" :size="12" />{{ shortNote(line) }}</span>
          </div>
        </div>
      </div>
      </div>
    </div>

    <Teleport to="body">
      <div
        v-if="pop.visible && pop.line" ref="popEl" class="ir-batch-pop"
        :style="pop.bottom == null ? { top: `${pop.top}px`, left: `${pop.left}px` } : { bottom: `${pop.bottom}px`, left: `${pop.left}px` }"
        @mousedown.prevent
      >
        <div class="ir-batch-pop__head">
          <b>{{ pop.line.code }}</b>
          <span>的批次 · 共 {{ popModel.total }} 个</span>
          <span v-if="popModel.filter" class="ir-batch-pop__filter">筛选「{{ colorLabel(popModel.filter) }}」</span>
        </div>

        <div class="ir-batch-pop__scroll" :style="{ maxHeight: `${pop.listMax}px` }">
          <!-- 顶上：撞上了禁用批次 → 启用；没有写法相同的批次 → 新建。默认高亮，Enter =「就按我打的」 -->
          <template v-for="item in popModel.top" :key="item.type">
            <button
              type="button" class="ir-batch-pop__act"
              :class="[`is-${item.type}`, { 'is-hl': popModel.flat.indexOf(item) === pop.hl }]"
              @click="pickBatch(popModel.flat.indexOf(item))"
            >
              <template v-if="item.type === 'enable'">
                <span class="ico">⊘</span>
                <span>批次 <b>{{ colorLabel(item.code) }}</b> 已禁用（不会再到货）</span>
                <span class="go">启用并入这批</span>
              </template>
              <template v-else-if="item.type === 'new'">
                <span class="ico">＋</span><span>新建批次 <b>{{ colorLabel(item.code) }}</b></span>
              </template>
            </button>
          </template>
          <div v-if="popModel.top.length" class="ir-batch-pop__sep" />

          <div v-if="popModel.total === 0" class="ir-batch-pop__empty">
            {{ pop.line.isReturn ? '这个编号在库存里还没有任何批次' : '这个编号在库存里还没有任何批次，入库后会新建' }}
          </div>
          <template v-else>
            <div class="ir-batch-pop__cols">
              <span>色号</span><span class="r">结存</span><span>库位</span><span class="r">最近入库</span>
            </div>
            <template v-for="group in popModel.groups" :key="group.title || '__all__'">
              <div v-if="group.title" class="ir-batch-pop__grp">{{ group.title }}<span>{{ group.count }}</span></div>
              <div v-if="group.items.length === 0" class="ir-batch-pop__empty">没有写法相近的批次</div>
              <template v-for="item in group.items" :key="item.type === 'batch' ? item.batch.colorCode : item.type">
                <button
                  v-if="item.type === 'batch'" type="button" class="ir-batch-pop__opt"
                  :class="{
                    'is-hl': popModel.flat.indexOf(item) === pop.hl,
                    'is-sel': item.current,
                    'is-zero': item.batch.qty === 0,
                    'is-used': item.used,
                  }"
                  @click="pickBatch(popModel.flat.indexOf(item))"
                >
                  <span class="c">
                    <span>{{ highlightParts(item.batch.colorCode).before }}<mark>{{ highlightParts(item.batch.colorCode).hit }}</mark>{{ highlightParts(item.batch.colorCode).after }}</span>
                    <span v-if="item.current" class="badge is-cur">当前</span>
                    <span v-else-if="item.used" class="badge is-used">已选</span>
                    <span v-else-if="item.similar" class="badge is-sim">相似</span>
                  </span>
                  <span class="q">{{ item.batch.qty }}</span>
                  <span class="l" :title="batchLocationText(item.batch)">{{ batchLocationText(item.batch) || '—' }}</span>
                  <span class="d">{{ shortDate(item.batch.lastInDate) }}</span>
                </button>
              </template>
            </template>
          </template>

          <template v-for="item in popModel.bottom" :key="item.type">
            <div class="ir-batch-pop__sep" />
            <button
              v-if="item.type === 'restore'" type="button"
              class="ir-batch-pop__act" :class="{ 'is-hl': popModel.flat.indexOf(item) === pop.hl }"
              @click="pickBatch(popModel.flat.indexOf(item))"
            >
              <span class="ico">↺</span><span>改回录入时的 <b>{{ colorLabel(item.code) }}</b></span>
            </button>
          </template>
        </div>

        <div class="ir-batch-pop__foot">
          <span>↑↓ 选择</span><span>{{ pop.splitIndex != null ? 'Enter 确定' : 'Enter 确定并跳下一行' }}</span><span>Esc 关闭</span><span class="sp">打字筛选</span>
        </div>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.truck {
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  overflow: hidden;
  transition: border-color .12s ease;
}
/* 卡片不加阴影（规范）：正在编辑的车只用品牌色边框标出来 */
.truck:focus-within { border-color: var(--fui-brand-border); }
.truck.is-blocked { border-color: var(--fui-warning-stroke); }
.truck.is-done { border-color: var(--fui-success-stroke); }
.tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
.muted { color: var(--fui-text-3); }
.is-brand { color: var(--fui-brand); font-weight: 600; }

/* ── 卡片头：使用 --fui-card-head-bg 统一纯白底色，左右刚性锚定（绝不折行乱跳） ── */
.truck-head {
  display: flex; align-items: center; justify-content: space-between;
  padding: 8px 16px;
  background: var(--fui-card-head-bg);
  border-bottom: 1px solid var(--fui-stroke-2);
}
.truck.is-collapsed .truck-head, .truck.is-done .truck-head { border-bottom: none; }
.truck-head-left {
  display: flex; align-items: center; gap: 10px;
  min-width: 0; flex: 1 1 auto; overflow: hidden;
}
.truck-head-right {
  display: flex; align-items: center; gap: 10px;
  flex-shrink: 0; margin-left: 16px;
}

.fold {
  width: 24px; height: 24px; flex-shrink: 0;
  display: inline-flex; align-items: center; justify-content: center;
  border: none; border-radius: var(--fui-radius-md); background: transparent;
  color: var(--fui-text-3); cursor: pointer;
}
.fold:hover { background: var(--fui-neutral-hover); color: var(--fui-text-1); }
.fold :deep(svg), .fold :deep(i) { transition: transform .12s ease; }
.truck.is-collapsed .fold :deep(svg), .truck.is-collapsed .fold :deep(i) { transform: rotate(-90deg); }
.fold-gap { width: 24px; flex-shrink: 0; }
.supplier {
  flex: 0 1 auto; min-width: 64px; max-width: 280px;
  border: none; background: transparent; padding: 0; cursor: pointer;
  font-family: inherit; font-size: var(--fui-fs-base); font-weight: 600; color: var(--fui-text-1);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.supplier:disabled { cursor: default; }
.meta {
  display: inline-flex; align-items: center; gap: 8px;
  min-width: 0; flex: 0 1 auto; overflow: hidden;
  font-size: var(--fui-fs-sm); color: var(--fui-text-3); white-space: nowrap;
}
.meta > span:not(.src),
.meta > i { flex-shrink: 0; }
.meta .src { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.meta i { width: 3px; height: 3px; border-radius: 50%; background: var(--fui-text-3); opacity: .6; }
.badges { display: inline-flex; gap: 6px; flex-shrink: 0; }
.tag {
  display: inline-flex; align-items: center; height: 20px; padding: 0 6px;
  border-radius: var(--fui-radius-sm); border: none;
  font-size: var(--fui-fs-xs); font-weight: 500; white-space: nowrap;
}
.tag--warn { background: var(--fui-warning-bg); color: var(--fui-warning-fg); }
.tag--brand { background: var(--fui-brand-subtle); color: var(--fui-brand); }
/* 退货卡片：红色，和进货卡片一眼分开 */
.tag--return { flex: none; background: var(--fui-danger-bg); color: var(--fui-danger-fg); }
.why { display: inline-flex; align-items: center; gap: 6px; font-size: var(--fui-fs-sm); font-weight: 500; color: var(--fui-danger-fg); white-space: nowrap; }
/* 固定宽度：文字恒为「审核入库」，数量放在按钮左边的 .approve-sum，所以每张卡片的按钮一样宽 */
.approve-btn { width: 96px; height: 28px; gap: 6px; justify-content: center; white-space: nowrap; flex-shrink: 0; }
.approve-sum { min-width: 96px; text-align: right; font-size: var(--fui-fs-sm); color: var(--fui-text-2); white-space: nowrap; }

/* ── 回执 ── */
.receipt {
  display: flex; align-items: center; gap: 10px;
  padding: 8px 16px;
  background: var(--fui-success-bg); border-bottom: 1px solid var(--fui-success-stroke);
  font-size: var(--fui-fs-sm); color: var(--fui-text-2);
}
/* 整车入完只剩回执时，先供应商名、再回执；部分入库时回执在卡片最上面 */
.truck.is-done { display: flex; flex-direction: column; }
.truck.is-done .receipt { order: 1; border-bottom: none; border-top: 1px solid var(--fui-success-stroke); }
.receipt b { color: var(--fui-text-1); }
.receipt-ok {
  width: 18px; height: 18px; border-radius: 50%; flex-shrink: 0;
  display: inline-flex; align-items: center; justify-content: center;
  background: var(--fui-success-fg); color: var(--fui-on-brand);
}
.receipt-link {
  border: none; background: transparent; padding: 0; cursor: pointer;
  font-size: var(--fui-fs-sm); font-weight: 600; color: var(--fui-brand);
}
.receipt-link:hover { text-decoration: underline; }

/* ── 明细滚动壳：窄屏或含调货地址列时横向滚动，不切掉金额与编辑按钮 ── */
.truck-scroll { overflow-x: auto; }
.truck-grid { min-width: var(--ir-min-w, 0); }

/* ── 明细：极简微表头，避免多卡片视觉沉重 ── */
.thead {
  display: grid; grid-template-columns: var(--ir-cols); align-items: center; column-gap: 10px;
  height: 26px; padding: 0 16px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  font-size: var(--fui-fs-xs); font-weight: 500; color: var(--fui-text-3); white-space: nowrap;
}
.thead .r { text-align: right; }
.thead .pad { padding-left: 8px; }
.thead .pad-addr { padding-left: 32px; }
.thead .pad-r { padding-right: 8px; }
.col-link {
  border: none; background: transparent; padding: 0; cursor: pointer;
  font-family: inherit; font-size: var(--fui-fs-xs); font-weight: 600; color: var(--fui-brand);
}
.col-link:hover { text-decoration: underline; }
.edit-btn {
  width: 28px; height: 28px; justify-self: end;
  display: inline-flex; align-items: center; justify-content: center;
  border: 1px solid transparent; border-radius: var(--fui-radius-md); background: transparent;
  color: var(--fui-text-3); cursor: pointer;
}
.line:hover .edit-btn { border-color: var(--fui-stroke-2); background: var(--fui-neutral-bg-1); }
.line .edit-btn:hover { color: var(--fui-brand); border-color: var(--fui-brand-border); }

/* 各列顶部对齐：每一列的「主行」（输入框 / 编号 / 数字 / 按钮）统一 28px，补充小字都在主行下面。
   原来 align-items: center 会让「输入框 + 小字」的列和只有输入框的列上下错开 */
.line {
  display: grid; grid-template-columns: var(--ir-cols); align-items: start; column-gap: 10px;
  padding: 6px 16px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  font-size: var(--fui-fs-base);
}
.line:hover { background: var(--fui-neutral-hover); }
.line-wrap:last-child .line, .line-wrap.has-reason .line { border-bottom: none; }
.line-wrap.has-reason:last-child .reason { border-bottom: none; }
.line-wrap.is-off .line > *:not(:first-child) { opacity: .45; }
.cell-chk { height: 28px; display: flex; align-items: center; }
.chk { width: 16px; height: 16px; margin: 0; accent-color: var(--fui-brand); cursor: pointer; }
.code-row { display: flex; align-items: center; gap: 6px; min-width: 0; }
/* 追踪开单开关：开着 = 品牌色浅底；关着只在悬停这一行 / 键盘聚焦时露出浅灰胶囊 */
.trk {
  flex: none; height: 20px; padding: 0 6px;
  display: inline-flex; align-items: center;
  border: none; border-radius: var(--fui-radius-full);
  background: var(--fui-neutral-bg-3); color: var(--fui-text-3);
  font: inherit; font-size: var(--fui-fs-xs); font-weight: 500; line-height: 1; cursor: pointer;
  opacity: 0;
}
.line:hover .trk, .trk:focus-visible { opacity: 1; }
.trk:hover { background: var(--fui-brand-subtle); color: var(--fui-brand); }
.trk.on { opacity: 1; background: var(--fui-brand-subtle); color: var(--fui-brand); }
.receipt-track { color: var(--fui-brand); }
.code {
  height: 28px; line-height: 28px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-family: var(--fui-font-number); font-size: var(--fui-fs-base); font-weight: 600; color: var(--fui-text-1);
}
.num { height: 28px; line-height: 28px; text-align: right; justify-self: end; font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
/* 采购量、实收数量后面的单位：小一号灰字，不跟数字抢 */
.unit { margin-left: 2px; font-family: var(--fui-font-base); font-size: var(--fui-fs-xs); color: var(--fui-text-3); }
.qty-cell { display: flex; align-items: center; min-width: 0; }
.qty-cell .fld { flex: 1; min-width: 0; }
.qty-cell .ro { flex: 1; padding-right: 0; }
.qty-cell .unit { flex: none; line-height: 28px; }
/* 数量下面的换算结果（33箱1片）：右边贴齐数字 / 单位 */
.sub.conv { text-align: right; padding: 0; font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
.stack { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.ro { display: block; height: 28px; line-height: 28px; padding: 0 8px; font-weight: 600; color: var(--fui-text-1); }
.ro.num { text-align: right; }
.sub {
  display: block; min-height: 16px; line-height: 16px;
  padding: 0 2px 0 8px;
  font-size: var(--fui-fs-xs); color: var(--fui-text-3);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.sub--r { text-align: right; padding: 0 8px 0 2px; }
.sub--flush { padding: 0; }
.sub .ok { color: var(--fui-success-fg); margin-right: 2px; }
.sub .new { color: var(--fui-warning-fg); font-weight: 600; }
.sub .off { color: var(--fui-danger-fg); font-weight: 600; }
.linkbtn {
  border: none; background: transparent; padding: 0; cursor: pointer;
  font-family: inherit; font-size: var(--fui-fs-xs); font-weight: 600; color: var(--fui-brand);
}
.linkbtn:hover { text-decoration: underline; }

/* 平时像文字，悬停/聚焦才露出输入框 */
.fld {
  width: 100%; height: 28px; padding: 0 6px;
  border: 1px solid transparent; border-radius: var(--fui-radius-md);
  background: transparent; color: var(--fui-text-1);
  font-family: inherit; font-size: var(--fui-fs-base); outline: none;
  transition: border-color .1s ease, background-color .1s ease;
}
.line:hover .fld, .fld:focus { border-color: var(--fui-stroke-1); background: var(--fui-neutral-bg-1); }
.fld:focus { border-color: var(--fui-stroke-focus-1); }
.fld--num { text-align: right; font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; font-weight: 600; }
.fld--batch { font-family: var(--fui-font-number); font-weight: 600; }
.fld--batch::placeholder { color: var(--fui-text-3); font-weight: 400; }
/* 批次输入框 + 退货多批次「+」按钮（同库位行 .loc-row） */
.batch-row { display: flex; align-items: center; gap: 2px; min-width: 0; }
.batch-row__input { flex: 1; min-width: 0; }
/* 库位选择器 + 后面的「分放」按钮 */
.loc-row { display: flex; align-items: center; gap: 2px; min-width: 0; }
.loc-row__picker { flex: 1; min-width: 0; }
.line:hover :deep(.loc-field.is-fld .loc-field__input) { border-color: var(--fui-stroke-1); background: var(--fui-neutral-bg-1); }
.line:hover :deep(.loc-field.is-fld .loc-field__chev) { opacity: 1; }
.loc-add {
  flex-shrink: 0; width: 24px; height: 24px; padding: 0;
  display: inline-flex; align-items: center; justify-content: center;
  border: 1px solid transparent; border-radius: var(--fui-radius-md); background: transparent;
  color: var(--fui-text-3); cursor: pointer;
}
.line:hover .loc-add { border-color: var(--fui-stroke-2); }
.loc-add:hover, .loc-add:focus-visible { border-color: var(--fui-brand-border); background: var(--fui-brand-subtle); color: var(--fui-brand); }
.fld.is-diff { border-color: var(--fui-warning-stroke); background: var(--fui-warning-bg); color: var(--fui-warning-fg); }
.fld.is-adj { border-color: var(--fui-brand-border); background: var(--fui-brand-subtle); color: var(--fui-brand); }
.fld.is-err { border-color: var(--fui-danger-stroke); background: var(--fui-danger-bg); color: var(--fui-danger-fg); }

/* 客户地址：始终占位以对齐所有卡片列位；左边留白避开前列的右对齐单价 / 数量 */
.addr {
  padding: 4px 8px 4px 32px; min-width: 0;
  font-size: var(--fui-fs-base); line-height: 20px; color: var(--fui-text-2);
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
  overflow-wrap: anywhere;
}
.addr.is-empty { color: var(--fui-text-3); }

/* 收货差异右对齐（原型 .r），紧挨着实收数量 */
.diff { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; min-width: 0; padding-right: 8px; font-size: var(--fui-fs-sm); text-align: right; }
.diff .d1, .diff .dash { min-height: 28px; display: flex; align-items: center; justify-content: flex-end; }
.diff .d1 { font-weight: 600; color: var(--fui-warning-fg); }
.diff .d1.is-err { color: var(--fui-danger-fg); font-weight: 600; }
.diff .d2 { font-size: var(--fui-fs-xs); color: var(--fui-text-3); }


/* ── 差异原因：整行黄色通栏（原型 reason-subrow），有差异才显示；选完原因后通栏还在，标签改成「差异原因：」 ── */
.reason {
  display: none;
  padding: 6px 16px 6px 48px;
  background: var(--fui-warning-bg);
  border-bottom: 1px solid var(--fui-warning-stroke);
}
.line-wrap.has-reason .reason { display: block; }
.reason-box { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; font-size: var(--fui-fs-sm); color: var(--fui-text-2); }
.reason-label { font-weight: 600; color: var(--fui-warning-fg); }
.chip {
  height: 22px; padding: 0 10px; border-radius: var(--fui-radius-full);
  border: none; background: var(--fui-neutral-bg-1);
  font-family: inherit; font-size: var(--fui-fs-sm); color: var(--fui-text-1); cursor: pointer;
  transition: background-color .1s ease, color .1s ease;
}
.chip:hover { background: var(--fui-brand-subtle); color: var(--fui-brand); }
.chip.on { background: var(--fui-brand); color: var(--fui-on-brand); font-weight: 600; }
.reason-hint { margin-left: auto; display: inline-flex; align-items: center; gap: 6px; font-size: var(--fui-fs-xs); color: var(--fui-text-3); }

/* ── 分放通栏：位置、节奏同差异原因的黄条，颜色用中性色（这是正常操作，不是警告） ── */
.line-wrap.has-split .line { border-bottom: none; }
.line-wrap.has-split:last-child:not(.has-reason) .split,
.line-wrap.has-split.has-reason .split { border-bottom: none; }
.split {
  display: flex; align-items: center; flex-wrap: wrap; gap: 8px;
  padding: 6px 16px 6px 48px;
  background: var(--fui-neutral-bg-2);
  border-top: 1px dashed var(--fui-stroke-2);
  border-bottom: 1px solid var(--fui-stroke-subtle);
  font-size: var(--fui-fs-sm); color: var(--fui-text-2);
}
.split.is-err { background: var(--fui-danger-bg); border-top-color: var(--fui-danger-stroke); }
.split-label { font-weight: 600; color: var(--fui-text-1); }
.split .off { color: var(--fui-danger-fg); font-weight: 600; }
.split .ok { color: var(--fui-success-fg); font-weight: 600; }
.piece {
  display: inline-flex; align-items: center; gap: 4px; height: 28px; padding: 0 2px 0 4px;
  border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-md); background: var(--fui-neutral-bg-1);
}
.piece.is-err { border-color: var(--fui-danger-stroke); }
.piece.is-warn { border-color: var(--fui-warning-stroke); }
.piece > input {
  width: 56px; height: 22px; border: 1px solid transparent; border-radius: var(--fui-radius-sm);
  background: transparent; color: var(--fui-text-1); font-size: var(--fui-fs-sm); outline: none;
  text-align: right; font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; font-weight: 600;
}
.piece > input.piece-batch { width: 84px; padding: 0 4px; text-align: left; }
.piece > input.piece-batch.is-empty::placeholder { color: var(--fui-danger-fg); font-weight: 400; }
.piece-stock {
  flex-shrink: 0; padding: 0 4px;
  font-size: var(--fui-fs-xs); color: var(--fui-text-3); white-space: nowrap;
}
.piece-stock.is-short { color: var(--fui-danger-fg); font-weight: 600; }
.piece-stock.is-warn { color: var(--fui-warning-fg); font-weight: 600; }
.piece > input:hover { border-color: var(--fui-stroke-1); }
.piece > input:focus { border-color: var(--fui-stroke-focus-1); background: var(--fui-neutral-bg-1); }
/* 自动算的余数：灰色常规字重，用户一改就变成加粗主色 */
.piece > input.is-auto { color: var(--fui-text-3); font-weight: 400; }
.piece-x {
  width: 20px; height: 20px; padding: 0;
  display: inline-flex; align-items: center; justify-content: center;
  border: none; border-radius: var(--fui-radius-sm); background: transparent;
  color: var(--fui-text-3); cursor: pointer;
}
.piece-x:hover { background: var(--fui-neutral-hover); color: var(--fui-danger-fg); }
.split .linkbtn { font-size: var(--fui-fs-sm); }
.linkbtn.is-quiet { color: var(--fui-text-3); font-weight: 500; }
.split-sum { margin-left: auto; display: inline-flex; align-items: center; gap: 12px; white-space: nowrap; }
/* 分放后库位格：按钮样子的摘要 */
.loc-sum {
  width: 100%; height: 28px; padding: 0 6px;
  border: 1px solid var(--fui-brand-border); border-radius: var(--fui-radius-md);
  background: var(--fui-brand-subtle); color: var(--fui-brand);
  font-family: inherit; font-size: var(--fui-fs-base); font-weight: 600; text-align: left; cursor: pointer;
}
.loc-sum.is-err { border-color: var(--fui-danger-stroke); background: var(--fui-danger-bg); color: var(--fui-danger-fg); }

.spin { animation: truck-spin 1s linear infinite; }
@keyframes truck-spin { to { transform: rotate(360deg); } }
</style>

<!-- 批次下拉 Teleport 到 body，scoped 样式够不着，单独一段 -->
<style>
/* 原型 specs/002-inventory/prototypes/batch-picker.html 方案 A。四列：色号 · 结存 · 库位 · 最近入库 */
.ir-batch-pop {
  position: fixed; z-index: var(--fui-z-overlay); width: 440px;
  display: flex; flex-direction: column; overflow: hidden;
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-lg);
  box-shadow: var(--fui-shadow-flyout);
  font-size: var(--fui-fs-base); color: var(--fui-text-2);
}
.ir-batch-pop__head {
  display: flex; align-items: center; gap: 4px; padding: 8px 12px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  font-size: var(--fui-fs-sm); color: var(--fui-text-3); white-space: nowrap;
}
.ir-batch-pop__head b { font-family: var(--fui-font-number); color: var(--fui-text-1); }
.ir-batch-pop__filter { margin-left: auto; color: var(--fui-brand); }
.ir-batch-pop__scroll { overflow-y: auto; padding: 4px; }
.ir-batch-pop__foot {
  display: flex; gap: 12px; padding: 6px 12px;
  border-top: 1px solid var(--fui-stroke-subtle); background: var(--fui-neutral-bg-2);
  font-size: var(--fui-fs-xs); color: var(--fui-text-3); white-space: nowrap;
}
.ir-batch-pop__foot .sp { margin-left: auto; }

.ir-batch-pop__cols,
.ir-batch-pop__opt { display: grid; grid-template-columns: 1fr 56px 72px 64px; align-items: center; column-gap: 12px; }
.ir-batch-pop__cols { padding: 4px 8px 2px; font-size: var(--fui-fs-xs); color: var(--fui-text-disabled); }
.ir-batch-pop__cols .r { text-align: right; }
.ir-batch-pop__grp { display: flex; gap: 6px; padding: 8px 8px 4px; font-size: var(--fui-fs-xs); font-weight: 600; color: var(--fui-text-3); }
.ir-batch-pop__grp span { font-weight: 400; }

.ir-batch-pop__opt {
  width: 100%; height: 32px; padding: 0 8px;
  border: none; border-radius: var(--fui-radius-md); background: transparent;
  font: inherit; color: var(--fui-text-2); text-align: left; cursor: pointer;
}
.ir-batch-pop__opt:hover, .ir-batch-pop__opt.is-hl { background: var(--fui-neutral-hover); }
.ir-batch-pop__opt .c { display: flex; align-items: center; gap: 6px; min-width: 0; font-family: var(--fui-font-number); font-weight: 600; color: var(--fui-text-1); }
.ir-batch-pop__opt .c mark { background: none; color: var(--fui-brand); font-weight: 600; }
.ir-batch-pop__opt .q { text-align: right; font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; color: var(--fui-text-1); }
.ir-batch-pop__opt .l,
.ir-batch-pop__opt .d { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.ir-batch-pop__opt .d { text-align: right; font-family: var(--fui-font-number); }
.ir-batch-pop__opt.is-zero .c,
.ir-batch-pop__opt.is-zero .q,
.ir-batch-pop__opt.is-used .c { color: var(--fui-text-3); }
.ir-batch-pop__opt.is-sel .c { color: var(--fui-brand); }
.ir-batch-pop__opt .badge {
  display: inline-flex; align-items: center; height: 18px; padding: 0 6px; border-radius: var(--fui-radius-sm);
  font-family: var(--fui-font-base); font-size: var(--fui-fs-xs); font-weight: 500; white-space: nowrap;
}
.ir-batch-pop__opt .badge.is-cur { background: var(--fui-brand-subtle); color: var(--fui-brand); }
.ir-batch-pop__opt .badge.is-used { background: var(--fui-neutral-bg-3); color: var(--fui-text-3); }
.ir-batch-pop__opt .badge.is-sim { background: var(--fui-warning-bg); color: var(--fui-warning-fg); }

/* 动作行：新建 / 启用（顶上）、改回录入时的（底下） */
.ir-batch-pop__act {
  display: flex; align-items: center; gap: 8px; width: 100%; height: 32px; padding: 0 8px;
  border: none; border-radius: var(--fui-radius-md); background: transparent;
  font: inherit; color: var(--fui-text-2); text-align: left; cursor: pointer; white-space: nowrap;
}
.ir-batch-pop__act:hover, .ir-batch-pop__act.is-hl { background: var(--fui-neutral-hover); }
.ir-batch-pop__act b { font-family: var(--fui-font-number); color: var(--fui-text-1); }
.ir-batch-pop__act .ico { width: 16px; text-align: center; color: var(--fui-text-3); }
.ir-batch-pop__act.is-new .ico,
.ir-batch-pop__act.is-new b { color: var(--fui-warning-fg); }
.ir-batch-pop__act.is-enable .ico,
.ir-batch-pop__act.is-enable b { color: var(--fui-danger-fg); }
.ir-batch-pop__act.is-enable .go { margin-left: auto; font-weight: 600; color: var(--fui-brand); }
.ir-batch-pop__sep { height: 1px; margin: 4px; background: var(--fui-stroke-subtle); }
.ir-batch-pop__empty { padding: 12px 8px; font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
</style>
