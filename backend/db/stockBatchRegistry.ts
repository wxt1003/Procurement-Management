/**
 * 登记新色号（2026-10-25 用户定）：给现有编号先建一个库存为 0 的色号（批次）。
 *
 * 为什么要单独记：结存表不留零行、流水数量不能为 0，一个从没进出过的色号在系统里没地方存，
 * 入库批次选择、销售开单、退货、盘点都选不到它。登记后：
 * · 批次列表（stock.ts 的 CELLS_WITH_SOLD_OUT_SQL）把它当成一个零结存格子，入库、盘点、台账「含已出完」、
 *   色号写法对齐都认它；销售开单的商品搜索另外并进来（UNUSED_REGISTERED_SQL）。台账默认「在库」不显示它，
 *   和已出完的色号一样（用户定）。
 * · 库位：往 stock_location_balances 写一行数量 0 的「记住的库位」——入库不选库位时货就放进那儿，
 *   台账、开单显示的也是它（见 stockLocation.ts 的 composeSplits / applyLocationMovement）。
 * · 参考进价：默认取这个编号其他批次最近一笔入库成本，没有就用档案进价；可改。台账「最近进价」在没入库前
 *   显示它；还是**销售成本的兜底**——货没到先卖出去时，毛利按它算（salesCost.ts 的 batchAverageCostSql）。
 *   看不到成本的人登记时不能填，按默认值记。
 * · 只有「库存调整」权限能登记、改、删。没有任何进出时可以改库位和参考进价、可以删；有了进出就只能按现有规则禁用。
 *
 * 依赖方向：stock / stockLocation / salesCost ← stockBatchRegistry。
 */
import { DEFAULT_COLOR_CODE } from '../schema'
import { type AppDatabase, createValidationError, escapeHtml, nowLocal, readNumber, readPositiveNumber } from './core'
import { writeLog } from './log'
import { canViewCost, maskCostFields } from './permission'
import { CELLS_WITH_SOLD_OUT_SQL, normalizeColorCode } from './stock'
import { displayColorCode } from './stockAlertRules'
import { resolveStorageLocation } from './storageLocation'

export interface RegisteredBatch {
  goodsId: number
  code: string
  colorCode: string
  warehouseId: number
  location: string
  /** 参考进价（分）。没有「看成本」权限时为 null */
  refCostCents: number | null
}

export interface NewBatchDefaults {
  goodsId: number
  code: string
  /** 这个编号在当前仓库已有的色号（含已出完的、已登记的），界面上提示别重复 */
  colors: string[]
  /** 默认参考进价（分）：其他批次最近一笔入库成本，没有就是档案进价；都没有为 null。没有「看成本」权限时为 null */
  refCostCents: number | null
}

const COST_FIELDS = ['refCostCents'] as const

function readCell(input: Record<string, unknown> | null | undefined) {
  const goodsId = readPositiveNumber(input?.goodsId) ?? 0
  const warehouseId = readPositiveNumber(input?.warehouseId) ?? 0
  if (!goodsId) throw createValidationError('请选择编号')
  if (!warehouseId) throw createValidationError('请选择仓库')
  return { goodsId, warehouseId }
}

function goodsOf(db: AppDatabase, goodsId: number) {
  const goods = db.prepare('SELECT id, code, price FROM goods WHERE id = ?').get(goodsId) as
    { id: number; code: string; price: number | null } | undefined
  if (!goods) throw createValidationError(`商品不存在（ID:${goodsId}）`)
  return goods
}

/** 默认参考进价：这个编号（不分色号、仓库）最近一笔带成本的入库；没有就用档案进价 */
function defaultRefCostCents(db: AppDatabase, goodsId: number, price: number | null): number | null {
  const row = db.prepare(`
    SELECT cost_cents FROM stock_movements
    WHERE goods_id = ? AND type IN ('PURCHASE_IN', 'OPENING', 'MERGE_IN') AND qty > 0 AND cost_cents > 0
    ORDER BY date DESC, id DESC LIMIT 1
  `).get(goodsId) as { cost_cents: number } | undefined
  if (row) return Number(row.cost_cents)
  const cents = Math.round(Number(price ?? 0) * 100)
  return cents > 0 ? cents : null
}

/** 这一格有没有过任何进出（流水）。有过就不能再改库位、参考进价，也不能删 */
function hasMovements(db: AppDatabase, goodsId: number, colorCode: string, warehouseId: number): boolean {
  return Boolean(db.prepare(`
    SELECT 1 FROM stock_movements WHERE goods_id = ? AND color_code = ? AND warehouse_id = ? LIMIT 1
  `).get(goodsId, colorCode, warehouseId))
}

