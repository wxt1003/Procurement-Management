/**
 * 操作日志（operation_logs）。
 *
 * writeLog 整体包在 try/catch 里：写日志失败绝不能冒泡上去回滚调用方的业务事务。
 */
import { requestContextStore } from '../requestContext'
import type { LogFilters } from '../models'
import { escapeHtml, nowLocal, type AppDatabase, createValidationError } from './core'
import { requireAttendanceSalaryPassword } from './security'

export function resolveOperatorName(category: string, explicitOperator?: string): string {
  try {
    const clean = typeof explicitOperator === 'string' ? explicitOperator.trim() : ''
    if (clean) return clean

    const store = requestContextStore.getStore()
    if (store?.currentUser) {
      return store.currentUser.displayName || store.currentUser.username
    }
  } catch {
    // Fallback if AsyncLocalStorage is unavailable
  }
  return category === 'system' ? '系统' : '系统任务'
}

export function getLogs(db: AppDatabase, filters: LogFilters = {}) {
  const pageSize = filters.pageSize ?? 50
  const page = filters.page ?? 1
  const offset = (page - 1) * pageSize
  const limit = pageSize

  // Check if operator_name column exists (added by COLUMN_MIGRATIONS at startup)
  let hasOperatorCol = false
  try {
    const cols = db.prepare("PRAGMA table_info(operation_logs)").all() as { name: string }[]
    hasOperatorCol = cols.some(c => c.name === 'operator_name')
  } catch { /* ignore */ }

  const operatorExpr = hasOperatorCol ? 'operator_name as operatorName' : "'' as operatorName"
  let sql = `SELECT id, datetime, content, category, ${operatorExpr} FROM operation_logs WHERE 1=1`
  let countSql = 'SELECT COUNT(*) AS total FROM operation_logs WHERE 1=1'
  const params: unknown[] = []

  if (filters.dateFrom) {
    sql += ' AND datetime >= ?'
    countSql += ' AND datetime >= ?'
    params.push(`${filters.dateFrom} 00:00:00`)
  }
  if (filters.dateTo) {
    sql += ' AND datetime <= ?'
    countSql += ' AND datetime <= ?'
    params.push(`${filters.dateTo}T23:59:59`)
  }
  if (filters.category) {
    sql += ' AND category = ?'
    countSql += ' AND category = ?'
    params.push(filters.category)
  }
  if (filters.search) {
    sql += ' AND content LIKE ?'
    countSql += ' AND content LIKE ?'
    params.push(`%${filters.search}%`)
  }
  appendLogActionFilter(filters.action, {
    addClause: (clause, values = []) => {
      sql += clause
      countSql += clause
      params.push(...values)
    },
  })

  const total = (db.prepare(countSql).get(...params) as { total: number }).total
  const rows = db.prepare(`${sql} ORDER BY datetime DESC, id DESC LIMIT ? OFFSET ?`)
    .all(...params, limit, offset) as Array<{ id: number; datetime: string; content: string; category: string; operatorName: string }>

  return { rows, total, page, pageSize }
}

export function appendLogActionFilter(
  action: string | undefined,
  target: { addClause: (clause: string, values?: unknown[]) => void },
) {
  const patterns: Record<string, string[]> = {
    delete: ['%删除%', '%清空%', '%移除%', '%作废%', '%重建%'],
    create: ['%新增%', '%添加%', '%创建%', '%登记%', '%录入%', '%新建%'],
    update: ['%修改%', '%更新%', '%编辑%', '%调整%', '%变更%', '%保存%'],
    archive: ['%归档%', '%恢复%'],
    system: ['%系统%', '%登录%', '%启动%', '%初始化%'],
  }
  if (!action) return
  if (action === 'other') {
    const known = Object.values(patterns).flat()
    const clauses = known.map(() => 'content NOT LIKE ?').join(' AND ')
    target.addClause(` AND category <> ? AND ${clauses}`, ['system', ...known])
    return
  }
  if (action === 'system') {
    const clauses = patterns.system.map(() => 'content LIKE ?').join(' OR ')
    target.addClause(` AND (category = ? OR ${clauses})`, ['system', ...patterns.system])
    return
  }
  const actionPatterns = patterns[action]
  if (!actionPatterns) return
  target.addClause(` AND (${actionPatterns.map(() => 'content LIKE ?').join(' OR ')})`, actionPatterns)
}

/**
 * 手工写一条日志（管理员接口）。日志页会把内容当 HTML 渲染（服务端日志里有 <strong>），
 * 所以外部传进来的内容一律转义——以前原样入库，任何账号都能往日志页里塞脚本。
 */
export function addLog(db: AppDatabase, content: unknown, category: unknown = 'other', operatorName?: string) {
  const cleanContent = escapeHtml(String(content ?? '').trim())
  const cleanCategory = String(category ?? 'other').trim() || 'other'
  if (!cleanContent) throw createValidationError('日志内容不能为空')
  const datetime = nowLocal()
  const resolvedOperator = resolveOperatorName(cleanCategory, operatorName)

  let result: { lastInsertRowid: number | bigint }
  try {
    result = db.prepare('INSERT INTO operation_logs (datetime, content, category, operator_name) VALUES (?, ?, ?, ?)')
      .run(datetime, cleanContent, cleanCategory, resolvedOperator)
  } catch {
    result = db.prepare('INSERT INTO operation_logs (datetime, content, category) VALUES (?, ?, ?)')
      .run(datetime, cleanContent, cleanCategory)
  }
  return { id: Number(result.lastInsertRowid), datetime, content: cleanContent, category: cleanCategory, operatorName: resolvedOperator }
}

export function clearLogs(db: AppDatabase, password?: unknown) {
  requireAttendanceSalaryPassword(db, password)
  const countRow = db.prepare('SELECT COUNT(*) AS v FROM operation_logs').get() as { v: number }
  const count = countRow.v
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM operation_logs').run()
    writeLog(db, `清空操作日志（共 ${count} 条）`, 'system')
  })
  tx()
  return { cleared: count }
}

export function writeLog(db: AppDatabase, content: string, category = 'other', operatorName?: string) {
  // Entire body is wrapped in try/catch so logging failures NEVER
  // propagate up and roll back a parent business transaction.
  try {
    const resolvedOperator = resolveOperatorName(category, operatorName)
    try {
      db.prepare('INSERT INTO operation_logs (datetime, content, category, operator_name) VALUES (?, ?, ?, ?)')
        .run(nowLocal(), content, category, resolvedOperator)
    } catch {
      db.prepare('INSERT INTO operation_logs (datetime, content, category) VALUES (?, ?, ?)')
        .run(nowLocal(), content, category)
    }
  } catch {
    // Silently swallow — never let log writing crash business operations
  }
}
