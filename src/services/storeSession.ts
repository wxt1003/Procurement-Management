/**
 * 当前门店（2026-10-05 多门店独立核算：每个门店一个库，见 backend/db/stores.ts）。
 *
 * · 普通用户永远在自己的门店（organizationId），不能切；后端也会拦。
 * · 系统管理员可以切门店，选择按账号记在本机；没选过就是自己所在的门店。
 * · 请求层（api.ts）每个请求都带 X-Store-Id，实时同步（dataSync.ts）带 storeId。
 * · 存的是「某个库里的状态」的本地键（库版本、同步序号、每日流水恢复草稿、上次付款方式……）
 *   一律用 storeScopedKey 按门店分开——各门店的库版本、序号、付款方式互不相干。
 *
 * 切门店 = 写入选择后整页刷新（useCurrentStore），所以这里只读一次、不做响应式。
 */
import { getAuthUser } from './authSession'

const storeKey = (userId: number) => `pm.currentStore.${userId}`

export function getCurrentStoreId(): number {
  const user = getAuthUser()
  if (!user) return 0
  const own = Number(user.organizationId) || 0
  if (!user.isSystemAdmin) return own
  try {
    return Number(window.localStorage.getItem(storeKey(user.id))) || own
  } catch {
    return own
  }
}

export function setCurrentStoreId(id: number) {
  const user = getAuthUser()
  if (!user) return
  try { window.localStorage.setItem(storeKey(user.id), String(id)) } catch { /* 存不下就回到自己所在的门店 */ }
}

/**
 * 记住的门店已经不存在（换了另一台电脑的账号库、门店被删）：清掉选择，回到自己所在的门店。
 * 记住的就是自己的门店时不清——那是账号本身的问题，清了也没用，还会反复刷新。返回是否清了。
 */
export function resetMissingStore(): boolean {
  const user = getAuthUser()
  if (!user?.isSystemAdmin) return false
  try {
    const stored = Number(window.localStorage.getItem(storeKey(user.id))) || 0
    if (!stored || stored === (Number(user.organizationId) || 0)) return false
    window.localStorage.removeItem(storeKey(user.id))
    return true
  } catch {
    return false
  }
}

/** 按门店分开的本地键；还没登录（没有门店）时用原键 */
export function storeScopedKey(base: string): string {
  const id = getCurrentStoreId()
  return id ? `${base}@store-${id}` : base
}

/** 按门店分键的 Storage 包装：给只认 Storage 接口的工具函数用（如每日流水恢复草稿） */
export function storeScopedStorage(storage: Storage): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  return {
    getItem: key => storage.getItem(storeScopedKey(key)),
    setItem: (key, value) => storage.setItem(storeScopedKey(key), value),
    removeItem: key => storage.removeItem(storeScopedKey(key)),
  }
}
