/**
 * 批次的库位分布（2026-10-23 用户定）。
 *
 * 以前一个批次（编号 × 色号 × 仓库）只记一个库位，同色号的货入库时选了别的库位，
 * 会把整批的库位改成新的——原来那处的货在账上「搬家」了，实际并没有动。
 *
 * 现在记成「这批货分在哪几处、各多少」：
 * · **结存总数仍以 stock_balances（流水汇总）为准**，这里只是它的分布，开单、盘点都不选库位；
 * · 各库位数量之和 ≤ 结存，差额就是「未指定库位」的货（从没记过库位，或台账上清掉了库位）；
 * · 入库指定了库位 → 加到那一处；没指定 → 加到最近进货的那一处（补货多半放回老地方，同改版前）；
 * · 出库先扣未指定的，再按进货先后从最早那处扣（先进先出）；单据指明了库位（红冲、采购退货按原入库行）
 *   就先扣那一处；
 * · 账和实物对不上时，在库存台账上手工把数量挪到别处；挪到一处已经有货的库位要先确认合并。
 *
 * 全部出完时留下最近那一处（数量 0）：下次补货没选库位，照样知道放回哪儿。
 */
import {
  createConflictError,
  createValidationError,
  escapeHtml,
  nowLocal,
  readPositiveNumber,
  tableExists,
  type AppDatabase,
} from './core'
import { writeLog } from './log'
import { getStorageLocations } from './storageLocation'

export interface StockLocationSplit {
  /** 空串 = 未指定库位 */
  location: string
  qty: number
}

interface SplitRow {
  location: string
  qty: number
  since: string
}

function roundQty(value: number): number {
  return Math.round(value * 10000) / 10000
}

function readSplits(db: AppDatabase, goodsId: number, colorCode: string, warehouseId: number): SplitRow[] {
  return (db.prepare(`
    SELECT location, qty, since FROM stock_location_balances
    WHERE goods_id = ? AND color_code = ? AND warehouse_id = ?
    ORDER BY since, location
  `).all(goodsId, colorCode, warehouseId) as SplitRow[])
    .map(row => ({ location: row.location, qty: roundQty(Number(row.qty)), since: String(row.since) }))
}

function balanceOf(db: AppDatabase, goodsId: number, colorCode: string, warehouseId: number): number {
  const row = db.prepare(`
    SELECT qty FROM stock_balances WHERE goods_id = ? AND color_code = ? AND warehouse_id = ?
  `).get(goodsId, colorCode, warehouseId) as { qty: number } | undefined
  return roundQty(Number(row?.qty ?? 0))
}

function writeSplits(db: AppDatabase, goodsId: number, colorCode: string, warehouseId: number, rows: SplitRow[]) {
  // 有货的库位之外，空了的只留最近一处（记住放哪儿），其余删掉
  const stocked = rows.filter(row => row.qty > 0)
  const keep = stocked.length > 0
    ? stocked
    : rows.length > 0 ? [rows.reduce((a, b) => (b.since >= a.since ? b : a))].map(row => ({ ...row, qty: 0 })) : []
  const now = nowLocal()
  db.prepare('DELETE FROM stock_location_balances WHERE goods_id = ? AND color_code = ? AND warehouse_id = ?')
    .run(goodsId, colorCode, warehouseId)
  const insert = db.prepare(`
    INSERT INTO stock_location_balances (goods_id, color_code, warehouse_id, location, qty, since, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `)
  for (const row of keep) insert.run(goodsId, colorCode, warehouseId, row.location, roundQty(row.qty), row.since, now)
}

/** 从这几处按顺序扣 qty，返回各扣了多少；扣不完的（负库存）不记 */
function takeFrom(rows: SplitRow[], qty: number, taken: StockLocationSplit[]): number {
  let remaining = qty
  for (const row of rows) {
    if (remaining <= 0) break
    if (row.qty <= 0) continue
    const take = Math.min(row.qty, remaining)
    row.qty = roundQty(row.qty - take)
    remaining = roundQty(remaining - take)
    taken.push({ location: row.location, qty: take })
  }
  return remaining
}

