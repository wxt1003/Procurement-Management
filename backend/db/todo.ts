/** 备忘录 / 待办事项（todo_tasks）。支持自己创建留用或推送给同门店指定操作员负责人。 */
import {
  type TodoAssigneeOption,
  type TodoFilters,
  type TodoPriority,
  type TodoReorderInput,
  type TodoStatus,
  type TodoTaskInput,
} from '../models'
import {
  type AppDatabase,
  createValidationError,
  escapeHtml,
  normalizeOptionalIsoDate,
  nowLocal,
  readNumber,
  readPositiveNumber,
} from './core'
import { createForbiddenError } from './permission'
import { writeLog } from './log'

/**
 * 备忘可见性与权限（2026-11-29 升级为备忘录推送模式）：
 * · 创建人可见、可改全字段、可改派负责人、可完成/恢复、可删除；
 * · 被推送的负责人（assignee_user_id = me）可见、可标已读、可标记完成/恢复，不可改原文与删除；
 * · 其余用户（含系统管理员）不可见他人的备忘；created_by = 0 的历史老备忘归系统管理员。
 */
export interface TodoOwner {
  id: number
  isSystemAdmin: boolean
  organizationId?: number
}

function creatorWhere(owner: TodoOwner, params: unknown[], alias = 't') {
  params.push(owner.id)
  return owner.isSystemAdmin ? `(${alias}.created_by = ? OR ${alias}.created_by = 0)` : `${alias}.created_by = ?`
}

function visibleWhere(owner: TodoOwner, params: unknown[], alias = 't') {
  const creator = creatorWhere(owner, params, alias)
  params.push(owner.id)
  return `(${creator} OR ${alias}.assignee_user_id = ?)`
}

function isCreatorOf(owner: TodoOwner, createdBy: number) {
  return createdBy === owner.id || (owner.isSystemAdmin && createdBy === 0)
}

const TODO_SELECT_SQL = `
  SELECT t.*,
         COALESCE(cu.display_name, '') AS created_by_name,
         COALESCE(au.display_name, '') AS assignee_user_name
  FROM todo_tasks t
  LEFT JOIN users cu ON cu.id = t.created_by
  LEFT JOIN users au ON au.id = t.assignee_user_id
`

/** 当前门店可选的推送负责人列表（仅返回活跃操作员的最小信息，避免向普通用户暴露 /api/users） */
export function getTodoAssignees(db: AppDatabase, storeId?: number): TodoAssigneeOption[] {
  const hasStore = typeof storeId === 'number' && storeId > 0
  const rows = db.prepare(`
    SELECT id, display_name AS displayName, avatar, is_system_admin AS isSystemAdmin
    FROM users
    WHERE is_active = 1
      ${hasStore ? 'AND (organization_id = ? OR is_system_admin = 1)' : ''}
    ORDER BY is_system_admin DESC, id ASC
  `).all(...(hasStore ? [storeId] : [])) as Array<Record<string, unknown>>
  return rows.map(row => ({
    id: Number(row.id),
    displayName: String(row.displayName ?? ''),
    avatar: String(row.avatar ?? ''),
    isSystemAdmin: Boolean(row.isSystemAdmin),
  }))
}

function resolveAssignee(
  db: AppDatabase,
  owner: TodoOwner,
  rawAssigneeUserId: unknown,
  rawAssigneeName: unknown,
  storeId?: number,
): { assigneeUserId: number; assignee: string } {
  const parsed = readPositiveNumber(rawAssigneeUserId) ?? 0
  // 未选或选了自己 → 归一为个人备忘，不进入「我发出的」或推送未读
  if (!parsed || parsed === owner.id) {
    return {
      assigneeUserId: 0,
      assignee: parsed === owner.id ? '' : String(rawAssigneeName ?? '').trim(),
    }
  }
  const target = db.prepare(`
    SELECT id, display_name AS displayName, organization_id AS organizationId,
           is_active AS isActive, is_system_admin AS isSystemAdmin
    FROM users
    WHERE id = ?
  `).get(parsed) as {
    id: number
    displayName: string
    organizationId: number
    isActive: number
    isSystemAdmin: number
  } | undefined
  if (!target || !target.isActive) {
    throw createValidationError('指定的负责人不存在或已停用')
  }
  const effectiveStoreId = typeof storeId === 'number' && storeId > 0 ? storeId : (owner.organizationId ?? 0)
  if (effectiveStoreId > 0 && !target.isSystemAdmin && target.organizationId !== effectiveStoreId) {
    throw createValidationError('不能推送给其他门店的操作员')
  }
  return {
    assigneeUserId: target.id,
    assignee: String(target.displayName ?? '').trim(),
  }
}

