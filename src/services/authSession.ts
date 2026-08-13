import type { User } from '../../backend/models'

const TOKEN_KEY = 'procurement:auth-token'
const USER_KEY = 'procurement:auth-user'

export function getAuthToken(): string | null {
  try {
    return sessionStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

export function getAuthUser(): User | null {
  try {
    const raw = sessionStorage.getItem(USER_KEY)
    return raw ? (JSON.parse(raw) as User) : null
  } catch {
    return null
  }
}

export function setAuthSession(token: string, user: User): void {
  try {
    sessionStorage.setItem(TOKEN_KEY, token)
    sessionStorage.setItem(USER_KEY, JSON.stringify(user))
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('auth:user-updated', { detail: user }))
    }
  } catch (err) {
    console.error('保存登录会话失败:', err)
  }
}

export function setAuthUser(user: User): void {
  try {
    sessionStorage.setItem(USER_KEY, JSON.stringify(user))
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('auth:user-updated', { detail: user }))
    }
  } catch (err) {
    console.error('更新用户信息失败:', err)
  }
}

export function clearAuthSession(): void {
  try {
    sessionStorage.removeItem(TOKEN_KEY)
    sessionStorage.removeItem(USER_KEY)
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