/**
 * 一笔流水过账后更新库位分布，由 postStockMovement 调用（结存已经刷新过）。
 * 返回各库位动了多少：出库是各处扣了多少，入库是放进了哪一处（location 空串 = 未指定库位）。
 * 销售单据拿它记配货位置，红冲再按它原样放回 / 扣回。
 */
export function applyLocationMovement(
  db: AppDatabase,
  goodsId: number,
  colorCode: string,
  warehouseId: number,
  qty: number,
  location: unknown,
  balanceAfter: number,
): StockLocationSplit[] {
  const rows = readSplits(db, goodsId, colorCode, warehouseId)
  const taken: StockLocationSplit[] = []
  // 一处给库位名；分放几处（入库审核分放、红冲 / 退货按原分放扣回）给 [{ location, qty }]
  const pieces = locationPieces(location)

  if (qty > 0) {
    let left = qty
    for (const piece of pieces.slice(0, -1)) {
      const put = Math.min(piece.qty, left)
      if (put <= 0) break
      putInto(rows, piece.location, put, taken)
      left = roundQty(left - put)
    }
    // 最后一处（或只给了一个库位名）放剩下的全部
    if (left > 0) putInto(rows, pieces[pieces.length - 1]?.location ?? '', left, taken)
  } else {
    let remaining = -qty
    // 未指定库位的货：过账前结存比各库位之和多出来的那部分（要在动库位数量之前算）
    const balanceBefore = roundQty(balanceAfter - qty)
    const assigned = rows.reduce((sum, row) => sum + Math.max(row.qty, 0), 0)
    const unassigned = roundQty(Math.max(balanceBefore, 0) - assigned)
    // 单据指明的库位先扣（红冲 / 采购退货按原入库行），分放的按各处原数量扣，再扣未指定的
    for (const piece of pieces) {
      if (remaining <= 0) break
      const want = Math.min(remaining, pieces.length > 1 ? piece.qty : remaining)
      const short = takeFrom(rows.filter(row => row.location === piece.location), want, taken)
      remaining = roundQty(remaining - want + short)
    }
    if (remaining > 0 && unassigned > 0) {
      const take = Math.min(unassigned, remaining)
      remaining = roundQty(remaining - take)
      taken.push({ location: '', qty: take })
    }
    // 最后先进先出
    takeFrom(rows, remaining, taken)
  }

  // 兜底：各库位之和不能超过结存（结存是流水算出来的，以它为准），超出的从最早那处减
  const overflow = roundQty(rows.reduce((sum, row) => sum + Math.max(row.qty, 0), 0) - Math.max(balanceAfter, 0))
  if (overflow > 0) takeFrom(rows, overflow, [])

  writeSplits(db, goodsId, colorCode, warehouseId, rows)
  return mergeTaken(taken)
}

/** 入库放进一处：指定了放那儿，没指定放进最近进货的那一处 */
function putInto(rows: SplitRow[], named: string, qty: number, taken: StockLocationSplit[]) {
  const target = named
    ? rows.find(row => row.location === named)
    : rows.reduce<SplitRow | undefined>((latest, row) => (!latest || row.since >= latest.since ? row : latest), undefined)
  if (target) {
    // 空了又进货，算这一处重新开始进货的时间（先进先出按它排）
    if (target.qty <= 0) target.since = nowLocal()
    target.qty = roundQty(Math.max(target.qty, 0) + qty)
  } else if (named) {
    rows.push({ location: named, qty, since: nowLocal() })
  }
  // 既没指定、也从没记过库位：留在「未指定」里，不用写（记成放进了 location 空串那一处）
  taken.push({ location: target?.location ?? named, qty })
}

/** postStockMovement 的 location 参数：库位名，或分放的 [{ location, qty }]。只留有名字的 */
function locationPieces(value: unknown): StockLocationSplit[] {
  if (Array.isArray(value)) {
    return value
      .map(item => ({ location: String(item?.location ?? '').trim(), qty: roundQty(Number(item?.qty ?? 0)) }))
      .filter(item => item.location && item.qty > 0)
  }
  const named = String(value ?? '').trim()
  return named ? [{ location: named, qty: 0 }] : []
}

