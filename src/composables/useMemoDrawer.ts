/**
 * 全局备忘录抽屉状态 + 实时推送触达 + 精确到时分的到点提醒。
 *
 * 顶栏按钮、右侧抽屉、Ctrl+K 命令面板、Alt+M 快捷键与 /todo 兼容路由共用同一份状态，
 * 只挂一条 SSE 订阅和一条 30 秒心跳，避免各处重复轮询。
 */
import { computed, ref } from 'vue'
import type { ToastServiceMethods } from 'primevue/toastservice'
import type { DesktopNotificationPayload } from '../../electron/remoteConfigContract'
import {
  createTodoTask,
  deleteTodoTask,
  getTodoAssignees,
  getTodoTasks,
  markAllTodoTasksRead,
  markTodoTaskRead,
  updateTodoTask,
} from '../services/todoService'
import { getAuthUser, isAuthenticated } from '../services/authSession'
import { subscribeDataChanges } from '../services/dataSync'
import { isScreenLocked } from '../services/screenLock'
import { storeScopedKey } from '../services/storeSession'
import { readStorage, writeStorage } from '../utils/safeStorage'
import { errMsg } from '../utils/errors'
import {
  computeMemoCounts,
  formatMemoDue,
  isMemoInMyInbox,
  isMemoOverdue,
  isMemoPushedToMe,
  isMemoSentByMe,
  localDateIso,
  parseMemoDueParts,
  parseMemoNotificationTag,
} from '../domain/memoPresentation'
import type { TodoAssigneeOption, TodoTask, TodoTaskDraft } from '../types'

export type MemoDrawerTab = 'inbox' | 'sent' | 'done'

const drawerVisible = ref(false)
const activeTab = ref<MemoDrawerTab>('inbox')
const highlightMemoId = ref<number | null>(null)
const memos = ref<TodoTask[]>([])
const assignees = ref<TodoAssigneeOption[]>([])
const loading = ref(false)
const loadedOnce = ref(false)
const nowTick = ref(new Date())

const currentUserId = ref(getAuthUser()?.id ?? 0)
const isAdmin = ref(Boolean(getAuthUser()?.isSystemAdmin))

let toastService: ToastServiceMethods | null = null
let monitorActive = false
let unsubscribeSync: (() => void) | null = null
let unsubscribeNotificationClick: (() => void) | null = null
let tickTimer: ReturnType<typeof setInterval> | null = null
let highlightTimer: ReturnType<typeof setTimeout> | null = null
let refreshInFlight: Promise<void> | null = null
let authListenerBound = false

/** 记录已知道的未读推送 ID 与发出任务状态，便于识别新推送 / 同事刚完成的任务 */
const knownUnreadPushIds = new Set<number>()
const knownSentStatus = new Map<number, TodoTask['status']>()
/** 已弹出过到点提醒的「id@YYYY-MM-DD HH:mm」集合（改时间后 key 变化会重新提醒） */
const alertedDueKeys = new Set<string>()

function syncCurrentUser() {
  const user = getAuthUser()
  const nextId = user?.id ?? 0
  const changed = nextId !== currentUserId.value
  currentUserId.value = nextId
  isAdmin.value = Boolean(user?.isSystemAdmin)
  if (changed) {
    memos.value = []
    assignees.value = []
    loadedOnce.value = false
    knownUnreadPushIds.clear()
    knownSentStatus.clear()
    alertedDueKeys.clear()
    loadPersistedAlertKeys()
  }
}

function alertStorageKey() {
  return storeScopedKey(`procurement:memo-alerted:${currentUserId.value}`)
}

function dailySummaryStorageKey() {
  return storeScopedKey(`procurement:memo-daily-toast:${currentUserId.value}`)
}

