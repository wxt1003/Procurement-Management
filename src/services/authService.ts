import { apiDelete, apiGet, apiPost, apiPut, type ApiRequestOptions } from './api'
import { setAuthSession, setAuthUser, clearAuthSession } from './authSession'
import { restartDataSync, stopDataSync } from './dataSync'
import { closeLegacyWindow } from './legacyWindow'
import type {
  AuthSetupInput,
  LoginInput,
  PasswordChangeInput,
  CreateUserInput,
  UpdateUserInput,
  User,
  UserPushConfig,
  Organization,
} from '../../backend/models'

export interface AuthStatusResult {
  setupRequired: boolean
}

export interface AuthResponseData {
  user: User
  token: string
  expiresAt: string
}

export async function getAuthStatus(options: ApiRequestOptions = {}): Promise<AuthStatusResult> {
  return apiGet<AuthStatusResult>('/api/auth/status', options)
}

export async function setupInitialAdmin(input: AuthSetupInput): Promise<AuthResponseData> {
  const result = await apiPost<AuthResponseData>('/api/auth/setup', input)
  setAuthSession(result.token, result.user)
  restartDataSync()
  return result
}

// 登录不该等满默认的 60 秒：服务端连不上时用户会以为软件卡死了
const LOGIN_TIMEOUT_MS = 15_000

export async function login(input: LoginInput): Promise<AuthResponseData> {
  const result = await apiPost<AuthResponseData>('/api/auth/login', input, { timeoutMs: LOGIN_TIMEOUT_MS })
  setAuthSession(result.token, result.user)
  restartDataSync()
  return result
}

export async function getCurrentUser(): Promise<User> {
  const user = await apiGet<User>('/api/auth/me')
  setAuthUser(user)
  return user
}

export async function logout(): Promise<void> {
  try {
    await apiPost<{ success: boolean }>('/api/auth/logout')
  } finally {
    clearAuthSession()
    stopDataSync()
    // 老系统单据浮窗用的是这次登录的令牌，一起关掉
    void closeLegacyWindow()
  }
}

export async function changeMyPassword(input: PasswordChangeInput): Promise<void> {
  await apiPut<{ success: boolean }>('/api/auth/password', input)
}

/** 改自己的显示名称、头像；改完同步到本地会话，侧栏、锁屏跟着刷新（auth:user-updated） */
export async function updateMyProfile(input: { displayName: string; avatar: string }): Promise<User> {
  const user = await apiPut<User>('/api/auth/profile', input)
  setAuthUser(user)
  return user
}

export interface PushPlusTestResult {
  success: boolean
  messageId: string
  channel: string
}

/** 当前用户的 PushPlus 微信备忘推送配置 */
export async function getMyPushConfig(): Promise<UserPushConfig> {
  return apiGet<UserPushConfig>('/api/auth/push-config')
}

export async function saveMyPushConfig(input: Partial<UserPushConfig>): Promise<UserPushConfig> {
  const saved = await apiPut<UserPushConfig>('/api/auth/push-config', input)
  // 顺手刷新本地用户状态（只含 pushplusConfigured 布尔值，不含明文 token）
  await getCurrentUser().catch(() => {})
  return saved
}

export async function testMyPushConfig(input?: { token?: string; channel?: string }): Promise<PushPlusTestResult> {
  return apiPost<PushPlusTestResult>('/api/auth/push-config/test', input ?? {})
}

/** 管理员为指定操作员配置 PushPlus 微信备忘推送 */
export async function getUserPushConfig(id: number): Promise<UserPushConfig> {
  return apiGet<UserPushConfig>(`/api/users/${id}/push-config`)
}

export async function saveUserPushConfig(id: number, input: Partial<UserPushConfig>): Promise<UserPushConfig> {
  return apiPut<UserPushConfig>(`/api/users/${id}/push-config`, input)
}

export async function testUserPushConfig(id: number, input?: { token?: string; channel?: string }): Promise<PushPlusTestResult> {
  return apiPost<PushPlusTestResult>(`/api/users/${id}/push-config/test`, input ?? {})
}

// User Management (Admin Only)
export async function getUsers(): Promise<User[]> {
  return apiGet<User[]>('/api/users')
}

export async function createUser(input: CreateUserInput): Promise<User> {
  return apiPost<User>('/api/users', input)
}

export async function updateUser(id: number, input: UpdateUserInput): Promise<User> {
  return apiPut<User>(`/api/users/${id}`, input)
}

export async function setUserStatus(id: number, isActive: boolean): Promise<User> {
  return apiPut<User>(`/api/users/${id}/status`, { isActive })
}

export async function resetUserPassword(id: number, newPassword: string): Promise<void> {
  await apiPost<{ success: boolean }>(`/api/users/${id}/password`, { newPassword })
}

export async function getOrganizations(): Promise<Organization[]> {
  return apiGet<Organization[]>('/api/organizations')
}

export async function createOrganization(input: { name: string; code?: string }): Promise<Organization> {
  return apiPost<Organization>('/api/organizations', input)
}

export async function updateOrganization(id: number, input: { name: string; code?: string }): Promise<Organization> {
  return apiPut<Organization>(`/api/organizations/${id}`, input)
}

export async function deleteOrganization(id: number): Promise<{ success: boolean }> {
  return apiDelete<{ success: boolean }>(`/api/organizations/${id}`)
}