function mergeTaken(taken: StockLocationSplit[]): StockLocationSplit[] {
  const merged: StockLocationSplit[] = []
  for (const item of taken) {
    const hit = merged.find(row => row.location === item.location)
    if (hit) hit.qty = roundQty(hit.qty + item.qty)
    else merged.push({ ...item })
  }
  return merged
}

/**
 * 某批次当前的库位分布，先进的在前；有未指定库位的货时末尾加一行 location = ''。
 * 结存为 0 时返回记住的那一处（数量 0），没记过就是空数组。
 */
export function getLocationSplits(db: AppDatabase, goodsId: number, colorCode: string, warehouseId: number): StockLocationSplit[] {
  return composeSplits(
    readSplits(db, goodsId, colorCode, warehouseId),
    balanceOf(db, goodsId, colorCode, warehouseId),
  )
}

/** 列表查询用：把库位行（已按先后排好）和结存拼成分布，口径同 getLocationSplits */
export function composeSplits(rows: Array<{ location: string; qty: number }>, balance: number): StockLocationSplit[] {
  const stocked = rows.filter(row => row.qty > 0).map(row => ({ location: row.location, qty: roundQty(row.qty) }))
  const assigned = stocked.reduce((sum, row) => sum + row.qty, 0)
  const unassigned = roundQty(balance - assigned)
  if (stocked.length === 0) {
    // 有结存却不在任何库位上：都是未指定的货
    if (balance > 0) return [{ location: '', qty: balance }]
    // 出完了（或负库存）：显示记住的那一处，下次补货放回那儿
    const remembered = rows[rows.length - 1]
    if (remembered) return [{ location: remembered.location, qty: balance }]
    return balance !== 0 ? [{ location: '', qty: balance }] : []
  }
  return unassigned > 0 ? [...stocked, { location: '', qty: unassigned }] : stocked
}

/**
 * 批次的「当前库位」：最近进货的那一处。入库没选库位时货放这里，
 * 入库审核里「沿用 XX」显示的也是它。
 */
export function primaryLocationOf(db: AppDatabase, goodsId: number, colorCode: string, warehouseId: number): string {
  const row = db.prepare(`
    SELECT location FROM stock_location_balances
    WHERE goods_id = ? AND color_code = ? AND warehouse_id = ?
    ORDER BY since DESC, location DESC LIMIT 1
  `).get(goodsId, colorCode, warehouseId) as { location: string } | undefined
  return row?.location ?? ''
}

/**
 * 分布的一行文字：只有一处时只写库位名，多处时带数量，如「A区-3(30)、B区-1(20)」。
 * 销售单的配货位置、商品搜索结果都用它
 */
export function formatLocationSplits(splits: StockLocationSplit[]): string {
  const named = splits.filter(split => split.location)
  if (named.length === 0) return ''
  if (splits.length === 1) return named[0].location
  return splits
    .filter(split => split.qty > 0)
    .map(split => `${split.location || '未指定'}(${split.qty})`)
    .join('、')
}

/** 列表查询里取一个批次全部库位行的子查询（JSON 数组，按进货先后），配合 parseLocationRows */
export function locationRowsSql(alias: string) {
  return `(
    SELECT json_group_array(json_object('location', x.location, 'qty', x.qty)) FROM (
      SELECT location, qty FROM stock_location_balances lx
      WHERE lx.goods_id = ${alias}.goods_id AND lx.color_code = ${alias}.color_code AND lx.warehouse_id = ${alias}.warehouse_id
      ORDER BY lx.since, lx.location
    ) x
  )`
}

export function parseLocationRows(value: unknown): Array<{ location: string; qty: number }> {
  if (typeof value !== 'string' || !value) return []
  try {
    const rows = JSON.parse(value) as Array<{ location?: unknown; qty?: unknown }>
    return Array.isArray(rows)
      ? rows.map(row => ({ location: String(row.location ?? ''), qty: roundQty(Number(row.qty ?? 0)) }))
      : []
  } catch {
    return []
  }
}

