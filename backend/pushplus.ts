/**
 * PushPlus 微信备忘推送服务与后端多门店定时到期巡检。
 *
 * 两个自动触达时机：
 * 1. 同事创建或改派备忘给某操作员时，立即异步推送微信通知（不阻塞接口返回）；
 * 2. 后端每 30 秒巡检各已建库门店的未完成备忘，精确到时分到点后自动推给负责人（个人备忘推给创建人）。
 *
 * 发送走 PushPlus 官方接口 POST https://www.pushplus.plus/send（默认 channel=clawbot, template=txt）。
 */
import {
  DEFAULT_PUSHPLUS_CHANNEL,
  getUserPushTarget,
  listPendingDueMemoCandidates,
  markTodoDuePushed,
  normalizePushPlusChannel,
  normalizePushPlusToken,
  type AppDatabase,
  type PendingDueMemoCandidate,
} from './db'
import { listStores, storeDbExists, storeDbPath } from './db/stores'
import { openStoreContext, type ServerShared } from './apiContext'
import type { TodoPriority } from './models'

export const PUSHPLUS_SEND_URL = 'https://www.pushplus.plus/send'
const PUSH_TIMEOUT_MS = 10_000
const DUE_POLL_INTERVAL_MS = 30_000
const DUE_RECENT_WINDOW_HOURS = 24
const DUE_RETRY_COOLDOWN_MS = 5 * 60_000
const DUE_MAX_RETRY_ATTEMPTS = 3

export type FetchLike = (input: string, init?: RequestInit) => Promise<{
  ok: boolean
  status: number
  text: () => Promise<string>
}>

export interface PushPlusMessage {
  title: string
  content: string
  template?: 'txt' | 'html' | 'markdown' | 'json'
}

export interface PushPlusSendResult {
  ok: boolean
  messageId?: string
  error?: string
}

export interface AssignedMemoPushInput {
  id: number
  title: string
  description: string
  priority: TodoPriority
  status: string
  dueDate: string | null
  createdByName: string
  assigneeUserId: number
  assignee: string
}

export interface DueRetryEntry {
  attempts: number
  nextRetryAt: number
}

function pad2(n: number) {
  return String(n).padStart(2, '0')
}

export function formatLocalMinute(date = new Date()): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

/** 将备忘 dueDate（YYYY-MM-DD HH:mm 或历史纯日期 YYYY-MM-DD）转为可比较的分钟串；纯日期按当日 09:00 处理。 */
export function effectiveDueMinuteOf(dueDate: string): string | null {
  const raw = String(dueDate ?? '').trim()
  if (!raw) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return `${raw} 09:00`
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(raw)) return raw.slice(0, 16)
  return null
}

/** 仅推送「已到点且在最近 windowHours 小时内」的备忘，避免上线后把几个月前的陈旧逾期一次性刷屏。 */
export function isDueForWeChatPush(dueDate: string, now = new Date(), windowHours = DUE_RECENT_WINDOW_HOURS): boolean {
  const dueMinute = effectiveDueMinuteOf(dueDate)
  if (!dueMinute) return false
  const nowMinute = formatLocalMinute(now)
  if (dueMinute > nowMinute) return false
  const windowStart = formatLocalMinute(new Date(now.getTime() - windowHours * 3_600_000))
  return dueMinute >= windowStart
}

export function formatAssignedMemoPush(task: AssignedMemoPushInput, storeName = ''): PushPlusMessage {
  const creator = task.createdByName || '同事'
  const lines = [`事项：${task.title}`]
  lines.push(`提醒时间：${task.dueDate || '未设定固定时间'}`)
  if (task.priority === 'HIGH') lines.push('重要程度：重要 ★')
  if (task.description.trim()) lines.push(`说明：${task.description.trim().slice(0, 200)}`)
  lines.push(`发起人：${creator}`)
  if (storeName) lines.push(`门店：${storeName}`)
  return {
    title: `收到新备忘（来自 ${creator}）`,
    content: lines.join('\n'),
    template: 'txt',
  }
}

