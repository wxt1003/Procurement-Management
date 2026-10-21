/** 待办事项（todo_tasks）。sortOrder 以 1000 为步长，插队时不必整表重排。 */
import {
  type TodoFilters,
  type TodoPriority,
  type TodoReorderInput,
  type TodoStatus,
  type TodoTaskInput,
} from '../models'
import {
  type AppDatabase,
  escapeHtml,
  normalizeOptionalIsoDate,
  nowLocal,
  readNumber,
  readPositiveNumber,
  createValidationError,
} from './core'
import {
  writeLog,
} from './log'

/**
 * 待办只给创建人自己看（2026-10-21 用户定，系统管理员也一样只看自己的）。
 * created_by = 0 是加创建人之前的老待办，归系统管理员。
 */
export interface TodoOwner {
  id: number
  isSystemAdmin: boolean
}

function ownerWhere(owner: TodoOwner, params: unknown[]) {
  params.push(owner.id)
  return owner.isSystemAdmin ? '(created_by = ? OR created_by = 0)' : 'created_by = ?'
}

export function getTodoTasks(db: AppDatabase, owner: TodoOwner, filters: TodoFilters = {}) {
  const params: unknown[] = []
  let where = `WHERE COALESCE(deleted_at, '') = '' AND ${ownerWhere(owner, params)}`

  const search = String(filters.search ?? '').trim()
  if (search) {
    where += ' AND (title LIKE ? OR description LIKE ? OR assignee LIKE ?)'
    const like = `%${search}%`
    params.push(like, like, like)
  }

  const status = normalizeOptionalTodoStatus(filters.status)
  if (status) {
    where += ' AND status = ?'
    params.push(status)
  }

  const priority = normalizeOptionalTodoPriority(filters.priority)
  if (priority) {
    where += ' AND priority = ?'
    params.push(priority)
  }

  const assignee = String(filters.assignee ?? '').trim()
  if (assignee) {
    where += ' AND assignee = ?'
    params.push(assignee)
  }

  const dueFrom = normalizeOptionalIsoDate(filters.dueFrom)
  if (dueFrom) {
    where += ' AND COALESCE(due_date, "") >= ?'
    params.push(dueFrom)
  }

  const dueTo = normalizeOptionalIsoDate(filters.dueTo)
  if (dueTo) {
    where += ' AND COALESCE(due_date, "") <= ?'
    params.push(dueTo)
  }

  return (db.prepare(`
    SELECT * FROM todo_tasks
    ${where}
    ORDER BY
      CASE status
        WHEN 'TODO' THEN 0
        WHEN 'IN_PROGRESS' THEN 1
        WHEN 'DONE' THEN 2
        ELSE 3
      END ASC,
      sort_order ASC,
      id ASC
  `).all(...params) as Record<string, unknown>[]).map(rowToTodoTask)
}

export function createTodoTask(db: AppDatabase, owner: TodoOwner, data: TodoTaskInput) {
  const clean = normalizeTodoTaskInput(data, true)
  const now = nowLocal()
  const sortOrder = clean.sortOrder ?? nextTodoSortOrder(db, owner, clean.status)
  const completedAt = clean.status === 'DONE' ? now : null
  const result = db.prepare(`
    INSERT INTO todo_tasks
      (title, description, status, priority, assignee, due_date, sort_order, created_at, updated_at, completed_at, deleted_at, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?)
  `).run(clean.title, clean.description, clean.status, clean.priority, clean.assignee, clean.dueDate, sortOrder, now, now, completedAt, owner.id)
  writeLog(db, `新增待办任务：<strong>${escapeHtml(clean.title)}</strong>`, 'system')
  return getTodoTask(db, owner, Number(result.lastInsertRowid))
}

export function updateTodoTask(db: AppDatabase, owner: TodoOwner, id: number, data: TodoTaskInput) {
  const before = getTodoTask(db, owner, id)
  const clean = normalizeTodoTaskInput({ ...before, ...data }, true)
  const now = nowLocal()
  const completedAt = clean.status === 'DONE'
    ? (before.completedAt || now)
    : null
  db.prepare(`
    UPDATE todo_tasks
    SET title = ?, description = ?, status = ?, priority = ?, assignee = ?, due_date = ?,
        sort_order = ?, updated_at = ?, completed_at = ?
    WHERE id = ? AND COALESCE(deleted_at, '') = ''
  `).run(
    clean.title,
    clean.description,
    clean.status,
    clean.priority,
    clean.assignee,
    clean.dueDate,
    clean.sortOrder ?? before.sortOrder,
    now,
    completedAt,
    id,
  )
  return getTodoTask(db, owner, id)
}

