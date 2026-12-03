/**
 * 屏幕锁定与无操作自动锁屏服务。
 *
 * 规则：
 * - 登录进入工作台后，连续 20 分钟无任何真实用户操作（鼠标点击/移动、滚轮、按键、输入法、触控、辅助浮窗操作）自动锁定界面；
 * - 使用墙上时钟（Date.now）+ 定时校验 + 系统唤醒/窗口切回校验，避免电脑休眠或后台节流导致超时漏锁；
 * - 若系统休眠超过 20 分钟后唤醒，首次活动会先比对距上次操作的墙上时间，已超时则立即锁屏而非重置计时；
 * - 锁屏状态全应用共享，用于屏蔽全局快捷键与通知弹窗，并通知 Electron 主进程在锁定期间暂隐老系统单据浮窗。
 */
import { readonly, ref } from 'vue'
import { getAuthUser, isAuthenticated } from './authSession'

export const AUTO_LOCK_IDLE_MINUTES = 20
export const AUTO_LOCK_IDLE_MS = AUTO_LOCK_IDLE_MINUTES * 60 * 1000
const ACTIVITY_THROTTLE_MS = 1_000
const IDLE_CHECK_INTERVAL_MS = 10_000
const SECONDARY_REPORT_THROTTLE_MS = 2_000
const POINTER_MOVE_THRESHOLD_PX = 2
const ACTIVITY_BROADCAST_CHANNEL = 'procurement-screen-lock-activity'

export type ScreenLockReason = 'manual' | 'idle'

export interface IdleLockControllerOptions {
  timeoutMs?: number
  throttleMs?: number
  checkIntervalMs?: number
  now?: () => number
  setTimeoutFn?: (fn: () => void, delayMs: number) => ReturnType<typeof setTimeout>
  clearTimeoutFn?: (id: ReturnType<typeof setTimeout>) => void
  setIntervalFn?: (fn: () => void, delayMs: number) => ReturnType<typeof setInterval>
  clearIntervalFn?: (id: ReturnType<typeof setInterval>) => void
  isLocked: () => boolean
  canLock?: () => boolean
  onIdleTimeout: () => void
}

export interface IdleLockController {
  start(): void
  stop(): void
  reset(): void
  recordActivity(): boolean
  checkIdle(): boolean
  isActive(): boolean
  getLastActivityAt(): number
}

/**
 * 过滤指针静止时的虚假 pointermove（如 DOM 重排、弹窗关闭或光学鼠标 1px 抖动）。
 * 首次看到坐标仅建立基线，移动距离达到阈值才记为真实操作。
 */
export function createPointerMoveFilter(minDistancePx = POINTER_MOVE_THRESHOLD_PX) {
  let lastPos: { x: number; y: number } | null = null
  return {
    shouldRecord(x: number, y: number): boolean {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return false
      if (!lastPos) {
        lastPos = { x, y }
        return false
      }
      const dist = Math.hypot(x - lastPos.x, y - lastPos.y)
      if (dist < minDistancePx) return false
      lastPos = { x, y }
      return true
    },
    reset() {
      lastPos = null
    },
  }
}

/**
 * 可独立单测的无操作自动锁屏状态机。
 */
