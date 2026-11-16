/**
 * 资金流水（account_entries）：按日保存、行级增删改、排序、付款待办、日汇总。
 *
 * 并发控制三件套：expectedVersion（行版本）、expectedDayRevision（当日版本）、
 * expectedDatabaseGeneration（库世代号）。commandId + 请求哈希做幂等回执。
 * 本模块是 money/ 的最上层，可以 import 这一目录下的任何模块。
 */
import { reconcileAccountExpenses, syncTrackingNumbers, syncPurchaseItems, readTrackingNumbers, readPurchaseItems } from './accountExpenses'
import crypto from 'node:crypto'
import {
  type AccountEntryInput,
  type AccountPaymentReminder,
  type LinkedDebtOrderRef,
} from '../../models'
import {
  type AppDatabase,
  assertDatabaseGeneration,
  centsToMoney,
  createConflictError,
  createValidationError,
  escapeHtml,
  getAccountEntriesRevision,
  getDatabaseGeneration,
  incrementAccountDayRevision,
  moneyToCents,
  normalizeIsoDate,
  nowLocal,
  requireAccountEntryVersion,
  requireAccountSyncKey,
  requireCommandId,
  requireDatabaseGeneration,
  requireIsoDate,
  requireRevision,
} from '../core'
import {
  writeLog,
} from '../log'
import {
  normalizeAccountEntryInput,
  type NormalizedAccountEntry,
  rowToAccountEntry,
} from './accountEntry'
import {
  ACCOUNT_ENTRY_DEBT_SOURCE,
  ACCOUNT_PAYMENT_MATCH_WINDOW_DAYS,
  ACCOUNT_PAYMENT_REMINDER_SOURCE,
  findLikelyRecordedLedgerPayment,
} from './debt'
import {
  getActiveDepositRecords,
  getDepositRecord,
} from './deposit'
import {
  reconcileLinkedDeposits,
  reconcileSettlementDeposits,
} from './reconcile'
import { guardSalesPaymentEntries, revertSalesPayments } from './salesPaymentEntries'
import { purchasePaymentItemKey } from '../../../src/domain/accountExpense'

export function getAccountEntriesByDate(db: AppDatabase, date: unknown) {
  const cleanDate = normalizeIsoDate(date)
  return (db.prepare(`
    SELECT *
    FROM account_entries
    WHERE date = ?
    ORDER BY sort_order ASC, id ASC
  `).all(cleanDate) as Record<string, unknown>[]).map(row => rowToAccountEntry(row, db))
}

export function getAccountEntriesSnapshot(db: AppDatabase, date: unknown) {
  const cleanDate = normalizeIsoDate(date)
  return {
    rows: getAccountEntriesByDate(db, cleanDate),
    revision: getAccountEntriesRevision(db, cleanDate),
    databaseGeneration: getDatabaseGeneration(db),
  }
}


export function getLinkedDebtOrderRefs(db: AppDatabase): LinkedDebtOrderRef[] {
  const rows = db.prepare(`
    SELECT id, date, subject, remark
    FROM account_entries
    WHERE entry_type = '欠款入账'
       OR remark LIKE '%关联销售单%'
    ORDER BY date DESC, id DESC
  `).all() as Record<string, unknown>[]
  const refs: LinkedDebtOrderRef[] = []
  const seen = new Set<string>()

  for (const row of rows) {
    const entryId = Number(row.id ?? 0)
    const date = String(row.date ?? '')
    const haystack = `${String(row.subject ?? '')}\n${String(row.remark ?? '')}`
    for (const orderNo of extractLinkedDebtOrderNos(haystack)) {
      const key = `${entryId}:${orderNo}`
      if (seen.has(key)) continue
      seen.add(key)
      refs.push({ orderNo, date, entryId })
    }
  }

  return refs
}

/**
 * 把一条「欠款入账」和账本里那笔先记上的收款接上（同地址、同金额、±7 天、未被关联）。
 * 接上之后这笔收款就有了资金流水作证，不再待复核；日后流水被删，它也会进「待删除」提醒。
 */
function linkAccountEntryToLedgerPayment(
  db: AppDatabase,
  syncKey: string,
  entry: { ledgerId: number, amountCents: number, date: string, ledgerAddress: string },
) {
  const match = findLikelyRecordedLedgerPayment(db, entry.ledgerId, entry.amountCents, entry.date)
  if (!match) return null
  db.prepare('UPDATE debt_transactions SET source_type = ?, source_key = ? WHERE id = ?')
    .run(ACCOUNT_PAYMENT_REMINDER_SOURCE, syncKey, match.transactionId)
  db.prepare("UPDATE account_entries SET payment_reminder_ignored_at = '' WHERE sync_key = ?").run(syncKey)
  writeLog(
    db,
    `资金流水关联已有收款：<strong>${escapeHtml(entry.ledgerAddress)}</strong> ${match.date} 的流水 ID ${match.transactionId}`,
    'other',
  )
  return match
}

/**
 * 保存每日流水后，替这一天还没被认领的「欠款入账」去账本里找先记上的那笔收款。
 *
 * 和账本那侧的自动认领（findClaimableAccountPaymentReminderKey）对称：
 * 不管先记账本还是先记流水，两边金额地址对得上就自动接上，不用再去待办里点「忽略」。
 * 这里要卡 ±7 天 —— 候选是账本里历史上所有没关联的收款，不卡就会认到陈年旧账。
 */
