import { AsyncLocalStorage } from 'node:async_hooks'

export interface RequestUserContext {
  id: number
  username: string
  displayName: string
}

export interface RequestStore {
  currentUser?: RequestUserContext
}

export const requestContextStore = new AsyncLocalStorage<RequestStore>()
