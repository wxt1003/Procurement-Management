/** 供应商与供应商分类（suppliers / supplier_types）。 */
import {
  type SupplierFilters,
  type SupplierInput,
} from '../models'
import {
  type AppDatabase,
  escapeHtml,
  createValidationError,
} from './core'
import {
  writeLog,
} from './log'

export function getSupplierTypes(db: AppDatabase) {
  const rows = db.prepare('SELECT name FROM supplier_types ORDER BY name').all() as { name: string }[]
  return rows.map(row => row.name).filter(Boolean)
}

export function addSupplierType(db: AppDatabase, name: unknown) {
  const clean = String(name ?? '').trim()
  if (!clean) throw createValidationError('供应商类型不能为空')
  db.prepare('INSERT OR IGNORE INTO supplier_types (name) VALUES (?)').run(clean)
  writeLog(db, `新增供应商类型：<strong>${escapeHtml(clean)}</strong>`, 'supplier')
  return clean
}

export function deleteSupplierType(db: AppDatabase, name: unknown) {
  const clean = String(name ?? '').trim()
  if (!clean) throw createValidationError('供应商类型不能为空')
  db.prepare('DELETE FROM supplier_types WHERE name = ?').run(clean)
  writeLog(db, `删除供应商类型：<strong>${escapeHtml(clean)}</strong>`, 'supplier')
}

export function updateSupplierType(db: AppDatabase, oldName: unknown, newName: unknown) {
  const cleanOld = String(oldName ?? '').trim()
  const cleanNew = String(newName ?? '').trim()
  if (!cleanOld) throw createValidationError('原分类不能为空')
  if (!cleanNew) throw createValidationError('新分类不能为空')
  if (cleanOld === cleanNew) return cleanNew

  const updateTx = db.transaction(() => {
    const exists = db.prepare('SELECT name FROM supplier_types WHERE LOWER(TRIM(name)) = LOWER(TRIM(?))').get(cleanNew) as { name: string } | undefined
    if (exists) {
      db.prepare('DELETE FROM supplier_types WHERE name = ?').run(cleanOld)
    } else {
      db.prepare('UPDATE supplier_types SET name = ? WHERE name = ?').run(cleanNew, cleanOld)
    }
    db.prepare('UPDATE suppliers SET type = ? WHERE type = ?').run(cleanNew, cleanOld)
    writeLog(db, `修改供应商分类：<strong>${escapeHtml(cleanOld)}</strong> → <strong>${escapeHtml(cleanNew)}</strong>`, 'supplier')
  })
  updateTx()
  return cleanNew
}

export function getSuppliers(db: AppDatabase, filters: SupplierFilters = {}) {
  let sql = `
    SELECT s.*, COUNT(g.id) AS goods_count
    FROM suppliers s
    LEFT JOIN goods g ON g.supplier_id = s.id
    WHERE 1=1`
  let countSql = 'SELECT COUNT(*) AS total FROM suppliers s WHERE 1=1'
  const params: unknown[] = []

  if (filters.type) {
    sql += ' AND s.type = ?'
    countSql += ' AND s.type = ?'
    params.push(filters.type)
  }
  if (filters.name) {
    sql += ' AND (s.name LIKE ? OR s.brands LIKE ? OR s.contact LIKE ?)'
    countSql += ' AND (s.name LIKE ? OR s.brands LIKE ? OR s.contact LIKE ?)'
    params.push(`%${filters.name}%`, `%${filters.name}%`, `%${filters.name}%`)
  }
  if (filters.contact) {
    sql += ' AND s.contact LIKE ?'
    countSql += ' AND s.contact LIKE ?'
    params.push(`%${filters.contact}%`)
  }

  sql += ' GROUP BY s.id ORDER BY s.id DESC'

  if (filters.page != null && filters.pageSize != null) {
    const page = Math.max(1, Number(filters.page) || 1)
    const pageSize = Math.max(1, Number(filters.pageSize) || 1)
    const total = (db.prepare(countSql).get(...params) as { total: number }).total
    const rows = (db.prepare(`${sql} LIMIT ? OFFSET ?`)
      .all(...params, pageSize, (page - 1) * pageSize) as Record<string, unknown>[])
      .map(rowToSupplier)
    return { rows, total, page, pageSize }
  }

  return (db.prepare(sql).all(...params) as Record<string, unknown>[]).map(rowToSupplier)
}