function autoLinkAccountDebtEntries(db: AppDatabase, date: string) {
  const rows = db.prepare(`
    SELECT a.sync_key, a.date, a.debt_ledger_id, a.amount_cents, l.address AS ledger_address
    FROM account_entries a
    JOIN debt_ledgers l ON l.id = a.debt_ledger_id
    WHERE a.date = ?
      AND a.entry_type = '欠款入账'
      AND a.amount_cents > 0
      AND TRIM(COALESCE(a.sync_key, '')) <> ''
      AND NOT EXISTS (
        SELECT 1
        FROM debt_transactions t
        WHERE (
            (t.source_type = ? AND t.source_key = a.sync_key)
            OR (
              t.source_type = ?
              AND (t.source_key = a.sync_key OR t.source_key LIKE a.sync_key || ':%')
            )
          )
          AND COALESCE(t.deleted_at, '') = ''
      )
    ORDER BY a.sort_order ASC, a.id ASC
  `).all(date, ACCOUNT_PAYMENT_REMINDER_SOURCE, ACCOUNT_ENTRY_DEBT_SOURCE) as Record<string, unknown>[]
  for (const row of rows) {
    linkAccountEntryToLedgerPayment(db, String(row.sync_key), {
      ledgerId: Number(row.debt_ledger_id),
      amountCents: Number(row.amount_cents),
      date: String(row.date),
      ledgerAddress: String(row.ledger_address ?? ''),
    })
  }
}

export function getAccountPaymentReminders(db: AppDatabase): AccountPaymentReminder[] {
  const missingPaymentRows = db.prepare(`
    SELECT
      a.id AS account_entry_id,
      a.sync_key,
      a.date,
      a.debt_ledger_id AS ledger_id,
      a.amount_cents,
      a.payment_method,
      a.remark,
      a.payment_reminder_ignored_at,
      l.address AS ledger_address,
      l.status AS ledger_status,
      c.name AS customer
    FROM account_entries a
    JOIN debt_ledgers l ON l.id = a.debt_ledger_id
    JOIN debt_customers c ON c.id = l.customer_id
    WHERE a.entry_type = '欠款入账'
      AND a.amount_cents > 0
      AND a.debt_ledger_id IS NOT NULL
      AND TRIM(COALESCE(a.sync_key, '')) <> ''
      AND NOT EXISTS (
        SELECT 1
        FROM debt_transactions t
        WHERE (
            (t.source_type = ? AND t.source_key = a.sync_key)
            OR (
              t.source_type = ?
              AND (t.source_key = a.sync_key OR t.source_key LIKE a.sync_key || ':%')
            )
          )
          AND COALESCE(t.deleted_at, '') = ''
      )
    ORDER BY a.date ASC, a.id ASC
  `).all(ACCOUNT_PAYMENT_REMINDER_SOURCE, ACCOUNT_ENTRY_DEBT_SOURCE) as Record<string, unknown>[]

  const orphanedPaymentRows = db.prepare(`
    SELECT
      t.id AS transaction_id,
      t.source_key AS sync_key,
      t.date,
      t.ledger_id,
      t.amount_cents,
      t.method AS payment_method,
      t.remark,
      l.address AS ledger_address,
      l.status AS ledger_status,
      c.name AS customer
    FROM debt_transactions t
    JOIN debt_ledgers l ON l.id = t.ledger_id
    JOIN debt_customers c ON c.id = l.customer_id
    WHERE t.source_type = ?
      AND t.type = 'PAYMENT'
      AND COALESCE(t.deleted_at, '') = ''
      AND TRIM(COALESCE(t.source_key, '')) <> ''
      AND NOT EXISTS (
        SELECT 1
        FROM account_entries a
        WHERE a.sync_key = t.source_key
          AND a.entry_type = '欠款入账'
          AND a.amount_cents > 0
          AND a.debt_ledger_id = t.ledger_id
          AND a.amount_cents = t.amount_cents
      )
    ORDER BY t.date ASC, t.id ASC
  `).all(ACCOUNT_PAYMENT_REMINDER_SOURCE) as Record<string, unknown>[]

  const missingPayments: AccountPaymentReminder[] = missingPaymentRows.map(row => {
    const ignoredAt = String(row.payment_reminder_ignored_at ?? '')
    const ledgerId = Number(row.ledger_id ?? 0)
    const amountCents = Number(row.amount_cents ?? 0)
    const date = String(row.date ?? '')
    return {
      action: 'CREATE_PAYMENT',
      accountEntryId: Number(row.account_entry_id ?? 0),
      syncKey: String(row.sync_key ?? ''),
      date,
      ledgerId,
      ledgerAddress: String(row.ledger_address ?? ''),
      customer: String(row.customer ?? ''),
      amount: centsToMoney(amountCents),
      paymentMethod: String(row.payment_method ?? ''),
      remark: String(row.remark ?? ''),
      ledgerStatus: String(row.ledger_status ?? 'ACTIVE') === 'ARCHIVED' ? 'ARCHIVED' : 'ACTIVE',
      // 两个字段都「没有就不写」：待办对象是直接 JSON 出去的，
      // 挂一堆 undefined 键只会让消费端的等值比较凭空多出噪声。
      ...(ignoredAt ? { ignoredAt } : {}),
      // 还挂着的待办才需要找「疑似账本里已有」——挂在行上给用户看，
      // 让他点「忽略」之前有据可依，而不是凭记忆赌一把。
      ...(ignoredAt ? {} : (() => {
        const likelyMatch = findLikelyRecordedLedgerPayment(db, ledgerId, amountCents, date)
        return likelyMatch ? { likelyMatch } : {}
      })()),
    }
  })

  const orphanedPayments: AccountPaymentReminder[] = orphanedPaymentRows.map(row => ({
    action: 'DELETE_PAYMENT',
    transactionId: Number(row.transaction_id ?? 0),
    syncKey: String(row.sync_key ?? ''),
    date: String(row.date ?? ''),
    ledgerId: Number(row.ledger_id ?? 0),
    ledgerAddress: String(row.ledger_address ?? ''),
    customer: String(row.customer ?? ''),
    amount: centsToMoney(Number(row.amount_cents ?? 0)),
    paymentMethod: String(row.payment_method ?? ''),
    remark: String(row.remark ?? ''),
    ledgerStatus: String(row.ledger_status ?? 'ACTIVE') === 'ARCHIVED' ? 'ARCHIVED' : 'ACTIVE',
  }))

  return [...orphanedPayments, ...missingPayments].sort((left, right) =>
    left.date.localeCompare(right.date)
      || left.ledgerAddress.localeCompare(right.ledgerAddress, 'zh-CN')
      || left.action.localeCompare(right.action),
  )
}

