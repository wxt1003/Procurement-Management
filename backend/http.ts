import type { IncomingMessage, ServerResponse } from 'node:http'

export function setCorsHeaders(res: ServerResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS')
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-Client-Id, X-Client-Version, X-Database-Generation, X-Request-Id, X-Store-Id, Last-Event-ID',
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

export async function readJsonBody(req: IncomingMessage) {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  if (chunks.length === 0) return {}
  const raw = Buffer.concat(chunks).toString('utf8')
  if (!raw.trim()) return {}
  return JSON.parse(raw)
}

export function sendJson(res: ServerResponse, statusCode: number, payload: unknown) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(payload))
}
