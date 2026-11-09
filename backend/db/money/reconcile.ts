/**
 * 三方对账：资金流水 ←→ 定金 ←→ 欠款流水。
 *
 * 全系统最微妙的一段钱逻辑，单独成文件就是为了让它可被单独审读。
 * 依赖方向严格向下：本模块 import deposit / debt / accountEntry，
 * 绝不 import account——account 才是调用方。
 */
import {
  type AppDatabase,
  createConflictError,
  createValidationError,
  nowLocal,
  readPositiveInteger,
  requirePositiveVersion,
} from '../core'
import {
  writeLog,
} from '../log'
import {
  normalizeAccountEntryInput,
  type NormalizedAccountEntry,
} from './accountEntry'
import {
  ACCOUNT_ENTRY_DEBT_SOURCE,
  recomputeDebtLedger,
} from './debt'
import {
  buildDepositEntrySubject,
  normalizeDepositRecordInput,
  normalizeDepositStatus,
} from './deposit'

export function reconcileLinkedDeposits(
  db: AppDatabase,
  date: string,
  previousRows: Array<Record<string, unknown>>,
  rows: NormalizedAccountEntry[],
) {
  const previousByKey = new Map(previousRows.map(row => [String(row.sync_key ?? ''), row]))
  const desiredDepositIds = new Set<number>()
  const now = nowLocal()

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]
    if (row.entryType !== '定金') {
      row.depositId = null
      continue
    }

    if (row.linkedDeposit) {
      const clean = normalizeDepositRecordInput(row.linkedDeposit)
      if (clean.date !== date) {
        throw createValidationError(`第 ${index + 1} 行定金日期必须与当前流水日期一致`, { rowIndex: index })
      }
      if (clean.depositAmountCents <= 0) {
        throw createValidationError(`第 ${index + 1} 行定金金额必须大于 0`, { rowIndex: index })
      }
      if (!clean.paymentMethod) {
        throw createValidationError(`第 ${index + 1} 行定金付款方式不能为空`, { rowIndex: index })
      }

      const linkedId = readPositiveInteger(row.linkedDeposit.id)
      if (linkedId) {
        const existing = db.prepare(`
          SELECT * FROM deposit_records
          WHERE id = ? AND COALESCE(deleted_at, '') = ''
        `).get(linkedId) as Record<string, unknown> | undefined
        if (!existing) throw createValidationError(`第 ${index + 1} 行关联定金不存在`, { rowIndex: index })
        if (normalizeDepositStatus(existing.status) !== 'PENDING_DEDUCTION') {
          // 幂等：如果提交的数据与数据库完全一致则跳过（允许无变更的重复提交）
          const isNoOp = String(existing.date ?? '') === clean.date
            && Number(existing.deposit_amount_cents) === clean.depositAmountCents
            && String(existing.payment_method ?? '') === clean.paymentMethod
            && String(existing.order_no ?? '') === clean.orderNo
            && String(existing.address ?? '') === (clean.address ?? '')
            && String(existing.contact ?? '') === (clean.contact ?? '')
            && String(existing.contact_phone ?? '') === (clean.contactPhone ?? '')
          if (!isNoOp) {
            throw createValidationError(`第 ${index + 1} 行只有待抵扣定金才能编辑`, { rowIndex: index })
          }
          // 数据无变更，跳过 UPDATE；仍须经过下方的来源去重和保留检查。
          row.depositId = linkedId
        } else {
          const previousDepositId = Number(previousByKey.get(row.syncKey)?.deposit_id ?? 0)
          if (row.depositId !== linkedId || (previousDepositId > 0 && previousDepositId !== linkedId)) {
            throw createValidationError(`第 ${index + 1} 行不能更换来源定金`, { rowIndex: index })
          }
          const expectedVersion = requirePositiveVersion(row.linkedDeposit.expectedVersion, `第 ${index + 1} 行定金版本`)
          const result = db.prepare(`
            UPDATE deposit_records
            SET date = ?, order_no = ?, deposit_amount_cents = ?, payment_method = ?, address = ?, contact = ?,
                contact_phone = ?, remark = ?, origin = 'ACCOUNT_ENTRY', version = version + 1, updated_at = ?
            WHERE id = ? AND version = ? AND COALESCE(deleted_at, '') = ''
          `).run(
            clean.date,
            clean.orderNo,
            clean.depositAmountCents,
            clean.paymentMethod,
            clean.address,
            clean.contact,
            clean.contactPhone,
            clean.remark,
            now,
            linkedId,
            expectedVersion,
          )
          if (result.changes !== 1) {
            throw createConflictError(`第 ${index + 1} 行定金已被其他客户端修改`, 'DEPOSIT_EDIT_CONFLICT')
          }
          row.depositId = linkedId
        }
      } else {
        if (row.depositId) {
          throw createValidationError(`第 ${index + 1} 行新增定金不能携带已有定金 ID`, { rowIndex: index })
        }
        const result = db.prepare(`
          INSERT INTO deposit_records
            (date, order_no, deposit_amount_cents, payment_method, address, contact, contact_phone,
             remark, status, origin, version, created_at, updated_at, deleted_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_DEDUCTION', 'ACCOUNT_ENTRY', 1, ?, ?, '')
        `).run(
          clean.date,
          clean.orderNo,
          clean.depositAmountCents,
          clean.paymentMethod,
          clean.address,
          clean.contact,
          clean.contactPhone,
          clean.remark,
          now,
          now,
        )
        row.depositId = Number(result.lastInsertRowid)
      }

      row.subject = buildDepositEntrySubject(clean.orderNo, clean.address)
      row.amount = clean.depositAmount
      row.amountCents = clean.depositAmountCents
      row.direction = 'INCOME'
      row.paymentMethod = clean.paymentMethod
    } else {
      if (!row.depositId) {
        throw createValidationError(`第 ${index + 1} 行定金缺少关联的定金记录`, { rowIndex: index })
      }
      const deposit = db.prepare(`
        SELECT date, deposit_amount_cents, payment_method, deleted_at
        FROM deposit_records
        WHERE id = ?
      `).get(row.depositId) as Record<string, unknown> | undefined
      if (!deposit || String(deposit.deleted_at ?? '') !== '') {
        throw createValidationError(`第 ${index + 1} 行关联定金不存在或已删除`, { rowIndex: index })
      }
      if (
        String(deposit.date ?? '') !== date
        || Number(deposit.deposit_amount_cents) !== row.amountCents
        || String(deposit.payment_method ?? '') !== row.paymentMethod
      ) {
        throw createValidationError(`第 ${index + 1} 行定金信息只能通过定金弹窗修改`, { rowIndex: index })
      }
    }

    if (desiredDepositIds.has(Number(row.depositId))) {
      throw createValidationError(`第 ${index + 1} 行定金已被其他来源流水关联`, { rowIndex: index })
    }
    desiredDepositIds.add(Number(row.depositId))
  }

  for (const previous of previousRows) {
    const previousDepositId = Number(previous.deposit_id ?? 0)
    if (!previousDepositId || desiredDepositIds.has(previousDepositId)) continue
    const deposit = db.prepare(`
      SELECT status, deleted_at FROM deposit_records WHERE id = ?
    `).get(previousDepositId) as Record<string, unknown> | undefined
    if (!deposit || String(deposit.deleted_at ?? '') !== '') continue
    if (normalizeDepositStatus(deposit.status) !== 'PENDING_DEDUCTION') {
      throw createValidationError('已抵扣或已退款的来源定金不能随流水删除或改变类型')
    }
    db.prepare(`
      UPDATE deposit_records
      SET deleted_at = ?, updated_at = ?, version = version + 1
      WHERE id = ? AND COALESCE(deleted_at, '') = ''
    `).run(now, now, previousDepositId)
  }
}