function loadPersistedAlertKeys() {
  alertedDueKeys.clear()
  if (!currentUserId.value) return
  try {
    const raw = readStorage(alertStorageKey())
    if (!raw) return
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) {
      for (const item of parsed.slice(-200)) {
        if (typeof item === 'string') alertedDueKeys.add(item)
      }
    }
  } catch {
    // ignore corrupted storage
  }
}

function persistAlertKeys() {
  if (!currentUserId.value) return
  const recent = Array.from(alertedDueKeys).slice(-200)
  writeStorage(alertStorageKey(), JSON.stringify(recent))
}

function dueAlertKey(task: Pick<TodoTask, 'id' | 'dueDate'>) {
  return `${task.id}@${task.dueDate ?? ''}`
}

function showToast(options: { severity: 'info' | 'success' | 'warn' | 'error'; summary: string; detail?: string; life?: number }) {
  toastService?.add({
    severity: options.severity,
    summary: options.summary,
    detail: options.detail,
    life: options.life ?? 3500,
  })
}

/** 触发 Windows 原生系统通知 + 任务栏闪烁（浏览器预览模式在已授权时平滑降级为 Web Notification） */
function notifyDesktop(payload: DesktopNotificationPayload) {
  if (typeof window === 'undefined') return
  if (window.desktop?.showDesktopNotification) {
    void window.desktop.showDesktopNotification(payload).catch(() => {})
    return
  }
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      const note = new Notification(payload.title, {
        body: payload.body,
        tag: payload.tag,
        silent: payload.silent,
      })
      note.onclick = () => {
        window.focus()
        if (payload.tag) handleDesktopNotificationClick(payload.tag)
      }
    } catch {
      // ignore unsupported browser notification context
    }
  }
}

function handleDesktopNotificationClick(tag: string) {
  if (isScreenLocked.value) return
  const target = parseMemoNotificationTag(tag)
  if (!target) return
  let tab: MemoDrawerTab = target.tab
  if (target.highlightId) {
    const found = memos.value.find(item => item.id === target.highlightId)
    if (found) {
      if (isMemoSentByMe(found, currentUserId.value, isAdmin.value)) {
        tab = 'sent'
      } else if (found.status === 'DONE') {
        tab = 'done'
      } else {
        tab = 'inbox'
      }
    }
  }
  openMemoDrawer({ tab, highlightId: target.highlightId })
}

const counts = computed(() =>
  computeMemoCounts(memos.value, currentUserId.value, isAdmin.value, nowTick.value),
)

/** 顶栏角标：统计我的待处理全部未完成数（用户确认口径） */
const openCount = computed(() => counts.value.openCount)

const badgeTone = computed<'danger' | 'brand' | 'neutral'>(() => {
  if (counts.value.overdueCount > 0) return 'danger'
  if (counts.value.unreadPushCount > 0) return 'brand'
  return 'neutral'
})

function seedBaselines(list: TodoTask[], now: Date) {
  knownUnreadPushIds.clear()
  knownSentStatus.clear()
  for (const task of list) {
    if (isMemoPushedToMe(task, currentUserId.value) && !task.assigneeReadAt) {
      knownUnreadPushIds.add(task.id)
    }
    if (isMemoSentByMe(task, currentUserId.value, isAdmin.value)) {
      knownSentStatus.set(task.id, task.status)
    }
    // 首次启动时，把当前已经到点的条目记入已提醒，合并为一条启动提示，避免开机连弹多条
    if (task.status !== 'DONE' && isMemoInMyInbox(task, currentUserId.value, isAdmin.value) && isMemoOverdue(task, now)) {
      alertedDueKeys.add(dueAlertKey(task))
    }
  }
  persistAlertKeys()
}

