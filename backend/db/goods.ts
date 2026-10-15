/** 商品（goods）及其单位/规格查找表（goods_units / goods_specs）。 */
import {
  type GoodsFilters,
  type GoodsInput,
} from '../models'
import {
  type AppDatabase,
  escapeHtml,
  readNumber,
  readPositiveNumber,
  createValidationError,
} from './core'
import {
  writeLog,
} from './log'
import { findPendingDocsForGoods } from './goodsUsage'

export function getGoodsUnits(db: AppDatabase) {
  const rows = db.prepare('SELECT name FROM goods_units ORDER BY name').all() as { name: string }[]
  return rows.map(row => row.name).filter(Boolean)
}

export function addGoodsUnit(db: AppDatabase, name: unknown) {
  const clean = String(name ?? '').trim()
  if (!clean) throw createValidationError('商品单位不能为空')
  db.prepare('INSERT OR IGNORE INTO goods_units (name) VALUES (?)').run(clean)
  writeLog(db, `新增商品单位：<strong>${escapeHtml(clean)}</strong>`, 'goods')
  return clean
}

export function deleteGoodsUnit(db: AppDatabase, name: unknown) {
  const clean = String(name ?? '').trim()
  if (!clean) throw createValidationError('商品单位不能为空')
  db.prepare('DELETE FROM goods_units WHERE name = ?').run(clean)
  writeLog(db, `删除商品单位：<strong>${escapeHtml(clean)}</strong>`, 'goods')
}

export function getGoodsSpecs(db: AppDatabase) {
  const rows = db.prepare('SELECT name FROM goods_specs ORDER BY name').all() as { name: string }[]
  return rows.map(row => row.name).filter(Boolean)
}

export function addGoodsSpec(db: AppDatabase, name: unknown) {
  const clean = String(name ?? '').trim()
  if (!clean) throw createValidationError('商品规格不能为空')
  db.prepare('INSERT OR IGNORE INTO goods_specs (name) VALUES (?)').run(clean)
  writeLog(db, `新增商品规格：<strong>${escapeHtml(clean)}</strong>`, 'goods')
  return clean
}

export function deleteGoodsSpec(db: AppDatabase, name: unknown) {
  const clean = String(name ?? '').trim()
  if (!clean) throw createValidationError('商品规格不能为空')
  db.prepare('DELETE FROM goods_specs WHERE name = ?').run(clean)
  writeLog(db, `删除商品规格：<strong>${escapeHtml(clean)}</strong>`, 'goods')
}

export function getGoods(db: AppDatabase, filters: GoodsFilters = {}) {
  let sql = `
    SELECT g.*, s.name AS supplier_name
    FROM goods g
    LEFT JOIN suppliers s ON s.id = g.supplier_id
    WHERE 1=1`
  let countSql = `
    SELECT COUNT(*) AS total
    FROM goods g
    WHERE 1=1`
  const params: unknown[] = []
  const supplierId = readPositiveNumber(filters.supplierId)

  if (supplierId) {
    sql += ' AND g.supplier_id = ?'
    countSql += ' AND g.supplier_id = ?'
    params.push(supplierId)
  }
  if (filters.code) {
    sql += ' AND g.code LIKE ?'
    countSql += ' AND g.code LIKE ?'
    params.push(`%${filters.code}%`)
  }
  if (filters.spec) {
    sql += ' AND g.spec = ?'
    countSql += ' AND g.spec = ?'
    params.push(filters.spec)
  }

  sql += ' ORDER BY g.id DESC'

  if (filters.page != null && filters.pageSize != null) {
    const page = Math.max(1, Number(filters.page) || 1)
    const pageSize = Math.max(1, Number(filters.pageSize) || 1)
    const total = (db.prepare(countSql).get(...params) as { total: number }).total
    const rows = (db.prepare(`${sql} LIMIT ? OFFSET ?`)
      .all(...params, pageSize, (page - 1) * pageSize) as Record<string, unknown>[])
      .map(rowToGoods)
    return { rows, total, page, pageSize }
  }

  return (db.prepare(sql).all(...params) as Record<string, unknown>[]).map(rowToGoods)
}

