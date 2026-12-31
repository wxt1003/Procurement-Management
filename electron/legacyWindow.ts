/**
 * 老系统单据浮窗（2026-10-21，原型 specs/002-inventory/prototypes/legacy-bills.html 场景 ②）。
 *
 * · 单例窗口，parent = 主窗口：始终压在主窗口上面（不会被开单页挡住），但不像「置顶」那样
 *   盖在别的软件上；可以拖到第二块屏幕。默认贴主窗口所在屏幕的右侧，位置大小记在 userData。
 * · 不挤占开单页：开单页宽度不变，挡住要填的地方时在浮窗里点「收起」——这里只是隐藏窗口，
 *   主窗口右下角出一个小条（LegacyWindowPill.vue），点小条再显示。原生的最小化按钮关掉了，
 *   归属窗口在 Windows 上最小化会缩成桌面左下角的小标题栏，找不着。
 * · 不带系统标题栏（frame: false），标题栏是页面里画的（LegacyBillsView 窄版），样式同主窗口；
 *   拖动靠 -webkit-app-region，边框照样能拖改大小。
 * · 登录会话在 sessionStorage 里，新窗口拿不到：打开时主窗口把令牌交过来，浮窗启动时取一次。
 *   只认主窗口发来的「打开」、只回给浮窗自己的「取会话」。
 */
import { app, BrowserWindow, ipcMain, screen, type Rectangle } from 'electron'
import { applyWindowTheme, windowBackgroundColor } from './windowTheme'
import fs from 'node:fs'
import path from 'node:path'
import {
  LEGACY_WINDOW_CHANNELS,
  type LegacyWindowAuth,
  type LegacyWindowContext,
  type LegacyWindowVisibility,
} from './remoteConfigContract'

interface LegacyWindowOptions {
  getMainWindow: () => BrowserWindow | null
  /** 按主窗口同样的方式加载渲染进程（开发服务器 / 打包文件、远程模式的地址参数），hash 是路由 */
  load: (target: BrowserWindow, hash: string) => Promise<void>
  preload: string
  icon: string
}

const DEFAULT_WIDTH = 680
const MIN_WIDTH = 380
const MIN_HEIGHT = 320

let legacy: BrowserWindow | null = null
let auth: LegacyWindowAuth | null = null
let lastLabel = ''
let screenLocked = false
let hiddenByLock = false

const boundsFile = () => path.join(app.getPath('userData'), 'legacy-window-v2.json')

function readSavedBounds(): Rectangle | null {
  try {
    const saved = JSON.parse(fs.readFileSync(boundsFile(), 'utf8')) as Rectangle
    if (![saved.x, saved.y, saved.width, saved.height].every(Number.isFinite)) return null
    // 记住的位置在已拔掉的显示器上：不用
    const visible = screen.getAllDisplays().some(({ workArea: area }) =>
      saved.x < area.x + area.width - 80 && saved.x + saved.width > area.x + 80
      && saved.y >= area.y - 8 && saved.y < area.y + area.height - 80)
    return visible ? { ...saved, width: Math.max(MIN_WIDTH, saved.width), height: Math.max(MIN_HEIGHT, saved.height) } : null
  } catch {
    return null
  }
}

function saveBounds() {
  if (!legacy || legacy.isDestroyed()) return
  try {
    fs.writeFileSync(boundsFile(), JSON.stringify(legacy.getNormalBounds()))
  } catch (error) {
    console.warn('[legacy-window] save bounds failed:', error)
  }
}

/** 默认贴主窗口所在屏幕的右侧，上面让出标题栏，高度留一点边 */
function defaultBounds(main: BrowserWindow | null): Rectangle {
  const area = main ? screen.getDisplayMatching(main.getBounds()).workArea : screen.getPrimaryDisplay().workArea
  const width = Math.min(DEFAULT_WIDTH, area.width)
  const top = 72
  return { x: area.x + area.width - width - 16, y: area.y + top, width, height: Math.max(MIN_HEIGHT, area.height - top - 24) }
}

