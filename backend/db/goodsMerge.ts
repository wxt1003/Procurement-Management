/**
 * 编号合并（2026-10-15，原型 specs/002-inventory/prototypes/goods-merge-v1.html）。
 *
 * 同一个货录成了几个编号（A1S / A1B / A1C），合成一个。用户定的规则：
 * · 条件：规格、供货商相同；品牌要么相同，要么被合并的为空。只有管理员能做（路由 auth: 'admin'）。
 * · **转移库存、保留历史**：被合并编号每个有结存的「色号 × 仓库」记一笔合并调出（MERGE_OUT），
 *   保留编号记一笔合并调入（MERGE_IN），成本 = 被合并批次的加权平均入库成本。过去的单据、流水不改写。
 * · 色号相同（不分大小写，不分仓库——成本是批次的属性）：用户逐个选「数量合并」还是「改为新色号」。
 *   数量合并后单价自然是加权平均：batchAverageCostSql 认 MERGE_IN。
 * · 被合并的商品档案**直接删除**，各价位售价以保留档案为准（goods_prices 级联删除）。
 * · 有未完成单据（goodsUsage.ts）先拦下；已发出的报价单把关联改到保留编号，单上印的编号不变。
 * · 可以自定义合并后的编号：保留档案改名。保留档案品牌为空、被合并的有品牌时补上品牌。
 *
 * 整个合并在一个事务里，任何一步出错全部回滚。
 */
import { absorbLocationSplits, composeSplits, formatLocationSplits, getLocationSplits, locationRowsSql, parseLocationRows } from './stockLocation'
import {
  type AppDatabase,
  createValidationError,
  escapeHtml,
  nowLocal,
  readPositiveNumber,
} from './core'
import { resolveOperatorName, writeLog } from './log'
import { getBatchAverageCostCents } from './salesCost'
import { normalizeColorCode, postStockMovement, todayLocal } from './stock'
import { displayColorCode } from './stockAlertRules'
import { countIssuedQuotesForGoods, findPendingDocsForGoods, type GoodsPendingDoc } from './goodsUsage'

export const GOODS_MERGE_OUT_SOURCE = 'goods_merge_out'
export const GOODS_MERGE_IN_SOURCE = 'goods_merge_in'

export interface GoodsMergeCandidate {
  id: number
  code: string
  brand: string
  spec: string
  unit: string
  supplierId: number
  supplierName: string
  /** 各仓库结存合计 */
  qty: number
  /** 有结存的批次数（色号 × 仓库） */
  batches: number
}

export interface GoodsMergeCell {
  colorCode: string
  warehouseId: number
  warehouseName: string
  qty: number
  location: string
  disabled: boolean
  /** 这个「编号 × 色号」批次的加权平均入库单位成本（分）；没有带成本的入库时为 null */
  avgCostCents: number | null
  /** 批次全部带成本入库的数量 / 金额（分），预览合并后单价用 */
  inboundQty: number
  inboundCostCents: number
}

export interface GoodsMergeGoods extends GoodsMergeCandidate {
  cells: GoodsMergeCell[]
  /** 已发出的报价单张数，合并时改挂 */
  issuedQuotes: number
}

export interface GoodsMergePreview {
  goods: GoodsMergeGoods[]
  pending: GoodsPendingDoc[]
}

export interface GoodsMergeChoice {
  goodsId: number
  colorCode: string
  mode: 'merge' | 'new'
  newColor?: string
}

export interface GoodsMergeInput {
  goodsIds: number[]
  /** 保留哪条商品档案 */
  targetId: number
  /** 自定义合并后的编号；不填 = 用保留档案原来的编号 */
  newCode?: string
  choices?: GoodsMergeChoice[]
}

export interface GoodsMergeResult {
  mergeId: number
  targetId: number
  code: string
  movedCells: number
}

/* ── 候选与预览 ─────────────────────────────────────────── */

/**
 * 第 1 步的候选列表。没输入时列有结存的编号（真正需要合并的多半是在库的）；
 * 输入了就在全部商品档案里按编号 / 品牌 / 规格 / 供货商找，有结存的排前面。
 */