export function reconcileSettlementDeposits(
  db: AppDatabase,
  date: string,
  previousRows: Array<Record<string, unknown>>,
  rows: NormalizedAccountEntry[],
) {
  // Settlement fields are historical, read-only compatibility data. New
  // account rows cannot contain them, and saving/deleting another row must not
  // release or re-claim a deposit that an older reconciliation already used.
  void db
  void date
  void previousRows
  void rows
}

// Kept for historical migrations/tests only. Production account-entry saves
// intentionally use the no-op compatibility wrapper above.
export function legacyReconcileSettlementDeposits(
  db: AppDatabase,
  date: string,
  previousRows: Array<Record<string, unknown>>,
  rows: NormalizedAccountEntry[],
) {
  const previousByKey = new Map(previousRows.map(row => [String(row.sync_key ?? ''), Number(row.settlement_deposit_id ?? 0) || null]))
  const desiredByDeposit = new Map<number, string>()
  const now = nowLocal()

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]
    const depositId = row.settlementDepositId
    if (!depositId) continue
    if (row.entryType !== '销售单' && row.entryType !== '欠款入账') {
      throw createValidationError(`第 ${index + 1} 行类型不支持定金抵扣`, { rowIndex: index })
    }
    if (row.amountCents < 0) {
      throw createValidationError(`第 ${index + 1} 行负数流水不能使用定金抵扣`, { rowIndex: index })
    }
    if (desiredByDeposit.has(depositId)) {
      throw createConflictError('同一笔定金不能被多条流水同时使用', 'DEPOSIT_ALREADY_USED')
    }
    desiredByDeposit.set(depositId, row.syncKey)

    const externalOwner = db.prepare(`
      SELECT sync_key, date
      FROM account_entries
      WHERE settlement_deposit_id = ? AND NOT (date = ? AND sync_key = ?)
      LIMIT 1
    `).get(depositId, date, row.syncKey) as { sync_key?: string, date?: string } | undefined
    if (externalOwner) {
      throw createConflictError('所选定金已被其他流水使用', 'DEPOSIT_ALREADY_USED')
    }
  }

  for (const previous of previousRows) {
    const syncKey = String(previous.sync_key ?? '')
    const previousDepositId = Number(previous.settlement_deposit_id ?? 0) || null
    const nextDepositId = rows.find(row => row.syncKey === syncKey)?.settlementDepositId ?? null
    if (!previousDepositId || previousDepositId === nextDepositId) continue
    const result = db.prepare(`
      UPDATE deposit_records
      SET status = 'PENDING_DEDUCTION', version = version + 1, updated_at = ?
      WHERE id = ? AND status = 'DEDUCTED' AND COALESCE(deleted_at, '') = ''
    `).run(now, previousDepositId)
    if (result.changes !== 1) {
      throw createConflictError('原抵扣定金状态已变化，请刷新后重试', 'DEPOSIT_EDIT_CONFLICT')
    }
  }

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]
    const depositId = row.settlementDepositId
    if (!depositId) continue
    const previousDepositId = previousByKey.get(row.syncKey) ?? null
    const deposit = db.prepare(`
      SELECT deposit_amount_cents, status, deleted_at
      FROM deposit_records
      WHERE id = ?
    `).get(depositId) as Record<string, unknown> | undefined
    if (!deposit || String(deposit.deleted_at ?? '') !== '') {
      throw createValidationError(`第 ${index + 1} 行抵扣定金不存在或已删除`, { rowIndex: index })
    }
    if (Number(deposit.deposit_amount_cents) !== row.depositDeductionCents) {
      throw createValidationError(`第 ${index + 1} 行必须按整笔定金金额抵扣`, { rowIndex: index })
    }

    if (previousDepositId === depositId) {
      if (normalizeDepositStatus(deposit.status) !== 'DEDUCTED') {
        throw createConflictError('抵扣定金状态与流水不一致，请刷新后重试', 'DEPOSIT_EDIT_CONFLICT')
      }
      continue
    }

    const result = db.prepare(`
      UPDATE deposit_records
      SET status = 'DEDUCTED', version = version + 1, updated_at = ?
      WHERE id = ? AND status = 'PENDING_DEDUCTION' AND COALESCE(deleted_at, '') = ''
    `).run(now, depositId)
    if (result.changes !== 1) {
      throw createConflictError('所选定金已被其他流水使用', 'DEPOSIT_ALREADY_USED')
    }
  }
}