export function getGoodsStats(db: AppDatabase) {
  const row = db.prepare(`
    SELECT
      COUNT(*) AS totalGoods,
      COALESCE(SUM(price), 0) AS totalCatalogValue,
      COUNT(DISTINCT CASE WHEN supplier_id > 0 THEN supplier_id END) AS linkedSupplierCount
    FROM goods
  `).get() as {
    totalGoods: number | null
    totalCatalogValue: number | null
    linkedSupplierCount: number | null
  }
  return {
    totalGoods: row.totalGoods ?? 0,
    totalCatalogValue: row.totalCatalogValue ?? 0,
    linkedSupplierCount: row.linkedSupplierCount ?? 0,
  }
}

/**
 * 按编号模糊搜。limit 可选：不传就全返回（录单处的老用法）；传了则编号完全相同的排最前，
 * 免得输入完整编号时，要找的那件被一堆「包含它」的编号挤出前 N 条。
 * supplierId 可选：只搜这家供货商名下的。必须在 SQL 里先过滤再 LIMIT——取回前 N 条再在前端按供货商筛，
 * 短关键字（如「15」）会被别家的编号占满名额，搜不到本家的 715012。
 */
export function searchGoodsByCode(db: AppDatabase, code: unknown, limit?: unknown, supplierId?: unknown) {
  const text = String(code ?? '').trim()
  const max = readPositiveNumber(limit)
  const supplier = readPositiveNumber(supplierId)
  const base = `
    SELECT g.*, s.name AS supplier_name
    FROM goods g
    LEFT JOIN suppliers s ON s.id = g.supplier_id
    WHERE g.code LIKE ?${supplier ? ' AND g.supplier_id = ?' : ''}`
  const params: unknown[] = supplier ? [`%${text}%`, supplier] : [`%${text}%`]
  const rows = max
    ? db.prepare(`${base} ORDER BY (g.code = ? COLLATE NOCASE) DESC, g.code, g.id DESC LIMIT ?`).all(...params, text, max)
    : db.prepare(`${base} ORDER BY g.id DESC`).all(...params)
  return (rows as Record<string, unknown>[]).map(rowToGoods)
}

