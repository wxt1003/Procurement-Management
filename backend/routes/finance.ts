/** 资金：每日流水、定金、客户档案 / 地址账本 / 欠款流水、付款提醒、期初余额 */
import type { IncomingMessage } from 'node:http'
import {
  PERMISSION_KEYS,
  assertPermission, currentUserId, getPurchasePaymentCandidates, getLogisticsPayments, saveAccountPurchasePayments,
  archiveDebtLedger,
  createDebtCustomer,
  createDebtCustomerWithLedger,
  createDebtLedger,
  createDebtTransaction,
  createDepositRecord,
  debtOrderNoExists,
  deleteAccountEntry,
  deleteDebtTransaction,
  deleteDepositRecord,
  getAccountEntriesByDate,
  getAccountEntriesSnapshot,
  getAccountEntrySummary,
  getAccountPaymentReminders,
  getDebtCustomers,
  getDebtDashboardStats,
  getDebtLedgerStatementDocs,
  getDebtLedgerTransactions,
  getDebtLedgers,
  getDebtLedgersByCustomer,
  getDebtReviewWindow,
  getDailyReport,
  getDebtWriteOffSettings,
  getDebtSalesOrders,
  lookupSalesOrderForDebt,
  mergeDebtCustomers,
  getDepositRecord,
  getDepositRecords,
  getDepositSourceDates,
  getLinkedDebtOrderRefs,
  getPaymentBalancesBeforeDate,
  getPaymentInitialBalanceStatus,
  getPaymentInitialBalances,
  getMissingAccountEntries,
  getPendingDebtReviews,
  ignoreMissingAccountEntry,
  ignoreAccountPaymentReminder,
  patchAccountEntry,
  previewCustomerMerge,
  reorderAccountEntries,
  restoreAccountPaymentReminder,
  restoreMissingAccountEntry,
  reviewDebtTransaction,
  saveAccountEntriesForDate,
  setDebtCustomerActive,
  setDebtReviewSalesStartDate,
  setDebtReviewStartDate,
  setDebtWriteOffThreshold,
  setPaymentInitialBalances,
  updateDebtCustomer,
  updateDebtLedger,
  updateDebtTransaction,
  updateDepositRecord,
} from '../db'
import { readOptionalNumber } from '../http'
import { readPurchaseFilters } from '../requestFilters'
import { readDepositFilters } from '../requestFilters'
import { createRequestValidationError, setMutationMetadata, type ApiContext } from '../apiContext'
import type { RouteDef } from '../router'
import type { DebtTransactionInput } from '../models'
import { requireCommandId, requirePositiveVersion, type AppDatabase } from '../db/core'
import { accountCommandHash, readAccountCommandReceipt, writeAccountCommandReceipt } from '../db/money/account'
import { LINKED_DEBT_RECEIPT_SOURCE, linkExistingDebtReceipt, recordAccountForDebtReceipt } from '../db/money/debt'

function saveDebtCommand<T>(
  db: AppDatabase,
  userId: number,
  data: (DebtTransactionInput & { commandId?: unknown; syncKey?: unknown }) | null,
  target: {
    action: 'DEBT_CREATE' | 'DEBT_UPDATE' | 'DEBT_DELETE' | 'DEBT_RECEIPT_LINK' | 'DEBT_RECEIPT_SUPPLEMENT'
    txId?: number; ledgerId?: number; orphanedAccountSource?: boolean
  },
  save: (input: DebtTransactionInput & { syncKey?: unknown }) => T,
) {
  const { commandId: rawCommandId, ...input } = data ?? {}
  // 旧客户端、销售单记账入口仍可不带命令标识。
  if (rawCommandId === undefined && target.action === 'DEBT_CREATE' && String(input.type ?? '').trim() !== 'PAYMENT') {
    return { saved: save(input), commandId: undefined, replayed: false }
  }
  const commandId = requireCommandId(rawCommandId)
  const requestHash = accountCommandHash(target.action === 'DEBT_DELETE'
    ? { target, userId, input }
    : { commandType: target.action, userId, txId: target.txId ?? null, input })
  return db.transaction(() => {
    const receipt = readAccountCommandReceipt(db, commandId, requestHash)
    if (receipt) return { saved: receipt.saved as T, commandId, replayed: true }
    const saved = save(input)
    writeAccountCommandReceipt(db, commandId, target.action, requestHash, { saved })
    return { saved, commandId, replayed: false }
  })()
}

