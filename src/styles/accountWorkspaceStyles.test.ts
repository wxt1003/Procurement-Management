import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const css = readFileSync(path.resolve('src/styles/account-workspace.css'), 'utf8')

assert.doesNotMatch(css, /:(?:deep|global)\(/, '外置 CSS 不应保留 Vue scoped 伪选择器')
assert.match(
  css,
  /\.grid-date-picker \.p-datepicker-input-icon-container\s*\{\s*display:\s*none;/,
  '日期控件应隐藏 PrimeVue 重复图标',
)
assert.match(
  css,
  /\.account-table \.p-datatable-tbody > tr\.row-add-entry\s*\{\s*position:\s*relative;/,
  '继续添加行必须建立按钮定位上下文',
)
assert.match(
  css,
  /\.add-row-strip\s*\{[^}]*position:\s*absolute;[^}]*inset:\s*5px;/,
  '继续添加按钮应只覆盖所在表格行并保留5px边距',
)
assert.match(
  css,
  /\.deposit-table \.deposit-status-select\.p-disabled\s*\{[^}]*--p-select-disabled-background:\s*transparent;[^}]*background:\s*transparent\s*!important;/s,
  '已抵扣和已退款的禁用下拉框应与待抵扣使用相同底色',
)

console.log('账户页面外置样式作用域与定位回归测试通过')
