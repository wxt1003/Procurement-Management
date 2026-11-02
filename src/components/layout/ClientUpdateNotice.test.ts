import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import { computed, ref } from 'vue'
import type { ClientUpdateDownload } from '../../../electron/remoteConfigContract'

// 运行真实 SFC 脚本，仅替换服务和生命周期，不需要启动浏览器或安装程序。
const { transformSync } = createRequire(path.resolve('package.json'))('esbuild') as typeof import('esbuild')
const source = fs.readFileSync('src/components/layout/ClientUpdateNotice.vue', 'utf8')
  .match(/<script setup lang="ts">([\s\S]*?)<\/script>/)![1]
const code = transformSync(`${source}\nglobalThis.harness = {check, retry, phase, errorText};`, {
  loader: 'ts', format: 'cjs',
}).code

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

const pkg: ClientUpdateDownload = { version: '9.9.9', sha512: 'test-hash', size: 100 }
const info = { serverVersion: pkg.version, package: pkg }

function createHarness() {
  const requests: ReturnType<typeof deferred<typeof info>>[] = []
  const downloads: ReturnType<typeof deferred<void>>[] = []
  const mounts: Array<() => void> = []
  const watchers: Array<(version: string) => void> = []
  const intervals = new Map<number, number>()
  let timerId = 0
  const storage = new Map<string, string>()
  const context: Record<string, any> = {
    module: { exports: {} },
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
    window: {
      setInterval: (_callback: () => void, ms: number) => { intervals.set(++timerId, ms); return timerId },
      clearInterval: (id: number) => intervals.delete(id),
    },
    require: (name: string) => {
      if (name === 'vue') return {
        computed, ref,
        onMounted: (callback: () => void) => mounts.push(callback),
        onBeforeUnmount: () => {},
        watch: (_getter: () => string, callback: (version: string) => void) => watchers.push(callback),
      }
      if (name.endsWith('package.json')) return { version: '1.0.0' }
      if (name.endsWith('/serverStatus')) return { serverStatus: { isRemote: true } }
      if (name.endsWith('/clientUpdateService')) return {
        canAutoUpdate: () => true,
        compareVersions: () => 1,
        getClientUpdateInfo: () => { const request = deferred<typeof info>(); requests.push(request); return request.promise },
        downloadClientUpdate: () => { const download = deferred<void>(); downloads.push(download); return download.promise },
        onClientUpdateProgress: () => () => {},
      }
      if (name.endsWith('/errors')) return { errMsg: (error: Error) => error.message }
      throw new Error(`Unexpected import: ${name}`)
    },
  }
  vm.runInNewContext(code, context)
  return { requests, downloads, mounts, watchers, intervals, api: context.harness as {
    check: () => Promise<void>, retry: () => void,
    phase: { value: string }, errorText: { value: string },
  } }
}

const flush = () => new Promise<void>(resolve => setImmediate(resolve))

async function main() {
  const first = createHarness()
  first.mounts[0]()
  first.watchers[0](pkg.version)
  const checking = first.api.check()
  assert.equal(first.requests.length, 1, '挂载、版本变化、轮询只能发起一次检查')
  first.requests[0].resolve(info)
  await flush()
  assert.equal(first.downloads.length, 1)
  assert.equal(first.api.check(), checking, '下载未完成时仍应共用同一个检查结果')
  first.downloads[0].resolve()
  await checking
  assert.equal(first.api.phase.value, 'ready')
  assert.equal([...first.intervals.values()].filter(ms => ms === 1000).length, 1, '只启动一次安装倒计时')
  await first.api.check()
  assert.equal(first.requests.length, 1, '等待安装时不能重新下载')

  const failedCheck = createHarness()
  const unavailable = failedCheck.api.check()
  failedCheck.requests[0].reject(new Error('offline'))
  await unavailable
  const recovered = failedCheck.api.check()
  assert.equal(failedCheck.requests.length, 2, '检查失败后必须释放锁，允许重试')
  failedCheck.requests[1].resolve({ ...info, serverVersion: '1.0.0' })
  await recovered
  assert.equal(failedCheck.downloads.length, 0)

  const failedDownload = createHarness()
  const downloading = failedDownload.api.check()
  failedDownload.requests[0].resolve(info)
  await flush()
  failedDownload.downloads[0].reject(new Error('download failed'))
  await downloading
  assert.equal(failedDownload.api.phase.value, 'error')
  assert.equal(failedDownload.api.errorText.value, 'download failed')
  assert.equal(failedDownload.intervals.size, 0, '下载失败不能留下安装倒计时')
  failedDownload.api.retry()
  assert.equal(failedDownload.requests.length, 2, '下载失败后重试能够重新检查')
  failedDownload.requests[1].resolve(info)
  await flush()
  assert.equal(failedDownload.downloads.length, 2)
  const retried = failedDownload.api.check()
  failedDownload.downloads[1].resolve()
  await retried
  assert.equal(failedDownload.api.phase.value, 'ready')
  console.log('✓ 更新组件：检查合并、单次倒计时、失败后重试通过')
}

main().catch(error => { console.error(error); process.exitCode = 1 })