/**
 * 「这笔账本里已经记过了，别再提醒我」。
 *
 * 先找证据：账本里有没有一笔同地址、同金额、没被认领、日期在 ±7 天内的收款。
 *
 * - **找得到** → 直接把两边接上（写 source_type/source_key），而不是把提醒藏起来。
 *   接上才是对事实的记录：日后这条资金流水被删，账本那笔也会被提醒清理；
 *   而单纯藏起来的话，两边从此各说各话，没人再对得上。
 * - **找不到** → 不许一键静音。force 为假时抛 NO_MATCH，由前端弹窗把后果讲清楚，
 *   用户确认后再带 force 回来。**能忽略的只有「找不到证据」这一种情况**，
 *   所以这个标记的含义始终是「用户亲口担保过」，不是系统猜的。
 *
 * 不动 version / revision：忽略标记不属于流水本身的可编辑内容，
 * 碰它会让其他客户端正在编辑的这一天平白撞上版本冲突。
 */
export function ignoreAccountPaymentReminder(db: AppDatabase, syncKey: unknown, force: unknown) {
  const cleanKey = requireAccountSyncKey(syncKey)
  const forced = force === true

  return db.transaction(() => {
    const entry = db.prepare(`
      SELECT a.entry_type, a.date, a.debt_ledger_id, a.amount_cents, a.payment_reminder_ignored_at,
             l.address AS ledger_address
      FROM account_entries a
      LEFT JOIN debt_ledgers l ON l.id = a.debt_ledger_id
      WHERE a.sync_key = ?
    `).get(cleanKey) as Record<string, unknown> | undefined
    if (!entry) {
      throw createConflictError('该资金流水已不存在，请刷新后重试', 'ENTRY_EDIT_CONFLICT')
    }
    const ledgerId = Number(entry.debt_ledger_id ?? 0)
    const amountCents = Number(entry.amount_cents ?? 0)
    const date = String(entry.date ?? '')
    if (String(entry.entry_type ?? '') !== '欠款入账' || !ledgerId || amountCents <= 0) {
      throw createValidationError('这条资金流水没有对应的收款待办')
    }

    // 别的客户端可能刚刚把它登记掉了——待办本来就已经不在了，直接当作已完成。
    const claimed = db.prepare(`
      SELECT 1 FROM debt_transactions
      WHERE (
          (source_type = ? AND source_key = ?)
          OR (source_type = ? AND (source_key = ? OR source_key LIKE ? || ':%'))
        )
        AND COALESCE(deleted_at, '') = ''
      LIMIT 1
    `).get(
      ACCOUNT_PAYMENT_REMINDER_SOURCE, cleanKey,
      ACCOUNT_ENTRY_DEBT_SOURCE, cleanKey, cleanKey,
    )
    if (claimed) return { resolution: 'ALREADY_LINKED' as const, syncKey: cleanKey }

    const match = linkAccountEntryToLedgerPayment(db, cleanKey, {
      ledgerId, amountCents, date, ledgerAddress: String(entry.ledger_address ?? ''),
    })
    if (match) return { resolution: 'LINKED' as const, syncKey: cleanKey, match }

    if (!forced) {
      throw createConflictError(
        `账本里找不到与这笔资金流水对应的收款（同金额、前后 ${ACCOUNT_PAYMENT_MATCH_WINDOW_DAYS} 天内、且未被关联）`,
        'ACCOUNT_PAYMENT_REMINDER_NO_MATCH',
      )
    }

    db.prepare('UPDATE account_entries SET payment_reminder_ignored_at = ? WHERE sync_key = ?')
      .run(nowLocal(), cleanKey)
    writeLog(
      db,
      `忽略收款待办：<strong>${escapeHtml(String(entry.ledger_address ?? ''))}</strong> ${date} ¥${centsToMoney(amountCents)}`,
      'other',
    )
    return { resolution: 'IGNORED' as const, syncKey: cleanKey }
  })()
}

/** 忽略错了可以放回来——待办面板的「已忽略」分组走这里 */
export function restoreAccountPaymentReminder(db: AppDatabase, syncKey: unknown) {
  const cleanKey = requireAccountSyncKey(syncKey)
  const result = db.prepare("UPDATE account_entries SET payment_reminder_ignored_at = '' WHERE sync_key = ?")
    .run(cleanKey)
  if (result.changes !== 1) {
    throw createConflictError('该资金流水已不存在，请刷新后重试', 'ENTRY_EDIT_CONFLICT')
  }
  writeLog(db, `恢复收款待办：${escapeHtml(cleanKey)}`, 'other')
  return { syncKey: cleanKey }
}

export function extractLinkedDebtOrderNos(value: string) {
  const matches = value.match(/\b(?:XSCKD|XSTHD|CKD|THD)-\d{8}-\d+\b/g)
  return matches ? Array.from(new Set(matches)) : []
}

export interface AccountSaveTestHooks {
  afterReconcile?: () => void
}

