/**
 * localStorage 的容错读写。存储满了、被禁用（隐私模式、策略限制）时 setItem / getItem 会抛错；
 * 这些值都只是缓存（同步序号、库版本、诊断记录），读写失败不该把正在进行的请求或同步打断。
 */
export function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

export function writeStorage(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    /* 写不进就算了，下次会从服务端重新取 */
  }
}
