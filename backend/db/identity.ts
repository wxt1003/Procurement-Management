/**
 * 组织、用户与会话（organizations / users / user_sessions）。
 *
 * 这里不做口令哈希：调用方（backend/server.ts）用 backend/auth.ts 的 scrypt 方案
 * 算好 passwordHash 再传进来。不要引入 db/security.ts 的 pbkdf2——两套不兼容。
 */
import {
  type AuthSetupInput,
  type CreateUserInput,
  type Organization,
  type UpdateUserInput,
  type User,
  type UserPushConfig,
  type UserPushConfigInput,
  type UserSession,
} from '../models'
import {
  type AppDatabase,
  escapeHtml,
  nowLocal,
  createValidationError,
} from './core'
import {
  writeLog,
} from './log'

export function ensureDefaultOrganization(db: AppDatabase, customName?: string): Organization {
  const name = (typeof customName === 'string' && customName.trim()) ? customName.trim() : '默认组织'
  const now = nowLocal()
  let row = db.prepare('SELECT id, name, code, is_active as isActive, created_at as createdAt, updated_at as updatedAt FROM organizations WHERE name = ?').get(name) as any
  if (row) {
    return {
      id: row.id,
      name: row.name,
      code: row.code,
      isActive: Boolean(row.isActive),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }
  }
  const result = db.prepare(`
    INSERT INTO organizations (name, code, is_active, created_at, updated_at)
    VALUES (?, 'DEFAULT', 1, ?, ?)
  `).run(name, now, now)

  return {
    id: Number(result.lastInsertRowid),
    name,
    code: 'DEFAULT',
    isActive: true,
    createdAt: now,
    updatedAt: now,
  }
}

export function getOrganizations(db: AppDatabase): Organization[] {
  const rows = db.prepare('SELECT id, name, code, is_active as isActive, created_at as createdAt, updated_at as updatedAt FROM organizations ORDER BY id ASC').all() as any[]
  return rows.map(r => ({
    id: r.id,
    name: r.name,
    code: r.code,
    isActive: Boolean(r.isActive),
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  }))
}

export function createOrganization(db: AppDatabase, input: { name?: unknown; code?: unknown }): Organization {
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  const code = typeof input.code === 'string' ? input.code.trim() : ''
  if (!name) throw createValidationError('组织名称不能为空')

  const existing = db.prepare('SELECT id, name, code, is_active as isActive, created_at as createdAt, updated_at as updatedAt FROM organizations WHERE LOWER(name) = LOWER(?)').get(name) as any
  if (existing) {
    return {
      id: existing.id,
      name: existing.name,
      code: existing.code,
      isActive: Boolean(existing.isActive),
      createdAt: existing.createdAt,
      updatedAt: existing.updatedAt,
    }
  }

  const now = nowLocal()
  const result = db.prepare(`
    INSERT INTO organizations (name, code, is_active, created_at, updated_at)
    VALUES (?, ?, 1, ?, ?)
  `).run(name, code || 'ORG', now, now)

  return {
    id: Number(result.lastInsertRowid),
    name,
    code: code || 'ORG',
    isActive: true,
    createdAt: now,
    updatedAt: now,
  }
}