export function getTodoTasks(db: AppDatabase, owner: TodoOwner, filters: TodoFilters = {}) {
  const params: unknown[] = []
  let where = `WHERE COALESCE(t.deleted_at, '') = '' AND ${visibleWhere(owner, params, 't')}`

  const search = String(filters.search ?? '').trim()
  if (search) {
    where += ' AND (t.title LIKE ? OR t.description LIKE ? OR t.assignee LIKE ? OR COALESCE(au.display_name, \'\') LIKE ? OR COALESCE(cu.display_name, \'\') LIKE ?)'
    const like = `%${search}%`
    params.push(like, like, like, like, like)
  }

  const status = normalizeOptionalTodoStatus(filters.status)
  if (status) {
    where += ' AND t.status = ?'
    params.push(status)
  }

  const priority = normalizeOptionalTodoPriority(filters.priority)
  if (priority) {
    where += ' AND t.priority = ?'
    params.push(priority)
  }

  const assignee = String(filters.assignee ?? '').trim()
  if (assignee) {
    where += ' AND (t.assignee = ? OR COALESCE(au.display_name, \'\') = ?)'
    params.push(assignee, assignee)
  }

  const dueFrom = normalizeOptionalDueDateTime(filters.dueFrom)
  if (dueFrom) {
    where += ' AND substr(COALESCE(t.due_date, ""), 1, 10) >= ?'
    params.push(dueFrom.slice(0, 10))
  }

  const dueTo = normalizeOptionalDueDateTime(filters.dueTo)
  if (dueTo) {
    where += ' AND COALESCE(t.due_date, "") <> "" AND substr(COALESCE(t.due_date, ""), 1, 10) <= ?'
    params.push(dueTo.slice(0, 10))
  }

  return (db.prepare(`
    ${TODO_SELECT_SQL}
    ${where}
    ORDER BY
      CASE t.status
        WHEN 'DONE' THEN 1
        ELSE 0
      END ASC,
      CASE WHEN COALESCE(t.due_date, '') = '' THEN 1 ELSE 0 END ASC,
      t.due_date ASC,
      t.sort_order ASC,
      t.id DESC
  `).all(...params) as Record<string, unknown>[]).map(rowToTodoTask)
}

export function createTodoTask(db: AppDatabase, owner: TodoOwner, data: TodoTaskInput, storeId?: number) {
  const clean = normalizeTodoTaskInput(data, true)
  const resolved = resolveAssignee(db, owner, data.assigneeUserId, clean.assignee, storeId)
  const now = nowLocal()
  const sortOrder = clean.sortOrder ?? nextTodoSortOrder(db, owner, clean.status)
  const completedAt = clean.status === 'DONE' ? now : null
  const result = db.prepare(`
    INSERT INTO todo_tasks
      (title, description, status, priority, assignee, assignee_user_id, assignee_read_at, due_date, due_pushed_for, sort_order,
       created_at, updated_at, completed_at, deleted_at, created_by)
    VALUES (?, ?, ?, ?, ?, ?, '', ?, '', ?, ?, ?, ?, '', ?)
  `).run(
    clean.title,
    clean.description,
    clean.status,
    clean.priority,
    resolved.assignee,
    resolved.assigneeUserId,
    clean.dueDate,
    sortOrder,
    now,
    now,
    completedAt,
    owner.id,
  )
  const pushSuffix = resolved.assigneeUserId > 0 && resolved.assignee
    ? `（推送给 ${escapeHtml(resolved.assignee)}）`
    : ''
  writeLog(db, `新增备忘：<strong>${escapeHtml(clean.title)}</strong>${pushSuffix}`, 'system')
  return getTodoTask(db, owner, Number(result.lastInsertRowid))
}