/** Batch insert/update with one receipt; unrelated day rows are read inside the transaction. */
export function saveAccountPurchasePayments(db: AppDatabase, date: unknown, entries: unknown, commandId: unknown, generation: unknown, hooks?: AccountSaveTestHooks) {
  const cleanDate = requireIsoDate(date, '记账日期'), command = requireCommandId(commandId)
  const expectedGeneration = requireDatabaseGeneration(generation)
  if (!Array.isArray(entries) || !entries.length || entries.length > 100) throw createValidationError('请选择1至100条调货记录')
  const hash = accountCommandHash({ commandType: 'PURCHASE_PAYMENTS', date: cleanDate, entries, generation: expectedGeneration })
  return db.transaction(() => {
    const replay = readAccountCommandReceipt(db, command, hash)
    if (replay) return replay
    assertDatabaseGeneration(db, expectedGeneration)
    const snapshot = getAccountEntriesSnapshot(db, cleanDate)
    const byTargetKey = new Map<string, unknown>()
    for (const raw of entries) {
      if (!raw || typeof raw !== 'object' || raw.entryType !== '费用' || raw.expenseSubtype !== 'PURCHASE') throw createValidationError('货款流水格式无效')
      const key = requireAccountSyncKey(raw.syncKey)
      if (byTargetKey.has(key)) throw createValidationError('货款流水标识重复')
      byTargetKey.set(key, raw)
      const existing = db.prepare('SELECT date, version FROM account_entries WHERE sync_key = ?').get(key) as {date: string, version: number} | undefined
      if (existing ? existing.date !== cleanDate || existing.version !== Number(raw.version) : Number(raw.version ?? 0) !== 0) throw createConflictError('目标流水已修改，请重新载入', 'ENTRY_EDIT_CONFLICT')
    }
    const existingKeys = new Set(snapshot.rows.map(row => row.syncKey))
    const replaced = snapshot.rows.map(row => byTargetKey.get(row.syncKey) ?? row)
    const appended = entries.filter(raw => !existingKeys.has(requireAccountSyncKey((raw as Record<string, unknown>).syncKey)))
    const desired = [...replaced, ...appended]
      .map((row, sortOrder) => ({ ...(row as Record<string, unknown>), sortOrder, orderAmount: null, settlementDepositId: null, depositDeduction: 0, writeOffAmount: 0 }))
    const saved = saveAccountEntriesForDate(db, cleanDate, desired, snapshot.revision, `${command}:rows`, expectedGeneration, hooks)
    writeAccountCommandReceipt(db, command, 'PURCHASE_PAYMENTS', hash, saved)
    return saved
  })()
}

export function saveAccountEntriesForDate(
  db: AppDatabase,
  date: unknown,
  entries: unknown,
  expectedRevision: unknown,
  commandId: unknown,
  expectedDatabaseGeneration: unknown,
  testHooks?: AccountSaveTestHooks,
) {
  const cleanDate = requireIsoDate(date, '流水日期')
  const expected = requireRevision(expectedRevision)
  const cleanCommandId = requireCommandId(commandId)
  const expectedGeneration = requireDatabaseGeneration(expectedDatabaseGeneration)
  const normalized = normalizeAccountEntriesForDate(cleanDate, entries)

  const requestHash = crypto.createHash('sha256').update(JSON.stringify({
    date: cleanDate,
    expectedDayRevision: expected,
    expectedDatabaseGeneration: expectedGeneration,
    entries,
  })).digest('hex')

  const tx = db.transaction(() => {
    const receipt = db.prepare('SELECT request_hash, result_json FROM command_receipts WHERE command_id = ?')
      .get(cleanCommandId) as { request_hash?: string, result_json?: string } | undefined
    if (receipt) {
      if (receipt.request_hash !== requestHash) {
        throw createConflictError('该命令标识已用于其他请求，请重新操作', 'COMMAND_ID_REUSED')
      }
      return {
        ...JSON.parse(String(receipt.result_json ?? '{}')),
        databaseGeneration: getDatabaseGeneration(db),
        idempotentReplay: true,
      }
    }

    if (expectedGeneration !== getDatabaseGeneration(db)) {
      throw createConflictError('数据库已还原或重新启动，请重新加载后再保存', 'DATABASE_GENERATION_CHANGED')
    }

    const currentRevision = getAccountEntriesRevision(db, cleanDate)
    if (expected !== currentRevision) {
      throw createConflictError('该日期的流水已被其他客户端更新，请刷新后重新操作')
    }

    const previousRows = db.prepare('SELECT * FROM account_entries WHERE date = ?')
      .all(cleanDate) as Array<Record<string, unknown>>
    const revertedOrderIds = guardSalesPaymentEntries(previousRows, normalized)

    reconcileAccountExpenses(db, previousRows, normalized)
    reconcileLinkedDeposits(db, cleanDate, previousRows, normalized)
    reconcileSettlementDeposits(db, cleanDate, previousRows, normalized)
    // 欠款入账只用于生成地址账本待办，不再自动写入 debt_transactions。
    testHooks?.afterReconcile?.()

    const now = nowLocal()
    applyAccountDayRows(db, cleanDate, previousRows, normalized, now)
    const salesReverted = revertSalesPayments(db, revertedOrderIds)
    autoLinkAccountDebtEntries(db, cleanDate)

    incrementAccountDayRevision(db, cleanDate)
    writeLog(db, `保存每日流水：<strong>${escapeHtml(cleanDate)}</strong>，共 ${normalized.length} 条`, 'system')
    const snapshot = getAccountEntriesSnapshot(db, cleanDate)
    const affectedDepositIds = Array.from(new Set(snapshot.rows.flatMap(row => [row.depositId, row.settlementDepositId])
      .filter((id): id is number => Number.isSafeInteger(id) && Number(id) > 0)))
    const affectedDeposits = affectedDepositIds.map(id => getDepositRecord(db, id))
    const result = { ...snapshot, affectedDeposits, salesReverted, idempotentReplay: false }
    db.prepare(`
      INSERT INTO command_receipts(command_id, command_type, request_hash, result_json, created_at)
      VALUES (?, 'SAVE_ACCOUNT_DAY', ?, ?, ?)
    `).run(cleanCommandId, requestHash, JSON.stringify(result), new Date().toISOString())
    db.prepare("DELETE FROM command_receipts WHERE datetime(created_at) < datetime('now', '-30 days')").run()
    return result
  })

  return tx()
}

