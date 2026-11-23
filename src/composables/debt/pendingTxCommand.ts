import { ApiError } from '../../services/api'
import { getAuthUser } from '../../services/authSession'
import { storeScopedStorage } from '../../services/storeSession'
import type { CreateDebtTxDto } from '../../types'

export interface PendingDebtTxCommand {
  commandId: string
  ledgerId: number
  editingTxId: number | string | null
  payload: CreateDebtTxDto
  closeAfterSave: boolean
  reminderSyncKey: string | null
  createdAt: number
}

export type PendingCommandStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

function defaultStorage(): PendingCommandStorage | null {
  if (typeof window === 'undefined' || !window.localStorage) return null
  return storeScopedStorage(window.localStorage)
}

export function pendingTxCommandStorageKey(ledgerId: number, userId = getAuthUser()?.id ?? 0) {
  return `debt-tx:pending-command:u${userId}:l${ledgerId}`
}

export function readPendingTxCommand(
  ledgerId: number,
  storage: PendingCommandStorage | null = defaultStorage(),
  userId = getAuthUser()?.id ?? 0,
): PendingDebtTxCommand | null {
  if (!storage || !ledgerId) return null
  try {
    const raw = storage.getItem(pendingTxCommandStorageKey(ledgerId, userId))
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<PendingDebtTxCommand> | null
    if (
      !parsed
      || typeof parsed.commandId !== 'string'
      || !parsed.commandId.trim()
      || Number(parsed.ledgerId) !== ledgerId
      || !parsed.payload
      || typeof parsed.payload !== 'object'
    ) {
      return null
    }
    return {
      commandId: parsed.commandId,
      ledgerId,
      editingTxId: parsed.editingTxId ?? null,
      payload: parsed.payload as CreateDebtTxDto,
      closeAfterSave: Boolean(parsed.closeAfterSave),
      reminderSyncKey: typeof parsed.reminderSyncKey === 'string' ? parsed.reminderSyncKey : null,
      createdAt: Number(parsed.createdAt) || Date.now(),
    }
  } catch {
    return null
  }
}

export function writePendingTxCommand(
  record: PendingDebtTxCommand,
  storage: PendingCommandStorage | null = defaultStorage(),
  userId = getAuthUser()?.id ?? 0,
) {
  if (!storage || !record.ledgerId) return
  try {
    storage.setItem(pendingTxCommandStorageKey(record.ledgerId, userId), JSON.stringify(record))
  } catch {
    // 忽略本地存储空间受限等异常，内存态仍会保留待确认命令
  }
}

export function clearPendingTxCommand(
  ledgerId: number,
  storage: PendingCommandStorage | null = defaultStorage(),
  userId = getAuthUser()?.id ?? 0,
) {
  if (!storage || !ledgerId) return
  try {
    storage.removeItem(pendingTxCommandStorageKey(ledgerId, userId))
  } catch {
    // ignore storage removal errors
  }
}

/**
 * 只有收到服务端明确的 4xx 业务/校验拒绝（且不是 COMMAND_ID_REUSED）时，
 * 才能确定该命令未被提交，可以安全释放原 commandId。
 * 网络中断、超时（status === 0）或 5xx 时结果未知，必须保留待确认命令供原样重试。
 */
export function isDefinitiveClientRejection(error: unknown) {
  return error instanceof ApiError
    && error.status >= 400
    && error.status < 500
    && error.code !== 'COMMAND_ID_REUSED'
}