// Legacy compatibility helper. Kept for historical migrations/tests; production
// account-entry save paths intentionally no longer call it.
export function reconcileAccountDebtPayments(
  db: AppDatabase,
  date: string,
  rows: ReturnType<typeof normalizeAccountEntryInput>[],
) {
  const previousKeys = new Set((db.prepare(`
    SELECT sync_key
    FROM account_entries
    WHERE date = ? AND TRIM(COALESCE(sync_key, '')) <> ''
  `).all(date) as Array<{ sync_key: string }>).map(row => row.sync_key))

  for (const row of rows) {
    const owner = db.prepare('SELECT date FROM account_entries WHERE sync_key = ? AND date <> ? LIMIT 1')
      .get(row.syncKey, date) as { date?: string } | undefined
    if (owner) throw createValidationError(`流水同步标识已用于 ${owner.date || '其他日期'}，请刷新后重试`)
  }

  // 每条欠款入账最多产生 3 条 debt_transactions：
  //   syncKey           – 实际收款金额
  //   syncKey:deposit   – 定金抵扣金额（有 depositDeductionCents 时）
  //   syncKey:writeoff  – 抹零金额（有 writeOffAmountCents 时）
  type DesiredPayment = { ledgerId: number; amountCents: number; method: string | null; remark: string }
  const desired = new Map<string, DesiredPayment>()

  for (const row of rows) {
    if (row.entryType !== '欠款入账' || !row.debtLedgerId || row.amountCents <= 0) continue
    const ledgerId = Number(row.debtLedgerId)
    desired.set(row.syncKey, { ledgerId, amountCents: row.amountCents, method: row.paymentMethod || null, remark: '' })
    if (row.depositDeductionCents > 0) {
      desired.set(`${row.syncKey}:deposit`, { ledgerId, amountCents: row.depositDeductionCents, method: '定金抵扣', remark: '' })
    }
    if (row.writeOffAmountCents > 0) {
      desired.set(`${row.syncKey}:writeoff`, { ledgerId, amountCents: row.writeOffAmountCents, method: '抹零', remark: '' })
    }
  }

  const affectedLedgers = new Set<number>()
  let created = 0
  let updated = 0
  let removed = 0
  const now = nowLocal()

  const findSourceTx = db.prepare(`
    SELECT * FROM debt_transactions
    WHERE source_type = ? AND source_key = ?
    LIMIT 1
  `)
  const softDeleteSourceTx = db.prepare(`
    UPDATE debt_transactions
    SET deleted_at = ?
    WHERE id = ? AND COALESCE(deleted_at, '') = ''
  `)

  // 清理不再需要的记录：每个 syncKey 可能衍生出最多3个子键
  for (const syncKey of previousKeys) {
    for (const sourceKey of [syncKey, `${syncKey}:deposit`, `${syncKey}:writeoff`]) {
      if (desired.has(sourceKey)) continue
      const existing = findSourceTx.get(ACCOUNT_ENTRY_DEBT_SOURCE, sourceKey) as Record<string, unknown> | undefined
      if (!existing || String(existing.deleted_at ?? '') !== '') continue
      const ledger = db.prepare('SELECT status FROM debt_ledgers WHERE id = ?')
        .get(Number(existing.ledger_id)) as { status?: string } | undefined
      if (ledger?.status === 'ARCHIVED') {
        throw createValidationError('已归档地址包含资金流水同步收款，不能撤销；请保留原流水记录')
      }
      softDeleteSourceTx.run(now, Number(existing.id))
      affectedLedgers.add(Number(existing.ledger_id))
      removed += 1
    }
  }

  const insertPayment = db.prepare(`
    INSERT INTO debt_transactions
      (ledger_id, type, amount_cents, date, order_no, method, deposit_order_no,
       source_type, source_key, remark, balance_cents, created_at, deleted_at)
    VALUES (?, 'PAYMENT', ?, ?, NULL, ?, NULL, ?, ?, ?, 0, ?, '')
  `)
  const updatePayment = db.prepare(`
    UPDATE debt_transactions
    SET ledger_id = ?, type = 'PAYMENT', amount_cents = ?, date = ?, order_no = NULL,
        method = ?, deposit_order_no = NULL, remark = ?, deleted_at = ''
    WHERE id = ?
  `)

  for (const [sourceKey, payment] of desired) {
    const { ledgerId: debtLedgerId, amountCents, method, remark } = payment
    const existing = findSourceTx.get(ACCOUNT_ENTRY_DEBT_SOURCE, sourceKey) as Record<string, unknown> | undefined
    if (!existing) {
      const ledger = db.prepare('SELECT id, status FROM debt_ledgers WHERE id = ?')
        .get(debtLedgerId) as { id: number, status: string } | undefined
      if (!ledger) throw createValidationError('欠款入账关联的地址账本不存在，请重新选择地址')
      if (ledger.status !== 'ACTIVE') throw createValidationError('欠款入账关联的地址账本已归档，请重新选择地址')
      insertPayment.run(debtLedgerId, amountCents, date, method, ACCOUNT_ENTRY_DEBT_SOURCE, sourceKey, remark, now)
      affectedLedgers.add(debtLedgerId)
      created += 1
      continue
    }

    const existingLedgerId = Number(existing.ledger_id)
    const existingMethod = existing.method == null ? null : String(existing.method)
    const changed = existingLedgerId !== debtLedgerId
      || String(existing.type ?? '') !== 'PAYMENT'
      || Number(existing.amount_cents ?? 0) !== amountCents
      || String(existing.date ?? '') !== date
      || existingMethod !== method
      || String(existing.remark ?? '') !== remark
      || String(existing.deleted_at ?? '') !== ''
    if (!changed) continue

    const targetLedger = db.prepare('SELECT id, status FROM debt_ledgers WHERE id = ?')
      .get(debtLedgerId) as { id: number, status: string } | undefined
    if (!targetLedger) throw createValidationError('欠款入账关联的地址账本不存在，请重新选择地址')
    const existingLedger = db.prepare('SELECT status FROM debt_ledgers WHERE id = ?')
      .get(existingLedgerId) as { status?: string } | undefined
    if (targetLedger.status !== 'ACTIVE' || existingLedger?.status === 'ARCHIVED') {
      throw createValidationError('已归档地址的资金流水同步收款不可修改')
    }

    updatePayment.run(debtLedgerId, amountCents, date, method, remark, Number(existing.id))
    affectedLedgers.add(existingLedgerId)
    affectedLedgers.add(debtLedgerId)
    updated += 1
  }

  for (const ledgerId of affectedLedgers) recomputeDebtLedger(db, ledgerId)
  if (created || updated || removed) {
    writeLog(
      db,
      `同步欠款付款：新增 ${created} 条，更新 ${updated} 条，撤销 ${removed} 条`,
      'other',
    )
  }
}
