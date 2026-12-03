import assert from 'node:assert/strict'

const session = new Map<string, string>()
const windowListeners = new Map<string, Set<(...args: any[]) => void>>()
const documentListeners = new Map<string, Set<(...args: any[]) => void>>()
const lockSyncCalls: boolean[] = []
let resumeHandler: (() => void) | null = null
let secondaryActivityHandler: (() => void) | null = null
let resumeUnsubscribed = false
let secondaryUnsubscribed = false

function addListener(store: Map<string, Set<(...args: any[]) => void>>, type: string, fn: (...args: any[]) => void) {
  let set = store.get(type)
  if (!set) {
    set = new Set()
    store.set(type, set)
  }
  set.add(fn)
}

function removeListener(store: Map<string, Set<(...args: any[]) => void>>, type: string, fn: (...args: any[]) => void) {
  store.get(type)?.delete(fn)
}

function emitWindowEvent(type: string, event: Record<string, unknown> = {}) {
  for (const fn of [...(windowListeners.get(type) ?? [])]) fn(event)
}

const sessionStorageMock = {
  getItem: (key: string) => session.get(key) ?? null,
  setItem: (key: string, value: string) => { session.set(key, value) },
  removeItem: (key: string) => { session.delete(key) },
}

Object.assign(globalThis, {
  sessionStorage: sessionStorageMock,
  document: {
    visibilityState: 'visible',
    createElement: () => ({ style: {} }),
    addEventListener: (type: string, fn: (...args: any[]) => void) => addListener(documentListeners, type, fn),
    removeEventListener: (type: string, fn: (...args: any[]) => void) => removeListener(documentListeners, type, fn),
  },
  window: {
    addEventListener: (type: string, fn: (...args: any[]) => void) => addListener(windowListeners, type, fn),
    removeEventListener: (type: string, fn: (...args: any[]) => void) => removeListener(windowListeners, type, fn),
    dispatchEvent: (event: { type?: string }) => {
      if (event?.type) emitWindowEvent(event.type, event)
      return true
    },
    desktop: {
      setScreenLocked: async (locked: boolean) => { lockSyncCalls.push(locked) },
      onSystemResume: (cb: () => void) => {
        resumeHandler = cb
        resumeUnsubscribed = false
        return () => { resumeHandler = null; resumeUnsubscribed = true }
      },
      onSecondaryWindowActivity: (cb: () => void) => {
        secondaryActivityHandler = cb
        secondaryUnsubscribed = false
        return () => { secondaryActivityHandler = null; secondaryUnsubscribed = true }
      },
    },
  },
})

function createFakeClock(startMs = 1_000_000) {
  let current = startMs
  let nextId = 1
  const timeouts = new Map<number, { due: number; fn: () => void }>()
  const intervals = new Map<number, { every: number; nextDue: number; fn: () => void }>()
  let timeoutScheduleCount = 0

  const setTimeoutFn = (fn: () => void, delayMs: number) => {
    timeoutScheduleCount++
    const id = nextId++
    timeouts.set(id, { due: current + Math.max(0, delayMs), fn })
    return id as unknown as ReturnType<typeof setTimeout>
  }
  const clearTimeoutFn = (id: ReturnType<typeof setTimeout>) => {
    timeouts.delete(id as unknown as number)
  }
  const setIntervalFn = (fn: () => void, delayMs: number) => {
    const id = nextId++
    const every = Math.max(1, delayMs)
    intervals.set(id, { every, nextDue: current + every, fn })
    return id as unknown as ReturnType<typeof setInterval>
  }
  const clearIntervalFn = (id: ReturnType<typeof setInterval>) => {
    intervals.delete(id as unknown as number)
  }

  function advance(deltaMs: number) {
    const target = current + deltaMs
    while (true) {
      let nextTime = target + 1
      let kind: 'timeout' | 'interval' | null = null
      let chosenId = -1
      for (const [id, item] of timeouts) {
        if (item.due <= target && item.due < nextTime) {
          nextTime = item.due
          kind = 'timeout'
          chosenId = id
        }
      }
      for (const [id, item] of intervals) {
        if (item.nextDue <= target && item.nextDue < nextTime) {
          nextTime = item.nextDue
          kind = 'interval'
          chosenId = id
        }
      }
      if (!kind) break
      current = nextTime
      if (kind === 'timeout') {
        const entry = timeouts.get(chosenId)
        timeouts.delete(chosenId)
        entry?.fn()
      } else {
        const entry = intervals.get(chosenId)
        if (entry) {
          entry.nextDue = current + entry.every
          entry.fn()
        }
      }
    }
    current = target
  }

  /** 模拟系统休眠：只推进墙上时间，不触发任何 JS 定时器 */
  function jumpWallClock(deltaMs: number) {
    current += deltaMs
  }

  return {
    now: () => current,
    setTimeoutFn,
    clearTimeoutFn,
    setIntervalFn,
    clearIntervalFn,
    advance,
    jumpWallClock,
    pendingTimeouts: () => timeouts.size,
    pendingIntervals: () => intervals.size,
    timeoutScheduleCount: () => timeoutScheduleCount,
  }
}