export function getGoodsMergeCandidates(db: AppDatabase, search: unknown): GoodsMergeCandidate[] {
  const text = String(search ?? '').trim()
  const qtySql = '(SELECT COALESCE(SUM(b.qty), 0) FROM stock_balances b WHERE b.goods_id = g.id) AS qty, (SELECT COUNT(*) FROM stock_balances b WHERE b.goods_id = g.id AND b.qty <> 0) AS batches'
  const rows = text
    ? db.prepare(`
        SELECT g.id, g.code, g.brand, g.spec, g.unit, g.supplier_id, COALESCE(s.name, '') AS supplier_name, ${qtySql}
        FROM goods g LEFT JOIN suppliers s ON s.id = g.supplier_id
        WHERE g.code LIKE @like OR g.brand LIKE @like OR g.spec LIKE @like OR s.name LIKE @like
        ORDER BY (qty = 0), g.code
        LIMIT 200
      `).all({ like: `%${text}%` })
    : db.prepare(`
        SELECT g.id, g.code, g.brand, g.spec, g.unit, g.supplier_id, COALESCE(s.name, '') AS supplier_name, ${qtySql}
        FROM goods g LEFT JOIN suppliers s ON s.id = g.supplier_id
        WHERE EXISTS (SELECT 1 FROM stock_balances b WHERE b.goods_id = g.id)
        ORDER BY g.code
        LIMIT 300
      `).all()
  return (rows as Array<Record<string, unknown>>).map(rowToCandidate)
}

function rowToCandidate(row: Record<string, unknown>): GoodsMergeCandidate {
  return {
    id: Number(row.id),
    code: String(row.code ?? ''),
    brand: String(row.brand ?? ''),
    spec: String(row.spec ?? ''),
    unit: String(row.unit ?? ''),
    supplierId: Number(row.supplier_id ?? 0),
    supplierName: String(row.supplier_name ?? ''),
    qty: roundQty(Number(row.qty ?? 0)),
    batches: Number(row.batches ?? 0),
  }
}

function readGoodsIds(value: unknown): number[] {
  const list = Array.isArray(value) ? value : []
  return [...new Set(list.map(item => readPositiveNumber(item)).filter((id): id is number => id != null))]
}

function loadGoods(db: AppDatabase, ids: number[]): GoodsMergeGoods[] {
  if (ids.length === 0) return []
  const json = JSON.stringify(ids)
  const rows = db.prepare(`
    SELECT g.id, g.code, g.brand, g.spec, g.unit, g.supplier_id, COALESCE(s.name, '') AS supplier_name,
      (SELECT COALESCE(SUM(b.qty), 0) FROM stock_balances b WHERE b.goods_id = g.id) AS qty
    FROM goods g LEFT JOIN suppliers s ON s.id = g.supplier_id
    WHERE g.id IN (SELECT value FROM json_each(?))
  `).all(json) as Array<Record<string, unknown>>
  const byId = new Map(rows.map(row => [Number(row.id), row]))

  const cellRows = db.prepare(`
    SELECT b.goods_id, b.color_code, b.warehouse_id, b.qty,
      COALESCE(w.name, '') AS warehouse_name,
      ${locationRowsSql('b')} AS location_rows,
      (dis.goods_id IS NOT NULL) AS disabled
    FROM stock_balances b
    LEFT JOIN warehouses w ON w.id = b.warehouse_id
    LEFT JOIN stock_batch_disabled dis
      ON dis.goods_id = b.goods_id AND dis.color_code = b.color_code AND dis.warehouse_id = b.warehouse_id
    WHERE b.goods_id IN (SELECT value FROM json_each(?)) AND b.qty <> 0
    ORDER BY b.goods_id, b.color_code, b.warehouse_id
  `).all(json) as Array<Record<string, unknown>>
  const inbound = db.prepare(`
    SELECT goods_id, color_code, SUM(qty) AS iq, SUM(qty * cost_cents) AS ic
    FROM stock_movements
    WHERE goods_id IN (SELECT value FROM json_each(?))
      AND type IN ('PURCHASE_IN', 'OPENING', 'MERGE_IN') AND qty > 0 AND cost_cents > 0
    GROUP BY goods_id, color_code
  `).all(json) as Array<Record<string, unknown>>
  const inboundByKey = new Map(inbound.map(row => [`${row.goods_id}|${row.color_code}`, row]))
  const quotes = countIssuedQuotesForGoods(db, ids)

  // 按调用方给的顺序返回：第一个是「基准」
  return ids.filter(id => byId.has(id)).map(id => {
    const row = byId.get(id)!
    const cells = cellRows.filter(cell => Number(cell.goods_id) === id).map(cell => {
      const agg = inboundByKey.get(`${id}|${cell.color_code}`)
      const iq = Number(agg?.iq ?? 0)
      const ic = Number(agg?.ic ?? 0)
      return {
        colorCode: String(cell.color_code),
        warehouseId: Number(cell.warehouse_id),
        warehouseName: String(cell.warehouse_name ?? ''),
        qty: roundQty(Number(cell.qty ?? 0)),
        location: formatLocationSplits(composeSplits(parseLocationRows(cell.location_rows), roundQty(Number(cell.qty ?? 0)))),
        disabled: Boolean(cell.disabled),
        avgCostCents: iq > 0 ? ic / iq : null,
        inboundQty: roundQty(iq),
        inboundCostCents: Math.round(ic),
      }
    })
    return { ...rowToCandidate(row), batches: cells.length, cells, issuedQuotes: quotes.get(id) ?? 0 }
  })
}

