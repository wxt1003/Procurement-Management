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

function createRuntime(
  root: string,
  opts: { isHost?: boolean, currentVersion?: string, directory?: string, pid?: number, alivePids?: Set<number> } = {},
) {
  const directory = opts.directory ?? fs.mkdtempSync(path.join(root, 'runtime-'))
  const handlers = new Map<string, (...args: any[]) => any>()
  const dialogs: Array<{ title: string, message: string }> = []
  const launches: Array<{ file: string, args: string[], child: EventEmitter, unrefs: number }> = []
  let fetcher: (url: string, init?: RequestInit) => Promise<Response> = async () => new Response(bytes)
  let spawnFailure: Error | null = null
  let quitCalls = 0
  const calls: Array<{ url: string, init?: RequestInit }> = []
  const module = { exports: {} as any }
  const mockProcess: Record<string, any> = { env: {} }
  if (typeof opts.pid === 'number') mockProcess.pid = opts.pid
  if (opts.alivePids) {
    mockProcess.kill = (pid: number, signal?: number) => {
      if (signal === 0 && opts.alivePids!.has(pid)) return true
      throw Object.assign(new Error('ESRCH'), { code: 'ESRCH' })
    }
  }

  vm.runInNewContext(updaterCode, {
    module,
    exports: module.exports,
    process: mockProcess,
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
    launch: () => module.exports.launchPendingInstaller() as Promise<void>,
    get downloads() { return calls.filter(c => c.url.includes('/download')).length },
    get quitCalls() { return quitCalls },
  }
}

function createShutdown() {
  const listeners = new Map<string, (...args: any[]) => void>()
  const start = deferred<void>()
  const order: string[] = []
  let launches = 0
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
    start,
    order,
    get launches() { return launches },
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

    // 4. 下载损坏校验拒绝 + 记录 update.log + 允许重试
    const corrupt = createRuntime(root, { isHost: false })
    corrupt.setFetcher(async () => new Response(replacement))
    await assert.rejects(corrupt.download(rel1), /校验不通过/)
    const corruptLogPath = path.join(corrupt.directory, 'client-updates/update.log')
    const corruptLogs = fs.readFileSync(corruptLogPath, 'utf8').trim().split('\n').map(line => JSON.parse(line))
    assert.equal(corruptLogs.at(-1)?.stage, 'verify-download')
    assert.equal(corruptLogs.at(-1)?.reason, 'sha512-mismatch')
    assert.equal(corruptLogs.at(-1)?.willRetryFresh, false)
    assert.equal(corruptLogs.at(-1)?.expectedSha512, rel1.sha512)
    assert.ok(corruptLogs.at(-1)?.actualSha512 && corruptLogs.at(-1)?.actualSha512 !== rel1.sha512)
    corrupt.setFetcher(async () => new Response(bytes))
    await corrupt.download(rel1)
    assert.equal(corrupt.downloads, 2)

    // 4.1 跨进程多开同时下载同一版本：锁隔离临时文件，绝不互相截断/覆写导致 SHA-512 失败
    const sharedDir = fs.mkdtempSync(path.join(root, 'shared-multi-proc-'))
    const alivePids = new Set([41001, 41002])
    const procA = createRuntime(root, { isHost: false, directory: sharedDir, pid: 41001, alivePids })
    const procB = createRuntime(root, { isHost: false, directory: sharedDir, pid: 41002, alivePids })
    const gateA = deferred<void>()
    const firstChunkWrittenA = deferred<void>()
    const relShared = makeRelease('9.9.9', bytes)
    procA.setFetcher(async () => {
      const stream = new ReadableStream<Uint8Array>({
        async start(ctrl) {
          ctrl.enqueue(bytes.subarray(0, 16384))
          firstChunkWrittenA.resolve()
          await gateA.promise
          ctrl.enqueue(bytes.subarray(16384))
          ctrl.close()
        },
      })
      return new Response(stream, { status: 200 })
    })
    procB.setFetcher(async (_url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>
      assert.equal(headers.Range, undefined, '未拿到共享锁的并发进程应独立从 0 下载，不能续传另一进程正在写的共享分片')
      return new Response(bytes, { status: 200 })
    })
    const dlA = procA.download(relShared)
    await firstChunkWrittenA.promise
    await flush()
    const dlB = procB.download(relShared)
    await dlB
    gateA.resolve()
    await dlA
    const sharedTempDir = path.join(sharedDir, 'aio-datacenter-update')
    assert.ok(fs.readFileSync(path.join(sharedTempDir, 'AIO DataCenter-9.9.9-Setup.exe')).equals(bytes), '多进程并发下载后的最终安装包必须完整')
    assert.equal(fs.existsSync(path.join(sharedTempDir, 'AIO DataCenter-9.9.9-Setup.exe.lock')), false, '下载结束后应释放跨进程锁')
    const leftovers = fs.readdirSync(sharedTempDir).filter(name => name.endsWith('.downloading'))
    assert.deepEqual(leftovers, [], '多进程并发下载完成后不应遗留临时 .downloading 文件')

    // 4.2 过期死锁清理：已退出进程残留的 .lock 应被自动回收并继续支持断点续传
    const staleLockDir = fs.mkdtempSync(path.join(root, 'stale-lock-'))
    const staleTempDir = path.join(staleLockDir, 'aio-datacenter-update')
    fs.mkdirSync(staleTempDir, { recursive: true })
    const relStale = makeRelease('9.9.9', bytes)
    fs.writeFileSync(
      path.join(staleTempDir, 'AIO DataCenter-9.9.9-Setup.exe.lock'),
      JSON.stringify({ pid: 999999, token: 'dead-token', startedAt: Date.now() }),
    )
    fs.writeFileSync(path.join(staleTempDir, 'AIO DataCenter-9.9.9-Setup.exe.downloading'), bytes.subarray(0, split))
    fs.writeFileSync(
      path.join(staleTempDir, 'AIO DataCenter-9.9.9-Setup.exe.part.json'),
      JSON.stringify({ version: '9.9.9', size: bytes.length, sha512: relStale.sha512 }),
    )
    const staleRuntime = createRuntime(root, { isHost: false, directory: staleLockDir, pid: 42001, alivePids: new Set([42001]) })
    staleRuntime.setFetcher(async (_url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>
      assert.equal(headers.Range, `bytes=${split}-`, '清理死锁后应正常接管共享分片并发送 Range 续传')
      return new Response(bytes.subarray(split), {
        status: 206,
        headers: { 'Content-Range': `bytes ${split}-${bytes.length - 1}/${bytes.length}` },
      })
    })
    await staleRuntime.download(relStale)
    assert.ok(fs.readFileSync(path.join(staleTempDir, 'AIO DataCenter-9.9.9-Setup.exe')).equals(bytes))

    // 4.3 损坏分片续传自愈：前段分片已损坏导致续传后 SHA-512 不匹配时，应自动清理并静默从 0 全量重下一次
    const healRuntime = createRuntime(root, { isHost: true })
    const relHeal = makeRelease('9.9.9', bytes)
    const healTempDir = path.join(healRuntime.directory, 'aio-datacenter-update')
    fs.mkdirSync(healTempDir, { recursive: true })
    fs.writeFileSync(path.join(healTempDir, 'AIO DataCenter-9.9.9-Setup.exe.downloading'), replacement.subarray(0, split))
    fs.writeFileSync(
      path.join(healTempDir, 'AIO DataCenter-9.9.9-Setup.exe.part.json'),
      JSON.stringify({ version: '9.9.9', size: bytes.length, sha512: relHeal.sha512 }),
    )
    const healRanges: Array<string | undefined> = []
    healRuntime.setFetcher(async (_url, init) => {
      const range = ((init?.headers ?? {}) as Record<string, string>).Range
      healRanges.push(range)
      if (range === `bytes=${split}-`) {
        return new Response(bytes.subarray(split), {
          status: 206,
          headers: {
            'Content-Range': `bytes ${split}-${bytes.length - 1}/${bytes.length}`,
            'X-Update-Sha512': relHeal.sha512,
          },
        })
      }
      return new Response(bytes, { status: 200, headers: { 'X-Update-Sha512': relHeal.sha512 } })
    })
    await healRuntime.download(relHeal)
    assert.deepEqual(healRanges, [`bytes=${split}-`, undefined], '续传校验失败后应自动发起一次不带 Range 的全量重下')
    assert.ok(fs.readFileSync(path.join(healTempDir, 'AIO DataCenter-9.9.9-Setup.exe')).equals(bytes))
    const healLogs = fs.readFileSync(path.join(healRuntime.directory, 'client-updates/update.log'), 'utf8')
      .trim().split('\n').map(line => JSON.parse(line))
    assert.equal(healLogs.at(-1)?.reason, 'sha512-mismatch')
    assert.equal(healLogs.at(-1)?.resumed, true)
    assert.equal(healLogs.at(-1)?.willRetryFresh, true)

    // 4.4 异常 Content-Range 自动丢弃分片重下 + X-Update-Sha512 响应头不一致立即拦截
    const badRangeRuntime = createRuntime(root, { isHost: true })
    const badRangeTempDir = path.join(badRangeRuntime.directory, 'aio-datacenter-update')
    fs.mkdirSync(badRangeTempDir, { recursive: true })
    fs.writeFileSync(path.join(badRangeTempDir, 'AIO DataCenter-9.9.9-Setup.exe.downloading'), bytes.subarray(0, split))
    fs.writeFileSync(
      path.join(badRangeTempDir, 'AIO DataCenter-9.9.9-Setup.exe.part.json'),
      JSON.stringify({ version: '9.9.9', size: bytes.length, sha512: relHeal.sha512 }),
    )
    let badRangeCalls = 0
    badRangeRuntime.setFetcher(async (_url, init) => {
      badRangeCalls += 1
      const range = ((init?.headers ?? {}) as Record<string, string>).Range
      if (badRangeCalls === 1) {
        assert.equal(range, `bytes=${split}-`)
        return new Response(bytes.subarray(split, split + 1024), {
          status: 206,
          headers: { 'Content-Range': `bytes ${split}-${split + 1023}/${bytes.length}` },
        })
      }
      assert.equal(range, undefined, 'Content-Range 异常时应回退到不带 Range 的完整下载')
      return new Response(bytes, { status: 200 })
    })
    await badRangeRuntime.download(relHeal)
    assert.equal(badRangeCalls, 2)

    const badHeaderRuntime = createRuntime(root, { isHost: false })
    badHeaderRuntime.setFetcher(async () => new Response(bytes, {
      status: 200,
      headers: { 'X-Update-Sha512': 'wrong-header-sha512' },
    }))
    await assert.rejects(badHeaderRuntime.download(relHeal), /校验头不一致/)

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
    assert.equal(hostResult.installOnExit, false, '已取消退出自动升级，installOnExit 应为 false')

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

    // 6. 普通退出程序时不做任何检测、下载或静默安装（哪怕已经下载了安装包，未主动触发安装也不拉起）
    const hostExit = createRuntime(root, { isHost: true, currentVersion: '0.4.38' })
    const exitBytes = fakeInstaller('0.4.39', 5)
    const exitRel = makeRelease('0.4.39', exitBytes)
    hostExit.setFetcher(async () => new Response(exitBytes, { status: 200 }))
    await hostExit.download(exitRel)
    const callsBeforeQuit = hostExit.calls.length
    await hostExit.launch()
    assert.equal(hostExit.calls.length, callsBeforeQuit, '普通退出绝不能发起联网检测或下载')
    assert.equal(hostExit.launches.length, 0, '未主动触发安装时，普通退出绝不能自动拉起安装程序')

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

    // 8. main.ts before-quit 严格顺序：apiServer.close() -> launchPendingInstaller() -> app.quit()（退出不再做联网探测）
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
    assert.equal(hostShutdown.launches, 0, '关服备份结束前不能启动安装程序')
    backup.resolve()
    await flush()
    assert.equal(hostShutdown.launches, 1)
    assert.equal(hostShutdown.quits, 0)
    hostShutdown.start.resolve()
    await flush()
    assert.equal(hostShutdown.quits, 1)
    assert.deepEqual(hostShutdown.order, ['close', 'launch', 'quit'])

    console.log('✓ VPS 更新主进程：Ed25519 验签、跨进程锁隔离、Range 断点续传与损坏自愈、失败日志、退出不自动升级与关服顺序全部通过')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
