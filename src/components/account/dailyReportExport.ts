/**
 * 销售日报导出：
 * · HTML：单个文件，发微信、存档、用浏览器打开都能看，不依赖本系统。
 * · 图片：手机版式（DailyReportMobileSheet）交给桌面端按 420 宽整页截成 PNG 长图。
 *
 * 文件里只有纸面 DOM（直接拷屏幕上那份）、纸面样式原文、固定浅色（daily-report-ink.css 原文），
 * 外加纸面用到的 --fui-* token 取值。token 从当前页面读——颜色不管亮暗主题都被固定浅色盖掉，
 * 字号、字体、圆角和主题无关。
 */
import sheetCss from './daily-report-sheet.css?raw'
import mobileCss from './daily-report-mobile.css?raw'
import inkCss from './daily-report-ink.css?raw'
import repaymentCss from './daily-repayment.css?raw'
import fontRegular from '../../assets/fonts/HarmonyOSSansSC-Regular.woff2?url'
import fontMedium from '../../assets/fonts/HarmonyOSSansSC-Medium.woff2?url'
import fontSemibold from '../../assets/fonts/HarmonyOSSansSC-Semibold.woff2?url'

const FIXED_INK_CLASS = 'dsr-paper--fixed-ink'
/** 手机长图的排版宽度（CSS 像素），和 daily-report-mobile.css 的 .dsm-paper 一致 */
export const MOBILE_IMAGE_WIDTH = 420

function escapeHtml(text: string) {
  return text.replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char] as string))
}

/** 纸面样式里引用到的 token，按当前页面的计算值写成 :root 变量 */
function tokenDeclarations(css: string) {
  const names = [...new Set(css.match(/--fui-[a-z0-9-]+/g) ?? [])].sort()
  const root = getComputedStyle(document.documentElement)
  return names
    .map(name => [name, root.getPropertyValue(name).trim()] as const)
    .filter(([, value]) => value)
    .map(([name, value]) => `  ${name}: ${value};`)
    .join('\n')
}

function standaloneHtml(paper: HTMLElement, title: string, css: string, pageCss: string) {
  const clone = paper.cloneNode(true) as HTMLElement
  clone.classList.remove('is-stale')
  clone.classList.add(FIXED_INK_CLASS)
  clone.querySelectorAll('[data-report-action]').forEach(element => element.remove())
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(title)}</title>
<style>
:root {
${tokenDeclarations(css)}
}
* { box-sizing: border-box; }
${pageCss}
${css}
</style>
</head>
<body>
${clone.outerHTML}
</body>
</html>
`
}

export function buildDailyReportHtml(paper: HTMLElement, title: string) {
  return standaloneHtml(paper, title, `${sheetCss}\n${repaymentCss}\n${inkCss}`, `body { margin: 0; padding: 24px; background: #f3f3f3; font-family: var(--fui-font-base); }
@page { size: A4 portrait; margin: 12mm; }
@media print { body { padding: 0; background: none; } }`)
}

/**
 * 截图窗口是另开的隐藏窗口，界面字体要写成绝对地址重新声明一遍，不然会落到系统雅黑。
 * 纸面只用 400 / 500 / 600 三个字重。
 */
function fontFaces() {
  return ([[fontRegular, 400], [fontMedium, 500], [fontSemibold, 600]] as const)
    .map(([url, weight]) => `@font-face { font-family: 'HarmonyOS Sans SC'; src: url('${new URL(url, window.location.href).href}') format('woff2'); font-weight: ${weight}; font-style: normal; }`)
    .join('\n')
}

export function buildDailyReportImageHtml(paper: HTMLElement, title: string) {
  return standaloneHtml(paper, title, `${mobileCss}\n${repaymentCss}\n${inkCss}`, `${fontFaces()}
html, body { margin: 0; padding: 0; background: #fff; }
body { width: ${MOBILE_IMAGE_WIDTH}px; }`)
}

export function downloadDailyReportHtml(paper: HTMLElement, date: string) {
  const title = `销售日报-${date}`
  const blob = new Blob([buildDailyReportHtml(paper, title)], { type: 'text/html;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `${title}.html`
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

/** 桌面版才能导出图片 */
export function canExportDailyReportImage() {
  return Boolean(window.desktop?.saveLongPng)
}

/** 弹保存框，存成 PNG 长图；返回保存的路径，取消返回 '' */
export async function saveDailyReportImage(paper: HTMLElement, date: string) {
  const save = window.desktop?.saveLongPng
  if (!save) throw new Error('浏览器里不能导出图片，请在桌面版里操作')
  const title = `销售日报-${date}`
  return save(buildDailyReportImageHtml(paper, title), title, MOBILE_IMAGE_WIDTH)
}
