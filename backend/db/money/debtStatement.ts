/**
 * 地址账本「打印对账单」的出货明细：欠款流水记的单号 → 这张单的商品。原型：specs/002-inventory/prototypes/ledger-statement.html
 *
 * · 新系统单号（已过账的出库 / 退货 / 红冲单）取 sales_order_items，再加上单据费用（运费等）——
 *   单据合计 = 货款 + 费用，不列费用对不上欠款金额。
 * · 其余单号去老系统库（<门店库名>.lk361.db）按单号找；没有老系统数据的门店、查不到的单号不返回，
 *   对账单上那一条就只有单号。[运费] 这类费用流水本来就没有明细，不查。
 * · 冲减欠款的（退货单、冲出库的红冲单、换货单的换入行），数量和金额记成负数，和流水里的发生额同号。
 */
import type { AppDatabase } from '../core'
import { createValidationError } from '../core'
import { getLegacySalesBillLinesByCodes } from '../lk361History'

/** 老系统的退货单类型（lk361 602） */
const LEGACY_RETURN_TYPE = 602

export interface DebtStatementLine {
  name: string
  spec: string
  unit: string
  /** 费用行（运费等）没有数量 */
  qty: number | null
  priceCents: number | null
  amountCents: number
  remark: string
}

export interface DebtStatementDoc {
  /** 单据备注（老系统常写订单号、定金、送货要求） */
  remark: string
  lines: DebtStatementLine[]
}

const yuanToCents = (value: number | null | undefined) => Math.round(Number(value ?? 0) * 100)

export function getDebtLedgerStatementDocs(db: AppDatabase, storeDbPath: string, ledgerId: number): Record<string, DebtStatementDoc> {
  if (!db.prepare('SELECT 1 FROM debt_ledgers WHERE id = ?').get(ledgerId)) throw createValidationError('账本不存在')
  const orderNos = (db.prepare(`
    SELECT DISTINCT TRIM(order_no) AS order_no FROM debt_transactions
    WHERE ledger_id = ? AND type = 'DEBT' AND COALESCE(deleted_at, '') = ''
      AND TRIM(COALESCE(order_no, '')) <> '' AND order_no NOT LIKE '[%'
  `).all(ledgerId) as Array<{ order_no: string }>).map(row => row.order_no)
  const result: Record<string, DebtStatementDoc> = {}
  if (!orderNos.length) return result

  const findOrder = db.prepare(`
    SELECT o.id, o.doc_type, o.remark, COALESCE(src.doc_type, '') AS source_doc_type
    FROM sales_orders o LEFT JOIN sales_orders src ON src.id = o.source_order_id
    WHERE o.order_no = ? AND o.status = 'POSTED'
  `)
  const itemsOf = db.prepare('SELECT code, spec, unit, qty, price_cents, amount_cents, remark FROM sales_order_items WHERE order_id = ? ORDER BY id')
  const feesOf = db.prepare('SELECT name, amount_cents FROM sales_order_fees WHERE order_id = ? ORDER BY sort_order, id')
  const legacyNos: string[] = []
  for (const orderNo of orderNos) {
    const order = findOrder.get(orderNo) as { id: number; doc_type: string; remark: string; source_doc_type: string } | undefined
    if (!order) { legacyNos.push(orderNo); continue }
    // 明细、费用都按正数存，方向看单据：出库加欠款、退货冲减；红冲单原样抄了被冲那张，方向反过来
    const sign = order.doc_type === 'OUT' ? 1
      : order.doc_type === 'RETURN' ? -1
        : order.source_doc_type === 'RETURN' ? 1 : -1
    const items = (itemsOf.all(order.id) as Array<Record<string, any>>).map(item => ({
      name: String(item.code ?? ''),
      spec: String(item.spec ?? ''),
      unit: String(item.unit ?? ''),
      qty: sign * Number(item.qty ?? 0),
      priceCents: Number(item.price_cents ?? 0),
      amountCents: sign * Number(item.amount_cents ?? 0),
      remark: String(item.remark ?? ''),
    }))
    // 单据合计 = 货款 + 费用，整张单一起按方向变号（退货单上扣的运费存负数，冲减时就成了正数）
    const fees = (feesOf.all(order.id) as Array<{ name: string; amount_cents: number }>).map(fee => ({
      name: fee.name, spec: '', unit: '', qty: null, priceCents: null, amountCents: sign * Number(fee.amount_cents), remark: '',
    }))
    result[orderNo] = { remark: order.remark ?? '', lines: [...items, ...fees] }
  }

  const legacy = getLegacySalesBillLinesByCodes(storeDbPath, legacyNos)
  for (const [code, bill] of Object.entries(legacy)) {
    result[code] = {
      remark: bill.remark,
      lines: bill.lines.map(line => {
        const sign = bill.type === LEGACY_RETURN_TYPE || line.returned ? -1 : 1
        return {
          name: line.name,
          spec: line.spec,
          unit: line.unit,
          qty: sign * Number(line.qty ?? 0),
          priceCents: line.price == null ? null : yuanToCents(line.price),
          amountCents: sign * yuanToCents(line.money),
          remark: line.remark ?? '',
        }
      }),
    }
  }
  return result
}
