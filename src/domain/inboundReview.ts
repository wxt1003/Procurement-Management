/**
 * 待入库审核的纯逻辑：行内草稿、校验、批次匹配、默认入库单价、组装过账数据。
 *
 * 从界面里抽出来是为了能单测——「按钮为什么是灰的」「提示说缺什么」都从这里算，
 * 界面只负责显示。后端（stockInbound.ts approveInbound）会把同样的规则再校一遍，
 * 这里的校验只是让人在点之前就知道缺什么，不是安全边界。
 */
import type { PendingInboundLine, StockBatch, StockInboundItem, StockInboundLineDto, StockInboundOrder } from '../types'

export const DIFF_REASONS = ['破损', '少发', '规格不符', '色号不符', '其他'] as const

/** 色号留空 = 这个批次。与后端 DEFAULT_COLOR_CODE 一致 */
export const DEFAULT_BATCH = 'DF'

/** 一行在界面上的编辑态。按 recordId 存，刷新队列不会把用户录的值冲掉 */
export interface InboundLineDraft {
  /** 勾上才入库；没勾的行留在队列 */
  on: boolean
  receivedQty: string
  /** 入到哪个批次（色号） */
  batch: string
  /** 入库单价。不能看成本时为空串，过账时不传、由后端按进价 + 上车费 */
  costPrice: string
  /** 放到哪个库位。空串 = 沿用所并入批次现在的库位（见 effectiveLocation） */
  location: string
  /** 分放到几处（2 ~ 4 处）；null = 只放一处，就是 location */
  splits: InboundSplitDraft[] | null
  diffReason: string
  /**
   * 追踪开单（2026-10-29）：调货是给某个客户定制的，默认开；采购单备货默认关。
   * 开着的行审核后进池子，开销售单时按编号 + 数量自动划掉，满天数没开单在销售单页提醒
   */
  track: boolean
  /**
   * 自动预填的入库单价（默认单价，或按费用分摊算的）。costPrice 还等于它 = 没人手改过：
   * 别人算了费用分摊、队列刷新后，没手改过的行跟着换成分摊后的单价，手改过的不动（见 syncDraftCost）
   */
  autoCost: string
}

/** 分放的一处。最后一处默认是「余下」（auto）：实收减去前面几处，用户一改就不再自动算 */
export interface InboundSplitDraft {
  location: string
  qty: string
  auto: boolean
}

/** 一行最多分放几处，同后端 MAX_INBOUND_LOCATION_SPLITS（2026-10-27 用户定） */
export const MAX_LOCATION_SPLITS = 4

const round2 = (value: number) => Math.round(value * 100) / 100
const round4 = (value: number) => Math.round(value * 10000) / 10000

/** 默认入库单价 = 进价 + 上车费。不能看成本时（进价为 null）返回 null */
export function defaultCostPrice(line: Pick<PendingInboundLine, 'price' | 'feeRate'>): number | null {
  if (line.price == null) return null
  return round2(line.price + (line.feeRate ?? 0))
}

/** 按费用分摊算的入库单价 = 进价 + 上车费 + 每单位分摊。没分摊过、不能看成本时返回 null */
export function allocatedCostPrice(line: Pick<PendingInboundLine, 'price' | 'feeRate' | 'allocatedUnitFee'>): number | null {
  if (line.price == null || line.allocatedUnitFee == null) return null
  return round2(line.price + (line.feeRate ?? 0) + line.allocatedUnitFee)
}

/** 预填的入库单价：算过费用分摊的用分摊后的，否则 进价 + 上车费 */
export function autoCostPrice(line: Pick<PendingInboundLine, 'price' | 'feeRate' | 'allocatedUnitFee'>): number | null {
  return allocatedCostPrice(line) ?? defaultCostPrice(line)
}

/** 单价按分显示、按分提交——库存流水的成本就是整数分 */
export function formatCost(value: number): string {
  return round2(value).toFixed(2)
}

