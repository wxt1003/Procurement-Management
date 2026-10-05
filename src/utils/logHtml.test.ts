import assert from 'node:assert/strict'
import { logHtmlToText, sanitizeLogHtml } from './logHtml'

// 服务端正常拼出来的日志：强调标签保留，已转义的实体原样保留
assert.equal(
  sanitizeLogHtml('销售出库单过账：<strong>XSCKD-20261005-0001</strong>（张&amp;李）'),
  '销售出库单过账：<strong>XSCKD-20261005-0001</strong>（张&amp;李）',
)
assert.equal(sanitizeLogHtml('a<BR/>b'), 'a<br/>b')

// 任何带属性的标签、脚本、事件处理都变成文本
assert.equal(sanitizeLogHtml('<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;')
assert.equal(sanitizeLogHtml('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;')
assert.equal(sanitizeLogHtml('<strong onclick="x()">a</strong>'), '&lt;strong onclick="x()"&gt;a</strong>')
assert.equal(sanitizeLogHtml('<svg/onload=alert(1)>'), '&lt;svg/onload=alert(1)&gt;')
assert.ok(!/<(?!\/?(strong|b|em|br)\b)/i.test(sanitizeLogHtml('<a href="javascript:x"><strong>ok</strong></a><iframe>')))

// 纯文本
assert.equal(logHtmlToText('删除：<strong>A&amp;B</strong> &lt;x&gt; &#x4e2d;'), '删除：A&B <x> 中')

console.log('✅ logHtml tests passed')