/** 参考进价：看得到成本的人按填的记（空 = 默认值），看不到的一律按默认值 */
function readRefCost(db: AppDatabase, value: unknown, fallback: number | null): number | null {
  if (!canViewCost(db) || value === undefined || value === null || value === '') return fallback
  const cents = Math.round(readNumber(value))
  if (!Number.isFinite(cents) || cents < 0) throw createValidationError('参考进价不能为负数')
  return cents
}

/** 写这一格的「记住的库位」（数量 0）；空串 = 不指定，不写 */
function writeLocation(db: AppDatabase, goodsId: number, colorCode: string, warehouseId: number, location: string) {
  db.prepare('DELETE FROM stock_location_balances WHERE goods_id = ? AND color_code = ? AND warehouse_id = ?')
    .run(goodsId, colorCode, warehouseId)
  if (!location) return
  const now = nowLocal()
  db.prepare(`
    INSERT INTO stock_location_balances (goods_id, color_code, warehouse_id, location, qty, since, updated_at)
    VALUES (?, ?, ?, ?, 0, ?, ?)
  `).run(goodsId, colorCode, warehouseId, location, now, now)
}

function readRegistered(db: AppDatabase, goodsId: number, colorCode: string, warehouseId: number): RegisteredBatch {
  const row = db.prepare(`
    SELECT r.goods_id, g.code, r.color_code, r.warehouse_id, r.ref_cost_cents,
      (SELECT location FROM stock_location_balances l
       WHERE l.goods_id = r.goods_id AND l.color_code = r.color_code AND l.warehouse_id = r.warehouse_id
       ORDER BY since DESC LIMIT 1) AS location
    FROM stock_batch_registry r JOIN goods g ON g.id = r.goods_id
    WHERE r.goods_id = ? AND r.color_code = ? AND r.warehouse_id = ?
  `).get(goodsId, colorCode, warehouseId) as Record<string, unknown> | undefined
  if (!row) throw createValidationError('这个色号不是登记的新色号')
  return maskCostFields({
    goodsId: Number(row.goods_id),
    code: String(row.code ?? ''),
    colorCode: String(row.color_code),
    warehouseId: Number(row.warehouse_id),
    location: String(row.location ?? ''),
    refCostCents: row.ref_cost_cents == null ? null : Number(row.ref_cost_cents),
  }, canViewCost(db), COST_FIELDS)
}

/** 登记弹窗选了编号后：这个编号在当前仓库已有的色号、默认参考进价 */
export function getNewBatchDefaults(db: AppDatabase, input: Record<string, unknown>): NewBatchDefaults {
  const { goodsId, warehouseId } = readCell(input)
  const goods = goodsOf(db, goodsId)
  const colors = (db.prepare(`
    SELECT DISTINCT color_code FROM (${CELLS_WITH_SOLD_OUT_SQL}) WHERE goods_id = ? AND warehouse_id = ? ORDER BY color_code
  `).all(goodsId, warehouseId) as Array<{ color_code: string }>).map(row => row.color_code)
  return maskCostFields({
    goodsId, code: goods.code, colors, refCostCents: defaultRefCostCents(db, goodsId, goods.price),
  }, canViewCost(db), COST_FIELDS)
}

/**
 * 登记一个新色号。色号不分大小写不能和这一格已有的（含已出完、已登记的）重复；
 * 别的仓库已经有同一色号时沿用那边的写法（同一批货在流水里只有一种写法）。DF 是「未指定色号」，不用登记
 */