export function formatDueMemoPush(task: PendingDueMemoCandidate, storeName = ''): PushPlusMessage {
  const fromSuffix = task.assigneeUserId > 0 && task.createdByName ? `（来自 ${task.createdByName}）` : ''
  const lines = [
    `事项：${task.title}`,
    `提醒时间：${task.dueDate}`,
  ]
  if (task.priority === 'HIGH') lines.push('重要程度：重要 ★')
  if (task.description.trim()) lines.push(`说明：${task.description.trim().slice(0, 200)}`)
  if (storeName) lines.push(`门店：${storeName}`)
  return {
    title: `备忘到期提醒${fromSuffix}`,
    content: lines.join('\n'),
    template: 'txt',
  }
}

export function formatTestMemoPush(displayName: string, channel: string): PushPlusMessage {
  const name = displayName || '操作员'
  return {
    title: '备忘录微信推送测试',
    content: `你好 ${name}，你的 AIO DataCenter 备忘录 PushPlus（${channel}）推送已配置成功。\n后续同事推送备忘或备忘到点时，将自动通过此处提醒你。`,
    template: 'txt',
  }
}

export async function sendPushPlusMessage(
  config: { token: string; channel?: string },
  message: PushPlusMessage,
  fetchImpl: FetchLike = fetch,
): Promise<PushPlusSendResult> {
  let token: string
  let channel: string
  try {
    token = normalizePushPlusToken(config.token)
    channel = normalizePushPlusChannel(config.channel ?? DEFAULT_PUSHPLUS_CHANNEL)
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'PushPlus 参数无效' }
  }
  if (!token) {
    return { ok: false, error: '未配置 PushPlus Token' }
  }

  try {
    const response = await fetchImpl(PUSHPLUS_SEND_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token,
        channel,
        title: message.title.slice(0, 100),
        content: message.content.slice(0, 2000),
        template: message.template ?? 'txt',
      }),
      signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
    })
    const rawText = await response.text()
    let parsed: { code?: number; msg?: string; data?: unknown } | null = null
    try {
      parsed = JSON.parse(rawText) as { code?: number; msg?: string; data?: unknown }
    } catch {
      parsed = null
    }
    if (response.ok && parsed?.code === 200) {
      return { ok: true, messageId: String(parsed.data ?? '') }
    }
    const reason = parsed?.msg || (rawText.trim().slice(0, 160) || `HTTP ${response.status}`)
    return { ok: false, error: reason }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

/** 备忘新建或改派给某负责人时，若该负责人启用了 PushPlus，立即推送微信消息。 */
export async function notifyAssignedMemo(
  accountsDb: AppDatabase,
  task: AssignedMemoPushInput,
  storeName = '',
  fetchImpl: FetchLike = fetch,
): Promise<{ skipped?: boolean; result?: PushPlusSendResult }> {
  if (task.status === 'DONE' || !task.assigneeUserId || task.assigneeUserId <= 0) {
    return { skipped: true }
  }
  const target = getUserPushTarget(accountsDb, task.assigneeUserId)
  if (!target || !target.isActive || !target.enabled || !target.token) {
    return { skipped: true }
  }
  const message = formatAssignedMemoPush(task, storeName)
  const result = await sendPushPlusMessage({ token: target.token, channel: target.channel }, message, fetchImpl)
  if (!result.ok) {
    console.warn(`[pushplus] assign push failed for user#${target.userId} memo#${task.id}: ${result.error}`)
  }
  return { result }
}