export function createGoods(db: AppDatabase, data: GoodsInput) {
  const createTx = db.transaction((input: GoodsInput) => {
    const clean = normalizeGoodsInput(input, true)
    if (clean.unit) db.prepare('INSERT OR IGNORE INTO goods_units (name) VALUES (?)').run(clean.unit)
    if (clean.spec) db.prepare('INSERT OR IGNORE INTO goods_specs (name) VALUES (?)').run(clean.spec)
    const result = db.prepare(
      'INSERT INTO goods (code, brand, spec, spec_unit, spec_id, unit, supplier_id, price, remark) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(clean.code, clean.brand, clean.spec, clean.specUnit, clean.specId, clean.unit, clean.supplierId, clean.price, clean.remark)
    const row = getGoodsRow(db, Number(result.lastInsertRowid))
    writeLog(db, `新增商品：<strong>${escapeHtml(clean.code)}</strong> ${escapeHtml(clean.spec)}`, 'goods')
    return rowToGoods(row)
  })
  return createTx(data)
}

export function updateGoods(db: AppDatabase, id: number, data: GoodsInput) {
  const updateTx = db.transaction((goodsId: number, input: GoodsInput) => {
    const before = getGoodsRow(db, goodsId)
    const fields: string[] = []
    const params: unknown[] = []

    if (input.code !== undefined) {
      const code = String(input.code ?? '').trim()
      if (!code) throw createValidationError('商品编号不能为空')
      fields.push('code = ?')
      params.push(code)
    }
    if (input.spec !== undefined) {
      fields.push('spec = ?')
      params.push(String(input.spec ?? '').trim())
    }

    if (input.brand !== undefined) {
      fields.push('brand = ?')
      params.push(String(input.brand ?? '').trim())
    }
    if (input.specUnit !== undefined) {
      fields.push('spec_unit = ?')
      params.push(String(input.specUnit ?? '').trim())
    }
    if (input.specId !== undefined) {
      fields.push('spec_id = ?')
      params.push(readPositiveNumber(input.specId) ?? 0)
    }
    if (input.unit !== undefined) {
      fields.push('unit = ?')
      params.push(String(input.unit ?? '').trim())
    }
    if (input.supplierId !== undefined) {
      fields.push('supplier_id = ?')
      params.push(readPositiveNumber(input.supplierId) ?? 0)
    }
    if (input.price !== undefined) {
      fields.push('price = ?')
      params.push(readNumber(input.price))
    }
    if (input.remark !== undefined) {
      fields.push('remark = ?')
      params.push(String(input.remark ?? '').trim())
    }

    if (input.unit) db.prepare('INSERT OR IGNORE INTO goods_units (name) VALUES (?)').run(String(input.unit).trim())
    if (input.spec) db.prepare('INSERT OR IGNORE INTO goods_specs (name) VALUES (?)').run(String(input.spec).trim())
    if (fields.length > 0) {
      params.push(goodsId)
      db.prepare(`UPDATE goods SET ${fields.join(', ')} WHERE id = ?`).run(...params)
    }

    const row = getGoodsRow(db, goodsId)
    writeGoodsUpdateLog(db, before, row)
    return rowToGoods(row)
  })
  return updateTx(id, data)
}

export function deleteGoods(db: AppDatabase, id: number) {
  const deleteTx = db.transaction((goodsId: number) => {
    const row = db.prepare('SELECT code, spec FROM goods WHERE id = ?').get(goodsId) as { code: string; spec?: string } | undefined
    if (!row) throw createValidationError(`商品不存在（ID:${goodsId}）`)
    assertGoodsDeletable(db, goodsId, row.code)
    db.prepare('DELETE FROM goods WHERE id = ?').run(goodsId)
    writeLog(db, `删除商品：<strong>${escapeHtml(row.code)}</strong> ${escapeHtml(row.spec ?? '')}`, 'goods')
  })
  deleteTx(id)
}

/**
 * 删除商品档案前的保护（2026-10-15）。以前删除零检查：
 * · 还有库存的删了，库存台账、预警、分析都按档案关联，这批库存会「看不见」；
 * · 被报价单用过的删不掉，弹的是数据库外键错误。
 * 现在：有结存不让删，提示先盘点清零或用编号合并；被未完成单据、报价单用着的列出单据。
 */
function assertGoodsDeletable(db: AppDatabase, goodsId: number, code: string) {
  const stock = db.prepare(`
    SELECT COALESCE(SUM(qty), 0) AS qty, COUNT(*) AS cells FROM stock_balances WHERE goods_id = ? AND qty <> 0
  `).get(goodsId) as { qty: number; cells: number }
  if (Number(stock.cells) > 0) {
    throw createValidationError(
      `${code} 还有库存（${Math.round(Number(stock.qty) * 10000) / 10000}，${stock.cells} 个批次），不能删除。`
      + '先用盘点单把库存清零，或者在库存台账用「编号合并工具」把它并到别的编号。',
    )
  }
  const pending = findPendingDocsForGoods(db, [goodsId])
  if (pending.length > 0) {
    throw createValidationError(`${code} 还被 ${pending.length} 张未完成单据用着，处理完才能删除：${pending.map(doc => doc.text).join('；')}`)
  }
  const quotes = db.prepare(`
    SELECT DISTINCT q.quote_no FROM quote_items i JOIN quotes q ON q.id = i.quote_id WHERE i.goods_id = ? ORDER BY q.id LIMIT 6
  `).all(goodsId) as Array<{ quote_no: string }>
  if (quotes.length > 0) {
    throw createValidationError(
      `${code} 被报价单 ${quotes.map(q => q.quote_no).join('、')}${quotes.length >= 6 ? ' 等' : ''} 用过，删除后这些报价单会找不到商品，不能删除。`
      + '如果是重复录入的编号，请在库存台账用「编号合并工具」并到正确的编号。',
    )
  }
}

export function normalizeGoodsInput(data: GoodsInput, requireCode: boolean) {
  const code = String(data.code ?? '').trim()
  if (requireCode && !code) throw createValidationError('商品编号不能为空')
  return {
    code,
    brand: String(data.brand ?? '').trim(),
    spec: String(data.spec ?? '').trim(),
    specUnit: String(data.specUnit ?? '').trim(),
    specId: readPositiveNumber(data.specId) ?? 0,
    unit: String(data.unit ?? '').trim(),
    supplierId: readPositiveNumber(data.supplierId) ?? 0,
    price: readNumber(data.price),
    remark: String(data.remark ?? '').trim(),
  }
}

export function getGoodsRow(db: AppDatabase, id: number) {
  const row = db.prepare(`
    SELECT g.*, s.name AS supplier_name
    FROM goods g
    LEFT JOIN suppliers s ON s.id = g.supplier_id
    WHERE g.id = ?
  `).get(id) as Record<string, unknown> | undefined
  if (!row) throw createValidationError(`商品不存在（ID:${id}）`)
  return row
}

export function rowToGoods(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    code: String(row.code ?? ''),
    brand: String(row.brand ?? ''),
    spec: String(row.spec ?? ''),
    specUnit: String(row.spec_unit ?? ''),
    // 0 = 跟随该尺寸的默认规格，> 0 = 人工显式绑定
    specId: Number(row.spec_id ?? 0),
    unit: String(row.unit ?? ''),
    supplierId: Number(row.supplier_id ?? 0),
    supplierName: String(row.supplier_name ?? ''),
    price: Number(row.price ?? 0),
    remark: String(row.remark ?? ''),
  }
}