function accountSaveHooks(context: ApiContext, commandId: unknown, date: unknown) {
  return context.testHooks?.beforeAccountSaveCommit
    ? {
        afterReconcile: () => context.testHooks?.beforeAccountSaveCommit?.({
          commandId: String(commandId ?? '').trim(),
          date: String(date ?? '').trim(),
        }),
      }
    : undefined
}

/**
 * 欠款、客户档案是店员每天的日常工作，登录即可操作。
 * 每日流水、定金的增删改要「编辑每日流水 / 定金」权限（account.edit），没有的账号只读。
 * 期初余额是开账时一次性设置、之后锁定的数字，只给系统管理员。
 */
/** 每日流水、定金的增删改。没有这个权限的账号只读 */
const ACCOUNT_EDIT = { permission: PERMISSION_KEYS.ACCOUNT_EDIT }
/** 复核账本里对不上资金流水的收款 / 退货冲减。删除、改小欠款也要它，在 db 层按改动内容判断 */
const DEBT_REVIEW = { permission: PERMISSION_KEYS.DEBT_REVIEW }

function receiptChange(ledgerIds: number[], date: string, syncKey?: string, previousDate?: string) {
  return {
    ledgerIds,
    affectedDates: [...new Set([date, previousDate ?? date])],
    accountSyncKeys: syncKey ? [syncKey] : [],
  }
}

function setReceiptChange(req: IncomingMessage, change?: ReturnType<typeof receiptChange>) {
  if (change?.ledgerIds.length) setMutationMetadata(req, {
    receiptLedgerIds: change.ledgerIds, affectedDates: change.affectedDates, accountSyncKeys: change.accountSyncKeys,
  })
  return change
}