export function patchAccountEntry(
  db: AppDatabase,
  syncKey: unknown,
  date: unknown,
  entry: unknown,
  expectedVersion: unknown,
  commandId: unknown,
  expectedDatabaseGeneration: unknown,
  testHooks?: AccountSaveTestHooks,
) {
  const cleanSyncKey = requireAccountSyncKey(syncKey)
  const cleanDate = requireIsoDate(date, '流水日期')
  const expected = requireAccountEntryVersion(expectedVersion)
  const cleanCommandId = requireCommandId(commandId)
  const expectedGeneration = requireDatabaseGeneration(expectedDatabaseGeneration)
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw createValidationError('流水数据格式无效')
  const submitted: Record<string, unknown> = {
    ...(entry as Record<string, unknown>),
    syncKey: cleanSyncKey,
    date: cleanDate,
  }
  const requestHash = accountCommandHash({
    commandType: 'PATCH_ACCOUNT_ENTRY',
    syncKey: cleanSyncKey,
    date: cleanDate,
    expectedVersion: expected,
    expectedDatabaseGeneration: expectedGeneration,
    entry: submitted,
  })

  return db.transaction(() => {
    const replay = readAccountCommandReceipt(db, cleanCommandId, requestHash)
    if (replay) return replay
    assertDatabaseGeneration(db, expectedGeneration)

    const existing = db.prepare('SELECT * FROM account_entries WHERE sync_key = ?')
      .get(cleanSyncKey) as Record<string, unknown> | undefined
    if (existing) {
      if (String(existing.date ?? '') !== cleanDate) {
        throw createConflictError('该流水已属于其他日期，请刷新后重试', 'ENTRY_DATE_CONFLICT')
      }
      if (expected === 0 || Number(existing.version ?? 1) !== expected) {
        throw createConflictError('该流水已被其他客户端修改，请刷新后重试', 'ENTRY_EDIT_CONFLICT')
      }
    } else if (expected !== 0) {
      throw createConflictError('该流水已被其他客户端删除，请刷新后重试', 'ENTRY_EDIT_CONFLICT')
    }

    const previousRows = db.prepare('SELECT * FROM account_entries WHERE date = ? ORDER BY sort_order, id')
      .all(cleanDate) as Array<Record<string, unknown>>
    const fallbackSortOrder = existing
      ? Number(existing.sort_order ?? 0)
      : previousRows.reduce((max, row) => Math.max(max, Number(row.sort_order ?? -1)), -1) + 1
    if (submitted.sortOrder === undefined) submitted.sortOrder = fallbackSortOrder
    const desiredEntries: ReturnType<typeof rowToAccountEntry>[] = previousRows
      .filter(row => String(row.sync_key ?? '') !== cleanSyncKey)
      .map(row => ({
        ...rowToAccountEntry(row, db),
        orderAmount: null,
        settlementDepositId: null,
        depositDeduction: 0,
        writeOffAmount: 0,
      }))
    desiredEntries.push(submitted as unknown as ReturnType<typeof rowToAccountEntry>)
    desiredEntries.sort((a, b) => Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0))
    const normalized = normalizeAccountEntriesForDate(cleanDate, desiredEntries)
    // patch 只动一行，不会删行；这里只为拦下对销售单收款流水的修改
    guardSalesPaymentEntries(previousRows, normalized)

    reconcileAccountExpenses(db, previousRows, normalized)
    reconcileLinkedDeposits(db, cleanDate, previousRows, normalized)
    reconcileSettlementDeposits(db, cleanDate, previousRows, normalized)
    // 欠款入账只用于生成地址账本待办，不再自动写入 debt_transactions。
    testHooks?.afterReconcile?.()
    const now = nowLocal()
    applyAccountDayRows(db, cleanDate, previousRows, normalized, now)
    autoLinkAccountDebtEntries(db, cleanDate)
    incrementAccountDayRevision(db, cleanDate)
    writeLog(db, `保存流水：<strong>${escapeHtml(cleanDate)}</strong> / ${escapeHtml(cleanSyncKey)}`, 'system')

    const savedRow = db.prepare('SELECT * FROM account_entries WHERE sync_key = ?')
      .get(cleanSyncKey) as Record<string, unknown> | undefined
    if (!savedRow) throw new Error('流水保存后未找到目标记录')
    const target = normalized.find(row => row.syncKey === cleanSyncKey)
    const result = {
      row: rowToAccountEntry(savedRow, db),
      revision: getAccountEntriesRevision(db, cleanDate),
      databaseGeneration: getDatabaseGeneration(db),
      affectedDeposits: getActiveDepositRecords(db, [
        Number(existing?.deposit_id ?? 0),
        Number(existing?.settlement_deposit_id ?? 0),
        Number(target?.depositId ?? 0),
        Number(target?.settlementDepositId ?? 0),
      ]),
      idempotentReplay: false,
    }
    writeAccountCommandReceipt(db, cleanCommandId, 'PATCH_ACCOUNT_ENTRY', requestHash, result)
    return result
  })()
}