function announceInitialSummary(list: TodoTask[], now: Date) {
  if (!currentUserId.value) return
  const today = localDateIso(now)
  const summaryKey = dailySummaryStorageKey()
  if (readStorage(summaryKey) === today) return
  const c = computeMemoCounts(list, currentUserId.value, isAdmin.value, now)
  if (c.unreadPushCount <= 0 && c.overdueCount <= 0) return
  writeStorage(summaryKey, today)
  const parts: string[] = []
  if (c.unreadPushCount > 0) parts.push(`${c.unreadPushCount} 条新推送备忘`)
  if (c.overdueCount > 0) parts.push(`${c.overdueCount} 条备忘已到点/逾期`)
  showToast({
    severity: c.overdueCount > 0 ? 'warn' : 'info',
    summary: '备忘录提醒',
    detail: `你有 ${parts.join('、')}，点右上角「备忘录」查看`,
    life: 6000,
  })
  notifyDesktop({
    title: '备忘录提醒',
    body: `你有 ${parts.join('、')}，点击打开查看`,
    tag: 'memo:inbox',
    urgency: c.overdueCount > 0 ? 'critical' : 'normal',
    flashTaskbar: c.overdueCount > 0,
  })
}

function inspectRemoteChanges(nextList: TodoTask[], now: Date) {
  const uid = currentUserId.value
  if (!uid) return
  const nextUnreadIds = new Set<number>()
  for (const task of nextList) {
    if (isMemoPushedToMe(task, uid) && !task.assigneeReadAt) {
      nextUnreadIds.add(task.id)
      if (!knownUnreadPushIds.has(task.id)) {
        const due = formatMemoDue(task.dueDate, task.status, now).text
        const pushTitle = `收到备忘（来自 ${task.createdByName || '同事'}）`
        const pushBody = `${task.title}${due ? ` · ${due}` : ''}`
        showToast({
          severity: 'info',
          summary: pushTitle,
          detail: pushBody,
          life: 6500,
        })
        notifyDesktop({
          title: pushTitle,
          body: pushBody,
          tag: `memo:${task.id}`,
          urgency: 'normal',
          flashTaskbar: true,
        })
      }
    }
    if (isMemoSentByMe(task, uid, isAdmin.value)) {
      const prevStatus = knownSentStatus.get(task.id)
      if (prevStatus && prevStatus !== 'DONE' && task.status === 'DONE') {
        showToast({
          severity: 'success',
          summary: `${task.assignee || '负责人'} 已完成你推送的备忘`,
          detail: task.title,
          life: 4500,
        })
      }
      knownSentStatus.set(task.id, task.status)
    }
  }
  knownUnreadPushIds.clear()
  for (const id of nextUnreadIds) knownUnreadPushIds.add(id)
}

/** 精确到时分的到点检查（每 30 秒执行一次） */
function checkDueReminders(now = new Date()) {
  if (!monitorActive || !currentUserId.value) return
  const uid = currentUserId.value
  let changed = false
  for (const task of memos.value) {
    if (task.status === 'DONE' || !task.dueDate) continue
    if (!isMemoInMyInbox(task, uid, isAdmin.value)) continue
    const parts = parseMemoDueParts(task.dueDate)
    if (!parts?.time) continue
    if (!isMemoOverdue(task, now)) continue
    const key = dueAlertKey(task)
    if (alertedDueKeys.has(key)) continue
    alertedDueKeys.add(key)
    changed = true
    const fromText = isMemoPushedToMe(task, uid) && task.createdByName ? `（来自 ${task.createdByName}）` : ''
    const dueTitle = `备忘到期提醒${fromText}`
    const descExcerpt = task.description.trim() ? ` · ${task.description.trim().slice(0, 60)}` : ''
    showToast({
      severity: 'warn',
      summary: dueTitle,
      detail: `${task.title} · ${parts.time}`,
      life: 9000,
    })
    notifyDesktop({
      title: dueTitle,
      body: `${task.title}（${parts.time}）${descExcerpt}`,
      tag: `memo:${task.id}`,
      urgency: 'critical',
      flashTaskbar: true,
    })
  }
  if (changed) persistAlertKeys()
}