export const financeRoutes: RouteDef[] = [
  /* ── 期初余额 ── */
  { method: 'GET', path: '/api/settings/payment-initial-balances', auth: 'user', handler: ({ db }) => getPaymentInitialBalances(db) },
  {
    method: 'GET', path: '/api/settings/payment-initial-balances/status', auth: 'user',
    handler: ({ db }) => getPaymentInitialBalanceStatus(db),
  },
  {
    method: 'PUT', path: '/api/settings/payment-initial-balances', auth: 'admin',
    handler: async ({ body, db }) => setPaymentInitialBalances(db, (await body())?.balances),
  },

  /* ── 地址账本减免：原因选项谁都要用（记账表单），审核金额只有管理员能改 ── */
  { method: 'GET', path: '/api/settings/debt-write-off', auth: 'user', handler: ({ db }) => getDebtWriteOffSettings(db) },
  {
    method: 'PUT', path: '/api/settings/debt-write-off', auth: 'admin',
    handler: async ({ body, db }) => setDebtWriteOffThreshold(db, (await body() as { reviewThreshold?: unknown } | null)?.reviewThreshold),
  },

  /* ── 账本复核起始日 ── */
  { method: 'GET', path: '/api/settings/debt-review', auth: 'user', handler: ({ db }) => getDebtReviewWindow(db) },
  {
    method: 'PUT', path: '/api/settings/debt-review', auth: 'admin',
    handler: async ({ body, db }) => {
      const input = (await body() as { startDate?: unknown, salesStartDate?: unknown } | null) ?? {}
      // 两个日期各自可选，只改传了的；一个都没传就是空请求，交给 setter 报校验错
      if (input.salesStartDate === undefined) return setDebtReviewStartDate(db, input.startDate)
      if (input.startDate === undefined) return setDebtReviewSalesStartDate(db, input.salesStartDate)
      return db.transaction(() => {
        setDebtReviewStartDate(db, input.startDate)
        return setDebtReviewSalesStartDate(db, input.salesStartDate)
      })()
    },
  },

  /* ── 费用关联及历史物流查询 ── */
  { method: 'GET', path: '/api/account-entries/logistics-payments', auth: ACCOUNT_EDIT,
    handler: ({db, query}) => getLogisticsPayments(db, query('number'), query('excludeSyncKey')) },
  { method: 'GET', path: '/api/account-entries/purchase-candidates', auth: ACCOUNT_EDIT,
    handler: ({db, url}) => {
      assertPermission(db, currentUserId(), PERMISSION_KEYS.PURCHASE_EDIT)
      const filters = readPurchaseFilters(url)
      return getPurchasePaymentCandidates(db, {
        ...filters,
        supplierName: url.searchParams.get('supplierName') || undefined,
        includeEntrySyncKey: url.searchParams.get('includeEntrySyncKey') || undefined,
      })
    } },
  { method: 'POST', path: '/api/account-entries/purchase-payments', auth: ACCOUNT_EDIT,
    handler: async ({db, body, context, req}) => {
      const data = await body()
      const saved = saveAccountPurchasePayments(db, data?.date, data?.entries, data?.commandId, data?.expectedDatabaseGeneration, accountSaveHooks(context, data?.commandId, data?.date))
      setMutationMetadata(req, {commandId: data?.commandId, suppressChangeEvent: saved.idempotentReplay === true, affectedDates: [String(data?.date)], accountSyncKeys: saved.rows.map((row: {syncKey: string}) => row.syncKey)})
      return saved
    } },
  /* ── 每日流水 ── */
  {
    method: 'GET', path: '/api/account-entries', auth: 'user',
    handler: ({ db, query }) => (query('snapshot') === '1'
      ? getAccountEntriesSnapshot(db, query('date'))
      : getAccountEntriesByDate(db, query('date'))),
  },
  {
    method: 'GET', path: '/api/account-entries/summary', auth: 'user',
    handler: ({ db, query }) => getAccountEntrySummary(db, query('date')),
  },
  {
    method: 'GET', path: '/api/account-entries/linked-debt-orders', auth: 'user',
    handler: ({ db }) => getLinkedDebtOrderRefs(db),
  },
  {
    method: 'GET', path: '/api/account-entries/payment-balances-before', auth: 'user',
    handler: ({ db, query }) => getPaymentBalancesBeforeDate(db, query('date')),
  },
  /* 销售日报：只读，按日期现算（每日流水「日报」页签） */
  {
    method: 'GET', path: '/api/account-entries/daily-report', auth: 'user',
    handler: ({ db, query }) => getDailyReport(db, query('date')),
  },
  {
    method: 'PUT', path: '/api/account-entries/day', auth: ACCOUNT_EDIT,
    handler: async ({ body, context, db, req }) => {
      const data = await body()
      setMutationMetadata(req, { commandId: String(data?.commandId ?? '').trim() })
      const saved = saveAccountEntriesForDate(
        db,
        data?.date,
        data?.entries,
        data?.expectedDayRevision,
        data?.commandId,
        data?.expectedDatabaseGeneration,
        accountSaveHooks(context, data?.commandId, data?.date),
      )
      setMutationMetadata(req, {
        suppressChangeEvent: saved.idempotentReplay === true,
        receiptLedgerIds: saved.receiptChange?.ledgerIds,
        // 删了销售单收款流水时，同一张单别的日期的收款流水也会一起删
        affectedDates: [String(data?.date ?? ''), ...(saved.salesReverted?.dates ?? [])].filter(Boolean),
        accountSyncKeys: Array.isArray(data?.entries)
          ? data.entries.map((entry: { syncKey?: unknown }) => String(entry?.syncKey ?? '')).filter(Boolean)
          : [],
        depositIds: saved.rows.flatMap((entry: { depositId?: number | null, settlementDepositId?: number | null }) =>
          [entry.depositId, entry.settlementDepositId].filter((id): id is number => Number.isSafeInteger(id) && Number(id) > 0)),
      })
      return saved
    },
  },
  {
    method: 'PUT', path: '/api/account-entries/reorder', auth: ACCOUNT_EDIT,
    handler: async ({ body, db, req }) => {
      const data = await body()
      setMutationMetadata(req, { commandId: String(data?.commandId ?? '').trim() })
      const saved = reorderAccountEntries(db, data?.date, data?.items, data?.commandId, data?.expectedDatabaseGeneration)
      setMutationMetadata(req, {
        suppressChangeEvent: saved.idempotentReplay === true || saved.changed === false,
        affectedDates: [String(data?.date ?? '')].filter(Boolean),
        accountSyncKeys: Array.isArray(data?.items)
          ? data.items.map((item: { syncKey?: unknown }) => String(item?.syncKey ?? '')).filter(Boolean)
          : [],
      })
      return saved
    },
  },
  {
    method: 'PATCH', path: '/api/account-entries/*syncKey', auth: ACCOUNT_EDIT,
    handler: async ({ body, context, db, params, req }) => {
      const data = await body()
      const syncKey = params.syncKey
      setMutationMetadata(req, { commandId: String(data?.commandId ?? '').trim() })
      const saved = patchAccountEntry(
        db,
        syncKey,
        data?.date,
        data?.entry,
        data?.expectedVersion,
        data?.commandId,
        data?.expectedDatabaseGeneration,
        accountSaveHooks(context, data?.commandId, data?.date),
      )
      setMutationMetadata(req, {
        suppressChangeEvent: saved.idempotentReplay === true,
        receiptLedgerIds: saved.receiptChange?.ledgerIds,
        affectedDates: [String(data?.date ?? '')].filter(Boolean),
        accountSyncKeys: [syncKey].filter(Boolean),
        depositIds: saved.affectedDeposits.map((deposit: { id: number }) => deposit.id),
      })
      return saved
    },
  },
  {
    method: 'DELETE', path: '/api/account-entries/*syncKey', auth: ACCOUNT_EDIT,
    handler: async ({ body, context, db, params, req }) => {
      const data = await body()
      const syncKey = params.syncKey
      setMutationMetadata(req, { commandId: String(data?.commandId ?? '').trim() })
      const saved = deleteAccountEntry(
        db,
        syncKey,
        data?.expectedVersion,
        data?.commandId,
        data?.expectedDatabaseGeneration,
        accountSaveHooks(context, data?.commandId, ''),
      )
      setMutationMetadata(req, {
        suppressChangeEvent: saved.idempotentReplay === true,
        receiptLedgerIds: saved.receiptChange?.ledgerIds,
        affectedDates: [saved.date, ...(saved.salesReverted?.dates ?? [])],
        accountSyncKeys: [syncKey].filter(Boolean),
        depositIds: saved.affectedDeposits.map((deposit: { id: number }) => deposit.id),
      })
      return saved
    },
  },

  /* ── 付款提醒 ── */
  { method: 'GET', path: '/api/debt/payment-reminders', auth: 'user', handler: ({ db }) => getAccountPaymentReminders(db) },
  {
    method: 'POST', path: '/api/debt/payment-reminders/link', auth: ACCOUNT_EDIT,
    handler: async ({ body, db, req, user }) => {
      const data = await body()
      const txId = Number(data?.transactionId || 0)
      const { saved, commandId, replayed } = saveDebtCommand(db, user.id, data, { action: 'DEBT_RECEIPT_LINK', txId }, input =>
        linkExistingDebtReceipt(db, input.syncKey, txId, requirePositiveVersion(input.expectedVersion, '账本流水版本'),
          requirePositiveVersion(input.expectedAccountVersion, '每日流水版本')),
      )
      setMutationMetadata(req, { commandId, suppressChangeEvent: replayed })
      const { receiptLedgerIds, receiptPreviousDate, ...transaction } = saved
      return { ...transaction, receiptChange: setReceiptChange(req,
        receiptChange(receiptLedgerIds, saved.date, saved.sourceKey, receiptPreviousDate)) }
    },
  },
  {
    method: 'POST', path: '/api/debt/payment-reminders/ignore', auth: ACCOUNT_EDIT,
    handler: async ({ body, db }) => {
      const data = await body() as { syncKey?: unknown, force?: unknown, expectedAccountVersion?: unknown }
      const expectedAccountVersion = data?.force === true || data?.expectedAccountVersion !== undefined
        ? requirePositiveVersion(data?.expectedAccountVersion, '每日流水版本')
        : undefined
      return ignoreAccountPaymentReminder(db, data?.syncKey, data?.force, expectedAccountVersion)
    },
  },
  {
    method: 'POST', path: '/api/debt/payment-reminders/restore', auth: ACCOUNT_EDIT,
    handler: async ({ body, db }) => restoreAccountPaymentReminder(db, (await body() as { syncKey?: unknown })?.syncKey),
  },

  /* ── 账本收款在每日流水里没有记录（每日流水页横幅 / 通知）：谁都能看，忽略要能编辑每日流水 ── */
  { method: 'GET', path: '/api/debt/missing-account-entries', auth: 'user', handler: ({ db }) => getMissingAccountEntries(db) },
  {
    method: 'POST', path: '/api/debt/transactions/:id/record-account', auth: ACCOUNT_EDIT,
    handler: async ({ body, db, id, req, user }) => {
      const txId = id()
      const { saved, commandId, replayed } = saveDebtCommand(db, user.id, await body(), { action: 'DEBT_RECEIPT_SUPPLEMENT', txId }, input =>
        recordAccountForDebtReceipt(db, txId, requirePositiveVersion(input.expectedVersion, '账本流水版本')),
      )
      setMutationMetadata(req, { commandId, suppressChangeEvent: replayed })
      return { ...saved, receiptChange: setReceiptChange(req, receiptChange([saved.ledgerId], saved.date, saved.sourceKey)) }
    },
  },
  {
    method: 'POST', path: '/api/debt/transactions/:id/ignore-missing-account', auth: ACCOUNT_EDIT,
    handler: async ({ body, db, id, user }) => {
      const data = await body() as { note?: unknown } | null
      return ignoreMissingAccountEntry(db, id(), data?.note, user.displayName || user.username)
    },
  },
  {
    method: 'POST', path: '/api/debt/transactions/:id/restore-missing-account', auth: ACCOUNT_EDIT,
    handler: ({ db, id }) => restoreMissingAccountEntry(db, id()),
  },

  /* ── 定金 ── */
  { method: 'GET', path: '/api/deposits', auth: 'user', handler: ({ db, url }) => getDepositRecords(db, readDepositFilters(url)) },
  {
    method: 'POST', path: '/api/deposits', auth: ACCOUNT_EDIT,
    handler: async ({ body, db, req }) => {
      const data = await body()
      const requestedStatus = String(data?.status ?? 'PENDING_DEDUCTION').trim()
      const statusChangeReason = String(data?.statusChangeReason ?? '').trim()
      if (requestedStatus !== 'PENDING_DEDUCTION' && !statusChangeReason) {
        throw createRequestValidationError('手工设置定金状态时必须填写原因', { field: 'statusChangeReason' })
      }
      const saved = createDepositRecord(db, data)
      setMutationMetadata(req, {
        depositIds: [saved.id],
        auditDetails: requestedStatus === 'PENDING_DEDUCTION' ? undefined : {
          entity: 'deposit',
          entityId: saved.id,
          action: 'STATUS_CHANGE',
          beforeStatus: null,
          afterStatus: saved.status,
          reason: statusChangeReason,
        },
      })
      return saved
    },
  },
  { method: 'GET', path: '/api/deposits/:id', auth: 'user', handler: ({ db, id }) => getDepositRecord(db, id()) },
  {
    method: 'PUT', path: '/api/deposits/:id', auth: ACCOUNT_EDIT,
    handler: async ({ body, db, id, req }) => {
      const depositId = id()
      const data = await body()
      const before = getDepositRecord(db, depositId)
      const requestedStatus = String(data?.status ?? before.status).trim()
      const statusChangeReason = String(data?.statusChangeReason ?? '').trim()
      if (requestedStatus !== before.status && !statusChangeReason) {
        throw createRequestValidationError('手工修改定金状态时必须填写原因', { field: 'statusChangeReason' })
      }
      const beforeDates = getDepositSourceDates(db, depositId)
      const saved = updateDepositRecord(db, depositId, data)
      setMutationMetadata(req, {
        affectedDates: Array.from(new Set([...beforeDates, ...getDepositSourceDates(db, depositId)])),
        depositIds: [saved.id],
        auditDetails: requestedStatus === before.status ? undefined : {
          entity: 'deposit',
          entityId: saved.id,
          action: 'STATUS_CHANGE',
          beforeStatus: before.status,
          afterStatus: saved.status,
          reason: statusChangeReason,
        },
      })
      return saved
    },
  },
  {
    method: 'DELETE', path: '/api/deposits/:id', auth: ACCOUNT_EDIT,
    handler: ({ db, id, query, req }) => {
      const depositId = id()
      const affectedDates = getDepositSourceDates(db, depositId)
      const deleted = deleteDepositRecord(db, depositId, query('expectedVersion'))
      setMutationMetadata(req, { affectedDates, depositIds: [depositId] })
      return deleted
    },
  },

  /* ── 客户档案 ── */
  {
    method: 'GET', path: '/api/debt/customers', auth: 'user',
    handler: ({ db, query }) => getDebtCustomers(db, { includeInactive: query('includeInactive') === 'true' }),
  },
  { method: 'POST', path: '/api/debt/customers', auth: 'user', handler: async ({ body, db }) => createDebtCustomer(db, await body()) },
  // 一次建档：客户 + 首个送货地址，一个事务（快速建档、详细建档页、开单现场建档共用）
  {
    method: 'POST', path: '/api/debt/customers/with-ledger', auth: 'user',
    handler: async ({ body, db }) => createDebtCustomerWithLedger(db, (await body()) ?? {}),
  },
  // 客户合并：管理员或具备「复核地址账本」权限，单事务迁入工地与销售单并删除原档案
  {
    method: 'GET', path: '/api/debt/customers/merge-preview', auth: DEBT_REVIEW,
    handler: ({ db, query }) => previewCustomerMerge(db, query('sourceId'), query('targetId')),
  },
  {
    method: 'POST', path: '/api/debt/customers/merge', auth: DEBT_REVIEW,
    handler: async ({ body, db }) => mergeDebtCustomers(db, (await body()) ?? {}),
  },
  {
    method: 'PUT', path: '/api/debt/customers/:id/active', auth: 'user',
    handler: async ({ body, db, id }) => {
      const customerId = id()
      return setDebtCustomerActive(db, customerId, !!(await body())?.active)
    },
  },
  {
    method: 'PUT', path: '/api/debt/customers/:id', auth: 'user',
    handler: async ({ body, db, id }) => {
      const customerId = id()
      return updateDebtCustomer(db, customerId, await body())
    },
  },
  {
    method: 'GET', path: '/api/debt/stats', auth: 'user',
    handler: ({ db, query }) => getDebtDashboardStats(db, query('month') || undefined),
  },

  /* ── 地址账本与欠款流水 ── */
  {
    method: 'GET', path: '/api/debt/ledgers', auth: 'user',
    handler: ({ db, query }) => {
      const customerId = readOptionalNumber(query('customerId'))
      return customerId ? getDebtLedgersByCustomer(db, customerId) : getDebtLedgers(db)
    },
  },
  { method: 'POST', path: '/api/debt/ledgers', auth: 'user', handler: async ({ body, db }) => createDebtLedger(db, await body()) },
  { method: 'POST', path: '/api/debt/ledgers/:id/archive', auth: 'user', handler: ({ db, id }) => archiveDebtLedger(db, id()) },
  {
    method: 'PUT', path: '/api/debt/ledgers/:id', auth: 'user',
    handler: async ({ body, db, id }) => {
      const ledgerId = id()
      return updateDebtLedger(db, ledgerId, await body())
    },
  },
  {
    method: 'GET', path: '/api/debt/ledgers/:id/transactions', auth: 'user',
    handler: ({ db, id }) => getDebtLedgerTransactions(db, id()),
  },
  {
    // 打印对账单：欠款流水单号对应的出货明细（新系统出货单 + 老系统单据）
    method: 'GET', path: '/api/debt/ledgers/:id/statement-docs', auth: 'user',
    handler: ({ db, context, id }) => getDebtLedgerStatementDocs(db, context.dbPath, id()),
  },
  {
    method: 'GET', path: '/api/debt/order-no-exists', auth: 'user',
    handler: ({ db, query }) => debtOrderNoExists(db, query('orderNo') || '', query('excludeTxId') || undefined),
  },
  { method: 'GET', path: '/api/debt/sales-orders', auth: 'user', handler: ({ db, query }) => getDebtSalesOrders(db, query('query') || '') },
  {
    method: 'GET', path: '/api/debt/sales-order-lookup', auth: 'user',
    handler: ({ db, query }) => lookupSalesOrderForDebt(db, {
      orderNo: query('orderNo') || '',
      ledgerId: readOptionalNumber(query('ledgerId')),
      excludeTxId: query('excludeTxId') || undefined,
    }),
  },
  {
    method: 'POST', path: '/api/debt/transactions', auth: 'user',
    handler: async ({ body, db, req, user }) => {
      const { saved, commandId, replayed } = saveDebtCommand(
        db, user.id, await body(), { action: 'DEBT_CREATE' }, input => createDebtTransaction(db, {
          ...input,
          ...(input.sourceType ? { expectedAccountVersion: requirePositiveVersion(input.expectedAccountVersion, '每日流水版本') } : {}),
        }, user.id),
      )
      setMutationMetadata(req, {
        commandId, suppressChangeEvent: replayed, depositIds: saved.depositId ? [saved.depositId] : [],
      })
      const change = saved.sourceType === LINKED_DEBT_RECEIPT_SOURCE && saved.sourceKey
        ? setReceiptChange(req, receiptChange([saved.ledgerId], saved.date, saved.sourceKey)) : undefined
      return { ...saved, ...(change ? { receiptChange: change } : {}) }
    },
  },
  {
    method: 'PUT', path: '/api/debt/transactions/:id', auth: 'user',
    handler: async ({ body, db, id, req, user }) => {
      const txId = id()
      const { saved, commandId, replayed } = saveDebtCommand(
        db, user.id, await body(), { action: 'DEBT_UPDATE', txId }, input => updateDebtTransaction(db, txId, {
          ...input, expectedVersion: requirePositiveVersion(input.expectedVersion, '账本流水版本'),
        }, user.id),
      )
      setMutationMetadata(req, {
        commandId, suppressChangeEvent: replayed, depositIds: saved.depositId ? [saved.depositId] : [],
      })
      const { receiptPreviousDate, receiptAccountSyncKey, receiptLedgerIds, ...transaction } = saved
      const change = receiptAccountSyncKey
        ? setReceiptChange(req, receiptChange(receiptLedgerIds ?? [saved.ledgerId], saved.date, receiptAccountSyncKey, receiptPreviousDate))
        : undefined
      return { ...transaction, ...(change ? { receiptChange: change } : {}) }
    },
  },
  {
    method: 'GET', path: '/api/debt/reviews', auth: DEBT_REVIEW,
    handler: ({ db }) => getPendingDebtReviews(db),
  },
  {
    method: 'POST', path: '/api/debt/transactions/:id/review', auth: DEBT_REVIEW,
    handler: async ({ body, db, id, user }) => {
      const data = await body() as { note?: unknown, reviewVersion?: unknown } | null
      return reviewDebtTransaction(db, id(), data?.note, user.displayName || user.username, data?.reviewVersion)
    },
  },
  {
    method: 'DELETE', path: '/api/debt/ledgers/:id/transactions/:txId', auth: 'user',
    handler: async ({ body, db, id, query, req, user }) => {
      const orphanedAccountSource = query('orphanedAccountSource') === '1'
      const ledgerId = id()
      const txId = id('txId')
      const { saved: deleted, commandId, replayed } = saveDebtCommand(
        db, user.id, await body(), { action: 'DEBT_DELETE', ledgerId, txId, orphanedAccountSource }, input =>
          deleteDebtTransaction(db, ledgerId, txId, user.id, {
            orphanedAccountSource,
            expectedVersion: requirePositiveVersion(input.expectedVersion, '账本流水版本'),
          }),
      )
      setMutationMetadata(req, {
        commandId, suppressChangeEvent: replayed,
        depositIds: deleted.depositId ? [deleted.depositId] : [],
      })
      const change = deleted.accountSyncKey && deleted.accountDate
        ? setReceiptChange(req, receiptChange([ledgerId], deleted.accountDate, deleted.accountSyncKey)) : undefined
      return orphanedAccountSource || deleted.accountSyncKey || deleted.ledgerReopened || deleted.deletedWriteOffCount > 0
        ? {
            ledgerReopened: deleted.ledgerReopened,
            ...(deleted.deletedWriteOffCount > 0 ? { deletedWriteOffCount: deleted.deletedWriteOffCount } : {}),
            ...(change ? { receiptChange: change } : {}),
          }
        : null
    },
  },
]
