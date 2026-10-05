import crypto from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { URL } from 'node:url'
import { createAttemptLimiter } from './rateLimit'

const SCRYPT_N = 16384
const SCRYPT_R = 8
const SCRYPT_P = 1
const KEY_LEN = 64

export function hashPassword(password: string): string {
  const saltBuffer = crypto.randomBytes(16)
  const saltBase64 = saltBuffer.toString('base64')
  const derivedKey = crypto.scryptSync(password, saltBuffer, KEY_LEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  })
  const hash = derivedKey.toString('base64')
  return `scrypt$N=${SCRYPT_N},r=${SCRYPT_R},p=${SCRYPT_P}$${saltBase64}$${hash}`
}

export function verifyPassword(password: string, passwordHash: string): boolean {
  if (!passwordHash || !passwordHash.startsWith('scrypt$')) {
    return false
  }
  try {
    const parts = passwordHash.split('$')
    if (parts.length !== 4) return false

    const paramsStr = parts[1] // e.g. "N=16384,r=8,p=1"
    const saltBase64 = parts[2]
    const originalHashBase64 = parts[3]

    const params: Record<string, number> = {}
    for (const item of paramsStr.split(',')) {
      const [k, v] = item.split('=')
      if (k && v) params[k] = Number(v)
    }

    const n = params.N || SCRYPT_N
    const r = params.r || SCRYPT_R
    const p = params.p || SCRYPT_P

    const salt = Buffer.from(saltBase64, 'base64')
    const originalHash = Buffer.from(originalHashBase64, 'base64')

    const derivedKey = crypto.scryptSync(password, salt, originalHash.length, {
      N: n,
      r,
      p,
    })

    return crypto.timingSafeEqual(originalHash, derivedKey)
  } catch {
    return false
  }
}

export function validatePassword(password: unknown): { valid: boolean; message?: string } {
  if (typeof password !== 'string') {
    return { valid: false, message: '密码必须为字符串' }
  }
  if (password.length < 8) {
    return { valid: false, message: '密码长度至少为 8 位' }
  }
  if (password.trim().length === 0) {
    return { valid: false, message: '密码不能全为空格' }
  }
  return { valid: true }
}

export function generateToken(): string {
  return crypto.randomBytes(32).toString('hex')
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex')
}

/**
 * 取会话 token：只认 Authorization 请求头。
 * 唯一例外是 SSE（/api/events）——EventSource 不能带请求头，只能把 token 放在查询参数里。
 * 以前所有接口都接受 ?token=，7 天有效的会话会出现在各种 URL 日志里。
 */
export function extractBearerToken(req: IncomingMessage, url?: URL): string | null {
  const authHeader = req.headers.authorization
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim()
    if (token) return token
  }
  if (url && url.pathname === '/api/events') {
    const queryToken = url.searchParams.get('token')
    if (queryToken && queryToken.trim()) return queryToken.trim()
  }
  return null
}

// 登录失败限流：同一客户端地址 1 分钟内失败 5 次即锁到窗口结束
const loginLimiter = createAttemptLimiter(5, 60 * 1000)

export function checkLoginRateLimit(clientAddress: string): { allowed: boolean; remainingSeconds?: number } {
  return loginLimiter.check(clientAddress)
}

export function recordFailedLoginAttempt(clientAddress: string): void {
  loginLimiter.fail(clientAddress)
}

export function resetFailedLoginAttempt(clientAddress: string): void {
  loginLimiter.reset(clientAddress)
}