async function refreshMemos(options: { silent?: boolean; fromSync?: boolean } = {}) {
  if (!isAuthenticated()) return
  if (refreshInFlight) return refreshInFlight
  syncCurrentUser()
  const isInitial = !loadedOnce.value
  if (!options.silent && isInitial) loading.value = true
  refreshInFlight = getTodoTasks()
    .then(list => {
      const now = new Date()
      nowTick.value = now
      memos.value = list
      loadedOnce.value = true
      if (isInitial) {
        seedBaselines(list, now)
        announceInitialSummary(list, now)
      } else if (options.fromSync) {
        inspectRemoteChanges(list, now)
      }
      // 抽屉开在待处理页时，新推送进来顺手标记已读
      if (drawerVisible.value && activeTab.value === 'inbox' && counts.value.unreadPushCount > 0) {
        void markInboxUnreadAsRead()
      }
    })
    .catch(() => {
      // 后台静默刷新失败不打扰用户
    })
    .finally(() => {
      loading.value = false
      refreshInFlight = null
    })
  return refreshInFlight
}

async function refreshAssignees() {
  if (!isAuthenticated()) return
  try {
    assignees.value = await getTodoAssignees()
  } catch {
    // ignore
  }
}

async function markInboxUnreadAsRead() {
  const uid = currentUserId.value
  if (!uid) return
  const hasUnread = memos.value.some(t => isMemoPushedToMe(t, uid) && !t.assigneeReadAt)
  if (!hasUnread) return
  try {
    await markAllTodoTasksRead()
    const stamp = new Date().toISOString()
    memos.value = memos.value.map(task =>
      isMemoPushedToMe(task, uid) && !task.assigneeReadAt
        ? { ...task, assigneeReadAt: stamp }
        : task,
    )
    knownUnreadPushIds.clear()
  } catch {
    // ignore
  }
}

async function markSingleRead(task: TodoTask) {
  if (!isMemoPushedToMe(task, currentUserId.value) || task.assigneeReadAt) return
  try {
    const updated = await markTodoTaskRead(task.id)
    upsertMemo(updated)
    knownUnreadPushIds.delete(task.id)
  } catch {
    // ignore
  }
}

function upsertMemo(saved: TodoTask) {
  const idx = memos.value.findIndex(item => item.id === saved.id)
  if (idx >= 0) memos.value.splice(idx, 1, saved)
  else memos.value.unshift(saved)
  if (isMemoSentByMe(saved, currentUserId.value, isAdmin.value)) {
    knownSentStatus.set(saved.id, saved.status)
  }
}

async function createMemo(draft: TodoTaskDraft): Promise<TodoTask | null> {
  try {
    const saved = await createTodoTask(draft)
    upsertMemo(saved)
    const pushed = saved.assigneeUserId > 0 && saved.assignee
    showToast({
      severity: 'success',
      summary: pushed ? `已推送给 ${saved.assignee}` : '已记入备忘录',
      detail: saved.title,
      life: 2400,
    })
    return saved
  } catch (error) {
    showToast({ severity: 'error', summary: '保存备忘失败', detail: errMsg(error), life: 3500 })
    return null
  }
}

async function updateMemo(id: number, patch: Partial<TodoTaskDraft>): Promise<TodoTask | null> {
  try {
    const saved = await updateTodoTask(id, patch)
    upsertMemo(saved)
    return saved
  } catch (error) {
    showToast({ severity: 'error', summary: '更新备忘失败', detail: errMsg(error), life: 3500 })
    return null
  }
}

async function toggleMemoDone(task: TodoTask): Promise<TodoTask | null> {
  const nextStatus = task.status === 'DONE' ? 'TODO' : 'DONE'
  const saved = await updateMemo(task.id, { status: nextStatus })
  if (saved) {
    showToast({
      severity: 'success',
      summary: nextStatus === 'DONE' ? '已完成' : '已恢复为待处理',
      detail: saved.title,
      life: 2000,
    })
  }
  return saved
}

