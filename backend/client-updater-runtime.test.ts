import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import type { VpsReleaseInfo } from '../electron/remoteConfigContract'

const require = createRequire(path.resolve('package.json'))
const { buildSync, transformSync } = require('esbuild') as typeof import('esbuild')

const updaterCode = buildSync({
  entryPoints: ['electron/clientUpdater.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['electron'],
  write: false,
}).outputFiles[0].text

const mainCode = transformSync(
  `${fs.readFileSync('electron/main.ts', 'utf8')}
globalThis.setServer = server => { apiServer = server };`,
  {
    loader: 'ts',
    format: 'cjs',
    define: { 'import.meta.url': JSON.stringify(pathToFileURL(path.resolve('electron/main.ts')).href) },
  },
).code

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

function fakeInstaller(version: string, fill: number) {
  const parts = [Buffer.from('MZ'), Buffer.alloc(62)]
  let length = 64
  for (const [key, value] of [['ProductName', 'AIO DataCenter'], ['ProductVersion', version]]) {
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

const keyPair = crypto.generateKeyPairSync('ed25519')
const publicKeyPem = keyPair.publicKey.export({ type: 'spki', format: 'pem' }).toString()

function signRelease(version: string, size: number, sha512: string, privateKey = keyPair.privateKey) {
  const payload = Buffer.from(`AIO-UPDATE-V1\n${version}\n${size}\n${sha512}`, 'utf8')
  return crypto.sign(null, payload, privateKey).toString('base64')
}

function makeRelease(version: string, data: Buffer, overrides: Partial<VpsReleaseInfo> = {}): VpsReleaseInfo {
  const sha512 = crypto.createHash('sha512').update(data).digest('base64')
  return {
    version,
    channel: 'stable',
    platform: 'win-x64',
    fileName: `AIO DataCenter-Windows-${version}-Setup.exe`,
    size: data.length,
    sha512,
    signature: signRelease(version, data.length, sha512),
    releaseNotes: 'test release notes',
    forceUpdate: false,
    minSupportedVersion: null,
    publishedAt: '2026-12-01T00:00:00Z',
    downloadPath: `/api/v1/releases/${version}/download`,
    ...overrides,
  }
}

const bytes = fakeInstaller('9.9.9', 1)
const replacement = fakeInstaller('9.9.9', 2)
const flush = () => new Promise<void>(resolve => setImmediate(resolve))

function createRuntime(root: string, opts: { isHost?: boolean, currentVersion?: string } = {}) {
  const directory = fs.mkdtempSync(path.join(root, 'runtime-'))
  const handlers = new Map<string, (...args: any[]) => any>()
  const dialogs: Array<{ title: string, message: string }> = []
  const launches: Array<{ file: string, args: string[], child: EventEmitter, unrefs: number }> = []
  let fetcher: (url: string, init?: RequestInit) => Promise<Response> = async () => new Response(bytes)
  let spawnFailure: Error | null = null
  let quitCalls = 0
  const calls: Array<{ url: string, init?: RequestInit }> = []
  const module = { exports: {} as any }

  vm.runInNewContext(updaterCode, {
    module,
    exports: module.exports,
    process: { env: {} },
    Buffer,
    Error,
    URL,
    URLSearchParams,
    AbortController,
    AbortSignal,
    setTimeout,
    clearTimeout,
    console: { error() {} },
    fetch: (url: string, init?: RequestInit) => {
      calls.push({ url, init })
      return fetcher(url, init)
    },
    require: (name: string) => {
      if (name === 'electron') {
        return {
          app: {
            getPath: () => directory,
            getVersion: () => opts.currentVersion ?? '1.0.0',
          },
          dialog: { showErrorBox: (title: string, message: string) => dialogs.push({ title, message }) },
          ipcMain: { handle: (channel: string, fn: (...args: any[]) => any) => handlers.set(channel, fn) },
        }
      }
      if (name === 'node:child_process') {
        return {
          spawn: (file: string, args: string[]) => {
            if (spawnFailure) throw spawnFailure
            const child = new EventEmitter()
            const launch = { file, args, child, unrefs: 0 }
            Object.assign(child, { unref: () => { launch.unrefs++ } })
            launches.push(launch)
            return child
          },
        }
      }
      return require(name)
    },
  })

  module.exports.registerClientUpdateIpc({
    getMainWindow: () => null,
    isHost: () => opts.isHost ?? false,
    getRemoteApiBaseUrl: () => 'http://127.0.0.1:31230',
    getConnectionPassword: () => 'UpdateConnection2026!',
    getUpdateServerUrl: () => 'https://update.test.invalid/updater',
    getUpdateClientKey: () => 'TestClientKey_2026',
    getEd25519PublicKey: () => publicKeyPem,
    quit: () => { quitCalls++ },
    disableExitWindow: true,
  })

  return {
    directory,
    dialogs,
    launches,
    calls,
    setFetcher: (fn: (url: string, init?: RequestInit) => Promise<Response>) => { fetcher = fn },
    setSpawnFailure: (error: Error) => { spawnFailure = error },
    check: (req?: unknown) => handlers.get('client-update:check')!({}, req),
    download: (release = makeRelease('9.9.9', bytes)) => handlers.get('client-update:download')!({}, release) as Promise<void>,
    install: (version = '9.9.9') => handlers.get('client-update:install-downloaded')!({}, version),
    clearAttempt: () => handlers.get('client-update:clear-attempt')!({}),
    prepareExit: () => module.exports.prepareHostExitUpdate() as Promise<void>,
    launch: () => module.exports.launchPendingInstaller() as Promise<void>,
    get downloads() { return calls.filter(c => c.url.includes('/download')).length },
    get quitCalls() { return quitCalls },
  }
}

function createShutdown() {
  const listeners = new Map<string, (...args: any[]) => void>()
  const exitPrepare = deferred<void>()
  const start = deferred<void>()
  const order: string[] = []
  let launches = 0
  let exitPrepares = 0
  let quits = 0
  const module = { exports: {} }
  const context: Record<string, any> = {
    module,
    exports: module.exports,
    process: { env: {}, platform: 'win32' },
    console: { error() {} },
    require: (name: string) => {
      if (name === 'electron') {
        return {
          app: {
            isPackaged: false,
            setAppUserModelId() {},
            on: (event: string, callback: (...args: any[]) => void) => listeners.set(event, callback),
            whenReady: () => new Promise(() => {}),
            quit: () => { order.push('quit'); quits++ },
          },
          Menu: { setApplicationMenu() {} },
        }
      }
      if (name === './clientUpdater') {
        return {
          prepareHostExitUpdate: () => { order.push('prepareExit'); exitPrepares++; return exitPrepare.promise },
          launchPendingInstaller: () => { order.push('launch'); launches++; return start.promise },
        }
      }
      if (name.startsWith('.')) return {}
      return require(name)
    },
  }
  vm.runInNewContext(mainCode, context)
  let prevented = 0
  return {
    setServer: context.setServer as (server: { close: () => Promise<void> }) => void,
    beforeQuit: () => listeners.get('before-quit')!({ preventDefault: () => { prevented++ } }),
    exitPrepare,
    start,
    order,
    get launches() { return launches },
    get exitPrepares() { return exitPrepares },
    get quits() { return quits },
    get prevented() { return prevented },
  }
}

async function main() {
  fs.mkdirSync('.tmp', { recursive: true })
  const root = fs.mkdtempSync(path.resolve('.tmp/client-updater-runtime-'))
  try {
    // 1. 并发下载合并、X-Update-Key、redirect=error、缓存复用与换包不复用
    const runtime = createRuntime(root, { isHost: false })
    const response = deferred<Response>()
    runtime.setFetcher(() => response.promise)
    const rel1 = makeRelease('9.9.9', bytes)
    const first = runtime.download(rel1)
    const duplicate = runtime.download(rel1)
    assert.equal(runtime.downloads, 1, '同一安装包的并发调用只能发起一次下载')
    assert.equal((runtime.calls[0]?.init?.headers as Record<string, string>)['X-Update-Key'], 'TestClientKey_2026')
    assert.equal(runtime.calls[0]?.init?.redirect, 'error', '更新密钥不能跟随重定向泄漏到其他服务器')
    response.resolve(new Response(bytes))
    await Promise.all([first, duplicate])
    await runtime.download(rel1)
    assert.equal(runtime.downloads, 1, '已校验的同一安装包应复用')
    const rel2 = makeRelease('9.9.9', replacement)
    runtime.setFetcher(async () => new Response(replacement))
    await runtime.download(rel2)
    assert.equal(runtime.downloads, 2, '同版本换包后不能复用旧校验值的缓存')

    // 2. Ed25519 篡改签名必须在发起网络下载前即刻拒绝
    const tampered = createRuntime(root, { isHost: true })
    const badRel = makeRelease('9.9.9', bytes, {
      signature: signRelease('9.9.9', bytes.length, 'tampered-hash'),
    })
    await assert.rejects(tampered.download(badRel), /数字签名校验失败/)
    assert.equal(tampered.downloads, 0, '签名无效时绝不能发起下载')

    // 3. HTTP Range 断点续传验证
    const resumed = createRuntime(root, { isHost: true })
    const relResume = makeRelease('9.9.9', bytes)
    const tempDir = path.join(resumed.directory, 'aio-datacenter-update')
    fs.mkdirSync(tempDir, { recursive: true })
    const split = 8192
    const tempFile = path.join(tempDir, 'AIO DataCenter-9.9.9-Setup.exe.downloading')
    fs.writeFileSync(tempFile, bytes.subarray(0, split))
    fs.writeFileSync(
      path.join(tempDir, 'AIO DataCenter-9.9.9-Setup.exe.part.json'),
      JSON.stringify({ version: '9.9.9', size: bytes.length, sha512: relResume.sha512 }),
    )
    resumed.setFetcher(async (_url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>
      assert.equal(headers.Range, `bytes=${split}-`, '存在有效分片时应发送 Range 续传请求')
      return new Response(bytes.subarray(split), {
        status: 206,
        headers: { 'Content-Range': `bytes ${split}-${bytes.length - 1}/${bytes.length}` },
      })
    })
    await resumed.download(relResume)
    assert.ok(fs.readFileSync(path.join(tempDir, 'AIO DataCenter-9.9.9-Setup.exe')).equals(bytes), '续传拼接后的安装包必须字节一致')

    // 4. 下载损坏校验拒绝 + 允许重试
    const corrupt = createRuntime(root, { isHost: false })
    corrupt.setFetcher(async () => new Response(replacement))
    await assert.rejects(corrupt.download(rel1), /校验不通过/)
    corrupt.setFetcher(async () => new Response(bytes))
    await corrupt.download(rel1)
    assert.equal(corrupt.downloads, 2)

    // 5. 主机 check 与远程客户端精确版本 check（含撤回 410 与超前主机）
    const hostCheck = createRuntime(root, { isHost: true, currentVersion: '0.4.38' })
    const relHost = makeRelease('0.4.39', fakeInstaller('0.4.39', 3), { forceUpdate: true })
    hostCheck.setFetcher(async url => {
      assert.ok(url.includes('/api/v1/releases/latest?'), '主机应查询 latest 接口')
      return new Response(JSON.stringify({
        ok: true,
        data: { hasUpdate: true, forceUpdate: true, installOnExit: true, latest: relHost },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    })
    const hostResult = await hostCheck.check()
    assert.equal(hostResult.role, 'host')
    assert.equal(hostResult.hasUpdate, true)
    assert.equal(hostResult.forceUpdate, true)
    assert.equal(hostResult.installOnExit, true)

    const remoteCheck = createRuntime(root, { isHost: false, currentVersion: '0.4.38' })
    remoteCheck.setFetcher(async url => {
      assert.ok(url.includes('/api/v1/releases/0.4.39?'), '远程客户端应按主机精确版本查询')
      return new Response(JSON.stringify({ ok: false, error: { code: 'RELEASE_YANKED', message: '已撤回' } }), { status: 410 })
    })
    const yankedResult = await remoteCheck.check({ hostVersion: '0.4.39' })
    assert.equal(yankedResult.yanked, true)
    assert.equal(yankedResult.release, null)
    const aheadResult = await remoteCheck.check({ hostVersion: '0.4.37' })
    assert.equal(aheadResult.aheadOfHost, true)
    assert.equal(aheadResult.hasUpdate, false)

    // 6. 主机正常退出自动检测并静默安装（传 /S --updated，不带 --force-run，避免下班关机又弹窗）
    const hostExit = createRuntime(root, { isHost: true, currentVersion: '0.4.38' })
    const exitBytes = fakeInstaller('0.4.39', 5)
    const exitRel = makeRelease('0.4.39', exitBytes)
    hostExit.setFetcher(async url => {
      if (url.includes('/releases/latest')) {
        return new Response(JSON.stringify({
          ok: true,
          data: { hasUpdate: true, forceUpdate: false, installOnExit: true, latest: exitRel },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return new Response(exitBytes, { status: 200 })
    })
    await hostExit.prepareExit()
    const exitLaunch = hostExit.launch()
    await flush()
    assert.equal(hostExit.launches.length, 1, '主机退出检测到新版本后应自动拉起安装程序')
    assert.deepEqual(Array.from(hostExit.launches[0].args), ['/S', '--updated'], '正常退出静默升级不应附带 --force-run')
    hostExit.launches[0].child.emit('spawn')
    await exitLaunch

    // 防死循环：同一版本刚尝试过且重启后仍是旧版，不再自动触发退出安装
    await hostExit.prepareExit()
    await hostExit.launch()
    assert.equal(hostExit.launches.length, 1, '同版本上次安装未生效时不能无限循环触发退出安装')

    // 7. 主动点击立即升级：传 /S --updated --force-run，并处理启动失败错误框与日志
    runtime.install('9.9.9')
    assert.equal(runtime.quitCalls, 1)
    let finished = false
    const launching = runtime.launch().then(() => { finished = true })
    await flush()
    assert.equal(finished, false, '必须等待操作系统报告安装程序的启动结果')
    assert.deepEqual(Array.from(runtime.launches[0].args), ['/S', '--updated', '--force-run'])
    const child = runtime.launches[0].child
    child.emit('error', Object.assign(new Error('execution blocked'), { code: 'EACCES' }))
    await launching
    assert.equal(runtime.dialogs.length, 1)
    assert.match(runtime.dialogs[0].message, /execution blocked/)
    const logPath = path.join(runtime.directory, 'client-updates/update.log')
    const log = JSON.parse(fs.readFileSync(logPath, 'utf8').trim())
    assert.equal(log.code, 'EACCES')

    // 8. main.ts before-quit 严格顺序：apiServer.close() -> prepareHostExitUpdate() -> launchPendingInstaller() -> app.quit()
    const hostShutdown = createShutdown()
    const backup = deferred<void>()
    let closes = 0
    hostShutdown.setServer({
      close: () => {
        hostShutdown.order.push('close')
        closes++
        return backup.promise
      },
    })
    hostShutdown.beforeQuit()
    hostShutdown.beforeQuit()
    assert.equal(closes, 1, '关服备份只能执行一次')
    assert.equal(hostShutdown.exitPrepares, 0, '关服备份结束前不能开始退出更新')
    assert.equal(hostShutdown.launches, 0, '关服备份结束前不能启动安装程序')
    backup.resolve()
    await flush()
    assert.equal(hostShutdown.exitPrepares, 1)
    assert.equal(hostShutdown.launches, 0, '退出更新准备结束前不能启动安装程序')
    hostShutdown.exitPrepare.resolve()
    await flush()
    assert.equal(hostShutdown.launches, 1)
    assert.equal(hostShutdown.quits, 0)
    hostShutdown.start.resolve()
    await flush()
    assert.equal(hostShutdown.quits, 1)
    assert.deepEqual(hostShutdown.order, ['close', 'prepareExit', 'launch', 'quit'])

    console.log('✓ VPS 更新主进程：Ed25519 验签、Range 断点续传、主机退出升级、关服与退出顺序全部通过')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
