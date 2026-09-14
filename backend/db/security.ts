/**
 * 系统安全码：清空日志、工资管理、规格改名共用同一个口令。
 *
 * 注意这里的 hashPassword/verifyPassword 是 pbkdf2 + hex，**与 backend/auth.ts
 * 的 scrypt + base64 是两套互不兼容的方案**，存储格式不同。前者管系统安全码，
 * 后者管用户登录口令，任何时候都不要合并或互相替换。
 */
import crypto from 'node:crypto'
import { createValidationError, getSetting, type AppDatabase } from './core'

export const ATTENDANCE_SALARY_PASSWORD_SETTING = 'attendance_salary_password'

export function requireAttendanceSalaryPassword(db: AppDatabase, password: unknown) {
  const stored = getSetting(db, ATTENDANCE_SALARY_PASSWORD_SETTING)
  if (!stored) throw new Error('请先设置工资访问密码')
  if (!verifyPassword(String(password ?? ''), stored)) throw new Error('工资访问密码错误')
}

/** 系统安全码有没有设过。UI 拿它决定是提示「请先去设置」还是直接要求输入。 */
export function isSecurityCodeSet(db: AppDatabase) {
  return !!getSetting(db, ATTENDANCE_SALARY_PASSWORD_SETTING)
}

/**
 * 校验系统安全码。**和「清空日志 / 工资管理」用的是同一个口令**——
 * 系统里只该有一个安全码，再引入第二套只会让人记不住哪个是哪个。
 * 这里的报错文案按「安全码」写，不沿用工资那套措辞。
 */
export function requireSecurityCode(db: AppDatabase, code: unknown) {
  const stored = getSetting(db, ATTENDANCE_SALARY_PASSWORD_SETTING)
  if (!stored) throw createValidationError('尚未设置系统安全码，请先到「设置 → 系统安全码管理」设置')
  if (!verifyPassword(String(code ?? ''), stored)) throw createValidationError('系统安全码不正确')
}

export function hashPassword(password: string, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.pbkdf2Sync(password, salt, 120_000, 32, 'sha256').toString('hex')
  return `${salt}:${hash}`
}

export function verifyPassword(password: string, stored: string) {
  const [salt, hash] = stored.split(':')
  if (!salt || !hash) return false
  const candidate = hashPassword(password, salt).split(':')[1]
  if (hash.length !== candidate.length) return false
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(candidate, 'hex'))
}
