/**
 * 费用分摊记录（2026-10-14 用户要求留底，推翻 10-13「只算不存」）。
 *
 * 待审核页的「费用分摊」点「采用」时存一条：当时录的公共费用、分法、每个编号分到多少、
 * 分摊算出的入库单价。之后这些货审核入库，approveInbound 在同一个事务里调 linkFreightAllocation，
 * 给对应的行挂上入库单和实际入库单价——状态（未入库 / 部分入库 / 已入库）按挂上的行数现算，不单独存。
 *
 * · 金额由后端按进货记录**重新算一遍**再存（allocateFreight 和前端是同一份），前端传来的只是
 *   比例依据（重量 / 件数要按规格换算，前端已经算好、用户可能手改过）和单独费用
 * · 数字只读；备注随时能改；一行都没入库的才能删
 * · 同一批货采用过两次，两条都留着；审核入库只挂最新那条，旧的一直未入库（用户定）
 * · 入库单红冲后不改这里的状态——记的是当时的账
 */
import {
  FREIGHT_BASIS_LABELS,
  allocateFreight,
  type FreightBasis,
  type FreightLineInput,
  type FreightOwnMode,
} from '../../src/domain/freightAllocation'
import {
  type AppDatabase,
  createValidationError,
  escapeHtml,
  nowLocal,
  readNumber,
  readPositiveNumber,
} from './core'
import { writeLog } from './log'
import { SUBMIT_STATUS, inboundCapOf } from './inboundStatus'

export type FreightAllocationStatus = 'pending' | 'partial' | 'done'

export interface FreightAllocationFee {
  name: string
  amount: number
}

export interface FreightAllocationLine {
  id: number
  recordId: number
  code: string
  spec: string
  supplierName: string
  purchaseOrderNo: string
  unit: string
  qty: number
  boxes: number
  boxUnit: string
  weightKg: number | null
  ratio: number
  share: number
  ownMode: FreightOwnMode
  ownValue: number
  own: number
  unitFee: number
  /** 分摊算出的入库单价 */
  calcCostPrice: number
  inboundOrderId: number
  inboundOrderNo: string
  /** 实际入库单价，还没入库为 null */
  inboundCostPrice: number | null
}

export interface FreightAllocationSummary {
  id: number
  warehouseId: number
  basis: FreightBasis
  fees: FreightAllocationFee[]
  pool: number
  ownTotal: number
  total: number
  booked: number
  note: string
  createdBy: number
  createdByName: string
  createdAt: string
  lineCount: number
  inboundLineCount: number
  status: FreightAllocationStatus
  suppliers: string[]
  codes: string[]
}

export interface FreightAllocation extends FreightAllocationSummary {
  lines: FreightAllocationLine[]
}

export interface FreightAllocationFilters {
  warehouseId?: unknown
  search?: unknown
  status?: unknown
}

const BASES = new Set<FreightBasis>(['weight', 'box', 'qty', 'amount'])
const OWN_MODES = new Set<FreightOwnMode>(['none', 'fixed', 'rate'])
const NOTE_MAX = 200
const LIST_LIMIT = 300

const cents = (value: number) => Math.round(value * 100)
const yuan = (value: unknown) => Number(value ?? 0) / 100
const roundQty = (value: number) => Math.round(value * 10000) / 10000

function readNote(value: unknown) {
  const note = String(value ?? '').trim()
  if (note.length > NOTE_MAX) throw createValidationError(`备注最多 ${NOTE_MAX} 个字`)
  return note
}

/** 比例依据 / 件数 / 重量：空 = null，填了必须是非负数 */
function readOptionalNonNegative(value: unknown, label: string): number | null {
  if (value === undefined || value === null || value === '') return null
  const number = readNumber(value)
  if (!Number.isFinite(number) || number < 0) throw createValidationError(`${label}无效`)
  return number
}

/**
 * 采用时存一条。input:
 * { warehouseId, basis, note, fees: [{ name, amount }],
 *   lines: [{ recordId, basisValue, boxes, boxUnit, weightKg, ownMode, ownValue }] }
 */
