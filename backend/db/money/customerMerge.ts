/**
 * 客户合并：把被合并客户（B）名下的送货工地（debt_ledgers）与历史销售单归并到目标客户（A）名下。
 *
 * 业务规则：
 * 1. 只改挂 debt_ledgers.customer_id = A，保留每条账本原 ledger.id，确保所有历史欠款流水、
 *    每日流水联动（account_entries.debt_ledger_id）、定金抵扣、复核状态、调货意向工地、退货可退量零断链。
 * 2. B 的客户姓名与电话默认补填到 B 名下工地原本为空的「收货人 / 收货人电话」（已有值默认保留，
 *    预览弹窗允许逐条修改）。
 * 3. 地址重名拦截：同一客户名下（含已归档）不允许两个工地同名；预览时标出冲突，合并前必须修改区分。
 * 4. sales_orders.customer_id 全量改挂 A（客户排行 / 毛利 / 智能取价 / 电话搜索无缝归并）；
 *    未过账草稿同步刷新 customer_name 与工地信息，已过账 / 作废历史单保留当时印出的 customer_name 快照。
 * 5. 单事务执行：迁移全部工地与销售单、保留 B 的客户备注、必要时恢复不活跃目标客户、断言零残留后删除 B 档案并记日志。
 * 6. 权限：管理员或具备「复核地址账本（debt.review）」权限（路由层 DEBT_REVIEW）。
 */
import {
  type AppDatabase,
  centsToMoney,
  createConflictError,
  createValidationError,
  escapeHtml,
  readPositiveInteger,
} from '../core'
import { writeLog } from '../log'
import { DEBT_LEDGER_TOTALS_SQL } from './debt'

export interface CustomerMergeSummary {
  id: number
  name: string
  type: string
  phone: string
  remark: string
  status: string
  priceTier: string
  activeLedgers: number
  totalLedgers: number
  totalDebt: number
  salesOrderCount: number
  draftSalesOrderCount: number
}

export interface CustomerMergeLedgerPlan {
  ledgerId: number
  originalAddress: string
  address: string
  status: 'ACTIVE' | 'ARCHIVED'
  totalDebt: number
  txCount: number
  originalRecipient: string
  originalRecipientPhone: string
  recipient: string
  recipientPhone: string
  /** 本次默认收货人是否由被合并客户姓名自动补填 */
  recipientFilledFromSource: boolean
  /** 本次默认收货电话是否由被合并客户电话自动补填 */
  recipientPhoneFilledFromSource: boolean
  /** 是否与目标客户已有工地地址（含已归档）重名 */
  addressConflict: boolean
}

export interface CustomerMergePreview {
  source: CustomerMergeSummary
  target: CustomerMergeSummary
  combinedTotalDebt: number
  targetAddresses: string[]
  ledgerPlans: CustomerMergeLedgerPlan[]
  warnings: string[]
}

export interface CustomerMergeLedgerOverride {
  ledgerId: number
  address?: string
  recipient?: string
  recipientPhone?: string
}

export interface CustomerMergeInput {
  sourceId: number
  targetId: number
  ledgerOverrides?: CustomerMergeLedgerOverride[]
  /** 默认 true：若被合并客户有备注则追加到目标客户备注末尾 */
  appendSourceRemark?: boolean
  /** 默认 true：若目标客户为不活跃且迁入了活跃工地，则自动恢复为活跃 */
  activateTarget?: boolean
}

export interface CustomerMergeResult {
  sourceId: number
  sourceName: string
  targetId: number
  targetName: string
  movedLedgerCount: number
  updatedSalesOrderCount: number
  updatedDraftSalesOrderCount: number
  targetActivated: boolean
  combinedTotalDebt: number
}

interface RawCustomerRow {
  id: number
  type: string
  name: string
  phone: string
  remark: string
  status: string
  price_tier: string
  is_walk_in: number
  active_ledgers: number
  total_ledgers: number
  total_debt_cents: number
  sales_order_count: number
  draft_sales_order_count: number
}