export function createIdleLockController(options: IdleLockControllerOptions): IdleLockController {
  const timeoutMs = Math.max(1, options.timeoutMs ?? AUTO_LOCK_IDLE_MS)
  const throttleMs = Math.max(0, options.throttleMs ?? ACTIVITY_THROTTLE_MS)
  const checkIntervalMs = Math.max(100, options.checkIntervalMs ?? IDLE_CHECK_INTERVAL_MS)
  const now = options.now ?? (() => Date.now())
  const setTimeoutFn = options.setTimeoutFn ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimeoutFn = options.clearTimeoutFn ?? (id => clearTimeout(id))
  const setIntervalFn = options.setIntervalFn ?? ((fn, ms) => setInterval(fn, ms))
  const clearIntervalFn = options.clearIntervalFn ?? (id => clearInterval(id))

  let active = false
  let lastActivityAt = now()
  let lastScheduledAt = lastActivityAt
  let timeoutTimer: ReturnType<typeof setTimeout> | null = null
  let checkTimer: ReturnType<typeof setInterval> | null = null

  function clearTimeoutTimer() {
    if (timeoutTimer !== null) {
      clearTimeoutFn(timeoutTimer)
      timeoutTimer = null
    }
  }

  function clearAllTimers() {
    clearTimeoutTimer()
    if (checkTimer !== null) {
      clearIntervalFn(checkTimer)
      checkTimer = null
    }
  }

  function scheduleTimeout(delayMs: number) {
    clearTimeoutTimer()
    if (!active || options.isLocked()) return
    timeoutTimer = setTimeoutFn(() => {
      timeoutTimer = null
      checkIdle()
    }, Math.max(1, delayMs))
  }

  function ensureInterval() {
    if (checkTimer !== null || !active) return
    checkTimer = setIntervalFn(() => {
      checkIdle()
    }, checkIntervalMs)
  }

  function checkIdle(): boolean {
    if (!active || options.isLocked()) return false
    const t = now()
    // 系统时间被手动往回拨时重置基准，避免倒计时拉长到异常值
    if (t < lastActivityAt) {
      lastActivityAt = t
      lastScheduledAt = t
      scheduleTimeout(timeoutMs)
      return false
    }
    const elapsed = t - lastActivityAt
    if (elapsed >= timeoutMs) {
      if (options.canLock && !options.canLock()) {
        return false
      }
      clearTimeoutTimer()
      options.onIdleTimeout()
      return true
    }
    scheduleTimeout(timeoutMs - elapsed)
    return false
  }

  function recordActivity(): boolean {
    if (!active || options.isLocked()) return false
    const t = now()
    if (t < lastActivityAt) {
      lastActivityAt = t
      lastScheduledAt = t
      scheduleTimeout(timeoutMs)
      return true
    }
    // 电脑休眠或后台挂起已超过锁屏阈值：首次唤醒触碰必须立即锁屏，不能顺手重置计时
    if (t - lastActivityAt >= timeoutMs) {
      checkIdle()
      return false
    }
    lastActivityAt = t
    if (timeoutTimer === null || t - lastScheduledAt >= throttleMs) {
      lastScheduledAt = t
      scheduleTimeout(timeoutMs)
    }
    return true
  }

  function reset() {
    const t = now()
    lastActivityAt = t
    lastScheduledAt = t
    if (active && !options.isLocked()) {
      ensureInterval()
      scheduleTimeout(timeoutMs)
    }
  }

  function start() {
    if (active) return
    active = true
    reset()
  }

  function stop() {
    active = false
    clearAllTimers()
  }

  return {
    start,
    stop,
    reset,
    recordActivity,
    checkIdle,
    isActive: () => active,
    getLastActivityAt: () => lastActivityAt,
  }
}

// ── 全局响应式锁屏状态 ────────────────────────────────────────────────

const locked = ref(false)
const lockReason = ref<ScreenLockReason | null>(null)
const lockedAt = ref<number | null>(null)

export const isScreenLocked = readonly(locked)
export const screenLockReason = readonly(lockReason)
export const screenLockedAt = readonly(lockedAt)

const pointerFilter = createPointerMoveFilter()
const secondaryPointerFilter = createPointerMoveFilter()

const idleController = createIdleLockController({
  timeoutMs: AUTO_LOCK_IDLE_MS,
  throttleMs: ACTIVITY_THROTTLE_MS,
  checkIntervalMs: IDLE_CHECK_INTERVAL_MS,
  isLocked: () => locked.value,
  canLock: () => isAuthenticated() && Boolean(getAuthUser()),
  onIdleTimeout: () => {
    lockScreen('idle')
  },
})

function syncElectronLockState(isLocked: boolean) {
  if (typeof window === 'undefined') return
  void window.desktop?.setScreenLocked?.(isLocked)?.catch(() => {})
}

/** 立即锁定工作台界面（手动锁屏或 20 分钟无操作自动锁屏共用） */
export function lockScreen(reason: ScreenLockReason = 'manual'): boolean {
  if (locked.value) return false
  if (!isAuthenticated() || !getAuthUser()) return false
  locked.value = true
  lockReason.value = reason
  lockedAt.value = Date.now()
  pointerFilter.reset()
  syncElectronLockState(true)
  return true
}

/** 验证密码通过后解锁，恢复辅助浮窗并重新开始 20 分钟无操作计时 */
export function unlockScreen(): void {
  const wasLocked = locked.value
  locked.value = false
  lockReason.value = null
  lockedAt.value = null
  pointerFilter.reset()
  idleController.reset()
  if (wasLocked) syncElectronLockState(false)
}

/** 离开已登录工作台（退出登录、进入打单模式、会话 401 失效）时复位锁屏状态 */
export function resetScreenLockState(): void {
  const wasLocked = locked.value
  locked.value = false
  lockReason.value = null
  lockedAt.value = null
  pointerFilter.reset()
  if (wasLocked) syncElectronLockState(false)
}

// ── 主窗口用户操作与休眠唤醒监听 ─────────────────────────────────────

const DIRECT_ACTIVITY_EVENTS = [
  'pointerdown',
  'mousedown',
  'keydown',
  'wheel',
  'touchstart',
  'input',
  'compositionupdate',
] as const

let monitorStarted = false
let unsubscribeSystemResume: (() => void) | null = null
let unsubscribeSecondaryActivity: (() => void) | null = null
let activityBroadcastChannel: BroadcastChannel | null = null

function onDirectActivity(event: Event) {
  if (!event.isTrusted) return
  idleController.recordActivity()
}

function onPointerMove(event: PointerEvent) {
  if (!event.isTrusted) return
  if (pointerFilter.shouldRecord(event.clientX, event.clientY)) {
    idleController.recordActivity()
  }
}

