import crypto from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { URL } from 'node:url'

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

export function extractBearerToken(req: IncomingMessage, url?: URL): string | null {
  const authHeader = req.headers.authorization
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim()
    if (token) return token
  }
  if (url) {
    const queryToken = url.searchParams.get('token')
    if (queryToken && queryToken.trim()) return queryToken.trim()
  }
  return null
}

// In-memory rate limiting for login failures (5 failures / minute per client address)
interface RateLimitRecord {
  failures: number
  resetAt: number
}

const loginRateLimits = new Map<string, RateLimitRecord>()

export function checkLoginRateLimit(clientAddress: string): { allowed: boolean; remainingSeconds?: number } {
  const now = Date.now()
  const record = loginRateLimits.get(clientAddress)
  if (!record) return { allowed: true }

  if (now > record.resetAt) {
    loginRateLimits.delete(clientAddress)
    return { allowed: true }
  }

  if (record.failures >= 5) {
    const remainingSeconds = Math.ceil((record.resetAt - now) / 1000)
    return { allowed: false, remainingSeconds }
  }

  return { allowed: true }
}

export function recordFailedLoginAttempt(clientAddress: string): void {
  const now = Date.now()
  const record = loginRateLimits.get(clientAddress)

  if (!record || now > record.resetAt) {
    loginRateLimits.set(clientAddress, {
      failures: 1,
      resetAt: now + 60 * 1000,
    })
  } else {
    record.failures += 1
  }
}

export function resetFailedLoginAttempt(clientAddress: string): void {
  loginRateLimits.delete(clientAddress)
}