interface RawLedgerRow {
  id: number
  customer_id: number
  address: string
  recipient: string
  recipient_phone: string
  status: string
  total_cents: number
  tx_count: number
}

function loadCustomerSummaryRow(db: AppDatabase, id: number): RawCustomerRow | undefined {
  return db.prepare(`
    SELECT c.id, c.type, c.name, c.phone, c.remark, c.status,
      COALESCE(c.price_tier, '') AS price_tier,
      COALESCE(c.is_walk_in, 0) AS is_walk_in,
      (SELECT COUNT(*) FROM debt_ledgers l WHERE l.customer_id = c.id AND l.status = 'ACTIVE') AS active_ledgers,
      (SELECT COUNT(*) FROM debt_ledgers l WHERE l.customer_id = c.id) AS total_ledgers,
      COALESCE((
        SELECT SUM(CASE WHEN t.type = 'DEBT' THEN t.amount_cents ELSE -t.amount_cents END)
        FROM debt_ledgers l
        LEFT JOIN debt_transactions t ON t.ledger_id = l.id AND COALESCE(t.deleted_at, '') = ''
        WHERE l.customer_id = c.id
      ), 0) AS total_debt_cents,
      (SELECT COUNT(*) FROM sales_orders o WHERE o.customer_id = c.id) AS sales_order_count,
      (SELECT COUNT(*) FROM sales_orders o WHERE o.customer_id = c.id AND o.status = 'DRAFT') AS draft_sales_order_count
    FROM debt_customers c
    WHERE c.id = ?
  `).get(id) as RawCustomerRow | undefined
}

function toCustomerSummary(row: RawCustomerRow): CustomerMergeSummary {
  return {
    id: Number(row.id),
    name: String(row.name ?? '').trim(),
    type: String(row.type ?? 'INDIVIDUAL'),
    phone: String(row.phone ?? '').trim(),
    remark: String(row.remark ?? '').trim(),
    status: String(row.status ?? 'ACTIVE'),
    priceTier: String(row.price_tier ?? '').trim(),
    activeLedgers: Number(row.active_ledgers ?? 0),
    totalLedgers: Number(row.total_ledgers ?? 0),
    totalDebt: centsToMoney(Number(row.total_debt_cents ?? 0)),
    salesOrderCount: Number(row.sales_order_count ?? 0),
    draftSalesOrderCount: Number(row.draft_sales_order_count ?? 0),
  }
}

function loadCustomerLedgers(db: AppDatabase, customerId: number): RawLedgerRow[] {
  return db.prepare(`
    SELECT id, customer_id, address, recipient, recipient_phone, status, total_cents, tx_count
    FROM (${DEBT_LEDGER_TOTALS_SQL})
    WHERE customer_id = ?
    ORDER BY (status = 'ACTIVE') DESC, last_tx DESC, id DESC
  `).all(customerId) as RawLedgerRow[]
}

function loadValidatedPair(db: AppDatabase, rawSourceId: unknown, rawTargetId: unknown) {
  const sourceId = readPositiveInteger(rawSourceId)
  if (!sourceId) throw createValidationError('请选择被合并客户')
  const targetId = readPositiveInteger(rawTargetId)
  if (!targetId) throw createValidationError('请选择目标客户')
  if (sourceId === targetId) {
    throw createValidationError('不能将客户合并到自己名下，请选择另一位目标客户')
  }
  const sourceRow = loadCustomerSummaryRow(db, sourceId)
  if (!sourceRow) throw createValidationError('被合并客户不存在')
  const targetRow = loadCustomerSummaryRow(db, targetId)
  if (!targetRow) throw createValidationError('目标客户不存在')
  if (Number(sourceRow.is_walk_in) === 1 || Number(targetRow.is_walk_in) === 1) {
    throw createValidationError('「散客」是系统内置档案，不能参与客户合并')
  }
  return { sourceRow, targetRow }
}

