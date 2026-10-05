/**
 * 失败次数限流：同一个 key 在窗口内失败满 max 次，窗口结束前一律拒绝。
 * 登录（按客户端地址）、系统安全码 / 重建密码校验（按用户）共用。
 * 只放内存：服务重启清零可以接受，这里防的是在线暴力尝试。
 */
export interface AttemptLimiter {
  check(key: string): { allowed: boolean; remainingSeconds?: number }
  fail(key: string): void
  reset(key: string): void
}

export function createAttemptLimiter(max = 5, windowMs = 60_000): AttemptLimiter {
  const records = new Map<string, { failures: number; resetAt: number }>()
  return {
    check(key) {
      const now = Date.now()
      const record = records.get(key)
      if (!record) return { allowed: true }
      if (now > record.resetAt) {
        records.delete(key)
        return { allowed: true }
      }
      if (record.failures >= max) return { allowed: false, remainingSeconds: Math.ceil((record.resetAt - now) / 1000) }
      return { allowed: true }
    },
    fail(key) {
      const now = Date.now()
      const record = records.get(key)
      if (!record || now > record.resetAt) records.set(key, { failures: 1, resetAt: now + windowMs })
      else record.failures += 1
    },
    reset(key) {
      records.delete(key)
    },
  }
}

export function tooManyAttemptsError(remainingSeconds = 60) {
  const error = new Error(`尝试失败次数过多，请 ${remainingSeconds} 秒后再试`) as Error & { statusCode: number; code: string }
  error.statusCode = 429
  error.code = 'TOO_MANY_REQUESTS'
  return error
}
