/**
 * 操作日志的内容是服务端拼的 HTML：用户输入的部分已经转义，只有 <strong> 这类强调标签是有意保留的。
 * 日志页用 v-html 渲染它，所以这里再做一道白名单：只放行不带属性的几个强调标签，
 * 其余的 < > 一律转成文本。即使哪天服务端漏转义了一处，也执行不了脚本。
 *
 * 不用 innerHTML 解析：<img src=x onerror=…> 赋给 innerHTML 时，哪怕元素没挂到页面上也会执行。
 */
const ALLOWED_TAG = /<\/?(?:strong|b|em|br)\s*\/?>/gi

export function sanitizeLogHtml(html: string) {
  const source = String(html ?? '')
  let result = ''
  let last = 0
  for (const match of source.matchAll(ALLOWED_TAG)) {
    result += escapeAngles(source.slice(last, match.index)) + match[0].toLowerCase().replace(/\s+/g, '')
    last = (match.index ?? 0) + match[0].length
  }
  return result + escapeAngles(source.slice(last))
}

/** 日志内容的纯文本（检索、导出、判断操作类型用） */
export function logHtmlToText(html: string) {
  return decodeEntities(String(html ?? '').replace(/<[^>]*>/g, ''))
}

function escapeAngles(text: string) {
  return text.replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

const NAMED_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

function decodeEntities(text: string) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole
  })
}
