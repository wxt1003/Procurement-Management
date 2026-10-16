/**
 * 地址时间线：单据详情（getSalesOrder）带出这张单所在**地址**发生过的所有事，从新到旧。
 * 原型见 specs/002-inventory/prototypes/lineage.html（demo v2，2026-10-10 用户定：从新到旧、退货不分摊）。
 *
 * 全部由现有数据拼出来，不另存一份：
 * · 出库单 / 退货单 / 红冲单过账：单头的 posted_*，明细行、退货来源原单（sales_return_sources）
 * · 补登收款 / 退款：单头的 paid_*；过账时就登记的写在过账那条里，不单独成条
 * · 作废：sales_order_events 的 VOID，事件表上线前作废的退回 updated_at
 * · 地址账本：这个账本的全部流水（记欠款、冲减、收款），**含已删除的**——删除另起一条；改流水来自事件表
 * · 账本流水、作废的操作人：sales_order_events（2026-10-09 起才记，之前的为空）；每日流水同步来的收款标出来源
 * · 最前面一条「现在」：地址账本余额
 *
 * 草稿不列（没过账的不算发生）；散客单不做（散客共用一个内置账本，地址只是随单填的）。
 */
import { type AppDatabase } from './core'
import { ACCOUNT_ENTRY_DEBT_SOURCE } from './money/debt'
import type { SalesDocType, SalesOrder } from './sales'

export type SalesTimelineKind = 'POST' | 'PAID' | 'VOID' | 'DEBT' | 'PAYMENT' | 'WRITE_OFF' | 'TX_EDIT' | 'TX_DELETE' | 'LEDGER'

export interface SalesTimelineLink {
  id: number
  orderNo: string
}

export interface SalesTimelineLine {
  code: string
  colorCode: string
  qty: number
  unit: string
}

export interface SalesTimelineEvent {
  kind: SalesTimelineKind
  /** 本地时间 YYYY-MM-DD HH:MM:SS；LEDGER（「现在」）为空串 */
  at: string
  /** 空串 = 没记操作人（事件表上线前的账本流水 / 作废） */
  operatorName: string
  /** 这件事是哪张单的：过账、补登、作废是单据本身；账本流水是它挂的那张（挂不上为空） */
  doc: (SalesTimelineLink & { docType: SalesDocType }) | null
  /** POST 单据合计 · PAID 实收 / 实退 · DEBT 流水金额（冲减为负）· PAYMENT 收款金额 · LEDGER 账本余额 */
  amountCents: number
  /** POST：明细（最多 8 行），lineCount 是总行数 */
  lines: SalesTimelineLine[]
  lineCount: number
  /** POST：过账时就登记了收款 / 退款 */
  paidAtPost: boolean
  methods: string[]
  paidDate: string
  roundOffCents: number
  /** PAID / DEBT：比单据过账晚几天（按日期） */
  daysAfterPost: number
  reason: string
  /** 退货单 POST：来源原单；红冲单 POST：被冲的原单 */
  sources: SalesTimelineLink[]
  /** 账本流水挂的单号在系统里找不到单据（旧系统迁来的） */
  refNo: string
  /** TX_EDIT / TX_DELETE：动的是哪类流水 */
  txType: 'DEBT' | 'PAYMENT' | 'WRITE_OFF' | ''
  /** PAYMENT：收款方式；WRITE_OFF：减免原因；定金抵扣；从每日流水同步来的 */
  method: string
  deposit: boolean
  fromAccount: boolean
  /** DEBT / PAYMENT：这笔流水后来被删了（删除另有一条 TX_DELETE） */
  deletedAt: string
}

const MAX_LINES = 8
/** 收款时间比过账晚这么多才算「补登」：过账时一起登记的，两者只差几秒 */
const LATER_THRESHOLD_MS = 60_000

function blank(kind: SalesTimelineKind, at: string, operatorName: string): SalesTimelineEvent {
  return {
    kind, at, operatorName, doc: null, amountCents: 0, lines: [], lineCount: 0,
    paidAtPost: false, methods: [], paidDate: '', roundOffCents: 0, daysAfterPost: 0,
    reason: '', sources: [], refNo: '', txType: '', method: '', deposit: false, fromAccount: false, deletedAt: '',
  }
}

const toMs = (at: string) => new Date(at.replace(' ', 'T')).getTime()
const dayGap = (from: string, to: string) => (from && to
  ? Math.max(0, Math.round((new Date(to.slice(0, 10)).getTime() - new Date(from.slice(0, 10)).getTime()) / 86_400_000))
  : 0)