export function createDraft(line: PendingInboundLine): InboundLineDraft {
  const cost = autoCostPrice(line)
  const costPrice = cost == null ? '' : formatCost(cost)
  return {
    on: true,
    // 预填应收量：绝大多数情况直接就对，不用动
    receivedQty: String(line.remainingQty),
    batch: line.colorCode.trim() || DEFAULT_BATCH,
    costPrice,
    location: '',
    splits: null,
    diffReason: '',
    track: !line.orderId && !line.isReturn,
    autoCost: costPrice,
  }
}

/**
 * 队列刷新后对齐已有草稿的单价：预填值变了（别人算了费用分摊、分摊作废）而这行没手改过，就换成新的预填值；
 * 手改过的保持不动。返回是否改了
 */
export function syncDraftCost(line: PendingInboundLine, draft: InboundLineDraft): boolean {
  const cost = autoCostPrice(line)
  const next = cost == null ? '' : formatCost(cost)
  if (next === draft.autoCost) return false
  const untouched = draft.costPrice === draft.autoCost
  draft.autoCost = next
  if (!untouched) return false
  draft.costPrice = next
  return true
}

/** 这一行的单价正是费用分摊算出来的 */
export function isCostAllocated(line: PendingInboundLine, draft: InboundLineDraft): boolean {
  const cost = allocatedCostPrice(line)
  if (cost == null || draft.costPrice.trim() === '') return false
  return round2(Number(draft.costPrice)) === cost
}

/** 入库回执：入库后卡片原地显示的那一条 */
export interface InboundReceipt {
  orderId: number
  orderNo: string
  lineCount: number
  qty: number
  diff: number
  cost: number | null
  /** 这车还有几行没勾、留在队列 */
  left: number
  /** 数量单位。整车入完后卡片上没有明细行了，单位要跟着回执存 */
  unit: string
  /** 这次有几行进了调货开单追踪池 */
  tracked: number
}

/* ── 批次 ─────────────────────────────────────────────────── */

/** 比较用：不分大小写，忽略空格、横线、下划线 */
export function batchKey(value: string): string {
  return (value.trim() || DEFAULT_BATCH).toUpperCase().replace(/[\s\-_]/g, '') || DEFAULT_BATCH
}

const digitsOf = (value: string) => value.replace(/\D/g, '')

/**
 * 「2」和「AM2」这种**可能**是同一批的写法：一个是另一个的结尾，或数字部分相同。
 * 写法相同的（a2 / A2）不算——那是同一批；DF 不参与。
 */
export function isSimilarBatch(a: string, b: string): boolean {
  const x = batchKey(a)
  const y = batchKey(b)
  if (x === y || x === DEFAULT_BATCH || y === DEFAULT_BATCH) return false
  const digits = digitsOf(x)
  return x.endsWith(y) || y.endsWith(x) || (digits !== '' && digits === digitsOf(y))
}

export type BatchState =
  | { kind: 'merge'; colorCode: string; qty: number }
  /** 撞上了已禁用的批次：同一色号新建不了（会并进禁用那一格），只能改批次或先启用 */
  | { kind: 'disabled'; colorCode: string }
  | { kind: 'new'; suggest: string; existing: number }

/**
 * 这一行会并入已有批次，还是新建一个。
 *
 * 写法不同但显然是同一批（a2 / A2、A-2 / A2）算并入。
 * 「2」和「AM2」这种**可能**是同一批的只给提示（suggest），由审核人拍板——
 * 用户明确不要系统记住或自动合并这种对应关系。
 */
export function batchStateOf(batches: StockBatch[], batch: string): BatchState {
  const key = batchKey(batch)
  // 已禁用的批次不参与并入、不参与「相似」提示——它们不会再到货
  const active = batches.filter(item => !item.disabled)
  const hit = active.find(item => batchKey(item.colorCode) === key)
  if (hit) return { kind: 'merge', colorCode: hit.colorCode, qty: hit.qty }
  const off = batches.find(item => item.disabled && batchKey(item.colorCode) === key)
  if (off) return { kind: 'disabled', colorCode: off.colorCode }
  if (key === DEFAULT_BATCH) return { kind: 'new', suggest: '', existing: active.length }
  const similar = active.find(item => isSimilarBatch(item.colorCode, batch))
  return { kind: 'new', suggest: similar?.colorCode ?? '', existing: active.length }
}

