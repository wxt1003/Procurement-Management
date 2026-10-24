/**
 * 打印（2026-10-10）：针式打印四联静默打印、四联版式导出 JPG、现有 A4 / A5 版式导出 PDF。
 *
 * · 四联 / JPG：渲染进程交来自包含的 HTML（内联样式、mm 单位），这里开一个隐藏窗口加载，
 *   打印或截图后销毁——不受主窗口里别的内容和样式影响，也不用去藏主窗口的界面。
 * · 四联按纸张尺寸、无边距、不缩放打，不弹系统打印对话框（silent）。纸张规格要在 Windows
 *   打印机里已经有（门店现有 241 × 93 mm），否则驱动可能按默认纸走纸。
 * · JPG 按 200 dpi：窗口按 96 dpi 的 CSS 尺寸开，页面放大 200/96 倍再截，最后缩到准确像素。
 * · PDF：现有 A4 / A5 版式本来就挂在主窗口里（打印样式），直接对主窗口 printToPDF，按页面里的 @page 出纸。
 * · PNG 长图（销售日报手机版，2026-10-23）：高度不定，隐藏窗口按给定宽度排版后用 DevTools 协议整页截图
 *   （captureBeyondViewport）。必须离屏渲染：普通隐藏窗口不出帧，截图会一直等不到。
 */
import { BrowserWindow, dialog, ipcMain, type WebContents } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PRINT_CHANNELS, type DesktopPrinter, type PrintPageSize } from './remoteConfigContract'

const CSS_DPI = 96
const JPG_DPI = 200
const MAX_PAGES = 50
const PNG_SCALE = 3
/** 长图像素高度上限，太长就降低倍数，免得图片大到手机打不开 */
const PNG_MAX_HEIGHT = 30000

function readPageSize(raw: unknown): PrintPageSize {
  const value = (raw ?? {}) as Partial<PrintPageSize>
  const widthMm = Number(value.widthMm)
  const heightMm = Number(value.heightMm)
  if (!(widthMm > 10 && widthMm < 1000 && heightMm > 10 && heightMm < 1000)) throw new Error('纸张尺寸不对')
  return { widthMm, heightMm }
}

function readHtml(raw: unknown) {
  const html = String(raw ?? '')
  if (!html.trim()) throw new Error('没有可打印的内容')
  return html
}

const mmToPx = (mm: number, dpi: number) => Math.round((mm / 25.4) * dpi)

/** 隐藏窗口加载一页 HTML。zoom > 1 时把页面整体放大（截图用） */
async function openPageWindow(html: string, size: PrintPageSize, zoom = 1) {
  const win = new BrowserWindow({
    show: false,
    width: mmToPx(size.widthMm, CSS_DPI * zoom),
    height: mmToPx(size.heightMm, CSS_DPI * zoom),
    useContentSize: true,
    frame: false,
    paintWhenInitiallyHidden: true,
    webPreferences: { javascript: false, sandbox: true, offscreen: zoom !== 1 },
  })
  // 写成临时文件再加载：data: 网址对长度和个别字符不可靠，长单子几页拼在一起会超
  const file = path.join(os.tmpdir(), `procurement-print-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.html`)
  fs.writeFileSync(file, html, 'utf8')
  try {
    await win.loadFile(file)
  } finally {
    fs.rm(file, { force: true }, () => {})
  }
  if (zoom !== 1) win.webContents.setZoomFactor(zoom)
  // 等系统字体（排版选的微软雅黑 / 黑体 / 宋体）排版完再打印 / 截图
  await new Promise(resolve => setTimeout(resolve, 150))
  return win
}

/** 一页 HTML 截成 JPG（200 dpi，按纸张尺寸的准确像素） */
export async function renderPageJpeg(html: string, size: PrintPageSize): Promise<Buffer> {
  const win = await openPageWindow(html, size, JPG_DPI / CSS_DPI)
  try {
    const image = await win.webContents.capturePage()
    return image.resize({ width: mmToPx(size.widthMm, JPG_DPI), height: mmToPx(size.heightMm, JPG_DPI), quality: 'best' }).toJPEG(92)
  } finally {
    win.destroy()
  }
}

/** 一份 HTML 按 widthPx 排版，整页截成 PNG（默认 3 倍像素） */
export async function renderLongPng(html: string, widthPx: number): Promise<Buffer> {
  const win = new BrowserWindow({
    show: false,
    width: widthPx,
    height: 800,
    useContentSize: true,
    frame: false,
    webPreferences: { javascript: false, sandbox: true, offscreen: true },
  })
  const file = path.join(os.tmpdir(), `procurement-png-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.html`)
  fs.writeFileSync(file, html, 'utf8')
  try {
    await win.loadFile(file)
    // 等内嵌字体排版完
    await new Promise(resolve => setTimeout(resolve, 150))
    const devtools = win.webContents.debugger
    devtools.attach('1.3')
    const metrics = await devtools.sendCommand('Page.getLayoutMetrics') as { cssContentSize: { height: number } }
    const height = Math.max(1, Math.ceil(metrics.cssContentSize.height))
    const scale = Math.min(PNG_SCALE, PNG_MAX_HEIGHT / height)
    const shot = await devtools.sendCommand('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width: widthPx, height, scale },
    }) as { data: string }
    devtools.detach()
    return Buffer.from(shot.data, 'base64')
  } finally {
    fs.rm(file, { force: true }, () => {})
    win.destroy()
  }
}

