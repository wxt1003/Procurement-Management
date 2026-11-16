import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import type { ClientUpdateDownload } from '../electron/remoteConfigContract'

const require = createRequire(path.resolve('package.json'))
const { buildSync, transformSync } = require('esbuild') as typeof import('esbuild')
const updaterCode = buildSync({
  entryPoints: ['electron/clientUpdater.ts'], bundle: true, platform: 'node', format: 'cjs',
  external: ['electron'], write: false,
}).outputFiles[0].text
const mainCode = transformSync(`${fs.readFileSync('electron/main.ts', 'utf8')}
globalThis.setServer = server => { apiServer = server };`, {
  loader: 'ts', format: 'cjs',
  define: { 'import.meta.url': JSON.stringify(pathToFileURL(path.resolve('electron/main.ts')).href) },
}).code

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

function fakeInstaller(fill: number) {
  const parts = [Buffer.from('MZ'), Buffer.alloc(62)]
  let length = 64
  for (const [key, value] of [['ProductName', 'AIO DataCenter'], ['ProductVersion', '9.9.9']]) {
    const name = Buffer.from(`${key}\0`, 'utf16le')
    parts.push(name)
    length += name.length
    const pad = (4 - length % 4) % 4
    parts.push(Buffer.alloc(pad))
    length += pad
    const text = Buffer.from(`${value}\0`, 'utf16le')
    parts.push(text)
    length += text.length
  }
  parts.push(Buffer.alloc(64 * 1024, fill))
  return Buffer.concat(parts)
}

const bytes = fakeInstaller(1)
const replacement = fakeInstaller(2)
const expected = (data: Buffer): ClientUpdateDownload => ({
  version: '9.9.9', size: data.length, sha512: crypto.createHash('sha512').update(data).digest('base64'),
})
const flush = () => new Promise<void>(resolve => setImmediate(resolve))

function createRuntime(root: string) {
  const directory = fs.mkdtempSync(path.join(root, 'runtime-'))
  const handlers = new Map<string, (...args: any[]) => any>()
  const dialogs: Array<{ title: string, message: string }> = []
  const launches: Array<{ file: string, args: string[], child: EventEmitter, unrefs: number }> = []
  let fetcher: () => Promise<Response> = async () => new Response(bytes)
  let spawnFailure: Error | null = null
  let quitCalls = 0
  let downloads = 0
  const requestOptions: Array<RequestInit | undefined> = []
  const module = { exports: {} as any }
  vm.runInNewContext(updaterCode, {
    module, exports: module.exports, Buffer, Error,
    console: { error() {} },
    fetch: (_url: string, init?: RequestInit) => { downloads++; requestOptions.push(init); return fetcher() },
    require: (name: string) => {
      if (name === 'electron') return {
        app: { getPath: () => directory, getVersion: () => '1.0.0' },
        dialog: { showErrorBox: (title: string, message: string) => dialogs.push({ title, message }) },
        ipcMain: { handle: (channel: string, fn: (...args: any[]) => any) => handlers.set(channel, fn) },
      }
      if (name === 'node:child_process') return {
        spawn: (file: string, args: string[]) => {
          if (spawnFailure) throw spawnFailure
          const child = new EventEmitter()
          const launch = { file, args, child, unrefs: 0 }
          Object.assign(child, { unref: () => { launch.unrefs++ } })
          launches.push(launch)
          return child
        },
      }
      return require(name)
    },
  })
  module.exports.registerClientUpdateIpc({
    getMainWindow: () => null, isHost: () => false,
    getRemoteApiBaseUrl: () => 'http://test.invalid', quit: () => { quitCalls++ },
    getConnectionPassword: () => 'UpdateConnection2026!',
  })
  return {
    directory, dialogs, launches, requestOptions,
    setFetcher: (fn: () => Promise<Response>) => { fetcher = fn },
    setSpawnFailure: (error: Error) => { spawnFailure = error },
    download: (pkg = expected(bytes)) => handlers.get('client-update:download')!({}, pkg) as Promise<void>,
    install: () => handlers.get('client-update:install-downloaded')!({}, '9.9.9'),
    launch: () => module.exports.launchPendingInstaller() as Promise<void>,
    get downloads() { return downloads },
    get quitCalls() { return quitCalls },
  }
}

function createShutdown() {
  const listeners = new Map<string, (...args: any[]) => void>()
  const start = deferred<void>()
  let launches = 0
  let quits = 0
  const module = { exports: {} }
  const context: Record<string, any> = {
    module, exports: module.exports,
    process: { env: {}, platform: 'win32' },
    console: { error() {} },
    require: (name: string) => {
      if (name === 'electron') return {
        app: {
          on: (event: string, callback: (...args: any[]) => void) => listeners.set(event, callback),
          whenReady: () => new Promise(() => {}),
          quit: () => { quits++ },
        },
        Menu: { setApplicationMenu() {} },
      }
      if (name === './clientUpdater') return { launchPendingInstaller: () => { launches++; return start.promise } }
      if (name.startsWith('.')) return {}
      return require(name)
    },
  }
  vm.runInNewContext(mainCode, context)
  let prevented = 0
  return {
    setServer: context.setServer as (server: { close: () => Promise<void> }) => void,
    beforeQuit: () => listeners.get('before-quit')!({ preventDefault: () => { prevented++ } }),
    start,
    get launches() { return launches }, get quits() { return quits }, get prevented() { return prevented },
  }
}