/** 写法上是同一批的，对齐成库存里的写法；否则原样（去首尾空格，空 = DF） */
export function alignBatch(batches: StockBatch[], batch: string): string {
  const state = batchStateOf(batches, batch)
  return state.kind === 'new' ? (batch.trim() || DEFAULT_BATCH) : state.colorCode
}

/* ── 库位 ─────────────────────────────────────────────────── */

/**
 * 并入的批次现在放在哪。补货多半放回老地方，所以没选库位时沿用它；
 * 跟着批次走而不是在建草稿时抄一份——审核人改了批次，沿用的库位也要跟着变。
 */
export function inheritedLocation(line: PendingInboundLine, draft: InboundLineDraft): string {
  const state = batchStateOf(line.batches, draft.batch)
  if (state.kind !== 'merge') return ''
  return line.batches.find(item => item.colorCode === state.colorCode)?.location ?? ''
}

/** 实际要记的库位：选了用选的，没选沿用批次的，都没有就是空串（不指定） */
export function effectiveLocation(line: PendingInboundLine, draft: InboundLineDraft): string {
  return draft.location.trim() || inheritedLocation(line, draft)
}

/* ── 分放到多个库位（原型 inbound-split-location.html，2026-10-27 用户定） ── */

/** 第 index 处放多少。「余下」那一处 = 实收 − 其他各处 */
export function splitQtyOf(draft: InboundLineDraft, index: number): number {
  const splits = draft.splits ?? []
  const piece = splits[index]
  if (!piece) return NaN
  const text = piece.qty.trim()
  if (!piece.auto) return text === '' ? NaN : Number(text)
  const others = splits.reduce((sum, item, i) => (i === index ? sum : sum + (Number(item.qty) || 0)), 0)
  return round4(Number(draft.receivedQty) - others)
}

export interface SplitCheck {
  /** 各处数量（余下那一处是算出来的） */
  qtys: number[]
  total: number
  /** 每一处的问题，空串 = 没问题 */
  pieceErrors: string[]
  /** 这一行分放的问题，空串 = 能入库 */
  error: string
}

/** 不分放时返回 null */
export function checkSplit(draft: InboundLineDraft): SplitCheck | null {
  const splits = draft.splits
  if (!splits) return null
  const qtys = splits.map((_, index) => splitQtyOf(draft, index))
  const total = round4(qtys.reduce((sum, qty) => sum + (Number.isFinite(qty) ? qty : 0), 0))
  const names = splits.map(piece => piece.location)
  const dupes = new Set(names.filter((name, index) => name && names.indexOf(name) !== index))
  const pieceErrors = splits.map((piece, index) =>
    !piece.location ? '没选库位'
      : dupes.has(piece.location) ? '库位重复'
        : !(qtys[index] > 0) ? '数量要大于 0'
          : '')
  let error = ''
  if (pieceErrors.includes('没选库位')) error = '有库位没选'
  else if (dupes.size) error = '库位重复'
  else if (pieceErrors.some(Boolean)) error = '有数量不大于 0'
  else if (total !== Number(draft.receivedQty)) error = '数量和实收对不上'
  return { qtys, total, pieceErrors, error }
}

/** 开始分放：第一处是原来选的（或沿用的）库位、数量等于实收，第二处空着、是余下 */
export function startSplit(line: PendingInboundLine, draft: InboundLineDraft) {
  draft.splits = [
    { location: effectiveLocation(line, draft), qty: draft.receivedQty, auto: false },
    { location: '', qty: '', auto: true },
  ]
}

/** 不分放了：整行放到留下的那一处（默认第一处）；那一处就是沿用的库位时回到「沿用」 */
export function endSplit(line: PendingInboundLine, draft: InboundLineDraft, keep = 0) {
  const location = draft.splits?.[keep]?.location ?? ''
  draft.splits = null
  draft.location = location === inheritedLocation(line, draft) ? '' : location
}

