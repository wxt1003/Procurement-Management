import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import { computed, reactive, ref, watch } from 'vue'
import type { VpsReleaseInfo } from '../../../electron/remoteConfigContract'

const { transformSync } = createRequire(path.resolve('package.json'))('esbuild') as typeof import('esbuild')
const source = fs.readFileSync('src/components/layout/ClientUpdateNotice.vue', 'utf8')
  .match(/<script setup lang="ts">([\s\S]*?)<\/script>/)![1]
const code = transformSync(
  `${source}\nglobalThis.harness = { check, retry, install, postpone, dismissForLater, visible, countdown, shouldAutoCountdown };`,
  { loader: 'ts', format: 'cjs' },
).code

const sampleRelease: VpsReleaseInfo = {
  version: '9.9.9',
  channel: 'stable',
  platform: 'win-x64',
  fileName: 'AIO DataCenter-Windows-9.9.9-Setup.exe',
  size: 1024 * 1024,
  sha512: 'test-sha512',
  signature: 'test-sig',
  releaseNotes: '1. 测试更新说明',
  forceUpdate: false,
  minSupportedVersion: null,
  publishedAt: '2026-12-01T00:00:00Z',
  downloadPath: '/api/v1/releases/9.9.9/download',
}

function createHarness(opts: { isRemote: boolean, routePath?: string, serverVersion?: string }) {
  const state = reactive({
    phase: 'idle',
    role: opts.isRemote ? 'remote' : 'host',
    currentVersion: '1.0.0',
    hostVersion: opts.serverVersion ?? '',
    hasUpdate: false,
    forceUpdate: false,
    installOnExit: false,
    aheadOfHost: false,
    yanked: false,
    previousAttemptFailed: false,
    release: null as VpsReleaseInfo | null,
    downloaded: false,
    received: 0,
    total: 0,
    speedBytesPerSec: 0,
    resumed: false,
    errorText: '',
    checkedAt: '',
  })
  const serverStatus = reactive({
    isRemote: opts.isRemote,
    serverVersion: opts.serverVersion ?? '',
  })
  const route = reactive({
    path: opts.routePath ?? '/analytics',
    meta: { public: opts.routePath === '/login' },
  })

  const checkCalls: unknown[] = []
  let retryCalls = 0
  let installCalls = 0
  const mounts: Array<() => void> = []
  const intervals = new Map<number, { cb: () => void, ms: number }>()
  let timerId = 0

  const context: Record<string, any> = {
    module: { exports: {} },
    window: {
      setInterval: (cb: () => void, ms: number) => { intervals.set(++timerId, { cb, ms }); return timerId },
      clearInterval: (id: number) => intervals.delete(id),
      setTimeout: (cb: () => void, ms: number) => { intervals.set(++timerId, { cb, ms }); return timerId },
      clearTimeout: (id: number) => intervals.delete(id),
    },
    require: (name: string) => {
      if (name === 'vue') {
        return {
          computed,
          ref,
          watch,
          onMounted: (cb: () => void) => mounts.push(cb),
          onBeforeUnmount: () => {},
        }
      }
      if (name === 'vue-router') {
        return { useRoute: () => route }
      }
      if (name.endsWith('/serverStatus')) return { serverStatus }
      if (name.endsWith('/clientUpdateService')) {
        return {
          appUpdateState: state,
          canAutoUpdate: () => true,
          compareVersions: (a: string, b: string) => (a === b ? 0 : a > b ? 1 : -1),
          formatBytes: (n: number) => `${n} B`,
          formatSpeed: (n: number) => (n ? `${n} B/s` : ''),
          runUpdateCheck: async (req: unknown) => { checkCalls.push(req); return null },
          cancelAppUpdateDownload: async () => {},
          retryUpdateFlow: async () => { retryCalls++ },
          triggerInstallReadyUpdate: async () => { installCalls++ },
        }
      }
      throw new Error(`Unexpected import: ${name}`)
    },
  }
  vm.runInNewContext(code, context)
  return {
    state,
    serverStatus,
    route,
    checkCalls,
    mounts,
    intervals,
    get retryCalls() { return retryCalls },
    get installCalls() { return installCalls },
    api: context.harness as {
      check: () => Promise<void>
      retry: () => Promise<void>
      install: () => Promise<void>
      postpone: () => void
      dismissForLater: () => void
      visible: { value: boolean }
      countdown: { value: number }
      shouldAutoCountdown: { value: boolean }
    },
  }
}