async function main() {
  const {
    AUTO_LOCK_IDLE_MINUTES,
    AUTO_LOCK_IDLE_MS,
    createIdleLockController,
    createPointerMoveFilter,
    isScreenLocked,
    screenLockReason,
    lockScreen,
    unlockScreen,
    resetScreenLockState,
    startAutoLockMonitor,
    stopAutoLockMonitor,
  } = await import('./screenLock')

  assert.equal(AUTO_LOCK_IDLE_MINUTES, 20)
  assert.equal(AUTO_LOCK_IDLE_MS, 20 * 60 * 1000)

  // 1. 精确 20 分钟无操作后自动锁定；有操作则顺延 20 分钟
  {
    const clock = createFakeClock()
    let locked = false
    let lockCount = 0
    const ctrl = createIdleLockController({
      timeoutMs: AUTO_LOCK_IDLE_MS,
      throttleMs: 1_000,
      checkIntervalMs: 10_000,
      now: clock.now,
      setTimeoutFn: clock.setTimeoutFn,
      clearTimeoutFn: clock.clearTimeoutFn,
      setIntervalFn: clock.setIntervalFn,
      clearIntervalFn: clock.clearIntervalFn,
      isLocked: () => locked,
      onIdleTimeout: () => { locked = true; lockCount++ },
    })

    ctrl.start()
    clock.advance(19 * 60 * 1000 + 59 * 1000)
    assert.equal(locked, false, '未满 20 分钟不应锁定')

    // 19 分 59 秒时操作一次，计时顺延 20 分钟
    assert.equal(ctrl.recordActivity(), true)
    clock.advance(10 * 60 * 1000)
    assert.equal(locked, false, '有操作后未满新的 20 分钟不应锁定')

    clock.advance(10 * 60 * 1000)
    assert.equal(locked, true, '顺延后满 20 分钟无操作必须自动锁定')
    assert.equal(lockCount, 1)

    // 锁定期间再触发活动或时间推进不会重复锁屏
    assert.equal(ctrl.recordActivity(), false)
    clock.advance(30 * 60 * 1000)
    assert.equal(lockCount, 1)

    // 解锁重置后重新开始 20 分钟倒计时
    locked = false
    ctrl.reset()
    clock.advance(19 * 60 * 1000)
    assert.equal(locked, false)
    clock.advance(60 * 1000)
    assert.equal(locked, true, '解锁后再次 20 分钟无操作应重新锁定')
    assert.equal(lockCount, 2)

    ctrl.stop()
    assert.equal(clock.pendingTimeouts(), 0)
    assert.equal(clock.pendingIntervals(), 0)
  }

  // 2. 高频操作节流：1 秒内多次活动不频繁重建定时器，但仍按最新操作时间精确到期
  {
    const clock = createFakeClock()
    let locked = false
    const ctrl = createIdleLockController({
      timeoutMs: AUTO_LOCK_IDLE_MS,
      throttleMs: 1_000,
      checkIntervalMs: 10_000,
      now: clock.now,
      setTimeoutFn: clock.setTimeoutFn,
      clearTimeoutFn: clock.clearTimeoutFn,
      setIntervalFn: clock.setIntervalFn,
      clearIntervalFn: clock.clearIntervalFn,
      isLocked: () => locked,
      onIdleTimeout: () => { locked = true },
    })

    ctrl.start()
    const beforeSchedules = clock.timeoutScheduleCount()
    for (let i = 1; i <= 9; i++) {
      clock.advance(100)
      ctrl.recordActivity()
    }
    assert.equal(clock.timeoutScheduleCount(), beforeSchedules, '节流窗口内不应反复重排 setTimeout')
    assert.equal(ctrl.getLastActivityAt(), clock.now(), '仍需保留最新操作时间戳')

    // 距开始满 20 分钟，但距 900ms 时的最后操作只过了 19m59.1s，不应提前锁
    clock.advance(AUTO_LOCK_IDLE_MS - 900)
    assert.equal(locked, false)
    clock.advance(900)
    assert.equal(locked, true)
    ctrl.stop()
  }

  // 3. 电脑休眠超过 20 分钟唤醒：首次活动先比对墙上时间，必须立即锁屏而非重置计时
  {
    const clock = createFakeClock()
    let locked = false
    const ctrl = createIdleLockController({
      timeoutMs: AUTO_LOCK_IDLE_MS,
      now: clock.now,
      setTimeoutFn: clock.setTimeoutFn,
      clearTimeoutFn: clock.clearTimeoutFn,
      setIntervalFn: clock.setIntervalFn,
      clearIntervalFn: clock.clearIntervalFn,
      isLocked: () => locked,
      onIdleTimeout: () => { locked = true },
    })

    ctrl.start()
    clock.jumpWallClock(25 * 60 * 1000)
    assert.equal(ctrl.recordActivity(), false, '休眠超时后的首次操作应触发锁屏而不是重置计时')
    assert.equal(locked, true)
    ctrl.stop()
  }

  // 4. 系统时间被往回拨：重设基准，之后满 20 分钟仍正常锁屏
  {
    const clock = createFakeClock(10_000_000)
    let locked = false
    const ctrl = createIdleLockController({
      timeoutMs: AUTO_LOCK_IDLE_MS,
      now: clock.now,
      setTimeoutFn: clock.setTimeoutFn,
      clearTimeoutFn: clock.clearTimeoutFn,
      setIntervalFn: clock.setIntervalFn,
      clearIntervalFn: clock.clearIntervalFn,
      isLocked: () => locked,
      onIdleTimeout: () => { locked = true },
    })

    ctrl.start()
    clock.jumpWallClock(-3_600_000)
    assert.equal(ctrl.checkIdle(), false)
    assert.equal(locked, false)
    clock.advance(AUTO_LOCK_IDLE_MS)
    assert.equal(locked, true)
    ctrl.stop()
  }

  // 5. 未登录（canLock = false）时不锁屏
  {
    const clock = createFakeClock()
    let locked = false
    const ctrl = createIdleLockController({
      timeoutMs: AUTO_LOCK_IDLE_MS,
      now: clock.now,
      setTimeoutFn: clock.setTimeoutFn,
      clearTimeoutFn: clock.clearTimeoutFn,
      setIntervalFn: clock.setIntervalFn,
      clearIntervalFn: clock.clearIntervalFn,
      isLocked: () => locked,
      canLock: () => false,
      onIdleTimeout: () => { locked = true },
    })

    ctrl.start()
    clock.advance(AUTO_LOCK_IDLE_MS * 2)
    assert.equal(locked, false)
    ctrl.stop()
  }

  // 6. 指针移动过滤：首次建立基线、静止/1px 抖动不计操作，真实移动计操作
  {
    const filter = createPointerMoveFilter(2)
    assert.equal(filter.shouldRecord(100, 100), false, '首次定位仅建立基线')
    assert.equal(filter.shouldRecord(100, 100), false, '相同坐标不计为操作')
    assert.equal(filter.shouldRecord(101, 100), false, '1px 抖动不计为操作')
    assert.equal(filter.shouldRecord(103, 100), true, '达到阈值计为真实移动')
    filter.reset()
    assert.equal(filter.shouldRecord(103, 100), false, 'reset 后重新建立基线')
  }

  // 7. 单例锁屏服务 + Electron 桥接 + 会话 401 复位
  {
    // 未登录不能锁屏
    assert.equal(lockScreen('manual'), false)
    assert.equal(isScreenLocked.value, false)

    // 登录后可手动锁定并同步 Electron
    session.set('procurement:auth-token', 'tok-1')
    session.set('procurement:auth-user', JSON.stringify({ id: 1, username: 'admin', displayName: '管理员', isActive: true, isSystemAdmin: true }))
    assert.equal(lockScreen('manual'), true)
    assert.equal(isScreenLocked.value, true)
    assert.equal(screenLockReason.value, 'manual')
    assert.deepEqual(lockSyncCalls, [true])

    // 重复锁屏不覆盖已有原因
    assert.equal(lockScreen('idle'), false)
    assert.equal(screenLockReason.value, 'manual')

    unlockScreen()
    assert.equal(isScreenLocked.value, false)
    assert.equal(screenLockReason.value, null)
    assert.deepEqual(lockSyncCalls, [true, false])

    // 挂载主监听、验证 Electron 订阅与 auth:unauthorized 清理
    startAutoLockMonitor()
    assert.ok(resumeHandler, '应注册系统休眠唤醒监听')
    assert.ok(secondaryActivityHandler, '应注册辅助浮窗活动监听')

    // 锁屏状态下收到 auth:unauthorized 应立即复位并通知主进程解锁浮窗状态
    assert.equal(lockScreen('idle'), true)
    assert.equal(screenLockReason.value, 'idle')
    emitWindowEvent('auth:unauthorized')
    assert.equal(isScreenLocked.value, false)
    assert.equal(screenLockReason.value, null)
    assert.deepEqual(lockSyncCalls, [true, false, true, false])

    // 停止监听时正确解绑
    stopAutoLockMonitor()
    assert.equal(resumeUnsubscribed, true)
    assert.equal(secondaryUnsubscribed, true)
    resetScreenLockState()
  }

  console.log('screenLock: 20-minute idle timeout, sleep-wake guard, pointer filter and Electron sync passed')
}

void main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