/** 第 1 步选了编号后：各编号的批次明细、未完成单据、已发出的报价单 */
export function previewGoodsMerge(db: AppDatabase, goodsIds: unknown): GoodsMergePreview {
  const ids = readGoodsIds(goodsIds)
  return { goods: loadGoods(db, ids), pending: findPendingDocsForGoods(db, ids) }
}

/* ── 合并 ──────────────────────────────────────────────── */

const colorKey = (color: string) => color.trim().toUpperCase()

export function mergeGoods(db: AppDatabase, input: GoodsMergeInput, operatorId = 0): GoodsMergeResult {
  const run = db.transaction((): GoodsMergeResult => {
    const ids = readGoodsIds(input?.goodsIds)
    if (ids.length < 2) throw createValidationError('至少选择 2 个编号才能合并')
    const goods = loadGoods(db, ids)
    if (goods.length !== ids.length) throw createValidationError('有编号已经不存在了，请重新打开编号合并工具')

    /* 条件 */
    if (new Set(goods.map(g => g.spec)).size > 1) throw createValidationError('规格不一致，不能合并')
    if (new Set(goods.map(g => g.supplierId)).size > 1) throw createValidationError('供货商不一致，不能合并')
    const brands = [...new Set(goods.map(g => g.brand).filter(Boolean))]
    if (brands.length > 1) throw createValidationError(`品牌不一致（${brands.join('、')}），品牌只能相同或者被合并的为空`)
    const pending = findPendingDocsForGoods(db, ids)
    if (pending.length > 0) {
      throw createValidationError(`有 ${pending.length} 张未完成单据用着这些编号，处理完（审核 / 过账 / 删除）才能合并：${pending.map(doc => doc.text).join('；')}`)
    }

    const target = goods.find(g => g.id === readPositiveNumber(input?.targetId))
    if (!target) throw createValidationError('请选择保留哪个编号的商品档案')
    const others = goods.filter(g => g.id !== target.id)

    const newCode = String(input?.newCode ?? '').trim()
    const finalCode = newCode || target.code
    if (newCode && newCode.toUpperCase() !== target.code.toUpperCase()) {
      const clash = db.prepare(`
        SELECT code FROM goods
        WHERE UPPER(TRIM(code)) = ? AND supplier_id = ? AND id NOT IN (SELECT value FROM json_each(?))
        LIMIT 1
      `).get(newCode.toUpperCase(), target.supplierId, JSON.stringify(ids)) as { code: string } | undefined
      if (clash) throw createValidationError(`供货商「${target.supplierName}」已有编号 ${clash.code}，不能重名`)
    }

    /* 色号：按不分大小写的色号归组，算出每个被合并批次转到哪个色号 */
    const groups = new Map<string, { spelling: string; goodsIds: Set<number> }>()
    for (const g of [target, ...others]) {
      for (const cell of g.cells) {
        const key = colorKey(cell.colorCode)
        const group = groups.get(key) ?? { spelling: cell.colorCode, goodsIds: new Set<number>() }
        group.goodsIds.add(g.id)
        groups.set(key, group)
      }
    }
    // 新色号不能撞上保留编号已有的任何色号（含已出完的——那等于并进它的老批次，请选数量合并）
    // 登记了还没进过货的新色号（stock_batch_registry）也算已有
    const targetColors = new Set((db.prepare(`
      SELECT color_code FROM stock_movements WHERE goods_id = ?
      UNION SELECT color_code FROM stock_batch_registry WHERE goods_id = ?
    `).all(target.id, target.id) as Array<{ color_code: string }>).map(row => colorKey(row.color_code)))
    const choices = Array.isArray(input?.choices) ? input.choices : []
    const usedNew = new Map<string, string>()
    const destination = new Map<string, string>()  // `${goodsId}|${colorKey}` → 转入的色号
    for (const g of others) {
      for (const key of new Set(g.cells.map(cell => colorKey(cell.colorCode)))) {
        const group = groups.get(key)!
        let to = group.spelling
        if (group.goodsIds.size > 1) {
          const choice = choices.find(item => Number(item?.goodsId) === g.id && colorKey(String(item?.colorCode ?? '')) === key)
          if (choice?.mode === 'new') {
            const color = normalizeColorCode(String(choice.newColor ?? '').trim().toUpperCase(), db)
            const label = displayColorCode(db, group.spelling)
            if (!String(choice.newColor ?? '').trim()) throw createValidationError(`${g.code} 的色号 ${label} 选了改为新色号，请填写新色号`)
            const ck = colorKey(color)
            if (groups.has(ck) || targetColors.has(ck)) {
              throw createValidationError(`新色号 ${displayColorCode(db, color)} 已存在，相同色号请选「数量合并」`)
            }
            if (usedNew.has(ck)) throw createValidationError(`新色号 ${displayColorCode(db, color)} 和 ${usedNew.get(ck)} 改的重复了`)
            usedNew.set(ck, g.code)
            to = color
          }
        }
        destination.set(`${g.id}|${key}`, to)
      }
    }

    /* 保留档案：先改名 / 补品牌，合并调入的流水快照才是合并后的编号 */
    const fillBrand = !target.brand && brands.length === 1 ? brands[0] : ''
    if (newCode || fillBrand) {
      db.prepare('UPDATE goods SET code = ?, brand = ? WHERE id = ?').run(finalCode, fillBrand || target.brand, target.id)
    }

    const now = nowLocal()
    const mergeId = Number(db.prepare(`
      INSERT INTO goods_merges (target_goods_id, target_code, old_code, merged_json, operator_id, operator_name, spec, unit, supplier_name, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      target.id, finalCode, finalCode === target.code ? '' : target.code,
      JSON.stringify(others.map(g => ({ id: g.id, code: g.code, brand: g.brand }))), operatorId,
      resolveOperatorName('goods'), target.spec, target.unit, target.supplierName, now,
    ).lastInsertRowid)
    const insertLine = db.prepare(`
      INSERT INTO goods_merge_lines (merge_id, from_goods_id, from_code, from_color, to_color, warehouse_id, qty, cost_cents)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `)
    const hadCell = db.prepare('SELECT 1 FROM stock_movements WHERE goods_id = ? AND color_code = ? AND warehouse_id = ? LIMIT 1')
    const date = todayLocal()
    let movedCells = 0

    for (const g of others) {
      for (const cell of g.cells) {
        const to = destination.get(`${g.id}|${colorKey(cell.colorCode)}`) ?? cell.colorCode
        const avg = getBatchAverageCostCents(db, g.id, cell.colorCode)
        const cost = avg == null ? 0 : Math.round(avg)
        const isNewBatch = !hadCell.get(target.id, to, cell.warehouseId)
        const lineId = Number(insertLine.run(mergeId, g.id, g.code, cell.colorCode, to, cell.warehouseId, cell.qty, cost).lastInsertRowid)
        const fromLabel = displayColorCode(db, cell.colorCode)
        // 库位分布整个跟过去（同名库位数量相加），所以两笔流水都不自动落库位
        const splits = getLocationSplits(db, g.id, cell.colorCode, cell.warehouseId)
        postStockMovement(db, {
          date, type: 'MERGE_OUT', goodsId: g.id, colorCode: cell.colorCode, warehouseId: cell.warehouseId,
          qty: -cell.qty, costCents: cost, sourceType: GOODS_MERGE_OUT_SOURCE, sourceLineId: lineId,
          operatorId, remark: `合并到 ${finalCode}${to === cell.colorCode ? '' : ` 色号 ${displayColorCode(db, to)}`}`,
          skipLocation: true, ledgerSplits: splits.map(split => ({ location: split.location, qty: -split.qty })),
        })
        postStockMovement(db, {
          date, type: 'MERGE_IN', goodsId: target.id, colorCode: to, warehouseId: cell.warehouseId,
          qty: cell.qty, costCents: cost, sourceType: GOODS_MERGE_IN_SOURCE, sourceLineId: lineId,
          operatorId, remark: `由 ${g.code} 色号 ${fromLabel} 合并转入`,
          skipLocation: true, ledgerSplits: splits,
        })
        absorbLocationSplits(db, splits, target.id, to, cell.warehouseId)
        // 禁用状态：整批转过去成了新批次时跟着带过去；并进已有批次的以保留编号为准
        if (cell.disabled && isNewBatch) {
          db.prepare(`
            INSERT OR IGNORE INTO stock_batch_disabled (goods_id, color_code, warehouse_id, operator_id, disabled_at) VALUES (?, ?, ?, ?, ?)
          `).run(target.id, to, cell.warehouseId, operatorId, now)
        }
        movedCells += 1
      }
    }

    /* 已发出的报价单改挂；被合并的档案连同库位、禁用记录一起删（售价级联删除） */
    const otherJson = JSON.stringify(others.map(g => g.id))
    db.prepare('UPDATE quote_items SET goods_id = ? WHERE goods_id IN (SELECT value FROM json_each(?))').run(target.id, otherJson)
    // 调货开单追踪池跟着改挂，合并后开在保留编号上的单照样能对上
    db.prepare('UPDATE direct_track_pool SET goods_id = ?, code = ? WHERE goods_id IN (SELECT value FROM json_each(?))').run(target.id, finalCode, otherJson)
    db.prepare('DELETE FROM stock_location_balances WHERE goods_id IN (SELECT value FROM json_each(?))').run(otherJson)
    db.prepare('DELETE FROM stock_batch_disabled WHERE goods_id IN (SELECT value FROM json_each(?))').run(otherJson)
    // 登记的新色号同已出完的色号一样不转移，跟着档案删（有结存的格子上面已经转过去了）
    db.prepare('DELETE FROM stock_batch_registry WHERE goods_id IN (SELECT value FROM json_each(?))').run(otherJson)
    db.prepare('DELETE FROM goods WHERE id IN (SELECT value FROM json_each(?))').run(otherJson)

    writeLog(
      db,
      `编号合并：${others.map(g => `<strong>${escapeHtml(g.code)}</strong>`).join('、')} 合并到 <strong>${escapeHtml(finalCode)}</strong>`
        + `${finalCode === target.code ? '' : `（原编号 ${escapeHtml(target.code)}）`}，转移 ${movedCells} 个批次，被合并的商品档案已删除`,
      'goods',
    )
    return { mergeId, targetId: target.id, code: finalCode, movedCells }
  })
  return run()
}

/* ── 合并记录（库存管理「合并记录」页签）─────────────────── */

export interface GoodsMergeHistoryLine {
  fromCode: string
  fromColor: string
  toColor: string
  warehouseName: string
  qty: number
  costCents: number
}

export interface GoodsMergeHistoryRow {
  id: number
  createdAt: string
  /** 保留档案还在时可点进流水；之后又被合并掉了就是 0 */
  targetGoodsId: number
  targetCode: string
  /** 自定义了新编号时，保留档案原来的编号 */
  oldCode: string
  merged: Array<{ id: number; code: string; brand: string }>
  spec: string
  unit: string
  supplierName: string
  operatorName: string
  totalQty: number
  lines: GoodsMergeHistoryLine[]
}

export interface GoodsMergeHistorySummary {
  mergedGoodsCount: number
  affectedGoodsCount: number
  movedBatchCount: number
}

export interface GoodsMergeHistoryFilters {
  search?: unknown
  page?: unknown
  pageSize?: unknown
}

export function getGoodsMergeHistory(db: AppDatabase, filters: GoodsMergeHistoryFilters = {}) {
  const text = String(filters.search ?? '').trim()
  const where = text
    ? 'WHERE m.target_code LIKE @like OR m.old_code LIKE @like OR m.merged_json LIKE @like OR m.operator_name LIKE @like OR m.supplier_name LIKE @like'
    : ''
  const params = { like: `%${text}%` }
  const page = Math.max(1, Number(filters.page) || 1)
  const pageSize = Math.min(200, Math.max(1, Number(filters.pageSize) || 25))
  const total = Number((db.prepare(`SELECT COUNT(*) AS n FROM goods_merges m ${where}`).get(params) as { n: number }).n)
  const mergedGoodsCount = Number(
    (db.prepare(`
      SELECT COALESCE(SUM(CASE WHEN json_valid(m.merged_json) THEN json_array_length(m.merged_json) ELSE 0 END), 0) AS n
      FROM goods_merges m ${where}
    `).get(params) as { n: number }).n,
  )
  const affectedGoodsCount = Number(
    (db.prepare(`
      SELECT COUNT(DISTINCT gid) AS n FROM (
        SELECT m.target_goods_id AS gid FROM goods_merges m ${where}
        UNION
        SELECT CAST(json_extract(j.value, '$.id') AS INTEGER) AS gid
        FROM goods_merges m, json_each(CASE WHEN json_valid(m.merged_json) THEN m.merged_json ELSE '[]' END) j
        ${where}
      ) WHERE gid > 0
    `).get(params) as { n: number }).n,
  )
  const movedBatchCount = Number(
    (db.prepare(`
      SELECT COUNT(*) AS n
      FROM goods_merge_lines l
      JOIN goods_merges m ON m.id = l.merge_id
      ${where}
    `).get(params) as { n: number }).n,
  )
  const summary: GoodsMergeHistorySummary = { mergedGoodsCount, affectedGoodsCount, movedBatchCount }
  const heads = db.prepare(`
    SELECT m.*, (g.id IS NOT NULL) AS target_exists
    FROM goods_merges m LEFT JOIN goods g ON g.id = m.target_goods_id
    ${where}
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT @limit OFFSET @offset
  `).all({ ...params, limit: pageSize, offset: (page - 1) * pageSize }) as Array<Record<string, unknown>>

  const lineRows = heads.length
    ? db.prepare(`
        SELECT l.merge_id, l.from_code, l.from_color, l.to_color, l.qty, l.cost_cents, COALESCE(w.name, '') AS warehouse_name
        FROM goods_merge_lines l LEFT JOIN warehouses w ON w.id = l.warehouse_id
        WHERE l.merge_id IN (SELECT value FROM json_each(?))
        ORDER BY l.merge_id, l.id
      `).all(JSON.stringify(heads.map(h => Number(h.id)))) as Array<Record<string, unknown>>
    : []
  const linesById = new Map<number, GoodsMergeHistoryLine[]>()
  for (const row of lineRows) {
    const id = Number(row.merge_id)
    if (!linesById.has(id)) linesById.set(id, [])
    linesById.get(id)!.push({
      fromCode: String(row.from_code ?? ''),
      fromColor: String(row.from_color ?? ''),
      toColor: String(row.to_color ?? ''),
      warehouseName: String(row.warehouse_name ?? ''),
      qty: roundQty(Number(row.qty ?? 0)),
      costCents: Number(row.cost_cents ?? 0),
    })
  }

  const rows: GoodsMergeHistoryRow[] = heads.map(head => {
    const id = Number(head.id)
    const lines = linesById.get(id) ?? []
    let merged: GoodsMergeHistoryRow['merged'] = []
    try {
      const parsed = JSON.parse(String(head.merged_json ?? '[]'))
      if (Array.isArray(parsed)) merged = parsed.map(item => ({ id: Number(item?.id ?? 0), code: String(item?.code ?? ''), brand: String(item?.brand ?? '') }))
    } catch {
      merged = []
    }
    return {
      id,
      createdAt: String(head.created_at ?? ''),
      targetGoodsId: Number(head.target_exists) ? Number(head.target_goods_id) : 0,
      targetCode: String(head.target_code ?? ''),
      oldCode: String(head.old_code ?? ''),
      merged,
      spec: String(head.spec ?? ''),
      unit: String(head.unit ?? ''),
      supplierName: String(head.supplier_name ?? ''),
      operatorName: String(head.operator_name ?? ''),
      totalQty: roundQty(lines.reduce((sum, line) => sum + line.qty, 0)),
      lines,
    }
  })
  return { rows, total, page, pageSize, summary }
}

function roundQty(value: number) {
  return Math.round(value * 10000) / 10000
}
