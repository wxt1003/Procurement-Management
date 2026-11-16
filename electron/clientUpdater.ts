/**
 * 自动升级的主进程部分（2026-10-27，配合 backend/clientUpdate.ts）。
 *
 * 主机（本地模式）：从微信收到的安装包在「参数设置 → 版本升级」里导入，存进 userData/client-updates，
 *   本机 API 用它给客户端下载；安装包比本机新就静默安装本机。
 * 客户端（远程模式）：服务端版本和自己不一致、主机上又有同版本的安装包时，下载到临时目录，
 *   校验 sha512 和安装包里的版本号，再静默安装。
 *
 * 安装都等软件退出、本机数据服务关闭（含关服自动备份）之后才启动安装程序，
 * 免得安装程序在备份途中把进程杀掉。参数照 electron-updater：/S 静默、--updated 结束旧进程、--force-run 装完启动。
 */
import { app, dialog, ipcMain, type BrowserWindow } from 'electron'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import {
  assertInstaller,
  compareVersions,
  hashFile,
  importUpdatePackage,
  installerPath,
  readUpdatePackage,
} from '../backend/clientUpdate'
import {
  CLIENT_UPDATE_CHANNELS,
  type ClientUpdateDownload,
  type ClientUpdateHostState,
  type ClientUpdateImportResult,
} from './remoteConfigContract'

interface ClientUpdaterOptions {
  getMainWindow: () => BrowserWindow | null
  /** 主机：本机运行的是数据服务（本地模式） */
  isHost: () => boolean
  /** 客户端：连的服务端地址 */
  getRemoteApiBaseUrl: () => string
  getConnectionPassword?: () => string
  /** 退出软件（走正常的关服、备份流程） */
  quit: () => void
}

let pendingInstaller = ''
let downloadedInstaller: { version: string, filePath: string, key: string } | null = null
let activeDownload: { key: string, promise: Promise<void> } | null = null

export function resolveUpdatesDir() {
  return path.join(app.getPath('userData'), 'client-updates')
}

/** main.ts 在数据服务关掉后调用，并等待启动结果，避免退出太早丢掉异步错误。 */
export async function launchPendingInstaller(): Promise<void> {
  if (!pendingInstaller) return
  const file = pendingInstaller
  pendingInstaller = ''
  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(file, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore' })
      child.once('error', reject)
      child.once('spawn', () => {
        child.unref()
        resolve()
      })
    })
  } catch (error) {
    console.error('[update] launch installer failed:', error)
    const message = error instanceof Error ? error.message : String(error)
    let logPath = ''
    try {
      const dir = resolveUpdatesDir()
      fs.mkdirSync(dir, { recursive: true })
      const filePath = path.join(dir, 'update.log')
      fs.appendFileSync(filePath, `${JSON.stringify({
        time: new Date().toISOString(),
        stage: 'launch-installer',
        file,
        message,
        code: (error as NodeJS.ErrnoException | null)?.code,
        stack: error instanceof Error ? error.stack : undefined,
      })}\n`, 'utf8')
      logPath = filePath
    } catch (logError) {
      console.error('[update] write failure log failed:', logError)
    }
    dialog.showErrorBox('自动升级启动失败', [
      `未能启动新版本安装程序：${message}`,
      `请关闭软件后手动运行安装包：\n${file}`,
      ...(logPath ? [`错误日志：\n${logPath}`] : []),
    ].join('\n\n'))
  }
}

function scheduleInstall(filePath: string, quit: () => void) {
  if (!fs.existsSync(filePath)) throw new Error('安装包不见了，请重新导入或下载')
  pendingInstaller = filePath
  quit()
}

