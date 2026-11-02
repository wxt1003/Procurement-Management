import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from '@babel/parser'

const protectedNames = new Set([
  'AGING_BUCKETS', 'AGING_BAR_CAP_DAYS', 'SPECS', 'METHODS', 'REMARKS', 'rng', 'dateAgo',
  'cents', 'sumMoney', 'daysSince', 'bucketOf', 'agingChip', 'barWidth', 'loaded',
  'fmtAmount', 'typeLabel', 'typeClass', 'amountClass', 'matchCustomerLedger', 'compute',
  'setFilter', 'setActive', 'balanceKind', 'customerLedgers', 'customerTransactions',
  'txDescription', 'smartDate', 'buildAddressListHtml', 'buildTxSectionHtml', 'openPrint',
])
function core(file) {
  const html = readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
  const source = html.match(/<script>([\s\S]*?)<\/script>/)[1]
  const tree = parse(source)
  const found = new Map()
  function walk(node) {
    if (!node || typeof node !== 'object') return
    const name = node.type === 'FunctionDeclaration' || node.type === 'VariableDeclarator' ? node.id?.name : null
    if (protectedNames.has(name)) found.set(name, source.slice(node.start, node.end))
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(walk)
      else if (value && typeof value === 'object') walk(value)
    }
  }
  walk(tree)
  return found
}
const before = core('.taste-skill/customer/original.html')
const after = core('specs/002-inventory/prototypes/customer-view-v1.html')
for (const name of protectedNames) {
  assert.ok(before.has(name) && after.has(name), `Missing ${name}`)
  assert.equal(after.get(name), before.get(name), `Business logic changed: ${name}`)
}
console.log(`${protectedNames.size} 个核心数据 / 业务函数与改版前逐字一致（仅归一化换行符）`)
