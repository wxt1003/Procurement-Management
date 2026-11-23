import assert from 'node:assert/strict'
import type { PendingCommandStorage, PendingDebtTxCommand } from './pendingTxCommand'

function createMemoryStorage(): PendingCommandStorage {
  const map = new Map<string, string>()
  return {
    getItem: key => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, value) },
    removeItem: key => { map.delete(key) },
  }
}

const fakeStorage = createMemoryStorage()
Object.assign(globalThis, {
  localStorage: fakeStorage,
  sessionStorage: fakeStorage,
  window: { localStorage: fakeStorage, location: { search: '', hash: '#/debt/ledger' }, dispatchEvent() {} },
})

async function main() {
  const { ApiError } = await import('../../services/api')
  const {
    clearPendingTxCommand,
    isDefinitiveClientRejection,
    readPendingTxCommand,
    writePendingTxCommand,
  } = await import('./pendingTxCommand')

  const storage = createMemoryStorage()
  const command: PendingDebtTxCommand = {
    commandId: 'cmd-ledger-10-1',
    ledgerId: 10,
    editingTxId: null,
    payload: {
      ledgerId: 10,
      type: 'PAYMENT',
      amount: 400,
      date: '2026-11-23',
      method: '微信',
      commandId: 'cmd-ledger-10-1',
    },
    closeAfterSave: true,
    reminderSyncKey: null,
    createdAt: 1732348800000,
  }

  // 1. 写入后即使关窗/重开或按相同账本读取，也能找回原 commandId 与原 payload
  writePendingTxCommand(command, storage, 7)
  const restored = readPendingTxCommand(10, storage, 7)
  assert.deepEqual(restored, command)

  // 不同用户与不同账本互不干扰
  assert.equal(readPendingTxCommand(10, storage, 8), null)
  assert.equal(readPendingTxCommand(11, storage, 7), null)

  // 2. 区分明确业务拒绝（可安全释放）与结果未知错误（必须保留待确认命令）
  assert.equal(isDefinitiveClientRejection(new ApiError('金额无效', 400, 'VALIDATION_ERROR')), true)
  assert.equal(isDefinitiveClientRejection(new ApiError('无权限', 403, 'FORBIDDEN')), true)
  assert.equal(isDefinitiveClientRejection(new ApiError('流水已变更', 409, 'DEBT_TRANSACTION_CHANGED')), true)
  assert.equal(isDefinitiveClientRejection(new ApiError('命令标识已用于其他请求', 409, 'COMMAND_ID_REUSED')), false)
  assert.equal(isDefinitiveClientRejection(new ApiError('网络连接超时', 0, 'NETWORK_ERROR')), false)
  assert.equal(isDefinitiveClientRejection(new ApiError('服务端错误', 500, 'INTERNAL_ERROR')), false)
  assert.equal(isDefinitiveClientRejection(new Error('Failed to fetch')), false)

  // 3. 清除后不再存在
  clearPendingTxCommand(10, storage, 7)
  assert.equal(readPendingTxCommand(10, storage, 7), null)

  console.log('✅ 待确认提交命令持久化与恢复测试通过')
}

main().catch(error => {
  console.error(error)
  process.exit(1)
})