export function updateOrganization(db: AppDatabase, id: unknown, input: { name?: unknown; code?: unknown }): Organization {
  const orgId = Number(id)
  if (!orgId) throw createValidationError('无效的组织 ID')
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  if (!name) throw createValidationError('组织名称不能为空')
  const existing = db.prepare('SELECT id FROM organizations WHERE LOWER(name) = LOWER(?) AND id != ?').get(name, orgId)
  if (existing) throw createValidationError('已存在同名组织')
  const now = nowLocal()
  db.prepare('UPDATE organizations SET name = ?, updated_at = ? WHERE id = ?').run(name, now, orgId)
  const row = db.prepare('SELECT id, name, code, is_active as isActive, created_at as createdAt, updated_at as updatedAt FROM organizations WHERE id = ?').get(orgId) as any
  if (!row) throw createValidationError('组织不存在')
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    isActive: Boolean(row.isActive),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

export function deleteOrganization(db: AppDatabase, id: unknown): { success: boolean } {
  const orgId = Number(id)
  if (!orgId) throw createValidationError('无效的组织 ID')
  const userCountRow = db.prepare('SELECT COUNT(*) as count FROM users WHERE organization_id = ?').get(orgId) as { count: number }
  if (userCountRow && userCountRow.count > 0) {
    throw createValidationError(`该组织下仍有 ${userCountRow.count} 名用户，无法删除`)
  }
  const totalOrgs = db.prepare('SELECT COUNT(*) as count FROM organizations').get() as { count: number }
  if (totalOrgs && totalOrgs.count <= 1) {
    throw createValidationError('系统至少需要保留一个组织')
  }
  db.prepare('DELETE FROM organizations WHERE id = ?').run(orgId)
  return { success: true }
}

export function countUsers(db: AppDatabase): number {
  const row = db.prepare('SELECT COUNT(*) as count FROM users').get() as { count: number }
  return row?.count ?? 0
}

export const DEFAULT_PUSHPLUS_CHANNEL = 'clawbot'

export function normalizePushPlusToken(raw: unknown): string {
  const token = String(raw ?? '').trim()
  if (!token) return ''
  if (token.length > 128) throw createValidationError('PushPlus Token 长度不能超过 128 位')
  if (/\s/.test(token)) throw createValidationError('PushPlus Token 不能包含空格或换行')
  return token
}

export function normalizePushPlusChannel(raw: unknown): string {
  const channel = String(raw ?? '').trim().toLowerCase()
  if (!channel) return DEFAULT_PUSHPLUS_CHANNEL
  if (!/^[a-z0-9_-]{1,32}$/.test(channel)) {
    throw createValidationError('PushPlus 渠道名仅支持字母、数字、下划线或短横线')
  }
  return channel
}

export function mapUserRow(row: any): User {
  return {
    id: row.id,
    username: row.username,
    displayName: row.displayName,
    avatar: row.avatar || '',
    pushplusConfigured: Boolean(row.pushplusConfigured),
    organizationId: row.organizationId,
    organizationName: row.organizationName || '默认组织',
    isActive: Boolean(row.isActive),
    isSystemAdmin: Boolean(row.isSystemAdmin),
    lastLoginAt: row.lastLoginAt || null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

const USER_PUSH_CONFIGURED_SQL =
  "CASE WHEN COALESCE(u.pushplus_enabled, 1) = 1 AND TRIM(COALESCE(u.pushplus_token, '')) <> '' THEN 1 ELSE 0 END as pushplusConfigured"

export function getUsers(db: AppDatabase): User[] {
  const rows = db.prepare(`
    SELECT u.id, u.username, u.display_name as displayName, u.avatar as avatar, ${USER_PUSH_CONFIGURED_SQL},
           u.organization_id as organizationId,
           o.name as organizationName, u.is_active as isActive, u.is_system_admin as isSystemAdmin,
           u.last_login_at as lastLoginAt, u.created_at as createdAt, u.updated_at as updatedAt
    FROM users u
    LEFT JOIN organizations o ON u.organization_id = o.id
    ORDER BY u.id ASC
  `).all()
  return rows.map(mapUserRow)
}

export function getUserById(db: AppDatabase, id: number): User | null {
  const row = db.prepare(`
    SELECT u.id, u.username, u.display_name as displayName, u.avatar as avatar, ${USER_PUSH_CONFIGURED_SQL},
           u.organization_id as organizationId,
           o.name as organizationName, u.is_active as isActive, u.is_system_admin as isSystemAdmin,
           u.last_login_at as lastLoginAt, u.created_at as createdAt, u.updated_at as updatedAt
    FROM users u
    LEFT JOIN organizations o ON u.organization_id = o.id
    WHERE u.id = ?
  `).get(id)
  return row ? mapUserRow(row) : null
}

export function getUserByUsername(db: AppDatabase, username: string): (User & { passwordHash: string }) | null {
  const row = db.prepare(`
    SELECT u.id, u.username, u.display_name as displayName, u.avatar as avatar, ${USER_PUSH_CONFIGURED_SQL},
           u.password_hash as passwordHash,
           u.organization_id as organizationId, o.name as organizationName, u.is_active as isActive,
           u.is_system_admin as isSystemAdmin, u.last_login_at as lastLoginAt, u.created_at as createdAt,
           u.updated_at as updatedAt
    FROM users u
    LEFT JOIN organizations o ON u.organization_id = o.id
    WHERE LOWER(u.username) = LOWER(?)
  `).get(username) as any
  if (!row) return null
  return {
    ...mapUserRow(row),
    passwordHash: row.passwordHash,
  }
}

export function getUserPushConfig(db: AppDatabase, userId: number): UserPushConfig {
  const row = db.prepare(`
    SELECT id, COALESCE(pushplus_token, '') AS token,
           COALESCE(NULLIF(TRIM(pushplus_channel), ''), ?) AS channel,
           COALESCE(pushplus_enabled, 1) AS enabled
    FROM users
    WHERE id = ?
  `).get(DEFAULT_PUSHPLUS_CHANNEL, userId) as { id: number; token: string; channel: string; enabled: number } | undefined
  if (!row) throw createValidationError(`用户 ID ${userId} 不存在`)
  return {
    token: String(row.token ?? ''),
    channel: String(row.channel || DEFAULT_PUSHPLUS_CHANNEL),
    enabled: Boolean(row.enabled),
  }
}

export function setUserPushConfig(db: AppDatabase, userId: number, input: UserPushConfigInput): UserPushConfig {
  const user = getUserById(db, userId)
  if (!user) throw createValidationError(`用户 ID ${userId} 不存在`)
  const current = getUserPushConfig(db, userId)
  const token = input.token === undefined ? current.token : normalizePushPlusToken(input.token)
  const channel = input.channel === undefined ? current.channel : normalizePushPlusChannel(input.channel)
  const enabled = input.enabled === undefined ? current.enabled : Boolean(input.enabled)
  const now = nowLocal()
  db.prepare(`
    UPDATE users
    SET pushplus_token = ?, pushplus_channel = ?, pushplus_enabled = ?, updated_at = ?
    WHERE id = ?
  `).run(token, channel, enabled ? 1 : 0, now, userId)
  const statusText = token ? (enabled ? `已启用 (${escapeHtml(channel)})` : '已暂停') : '已清空'
  writeLog(db, `更新微信推送配置: ${escapeHtml(user.displayName)} · ${statusText}`, 'auth')
  return { token, channel, enabled }
}

export interface UserPushTarget {
  userId: number
  displayName: string
  token: string
  channel: string
  enabled: boolean
  isActive: boolean
}

export function getUserPushTarget(db: AppDatabase, userId: number): UserPushTarget | null {
  if (!userId || userId <= 0) return null
  const row = db.prepare(`
    SELECT id AS userId, display_name AS displayName,
           COALESCE(pushplus_token, '') AS token,
           COALESCE(NULLIF(TRIM(pushplus_channel), ''), ?) AS channel,
           COALESCE(pushplus_enabled, 1) AS enabled,
           is_active AS isActive
    FROM users
    WHERE id = ?
  `).get(DEFAULT_PUSHPLUS_CHANNEL, userId) as {
    userId: number
    displayName: string
    token: string
    channel: string
    enabled: number
    isActive: number
  } | undefined
  if (!row) return null
  return {
    userId: Number(row.userId),
    displayName: String(row.displayName ?? ''),
    token: String(row.token ?? '').trim(),
    channel: String(row.channel || DEFAULT_PUSHPLUS_CHANNEL),
    enabled: Boolean(row.enabled),
    isActive: Boolean(row.isActive),
  }
}

export function setupInitialAdmin(
  db: AppDatabase,
  input: AuthSetupInput,
  passwordHash: string,
): User {
  const totalUsers = countUsers(db)
  if (totalUsers > 0) {
    const err = new Error('系统已有用户，不能进行重复初始化')
    ;(err as any).statusCode = 409
    ;(err as any).errorCode = 'SETUP_NOT_ALLOWED'
    throw err
  }

  const username = typeof input.username === 'string' ? input.username.trim() : ''
  const displayName = typeof input.displayName === 'string' ? input.displayName.trim() : ''
  const orgName = typeof input.organizationName === 'string' ? input.organizationName.trim() : ''

  if (!username) throw createValidationError('用户名不能为空')
  if (!displayName) throw createValidationError('显示名称不能为空')

  const now = nowLocal()

  return db.transaction(() => {
    const org = ensureDefaultOrganization(db, orgName)
    const result = db.prepare(`
      INSERT INTO users (
        username, display_name, password_hash, organization_id, is_active, is_system_admin, last_login_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 1, 1, ?, ?, ?)
    `).run(username, displayName, passwordHash, org.id, now, now, now)

    const userId = Number(result.lastInsertRowid)
    writeLog(db, `初始化系统管理员用户: ${escapeHtml(username)} (${escapeHtml(displayName)})`, 'auth')
    return getUserById(db, userId)!
  })()
}

export function createUser(
  db: AppDatabase,
  input: CreateUserInput,
  passwordHash: string,
): User {
  const username = typeof input.username === 'string' ? input.username.trim() : ''
  const displayName = typeof input.displayName === 'string' ? input.displayName.trim() : ''
  const avatar = typeof input.avatar === 'string' ? input.avatar : ''
  const orgIdInput = Number(input.organizationId)
  const isSystemAdmin = input.isSystemAdmin === true || input.isSystemAdmin === 1 ? 1 : 0

  if (!username) throw createValidationError('用户名不能为空')
  if (!displayName) throw createValidationError('显示名称不能为空')

  const existing = getUserByUsername(db, username)
  if (existing) throw createValidationError('用户名已存在')

  const org = orgIdInput > 0 ? { id: orgIdInput } : ensureDefaultOrganization(db)
  const now = nowLocal()

  const result = db.prepare(`
    INSERT INTO users (
      username, display_name, avatar, password_hash, organization_id, is_active, is_system_admin, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)
  `).run(username, displayName, avatar, passwordHash, org.id, isSystemAdmin, now, now)

  const userId = Number(result.lastInsertRowid)
  writeLog(db, `创建新用户: ${escapeHtml(username)} (${escapeHtml(displayName)})`, 'auth')
  return getUserById(db, userId)!
}

export function updateUser(
  db: AppDatabase,
  id: number,
  input: UpdateUserInput,
): User {
  const user = getUserById(db, id)
  if (!user) throw createValidationError(`用户 ID ${id} 不存在`)

  const displayName = typeof input.displayName === 'string' && input.displayName.trim() ? input.displayName.trim() : user.displayName
  const avatar = typeof input.avatar === 'string' ? input.avatar : user.avatar || ''
  const orgId = Number(input.organizationId) > 0 ? Number(input.organizationId) : user.organizationId
  const isSystemAdmin = typeof input.isSystemAdmin === 'boolean' ? (input.isSystemAdmin ? 1 : 0) : (user.isSystemAdmin ? 1 : 0)

  if (user.isSystemAdmin && isSystemAdmin === 0) {
    const adminCount = db.prepare('SELECT COUNT(*) as count FROM users WHERE is_system_admin = 1 AND is_active = 1 AND id <> ?').get(id) as { count: number }
    if (adminCount.count < 1) {
      throw createValidationError('无法取消管理员权限，至少需保留一个启用的系统管理员')
    }
  }

  const now = nowLocal()
  db.prepare(`
    UPDATE users
    SET display_name = ?, avatar = ?, organization_id = ?, is_system_admin = ?, updated_at = ?
    WHERE id = ?
  `).run(displayName, avatar, orgId, isSystemAdmin, now, id)

  writeLog(db, `更新用户信息: ID ${id} (${escapeHtml(displayName)})`, 'auth')
  return getUserById(db, id)!
}

export function setUserStatus(
  db: AppDatabase,
  targetUserId: number,
  isActive: boolean,
  operatorUserId: number,
): User {
  const targetUser = getUserById(db, targetUserId)
  if (!targetUser) throw createValidationError(`用户 ID ${targetUserId} 不存在`)

  if (!isActive) {
    if (targetUserId === operatorUserId) {
      throw createValidationError('不能禁用自己')
    }
    if (targetUser.isSystemAdmin) {
      const activeAdminCount = db.prepare('SELECT COUNT(*) as count FROM users WHERE is_system_admin = 1 AND is_active = 1 AND id <> ?').get(targetUserId) as { count: number }
      if (activeAdminCount.count < 1) {
        throw createValidationError('不能禁用最后一个启用的系统管理员')
      }
    }
  }

  const now = nowLocal()
  const activeValue = isActive ? 1 : 0
  db.prepare(`
    UPDATE users SET is_active = ?, updated_at = ? WHERE id = ?
  `).run(activeValue, now, targetUserId)

  if (!isActive) {
    revokeAllUserSessions(db, targetUserId)
  }

  writeLog(db, `${isActive ? '启用' : '禁用'}用户: ${escapeHtml(targetUser.username)} (ID ${targetUserId})`, 'auth')
  return getUserById(db, targetUserId)!
}

export function setUserPassword(
  db: AppDatabase,
  userId: number,
  passwordHash: string,
): void {
  const user = getUserById(db, userId)
  if (!user) throw createValidationError(`用户 ID ${userId} 不存在`)

  const now = nowLocal()
  db.prepare(`
    UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?
  `).run(passwordHash, now, userId)

  revokeAllUserSessions(db, userId)
  writeLog(db, `重置/修改用户密码: ${escapeHtml(user.username)} (ID ${userId})`, 'auth')
}

export function updateUserLastLogin(db: AppDatabase, userId: number): void {
  const now = nowLocal()
  db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(now, userId)
}

export function createUserSession(
  db: AppDatabase,
  userId: number,
  tokenHash: string,
  expiresAt: string,
  userAgent = '',
  clientAddress = '',
): UserSession {
  const now = nowLocal()
  const result = db.prepare(`
    INSERT INTO user_sessions (
      user_id, token_hash, expires_at, created_at, last_seen_at, revoked_at, user_agent, client_address
    ) VALUES (?, ?, ?, ?, ?, '', ?, ?)
  `).run(userId, tokenHash, expiresAt, now, now, userAgent, clientAddress)

  return {
    id: Number(result.lastInsertRowid),
    userId,
    tokenHash,
    expiresAt,
    createdAt: now,
    lastSeenAt: now,
    revokedAt: '',
    userAgent,
    clientAddress,
  }
}

export function findValidSessionByTokenHash(
  db: AppDatabase,
  tokenHash: string,
): (UserSession & { user: User }) | null {
  const nowIso = new Date().toISOString()
  const row = db.prepare(`
    SELECT s.id as sessionId, s.user_id as userId, s.token_hash as tokenHash, s.expires_at as expiresAt,
           s.created_at as sessionCreatedAt, s.last_seen_at as lastSeenAt, s.revoked_at as revokedAt,
           s.user_agent as userAgent, s.client_address as clientAddress,
           u.id as id, u.username as username, u.display_name as displayName, u.avatar as avatar, ${USER_PUSH_CONFIGURED_SQL}, u.organization_id as organizationId,
           o.name as organizationName, u.is_active as isActive, u.is_system_admin as isSystemAdmin,
           u.last_login_at as lastLoginAt, u.created_at as createdAt, u.updated_at as updatedAt
    FROM user_sessions s
    JOIN users u ON s.user_id = u.id
    LEFT JOIN organizations o ON u.organization_id = o.id
    WHERE s.token_hash = ? AND s.revoked_at = '' AND s.expires_at > ? AND u.is_active = 1
  `).get(tokenHash, nowIso) as any

  if (!row) return null

  const session: UserSession = {
    id: row.sessionId,
    userId: row.userId,
    tokenHash: row.tokenHash,
    expiresAt: row.expiresAt,
    createdAt: row.sessionCreatedAt,
    lastSeenAt: row.lastSeenAt,
    revokedAt: row.revokedAt,
    userAgent: row.userAgent,
    clientAddress: row.clientAddress,
  }

  const user = mapUserRow(row)

  return { ...session, user }
}

export function touchUserSession(db: AppDatabase, sessionId: number): void {
  const now = nowLocal()
  db.prepare('UPDATE user_sessions SET last_seen_at = ? WHERE id = ?').run(now, sessionId)
}

export function revokeSession(db: AppDatabase, tokenHash: string): void {
  const now = nowLocal()
  db.prepare("UPDATE user_sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at = ''").run(now, tokenHash)
}

export function revokeAllUserSessions(db: AppDatabase, userId: number): void {
  const now = nowLocal()
  db.prepare("UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at = ''").run(now, userId)
}

export function revokeOtherUserSessions(db: AppDatabase, userId: number, currentTokenHash: string): void {
  const now = nowLocal()
  db.prepare("UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND token_hash <> ? AND revoked_at = ''").run(now, userId, currentTokenHash)
}