/** 再加一处：新的一处接着当余下，原来的余下保留当前数字、变成实的 */
export function addSplit(draft: InboundLineDraft) {
  const splits = draft.splits
  if (!splits || splits.length >= MAX_LOCATION_SPLITS) return
  const last = splits.length - 1
  if (splits[last].auto) {
    const qty = splitQtyOf(draft, last)
    splits[last] = { ...splits[last], qty: Number.isFinite(qty) ? String(qty) : '', auto: false }
  }
  splits.push({ location: '', qty: '', auto: true })
}

/** 去掉一处；删的是余下，让新的最后一处接着算。只剩一处时收起分放 */
export function removeSplit(line: PendingInboundLine, draft: InboundLineDraft, index: number) {
  const splits = draft.splits
  if (!splits) return
  const [removed] = splits.splice(index, 1)
  if (removed?.auto && splits.length) splits[splits.length - 1].auto = true
  if (splits.length <= 1) endSplit(line, draft, 0)
}

/* ── 校验 ─────────────────────────────────────────────────── */

export interface LineCheck {
  /** 数量错误，非空时这一行不能入库 */
  error: string
  hint: string
  /** 实收 − 应收 */
  diff: number
  /** 有差异但还没选原因 */
  needReason: boolean
  /** 单价填得不对 */
  costError: boolean
}

export function checkLine(line: PendingInboundLine, draft: InboundLineDraft, withCost: boolean): LineCheck {
  const costText = draft.costPrice.trim()
  const cost = Number(costText)
  // 退货行不填单价：后端按这批货的加权平均入库成本出库
  const costError = withCost && !line.isReturn && (costText === '' || !Number.isFinite(cost) || cost < 0)

  const text = draft.receivedQty.trim()
  const qty = Number(text)
  if (text === '' || !Number.isFinite(qty) || qty <= 0) {
    return line.isReturn
      ? { error: '实退须大于 0', hint: '这次没退就取消勾选', diff: 0, needReason: false, costError }
      : { error: '实收须大于 0', hint: '整行没到货就取消勾选', diff: 0, needReason: false, costError }
  }
  if (qty > line.remainingQty) {
    return line.isReturn
      ? { error: `超过应退 ${line.remainingQty}`, hint: '多退的货另录一条退货记录', diff: 0, needReason: false, costError }
      : { error: `超过应收 ${line.remainingQty}`, hint: '多到的货另录一条进货记录', diff: 0, needReason: false, costError }
  }
  const diff = round4(qty - line.remainingQty)
  return { error: '', hint: '', diff, needReason: diff !== 0 && !draft.diffReason, costError }
}

/**
 * 退货行的出库成本单价：所选批次的加权平均入库成本；这批没有带成本的入库时按进价（fallback），
 * 口径同后端 approveInbound。不能看成本时 cost 为 null
 */
export function returnCostOf(line: PendingInboundLine, draft: InboundLineDraft): { cost: number | null; fallback: boolean } {
  const batchCost = line.batchCosts?.[alignBatch(line.batches, draft.batch)]
  if (batchCost != null) return { cost: batchCost, fallback: false }
  return { cost: line.price, fallback: true }
}

export function isCostAdjusted(line: PendingInboundLine, draft: InboundLineDraft): boolean {
  const base = defaultCostPrice(line)
  if (base == null || draft.costPrice.trim() === '') return false
  return round2(Number(draft.costPrice)) !== base
}

/** 这一行的入库金额（实收 × 入库单价），按分取整。数量或单价不对时为 null */
export function lineAmount(draft: InboundLineDraft): number | null {
  const qty = Number(draft.receivedQty)
  const cost = Number(draft.costPrice)
  if (!(qty > 0) || draft.costPrice.trim() === '' || !Number.isFinite(cost) || cost < 0) return null
  return round2(qty * round2(cost))
}

export interface GroupCheck {
  selected: PendingInboundLine[]
  qty: number
  diff: number
  /** 勾选行的入库成本合计；有行算不出时为 null */
  cost: number | null
  /** 不能入库的原因，空串 = 可以入库 */
  blocker: string
}