export function createFreightAllocation(db: AppDatabase, input: Record<string, unknown> | null, operatorId?: number): FreightAllocation {
  const basis = String(input?.basis ?? '') as FreightBasis
  if (!BASES.has(basis)) throw createValidationError('分摊依据无效')
  const rawLines = Array.isArray(input?.lines) ? input.lines as Array<Record<string, unknown>> : []
  if (!rawLines.length) throw createValidationError('还没有选货')
  const rawFees = Array.isArray(input?.fees) ? input.fees as Array<Record<string, unknown>> : []
  // 名称、金额都空的行是界面上没填的空行，同前端一样忽略
  const fees = rawFees
    .map(fee => ({ name: String(fee?.name ?? '').trim(), amount: fee?.amount === '' || fee?.amount == null ? 0 : readNumber(fee.amount) }))
    .filter(fee => fee.name || fee.amount)
  const note = readNote(input?.note)

  const selectRecord = db.prepare(`
    SELECT r.*, COALESCE(po.order_no, '') AS purchase_order_no, COALESCE(s.name, '') AS supplier_name_ref
    FROM purchase_records r
    LEFT JOIN purchase_orders po ON po.id = r.order_id
    LEFT JOIN suppliers s ON s.id = r.supplier_id
    WHERE r.id = ?
  `)
  const seen = new Set<number>()
  const prepared = rawLines.map(line => {
    const recordId = readPositiveNumber(line?.recordId)
    if (!recordId) throw createValidationError('分摊明细必须关联进货记录')
    if (seen.has(recordId)) throw createValidationError('同一条进货记录不能分摊两次')
    seen.add(recordId)
    const record = selectRecord.get(recordId) as Record<string, unknown> | undefined
    if (!record) throw createValidationError(`进货记录不存在（ID:${recordId}）`)
    const code = String(record.code ?? recordId)
    if (Number(record.submit_status ?? 0) !== SUBMIT_STATUS.PENDING) {
      throw createValidationError(`编号 ${code} 已经不在待入库队列里，刷新后重算`)
    }
    const cap = inboundCapOf(record)
    // 调货退货行也在待入库队列里，但它是往外退的货，不分摊运费
    if (cap.isReturn) throw createValidationError(`编号 ${code} 是退货，不参与费用分摊`)
    const qty = cap.remaining
    if (!(qty > 0)) throw createValidationError(`编号 ${code} 没有可入库的数量`)
    const ownMode = String(line?.ownMode ?? 'none') as FreightOwnMode
    if (!OWN_MODES.has(ownMode)) throw createValidationError(`编号 ${code} 的单独费用方式无效`)
    const boxes = readOptionalNonNegative(line?.boxes, `编号 ${code} 的件数`) ?? qty
    return {
      record,
      code,
      qty,
      boxes,
      boxUnit: String(line?.boxUnit ?? '').trim() || String(record.unit ?? ''),
      weightKg: readOptionalNonNegative(line?.weightKg, `编号 ${code} 的重量`),
      input: {
        recordId,
        qty,
        basisValue: readOptionalNonNegative(line?.basisValue, `编号 ${code} 的分摊依据`),
        boxes,
        ownMode,
        ownValue: ownMode === 'none' ? 0 : readNumber(line?.ownValue),
      } satisfies FreightLineInput,
    }
  })

  const result = allocateFreight(fees, prepared.map(item => item.input))
  if (result.errors.length) throw createValidationError(result.errors[0])

  const warehouseId = readPositiveNumber(input?.warehouseId) ?? Number(prepared[0].record.warehouse_id ?? 0)
  const now = nowLocal()
  const save = db.transaction(() => {
    const header = db.prepare(`
      INSERT INTO freight_allocations
        (warehouse_id, basis, fees_json, pool_cents, own_cents, booked_cents, note, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      warehouseId, basis,
      JSON.stringify(fees.map(fee => ({ name: fee.name, amountCents: cents(fee.amount) }))),
      cents(result.pool), cents(result.ownTotal), cents(result.booked),
      note, readPositiveNumber(operatorId) ?? 0, now,
    )
    const allocationId = Number(header.lastInsertRowid)
    const insertLine = db.prepare(`
      INSERT INTO freight_allocation_lines
        (allocation_id, record_id, code, spec, supplier_name, purchase_order_no, unit, qty, boxes, box_unit,
         weight_kg, ratio, share_cents, own_mode, own_value, own_cents, unit_fee_cents, calc_cost_cents)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    prepared.forEach((item, index) => {
      const line = result.lines[index]
      const record = item.record
      const calcCost = Number(record.price ?? 0) + Number(record.fee_rate ?? 0) + line.unitFee
      insertLine.run(
        allocationId, item.input.recordId, item.code, String(record.spec ?? ''),
        String(record.supplier_name ?? record.supplier_name_ref ?? ''), String(record.purchase_order_no ?? ''),
        String(record.unit ?? ''), item.qty, roundQty(item.boxes), item.boxUnit, item.weightKg,
        line.ratio, cents(line.share), item.input.ownMode, item.input.ownValue, cents(line.own),
        cents(line.unitFee), cents(calcCost),
      )
    })
    writeLog(
      db,
      `费用分摊：${prepared.length} 个编号，本车费用 ¥${result.total.toFixed(2)}（按${escapeHtml(FREIGHT_BASIS_LABELS[basis])}）`,
      'purchase',
    )
    return allocationId
  })
  return getFreightAllocation(db, save())
}

/**
 * 审核入库时调用（在 approveInbound 的事务里）：这条进货记录最新一次、还没挂单且未被替换的分摊行，
 * 写上入库单和实际入库单价，同时把此前更早的未挂单旧试算标为 superseded，防止分批提货时误挂旧分摊。
 * 没有分摊过就什么都不做。
 */
export function linkFreightAllocation(db: AppDatabase, recordId: number, inboundOrderId: number, costPrice: number) {
  const candidate = db.prepare(`
    SELECT id, allocation_id FROM freight_allocation_lines
    WHERE record_id = ? AND inbound_order_id = 0 AND superseded = 0
    ORDER BY allocation_id DESC LIMIT 1
  `).get(recordId) as { id: number; allocation_id: number } | undefined
  if (!candidate) return

  db.prepare(`
    UPDATE freight_allocation_lines SET inbound_order_id = ?, inbound_cost_cents = ?
    WHERE id = ?
  `).run(inboundOrderId, cents(costPrice), candidate.id)

  db.prepare(`
    UPDATE freight_allocation_lines SET superseded = 1
    WHERE record_id = ? AND inbound_order_id = 0 AND superseded = 0 AND allocation_id < ?
  `).run(recordId, candidate.allocation_id)
}

/**
 * 入库单被红冲：挂在它上面的分摊记录解绑，回到「未入库」（2026-10-25）。
 * 待审核卡片的入库成本只从没入库的分摊记录里预填，不解绑的话卡片回到队列后运费就丢了
 */
export function unlinkFreightAllocation(db: AppDatabase, inboundOrderId: number) {
  db.prepare(`
    UPDATE freight_allocation_lines SET inbound_order_id = 0, inbound_cost_cents = NULL
    WHERE inbound_order_id = ?
  `).run(inboundOrderId)
}

const SUMMARY_SQL = `
  SELECT a.*, COALESCE(u.display_name, '') AS created_by_name,
         COUNT(l.id) AS line_count,
         SUM(CASE WHEN l.inbound_order_id > 0 THEN 1 ELSE 0 END) AS inbound_line_count,
         GROUP_CONCAT(DISTINCT l.supplier_name) AS supplier_list,
         GROUP_CONCAT(l.code, '|') AS code_list
  FROM freight_allocations a
  LEFT JOIN users u ON u.id = a.created_by
  LEFT JOIN freight_allocation_lines l ON l.allocation_id = a.id
`

function statusOf(lineCount: number, inboundCount: number): FreightAllocationStatus {
  if (inboundCount <= 0) return 'pending'
  return inboundCount >= lineCount ? 'done' : 'partial'
}

function readFees(json: unknown): FreightAllocationFee[] {
  try {
    const list = JSON.parse(String(json ?? '[]'))
    return Array.isArray(list) ? list.map(fee => ({ name: String(fee?.name ?? ''), amount: yuan(fee?.amountCents) })) : []
  } catch {
    return []
  }
}

function rowToSummary(row: Record<string, unknown>): FreightAllocationSummary {
  const pool = yuan(row.pool_cents)
  const ownTotal = yuan(row.own_cents)
  const lineCount = Number(row.line_count ?? 0)
  const inboundLineCount = Number(row.inbound_line_count ?? 0)
  return {
    id: Number(row.id),
    warehouseId: Number(row.warehouse_id ?? 0),
    basis: String(row.basis) as FreightBasis,
    fees: readFees(row.fees_json),
    pool,
    ownTotal,
    total: (Number(row.pool_cents ?? 0) + Number(row.own_cents ?? 0)) / 100,
    booked: yuan(row.booked_cents),
    note: String(row.note ?? ''),
    createdBy: Number(row.created_by ?? 0),
    createdByName: String(row.created_by_name ?? ''),
    createdAt: String(row.created_at ?? ''),
    lineCount,
    inboundLineCount,
    status: statusOf(lineCount, inboundLineCount),
    suppliers: String(row.supplier_list ?? '').split(',').filter(Boolean),
    codes: String(row.code_list ?? '').split('|').filter(Boolean),
  }
}

/** 列表：按当前仓库，最新在前。搜编号 / 供货商 / 采购单号 / 入库单号 / 备注，按状态筛 */
export function getFreightAllocations(db: AppDatabase, filters: FreightAllocationFilters = {}): FreightAllocationSummary[] {
  const where: string[] = []
  const params: unknown[] = []
  const warehouseId = readPositiveNumber(filters.warehouseId)
  if (warehouseId) {
    where.push('a.warehouse_id = ?')
    params.push(warehouseId)
  }
  const search = String(filters.search ?? '').trim()
  if (search) {
    const like = `%${search}%`
    where.push(`(a.note LIKE ? OR EXISTS (
      SELECT 1 FROM freight_allocation_lines sl
      LEFT JOIN stock_inbound_orders so ON so.id = sl.inbound_order_id
      WHERE sl.allocation_id = a.id
        AND (sl.code LIKE ? OR sl.supplier_name LIKE ? OR sl.purchase_order_no LIKE ? OR COALESCE(so.order_no, '') LIKE ?)
    ))`)
    params.push(like, like, like, like, like)
  }
  const rows = db.prepare(`
    ${SUMMARY_SQL}
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    GROUP BY a.id
    ORDER BY a.id DESC
    LIMIT ${LIST_LIMIT}
  `).all(...params) as Record<string, unknown>[]
  const status = String(filters.status ?? '')
  const list = rows.map(rowToSummary)
  return status === 'pending' || status === 'partial' || status === 'done' ? list.filter(item => item.status === status) : list
}

export function getFreightAllocation(db: AppDatabase, id: unknown): FreightAllocation {
  const allocationId = readPositiveNumber(id)
  const row = allocationId
    ? db.prepare(`${SUMMARY_SQL} WHERE a.id = ? GROUP BY a.id`).get(allocationId) as Record<string, unknown> | undefined
    : undefined
  if (!row) throw createValidationError('分摊记录不存在')
  const lines = db.prepare(`
    SELECT l.*, COALESCE(o.order_no, '') AS inbound_order_no
    FROM freight_allocation_lines l
    LEFT JOIN stock_inbound_orders o ON o.id = l.inbound_order_id
    WHERE l.allocation_id = ?
    ORDER BY l.id
  `).all(allocationId) as Record<string, unknown>[]
  return {
    ...rowToSummary(row),
    lines: lines.map(line => ({
      id: Number(line.id),
      recordId: Number(line.record_id),
      code: String(line.code ?? ''),
      spec: String(line.spec ?? ''),
      supplierName: String(line.supplier_name ?? ''),
      purchaseOrderNo: String(line.purchase_order_no ?? ''),
      unit: String(line.unit ?? ''),
      qty: Number(line.qty ?? 0),
      boxes: Number(line.boxes ?? 0),
      boxUnit: String(line.box_unit ?? ''),
      weightKg: line.weight_kg == null ? null : Number(line.weight_kg),
      ratio: Number(line.ratio ?? 0),
      share: yuan(line.share_cents),
      ownMode: String(line.own_mode ?? 'none') as FreightOwnMode,
      ownValue: Number(line.own_value ?? 0),
      own: yuan(line.own_cents),
      unitFee: yuan(line.unit_fee_cents),
      calcCostPrice: yuan(line.calc_cost_cents),
      inboundOrderId: Number(line.inbound_order_id ?? 0),
      inboundOrderNo: String(line.inbound_order_no ?? ''),
      inboundCostPrice: line.inbound_cost_cents == null ? null : yuan(line.inbound_cost_cents),
    })),
  }
}

/** 只改备注，数字不动 */
export function updateFreightAllocationNote(db: AppDatabase, id: unknown, note: unknown): FreightAllocation {
  const current = getFreightAllocation(db, id)
  db.prepare('UPDATE freight_allocations SET note = ? WHERE id = ?').run(readNote(note), current.id)
  return getFreightAllocation(db, current.id)
}

/** 一行都没入库的才能删；有货入库的是入库成本的依据 */
export function deleteFreightAllocation(db: AppDatabase, id: unknown) {
  const current = getFreightAllocation(db, id)
  if (current.inboundLineCount > 0) throw createValidationError('这条记录里已经有货审核入库，不能删')
  db.transaction(() => {
    db.prepare('DELETE FROM freight_allocation_lines WHERE allocation_id = ?').run(current.id)
    db.prepare('DELETE FROM freight_allocations WHERE id = ?').run(current.id)
  })()
  writeLog(db, `删除费用分摊记录：${current.createdAt}，${current.lineCount} 个编号`, 'purchase')
  return { id: current.id }
}
