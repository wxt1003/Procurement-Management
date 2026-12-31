// 样式规范审计（DESIGN/DESIGN.md）—— 棘轮模式
//
//   npm run audit:style                 与基线比较：任一文件任一规则的违规数增加即失败
//   npm run audit:style -- --update     重写基线（迁移减少违规后执行，把成果锁定）
//   npm run audit:style -- --detail <路径片段>   逐条列出匹配文件的违规（迁移时用）
//
// 规则见下方 RULES；!important 也计入，同样按文件只许减不许增。
//
// 扫描 src 下 .css 与 .vue 的 <style> 块、模板里的静态 style="..."。
// token 定义文件本身不扫（见 EXCLUDED_FILES）。
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const SRC = path.join(ROOT, 'src')
const BASELINE_PATH = path.join(ROOT, 'scripts', 'style-audit-baseline.json')

// token / 基础层：在这里写字面值是本职工作，不算违规
const EXCLUDED_FILES = new Set([
  'src/styles/fluent-tokens.css',
  'src/styles/app-typography.css',
  'src/styles/status-colors.css',
])

// 打印模板：纸面固定黑白 / 品牌蓝、按 pt 级小字号排版，不跟亮暗主题走，
// 颜色、字号、间距、圆角、字重写字面值是本职；旧 token 与 !important 仍然要查
const PRINT_FILES = new Set([
  'src/components/attendance/SalarySummaryPrintSheet.vue',
  'src/components/debt/LedgerPrintSheets.vue',
  'src/components/quote/QuotePrintSheet.vue',
  'src/components/print/PrintOnlySheet.vue',
  'src/components/print/doc-print.css',
  'src/components/account/daily-report-ink.css',
])
const PRINT_CHECKED_RULES = new Set(['legacy-token', 'important'])

const FONT_SIZES_PX = new Set([11, 12, 13, 14, 16, 18, 24])
const FONT_WEIGHTS = new Set(['400', '500', '600', 'normal', 'inherit'])
const RADII_PX = new Set([0, 2, 4, 8])
const SPACING_PX = new Set([0, 2, 4, 6, 8, 10, 12, 16, 20, 24, 32, 48])
const RADIUS_TOKENS = new Set(['--fui-radius-none', '--fui-radius-sm', '--fui-radius-md', '--fui-radius-lg', '--fui-radius-full', '--fui-radius-circular'])
const NAMED_COLORS = /\b(white|black|red|green|blue|gray|grey|orange|yellow|purple|pink|silver)\b/i
const COLOR_PROPS = /^(color|background(-color)?|border(-(top|right|bottom|left))?(-color)?|outline(-color)?|fill|stroke|box-shadow|text-shadow|caret-color|text-decoration-color|accent-color)$/

const RULES = {
  color: '写死的颜色（应使用 --fui-* 颜色 token）',
  'font-size': '字号不在 7 档内（11/12/13/14/16/18/24 或 --fui-fs-*）',
  'font-weight': '字重不在 400/500/600 内',
  radius: '圆角不在 2/4/8/全圆 内',
  spacing: '间距不在 2/4/6/8/10/12/16/20/24/32/48 内',
  'legacy-token': '使用了旧 token（已删除的旧名、--p-*、驼峰 --fui-* 等）',
  important: '使用了 !important（新样式不要再加；覆盖 PrimeVue 用组件 token 或提高选择器）',
}

// ── 合法 / 旧 token 名单 ─────────────────────────────────────────────
const definedIn = file =>
  new Set([...readFileSync(path.join(ROOT, file), 'utf8').matchAll(/(--[\w-]+)\s*:/g)].map(m => m[1]))