// 写入 purchase_records 时给 spec_unit 快照取值。goods_id = 0（手填编号查不到商品）时存空串，
// 与这一列上线前 LEFT JOIN 取到 NULL 的表现一致。
export function lookupGoodsSpecUnit(db: AppDatabase, goodsId: unknown) {
  const id = readPositiveNumber(goodsId) ?? 0
  if (!id) return ''
  const row = db.prepare('SELECT spec_unit FROM goods WHERE id = ?').get(id) as { spec_unit?: string } | undefined
  return String(row?.spec_unit ?? '')
}

export function writeGoodsUpdateLog(db: AppDatabase, before: Record<string, unknown>, after: Record<string, unknown>) {
  const changeDefs = [
    { label: '编号', before: before.code, after: after.code },
    { label: '规格', before: before.spec, after: after.spec },
    { label: '单位', before: before.unit, after: after.unit },
    { label: '供应商', before: before.supplier_name ?? '', after: after.supplier_name ?? '' },
    { label: '单价', before: Number(before.price ?? 0).toFixed(2), after: Number(after.price ?? 0).toFixed(2) },
    { label: '备注', before: before.remark, after: after.remark },
  ]
  const changes = changeDefs
    .filter(item => String(item.before ?? '') !== String(item.after ?? ''))
    .map(item => `${item.label}：修改前「${escapeHtml(String(item.before ?? ''))}」→ 修改后「${escapeHtml(String(item.after ?? ''))}」`)

  if (changes.length === 0) return
  writeLog(
    db,
    `更新商品：<strong>${escapeHtml(String(before.code ?? ''))}</strong> ${escapeHtml(String(before.spec ?? ''))}；${changes.join('；')}`,
    'goods',
  )
}