/** 预览客户合并影响：待迁入工地、默认收货人补填、重名地址冲突与风险提醒 */
export function previewCustomerMerge(db: AppDatabase, rawSourceId: unknown, rawTargetId: unknown): CustomerMergePreview {
  const { sourceRow, targetRow } = loadValidatedPair(db, rawSourceId, rawTargetId)
  const source = toCustomerSummary(sourceRow)
  const target = toCustomerSummary(targetRow)

  const sourceLedgers = loadCustomerLedgers(db, source.id)
  const targetLedgers = db.prepare('SELECT address FROM debt_ledgers WHERE customer_id = ? ORDER BY id')
    .all(target.id) as Array<{ address: string }>
  const targetAddresses = targetLedgers.map(row => String(row.address ?? '').trim()).filter(Boolean)
  const targetAddressSet = new Set(targetAddresses)

  const ledgerPlans: CustomerMergeLedgerPlan[] = sourceLedgers.map(ledger => {
    const originalAddress = String(ledger.address ?? '').trim()
    const originalRecipient = String(ledger.recipient ?? '').trim()
    const originalRecipientPhone = String(ledger.recipient_phone ?? '').trim()
    const recipient = originalRecipient || source.name
    const recipientPhone = originalRecipientPhone || source.phone
    return {
      ledgerId: Number(ledger.id),
      originalAddress,
      address: originalAddress,
      status: String(ledger.status ?? 'ACTIVE').toUpperCase() === 'ARCHIVED' ? 'ARCHIVED' : 'ACTIVE',
      totalDebt: centsToMoney(Number(ledger.total_cents ?? 0)),
      txCount: Number(ledger.tx_count ?? 0),
      originalRecipient,
      originalRecipientPhone,
      recipient,
      recipientPhone,
      recipientFilledFromSource: !originalRecipient && Boolean(source.name),
      recipientPhoneFilledFromSource: !originalRecipientPhone && Boolean(source.phone),
      addressConflict: targetAddressSet.has(originalAddress),
    }
  })

  const warnings: string[] = []
  const conflictCount = ledgerPlans.filter(plan => plan.addressConflict).length
  if (conflictCount > 0) {
    warnings.push(`有 ${conflictCount} 个送货工地与目标客户已有地址重名，请在下方修改区分后再确认合并`)
  }
  if (target.status === 'INACTIVE' && source.activeLedgers > 0) {
    warnings.push(`目标客户「${target.name}」当前为不活跃状态，合并后将自动恢复为活跃客户`)
  }
  if (source.priceTier && target.priceTier && source.priceTier !== target.priceTier) {
    warnings.push(`双方指定价位不同（被合并客户「${source.priceTier}」与目标客户「${target.priceTier}」），合并后以目标客户价位为准`)
  } else if (source.priceTier && !target.priceTier) {
    warnings.push(`被合并客户设置了指定价位「${source.priceTier}」，合并后以目标客户（未指定价位）为准`)
  }
  if (source.draftSalesOrderCount > 0) {
    warnings.push(`被合并客户有 ${source.draftSalesOrderCount} 张未过账销售草稿，合并时将同步更新为目标客户名称`)
  }
  if (source.totalLedgers === 0) {
    warnings.push('被合并客户名下暂无送货工地，合并后将直接归并档案并清理空记录')
  }

  return {
    source,
    target,
    combinedTotalDebt: centsToMoney(Number(sourceRow.total_debt_cents ?? 0) + Number(targetRow.total_debt_cents ?? 0)),
    targetAddresses,
    ledgerPlans,
    warnings,
  }
}

