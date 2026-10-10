/**
 * 针式打印四联：排版读取 / 缓存、打印方式记忆、送打印机 / 导出 JPG / 打测试页。
 * 原型 prototypes/print-dotmatrix.html（demo v2）。
 *
 * · 排版按单据类型各一套，模块级缓存；设置页保存后调 invalidateDotMatrixLayouts。
 * · 打印方式（四联 / PDF / JPG）、打印机、「下次不再询问」记在本机 localStorage：
 *   打印机本来就是这台电脑的，换台电脑要重新选。
 * · 桌面版走 Electron（electron/printIpc.ts）：四联不弹系统对话框，直接按 241 × 93 mm 送打印机。
 *   浏览器里没有这个能力：四联退回系统打印对话框，JPG 不支持。
 */
import { ref } from 'vue'
import { getDotMatrixLayout } from '../services/settingsService'
import {
  defaultDotMatrixLayout,
  dotMatrixDocumentHtml,
  dotMatrixTestPageHtml,
  type DotMatrixKind,
  type DotMatrixLayout,
} from '../domain/dotMatrixLayout'
import type { DesktopPrinter } from '../../electron/remoteConfigContract'

export type PrintMode = 'dot' | 'pdf' | 'jpg'

export interface PrintChoice {
  mode: PrintMode
  /** 四联用的打印机名；空 = 系统默认打印机 */
  printer: string
  /** 「下次直接用这个方式，不再询问」 */
  skipDialog: boolean
}

const CHOICE_KEY = 'procurement:print-choice'
const DEFAULT_CHOICE: PrintChoice = { mode: 'dot', printer: '', skipDialog: false }

const layouts = ref<Record<DotMatrixKind, DotMatrixLayout>>({
  sales: defaultDotMatrixLayout('sales'),
  return: defaultDotMatrixLayout('return'),
})
const loading: Partial<Record<DotMatrixKind, Promise<DotMatrixLayout>>> = {}

/** 设置页保存后调用：下次打印重新取排版 */
export function invalidateDotMatrixLayouts() {
  delete loading.sales
  delete loading.return
}

export function loadPrintChoice(): PrintChoice {
  try {
    const raw = JSON.parse(localStorage.getItem(CHOICE_KEY) ?? 'null') as Partial<PrintChoice> | null
    if (!raw) return { ...DEFAULT_CHOICE }
    return {
      mode: raw.mode === 'pdf' || raw.mode === 'jpg' ? raw.mode : 'dot',
      printer: typeof raw.printer === 'string' ? raw.printer : '',
      skipDialog: raw.skipDialog === true,
    }
  } catch {
    return { ...DEFAULT_CHOICE }
  }
}

export function savePrintChoice(choice: PrintChoice) {
  try { localStorage.setItem(CHOICE_KEY, JSON.stringify(choice)) } catch { /* 存不了就下次再问 */ }
}

/** 桌面版才有静默打印、导出 JPG */
export function canPrintSilently() {
  return Boolean(window.desktop?.printSilently)
}
export function canExportJpg() {
  return Boolean(window.desktop?.saveJpgPages)
}

let printersLoading: Promise<DesktopPrinter[]> | null = null
export function listPrinters(): Promise<DesktopPrinter[]> {
  const list = window.desktop?.listPrinters
  if (!list) return Promise.resolve([])
  printersLoading ??= list().catch(() => [])
  return printersLoading
}

/** 浏览器里退路：把整份 HTML 放进看不见的 iframe，弹系统打印对话框 */
function printInIframe(html: string) {
  return new Promise<void>(resolve => {
    const frame = document.createElement('iframe')
    frame.style.position = 'fixed'
    frame.style.width = '0'
    frame.style.height = '0'
    frame.style.border = '0'
    frame.srcdoc = html
    frame.onload = () => {
      frame.contentWindow?.focus()
      frame.contentWindow?.print()
      setTimeout(() => { frame.remove(); resolve() }, 500)
    }
    document.body.appendChild(frame)
  })
}

export function useDotMatrixPrint() {
  function loadLayout(kind: DotMatrixKind) {
    loading[kind] ??= getDotMatrixLayout(kind).then(layout => {
      layouts.value = { ...layouts.value, [kind]: layout }
      return layout
    })
    return loading[kind]!
  }

  /** 四联：按排版尺寸、无边距、不缩放送打印机；浏览器里弹系统打印对话框 */
  async function printPages(pages: string[], layout: DotMatrixLayout, printer: string) {
    const html = dotMatrixDocumentHtml(pages, layout)
    const size = { widthMm: layout.pageWidth, heightMm: layout.pageHeight }
    const silent = window.desktop?.printSilently
    if (silent) await silent(html, printer, size)
    else await printInIframe(html)
  }

  /** JPG：一页一张，200 dpi。返回保存的文件路径，取消返回 []；浏览器里不支持 */
  async function exportJpg(pages: string[], layout: DotMatrixLayout, fileName: string) {
    const save = window.desktop?.saveJpgPages
    if (!save) throw new Error('浏览器里不能导出 JPG，请在桌面版里操作')
    const docs = pages.map(page => dotMatrixDocumentHtml([page], layout))
    return save(docs, fileName, { widthMm: layout.pageWidth, heightMm: layout.pageHeight })
  }

  async function printTestPage(layout: DotMatrixLayout, printer: string) {
    const html = dotMatrixTestPageHtml(layout)
    const silent = window.desktop?.printSilently
    if (silent) await silent(html, printer, { widthMm: layout.pageWidth, heightMm: layout.pageHeight })
    else await printInIframe(html)
  }

  return { layouts, loadLayout, printPages, exportJpg, printTestPage }
}