const FUI_DEFINED = definedIn('src/styles/fluent-tokens.css')
// 已删除的旧 token（原 variables.css / tokens.css）。文件删了，名字留在这里：
// 再写 var(--text-primary) 之类会被标出来，而不是悄悄变成未定义变量
const RETIRED_TOKENS = new Set([
  '--bg-app', '--blue-50', '--blue-500', '--blue-600', '--border', '--border-focus', '--border-strong',
  '--color-body', '--color-body-mid', '--color-border-strong', '--color-border-subtle', '--color-canvas',
  '--color-canvas-card', '--color-canvas-inset', '--color-canvas-soft', '--color-ink', '--color-ink-faint',
  '--color-ink-soft', '--color-mute', '--color-primary', '--color-primary-active', '--color-primary-hover',
  '--color-primary-soft', '--control-height', '--control-height-lg', '--control-height-sm', '--focus-ring',
  '--gray-100', '--gray-200', '--gray-25', '--gray-300', '--gray-400', '--gray-50', '--gray-500',
  '--gray-600', '--gray-700', '--gray-800', '--gray-850', '--gray-875', '--gray-890', '--gray-900',
  '--green-50', '--green-500', '--green-600', '--ink', '--nav-height', '--orange-50', '--orange-500',
  '--orange-600', '--pm-color-body', '--pm-color-border', '--pm-color-border-strong', '--pm-color-danger',
  '--pm-color-heading', '--pm-color-info', '--pm-color-muted', '--pm-color-page', '--pm-color-primary',
  '--pm-color-primary-active', '--pm-color-primary-hover', '--pm-color-primary-soft', '--pm-color-subtle',
  '--pm-color-success', '--pm-color-surface', '--pm-color-surface-subtle', '--pm-color-warning',
  '--pm-font-display', '--pm-radius-lg', '--pm-radius-md', '--pm-radius-sm', '--pm-shadow-lg',
  '--pm-shadow-md', '--pm-shadow-sm', '--pm-transition-card', '--pm-transition-fast', '--primary-active',
  '--primary-bg', '--primary-border', '--primary-fg', '--primary-hover', '--primary-subtle',
  '--radius-default', '--radius-full', '--radius-lg', '--radius-md', '--radius-sm', '--radius-xl',
  '--red-50', '--red-500', '--red-600', '--shadow-default', '--shadow-focus', '--shadow-lg', '--shadow-md',
  '--shadow-sm', '--status-danger-bg', '--status-danger-border', '--status-danger-solid',
  '--status-danger-text', '--status-info-bg', '--status-info-border', '--status-info-solid',
  '--status-info-text', '--status-success-bg', '--status-success-border', '--status-success-solid',
  '--status-success-text', '--status-warning-bg', '--status-warning-border', '--status-warning-solid',
  '--status-warning-text', '--surface', '--surface-active', '--surface-hover', '--surface-subtle', '--text',
  '--text-disabled', '--text-faint', '--text-muted', '--text-primary', '--text-secondary', '--text-tertiary',
  '--transition-fast', '--transition-normal', '--yellow-50', '--yellow-500', '--yellow-600',
])
const LEGACY_DEFINED = new Set([
  ...RETIRED_TOKENS,
  ...definedIn('src/styles/app-typography.css'),
])

function legacyTokenReason(name) {
  if (name.startsWith('--fui-status-')) return '用短名，如 --fui-danger-fg'
  if (name.startsWith('--fui-')) {
    if (/[A-Z]/.test(name)) return '驼峰旧名'
    if (!FUI_DEFINED.has(name)) return 'fluent-tokens.css 中未定义'
    return null
  }
  if (name.startsWith('--pm-')) return '--pm-* 兼容层'
  if (name.startsWith('--p-')) return 'PrimeVue 内部 token'
  if (RETIRED_TOKENS.has(name)) return '已删除的旧 token，用 --fui-*'
  if (LEGACY_DEFINED.has(name)) return 'app-typography.css 内部 token，用 --fui-*'
  return null
}

// ── 解析 ─────────────────────────────────────────────────────────────
function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (/\.(vue|css)$/.test(entry.name)) out.push(full)
  }
  return out
}

// 返回 [{ css, offset }]：需要审计的 CSS 片段及其在原文件中的起始偏移
function extractCss(file, text) {
  if (file.endsWith('.css')) return [{ css: text, offset: 0, inline: false }]
  const chunks = []
  for (const m of text.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)) {
    chunks.push({ css: m[1], offset: m.index + m[0].indexOf('>') + 1, inline: false })
  }
  const templateEnd = text.search(/<script\b|<style\b/)
  const template = templateEnd === -1 ? text : text.slice(0, templateEnd)
  for (const m of template.matchAll(/(?<![:\w-])style="([^"]*)"/g)) {
    chunks.push({ css: m[1], offset: m.index + m[0].indexOf('"') + 1, inline: true })
  }
  return chunks
}