export function deleteTodoTask(db: AppDatabase, owner: TodoOwner, id: number) {
  const before = getTodoTask(db, owner, id)
  db.prepare("UPDATE todo_tasks SET deleted_at = ?, updated_at = ? WHERE id = ? AND COALESCE(deleted_at, '') = ''")
    .run(nowLocal(), nowLocal(), id)
  writeLog(db, `删除待办任务：<strong>${escapeHtml(before.title)}</strong>`, 'system')
  return null
}

export function reorderTodoTasks(db: AppDatabase, owner: TodoOwner, items: unknown) {
  const rows = Array.isArray(items) ? items : []
  const cleanRows = rows.map(item => {
    const row = item && typeof item === 'object' ? item as TodoReorderInput : {}
    const id = readPositiveNumber(row.id) ?? 0
    if (!id) throw createValidationError('无效的待办任务 ID')
    return {
      id,
      status: normalizeTodoStatus(row.status),
      sortOrder: Math.max(0, Math.trunc(readNumber(row.sortOrder))),
    }
  })
  const tx = db.transaction(() => {
    // 只动自己的待办：别人的 id 混进来也不会被改
    const ownerParams: unknown[] = []
    const update = db.prepare(`
      UPDATE todo_tasks
      SET status = ?, sort_order = ?, updated_at = ?,
          completed_at = CASE
            WHEN ? = 'DONE' AND completed_at IS NULL THEN ?
            WHEN ? <> 'DONE' THEN NULL
            ELSE completed_at
          END
      WHERE id = ? AND COALESCE(deleted_at, '') = '' AND ${ownerWhere(owner, ownerParams)}
    `)
    const now = nowLocal()
    for (const row of cleanRows) {
      update.run(row.status, row.sortOrder, now, row.status, now, row.status, row.id, ...ownerParams)
    }
  })
  tx()
  return getTodoTasks(db, owner)
}

/** 别人的待办当作不存在，不透露它有没有 */
export function getTodoTask(db: AppDatabase, owner: TodoOwner, id: number) {
  const params: unknown[] = [id]
  const row = db.prepare(`
    SELECT * FROM todo_tasks
    WHERE id = ? AND COALESCE(deleted_at, '') = '' AND ${ownerWhere(owner, params)}
  `).get(...params) as Record<string, unknown> | undefined
  if (!row) throw createValidationError('待办任务不存在')
  return rowToTodoTask(row)
}

export function rowToTodoTask(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    title: String(row.title ?? ''),
    description: String(row.description ?? ''),
    status: normalizeTodoStatus(row.status),
    priority: normalizeTodoPriority(row.priority),
    assignee: String(row.assignee ?? ''),
    dueDate: row.due_date == null || row.due_date === '' ? null : String(row.due_date),
    sortOrder: Number(row.sort_order ?? 0),
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
    completedAt: row.completed_at == null || row.completed_at === '' ? null : String(row.completed_at),
  }
}

export function normalizeTodoTaskInput(data: TodoTaskInput, requireTitle: boolean) {
  const title = String(data.title ?? '').trim()
  if (requireTitle && !title) throw createValidationError('任务标题不能为空')
  return {
    title,
    description: String(data.description ?? '').trim(),
    status: normalizeTodoStatus(data.status),
    priority: normalizeTodoPriority(data.priority),
    assignee: String(data.assignee ?? '').trim(),
    dueDate: normalizeOptionalIsoDate(data.dueDate),
    sortOrder: data.sortOrder === undefined ? undefined : Math.max(0, Math.trunc(readNumber(data.sortOrder))),
  }
}

export function normalizeTodoStatus(value: unknown): TodoStatus {
  const text = String(value ?? '').trim()
  if (text === 'IN_PROGRESS') return 'IN_PROGRESS'
  if (text === 'DONE') return 'DONE'
  return 'TODO'
}

export function normalizeOptionalTodoStatus(value: unknown): TodoStatus | '' {
  const text = String(value ?? '').trim()
  if (!text) return ''
  return normalizeTodoStatus(text)
}

export function normalizeTodoPriority(value: unknown): TodoPriority {
  const text = String(value ?? '').trim()
  if (text === 'HIGH') return 'HIGH'
  if (text === 'LOW') return 'LOW'
  return 'MEDIUM'
}

export function normalizeOptionalTodoPriority(value: unknown): TodoPriority | '' {
  const text = String(value ?? '').trim()
  if (!text) return ''
  return normalizeTodoPriority(text)
}

export function nextTodoSortOrder(db: AppDatabase, owner: TodoOwner, status: TodoStatus) {
  const params: unknown[] = [status]
  const row = db.prepare(`
    SELECT COALESCE(MAX(sort_order), 0) AS max_sort
    FROM todo_tasks
    WHERE status = ? AND COALESCE(deleted_at, '') = '' AND ${ownerWhere(owner, params)}
  `).get(...params) as { max_sort?: number } | undefined
  return Number(row?.max_sort ?? 0) + 1000
}