export function updateTodoTask(db: AppDatabase, owner: TodoOwner, id: number, data: TodoTaskInput, storeId?: number) {
  const before = getTodoTask(db, owner, id)
  const creator = isCreatorOf(owner, before.createdBy)
  const now = nowLocal()

  if (!creator) {
    // 负责人仅允许切换完成状态（标记完成/恢复），不能改标题、备注、时间、优先级或转派
    const forbiddenFieldChanged = (
      (data.title !== undefined && String(data.title ?? '').trim() !== before.title)
      || (data.description !== undefined && String(data.description ?? '').trim() !== before.description)
      || (data.priority !== undefined && normalizeTodoPriority(data.priority) !== before.priority)
      || (data.dueDate !== undefined && normalizeOptionalDueDateTime(data.dueDate) !== before.dueDate)
      || (data.assigneeUserId !== undefined && (readPositiveNumber(data.assigneeUserId) ?? 0) !== before.assigneeUserId)
      || (data.assignee !== undefined && String(data.assignee ?? '').trim() !== before.assignee)
    )
    if (forbiddenFieldChanged) {
      throw createForbiddenError('仅创建人可以修改备忘内容，负责人只能标记完成或恢复')
    }
    const nextStatus = data.status === undefined ? before.status : normalizeTodoStatus(data.status)
    const completedAt = nextStatus === 'DONE' ? (before.completedAt || now) : null
    const readAt = before.assigneeReadAt || now
    db.prepare(`
      UPDATE todo_tasks
      SET status = ?, updated_at = ?, completed_at = ?, assignee_read_at = ?
      WHERE id = ? AND COALESCE(deleted_at, '') = ''
    `).run(nextStatus, now, completedAt, readAt, id)
    return getTodoTask(db, owner, id)
  }

  const clean = normalizeTodoTaskInput({
    title: data.title !== undefined ? data.title : before.title,
    description: data.description !== undefined ? data.description : before.description,
    status: data.status !== undefined ? data.status : before.status,
    priority: data.priority !== undefined ? data.priority : before.priority,
    assignee: data.assignee !== undefined ? data.assignee : before.assignee,
    dueDate: data.dueDate !== undefined ? data.dueDate : before.dueDate,
    sortOrder: data.sortOrder !== undefined ? data.sortOrder : before.sortOrder,
  }, true)

  const resolved = data.assigneeUserId !== undefined
    ? resolveAssignee(db, owner, data.assigneeUserId, clean.assignee, storeId)
    : { assigneeUserId: before.assigneeUserId, assignee: before.assigneeUserId > 0 ? before.assignee : clean.assignee }

  const assigneeChanged = resolved.assigneeUserId !== before.assigneeUserId
  const nextReadAt = resolved.assigneeUserId > 0
    ? (assigneeChanged ? '' : before.assigneeReadAt)
    : ''
  const completedAt = clean.status === 'DONE' ? (before.completedAt || now) : null

  db.prepare(`
    UPDATE todo_tasks
    SET title = ?, description = ?, status = ?, priority = ?, assignee = ?, assignee_user_id = ?,
        assignee_read_at = ?, due_date = ?,
        due_pushed_for = CASE WHEN ? = 1 OR COALESCE(?, '') = '' THEN '' ELSE due_pushed_for END,
        sort_order = ?, updated_at = ?, completed_at = ?
    WHERE id = ? AND COALESCE(deleted_at, '') = ''
  `).run(
    clean.title,
    clean.description,
    clean.status,
    clean.priority,
    resolved.assignee,
    resolved.assigneeUserId,
    nextReadAt,
    clean.dueDate,
    assigneeChanged ? 1 : 0,
    clean.dueDate ?? '',
    clean.sortOrder ?? before.sortOrder,
    now,
    completedAt,
    id,
  )
  return getTodoTask(db, owner, id)
}

export interface PendingDueMemoCandidate {
  id: number
  title: string
  description: string
  priority: TodoPriority
  dueDate: string
  createdBy: number
  createdByName: string
  assigneeUserId: number
  assigneeName: string
}