async function download(options: ClientUpdaterOptions, expected: ClientUpdateDownload, key: string) {
  const baseUrl = options.getRemoteApiBaseUrl()
  if (!baseUrl) throw new Error('本机不是远程客户端')
  const dir = path.join(app.getPath('temp'), 'aio-datacenter-update')
  fs.mkdirSync(dir, { recursive: true })
  const filePath = path.join(dir, `AIO DataCenter-${expected.version}-Setup.exe`)
  const temp = `${filePath}.downloading`

  const password = options.getConnectionPassword?.()
  const response = await fetch(`${baseUrl}/api/client-update/download`, {
    headers: password ? { 'X-Connection-Password': password } : undefined,
    redirect: 'error',
  })
  if (!response.ok || !response.body) throw new Error(`下载失败（HTTP ${response.status}）`)
  const total = Number(response.headers.get('content-length')) || expected.size
  let received = 0
  let lastSent = 0
  const body = Readable.fromWeb(response.body as any)
  body.on('data', (chunk: Buffer) => {
    received += chunk.length
    const now = Date.now()
    if (now - lastSent < 200 && received < total) return
    lastSent = now
    options.getMainWindow()?.webContents.send(CLIENT_UPDATE_CHANNELS.onProgress, received, total)
  })
  await pipeline(body, fs.createWriteStream(temp))

  // 主机在下载途中换了包、网络截断，都会对不上，宁可重下
  if ((await hashFile(temp)) !== expected.sha512) {
    fs.rmSync(temp, { force: true })
    throw new Error('下载的安装包校验不通过，请重试')
  }
  const version = assertInstaller(temp)
  if (version !== expected.version) {
    fs.rmSync(temp, { force: true })
    throw new Error(`下载的安装包是 ${version}，不是 ${expected.version}`)
  }
  fs.rmSync(filePath, { force: true })
  fs.renameSync(temp, filePath)
  downloadedInstaller = { version, filePath, key }
}

export function registerClientUpdateIpc(options: ClientUpdaterOptions) {
  const hostState = (): ClientUpdateHostState => ({
    isHost: options.isHost(),
    currentVersion: app.getVersion(),
    package: options.isHost() ? readUpdatePackage(resolveUpdatesDir()) : null,
  })

  ipcMain.handle(CLIENT_UPDATE_CHANNELS.hostState, () => hostState())

  ipcMain.handle(CLIENT_UPDATE_CHANNELS.importPackage, async (): Promise<ClientUpdateImportResult | null> => {
    if (!options.isHost()) throw new Error('只有运行数据服务的主机才能导入安装包')
    const win = options.getMainWindow()
    const dialogOptions: Electron.OpenDialogOptions = {
      title: '选择新版本安装包',
      defaultPath: app.getPath('downloads'),
      filters: [{ name: '安装程序', extensions: ['exe'] }],
      properties: ['openFile'],
    }
    const result = win ? await dialog.showOpenDialog(win, dialogOptions) : await dialog.showOpenDialog(dialogOptions)
    if (result.canceled || result.filePaths.length === 0) return null

    const source = result.filePaths[0]
    const version = assertInstaller(source)
    const current = app.getVersion()
    if (compareVersions(version, current) < 0) {
      throw new Error(`安装包是 ${version}，比本机的 ${current} 旧，不能导入`)
    }
    const pkg = await importUpdatePackage(resolveUpdatesDir(), source)
    return { state: hostState(), needsInstall: compareVersions(pkg.version, current) > 0 }
  })

  ipcMain.handle(CLIENT_UPDATE_CHANNELS.installHost, () => {
    if (!options.isHost()) throw new Error('本机不是主机')
    const pkg = readUpdatePackage(resolveUpdatesDir())
    if (!pkg || compareVersions(pkg.version, app.getVersion()) <= 0) throw new Error('没有比本机新的安装包')
    scheduleInstall(installerPath(resolveUpdatesDir(), pkg), options.quit)
  })

  ipcMain.handle(CLIENT_UPDATE_CHANNELS.download, async (_event, raw: unknown) => {
    const expected = raw as ClientUpdateDownload
    if (!expected || typeof expected.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(expected.version)
      || typeof expected.sha512 !== 'string') {
      throw new Error('升级参数不完整')
    }
    const key = JSON.stringify([options.getRemoteApiBaseUrl(), expected.version, expected.sha512, expected.size])
    while (activeDownload) {
      // 同一份包共用成功或失败的结果；不同包串行处理，避免覆盖同版本的临时文件。
      const active = activeDownload
      if (active.key === key) return active.promise
      await active.promise.catch(() => {})
    }
    if (downloadedInstaller?.key === key && fs.existsSync(downloadedInstaller.filePath)) return
    const promise = download(options, expected, key).finally(() => { activeDownload = null })
    activeDownload = { key, promise }
    await promise
  })

  ipcMain.handle(CLIENT_UPDATE_CHANNELS.installDownloaded, (_event, rawVersion: unknown) => {
    const version = String(rawVersion ?? '')
    if (!downloadedInstaller || downloadedInstaller.version !== version) throw new Error('安装包还没下载完')
    scheduleInstall(downloadedInstaller.filePath, options.quit)
  })
}