function onVisibilityChange() {
  if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
    idleController.checkIdle()
  }
}

function onWindowFocus() {
  idleController.checkIdle()
}

function onAuthUnauthorized() {
  resetScreenLockState()
}

/** 在主工作台（已登录、非打单模式、非独立浮窗）启动 20 分钟无操作自动锁屏监听 */
export function startAutoLockMonitor(): void {
  if (monitorStarted || typeof window === 'undefined') return
  monitorStarted = true
  pointerFilter.reset()

  for (const type of DIRECT_ACTIVITY_EVENTS) {
    window.addEventListener(type, onDirectActivity, { capture: true, passive: true })
  }
  window.addEventListener('pointermove', onPointerMove, { capture: true, passive: true })
  window.addEventListener('focus', onWindowFocus)
  window.addEventListener('auth:unauthorized', onAuthUnauthorized)
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange)
  }

  if (window.desktop?.onSystemResume) {
    unsubscribeSystemResume = window.desktop.onSystemResume(() => {
      idleController.checkIdle()
    })
  }
  if (window.desktop?.onSecondaryWindowActivity) {
    unsubscribeSecondaryActivity = window.desktop.onSecondaryWindowActivity(() => {
      idleController.recordActivity()
    })
  } else if (typeof BroadcastChannel !== 'undefined') {
    activityBroadcastChannel = new BroadcastChannel(ACTIVITY_BROADCAST_CHANNEL)
    activityBroadcastChannel.onmessage = (event) => {
      if (event.data?.type === 'activity') {
        idleController.recordActivity()
      }
    }
  }

  idleController.start()
}

export function stopAutoLockMonitor(): void {
  if (!monitorStarted) return
  monitorStarted = false
  idleController.stop()
  pointerFilter.reset()

  if (typeof window !== 'undefined') {
    for (const type of DIRECT_ACTIVITY_EVENTS) {
      window.removeEventListener(type, onDirectActivity, true)
    }
    window.removeEventListener('pointermove', onPointerMove, true)
    window.removeEventListener('focus', onWindowFocus)
    window.removeEventListener('auth:unauthorized', onAuthUnauthorized)
  }
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', onVisibilityChange)
  }

  unsubscribeSystemResume?.()
  unsubscribeSystemResume = null
  unsubscribeSecondaryActivity?.()
  unsubscribeSecondaryActivity = null
  activityBroadcastChannel?.close()
  activityBroadcastChannel = null
}

// ── 辅助窗口（老系统单据浮窗）活动上报 ──────────────────────────────

let secondaryReporterStarted = false
let lastSecondaryReportAt = 0
let secondaryBroadcastChannel: BroadcastChannel | null = null

function reportSecondaryActivityNow() {
  const t = Date.now()
  if (t - lastSecondaryReportAt < SECONDARY_REPORT_THROTTLE_MS) return
  lastSecondaryReportAt = t
  if (typeof window === 'undefined') return
  if (window.desktop?.reportUserActivity) {
    void window.desktop.reportUserActivity().catch(() => {})
    return
  }
  secondaryBroadcastChannel?.postMessage({ type: 'activity' })
}

function onSecondaryDirectActivity(event: Event) {
  if (!event.isTrusted) return
  reportSecondaryActivityNow()
}

function onSecondaryPointerMove(event: PointerEvent) {
  if (!event.isTrusted) return
  if (secondaryPointerFilter.shouldRecord(event.clientX, event.clientY)) {
    reportSecondaryActivityNow()
  }
}

/** 在独立浮窗（如老系统单据浮窗）启动活动上报，避免用户查老单时主窗口误锁屏 */
export function startSecondaryActivityReporter(): void {
  if (secondaryReporterStarted || typeof window === 'undefined') return
  secondaryReporterStarted = true
  lastSecondaryReportAt = 0
  secondaryPointerFilter.reset()

  if (!window.desktop?.reportUserActivity && typeof BroadcastChannel !== 'undefined') {
    secondaryBroadcastChannel = new BroadcastChannel(ACTIVITY_BROADCAST_CHANNEL)
  }
  for (const type of DIRECT_ACTIVITY_EVENTS) {
    window.addEventListener(type, onSecondaryDirectActivity, { capture: true, passive: true })
  }
  window.addEventListener('pointermove', onSecondaryPointerMove, { capture: true, passive: true })
}

export function stopSecondaryActivityReporter(): void {
  if (!secondaryReporterStarted) return
  secondaryReporterStarted = false
  secondaryPointerFilter.reset()
  if (typeof window !== 'undefined') {
    for (const type of DIRECT_ACTIVITY_EVENTS) {
      window.removeEventListener(type, onSecondaryDirectActivity, true)
    }
    window.removeEventListener('pointermove', onSecondaryPointerMove, true)
  }
  secondaryBroadcastChannel?.close()
  secondaryBroadcastChannel = null
}
