/** 登录后的账号相关接口：本人会话、组织（门店）、用户、权限、仓库、门店列表 */
import {
  PERMISSION_DEFINITIONS,
  countUsersWithPermission,
  createOrganization,
  deleteOrganization,
  getManagedWarehouses,
  getOrganizations,
  getUserById,
  getUserByUsername,
  getUserPermissions,
  getUserPushConfig,
  getUsers,
  getWarehouses,
  createUser,
  normalizePushPlusChannel,
  normalizePushPlusToken,
  revokeSession,
  setUserPassword,
  setUserPermissions,
  setUserPushConfig,
  setUserStatus,
  updateOrganization,
  updateUser,
  updateWarehouse,
} from '../db'
import { getStore, listStores, storeDbExists, storeIdOfUser } from '../db/stores'
import { hashPassword, validatePassword, verifyPassword } from '../auth'
import { httpError } from '../apiContext'
import { formatTestMemoPush, sendPushPlusMessage } from '../pushplus'
import type { RouteDef } from '../router'

function validationError(message: string | undefined) {
  return httpError(422, 'VALIDATION_ERROR', message ?? '参数无效')
}

async function sendTestPushForUser(db: Parameters<typeof getUserPushConfig>[0], userId: number, rawBody: any) {
  const targetUser = getUserById(db, userId)
  if (!targetUser) throw validationError('用户不存在')
  const saved = getUserPushConfig(db, userId)
  const token = rawBody?.token !== undefined ? normalizePushPlusToken(rawBody.token) : saved.token
  const channel = rawBody?.channel !== undefined ? normalizePushPlusChannel(rawBody.channel) : saved.channel
  if (!token) throw validationError('请先填写 PushPlus Token')
  const result = await sendPushPlusMessage({ token, channel }, formatTestMemoPush(targetUser.displayName, channel))
  if (!result.ok) {
    throw httpError(502, 'PUSHPLUS_SEND_FAILED', `PushPlus 推送失败：${result.error || '请检查 Token 与渠道配置'}`)
  }
  return { success: true, messageId: result.messageId ?? '', channel }
}

/**
 * 这一组都不做客户端版本校验（versionCheck: false）：改造前它们排在版本校验之前，
 * 而且登出、改密码这类操作在客户端版本落后时也应该能做。
 */