/** 查询当前门店尚未推送过当前提醒时间的未完成备忘，供后端每分钟到期微信提醒巡检使用。 */
export function listPendingDueMemoCandidates(db: AppDatabase): PendingDueMemoCandidate[] {
  const rows = db.prepare(`
    SELECT t.id, t.title, t.description, t.priority, t.due_date AS dueDate,
           t.created_by AS createdBy, COALESCE(cu.display_name, '') AS createdByName,
           t.assignee_user_id AS assigneeUserId,
           COALESCE(NULLIF(TRIM(au.display_name), ''), t.assignee, '') AS assigneeName
    FROM todo_tasks t
    LEFT JOIN users cu ON cu.id = t.created_by
    LEFT JOIN users au ON au.id = t.assignee_user_id
    WHERE COALESCE(t.deleted_at, '') = ''
      AND t.status <> 'DONE'
      AND TRIM(COALESCE(t.due_date, '')) <> ''
      AND COALESCE(t.due_pushed_for, '') <> t.due_date
    ORDER BY t.due_date ASC, t.id ASC
  `).all() as Array<Record<string, unknown>>
  return rows.map(row => ({
    id: Number(row.id),
    title: String(row.title ?? ''),
    description: String(row.description ?? ''),
    priority: normalizeTodoPriority(row.priority),
    dueDate: String(row.dueDate ?? ''),
    createdBy: Number(row.createdBy ?? 0),
    createdByName: String(row.createdByName ?? ''),
    assigneeUserId: Number(row.assigneeUserId ?? 0),
    assigneeName: String(row.assigneeName ?? ''),
  }))
}

/** 记录某条备忘的该次提醒时间已完成微信推送，防止重复发送；若之后改了 due_date 会自然重新触发。 */
export function markTodoDuePushed(db: AppDatabase, id: number, dueDate: string): void {
  db.prepare(`
    UPDATE todo_tasks
    SET due_pushed_for = ?
    WHERE id = ? AND due_date = ? AND COALESCE(deleted_at, '') = ''
  `).run(dueDate, id, dueDate)
}

/** 负责人标记单条推送备忘为已读 */
export function markTodoTaskRead(db: AppDatabase, owner: TodoOwner, id: number) {
  const before = getTodoTask(db, owner, id)
  if (before.assigneeUserId === owner.id && !before.assigneeReadAt) {
    const now = nowLocal()
    db.prepare(`
      UPDATE todo_tasks
      SET assignee_read_at = ?, updated_at = ?
      WHERE id = ? AND assignee_user_id = ? AND COALESCE(deleted_at, '') = ''
    `).run(now, now, id, owner.id)
  }
  return getTodoTask(db, owner, id)
}

/** 负责人打开备忘抽屉时，将推送给自己的所有未读备忘批量标记已读 */
export function markAllTodoTasksRead(db: AppDatabase, owner: TodoOwner) {
  const now = nowLocal()
  const result = db.prepare(`
    UPDATE todo_tasks
    SET assignee_read_at = ?, updated_at = ?
    WHERE assignee_user_id = ? AND COALESCE(assignee_read_at, '') = '' AND COALESCE(deleted_at, '') = ''
  `).run(now, now, owner.id)
  return { updated: Number(result.changes ?? 0) }
}

export function deleteTodoTask(db: AppDatabase, owner: TodoOwner, id: number) {
  const before = getTodoTask(db, owner, id)
  if (!isCreatorOf(owner, before.createdBy)) {
    throw createForbiddenError('仅创建人可以删除该备忘')
  }
  const now = nowLocal()
  db.prepare("UPDATE todo_tasks SET deleted_at = ?, updated_at = ? WHERE id = ? AND COALESCE(deleted_at, '') = ''")
    .run(now, now, id)
  writeLog(db, `删除备忘：<strong>${escapeHtml(before.title)}</strong>`, 'system')
  return null
}

