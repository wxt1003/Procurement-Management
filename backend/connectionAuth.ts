import crypto from 'node:crypto'
import type { IncomingMessage } from 'node:http'

export const CONNECTION_PASSWORD_HEADER = 'X-Connection-Password'

export function validateConnectionPassword(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !/^[\x21-\x7e]{8,128}$/.test(value)) {
    throw new Error('连接密码需为 8–128 位英文字母、数字或符号，不含空格')
  }
}

/** A fixed-size comparison; no database reads, KDFs or file scans on the request path. */
export function createConnectionAuth(password?: string) {
  let expected: Buffer | undefined
  const setPassword = (value: string) => {
    validateConnectionPassword(value)
    expected = crypto.createHash('sha256').update(value).digest()
  }
  if (password !== undefined) setPassword(password)
  return {
    setPassword,
    accepts(req: IncomingMessage) {
      if (!expected) return true
      const value = req.headers[CONNECTION_PASSWORD_HEADER.toLowerCase()]
      if (typeof value !== 'string' || value.length > 128) return false
      return crypto.timingSafeEqual(expected, crypto.createHash('sha256').update(value).digest())
    },
  }
}