/** 单事务执行客户合并 */
export function mergeDebtCustomers(db: AppDatabase, input: CustomerMergeInput): CustomerMergeResult {
  const run = db.transaction((): CustomerMergeResult => {
    const { sourceRow, targetRow } = loadValidatedPair(db, input?.sourceId, input?.targetId)
    const source = toCustomerSummary(sourceRow)
    const target = toCustomerSummary(targetRow)

    const sourceLedgers = loadCustomerLedgers(db, source.id)
    const targetAddresses = (db.prepare('SELECT address FROM debt_ledgers WHERE customer_id = ?')
      .all(target.id) as Array<{ address: string }>)
      .map(row => String(row.address ?? '').trim())
      .filter(Boolean)
    const usedAddresses = new Set<string>(targetAddresses)

    const overridesByLedgerId = new Map<number, CustomerMergeLedgerOverride>()
    if (Array.isArray(input?.ledgerOverrides)) {
      for (const item of input.ledgerOverrides) {
        const lid = Number(item?.ledgerId)
        if (!Number.isInteger(lid) || lid <= 0) continue
        overridesByLedgerId.set(lid, item)
      }
    }

    const plannedMoves = sourceLedgers.map(ledger => {
      const ledgerId = Number(ledger.id)
      const originalAddress = String(ledger.address ?? '').trim()
      const originalRecipient = String(ledger.recipient ?? '').trim()
      const originalRecipientPhone = String(ledger.recipient_phone ?? '').trim()
      const override = overridesByLedgerId.get(ledgerId)

      const address = override?.address !== undefined ? String(override.address).trim() : originalAddress
      const recipient = override?.recipient !== undefined
        ? String(override.recipient).trim()
        : (originalRecipient || source.name)
      const recipientPhone = override?.recipientPhone !== undefined
        ? String(override.recipientPhone).trim()
        : (originalRecipientPhone || source.phone)

      if (!address) {
        throw createValidationError(`工地 #${ledgerId} 的送货地址不能为空`)
      }
      if (usedAddresses.has(address)) {
        throw createConflictError(
          `地址「${address}」与目标客户名下已有工地重名，请修改区分后再合并`,
          'LEDGER_ADDRESS_DUPLICATE',
          { ledgerId, address },
        )
      }
      usedAddresses.add(address)

      return {
        ledgerId,
        originalAddress,
        originalRecipient,
        originalRecipientPhone,
        address,
        recipient,
        recipientPhone,
        status: String(ledger.status ?? 'ACTIVE').toUpperCase() === 'ARCHIVED' ? 'ARCHIVED' : 'ACTIVE',
      }
    })

    // 1. 迁移所有工地（保留 ledger.id，流水/每日流水/定金/复核全部自动跟随）
    const updateLedgerStmt = db.prepare(`
      UPDATE debt_ledgers
      SET customer_id = ?, address = ?, recipient = ?, recipient_phone = ?
      WHERE id = ? AND customer_id = ?
    `)
    for (const move of plannedMoves) {
      updateLedgerStmt.run(target.id, move.address, move.recipient, move.recipientPhone, move.ledgerId, source.id)
    }

    // 2. 迁移销售单：
    //    - 草稿（DRAFT）：同步更新 customer_id、customer_name 以及对应工地的地址/收货人信息；
    //    - 已过账 / 作废历史单：仅更新 customer_id（客户排行、取价、电话检索归并到 A），保留原 customer_name 快照。
    const moveByLedgerId = new Map(plannedMoves.map(item => [item.ledgerId, item]))
    const draftRows = db.prepare(`
      SELECT id, ledger_id, address, recipient, recipient_phone
      FROM sales_orders
      WHERE customer_id = ? AND status = 'DRAFT'
    `).all(source.id) as Array<{
      id: number
      ledger_id: number
      address: string
      recipient: string
      recipient_phone: string
    }>

    const updateDraftStmt = db.prepare(`
      UPDATE sales_orders
      SET customer_id = ?, customer_name = ?, address = ?, recipient = ?, recipient_phone = ?
      WHERE id = ?
    `)
    for (const draft of draftRows) {
      const moved = moveByLedgerId.get(Number(draft.ledger_id))
      const curAddr = String(draft.address ?? '').trim()
      const curRecipient = String(draft.recipient ?? '').trim()
      const curPhone = String(draft.recipient_phone ?? '').trim()
      const nextAddr = moved && (!curAddr || curAddr === moved.originalAddress) ? moved.address : draft.address
      const nextRecipient = moved && (!curRecipient || curRecipient === moved.originalRecipient) ? moved.recipient : draft.recipient
      const nextPhone = moved && (!curPhone || curPhone === moved.originalRecipientPhone) ? moved.recipientPhone : draft.recipient_phone
      updateDraftStmt.run(target.id, target.name, nextAddr, nextRecipient, nextPhone, draft.id)
    }

    const updatedNonDraftOrders = db.prepare(`
      UPDATE sales_orders
      SET customer_id = ?
      WHERE customer_id = ? AND status <> 'DRAFT'
    `).run(target.id, source.id).changes
    const updatedSalesOrderCount = draftRows.length + Number(updatedNonDraftOrders)

    // 3. 合并备注（默认追加，避免丢失被合并客户备注）
    const appendSourceRemark = input?.appendSourceRemark !== false
    if (appendSourceRemark && source.remark) {
      const sourceTag = source.phone ? `${source.name} ${source.phone}` : source.name
      const line = `[合并自 ${sourceTag}] ${source.remark}`
      const nextRemark = target.remark ? `${target.remark}\n${line}` : line
      db.prepare('UPDATE debt_customers SET remark = ? WHERE id = ?').run(nextRemark, target.id)
    }

    // 4. 若目标客户不活跃且迁入了活跃工地，默认恢复目标客户活跃状态
    const hasActiveMoved = plannedMoves.some(move => move.status === 'ACTIVE')
    let targetActivated = false
    if (target.status === 'INACTIVE' && hasActiveMoved && input?.activateTarget !== false) {
      db.prepare("UPDATE debt_customers SET status = 'ACTIVE' WHERE id = ?").run(target.id)
      targetActivated = true
    }

    // 5. 删除前防御性断言零残留（debt_ledgers 带 ON DELETE CASCADE，绝不能误级联删除任何账本）
    const remainLedgers = Number(
      (db.prepare('SELECT COUNT(*) AS n FROM debt_ledgers WHERE customer_id = ?').get(source.id) as { n: number }).n,
    )
    const remainOrders = Number(
      (db.prepare('SELECT COUNT(*) AS n FROM sales_orders WHERE customer_id = ?').get(source.id) as { n: number }).n,
    )
    if (remainLedgers > 0 || remainOrders > 0) {
      throw createValidationError('客户合并完整性校验未通过，已回滚全部变更')
    }
    db.prepare('DELETE FROM debt_customers WHERE id = ?').run(source.id)

    const refreshedTarget = loadCustomerSummaryRow(db, target.id)
    const combinedTotalDebt = centsToMoney(Number(refreshedTarget?.total_debt_cents ?? 0))

    // 6. 写详细操作日志
    const movedDetail = plannedMoves.length
      ? plannedMoves.map(move => {
        const contact = [move.recipient, move.recipientPhone].filter(Boolean).join(' ')
        const rename = move.address !== move.originalAddress ? `（原「${escapeHtml(move.originalAddress)}」）` : ''
        return `「${escapeHtml(move.address)}」${rename}${contact ? `（收货：${escapeHtml(contact)}）` : ''}`
      }).join('、')
      : '无工地'
    const sourcePhonePart = source.phone ? `（${escapeHtml(source.phone)}）` : ''
    const salesPart = updatedSalesOrderCount > 0
      ? `，同步归并 ${updatedSalesOrderCount} 张销售单${draftRows.length > 0 ? `（含 ${draftRows.length} 张草稿）` : ''}`
      : ''
    const activePart = targetActivated ? '，已自动恢复目标客户为活跃状态' : ''
    writeLog(
      db,
      `合并客户：<strong>${escapeHtml(source.name)}</strong>${sourcePhonePart} 合并到 <strong>${escapeHtml(target.name)}</strong>，`
        + `迁入 ${plannedMoves.length} 个工地（${movedDetail}）${salesPart}${activePart}，原客户档案已删除`,
      'other',
    )

    return {
      sourceId: source.id,
      sourceName: source.name,
      targetId: target.id,
      targetName: target.name,
      movedLedgerCount: plannedMoves.length,
      updatedSalesOrderCount,
      updatedDraftSalesOrderCount: draftRows.length,
      targetActivated,
      combinedTotalDebt,
    }
  })
  return run()
}