export function deleteAccountEntry(
  db: AppDatabase,
  syncKey: unknown,
  expectedVersion: unknown,
  commandId: unknown,
  expectedDatabaseGeneration: unknown,
  testHooks?: AccountSaveTestHooks,
) {
  const cleanSyncKey = requireAccountSyncKey(syncKey)
  const expected = requireAccountEntryVersion(expectedVersion, false)
  const cleanCommandId = requireCommandId(commandId)
  const expectedGeneration = requireDatabaseGeneration(expectedDatabaseGeneration)
  const requestHash = accountCommandHash({
    commandType: 'DELETE_ACCOUNT_ENTRY',
    syncKey: cleanSyncKey,
    expectedVersion: expected,
    expectedDatabaseGeneration: expectedGeneration,
  })

  return db.transaction(() => {
    const replay = readAccountCommandReceipt(db, cleanCommandId, requestHash)
    if (replay) return replay
    assertDatabaseGeneration(db, expectedGeneration)
    const existing = db.prepare('SELECT * FROM account_entries WHERE sync_key = ?')
      .get(cleanSyncKey) as Record<string, unknown> | undefined
    if (!existing || Number(existing.version ?? 1) !== expected) {
      throw createConflictError('该流水已被其他客户端修改或删除，请刷新后重试', 'ENTRY_EDIT_CONFLICT')
    }
    const cleanDate = String(existing.date ?? '')
    const previousRows = db.prepare('SELECT * FROM account_entries WHERE date = ? ORDER BY sort_order, id')
      .all(cleanDate) as Array<Record<string, unknown>>
    const desiredEntries: ReturnType<typeof rowToAccountEntry>[] = previousRows
      .filter(row => String(row.sync_key ?? '') !== cleanSyncKey)
      .map(row => ({
        ...rowToAccountEntry(row, db),
        orderAmount: null,
        settlementDepositId: null,
        depositDeduction: 0,
        writeOffAmount: 0,
      }))
    const normalized = normalizeAccountEntriesForDate(cleanDate, desiredEntries)
    const revertedOrderIds = guardSalesPaymentEntries(previousRows, normalized)

    reconcileAccountExpenses(db, previousRows, normalized)
    reconcileLinkedDeposits(db, cleanDate, previousRows, normalized)
    reconcileSettlementDeposits(db, cleanDate, previousRows, normalized)
    // 欠款入账只用于生成地址账本待办，不再自动写入 debt_transactions。
    testHooks?.afterReconcile?.()
    applyAccountDayRows(db, cleanDate, previousRows, normalized, nowLocal())
    // 删的是销售单收款流水：单据退回未付款，同一张单其余的收款流水一起删
    const salesReverted = revertSalesPayments(db, revertedOrderIds)
    incrementAccountDayRevision(db, cleanDate)
    writeLog(db, `删除流水：<strong>${escapeHtml(cleanDate)}</strong> / ${escapeHtml(cleanSyncKey)}`, 'system')

    const result = {
      deletedSyncKey: cleanSyncKey,
      date: cleanDate,
      salesReverted,
      revision: getAccountEntriesRevision(db, cleanDate),
      databaseGeneration: getDatabaseGeneration(db),
      affectedDeposits: getActiveDepositRecords(db, [
        Number(existing.deposit_id ?? 0),
        Number(existing.settlement_deposit_id ?? 0),
      ]),
      idempotentReplay: false,
    }
    writeAccountCommandReceipt(db, cleanCommandId, 'DELETE_ACCOUNT_ENTRY', requestHash, result)
    return result
  })()
}

export function reorderAccountEntries(
  db: AppDatabase,
  date: unknown,
  items: unknown,
  commandId: unknown,
  expectedDatabaseGeneration: unknown,
) {
  const cleanDate = requireIsoDate(date, '流水日期')
  const cleanCommandId = requireCommandId(commandId)
  const expectedGeneration = requireDatabaseGeneration(expectedDatabaseGeneration)
  if (!Array.isArray(items)) throw createValidationError('流水排序数据必须为数组')
  const normalizedItems = items.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw createValidationError(`第 ${index + 1} 个排序项格式无效`)
    }
    const value = item as { syncKey?: unknown, expectedVersion?: unknown }
    return {
      syncKey: requireAccountSyncKey(value.syncKey),
      expectedVersion: requireAccountEntryVersion(value.expectedVersion, false),
      sortOrder: index,
    }
  })
  if (new Set(normalizedItems.map(item => item.syncKey)).size !== normalizedItems.length) {
    throw createValidationError('流水排序标识重复')
  }
  const requestHash = accountCommandHash({
    commandType: 'REORDER_ACCOUNT_ENTRIES',
    date: cleanDate,
    items: normalizedItems,
    expectedDatabaseGeneration: expectedGeneration,
  })

  return db.transaction(() => {
    const replay = readAccountCommandReceipt(db, cleanCommandId, requestHash)
    if (replay) return replay
    assertDatabaseGeneration(db, expectedGeneration)
    const currentRows = db.prepare('SELECT * FROM account_entries WHERE date = ? ORDER BY sort_order, id')
      .all(cleanDate) as Array<Record<string, unknown>>
    const currentByKey = new Map(currentRows.map(row => [String(row.sync_key ?? ''), row]))
    if (currentRows.length !== normalizedItems.length
      || normalizedItems.some(item => !currentByKey.has(item.syncKey))) {
      throw createConflictError('流水集合已变化，请刷新后重新排序', 'ENTRY_REORDER_CONFLICT')
    }
    for (const item of normalizedItems) {
      const current = currentByKey.get(item.syncKey)!
      if (Number(current.version ?? 1) !== item.expectedVersion) {
        throw createConflictError('排序中的流水已被其他客户端修改，请刷新后重试', 'ENTRY_REORDER_CONFLICT')
      }
    }

    const now = nowLocal()
    const update = db.prepare(`
      UPDATE account_entries
      SET sort_order = ?, version = version + 1, updated_at = ?
      WHERE sync_key = ? AND date = ? AND version = ?
    `)
    let changed = false
    for (const item of normalizedItems) {
      const current = currentByKey.get(item.syncKey)!
      if (Number(current.sort_order ?? 0) === item.sortOrder) continue
      const result = update.run(item.sortOrder, now, item.syncKey, cleanDate, item.expectedVersion)
      if (result.changes !== 1) {
        throw createConflictError('流水排序发生并发冲突，请刷新后重试', 'ENTRY_REORDER_CONFLICT')
      }
      changed = true
    }
    if (changed) {
      incrementAccountDayRevision(db, cleanDate)
      writeLog(db, `调整流水排序：<strong>${escapeHtml(cleanDate)}</strong>`, 'system')
    }
    const rows = getAccountEntriesByDate(db, cleanDate)
    const result = {
      rows,
      changed,
      revision: getAccountEntriesRevision(db, cleanDate),
      databaseGeneration: getDatabaseGeneration(db),
      idempotentReplay: false,
    }
    writeAccountCommandReceipt(db, cleanCommandId, 'REORDER_ACCOUNT_ENTRIES', requestHash, result)
    return result
  })()
}