function readContext(raw: unknown): LegacyWindowContext {
  const value = (raw ?? {}) as Record<string, unknown>
  const text = (v: unknown, max = 200) => String(v ?? '').slice(0, max)
  const goodsIds = Array.isArray(value.goodsIds)
    ? value.goodsIds.map(Number).filter(id => Number.isInteger(id) && id > 0).slice(0, 200)
    : []
  return {
    customerId: Number(value.customerId) || 0,
    ledgerId: Number(value.ledgerId) || 0,
    warehouseId: Number(value.warehouseId) || 0,
    excludeOrderId: Number(value.excludeOrderId) || 0,
    isWalkIn: value.isWalkIn === true,
    phone: text(value.phone, 60),
    addr: text(value.addr),
    cust: text(value.cust),
    label: text(value.label, 60),
    goodsIds,
    tab: value.tab === 'goods' ? 'goods' : 'bills',
    goodsId: Number(value.goodsId) > 0 ? Number(value.goodsId) : undefined,
    seq: Number(value.seq) || Date.now(),
  }
}

/** 第一次加载时把条件放进路由，免得窗口先闪一下「全部单据」 */
function contextHash(context: LegacyWindowContext) {
  const params = new URLSearchParams()
  for (const key of ['phone', 'addr', 'cust', 'label', 'tab', 'customerId', 'ledgerId', 'warehouseId', 'excludeOrderId'] as const) {
    if (context[key]) params.set(key, String(context[key]))
  }
  if (context.isWalkIn) params.set('isWalkIn', '1')
  if (context.goodsIds?.length) params.set('goodsIds', context.goodsIds.join(','))
  if (context.goodsId) params.set('goodsId', String(context.goodsId))
  const query = params.toString()
  return `/legacy-window${query ? `?${query}` : ''}`
}

