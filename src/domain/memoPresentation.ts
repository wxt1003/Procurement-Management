/**
 * 备忘录的纯展示与分组逻辑：精确到时分的提醒判断、快选预设、紧急度分区、角标口径。
 */
import type { TodoTask } from '../types'

const pad2 = (n: number) => String(n).padStart(2, '0')

export function localDateIso(now = new Date()): string {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`
}

export function localMinuteIso(now = new Date()): string {
  return `${localDateIso(now)} ${pad2(now.getHours())}:${pad2(now.getMinutes())}`
}

export function addDaysIso(baseDate: Date, days: number): string {
  const next = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate() + days)
  return localDateIso(next)
}

export interface DueParts {
  date: string
  time: string
}

/** 拆出提醒日期（YYYY-MM-DD）和时分（HH:mm，老数据纯日期时为空串） */
export function parseMemoDueParts(dueDate: string | null | undefined): DueParts | null {
  const raw = String(dueDate ?? '').trim()
  if (!raw) return null
  const match = raw.match(/^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?/)
  if (!match) return null
  return { date: match[1], time: match[2] ?? '' }
}

/** 组装提交给后端的提醒时间（YYYY-MM-DD HH:mm）；未填日期返回 null */
export function buildMemoDueDateTime(date: string, time: string): string | null {
  const cleanDate = date.trim()
  if (!cleanDate) return null
  const cleanTime = time.trim()
  if (!cleanTime) return `${cleanDate} 09:00`
  return `${cleanDate} ${cleanTime.slice(0, 5)}`
}

export type MemoQuickPreset = 'today' | 'tomorrow' | 'dayAfter'

/** 快捷提醒预设：今天取下一个整点（22点后取 23:30），明天 / 后天默认 09:00 */
export function buildQuickRemindPreset(preset: MemoQuickPreset, now = new Date()): DueParts {
  if (preset === 'today') {
    const hour = now.getHours()
    const time = hour < 22 ? `${pad2(hour + 1)}:00` : '23:30'
    return { date: localDateIso(now), time }
  }
  if (preset === 'tomorrow') {
    return { date: addDaysIso(now, 1), time: '09:00' }
  }
  return { date: addDaysIso(now, 2), time: '09:00' }
}

/** 是否已到点 / 已逾期（仅对未完成备忘生效） */
export function isMemoOverdue(task: Pick<TodoTask, 'status' | 'dueDate'>, now = new Date()): boolean {
  if (task.status === 'DONE' || !task.dueDate) return false
  const parts = parseMemoDueParts(task.dueDate)
  if (!parts) return false
  if (parts.time) {
    return `${parts.date} ${parts.time}` <= localMinuteIso(now)
  }
  return parts.date < localDateIso(now)
}

export interface MemoDueDisplay {
  text: string
  tone: 'overdue' | 'today' | 'upcoming' | 'none'
}

/** 友好提醒文案：今天 14:30 / 明天 09:00 / 后天 10:00 / 12-05 16:00（逾期标明已到点或逾期天数） */
export function formatMemoDue(
  dueDate: string | null | undefined,
  status: TodoTask['status'] = 'TODO',
  now = new Date(),
): MemoDueDisplay {
  const parts = parseMemoDueParts(dueDate)
  if (!parts) return { text: '', tone: 'none' }

  const today = localDateIso(now)
  const yesterday = addDaysIso(now, -1)
  const tomorrow = addDaysIso(now, 1)
  const dayAfter = addDaysIso(now, 2)
  const currentYear = String(now.getFullYear())

  let dayLabel: string
  if (parts.date === today) dayLabel = '今天'
  else if (parts.date === yesterday) dayLabel = '昨天'
  else if (parts.date === tomorrow) dayLabel = '明天'
  else if (parts.date === dayAfter) dayLabel = '后天'
  else if (parts.date.startsWith(`${currentYear}-`)) dayLabel = parts.date.slice(5)
  else dayLabel = parts.date

  const base = parts.time ? `${dayLabel} ${parts.time}` : dayLabel
  if (status === 'DONE') {
    return { text: base, tone: 'upcoming' }
  }

  if (isMemoOverdue({ status, dueDate: dueDate ?? null }, now)) {
    if (parts.date === today) return { text: `${base} · 已到点`, tone: 'overdue' }
    if (parts.date === yesterday) return { text: `${base} · 已逾期`, tone: 'overdue' }
    const diffDays = Math.max(
      1,
      Math.round((new Date(`${today}T00:00:00`).getTime() - new Date(`${parts.date}T00:00:00`).getTime()) / 86400000),
    )
    return { text: `${base} · 逾期${diffDays}天`, tone: 'overdue' }
  }

  if (parts.date === today) {
    return { text: base, tone: 'today' }
  }
  return { text: base, tone: 'upcoming' }
}

export function isMemoCreator(
  task: Pick<TodoTask, 'createdBy'>,
  currentUserId: number,
  isSystemAdmin: boolean,
): boolean {
  return task.createdBy === currentUserId || (isSystemAdmin && task.createdBy === 0)
}

/** 别人推送给我的备忘 */
export function isMemoPushedToMe(
  task: Pick<TodoTask, 'createdBy' | 'assigneeUserId'>,
  currentUserId: number,
): boolean {
  return task.assigneeUserId === currentUserId && task.createdBy !== currentUserId
}

/** 我创建并推送给同事的备忘 */
export function isMemoSentByMe(
  task: Pick<TodoTask, 'createdBy' | 'assigneeUserId'>,
  currentUserId: number,
  isSystemAdmin: boolean,
): boolean {
  return isMemoCreator(task, currentUserId, isSystemAdmin)
    && task.assigneeUserId > 0
    && task.assigneeUserId !== currentUserId
}

/** 属于「我的收件箱 / 待处理」：我自己留用的 + 同事推送给我的 */
export function isMemoInMyInbox(
  task: Pick<TodoTask, 'createdBy' | 'assigneeUserId'>,
  currentUserId: number,
  isSystemAdmin: boolean,
): boolean {
  if (isMemoPushedToMe(task, currentUserId)) return true
  return isMemoCreator(task, currentUserId, isSystemAdmin) && !isMemoSentByMe(task, currentUserId, isSystemAdmin)
}

export type MemoGroupKey = 'overdue' | 'today' | 'upcoming' | 'someday'

export interface MemoSection {
  key: MemoGroupKey
  label: string
  tone: 'danger' | 'brand' | 'default' | 'muted'
  items: TodoTask[]
}

function compareOpenMemos(a: TodoTask, b: TodoTask): number {
  const dueA = a.dueDate ?? ''
  const dueB = b.dueDate ?? ''
  if (dueA && dueB && dueA !== dueB) return dueA.localeCompare(dueB)
  if (dueA && !dueB) return -1
  if (!dueA && dueB) return 1
  const starA = a.priority === 'HIGH' ? 0 : 1
  const starB = b.priority === 'HIGH' ? 0 : 1
  if (starA !== starB) return starA - starB
  return b.id - a.id
}

/** 将「待处理」备忘按紧迫度分为：已到点/已逾期 → 今天 → 即将到来 → 未设提醒 */
export function groupInboxMemos(
  tasks: TodoTask[],
  currentUserId: number,
  isSystemAdmin: boolean,
  now = new Date(),
): MemoSection[] {
  const today = localDateIso(now)
  const buckets: Record<MemoGroupKey, TodoTask[]> = {
    overdue: [],
    today: [],
    upcoming: [],
    someday: [],
  }

  for (const task of tasks) {
    if (task.status === 'DONE') continue
    if (!isMemoInMyInbox(task, currentUserId, isSystemAdmin)) continue
    const parts = parseMemoDueParts(task.dueDate)
    if (!parts) {
      buckets.someday.push(task)
    } else if (isMemoOverdue(task, now)) {
      buckets.overdue.push(task)
    } else if (parts.date === today) {
      buckets.today.push(task)
    } else {
      buckets.upcoming.push(task)
    }
  }

  const defs: Array<{ key: MemoGroupKey; label: string; tone: MemoSection['tone'] }> = [
    { key: 'overdue', label: '已到点 / 已逾期', tone: 'danger' },
    { key: 'today', label: '今天提醒', tone: 'brand' },
    { key: 'upcoming', label: '即将到来', tone: 'default' },
    { key: 'someday', label: '随时备忘', tone: 'muted' },
  ]

  return defs
    .map(def => ({ ...def, items: buckets[def.key].sort(compareOpenMemos) }))
    .filter(section => section.items.length > 0)
}

export interface MemoCounts {
  /** 顶栏角标口径：我的待处理全部未完成数（个人 + 别人推送给我的） */
  openCount: number
  /** 推送给我但未读的数量 */
  unreadPushCount: number
  /** 我的待处理里已到点 / 已逾期数量 */
  overdueCount: number
  /** 我的待处理里今天待提醒数量 */
  todayCount: number
  /** 我推送给他人且尚未完成的数量 */
  sentPendingCount: number
  /** 我已完成的数量 */
  doneCount: number
}

export function computeMemoCounts(
  tasks: TodoTask[],
  currentUserId: number,
  isSystemAdmin: boolean,
  now = new Date(),
): MemoCounts {
  const today = localDateIso(now)
  let openCount = 0
  let unreadPushCount = 0
  let overdueCount = 0
  let todayCount = 0
  let sentPendingCount = 0
  let doneCount = 0

  for (const task of tasks) {
    if (isMemoSentByMe(task, currentUserId, isSystemAdmin)) {
      if (task.status !== 'DONE') sentPendingCount += 1
      continue
    }
    if (!isMemoInMyInbox(task, currentUserId, isSystemAdmin)) continue
    if (task.status === 'DONE') {
      doneCount += 1
      continue
    }
    openCount += 1
    if (isMemoPushedToMe(task, currentUserId) && !task.assigneeReadAt) {
      unreadPushCount += 1
    }
    const parts = parseMemoDueParts(task.dueDate)
    if (parts) {
      if (isMemoOverdue(task, now)) overdueCount += 1
      else if (parts.date === today) todayCount += 1
    }
  }

  return { openCount, unreadPushCount, overdueCount, todayCount, sentPendingCount, doneCount }
}

export type MemoNotificationTarget = {
  tab: 'inbox' | 'sent' | 'done'
  highlightId?: number
}

/** 解析桌面通知回传的 tag，映射为抽屉页签与需要定位高亮的备忘 ID。 */
export function parseMemoNotificationTag(tag: string): MemoNotificationTarget | null {
  const normalized = String(tag ?? '').trim()
  if (!normalized) return null
  if (normalized === 'memo:inbox') return { tab: 'inbox' }
  if (normalized === 'memo:sent') return { tab: 'sent' }
  if (normalized === 'memo:done') return { tab: 'done' }
  const match = /^memo:(\d+)$/.exec(normalized)
  if (!match) return null
  const id = Number(match[1])
  if (!Number.isSafeInteger(id) || id <= 0) return null
  return { tab: 'inbox', highlightId: id }
}