/**
 * 把一份库位分布并进批次，同名库位数量相加；location 空串的部分留在「未指定」里。
 * 数量已经由流水加过了（那笔入库流水带 skipLocation，不自动落库位），这里只补分布。
 * 用在编号合并（被合并批次的分布并过来）和销售单红冲（按原单实际扣的位置放回去）。
 */
export function absorbLocationSplits(
  db: AppDatabase,
  splits: StockLocationSplit[],
  goodsId: number,
  colorCode: string,
  warehouseId: number,
) {
  if (splits.every(split => !split.location)) return
  const rows = readSplits(db, goodsId, colorCode, warehouseId)
  const now = nowLocal()
  for (const split of splits) {
    if (!split.location) continue
    const hit = rows.find(row => row.location === split.location)
    if (hit) hit.qty = roundQty(Math.max(hit.qty, 0) + split.qty)
    else rows.push({ location: split.location, qty: split.qty, since: now })
  }
  const overflow = roundQty(rows.reduce((sum, row) => sum + Math.max(row.qty, 0), 0) - Math.max(balanceOf(db, goodsId, colorCode, warehouseId), 0))
  if (overflow > 0) takeFrom(rows, overflow, [])
  writeSplits(db, goodsId, colorCode, warehouseId, rows)
}

/* ── 按库位的流水（2026-10-24）──────────────────────────────── */

export interface LocationLedgerMeta {
  /** 对应的库存流水；0 = 台账上手工挪库位 */
  movementId: number
  date: string
  code: string
  unit: string
  operatorId: number
  remark: string
}

/** 两份分布相减（after − before），按库位给出各处的变化量，没变的不列 */
export function diffLocationSplits(
  before: Array<{ location: string; qty: number }>,
  after: Array<{ location: string; qty: number }>,
): StockLocationSplit[] {
  const delta = new Map<string, number>()
  for (const row of before) delta.set(row.location, roundQty((delta.get(row.location) ?? 0) - row.qty))
  for (const row of after) delta.set(row.location, roundQty((delta.get(row.location) ?? 0) + row.qty))
  return [...delta].filter(([, qty]) => qty !== 0).map(([location, qty]) => ({ location, qty }))
}

/**
 * 记按库位的流水。total 给了（库存流水的数量）时，各库位之和对不上的差额记到「未指定」：
 * 按库位的流水各处之和必须等于那笔流水，不然编号 × 色号的结存就和台账对不上了。
 */