async function deleteMemo(task: TodoTask): Promise<boolean> {
  try {
    await deleteTodoTask(task.id)
    memos.value = memos.value.filter(item => item.id !== task.id)
    knownUnreadPushIds.delete(task.id)
    knownSentStatus.delete(task.id)
    showToast({ severity: 'info', summary: '备忘已删除', detail: task.title, life: 2000 })
    return true
  } catch (error) {
    showToast({ severity: 'error', summary: '删除失败', detail: errMsg(error), life: 3500 })
    return false
  }
}

export function openMemoDrawer(options: { tab?: MemoDrawerTab; highlightId?: number } = {}) {
  if (isScreenLocked.value) return
  if (options.tab) activeTab.value = options.tab
  drawerVisible.value = true
  if (options.highlightId) {
    highlightMemoId.value = options.highlightId
    if (highlightTimer) clearTimeout(highlightTimer)
    highlightTimer = setTimeout(() => { highlightMemoId.value = null }, 4000)
  }
  void refreshMemos({ silent: true }).then(() => {
    if (drawerVisible.value && activeTab.value === 'inbox') {
      void markInboxUnreadAsRead()
    }
  })
  void refreshAssignees()
}

export function closeMemoDrawer() {
  drawerVisible.value = false
}

export function toggleMemoDrawer() {
  if (drawerVisible.value) closeMemoDrawer()
  else openMemoDrawer()
}

function handleAuthUserUpdated() {
  syncCurrentUser()
  if (monitorActive && isAuthenticated()) {
    void refreshMemos({ silent: true })
    void refreshAssignees()
  }
}

export function registerMemoToast(toast: ToastServiceMethods) {
  toastService = toast
}

export function startMemoMonitor() {
  if (monitorActive) return
  monitorActive = true
  syncCurrentUser()
  loadPersistedAlertKeys()
  if (!authListenerBound && typeof window !== 'undefined') {
    window.addEventListener('auth:user-updated', handleAuthUserUpdated)
    authListenerBound = true
  }
  if (!unsubscribeNotificationClick && typeof window !== 'undefined' && window.desktop?.onDesktopNotificationClick) {
    unsubscribeNotificationClick = window.desktop.onDesktopNotificationClick(handleDesktopNotificationClick)
  }
  if (isAuthenticated()) {
    void refreshMemos({ silent: false })
    void refreshAssignees()
  }
  unsubscribeSync = subscribeDataChanges(['todos'], () => {
    if (!monitorActive || !isAuthenticated()) return
    void refreshMemos({ silent: true, fromSync: true })
  })
  tickTimer = setInterval(() => {
    const now = new Date()
    nowTick.value = now
    checkDueReminders(now)
  }, 30_000)
}

export function stopMemoMonitor() {
  monitorActive = false
  drawerVisible.value = false
  unsubscribeSync?.()
  unsubscribeSync = null
  unsubscribeNotificationClick?.()
  unsubscribeNotificationClick = null
  if (tickTimer) {
    clearInterval(tickTimer)
    tickTimer = null
  }
  if (highlightTimer) {
    clearTimeout(highlightTimer)
    highlightTimer = null
  }
  if (authListenerBound && typeof window !== 'undefined') {
    window.removeEventListener('auth:user-updated', handleAuthUserUpdated)
    authListenerBound = false
  }
}

export function useMemoDrawer() {
  return {
    drawerVisible,
    activeTab,
    highlightMemoId,
    memos,
    assignees,
    loading,
    nowTick,
    currentUserId,
    isAdmin,
    counts,
    openCount,
    badgeTone,
    openMemoDrawer,
    closeMemoDrawer,
    toggleMemoDrawer,
    refreshMemos,
    refreshAssignees,
    createMemo,
    updateMemo,
    toggleMemoDone,
    deleteMemo,
    markInboxUnreadAsRead,
    markSingleRead,
  }
}