function ownerWindow(sender: WebContents) {
  return BrowserWindow.fromWebContents(sender) ?? undefined
}

export function registerPrintIpc() {
  ipcMain.handle(PRINT_CHANNELS.printers, async (event): Promise<DesktopPrinter[]> => {
    const printers = await event.sender.getPrintersAsync()
    return printers.map(printer => ({
      name: printer.name,
      displayName: printer.displayName || printer.name,
      isDefault: Boolean(printer.isDefault),
    }))
  })

  ipcMain.handle(PRINT_CHANNELS.silent, async (_event, rawHtml: unknown, rawDevice: unknown, rawSize: unknown) => {
    const html = readHtml(rawHtml)
    const size = readPageSize(rawSize)
    const deviceName = String(rawDevice ?? '').trim()
    const win = await openPageWindow(html, size)
    try {
      await new Promise<void>((resolve, reject) => {
        win.webContents.print({
          silent: true,
          deviceName: deviceName || undefined,
          printBackground: false,
          margins: { marginType: 'none' },
          // Electron 的 pageSize 单位是微米
          pageSize: { width: Math.round(size.widthMm * 1000), height: Math.round(size.heightMm * 1000) },
          scaleFactor: 100,
        }, (success, reason) => {
          if (success) resolve()
          else reject(new Error(reason === 'cancelled' ? '打印已取消' : `打印失败：${reason || '打印机没有响应'}`))
        })
      })
    } finally {
      win.destroy()
    }
  })

  ipcMain.handle(PRINT_CHANNELS.saveJpg, async (event, rawPages: unknown, rawName: unknown, rawSize: unknown): Promise<string[]> => {
    const pages = (Array.isArray(rawPages) ? rawPages : []).map(readHtml).slice(0, MAX_PAGES)
    if (!pages.length) throw new Error('没有可导出的页面')
    const size = readPageSize(rawSize)
    const baseName = String(rawName ?? '').trim().replace(/[\\/:*?"<>|]/g, '_') || '单据'
    const result = await dialog.showSaveDialog(ownerWindow(event.sender) as BrowserWindow, {
      title: '保存 JPG',
      defaultPath: `${baseName}.jpg`,
      filters: [{ name: 'JPG 图片', extensions: ['jpg', 'jpeg'] }],
    })
    if (result.canceled || !result.filePath) return []
    const chosen = result.filePath
    const ext = path.extname(chosen) || '.jpg'
    const stem = chosen.slice(0, chosen.length - path.extname(chosen).length)
    const saved: string[] = []
    for (const [index, html] of pages.entries()) {
      const file = pages.length > 1 ? `${stem}-${index + 1}${ext}` : `${stem}${ext}`
      fs.writeFileSync(file, await renderPageJpeg(html, size))
      saved.push(file)
    }
    return saved
  })

  ipcMain.handle(PRINT_CHANNELS.saveLongPng, async (event, rawHtml: unknown, rawName: unknown, rawWidth: unknown): Promise<string> => {
    const html = readHtml(rawHtml)
    const widthPx = Math.round(Number(rawWidth))
    if (!(widthPx >= 200 && widthPx <= 2000)) throw new Error('图片宽度不对')
    const baseName = String(rawName ?? '').trim().replace(/[\\/:*?"<>|]/g, '_') || '图片'
    const result = await dialog.showSaveDialog(ownerWindow(event.sender) as BrowserWindow, {
      title: '保存图片',
      defaultPath: `${baseName}.png`,
      filters: [{ name: 'PNG 图片', extensions: ['png'] }],
    })
    if (result.canceled || !result.filePath) return ''
    fs.writeFileSync(result.filePath, await renderLongPng(html, widthPx))
    return result.filePath
  })

  ipcMain.handle(PRINT_CHANNELS.savePdf, async (event, rawName: unknown): Promise<string> => {
    const baseName = String(rawName ?? '').trim().replace(/[\\/:*?"<>|]/g, '_') || '单据'
    // 先出 PDF 再弹保存框：渲染进程在调用前挂好打印样式，等这里返回才撤
    const data = await event.sender.printToPDF({ preferCSSPageSize: true, printBackground: true })
    const result = await dialog.showSaveDialog(ownerWindow(event.sender) as BrowserWindow, {
      title: '保存 PDF',
      defaultPath: `${baseName}.pdf`,
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    })
    if (result.canceled || !result.filePath) return ''
    fs.writeFileSync(result.filePath, data)
    return result.filePath
  })
}
