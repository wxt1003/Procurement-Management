import type { User } from '../../backend/models'

const TOKEN_KEY = 'procurement:auth-token'
const USER_KEY = 'procurement:auth-user'

export function getAuthToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

export function getAuthUser(): User | null {
  try {
    const raw = localStorage.getItem(USER_KEY)
    return raw ? (JSON.parse(raw) as User) : null
  } catch {
    return null
  }
}

export function setAuthSession(token: string, user: User): void {
  try {
    localStorage.setItem(TOKEN_KEY, token)
    localStorage.setItem(USER_KEY, JSON.stringify(user))
  } catch (err) {
    console.error('保存登录会话失败:', err)
  }
}

export function setAuthUser(user: User): void {
  try {
    localStorage.setItem(USER_KEY, JSON.stringify(user))
  } catch (err) {
    console.error('更新用户信息失败:', err)
  }
}

export function clearAuthSession(): void {
  try {
    localStorage.removeItem(TOKEN_KEY)
    localStorage.removeItem(USER_KEY)
  } catch (err) {
    console.error('清除登录会话失败:', err)
  }
}

export function isAuthenticated(): boolean {
  return Boolean(getAuthToken())
}

export function isSystemAdmin(): boolean {
  const user = getAuthUser()
  return Boolean(user && user.isSystemAdmin && user.isActive)
}
