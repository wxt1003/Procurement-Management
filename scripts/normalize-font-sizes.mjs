// 字号归档（DESIGN/DESIGN.md §3）：把样式里的 px 字号按规范并到 7 档，并改用 --fui-fs-* token。
//
//   node scripts/normalize-font-sizes.mjs <文件...>          直接改写
//   node scripts/normalize-font-sizes.mjs --dry <文件...>    只打印将要做的改动
//
// 只处理 .vue 的 <style> 块和 .css 文件里的 `font-size: Npx`（保留 !important），
// 跳过 @media print 块。整份都是打印版式的组件（*PrintSheet.vue、print/doc-print.css）不要传进来。
// 归并规则照抄 DESIGN.md：10 / 10.5 → 11；11.5 / 12.5 → 12；13.5 → 13；15 / 15.5 / 17 → 16。
// 20 / 22 要看是不是数字展示（→ 24）还是标题（→ 18），以及表外的值（8、9.5、26…），
// 脚本不替人决定，只列出来，需要逐个看。
import { readFileSync, writeFileSync } from 'node:fs'

const TOKEN_BY_PX = new Map([
  [10, '--fui-fs-xs'], [10.5, '--fui-fs-xs'], [11, '--fui-fs-xs'],
  [11.5, '--fui-fs-sm'], [12, '--fui-fs-sm'], [12.5, '--fui-fs-sm'],
  [13, '--fui-fs-base'], [13.5, '--fui-fs-base'],
  [14, '--fui-fs-md'],
  [15, '--fui-fs-lg'], [15.5, '--fui-fs-lg'], [16, '--fui-fs-lg'], [17, '--fui-fs-lg'],
  [18, '--fui-fs-xl'],
  [24, '--fui-fs-display'],
])
const TOKEN_PX = { '--fui-fs-xs': 11, '--fui-fs-sm': 12, '--fui-fs-base': 13, '--fui-fs-md': 14, '--fui-fs-lg': 16, '--fui-fs-xl': 18, '--fui-fs-display': 24 }

const args = process.argv.slice(2)
const dry = args.includes('--dry')
const files = args.filter(arg => arg !== '--dry')
if (files.length === 0) {
  console.error('用法：node scripts/normalize-font-sizes.mjs [--dry] <文件...>')
  process.exit(1)
}

const DECL = /font-size:\s*(\d+(?:\.\d+)?)px(\s*!important)?/g

/** @media print { … } 的范围：打印样式按纸张排版，不套屏幕字号规范 */
function printRanges(css) {
  const ranges = []
  for (const match of css.matchAll(/@media[^{]*\bprint\b[^{]*\{/g)) {
    let depth = 1
    let index = match.index + match[0].length
    while (index < css.length && depth > 0) {
      if (css[index] === '{') depth += 1
      else if (css[index] === '}') depth -= 1
      index += 1
    }
    ranges.push([match.index, index])
  }
  return ranges
}

function rewriteCss(css, file, lineOffset, report) {
  const skip = printRanges(css)
  return css.replace(DECL, (whole, raw, important = '', offset) => {
    if (skip.some(([start, end]) => offset >= start && offset < end)) return whole
    const px = Number(raw)
    const line = lineOffset + css.slice(0, offset).split('\n').length
    const token = TOKEN_BY_PX.get(px)
    if (!token) {
      report.manual.push(`${file}:${line}  ${px}px（表外，需要人工判断）`)
      return whole
    }
    const changed = TOKEN_PX[token] !== px
    report.changes.push(`${file}:${line}  ${px}px → var(${token})${changed ? `（${TOKEN_PX[token]}px）` : ''}`)
    if (changed) report.resized += 1
    return `font-size: var(${token})${important}`
  })
}

let total = { changes: 0, resized: 0, manual: 0 }
for (const file of files) {
  const source = readFileSync(file, 'utf8')
  const report = { changes: [], manual: [], resized: 0 }
  let output
  if (file.endsWith('.css')) {
    output = rewriteCss(source, file, 0, report)
  } else {
    output = source.replace(/(<style[^>]*>)([\s\S]*?)(<\/style>)/g, (whole, open, body, close, offset) => {
      const lineOffset = source.slice(0, offset).split('\n').length - 1 + open.split('\n').length - 1
      return open + rewriteCss(body, file, lineOffset, report) + close
    })
    // 模板里的内联 style 只报告不改（常和动态绑定混在一起）
    const template = source.split(/<style/)[0]
    for (const match of template.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)) {
      const line = template.slice(0, match.index).split('\n').length
      report.manual.push(`${file}:${line}  模板内联 ${match[1]}px（需要人工处理）`)
    }
  }
  for (const line of report.changes) console.log(line)
  for (const line of report.manual) console.log(`! ${line}`)
  if (!dry && output !== source) writeFileSync(file, output)
  total.changes += report.changes.length
  total.resized += report.resized
  total.manual += report.manual.length
}
console.log(`\n${dry ? '（预演）' : ''}改为 token ${total.changes} 处，其中字号实际变化 ${total.resized} 处；需要人工判断 ${total.manual} 处`)
