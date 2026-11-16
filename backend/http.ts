import type { IncomingMessage, ServerResponse } from 'node:http'

/**
 * 允许跨域访问 API 的页面来源：
 * · null      —— Electron 从 file:// 加载页面（本机和局域网客户端都是这样）
 * · 本机回环 —— 开发时的 Vite（localhost / 127.0.0.1 任意端口）
 * · PROCUREMENT_CORS_ORIGINS 环境变量里逗号分隔的额外来源
 * 以前是 *：局域网里任何网页都能读到不需要登录的接口
 */
function isAllowedOrigin(origin: string) {
  if (origin === 'null') return true
  if (/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin)) return true
  const extra = String(process.env.PROCUREMENT_CORS_ORIGINS ?? '').split(',').map(item => item.trim()).filter(Boolean)
  return extra.includes(origin)
}

export function setCorsHeaders(res: ServerResponse, req?: IncomingMessage) {
  const origin = String(req?.headers.origin ?? '')
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Vary', 'Origin')
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS')
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-Connection-Password, X-Client-Id, X-Client-Version, X-Database-Generation, X-Request-Id, X-Store-Id, Last-Event-ID',
  )
  res.setHeader('Access-Control-Expose-Headers', 'X-Request-Id')
}

export function readOptionalNumber(value: string | null) {
  if (value == null || value === '') return undefined
  const number = Number(value)
  return Number.isFinite(number) ? number : undefined
}

export function readRouteId(pathname: string, prefix: string) {
  const id = Number(pathname.slice(prefix.length))
  if (!Number.isInteger(id) || id <= 0) throw new Error('无效的 ID')
  return id
}

/**
 * 请求体上限。最大的正常请求是整天的流水 / 盘点导入预检，远小于这个值；
 * 不设上限时一个超大请求就能把服务进程（店里某台电脑）的内存撑爆，所有客户端一起停
 */
export const MAX_JSON_BODY_BYTES = 10 * 1024 * 1024

function requestError(statusCode: number, code: string, message: string) {
  const error = new Error(message) as Error & { statusCode: number; code: string }
  error.statusCode = statusCode
  error.code = code
  return error
}

export async function readJsonBody(req: IncomingMessage) {
  const declared = Number(req.headers['content-length'] ?? 0)
  if (declared > MAX_JSON_BODY_BYTES) throw requestError(413, 'PAYLOAD_TOO_LARGE', '请求内容过大')
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.length
    if (size > MAX_JSON_BODY_BYTES) throw requestError(413, 'PAYLOAD_TOO_LARGE', '请求内容过大')
    chunks.push(buffer)
  }
  if (chunks.length === 0) return {}
  const raw = Buffer.concat(chunks).toString('utf8')
  if (!raw.trim()) return {}
  try {
    return JSON.parse(raw)
  } catch {
    throw requestError(400, 'INVALID_JSON', '请求内容不是合法的 JSON')
  }
}

export function sendJson(res: ServerResponse, statusCode: number, payload: unknown) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(payload))
}