const flush = () => new Promise<void>(resolve => setImmediate(resolve))

async function main() {
  // 1. 远程客户端：启动在登录页时按主机版本自动检查一次、不注册定时轮询；就绪后自动启动 15 秒倒计时，可推迟
  const remote = createHarness({ isRemote: true, routePath: '/login', serverVersion: '9.9.9' })
  remote.mounts[0]()
  assert.equal(remote.checkCalls.length, 1, '启动时应自动检查一次')
  assert.equal(remote.intervals.size, 0, '使用期间绝不能注册定时轮询')
  remote.state.hasUpdate = true
  remote.state.forceUpdate = true
  remote.state.release = sampleRelease
  remote.state.phase = 'ready'
  await flush()
  assert.equal(remote.api.visible.value, true)
  assert.equal(remote.api.shouldAutoCountdown.value, true)
  assert.equal(remote.api.countdown.value, 15, '远程客户端就绪后应启动 15 秒自动安装倒计时')
  remote.api.postpone()
  assert.equal(remote.api.countdown.value, 0, '点稍后应暂停倒计时')

  // 1.5 远程客户端进入工作台后，即便服务端版本号变化也不在工作台内主动触发检查
  const remoteWork = createHarness({ isRemote: true, routePath: '/analytics', serverVersion: '1.0.0' })
  remoteWork.mounts[0]()
  assert.equal(remoteWork.checkCalls.length, 0)
  remoteWork.serverStatus.serverVersion = '9.9.9'
  await flush()
  assert.equal(remoteWork.checkCalls.length, 0, '使用过程中不主动检测新版本')

  // 2. 主机普通更新：启动时检测一次且不注册定时轮询；下载期间静默不打扰；就绪后柔和提示且不自动倒计时，点“稍后再说”后关闭提示
  const hostNormal = createHarness({ isRemote: false, routePath: '/login' })
  hostNormal.mounts[0]()
  assert.equal(hostNormal.checkCalls.length, 1, '主机启动时应自动检测一次版本')
  assert.equal(hostNormal.intervals.size, 0, '主机使用期间绝不能注册定时轮询')
  hostNormal.state.hasUpdate = true
  hostNormal.state.forceUpdate = false
  hostNormal.state.release = sampleRelease
  hostNormal.state.phase = 'downloading'
  await flush()
  assert.equal(hostNormal.api.visible.value, false, '主机普通更新后台下载时不应弹出打扰')
  hostNormal.state.phase = 'ready'
  await flush()
  assert.equal(hostNormal.api.visible.value, true, '主机下载就绪后应柔和提示')
  assert.equal(hostNormal.api.shouldAutoCountdown.value, false, '主机普通更新绝不能自动倒计时强退')
  hostNormal.api.dismissForLater()
  assert.equal(hostNormal.api.visible.value, false, '点稍后再说后应隐藏本版本提示')

  // 3. 主机强制更新：工作台内不强杀（不自动倒计时），登录页启动检测命中时才自动倒计时
  const hostForceWork = createHarness({ isRemote: false, routePath: '/analytics' })
  hostForceWork.state.hasUpdate = true
  hostForceWork.state.forceUpdate = true
  hostForceWork.state.release = { ...sampleRelease, forceUpdate: true }
  hostForceWork.state.phase = 'ready'
  await flush()
  assert.equal(hostForceWork.api.visible.value, true)
  assert.equal(hostForceWork.api.shouldAutoCountdown.value, false, '已登录工作台的主机不自动倒计时强杀')

  const hostForceLogin = createHarness({ isRemote: false, routePath: '/login' })
  hostForceLogin.state.hasUpdate = true
  hostForceLogin.state.forceUpdate = true
  hostForceLogin.state.release = { ...sampleRelease, forceUpdate: true }
  hostForceLogin.state.phase = 'ready'
  await flush()
  assert.equal(hostForceLogin.api.shouldAutoCountdown.value, true, '登录页遇到强制升级应自动倒计时安装')
  assert.equal(hostForceLogin.api.countdown.value, 15)

  await hostForceLogin.api.retry()
  assert.equal(hostForceLogin.retryCalls, 1)

  console.log('✓ 更新提示组件：仅启动时检测、禁止使用期间轮询、强制与普通更新边界通过')
}

main().catch(error => { console.error(error); process.exitCode = 1 })