// 把 var(--x, fallback) 整体替换为占位符，记录用到的变量名；fallback 里的字面值不计
function stripVars(value, names) {
  let out = ''
  let i = 0
  while (i < value.length) {
    const start = value.indexOf('var(', i)
    if (start === -1) { out += value.slice(i); break }
    out += value.slice(i, start)
    let depth = 0
    let j = start + 3
    for (; j < value.length; j++) {
      if (value[j] === '(') depth++
      else if (value[j] === ')' && --depth === 0) break
    }
    const inner = value.slice(start + 4, j)
    const name = inner.match(/^\s*(--[\w-]+)/)?.[1]
    if (name) {
      names.push(name)
      // fallback 里可能还有 var()，递归收集名字但丢弃字面值
      const comma = inner.indexOf(',')
      if (comma !== -1) stripVars(inner.slice(comma + 1), names)
    }
    out += ` @${name ?? 'var'} `
    i = j + 1
  }
  return out
}

const pxValues = value => [...value.matchAll(/(-?\d*\.?\d+)px\b/g)].map(m => Math.abs(Number(m[1])))

function checkDeclaration(prop, rawValue, report) {
  if (/!\s*important\s*$/i.test(rawValue)) report('important', `${prop}: ${rawValue.trim()}`)
  rawValue = rawValue.replace(/\s*!\s*important\s*$/i, '')
  const names = []
  const value = stripVars(rawValue, names)
  const tokens = names.filter(n => n !== 'var')

  for (const name of tokens) {
    const reason = legacyTokenReason(name)
    if (reason) report('legacy-token', `${name}（${reason}）`)
  }

  if (/#[0-9a-fA-F]{3,8}\b/.test(value) || /\b(rgba?|hsla?)\(/.test(value) ||
      (COLOR_PROPS.test(prop) && NAMED_COLORS.test(value))) {
    report('color', `${prop}: ${rawValue.trim()}`)
  }

  if (prop === 'font-size') {
    const bad = pxValues(value).filter(px => !FONT_SIZES_PX.has(px))
    if (bad.length || /\d+(\.\d+)?rem\b/.test(value)) report('font-size', rawValue.trim())
  }
  if (prop === 'font-weight') {
    const v = value.trim()
    if (!tokens.length && !FONT_WEIGHTS.has(v)) report('font-weight', v)
  }
  if (prop === 'font') {
    const size = pxValues(value)[0]
    const weight = value.match(/\b([1-9]\d0|bold)\b/)?.[1]
    if (size !== undefined && !FONT_SIZES_PX.has(size)) report('font-size', `font: ${rawValue.trim()}`)
    if (weight && !FONT_WEIGHTS.has(weight)) report('font-weight', `font: ${rawValue.trim()}`)
  }
  if (/^border(-(top|bottom)-(left|right))?-radius$/.test(prop)) {
    for (const name of tokens) {
      if (name.startsWith('--fui-radius-') && !RADIUS_TOKENS.has(name)) report('radius', name)
    }
    // calc(var(--fui-radius-*) - 1px)：嵌套元素的内圆角 = 外圆角减边框，属于派生值
    const derived = /calc\(/.test(value) && tokens.some(n => RADIUS_TOKENS.has(n))
    const badPx = derived ? [] : pxValues(value).filter(px => !RADII_PX.has(px) && px < 999)
    const badPct = [...value.matchAll(/(\d+)%/g)].filter(m => m[1] !== '50')
    if (badPx.length || badPct.length) report('radius', rawValue.trim())
  }
  if (/^(padding|margin)(-(top|right|bottom|left|inline|block)(-(start|end))?)?$|^(row-|column-)?gap$/.test(prop)) {
    const bad = pxValues(value).filter(px => !SPACING_PX.has(px))
    if (bad.length) report('spacing', `${prop}: ${rawValue.trim()}`)
  }
}

function auditFile(file) {
  const text = readFileSync(file, 'utf8')
  const violations = []
  for (const { css, offset, inline } of extractCss(file, text)) {
    // 去注释但保留换行，行号才对得上
    const clean = css.replace(/\/\*[\s\S]*?\*\//g, c => c.replace(/[^\n]/g, ' '))
    const declRe = inline
      ? /(^|;)\s*((?:--)?[a-zA-Z][\w-]*)\s*:\s*([^;]+)/g
      : /(^|[{;\s])((?:--)?[a-zA-Z][\w-]*)\s*:\s*([^;{}]+?)\s*(?=;|})/g
    for (const m of clean.matchAll(declRe)) {
      const prop = m[2].toLowerCase()
      const line = text.slice(0, offset + m.index + m[1].length).split('\n').length
      checkDeclaration(prop, m[3], (rule, detail) => violations.push({ rule, line, detail }))
    }
  }
  return violations
}

// ── 主流程 ───────────────────────────────────────────────────────────
const args = process.argv.slice(2)
const detailIdx = args.indexOf('--detail')
const detailFilter = detailIdx !== -1 ? args[detailIdx + 1]?.replace(/\\/g, '/') : null

const results = {}
for (const full of walk(SRC)) {
  const rel = path.relative(ROOT, full).replace(/\\/g, '/')
  if (EXCLUDED_FILES.has(rel)) continue
  let violations = auditFile(full)
  if (PRINT_FILES.has(rel)) violations = violations.filter(v => PRINT_CHECKED_RULES.has(v.rule))
  if (violations.length) results[rel] = violations
}

const countsOf = violations => {
  const counts = {}
  for (const v of violations) counts[v.rule] = (counts[v.rule] ?? 0) + 1
  return counts
}
const current = Object.fromEntries(Object.entries(results).map(([f, v]) => [f, countsOf(v)]))

if (detailFilter) {
  for (const [file, violations] of Object.entries(results)) {
    if (!file.includes(detailFilter)) continue
    console.log(`\n${file}`)
    for (const v of violations.sort((a, b) => a.line - b.line)) {
      console.log(`  ${String(v.line).padStart(5)}  ${v.rule.padEnd(12)}  ${v.detail}`)
    }
  }
  process.exit(0)
}

const totals = {}
for (const counts of Object.values(current)) {
  for (const [rule, n] of Object.entries(counts)) totals[rule] = (totals[rule] ?? 0) + n
}
const sum = obj => Object.values(obj).reduce((a, b) => a + b, 0)

console.log('样式规范审计（DESIGN/DESIGN.md）')
for (const [rule, desc] of Object.entries(RULES)) {
  console.log(`  ${rule.padEnd(12)} ${String(totals[rule] ?? 0).padStart(6)}  ${desc}`)
}
console.log(`  ${'合计'.padEnd(10)} ${String(sum(totals)).padStart(6)}  （涉及 ${Object.keys(current).length} 个文件）`)

if (args.includes('--update') || !existsSync(BASELINE_PATH)) {
  const sorted = Object.fromEntries(Object.keys(current).sort().map(f => [f, current[f]]))
  writeFileSync(BASELINE_PATH, JSON.stringify(sorted, null, 2) + '\n')
  console.log(`\n基线已写入 ${path.relative(ROOT, BASELINE_PATH)}`)
  process.exit(0)
}

const baseline = JSON.parse(readFileSync(BASELINE_PATH, 'utf8'))
const regressions = []
let improved = 0
for (const file of new Set([...Object.keys(current), ...Object.keys(baseline)])) {
  for (const rule of Object.keys(RULES)) {
    const now = current[file]?.[rule] ?? 0
    const before = baseline[file]?.[rule] ?? 0
    if (now > before) regressions.push(`  ${file}  ${rule}: ${before} → ${now}`)
    else if (now < before) improved += before - now
  }
}

if (regressions.length) {
  console.log('\n✗ 以下文件违规数比基线增加（新代码必须符合规范）：')
  console.log(regressions.join('\n'))
  console.log('\n用 npm run audit:style -- --detail <文件路径> 查看具体行。')
  process.exit(1)
}
console.log(`\n✓ 未超过基线${improved ? `；比基线减少 ${improved} 处，运行 npm run audit:style -- --update 锁定成果` : ''}`)
