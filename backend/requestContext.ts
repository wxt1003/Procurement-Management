import { AsyncLocalStorage } from 'node:async_hooks'

export interface RequestUserContext {
  id: number
  username: string
  displayName: string
  /**
   * 数据层做权限判断时要用（见 db/permission.ts）。server.ts 放进来的本来就是完整的
   * User 对象，这里只是把字段显式声明出来，不是新增数据。
   */
  isSystemAdmin?: boolean
}

export interface RequestStore {
  currentUser?: RequestUserContext
}

export const requestContextStore = new AsyncLocalStorage<RequestStore>()