async function main() {
  fs.mkdirSync('.tmp', { recursive: true })
  const root = fs.mkdtempSync(path.resolve('.tmp/client-updater-runtime-'))
  try {
    const runtime = createRuntime(root)
    const response = deferred<Response>()
    runtime.setFetcher(() => response.promise)
    const first = runtime.download()
    const duplicate = runtime.download()
    assert.equal(runtime.downloads, 1, '同一安装包的并发调用只能发起一次下载')
    assert.equal((runtime.requestOptions[0]?.headers as Record<string, string>)['X-Connection-Password'], 'UpdateConnection2026!')
    assert.equal(runtime.requestOptions[0]?.redirect, 'error', '连接凭据不能跟随重定向到其他服务器')
    response.resolve(new Response(bytes))
    await Promise.all([first, duplicate])
    await runtime.download()
    assert.equal(runtime.downloads, 1, '已校验的同一安装包应复用')
    runtime.setFetcher(async () => new Response(replacement))
    await runtime.download(expected(replacement))
    assert.equal(runtime.downloads, 2, '同版本换包后不能复用旧校验值的缓存')

    const serialized = createRuntime(root)
    const oldResponse = deferred<Response>()
    serialized.setFetcher(() => serialized.downloads === 1 ? oldResponse.promise : Promise.resolve(new Response(replacement)))
    const older = serialized.download()
    const newer = serialized.download(expected(replacement))
    assert.equal(serialized.downloads, 1, '不同安装包必须等待当前下载结束')
    oldResponse.resolve(new Response(bytes))
    await Promise.all([older, newer])
    assert.equal(serialized.downloads, 2)
    assert.ok(fs.readFileSync(path.join(serialized.directory, 'aio-datacenter-update/AIO DataCenter-9.9.9-Setup.exe')).equals(replacement))

    const failed = createRuntime(root)
    const failure = deferred<Response>()
    failed.setFetcher(() => failure.promise)
    const attempts = [failed.download(), failed.download()]
    assert.equal(failed.downloads, 1)
    failure.reject(new Error('connection reset'))
    const results = await Promise.allSettled(attempts)
    assert.ok(results.every(result => result.status === 'rejected' && /connection reset/.test(result.reason.message)), '同一下载失败应通知所有调用者')
    failed.setFetcher(async () => new Response(bytes))
    await failed.download()
    assert.equal(failed.downloads, 2, '下载失败必须释放锁以允许重试')

    const corrupt = createRuntime(root)
    corrupt.setFetcher(async () => new Response(replacement))
    await assert.rejects(corrupt.download(), /校验不通过/)
    corrupt.setFetcher(async () => new Response(bytes))
    await corrupt.download()
    assert.equal(corrupt.downloads, 2)

    runtime.install()
    assert.equal(runtime.quitCalls, 1)
    let finished = false
    const launching = runtime.launch().then(() => { finished = true })
    await flush()
    assert.equal(finished, false, '必须等待操作系统报告安装程序的启动结果')
    const child = runtime.launches[0].child
    assert.equal(child.listenerCount('error'), 1)
    child.emit('error', Object.assign(new Error('execution blocked'), { code: 'EACCES' }))
    await launching
    assert.equal(runtime.dialogs.length, 1)
    assert.match(runtime.dialogs[0].message, /execution blocked/)
    assert.ok(runtime.dialogs[0].message.includes(runtime.launches[0].file), '错误提示应给出手动安装的文件路径')
    const logPath = path.join(runtime.directory, 'client-updates/update.log')
    const log = JSON.parse(fs.readFileSync(logPath, 'utf8').trim())
    assert.equal(log.code, 'EACCES')
    assert.equal(log.file, runtime.launches[0].file)
    assert.equal(runtime.launches[0].unrefs, 0)
    await runtime.launch()
    assert.equal(runtime.launches.length, 1, '重复退出不能重复启动安装程序')

    const success = createRuntime(root)
    await success.download()
    success.install()
    const started = success.launch()
    success.launches[0].child.emit('spawn')
    await started
    assert.equal(success.launches[0].unrefs, 1)
    assert.equal(success.dialogs.length, 0)

    const synchronous = createRuntime(root)
    await synchronous.download()
    synchronous.install()
    synchronous.setSpawnFailure(new Error('invalid executable'))
    await synchronous.launch()
    assert.match(synchronous.dialogs[0].message, /invalid executable/)

    const remote = createShutdown()
    remote.beforeQuit()
    remote.beforeQuit()
    await flush()
    assert.equal(remote.launches, 1)
    assert.equal(remote.quits, 0, '客户端不能在安装启动结果返回前退出')
    remote.start.resolve()
    await flush()
    assert.equal(remote.quits, 1)
    remote.beforeQuit()
    assert.equal(remote.prevented, 2, '清理完成后的真正退出应放行')

    const host = createShutdown()
    const backup = deferred<void>()
    let closes = 0
    host.setServer({ close: () => { closes++; return backup.promise } })
    host.beforeQuit()
    host.beforeQuit()
    assert.equal(closes, 1, '关服备份只能执行一次')
    assert.equal(host.launches, 0, '关服备份结束前不能启动安装程序')
    backup.resolve()
    await flush()
    assert.equal(host.launches, 1)
    assert.equal(host.quits, 0)
    host.start.resolve()
    await flush()
    assert.equal(host.quits, 1)
    console.log('✓ 更新主进程：并发下载、失败重试、启动错误日志、关服与退出顺序通过')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