export function createSupplier(db: AppDatabase, data: SupplierInput) {
  const createTx = db.transaction((input: SupplierInput) => {
    const clean = normalizeSupplierInput(input, true)
    const existing = db.prepare('SELECT id FROM suppliers WHERE LOWER(TRIM(name)) = LOWER(TRIM(?))').get(clean.name) as { id: number } | undefined
    if (existing) {
      const err = new Error(`供应商「${clean.name}」已存在，不允许重复添加`)
      ;(err as any).statusCode = 422
      ;(err as any).errorCode = 'VALIDATION_ERROR'
      throw err
    }
    db.prepare('INSERT OR IGNORE INTO supplier_types (name) VALUES (?)').run(clean.type)
    const result = db.prepare(
      'INSERT INTO suppliers (name, type, contact, address, phone, brands, remark) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(clean.name, clean.type, clean.contact, clean.address, clean.phone, JSON.stringify(clean.brands), clean.remark)
    const row = getSupplierRow(db, Number(result.lastInsertRowid))
    writeLog(db, `新增供应商：<strong>${escapeHtml(clean.name)}</strong>`, 'supplier')
    return rowToSupplier(row)
  })
  return createTx(data)
}

export function updateSupplier(db: AppDatabase, id: number, data: SupplierInput) {
  const updateTx = db.transaction((supplierId: number, input: SupplierInput) => {
    const fields: string[] = []
    const params: unknown[] = []

    for (const [key, column] of [
      ['name', 'name'],
      ['type', 'type'],
      ['contact', 'contact'],
      ['address', 'address'],
      ['phone', 'phone'],
      ['remark', 'remark'],
    ] as const) {
      if (input[key] !== undefined) {
        const value = String(input[key] ?? '').trim()
        if (key === 'name') {
          if (!value) throw createValidationError('供应商名称不能为空')
          const existing = db.prepare('SELECT id FROM suppliers WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) AND id != ?').get(value, supplierId) as { id: number } | undefined
          if (existing) {
            const err = new Error(`供应商「${value}」已存在，不允许重复名称`)
            ;(err as any).statusCode = 422
            ;(err as any).errorCode = 'VALIDATION_ERROR'
            throw err
          }
        }
        if (key === 'type' && !value) throw createValidationError('供应商类型不能为空')
        fields.push(`${column} = ?`)
        params.push(value)
      }
    }

    if (input.brands !== undefined) {
      fields.push('brands = ?')
      params.push(JSON.stringify(normalizeSupplierBrands(input.brands)))
    }

    if (input.type) db.prepare('INSERT OR IGNORE INTO supplier_types (name) VALUES (?)').run(String(input.type).trim())
    if (fields.length > 0) {
      params.push(supplierId)
      db.prepare(`UPDATE suppliers SET ${fields.join(', ')} WHERE id = ?`).run(...params)
    }

    const row = getSupplierRow(db, supplierId)
    writeLog(db, `更新供应商：<strong>${escapeHtml(String(row.name ?? ''))}</strong>`, 'supplier')
    return rowToSupplier(row)
  })
  return updateTx(id, data)
}

export function deleteSupplier(db: AppDatabase, id: number) {
  const deleteTx = db.transaction((supplierId: number) => {
    const row = db.prepare('SELECT name FROM suppliers WHERE id = ?').get(supplierId) as { name: string } | undefined
    if (!row) throw createValidationError(`供应商不存在（ID:${supplierId}）`)
    db.prepare('DELETE FROM suppliers WHERE id = ?').run(supplierId)
    writeLog(db, `删除供应商：<strong>${escapeHtml(row.name)}</strong>`, 'supplier')
  })
  deleteTx(id)
}

export function normalizeSupplierBrands(value: unknown) {
  let source: unknown = value
  if (typeof value === 'string') {
    try { source = JSON.parse(value) } catch { source = value.split(/[、,，]/) }
  }
  if (!Array.isArray(source)) return []
  return Array.from(new Set(source.map(item => String(item ?? '').trim()).filter(Boolean))).slice(0, 100)
}

export function normalizeSupplierInput(data: SupplierInput, requireName: boolean) {
  const name = String(data.name ?? '').trim()
  const type = String(data.type ?? '').trim()
  if (requireName && !name) throw createValidationError('供应商名称不能为空')
  if (!type) throw createValidationError('供应商类型不能为空')
  return {
    name,
    type,
    contact: String(data.contact ?? '').trim(),
    address: String(data.address ?? '').trim(),
    phone: String(data.phone ?? '').trim(),
    brands: normalizeSupplierBrands(data.brands),
    remark: String(data.remark ?? '').trim(),
  }
}

export function getSupplierRow(db: AppDatabase, id: number) {
  const row = db.prepare(`
    SELECT s.*, COUNT(g.id) AS goods_count
    FROM suppliers s
    LEFT JOIN goods g ON g.supplier_id = s.id
    WHERE s.id = ?
    GROUP BY s.id
  `).get(id) as Record<string, unknown> | undefined
  if (!row) throw createValidationError(`供应商不存在（ID:${id}）`)
  return row
}

export function rowToSupplier(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    name: String(row.name ?? ''),
    type: String(row.type ?? ''),
    contact: String(row.contact ?? ''),
    address: String(row.address ?? ''),
    phone: String(row.phone ?? ''),
    brands: normalizeSupplierBrands(row.brands),
    remark: String(row.remark ?? ''),
    goodsCount: Number(row.goods_count ?? 0),
  }
}