export const identityRoutes: RouteDef[] = [
  { method: 'GET', path: '/api/auth/me', auth: 'user', versionCheck: false, handler: ({ user }) => user },

  {
    method: 'POST', path: '/api/auth/logout', auth: 'user', versionCheck: false,
    handler: ({ req, db }) => {
      const tokenHash = (req as any).currentTokenHash
      if (tokenHash) revokeSession(db, tokenHash)
      return { success: true }
    },
  },

  {
    method: 'PUT', path: '/api/auth/password', auth: 'user', versionCheck: false,
    handler: async ({ body, db, user }) => {
      const data = await body()
      const oldPassword = String(data?.oldPassword ?? '')
      const newPassword = String(data?.newPassword ?? '')
      const passwordValidation = validatePassword(newPassword)
      if (!passwordValidation.valid) throw validationError(passwordValidation.message)

      const userWithHash = getUserByUsername(db, user.username)
      // 422 不是 401：人是登录着的，只是原密码填错了。401 会让前端当成登录失效、直接踢回登录页
      if (!userWithHash || !verifyPassword(oldPassword, userWithHash.passwordHash)) {
        throw httpError(422, 'INVALID_CREDENTIALS', '原密码错误')
      }
      // 改完密码，这个账号所有已登录的地方都失效（包括当前这台），要用新密码重新登录
      setUserPassword(db, user.id, hashPassword(newPassword))
      return { success: true }
    },
  },

  /*
   * 改自己的显示名称、头像（左下角账户菜单「个人信息」，2026-10-25）。任何登录用户都能改自己的，
   * 只认这两个字段：门店、管理员身份走管理员的 PUT /api/users/:id，这里传了也不理。
   * 头像只收前端缩成 160px 的 data:image 图片（或空串 = 不要头像），限 200KB，免得把整张照片塞进库
   */
  {
    method: 'PUT', path: '/api/auth/profile', auth: 'user', versionCheck: false,
    handler: async ({ body, db, user }) => {
      const data = await body()
      const displayName = String(data?.displayName ?? '').trim()
      if (!displayName) throw validationError('显示名称不能为空')
      if (displayName.length > 30) throw validationError('显示名称最多 30 个字')
      const avatar = data?.avatar === undefined ? user.avatar || '' : String(data.avatar ?? '')
      if (avatar && !avatar.startsWith('data:image/')) throw validationError('头像格式无效')
      if (avatar.length > 200_000) throw validationError('头像图片太大，请换一张小一点的')
      return updateUser(db, user.id, { displayName, avatar })
    },
  },

  /* ── 个人微信推送配置（PushPlus）：仅本人读写与发测试，不混入 /api/auth/me 本地会话缓存 ── */
  {
    method: 'GET', path: '/api/auth/push-config', auth: 'user', versionCheck: false,
    handler: ({ db, user }) => getUserPushConfig(db, user.id),
  },
  {
    method: 'PUT', path: '/api/auth/push-config', auth: 'user', versionCheck: false,
    handler: async ({ body, db, user }) => setUserPushConfig(db, user.id, (await body()) ?? {}),
  },
  {
    method: 'POST', path: '/api/auth/push-config/test', auth: 'user', versionCheck: false,
    handler: async ({ body, db, user }) => sendTestPushForUser(db, user.id, await body()),
  },

  /* ── 组织（= 门店） ── */
  { method: 'GET', path: '/api/organizations', auth: 'user', versionCheck: false, handler: ({ db }) => getOrganizations(db) },
  {
    method: 'POST', path: '/api/organizations', auth: 'admin', versionCheck: false,
    handler: async ({ body, db }) => createOrganization(db, await body()),
  },
  {
    method: 'PUT', path: '/api/organizations/:id', auth: 'admin', versionCheck: false,
    handler: async ({ body, db, id }) => updateOrganization(db, id(), await body()),
  },
  {
    method: 'DELETE', path: '/api/organizations/:id', auth: 'admin', versionCheck: false,
    handler: ({ context, db, id }) => {
      const orgId = id()
      // 组织就是门店：已经有业务库（开过单、建过档）的门店不能删，删了那个库就成了孤儿
      const store = getStore(context.shared.accountsDb, orgId)
      if (store && storeDbExists(context.shared.primaryDbPath, store)) {
        throw httpError(422, 'VALIDATION_ERROR', `「${store.name}」已经有业务数据，不能删除，只能改名`)
      }
      return deleteOrganization(db, orgId)
    },
  },

  /* ── 用户 ── */
  { method: 'GET', path: '/api/users', auth: 'admin', versionCheck: false, handler: ({ db }) => getUsers(db) },
  {
    method: 'POST', path: '/api/users', auth: 'admin', versionCheck: false,
    handler: async ({ body, db }) => {
      const data = await body()
      const passwordValidation = validatePassword(data?.password)
      if (!passwordValidation.valid) throw validationError(passwordValidation.message)
      return createUser(db, data, hashPassword(String(data.password)))
    },
  },
  {
    method: 'PUT', path: '/api/users/:id/status', auth: 'admin', versionCheck: false,
    handler: async ({ body, db, id, user }) => {
      const data = await body()
      return setUserStatus(db, id(), Boolean(data?.isActive), user.id)
    },
  },
  {
    method: 'POST', path: '/api/users/:id/password', auth: 'admin', versionCheck: false,
    handler: async ({ body, db, id }) => {
      const targetId = id()
      const data = await body()
      const newPassword = String(data?.newPassword ?? '')
      const passwordValidation = validatePassword(newPassword)
      if (!passwordValidation.valid) throw validationError(passwordValidation.message)
      setUserPassword(db, targetId, hashPassword(newPassword))
      return { success: true }
    },
  },
  {
    method: 'GET', path: '/api/users/:id/permissions', auth: 'admin', versionCheck: false,
    handler: ({ db, id }) => getUserPermissions(db, id()),
  },
  {
    method: 'PUT', path: '/api/users/:id/permissions', auth: 'admin', versionCheck: false,
    handler: async ({ body, db, id }) => {
      const targetId = id()
      const data = await body()
      return setUserPermissions(db, targetId, data?.permissions)
    },
  },
  {
    method: 'GET', path: '/api/users/:id/push-config', auth: 'admin', versionCheck: false,
    handler: ({ db, id }) => getUserPushConfig(db, id()),
  },
  {
    method: 'PUT', path: '/api/users/:id/push-config', auth: 'admin', versionCheck: false,
    handler: async ({ body, db, id }) => setUserPushConfig(db, id(), (await body()) ?? {}),
  },
  {
    method: 'POST', path: '/api/users/:id/push-config/test', auth: 'admin', versionCheck: false,
    handler: async ({ body, db, id }) => sendTestPushForUser(db, id(), await body()),
  },
  {
    method: 'PUT', path: '/api/users/:id', auth: 'admin', versionCheck: false,
    handler: async ({ body, db, id }) => {
      const targetId = id()
      return updateUser(db, targetId, await body())
    },
  },

  /* ── 权限 ── */
  // 权限点清单 + 各权限的持有人数。人数给前端做「没人能审核入库」的警告用
  {
    method: 'GET', path: '/api/permissions/definitions', auth: 'user', versionCheck: false,
    handler: ({ db }) => PERMISSION_DEFINITIONS.map(item => ({
      ...item,
      holderCount: countUsersWithPermission(db, item.key),
    })),
  },
  // 自查权限：任何登录用户都能问「我有什么权限」。前端据此隐藏成本列、
  // 置灰无权限的按钮。真正的拦截在后端，前端只是别让用户点了才被拒。
  {
    method: 'GET', path: '/api/auth/me/permissions', auth: 'user', versionCheck: false,
    handler: ({ db, user }) => (user.isSystemAdmin
      ? PERMISSION_DEFINITIONS.map(item => item.key)
      : getUserPermissions(db, user.id)),
  },

  /* ── 仓库 / 门店 ── */
  // 顶栏能切的仓库：当前门店启用中的仓库
  { method: 'GET', path: '/api/warehouses', auth: 'user', versionCheck: false, handler: ({ db }) => getWarehouses(db) },
  // 门店列表（顶栏门店切换）：管理员是全部启用中的门店，普通用户只有自己的门店
  {
    method: 'GET', path: '/api/stores', auth: 'user', versionCheck: false,
    handler: ({ context, user }) => {
      const own = storeIdOfUser(user)
      return listStores(context.shared.accountsDb)
        .filter(store => (user.isSystemAdmin ? store.isActive : store.id === own))
        .map(store => ({ id: store.id, name: store.name }))
    },
  },
  // 当前门店的仓库（含停用的），只给系统管理员：门店仓库改名、停用以前多建的仓库；不能新增（一店一仓）
  { method: 'GET', path: '/api/admin/warehouses', auth: 'admin', versionCheck: false, handler: ({ db }) => getManagedWarehouses(db) },
  {
    method: 'PUT', path: '/api/admin/warehouses/:id', auth: 'admin', versionCheck: false,
    handler: async ({ body, db, id }) => {
      const warehouseId = id()
      return updateWarehouse(db, warehouseId, (await body()) ?? {})
    },
  },
]