interface OrderRow {
  id: number
  order_no: string
  doc_type: SalesDocType
  status: string
  source_order_id: number
  reason: string
  total_cents: number
  payment_method: string
  paid_cents: number
  round_off_cents: number
  paid_date: string
  paid_at: string
  posted_at: string
  updated_at: string
  posted_name: string
  paid_name: string
}

export function buildSalesTimeline(db: AppDatabase, order: SalesOrder): SalesTimelineEvent[] {
  if (order.isWalkIn || !order.ledgerId) return []
  const ledgerId = order.ledgerId

  const orders = db.prepare(`
    SELECT o.id, o.order_no, o.doc_type, o.status, o.source_order_id, o.reason, o.total_cents,
           COALESCE(o.payment_method, '') AS payment_method, o.paid_cents, o.round_off_cents,
           COALESCE(o.paid_date, '') AS paid_date, COALESCE(o.paid_at, '') AS paid_at, o.posted_at, o.updated_at,
           COALESCE(pu.display_name, '') AS posted_name, COALESCE(pbu.display_name, '') AS paid_name
    FROM sales_orders o
    LEFT JOIN users pu ON pu.id = o.posted_by
    LEFT JOIN users pbu ON pbu.id = o.paid_by
    WHERE o.ledger_id = ? AND o.status IN ('POSTED', 'VOID')
  `).all(ledgerId) as OrderRow[]
  const byId = new Map(orders.map(row => [row.id, row]))
  const postedByNo = new Map(orders.filter(row => row.status === 'POSTED').map(row => [row.order_no, row]))
  const link = (row: OrderRow) => ({ id: row.id, orderNo: row.order_no, docType: row.doc_type })

  // 明细、收款方式、退货来源：按地址一次取完
  const ids = orders.map(row => row.id)
  const marks = ids.map(() => '?').join(',')
  const items = ids.length ? db.prepare(`
    SELECT order_id, code, color_code, qty, unit FROM sales_order_items WHERE order_id IN (${marks}) ORDER BY order_id, id
  `).all(...ids) as Array<{ order_id: number; code: string; color_code: string; qty: number; unit: string }> : []
  const payments = ids.length ? db.prepare(`
    SELECT order_id, method FROM sales_order_payments WHERE order_id IN (${marks}) ORDER BY order_id, seq, id
  `).all(...ids) as Array<{ order_id: number; method: string }> : []
  const sources = ids.length ? db.prepare(`
    SELECT DISTINCT ri.order_id, so.id, so.order_no
    FROM sales_return_sources s
    JOIN sales_order_items ri ON ri.id = s.return_item_id
    JOIN sales_orders so ON so.id = s.source_order_id
    WHERE ri.order_id IN (${marks})
    ORDER BY so.order_no
  `).all(...ids) as Array<{ order_id: number; id: number; order_no: string }> : []
  const voids = db.prepare(`
    SELECT e.order_id, e.created_at, COALESCE(u.display_name, '') AS name
    FROM sales_order_events e LEFT JOIN users u ON u.id = e.operator_id
    WHERE e.ledger_id = ? AND e.kind = 'VOID' ORDER BY e.id
  `).all(ledgerId) as Array<{ order_id: number; created_at: string; name: string }>
  const voidOf = new Map(voids.map(row => [row.order_id, row]))

  const events: SalesTimelineEvent[] = []
  for (const row of orders) {
    if (row.status === 'VOID') {
      const ev = voidOf.get(row.id)
      // 事件表上线前作废的：作废后单据只读，updated_at 就是作废时间
      events.push({ ...blank('VOID', ev?.created_at ?? row.updated_at, ev?.name ?? ''), doc: link(row) })
      continue
    }
    const rowItems = items.filter(item => item.order_id === row.id)
    const methods = payments.filter(p => p.order_id === row.id).map(p => p.method)
    const paid = row.payment_method !== '' && row.paid_at !== ''
    const later = paid && toMs(row.paid_at) - toMs(row.posted_at) > LATER_THRESHOLD_MS
    const post = blank('POST', row.posted_at, row.posted_name)
    post.doc = link(row)
    post.amountCents = Number(row.total_cents)
    post.lines = rowItems.slice(0, MAX_LINES).map(item => ({ code: item.code, colorCode: item.color_code, qty: Number(item.qty), unit: item.unit }))
    post.lineCount = rowItems.length
    post.paidAtPost = paid && !later
    post.methods = post.paidAtPost ? (methods.length ? methods : [row.payment_method]) : []
    post.reason = row.reason
    if (row.doc_type === 'RETURN') {
      post.sources = sources.filter(s => s.order_id === row.id).map(s => ({ id: s.id, orderNo: s.order_no }))
    } else if (row.doc_type === 'REVERSAL' && row.source_order_id) {
      const target = byId.get(row.source_order_id)
      if (target) post.sources = [{ id: target.id, orderNo: target.order_no }]
    }
    events.push(post)

    if (later) {
      events.push({
        ...blank('PAID', row.paid_at, row.paid_name),
        doc: link(row),
        amountCents: Number(row.paid_cents),
        methods: methods.length ? methods : [row.payment_method],
        paidDate: row.paid_date,
        roundOffCents: Number(row.round_off_cents),
        daysAfterPost: dayGap(row.posted_at, row.paid_at),
      })
    }
  }

  // 地址账本：全部流水，删掉的也列出来
  const txs = db.prepare(`
    SELECT id, type, amount_cents, COALESCE(order_no, '') AS order_no,
           CASE WHEN type = 'WRITE_OFF' THEN COALESCE(write_off_reason, '') ELSE COALESCE(method, '') END AS method,
           deposit_id, COALESCE(source_type, '') AS source_type, created_at, COALESCE(deleted_at, '') AS deleted_at
    FROM debt_transactions WHERE ledger_id = ? ORDER BY id
  `).all(ledgerId) as Array<{
    id: number; type: string; amount_cents: number; order_no: string; method: string
    deposit_id: number | null; source_type: string; created_at: string; deleted_at: string
  }>
  const txOps = db.prepare(`
    SELECT e.kind, e.debt_tx_id, e.amount_cents, e.created_at, COALESCE(u.display_name, '') AS name
    FROM sales_order_events e LEFT JOIN users u ON u.id = e.operator_id
    WHERE e.ledger_id = ? AND e.kind IN ('DEBT_ADD', 'DEBT_EDIT', 'DEBT_DELETE') ORDER BY e.id
  `).all(ledgerId) as Array<{ kind: string; debt_tx_id: number; amount_cents: number; created_at: string; name: string }>
  const opName = (kind: string, txId: number) => txOps.find(op => op.kind === kind && op.debt_tx_id === txId)?.name ?? ''
  const txById = new Map(txs.map(tx => [tx.id, tx]))

  const describeTx = (ev: SalesTimelineEvent, tx: (typeof txs)[number]) => {
    const target = tx.order_no ? postedByNo.get(tx.order_no) : undefined
    if (target) {
      ev.doc = link(target)
      ev.daysAfterPost = dayGap(target.posted_at, ev.at)
    } else {
      ev.refNo = tx.order_no
    }
    ev.method = tx.method
    ev.deposit = tx.deposit_id != null
    ev.fromAccount = tx.source_type === ACCOUNT_ENTRY_DEBT_SOURCE
    ev.txType = tx.type === 'PAYMENT' || tx.type === 'WRITE_OFF' ? tx.type : 'DEBT'
    return ev
  }

  for (const tx of txs) {
    const kind = tx.type === 'PAYMENT' || tx.type === 'WRITE_OFF' ? tx.type : 'DEBT'
    const ev = describeTx(blank(kind, tx.created_at, opName('DEBT_ADD', tx.id)), tx)
    ev.amountCents = Number(tx.amount_cents)
    ev.deletedAt = tx.deleted_at
    events.push(ev)
  }
  for (const op of txOps.filter(op => op.kind === 'DEBT_EDIT')) {
    const tx = txById.get(op.debt_tx_id)
    if (!tx) continue
    events.push({ ...describeTx(blank('TX_EDIT', op.created_at, op.name), tx), amountCents: Number(op.amount_cents) })
  }
  // 删除放在修改之后再加：同一时刻「记 → 改 → 删」，排序后先后不乱
  for (const tx of txs.filter(tx => tx.deleted_at)) {
    events.push({ ...describeTx(blank('TX_DELETE', tx.deleted_at, opName('DEBT_DELETE', tx.id)), tx), amountCents: Number(tx.amount_cents) })
  }

  // 从新到旧：先按时间稳定地从旧到新排，再整体倒过来——同一时刻后发生的排在上面
  const sorted = events
    .map((item, index) => ({ item, index }))
    .sort((a, b) => (a.item.at === b.item.at ? a.index - b.index : a.item.at < b.item.at ? -1 : 1))
    .map(({ item }) => item)
    .reverse()

  // 最前面一条：地址账本现在的余额（口径同列表的「已结清」）
  const balance = db.prepare(`
    SELECT COALESCE(SUM(CASE WHEN type = 'DEBT' THEN amount_cents ELSE -amount_cents END), 0) AS cents
    FROM debt_transactions WHERE ledger_id = ? AND COALESCE(deleted_at, '') = ''
  `).get(ledgerId) as { cents: number }
  return [{ ...blank('LEDGER', '', ''), amountCents: Number(balance.cents) }, ...sorted]
}