export function checkGroup(
  lines: PendingInboundLine[],
  draftOf: (line: PendingInboundLine) => InboundLineDraft,
  withCost: boolean,
): GroupCheck {
  const selected = lines.filter(line => draftOf(line).on)
  let badQty = 0
  let badCost = 0
  let noReason = 0
  let disabledBatch = 0
  let noBatch = 0
  /** 分放的问题：第一种问题和它的行数 */
  let splitError = ''
  let splitErrorCount = 0
  let qty = 0
  let diff = 0
  let cost: number | null = withCost ? 0 : null
  for (const line of selected) {
    const draft = draftOf(line)
    const check = checkLine(line, draft, withCost)
    if (check.costError) badCost += 1
    if (check.error) { badQty += 1; continue }
    if (check.needReason) noReason += 1
    const split = line.isReturn ? null : checkSplit(draft)
    if (split?.error) {
      if (!splitError) splitError = split.error
      if (split.error === splitError) splitErrorCount += 1
    }
    const batchKind = batchStateOf(line.batches, draft.batch).kind
    // 退货只能从库存里已有的批次扣（禁用的批次也能退）；进货不能并进禁用的批次
    if (line.isReturn ? batchKind === 'new' : batchKind === 'disabled') {
      if (line.isReturn) noBatch += 1
      else disabledBatch += 1
    }
    qty = round4(qty + Number(draft.receivedQty))
    diff = round4(diff + check.diff)
    // 退货行没有入库成本，合计不算它
    if (cost != null && !line.isReturn) {
      const amount = lineAmount(draft)
      cost = amount == null ? null : round2(cost + amount)
    }
  }
  const isReturn = lines.some(line => line.isReturn)
  let blocker = ''
  if (selected.length === 0) blocker = isReturn ? '没有勾选要退的行' : '没有勾选要入库的行'
  else if (badQty) blocker = `${badQty} 行${isReturn ? '实退' : '实收'}数量有误`
  else if (noBatch) blocker = `${noBatch} 行的批次库存里没有，退货要从已有批次里扣`
  else if (splitError) blocker = `${splitErrorCount} 行分放${splitError}`
  else if (disabledBatch) blocker = `${disabledBatch} 行的批次已禁用，改成别的批次或先启用`
  else if (badCost) blocker = `${badCost} 行入库单价有误`
  else if (noReason) blocker = `还有 ${noReason} 行没选差异原因`
  return { selected, qty, diff, cost, blocker }
}

/** 组装过账数据。不能看成本时不传单价，由后端按进价 + 上车费 */
export function buildApproveLines(
  lines: PendingInboundLine[],
  draftOf: (line: PendingInboundLine) => InboundLineDraft,
  withCost: boolean,
): StockInboundLineDto[] {
  return lines.map(line => {
    const draft = draftOf(line)
    const qty = Number(draft.receivedQty)
    const dto: StockInboundLineDto = {
      recordId: line.recordId,
      receivedQty: qty,
      colorCode: alignBatch(line.batches, draft.batch),
      diffReason: qty !== line.remainingQty ? draft.diffReason : '',
    }
    // 退货行不传库位、单价：货是往外退的，出库成本后端按批次加权平均算
    if (line.isReturn) return dto
    if (draft.track) dto.track = true
    if (draft.splits) {
      dto.locations = draft.splits.map((piece, index) => ({ location: piece.location, qty: round4(splitQtyOf(draft, index)) }))
      return withCost ? { ...dto, costPrice: round2(Number(draft.costPrice)) } : dto
    }
    const location = effectiveLocation(line, draft)
    if (location) dto.location = location
    if (withCost) dto.costPrice = round2(Number(draft.costPrice))
    return dto
  })
}

/** 入库明细的库位怎么写：分放的逐处带数量「A-01 80、B-02 40」，只放一处就是库位名 */
export function inboundLocationText(item: Pick<StockInboundItem, 'location' | 'locationSplits'>): string {
  const splits = item.locationSplits ?? []
  if (splits.length > 1) return splits.map(piece => `${piece.location} ${piece.qty}`).join('、')
  return item.location
}