export function reorderTodoTasks(db: AppDatabase, owner: TodoOwner, items: unknown) {
  const rows = Array.isArray(items) ? items : []
  const cleanRows = rows.map(item => {
    const row = item && typeof item === 'object' ? item as TodoReorderInput : {}
    const id = readPositiveNumber(row.id) ?? 0
    if (!id) throw createValidationError('无效的备忘 ID')
    return {
      id,
      status: normalizeTodoStatus(row.status),
      sortOrder: Math.max(0, Math.trunc(readNumber(row.sortOrder))),
    }
  })
  const tx = db.transaction(() => {
    // 只允许创建人重排自己创建的备忘
    const ownerParams: unknown[] = []
    const update = db.prepare(`
      UPDATE todo_tasks
      SET status = ?, sort_order = ?, updated_at = ?,
          completed_at = CASE
            WHEN ? = 'DONE' AND completed_at IS NULL THEN ?
            WHEN ? <> 'DONE' THEN NULL
            ELSE completed_at
          END
      WHERE id = ? AND COALESCE(deleted_at, '') = '' AND ${creatorWhere(owner, ownerParams, 'todo_tasks')}
    `)
    const now = nowLocal()
    for (const row of cleanRows) {
      update.run(row.status, row.sortOrder, now, row.status, now, row.status, row.id, ...ownerParams)
    }
  })
  tx()
  return getTodoTasks(db, owner)
}

/** 非创建人且非负责人当作不存在，不透露它有没有 */
export function getTodoTask(db: AppDatabase, owner: TodoOwner, id: number) {
  const params: unknown[] = [id]
  const row = db.prepare(`
    ${TODO_SELECT_SQL}
    WHERE t.id = ? AND COALESCE(t.deleted_at, '') = '' AND ${visibleWhere(owner, params, 't')}
  `).get(...params) as Record<string, unknown> | undefined
  if (!row) throw createValidationError('备忘不存在')
  return rowToTodoTask(row)
}

export function rowToTodoTask(row: Record<string, unknown>) {
  const assigneeUserId = Number(row.assignee_user_id ?? 0)
  const assigneeUserName = String(row.assignee_user_name ?? '').trim()
  return {
    id: Number(row.id),
    title: String(row.title ?? ''),
    description: String(row.description ?? ''),
    status: normalizeTodoStatus(row.status),
    priority: normalizeTodoPriority(row.priority),
    assignee: assigneeUserId > 0 ? (assigneeUserName || String(row.assignee ?? '')) : String(row.assignee ?? ''),
    assigneeUserId,
    assigneeReadAt: String(row.assignee_read_at ?? ''),
    createdBy: Number(row.created_by ?? 0),
    createdByName: String(row.created_by_name ?? ''),
    dueDate: row.due_date == null || row.due_date === '' ? null : String(row.due_date),
    sortOrder: Number(row.sort_order ?? 0),
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
    completedAt: row.completed_at == null || row.completed_at === '' ? null : String(row.completed_at),
  }
}

/** 支持精确到时分的提醒时间（YYYY-MM-DD HH:mm / YYYY-MM-DDTHH:mm）与历史纯日期（YYYY-MM-DD） */
export function normalizeOptionalDueDateTime(value: unknown): string | null {
  const raw = String(value ?? '').trim()
  if (!raw) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return normalizeOptionalIsoDate(raw)
  }
  const match = raw.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/)
  if (!match) {
    throw createValidationError('提醒时间格式无效，应为 YYYY-MM-DD HH:mm')
  }
  const datePart = normalizeOptionalIsoDate(match[1])
  if (!datePart) {
    throw createValidationError('提醒日期无效')
  }
  const hour = Number(match[2])
  const minute = Number(match[3])
  const second = match[4] == null ? 0 : Number(match[4])
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) {
    throw createValidationError('提醒时间无效，小时应为 00-23，分钟应为 00-59')
  }
  return `${datePart} ${match[2]}:${match[3]}`
}

export function normalizeTodoTaskInput(data: TodoTaskInput, requireTitle: boolean) {
  const title = String(data.title ?? '').trim()
  if (requireTitle && !title) throw createValidationError('备忘内容不能为空')
  return {
    title,
    description: String(data.description ?? '').trim(),
    status: normalizeTodoStatus(data.status),
    priority: normalizeTodoPriority(data.priority),
    assignee: String(data.assignee ?? '').trim(),
    dueDate: normalizeOptionalDueDateTime(data.dueDate),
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
    WHERE status = ? AND COALESCE(deleted_at, '') = '' AND ${creatorWhere(owner, params, 'todo_tasks')}
  `).get(...params) as { max_sort?: number } | undefined
  return Number(row?.max_sort ?? 0) + 1000
}