export function registerLegacyWindowIpc(options: LegacyWindowOptions) {
  const isMain = (sender: Electron.WebContents) => options.getMainWindow()?.webContents === sender
  const isLegacy = (sender: Electron.WebContents) => !!legacy && !legacy.isDestroyed() && legacy.webContents === sender

  const notifyMain = (state: LegacyWindowVisibility) => {
    const main = options.getMainWindow()
    if (main && !main.isDestroyed()) main.webContents.send(LEGACY_WINDOW_CHANNELS.onVisibility, state, lastLabel)
  }

  const reveal = () => {
    if (!legacy || legacy.isDestroyed()) return
    legacy.show()
    legacy.focus()
    notifyMain('shown')
  }

  ipcMain.handle(LEGACY_WINDOW_CHANNELS.open, async (event, rawAuth: unknown, rawContext: unknown) => {
    if (!isMain(event.sender) || screenLocked) return
    const value = (rawAuth ?? {}) as Partial<LegacyWindowAuth>
    if (!value.token) throw new Error('没有登录，打不开老系统单据')
    auth = { token: String(value.token), user: value.user ?? null }
    const context = readContext(rawContext)
    lastLabel = context.label ?? ''

    if (legacy && !legacy.isDestroyed()) {
      legacy.webContents.send(LEGACY_WINDOW_CHANNELS.onContext, { ...context, source: 'open' })
      reveal()
      return
    }

    const main = options.getMainWindow()
    const target = new BrowserWindow({
      ...(readSavedBounds() ?? defaultBounds(main)),
      minWidth: MIN_WIDTH,
      minHeight: MIN_HEIGHT,
      parent: main ?? undefined,
      title: '相关单据',
      icon: options.icon,
      show: false,
      frame: false,
      backgroundColor: windowBackgroundColor(),
      minimizable: false,
      fullscreenable: false,
      autoHideMenuBar: true,
      webPreferences: { preload: options.preload, contextIsolation: true, nodeIntegration: false },
    })
    legacy = target
    applyWindowTheme(target)
    // 标题固定，不跟页面的 <title> 变
    target.on('page-title-updated', e => e.preventDefault())
    target.once('ready-to-show', () => {
      if (screenLocked) {
        hiddenByLock = true
        return
      }
      target.show()
      notifyMain('shown')
    })
    target.on('close', saveBounds)
    target.on('closed', () => {
      if (legacy === target) {
        legacy = null
        hiddenByLock = false
      }
      notifyMain('closed')
    })
    await options.load(target, contextHash(context))
  })

  ipcMain.handle(LEGACY_WINDOW_CHANNELS.pushContext, (event, rawContext: unknown) => {
    if (!isMain(event.sender) || !legacy || legacy.isDestroyed()) return
    const context = readContext(rawContext)
    lastLabel = context.label ?? lastLabel
    legacy.webContents.send(LEGACY_WINDOW_CHANNELS.onContext, { ...context, source: 'push' })
    // 收起时小条上的称呼和张数跟着换
    if (!legacy.isVisible() && !hiddenByLock) notifyMain('hidden')
  })

  ipcMain.handle(LEGACY_WINDOW_CHANNELS.show, event => {
    if (isMain(event.sender) && !screenLocked) reveal()
  })

  ipcMain.handle(LEGACY_WINDOW_CHANNELS.close, event => {
    if (!isMain(event.sender)) return
    auth = null
    hiddenByLock = false
    legacy?.close()
  })

  ipcMain.handle(LEGACY_WINDOW_CHANNELS.bootstrap, event => (isLegacy(event.sender) ? auth : null))

  ipcMain.handle(LEGACY_WINDOW_CHANNELS.toggleMaximize, (event) => {
    if (!isLegacy(event.sender) || !legacy) return false
    if (legacy.isMaximized()) legacy.unmaximize()
    else legacy.maximize()
    return legacy.isMaximized()
  })

  ipcMain.handle(LEGACY_WINDOW_CHANNELS.selfClose, (event) => {
    if (isLegacy(event.sender)) legacy?.close()
  })

  ipcMain.handle(LEGACY_WINDOW_CHANNELS.hide, (event, label: unknown) => {
    if (!isLegacy(event.sender) || !legacy) return
    if (label) lastLabel = String(label).slice(0, 60)
    saveBounds()
    hiddenByLock = false
    legacy.hide()
    notifyMain('hidden')
    options.getMainWindow()?.focus()
  })

  ipcMain.handle(LEGACY_WINDOW_CHANNELS.openSalesOrder, (event, rawOrderId: unknown, rawLabel: unknown) => {
    if (!isLegacy(event.sender) || screenLocked) return false
    const orderId = Number(rawOrderId)
    if (!Number.isInteger(orderId) || orderId <= 0) return false
    const main = options.getMainWindow()
    if (!main || main.isDestroyed()) return false
    if (rawLabel) lastLabel = String(rawLabel).slice(0, 60)
    if (legacy && !legacy.isDestroyed() && legacy.isVisible()) {
      saveBounds()
      hiddenByLock = false
      legacy.hide()
      notifyMain('hidden')
    }
    if (main.isMinimized()) main.restore()
    if (!main.isVisible()) main.show()
    main.focus()
    main.webContents.send(LEGACY_WINDOW_CHANNELS.onOpenSalesOrder, orderId)
    return true
  })

  return {
    isLegacySender: isLegacy,
    setLocked(nextLocked: boolean) {
      screenLocked = nextLocked
      if (nextLocked) {
        if (legacy && !legacy.isDestroyed() && legacy.isVisible()) {
          saveBounds()
          hiddenByLock = true
          legacy.hide()
        }
        return
      }
      if (hiddenByLock) {
        hiddenByLock = false
        if (legacy && !legacy.isDestroyed()) {
          legacy.showInactive()
          notifyMain('shown')
        }
      }
    },
  }
}