export interface InboundItemSummaryView {
  /** 前两个不重复商品编号，如「1261、2507」；无明细时为空串 */
  codes: string
  /** 尾部计数，如「等共6项商品」或「共2项商品」；无明细时为空串 */
  countText: string
  /** 是否有未展示的商品编号（已加「等」字，无需额外间距） */
  truncated: boolean
  /** 悬停完整明细（每行一个商品） */
  title: string
}

const INBOUND_SUMMARY_LIMIT = 2

/** 入库单历史「入库摘要」：展示前 2 个不重复编号 + 「等共 N 项商品」；悬停看全部明细 */
export function inboundItemSummaryView(
  order: Pick<StockInboundOrder, 'itemCount' | 'itemSummaries'>,
): InboundItemSummaryView {
  const items = order.itemSummaries ?? []
  const totalCount = order.itemCount || items.length
  if (totalCount <= 0) return { codes: '', countText: '', truncated: false, title: '' }

  const uniqueCodes: string[] = []
  const seen = new Set<string>()
  for (const item of items) {
    const code = item.code.trim()
    if (code && !seen.has(code)) {
      seen.add(code)
      uniqueCodes.push(code)
    }
  }
  const truncated = uniqueCodes.length > INBOUND_SUMMARY_LIMIT
  const codes = uniqueCodes.slice(0, INBOUND_SUMMARY_LIMIT).join('、')
  const countText = `${truncated ? '等' : ''}共${totalCount}项商品`
  const title = items
    .map((item) => {
      const color = item.colorCode && item.colorCode !== DEFAULT_BATCH ? `（${item.colorCode}）` : ''
      return `${item.code}${color}${color ? '' : ' '}× ${item.qty}${item.unit}`
    })
    .join('\n')
  return { codes, countText, truncated, title }
}

/* ── 日期 ─────────────────────────────────────────────────── */

const WEEKDAYS = '日一二三四五六'

/** 队列里的日期分段标题：「今天 · 9月23日 周三」，age = 距今天数 */
export function describeQueueDay(date: string, today: string) {
  const day = new Date(`${date}T00:00:00`)
  const base = new Date(`${today}T00:00:00`)
  const age = Math.round((base.getTime() - day.getTime()) / 86400000)
  const label = `${day.getMonth() + 1}月${day.getDate()}日 周${WEEKDAYS[day.getDay()]}`
  const name = age === 0 ? '今天' : age === 1 ? '昨天' : ''
  return { label: name ? `${name} · ${label}` : label, age }
}

/**
 * 待审核入库卡片明细的 CSS grid 列定义。
 * · 「地址」列始终展示并吸收宽屏剩余空间，保证所有卡片（无论有无调货地址）列位严格一致，
 *   「入库成本单价」等核心列位置始终固定不动；
 * · 「商品编号」设上限 220px，避免与「色号 → 入库批次」之间出现大段空白；
 * · 「色号 → 入库批次 / 库位 / 实收数量 / 入库成本单价」保持紧凑定宽，一屏扫完；
 * · 末列编辑按钮宽 `minmax(32px, 142px)` 且右对齐，宽屏时把「收货差异」往左收拢 110px，避免太靠右。
 */
export function inboundGridColumns(canViewCost: boolean, canApprove: boolean): string {
  const costCol = canViewCost ? '128px ' : ''
  const diffCol = canViewCost ? '140px' : '112px'
  const base = `34px minmax(150px, 220px) 144px 115px 80px 90px ${costCol}minmax(160px, 1fr) ${diffCol}`
  return canApprove ? `${base} minmax(32px, 142px)` : base
}

/** 对应 inboundGridColumns 的最小总宽（列最小宽 + 10px 列间距 + 左右 16px 内边距），窄屏横向滚动防裁切 */
export function inboundGridMinWidth(canViewCost: boolean, canApprove: boolean): number {
  const widths = [34, 150, 144, 115, 80, 90]
  if (canViewCost) widths.push(128)
  widths.push(160, canViewCost ? 140 : 112)
  if (canApprove) widths.push(32)
  const tracks = widths.reduce((sum, w) => sum + w, 0)
  const gaps = (widths.length - 1) * 10
  return tracks + gaps + 32
}