export function registerBatch(db: AppDatabase, input: Record<string, unknown>, operatorId = 0): RegisteredBatch {
  const run = db.transaction(() => {
    const { goodsId, warehouseId } = readCell(input)
    const goods = goodsOf(db, goodsId)
    if (!db.prepare('SELECT 1 FROM warehouses WHERE id = ?').get(warehouseId)) throw createValidationError('仓库不存在')
    const typed = String(input?.colorCode ?? '').trim()
    if (!typed) throw createValidationError('请填写色号')
    let colorCode = normalizeColorCode(typed, db)
    if (colorCode === DEFAULT_COLOR_CODE) {
      throw createValidationError(`${displayColorCode(db, DEFAULT_COLOR_CODE)} 是「未指定色号」，每个编号本来就有，不用登记`)
    }
    if (colorCode.length > 30) throw createValidationError('色号最多 30 个字')

    const here = db.prepare(`
      SELECT color_code FROM (${CELLS_WITH_SOLD_OUT_SQL})
      WHERE goods_id = ? AND warehouse_id = ? AND color_code = ? COLLATE NOCASE LIMIT 1
    `).get(goodsId, warehouseId, colorCode) as { color_code: string } | undefined
    if (here) throw createValidationError(`${goods.code} 在这个仓库已经有色号 ${displayColorCode(db, here.color_code)} 了`)
    const elsewhere = db.prepare(`
      SELECT color_code FROM (${CELLS_WITH_SOLD_OUT_SQL})
      WHERE goods_id = ? AND color_code = ? COLLATE NOCASE LIMIT 1
    `).get(goodsId, colorCode) as { color_code: string } | undefined
    if (elsewhere) colorCode = elsewhere.color_code

    const location = resolveStorageLocation(db, input?.location, goods.code)
    const refCost = readRefCost(db, input?.refCostCents, defaultRefCostCents(db, goodsId, goods.price))
    const now = nowLocal()
    db.prepare(`
      INSERT INTO stock_batch_registry (goods_id, color_code, warehouse_id, ref_cost_cents, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(goodsId, colorCode, warehouseId, refCost, operatorId, now, now)
    writeLocation(db, goodsId, colorCode, warehouseId, location)
    writeLog(
      db,
      `新增色号：<strong>${escapeHtml(goods.code)}</strong> 色号 ${escapeHtml(displayColorCode(db, colorCode))}`
        + `${location ? `，库位 ${escapeHtml(location)}` : ''}，库存 0`,
      'goods',
    )
    return readRegistered(db, goodsId, colorCode, warehouseId)
  })
  return run()
}

function requireUnused(db: AppDatabase, input: Record<string, unknown>, action: string) {
  const { goodsId, warehouseId } = readCell(input)
  const colorCode = String(input?.colorCode ?? '').trim()
  const goods = goodsOf(db, goodsId)
  const registered = db.prepare(`
    SELECT ref_cost_cents FROM stock_batch_registry WHERE goods_id = ? AND color_code = ? AND warehouse_id = ?
  `).get(goodsId, colorCode, warehouseId) as { ref_cost_cents: number | null } | undefined
  if (!registered) throw createValidationError('这个色号不是登记的新色号')
  if (hasMovements(db, goodsId, colorCode, warehouseId)) {
    throw createValidationError(`${goods.code} 色号 ${displayColorCode(db, colorCode)} 已经有进出记录了，不能再${action}`)
  }
  return { goodsId, warehouseId, colorCode, goods, refCostCents: registered.ref_cost_cents }
}

/** 改登记的新色号的库位、参考进价。只在还没有任何进出时能改 */
export function updateRegisteredBatch(db: AppDatabase, input: Record<string, unknown>): RegisteredBatch {
  const run = db.transaction(() => {
    const cell = requireUnused(db, input, '修改')
    const location = resolveStorageLocation(db, input?.location, cell.goods.code)
    const refCost = readRefCost(db, input?.refCostCents, cell.refCostCents)
    db.prepare(`
      UPDATE stock_batch_registry SET ref_cost_cents = ?, updated_at = ? WHERE goods_id = ? AND color_code = ? AND warehouse_id = ?
    `).run(refCost, nowLocal(), cell.goodsId, cell.colorCode, cell.warehouseId)
    writeLocation(db, cell.goodsId, cell.colorCode, cell.warehouseId, location)
    writeLog(
      db,
      `修改新增色号：<strong>${escapeHtml(cell.goods.code)}</strong> 色号 ${escapeHtml(displayColorCode(db, cell.colorCode))}`
        + `，库位 ${escapeHtml(location || '不指定')}`,
      'goods',
    )
    return readRegistered(db, cell.goodsId, cell.colorCode, cell.warehouseId)
  })
  return run()
}

/** 删掉登记错的新色号（连同记住的库位、禁用标记）。只在还没有任何进出时能删 */
export function deleteRegisteredBatch(db: AppDatabase, input: Record<string, unknown>) {
  const run = db.transaction(() => {
    const cell = requireUnused(db, input, '删除')
    const args = [cell.goodsId, cell.colorCode, cell.warehouseId]
    db.prepare('DELETE FROM stock_batch_registry WHERE goods_id = ? AND color_code = ? AND warehouse_id = ?').run(...args)
    db.prepare('DELETE FROM stock_location_balances WHERE goods_id = ? AND color_code = ? AND warehouse_id = ?').run(...args)
    db.prepare('DELETE FROM stock_batch_disabled WHERE goods_id = ? AND color_code = ? AND warehouse_id = ?').run(...args)
    writeLog(
      db,
      `删除新增色号：<strong>${escapeHtml(cell.goods.code)}</strong> 色号 ${escapeHtml(displayColorCode(db, cell.colorCode))}`,
      'goods',
    )
    return { success: true }
  })
  return run()
}