/** 扫描单个门店库中已到点且未推过微信的备忘并发送提醒。 */
export async function scanAndPushDueMemosForStore(
  accountsDb: AppDatabase,
  storeDb: AppDatabase,
  storeKey: string,
  storeName: string,
  now = new Date(),
  retryMap: Map<string, DueRetryEntry> = new Map(),
  fetchImpl: FetchLike = fetch,
): Promise<{ sent: number; failed: number; skipped: number }> {
  const candidates = listPendingDueMemoCandidates(storeDb)
  let sent = 0
  let failed = 0
  let skipped = 0

  for (const task of candidates) {
    if (!isDueForWeChatPush(task.dueDate, now)) {
      skipped += 1
      continue
    }
    const targetUserId = task.assigneeUserId > 0 ? task.assigneeUserId : task.createdBy
    if (!targetUserId || targetUserId <= 0) {
      skipped += 1
      continue
    }
    const target = getUserPushTarget(accountsDb, targetUserId)
    if (!target || !target.isActive || !target.enabled || !target.token) {
      skipped += 1
      continue
    }

    const retryKey = `${storeKey}:${task.id}@${task.dueDate}`
    const prevRetry = retryMap.get(retryKey)
    if (prevRetry && (prevRetry.attempts >= DUE_MAX_RETRY_ATTEMPTS || now.getTime() < prevRetry.nextRetryAt)) {
      skipped += 1
      continue
    }

    const message = formatDueMemoPush(task, storeName)
    const result = await sendPushPlusMessage({ token: target.token, channel: target.channel }, message, fetchImpl)
    if (result.ok) {
      retryMap.delete(retryKey)
      markTodoDuePushed(storeDb, task.id, task.dueDate)
      sent += 1
    } else {
      failed += 1
      retryMap.set(retryKey, {
        attempts: (prevRetry?.attempts ?? 0) + 1,
        nextRetryAt: now.getTime() + DUE_RETRY_COOLDOWN_MS,
      })
      console.warn(`[pushplus] due push failed for user#${target.userId} memo#${task.id}: ${result.error}`)
    }
  }

  return { sent, failed, skipped }
}

function hasAnyActivePushUser(accountsDb: AppDatabase): boolean {
  const row = accountsDb.prepare(`
    SELECT 1 FROM users
    WHERE is_active = 1
      AND COALESCE(pushplus_enabled, 1) = 1
      AND TRIM(COALESCE(pushplus_token, '')) <> ''
    LIMIT 1
  `).get()
  return Boolean(row)
}

export interface MemoDuePushScheduler {
  runOnce: (now?: Date) => Promise<void>
  stop: () => void
}

/**
 * 后端多门店备忘到期微信提醒巡检器。
 * - 当全系统没有任一启用账号配置 PushPlus Token 时，直接快速返回，不额外打开其他门店库；
 * - 仅巡检已在磁盘上存在的启用门店库，防止凭空创建空库文件。
 */
export function createMemoDuePushScheduler(
  shared: ServerShared,
  options: { intervalMs?: number; fetchImpl?: FetchLike } = {},
): MemoDuePushScheduler {
  const retryMap = new Map<string, DueRetryEntry>()
  let stopped = false
  let running = false

  async function runOnce(now = new Date()) {
    if (stopped || running) return
    running = true
    try {
      if (!hasAnyActivePushUser(shared.accountsDb)) return
      const stores = listStores(shared.accountsDb).filter(store => store.isActive)
      const visited = new Set<string>()
      for (const store of stores) {
        if (stopped) break
        if (!storeDbExists(shared.primaryDbPath, store)) continue
        const dbPath = storeDbPath(shared.primaryDbPath, store)
        if (visited.has(dbPath)) continue
        visited.add(dbPath)
        const ctx = openStoreContext(shared, dbPath)
        await scanAndPushDueMemosForStore(
          shared.accountsDb,
          ctx.db,
          `store-${store.id}`,
          store.name,
          now,
          retryMap,
          options.fetchImpl ?? fetch,
        )
      }
      // 兜底：若初始化前尚无 organizations 记录但主库已开，仍检查主库
      if (!stopped && !visited.has(shared.primaryDbPath) && shared.contexts.has(shared.primaryDbPath)) {
        const primaryCtx = shared.contexts.get(shared.primaryDbPath)!
        await scanAndPushDueMemosForStore(
          shared.accountsDb,
          primaryCtx.db,
          'primary',
          '',
          now,
          retryMap,
          options.fetchImpl ?? fetch,
        )
      }
    } catch (error) {
      console.warn('[pushplus] due scan failed:', error instanceof Error ? error.message : String(error))
    } finally {
      running = false
    }
  }

  const timer = setInterval(() => {
    void runOnce()
  }, options.intervalMs ?? DUE_POLL_INTERVAL_MS)
  timer.unref()

  // 启动后延迟 5 秒做一次首轮检查，避开启动高峰
  const startupTimer = setTimeout(() => {
    void runOnce()
  }, 5_000)
  startupTimer.unref()

  return {
    runOnce,
    stop: () => {
      stopped = true
      clearInterval(timer)
      clearTimeout(startupTimer)
      retryMap.clear()
    },
  }
}