export function recordLocationMovement(
  db: AppDatabase,
  goodsId: number,
  colorCode: string,
  warehouseId: number,
  splits: StockLocationSplit[],
  total: number | null,
  meta: LocationLedgerMeta,
) {
  const rows = mergeTaken(splits.map(split => ({ location: split.location, qty: roundQty(split.qty) })))
  if (total != null) {
    const residual = roundQty(total - rows.reduce((sum, row) => sum + row.qty, 0))
    if (residual !== 0) {
      const unassigned = rows.find(row => !row.location)
      if (unassigned) unassigned.qty = roundQty(unassigned.qty + residual)
      else rows.push({ location: '', qty: residual })
    }
  }
  const insert = db.prepare(`
    INSERT INTO stock_location_movements
      (movement_id, date, goods_id, code, color_code, unit, warehouse_id, location, qty, operator_id, remark, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const now = nowLocal()
  for (const row of rows) {
    if (row.qty === 0) continue
    insert.run(
      meta.movementId, meta.date, goodsId, meta.code, colorCode, meta.unit, warehouseId,
      row.location, row.qty, meta.operatorId, meta.remark, now,
    )
  }
}

/**
 * 升级回填：还没有按库位记过的流水补记上（2026-10-24 用户定「按当前库位回填」）。
 * · 批次现在只在一处（或出完了、记着一处）：它的老流水都算那一处；
 * · 分在几处的：老流水算「未指定」，再补几行库位调整，把各库位对到现在的分布。
 * 幂等：只处理没有按库位记录的流水。
 */
export function backfillLocationMovements(db: AppDatabase) {
  if (!tableExists(db, 'stock_location_movements') || !tableExists(db, 'stock_movements')) return
  const cells = db.prepare(`
    SELECT DISTINCT m.goods_id, m.color_code, m.warehouse_id FROM stock_movements m
    WHERE NOT EXISTS (SELECT 1 FROM stock_location_movements l WHERE l.movement_id = m.id)
  `).all() as Array<{ goods_id: number; color_code: string; warehouse_id: number }>
  if (cells.length === 0) return

  const fill = db.prepare(`
    INSERT INTO stock_location_movements
      (movement_id, date, goods_id, code, color_code, unit, warehouse_id, location, qty, operator_id, remark, created_at)
    SELECT m.id, m.date, m.goods_id, m.code, m.color_code, m.unit, m.warehouse_id, ?, m.qty, m.operator_id, m.remark, m.created_at
    FROM stock_movements m
    WHERE m.goods_id = ? AND m.color_code = ? AND m.warehouse_id = ?
      AND NOT EXISTS (SELECT 1 FROM stock_location_movements l WHERE l.movement_id = m.id)
    ORDER BY m.date, m.id
  `)
  db.transaction(() => {
    for (const cell of cells) {
      const goodsId = Number(cell.goods_id)
      const colorCode = String(cell.color_code)
      const warehouseId = Number(cell.warehouse_id)
      const current = getLocationSplits(db, goodsId, colorCode, warehouseId)
      fill.run(current.length === 1 ? current[0].location : '', goodsId, colorCode, warehouseId)
      reconcileLocationLedger(db, goodsId, colorCode, warehouseId, '启用按库位记流水，按当时的库位分布补记')
    }
  })()
}

/**
 * 把某批次按库位的流水对齐到当前库位分布：差额记成库位调整（movement_id = 0，日期今天）。
 * 调整行不改结存总数：分布之和 = 结存 = 流水之和，差额只在库位之间
 */
export function reconcileLocationLedger(db: AppDatabase, goodsId: number, colorCode: string, warehouseId: number, remark: string) {
  const ledger = (db.prepare(`
    SELECT location, SUM(qty) AS qty FROM stock_location_movements
    WHERE goods_id = ? AND color_code = ? AND warehouse_id = ? GROUP BY location
  `).all(goodsId, colorCode, warehouseId) as Array<{ location: string; qty: number }>)
    .map(row => ({ location: String(row.location), qty: roundQty(Number(row.qty)) }))
  const delta = diffLocationSplits(ledger, getLocationSplits(db, goodsId, colorCode, warehouseId))
  if (delta.length === 0) return
  const snapshot = db.prepare(`
    SELECT code, unit FROM stock_movements WHERE goods_id = ? AND color_code = ? AND warehouse_id = ?
    ORDER BY date DESC, id DESC LIMIT 1
  `).get(goodsId, colorCode, warehouseId) as { code: string; unit: string } | undefined
  recordLocationMovement(db, goodsId, colorCode, warehouseId, delta, 0, {
    movementId: 0, date: nowLocal().slice(0, 10), code: String(snapshot?.code ?? ''), unit: String(snapshot?.unit ?? ''),
    operatorId: 0, remark,
  })
}

/**
 * 对账：按库位的流水各库位累计应等于当前库位分布。返回对不上的批次（空数组 = 全对上）。
 * 被合并删档的编号不算（分布已经删了，流水留着看历史，累计为 0）
 */
export function auditLocationLedger(db: AppDatabase): Array<{ goodsId: number; colorCode: string; warehouseId: number; ledger: StockLocationSplit[]; splits: StockLocationSplit[] }> {
  const cells = db.prepare(`
    SELECT DISTINCT l.goods_id, l.color_code, l.warehouse_id FROM stock_location_movements l
    JOIN goods g ON g.id = l.goods_id
  `).all() as Array<{ goods_id: number; color_code: string; warehouse_id: number }>
  const ledgerOf = db.prepare(`
    SELECT location, SUM(qty) AS qty FROM stock_location_movements
    WHERE goods_id = ? AND color_code = ? AND warehouse_id = ? GROUP BY location ORDER BY location
  `)
  const issues: ReturnType<typeof auditLocationLedger> = []
  for (const cell of cells) {
    const goodsId = Number(cell.goods_id)
    const colorCode = String(cell.color_code)
    const warehouseId = Number(cell.warehouse_id)
    const ledger = (ledgerOf.all(goodsId, colorCode, warehouseId) as Array<{ location: string; qty: number }>)
      .map(row => ({ location: String(row.location), qty: roundQty(Number(row.qty)) }))
    const splits = getLocationSplits(db, goodsId, colorCode, warehouseId)
    if (diffLocationSplits(ledger, splits).length > 0) issues.push({ goodsId, colorCode, warehouseId, ledger, splits })
  }
  return issues
}

export interface MoveLocationInput {
  goodsId: unknown
  colorCode: unknown
  warehouseId: unknown
  /** 从哪一处挪，空串 = 未指定库位的货 */
  from: unknown
  /** 挪到哪一处，空串 = 清掉库位（变成未指定） */
  to: unknown
  /** 挪多少，不填 = 这一处全部 */
  qty?: unknown
  /** 目标库位已经有货时，确认把数量合并进去 */
  merge?: unknown
  /** 谁挪的，记进按库位的流水 */
  operatorId?: unknown
}

/**
 * 台账上手工挪库位：货挪了地方，不经过任何单据，不写库存流水，只记操作日志，
 * 另记两行按库位的流水（来源减、目标加），出入库流水页按库位看的结存才对得上。
 * 目标库位已经有这批货、又没带 merge 时报 LOCATION_MERGE_REQUIRED，前端问过用户再带 merge 重发。
 */
export function moveBatchLocation(db: AppDatabase, input: MoveLocationInput): StockLocationSplit[] {
  const goodsId = readPositiveNumber(input.goodsId)
  const warehouseId = readPositiveNumber(input.warehouseId)
  const colorCode = String(input.colorCode ?? '').trim()
  if (!goodsId || !warehouseId || !colorCode) throw createValidationError('请指定要调整库位的批次')
  const from = String(input.from ?? '').trim()
  const to = String(input.to ?? '').trim()

  return db.transaction(() => {
    const goods = db.prepare('SELECT code, unit FROM goods WHERE id = ?').get(goodsId) as { code: string; unit: string } | undefined
    if (!goods) throw createValidationError('这个批次没有库存记录')
    const before = getLocationSplits(db, goodsId, colorCode, warehouseId)
    const after = applyBatchMove(db, input, goods.code, goodsId, colorCode, warehouseId, from, to)
    recordLocationMovement(db, goodsId, colorCode, warehouseId, diffLocationSplits(before, after), 0, {
      movementId: 0,
      date: nowLocal().slice(0, 10),
      code: goods.code,
      unit: String(goods.unit ?? ''),
      operatorId: readPositiveNumber(input.operatorId) ?? 0,
      remark: `${from || '未指定'} → ${to || '未指定'}`,
    })
    return after
  })()
}

function applyBatchMove(
  db: AppDatabase,
  input: MoveLocationInput,
  code: string,
  goodsId: number,
  colorCode: string,
  warehouseId: number,
  from: string,
  to: string,
): StockLocationSplit[] {
  if (to && !getStorageLocations(db).includes(to)) {
    throw createValidationError(`库位「${to}」不在库位字典里，先到 设置 → 系统字段管理 添加`)
  }
  if (from === to) return getLocationSplits(db, goodsId, colorCode, warehouseId)

  const balance = balanceOf(db, goodsId, colorCode, warehouseId)
  const rows = readSplits(db, goodsId, colorCode, warehouseId)
  const current = composeSplits(rows, balance)
  const source = current.find(split => split.location === from)

  // 已出完的批次：没有数量可挪，只是改「记住的那一处」。从没进过货的不能凭空建
  if (balance <= 0) {
    const hadCell = db.prepare(`
      SELECT 1 FROM stock_movements WHERE goods_id = ? AND color_code = ? AND warehouse_id = ? LIMIT 1
    `).get(goodsId, colorCode, warehouseId)
    if (!hadCell) throw createValidationError('这个批次没有库存记录')
    if (!from && !to) return current
    const remembered = rows.find(row => row.location === from)
    if (!remembered && from) throw createValidationError(`这批货不在「${from}」`)
    const next = rows.filter(row => row.location !== from && row.location !== to)
    if (to) next.push({ location: to, qty: 0, since: remembered?.since ?? nowLocal() })
    writeSplits(db, goodsId, colorCode, warehouseId, next)
    logMove(db, code, colorCode, from, to, 0, false)
    return getLocationSplits(db, goodsId, colorCode, warehouseId)
  }

  if (!source || source.qty <= 0) throw createValidationError(`这批货不在「${from || '未指定库位'}」`)
  const requested = input.qty == null || input.qty === '' ? source.qty : roundQty(Number(input.qty))
  if (!Number.isFinite(requested) || requested <= 0) throw createValidationError('挪动数量要大于 0')
  if (requested > source.qty) {
    throw createValidationError(`「${from || '未指定库位'}」只有 ${source.qty}，不能挪 ${requested}`)
  }

  const target = to ? current.find(split => split.location === to && split.qty > 0) : undefined
  if (target && !input.merge) {
    throw createConflictError(
      `「${to}」已有这批货 ${target.qty}，挪过去后合并成 ${roundQty(target.qty + requested)}`,
      'LOCATION_MERGE_REQUIRED',
      { location: to, existingQty: target.qty, movingQty: requested, mergedQty: roundQty(target.qty + requested) },
    )
  }

  // 「未指定」不是一行数据：从它挪走 = 给目标加数量；挪进它 = 从来源减数量
  const now = nowLocal()
  if (from) {
    const row = rows.find(item => item.location === from)!
    row.qty = roundQty(row.qty - requested)
  }
  if (to) {
    const row = rows.find(item => item.location === to)
    if (row) {
      if (row.qty <= 0) row.since = rows.find(item => item.location === from)?.since ?? now
      row.qty = roundQty(Math.max(row.qty, 0) + requested)
    } else {
      // 新库位接着原来那处的进货时间排：货还是那批货，只是挪了地方
      rows.push({ location: to, qty: requested, since: rows.find(item => item.location === from)?.since ?? now })
    }
  }
  writeSplits(db, goodsId, colorCode, warehouseId, rows)
  logMove(db, code, colorCode, from, to, requested, Boolean(target))
  return getLocationSplits(db, goodsId, colorCode, warehouseId)
}

function logMove(db: AppDatabase, code: string, colorCode: string, from: string, to: string, qty: number, merged: boolean) {
  writeLog(
    db,
    `调整库位：<strong>${escapeHtml(code)}</strong> 色号 ${escapeHtml(colorCode)}`
      + `${qty > 0 ? ` ${qty}` : ''}，${escapeHtml(from || '未指定')} → <strong>${escapeHtml(to || '未指定')}</strong>`
      + (merged ? '（合并）' : ''),
    'goods',
  )
}

/**
 * 升级迁移：旧表 stock_batch_locations（一个批次一个库位）搬进分布表，
 * 当前结存整个记在那一处（以前账上就是这么认为的），然后删掉旧表。幂等：旧表不在就什么都不做。
 */
export function migrateBatchLocationsToSplits(db: AppDatabase) {
  if (!tableExists(db, 'stock_batch_locations')) return
  db.transaction(() => {
    db.exec(`
      INSERT OR IGNORE INTO stock_location_balances (goods_id, color_code, warehouse_id, location, qty, since, updated_at)
      SELECT l.goods_id, l.color_code, l.warehouse_id, l.location, MAX(COALESCE(b.qty, 0), 0), l.updated_at, l.updated_at
      FROM stock_batch_locations l
      LEFT JOIN stock_balances b
        ON b.goods_id = l.goods_id AND b.color_code = l.color_code AND b.warehouse_id = l.warehouse_id
      WHERE TRIM(l.location) <> ''
    `)
    db.exec('DROP TABLE stock_batch_locations')
  })()
}