export function accountCommandHash(value: unknown) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

export function readAccountCommandReceipt(db: AppDatabase, commandId: string, requestHash: string) {
  const receipt = db.prepare('SELECT request_hash, result_json FROM command_receipts WHERE command_id = ?')
    .get(commandId) as { request_hash?: string, result_json?: string } | undefined
  if (!receipt) return null
  if (receipt.request_hash !== requestHash) {
    throw createConflictError('该命令标识已用于其他请求，请重新操作', 'COMMAND_ID_REUSED')
  }
  return {
    ...JSON.parse(String(receipt.result_json ?? '{}')),
    databaseGeneration: getDatabaseGeneration(db),
    idempotentReplay: true,
  }
}

export function writeAccountCommandReceipt(
  db: AppDatabase,
  commandId: string,
  commandType: string,
  requestHash: string,
  result: unknown,
) {
  db.prepare(`
    INSERT INTO command_receipts(command_id, command_type, request_hash, result_json, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(commandId, commandType, requestHash, JSON.stringify(result), new Date().toISOString())
  db.prepare("DELETE FROM command_receipts WHERE datetime(created_at) < datetime('now', '-30 days')").run()
}

export function normalizeAccountEntriesForDate(date: string, entries: unknown) {
  if (!Array.isArray(entries)) throw createValidationError('流水数据必须为数组')

  const normalized = entries.map((row, index) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      throw createValidationError(`第 ${index + 1} 行格式无效`, { rowIndex: index })
    }
    const raw = row as AccountEntryInput
    const submittedType = String(raw.entryType ?? '').trim()
    if (!['费用', '成本', '销售单', '单据号', '定金', '欠款入账', '其他'].includes(submittedType)) {
      throw createValidationError(`第 ${index + 1} 行流水类型无效`, { rowIndex: index })
    }
    if (raw.date !== undefined && String(raw.date ?? '').trim() !== date) {
      throw createValidationError(`第 ${index + 1} 行日期与日聚合日期不一致`, { rowIndex: index })
    }
    if (raw.linkedDeposit != null && (!raw.linkedDeposit || typeof raw.linkedDeposit !== 'object' || Array.isArray(raw.linkedDeposit))) {
      throw createValidationError(`第 ${index + 1} 行关联定金格式无效`, { rowIndex: index })
    }
    const item = normalizeAccountEntryInput(raw, date)
    item.sortOrder = Number.isSafeInteger(Number(raw.sortOrder)) && Number(raw.sortOrder) >= 0
      ? Number(raw.sortOrder)
      : index
    if (!item.syncKey) throw createValidationError(`第 ${index + 1} 行缺少流水同步标识`, { rowIndex: index })
    if (!item.subject && !item.paymentMethod && item.amountCents === 0 && !item.remark) {
      throw createValidationError(`第 ${index + 1} 行为空，不能静默丢弃`, { rowIndex: index })
    }
    return item
  })

  const syncKeys = new Set<string>()
  for (let index = 0; index < normalized.length; index += 1) {
    const row = normalized[index]
    if (syncKeys.has(row.syncKey)) {
      throw createValidationError(`第 ${index + 1} 行流水同步标识重复`, { rowIndex: index, syncKey: row.syncKey })
    }
    syncKeys.add(row.syncKey)
  }
  return normalized
}

export function applyAccountDayRows(
  db: AppDatabase,
  date: string,
  previousRows: Array<Record<string, unknown>>,
  rows: NormalizedAccountEntry[],
  now: string,
) {
  for (const previous of previousRows) {
    previous.trackingNumbers = readTrackingNumbers(db, Number(previous.id))
    previous.purchaseItems = readPurchaseItems(db, Number(previous.id))
  }
  const previousByKey = new Map(previousRows.map(row => [String(row.sync_key ?? ''), row]))
  const desiredKeys = new Set(rows.map(row => row.syncKey))
  // Clear purchase_record_id on modified/removed rows first so reassigned records never hit idx_account_purchase_record mid-loop.
  const desiredByKey = new Map(rows.map(row => [row.syncKey, row]))
  for (const previous of previousRows) {
    const syncKey = String(previous.sync_key ?? '')
    const next = desiredByKey.get(syncKey)
    if (previous.purchase_record_id != null && (!next || !accountEntryRowMatches(previous, next))) {
      db.prepare('UPDATE account_entries SET purchase_record_id = NULL WHERE id = ?').run(Number(previous.id))
      previous.purchase_record_id = null
    }
  }
  const insert = db.prepare(`
    INSERT INTO account_entries
      (sync_key, date, direction, entry_type, subject, payment_method, deposit_id, debt_ledger_id,
       order_amount_cents, settlement_deposit_id, deposit_deduction_cents, write_off_amount_cents,
       amount_cents, remark, version, sort_order, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
  `)
  const update = db.prepare(`
    UPDATE account_entries
    SET direction = ?, entry_type = ?, subject = ?, payment_method = ?, deposit_id = ?, debt_ledger_id = ?,
        order_amount_cents = ?, settlement_deposit_id = ?, deposit_deduction_cents = ?, write_off_amount_cents = ?,
        amount_cents = ?, remark = ?, sort_order = ?, payment_reminder_ignored_at = ?,
        version = version + 1, updated_at = ?
    WHERE sync_key = ? AND date = ?
  `)

  for (const row of rows) {
    const previous = previousByKey.get(row.syncKey)
    if (!previous) {
      insert.run(
        row.syncKey, date, row.direction, row.entryType, row.subject, row.paymentMethod,
        row.depositId, row.debtLedgerId, row.orderAmountCents || null, row.settlementDepositId,
        row.depositDeductionCents, row.writeOffAmountCents, row.amountCents, row.remark,
        row.sortOrder, now, now,
      )
      db.prepare('UPDATE account_entries SET expense_subtype = ?, purchase_record_id = ? WHERE sync_key = ?').run(row.expenseSubtype ?? '', row.purchaseRecordId, row.syncKey)
      continue
    }
    if (accountEntryRowMatches(previous, row)) continue
    const settlement = preservedLegacySettlement(previous, row)
    update.run(
      row.direction, row.entryType, row.subject, row.paymentMethod, row.depositId, row.debtLedgerId,
      settlement.orderAmountCents || null, settlement.settlementDepositId, settlement.depositDeductionCents,
      settlement.writeOffAmountCents, row.amountCents, row.remark, row.sortOrder,
      preservedPaymentReminderIgnore(previous, row), now, row.syncKey, date,
    )
    db.prepare('UPDATE account_entries SET expense_subtype = ?, purchase_record_id = ? WHERE sync_key = ?').run(row.expenseSubtype ?? '', row.purchaseRecordId, row.syncKey)
  }

  for (const previous of previousRows) {
    const syncKey = String(previous.sync_key ?? '')
    if (!desiredKeys.has(syncKey)) db.prepare('DELETE FROM account_entries WHERE id = ?').run(Number(previous.id))
  }
  syncTrackingNumbers(db, rows)
  syncPurchaseItems(db, rows)
}

/**
 * 「这笔账本里已经记过了」这句担保，是对着某个地址的某个金额说的。
 * 金额、地址、流水类型任意一项被改掉，担保就不再成立，标记必须作废 ——
 * 否则用户把 5,000 改成 8,000，那条本该重新冒出来的待办会被旧标记一直压着。
 */
export function preservedPaymentReminderIgnore(previous: Record<string, unknown>, row: NormalizedAccountEntry) {
  const ignoredAt = String(previous.payment_reminder_ignored_at ?? '')
  if (!ignoredAt) return ''
  const sameTarget = Number(previous.amount_cents ?? 0) === row.amountCents
    && (previous.debt_ledger_id == null ? null : Number(previous.debt_ledger_id)) === row.debtLedgerId
    && String(previous.entry_type ?? '') === row.entryType
  return sameTarget ? ignoredAt : ''
}

export function accountEntryRowMatches(previous: Record<string, unknown>, row: NormalizedAccountEntry) {
  const settlement = preservedLegacySettlement(previous, row)
  const nullableInteger = (value: unknown) => value == null ? null : Number(value)
  const prevPurchasePairs = Array.isArray(previous.purchaseItems)
    ? (previous.purchaseItems as Array<{ purchaseRecordId: number; purchaseOrderId?: number; amount: number }>).map(it => [purchasePaymentItemKey(it), moneyToCents(it.amount)])
    : []
  const nextPurchasePairs = row.purchaseItems.map(it => [purchasePaymentItemKey(it), it.amountCents])
  return String(previous.direction ?? '') === row.direction
    && String(previous.entry_type ?? '') === row.entryType
    && String(previous.expense_subtype ?? '') === (row.expenseSubtype ?? '')
    && nullableInteger(previous.purchase_record_id) === row.purchaseRecordId
    && JSON.stringify(prevPurchasePairs) === JSON.stringify(nextPurchasePairs)
    && JSON.stringify(previous.trackingNumbers ?? []) === JSON.stringify(row.trackingNumbers)
    && String(previous.subject ?? '') === row.subject
    && String(previous.payment_method ?? '') === row.paymentMethod
    && nullableInteger(previous.deposit_id) === row.depositId
    && nullableInteger(previous.debt_ledger_id) === row.debtLedgerId
    && nullableInteger(previous.order_amount_cents) === (settlement.orderAmountCents || null)
    && nullableInteger(previous.settlement_deposit_id) === settlement.settlementDepositId
    && Number(previous.deposit_deduction_cents ?? 0) === settlement.depositDeductionCents
    && Number(previous.write_off_amount_cents ?? 0) === settlement.writeOffAmountCents
    && Number(previous.amount_cents ?? 0) === row.amountCents
    && String(previous.remark ?? '') === row.remark
    && Number(previous.sort_order ?? 0) === row.sortOrder
}

export function getAccountEntrySummary(db: AppDatabase, date: unknown) {
  const cleanDate = normalizeIsoDate(date)
  const row = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN amount_cents > 0 THEN amount_cents ELSE 0 END), 0) AS income_cents,
      COALESCE(SUM(CASE WHEN amount_cents < 0 THEN ABS(amount_cents) ELSE 0 END), 0) AS expense_cents,
      COUNT(*) AS count
    FROM account_entries
    WHERE date = ?
  `).get(cleanDate) as { income_cents: number | null; expense_cents: number | null; count: number | null }
  const income = centsToMoney(Number(row.income_cents ?? 0))
  const expense = centsToMoney(Number(row.expense_cents ?? 0))
  return { income, expense, balance: income - expense, count: row.count ?? 0 }
}

export function preservedLegacySettlement(previous: Record<string, unknown>, row: NormalizedAccountEntry) {
  const hasHistoricalSettlement = previous.order_amount_cents != null
    || previous.settlement_deposit_id != null
    || Number(previous.deposit_deduction_cents ?? 0) !== 0
    || Number(previous.write_off_amount_cents ?? 0) !== 0
  const rowHasSettlement = row.orderAmountCents > 0
    || row.settlementDepositId != null
    || row.depositDeductionCents !== 0
    || row.writeOffAmountCents !== 0
  if (!hasHistoricalSettlement || rowHasSettlement) {
    return {
      orderAmountCents: row.orderAmountCents,
      settlementDepositId: row.settlementDepositId,
      depositDeductionCents: row.depositDeductionCents,
      writeOffAmountCents: row.writeOffAmountCents,
    }
  }
  return {
    orderAmountCents: Number(previous.order_amount_cents ?? 0),
    settlementDepositId: Number(previous.settlement_deposit_id ?? 0) || null,
    depositDeductionCents: Number(previous.deposit_deduction_cents ?? 0),
    writeOffAmountCents: Number(previous.write_off_amount_cents ?? 0),
  }
}
