import type { NormalizedAccountEntry } from './accountEntry'
import type { PurchasePaymentItem } from '../../../src/types'
import { type AppDatabase, centsToMoney, createConflictError, createValidationError, escapeHtml, incrementAccountDayRevision, moneyToCents, nowLocal } from '../core'
import { writeLog } from '../log'
import { assertPermission, currentUserId, PERMISSION_KEYS } from '../permission'
import {
  allowedPurchaseDiffReasons,
  formatPurchaseSubject,
  isClosingPurchaseDiffReason,
  isPurchasePaymentDiffReason,
  normalizeTrackingNumber,
  purchasePaymentItemKey,
  type PurchasePaymentDiffReason,
} from '../../../src/domain/accountExpense'
import {
  applyOrderPaymentFromLinks,
  compareOrderPaymentLinks,
  PURCHASE_PAYMENT_SOURCES_SQL,
  readOrderHeaderForPayment,
  readOrderPaymentLinks,
  resolveOrderLedgerBase,
  type OrderPaymentBaseline,
  type OrderPaymentLink,
} from './purchaseOrderPayments'

function requirePurchaseAccountPermissions(db: AppDatabase) {
  const userId = currentUserId()
  if (userId === undefined) return // Direct calls in migrations/tests have no request context.
  assertPermission(db, userId, PERMISSION_KEYS.ACCOUNT_EDIT)
  // Ledger-backed payments remain available without the direct-payment grant.
  assertPermission(db, userId, PERMISSION_KEYS.PURCHASE_EDIT)
}

function normalizeStoredDiffReason(value: unknown): PurchasePaymentDiffReason | '' {
  return isPurchasePaymentDiffReason(value) ? value : ''
}

function validateDiffReason(options: {
  isOrder: boolean
  diffCents: number
  diffReason: PurchasePaymentDiffReason | ''
  diffNote: string
  legacyExempt: boolean
  code: string
}) {
  const { isOrder, diffCents, diffReason, diffNote, legacyExempt, code } = options
  if (diffCents === 0) {
    if (diffReason) throw createValidationError(`「${code || '货款'}」实付金额与应付一致，无需填写差异原因`)
    return
  }
  if (!diffReason) {
    if (legacyExempt) return
    throw createValidationError(`「${code || '货款'}」金额与应付不一致，请选择差异原因`)
  }
  const allowed = allowedPurchaseDiffReasons({ isOrder, diffCents })
  if (!allowed.includes(diffReason)) {
    if (diffReason === 'PARTIAL_PAYMENT' && !isOrder) {
      throw createValidationError('仅采购单支持「分批付款」')
    }
    if (diffReason === 'PARTIAL_PAYMENT' && diffCents > 0) {
      throw createValidationError(`「${code || '采购单'}」实付金额超出应付时不能选择「分批付款」`)
    }
    throw createValidationError(`「${code || '货款'}」所选差异原因不适用于当前金额差异`)
  }
  if (diffReason === 'OTHER' && !diffNote.trim()) {
    throw createValidationError(`选择「其他」差异原因时必须填写说明`)
  }
}

export function readTrackingNumbers(db: AppDatabase, entryId: number): string[] {
  return (db.prepare('SELECT tracking_no FROM account_entry_logistics_numbers WHERE entry_id = ? ORDER BY position').all(entryId) as { tracking_no: string }[]).map(row => row.tracking_no)
}

export function readPurchaseItems(db: AppDatabase, entryId: number): PurchasePaymentItem[] {
  const rows = db.prepare(`
    SELECT i.position, i.purchase_record_id, i.amount_cents, i.diff_reason, i.diff_note,
           pr.code, pr.spec, pr.date, pr.qty, pr.subtotal,
           pr.supplier_name, pr.price, pr.unit, pr.warehouse_id, pr.payment_version,
           NULL AS order_payable_amount, pr.pay_amount AS order_paid_amount
    FROM account_entry_purchase_items i
    LEFT JOIN purchase_records pr ON pr.id = i.purchase_record_id
    WHERE i.entry_id = ?
    ORDER BY i.position ASC, i.purchase_record_id ASC
  `).all(entryId) as Array<Record<string, unknown>>
  const list = rows.length > 0 ? rows : (db.prepare(`
    SELECT 0 AS position, e.purchase_record_id, e.amount_cents, '' AS diff_reason, '' AS diff_note,
           pr.code, pr.spec, pr.date, pr.qty, pr.subtotal,
           pr.supplier_name, pr.price, pr.unit, pr.warehouse_id, pr.payment_version,
           NULL AS order_payable_amount, pr.pay_amount AS order_paid_amount
    FROM account_entries e
    LEFT JOIN purchase_records pr ON pr.id = e.purchase_record_id
    WHERE e.id = ? AND e.purchase_record_id IS NOT NULL
  `).all(entryId) as Array<Record<string, unknown>>)
  list.push(...db.prepare(`
    SELECT i.position, 0 AS purchase_record_id, i.purchase_order_id, i.amount_cents,
           i.diff_reason, i.diff_note,
           pr.code, pr.spec, pr.date, pr.qty, pr.supplier_name, pr.price, pr.unit,
           pr.warehouse_id, pr.payment_version,
           pr.order_payable_amount, pr.pay_amount AS order_paid_amount,
           ROUND(
             pr.order_payable_amount - (
               COALESCE(o.ledger_base_pay_amount, 0)
               + COALESCE((
                 SELECT SUM(-prev.amount_cents) / 100.0
                 FROM account_entry_purchase_order_items prev
                 JOIN account_entries pe ON pe.id = prev.entry_id
                 WHERE prev.purchase_order_id = i.purchase_order_id
                   AND (pe.date < cur.date OR (pe.date = cur.date AND pe.id < cur.id))
               ), 0)
             ),
             2
           ) AS subtotal
    FROM account_entry_purchase_order_items i
    JOIN account_entries cur ON cur.id = i.entry_id
    JOIN purchase_orders o ON o.id = i.purchase_order_id
    JOIN (${PURCHASE_PAYMENT_SOURCES_SQL}) pr ON pr.purchase_order_id = i.purchase_order_id
    WHERE i.entry_id = ?`).all(entryId) as Array<Record<string, unknown>>)
  return list.sort((a, b) => Number(a.position) - Number(b.position)).map(r => {
    const diffReason = normalizeStoredDiffReason(r.diff_reason)
    const diffNote = diffReason === 'OTHER' ? String(r.diff_note ?? '').trim() : ''
    return {
      purchaseRecordId: Number(r.purchase_record_id),
      ...(r.purchase_order_id == null ? {} : { purchaseOrderId: Number(r.purchase_order_id) }),
      amount: centsToMoney(Number(r.amount_cents ?? 0)),
      ...(diffReason ? { diffReason } : {}),
      ...(diffNote ? { diffNote } : {}),
      expectedPaymentVersion: r.payment_version == null ? undefined : Number(r.payment_version),
      warehouseId: r.warehouse_id == null ? undefined : Number(r.warehouse_id),
      code: String(r.code ?? ''),
      spec: String(r.spec ?? ''),
      date: String(r.date ?? ''),
      qty: Number(r.qty ?? 0),
      subtotal: Number(r.subtotal ?? 0),
      supplierName: String(r.supplier_name ?? ''),
      price: Number(r.price ?? 0),
      unit: String(r.unit ?? ''),
      ...(r.order_payable_amount == null ? {} : { orderPayableAmount: Number(r.order_payable_amount) }),
      ...(r.purchase_order_id == null ? {} : { orderPaidAmount: Number(r.order_paid_amount ?? 0) }),
    }
  })
}

export function getLogisticsPayments(db: AppDatabase, number: unknown, excludeSyncKey: unknown = '') {
  const normalized = normalizeTrackingNumber(String(number ?? ''))
  return (db.prepare(`SELECT e.sync_key AS syncKey, e.date, e.subject, e.payment_method AS paymentMethod, e.amount_cents AS cents
    FROM account_entry_logistics_numbers n JOIN account_entries e ON e.id = n.entry_id
    WHERE n.tracking_no = ? AND e.amount_cents < 0 AND e.entry_type = '费用' AND e.expense_subtype = 'LOGISTICS' AND e.sync_key <> ?
    ORDER BY e.date DESC, e.id DESC`).all(normalized, String(excludeSyncKey ?? '')) as Array<{syncKey: string, date: string, subject: string, paymentMethod: string, cents: number}>).map(row => ({ ...row, amount: row.cents / 100 }))
}

interface StoredPurchaseItemMeta {
  purchaseRecordId: number
  purchaseOrderId?: number
  amountCents: number
  diffReason: PurchasePaymentDiffReason | ''
  diffNote: string
}

/** Runs inside every row/day save transaction, before writing the desired final day. */
export function reconcileAccountExpenses(db: AppDatabase, previous: Record<string, unknown>[], rows: NormalizedAccountEntry[]) {
  const desired = new Map(rows.map(row => [row.syncKey, row]))
  const previousByKey = new Map(previous.map(row => [String(row.sync_key), row]))
  const oldItemsByKey = new Map<string, StoredPurchaseItemMeta[]>()
  const oldTransferOwner = new Map<number, string>()
  const oldOrderLinksByOrderId = new Map<number, Array<{ syncKey: string; item: StoredPurchaseItemMeta }>>()

  for (const old of previous) {
    const syncKey = String(old.sync_key)
    const items: StoredPurchaseItemMeta[] = readPurchaseItems(db, Number(old.id)).map(item => ({
      purchaseRecordId: item.purchaseRecordId,
      purchaseOrderId: item.purchaseOrderId,
      amountCents: moneyToCents(item.amount),
      diffReason: normalizeStoredDiffReason(item.diffReason),
      diffNote: item.diffReason === 'OTHER' ? String(item.diffNote ?? '').trim() : '',
    }))
    oldItemsByKey.set(syncKey, items)
    for (const item of items) {
      if (item.purchaseOrderId) {
        const list = oldOrderLinksByOrderId.get(item.purchaseOrderId) ?? []
        list.push({ syncKey, item })
        oldOrderLinksByOrderId.set(item.purchaseOrderId, list)
      } else {
        oldTransferOwner.set(item.purchaseRecordId, syncKey)
      }
    }
    if (items.length > 0) {
      const next = desired.get(syncKey)
      if (next && (next.entryType !== '费用' || next.expenseSubtype !== 'PURCHASE')) {
        throw createValidationError('已关联调货的货款流水请先撤销付款后再更改类型')
      }
    }
  }

  const desiredOrderLinksByOrderId = new Map<number, OrderPaymentLink[]>()
  rows.forEach((row, rowIndex) => {
    if (row.expenseSubtype !== 'PURCHASE' || !row.purchaseItems.length) return
    const existingRow = previousByKey.get(row.syncKey)
    const entryId = existingRow ? Number(existingRow.id) : undefined
    for (const item of row.purchaseItems) {
      if (!item.purchaseOrderId) continue
      const list = desiredOrderLinksByOrderId.get(item.purchaseOrderId) ?? []
      list.push({
        syncKey: row.syncKey,
        entryId,
        orderIndex: rowIndex,
        date: row.date,
        paymentMethod: row.paymentMethod,
        amountCents: item.amountCents,
        diffReason: item.diffReason,
        diffNote: item.diffNote,
      })
      desiredOrderLinksByOrderId.set(item.purchaseOrderId, list)
    }
  })

  const previousKeys = new Set(previous.map(row => String(row.sync_key)))
  const seenTransfers = new Set<number>()
  const seenTracking = new Set<string>()
  const touchedOrderIds = new Set<number>()
  const modifiedOrderLinkKeys = new Set<string>()
  const legacyExemptOrderKeys = new Set<string>()
  const orderBases = new Map<number, OrderPaymentBaseline>()
  const allExistingLinksCache = new Map<number, OrderPaymentLink[]>()
  const pendingTransferUpdates: Array<{
    purchaseRecordId: number
    payAmount: number
    date: string
    paymentMethod: string
    diffReason: PurchasePaymentDiffReason | ''
    diffNote: string
    skipIfUnchanged: boolean
  }> = []

  const getAllExistingOrderLinks = (orderId: number) => {
    let cached = allExistingLinksCache.get(orderId)
    if (!cached) {
      cached = readOrderPaymentLinks(db, orderId)
      allExistingLinksCache.set(orderId, cached)
    }
    return cached
  }
  const getOtherDateOrderLinks = (orderId: number) =>
    getAllExistingOrderLinks(orderId).filter(link => !previousKeys.has(link.syncKey))

  for (const row of rows) {
    if (row.expenseSubtype === 'LOGISTICS' && row.amountCents < 0) {
      for (const number of row.trackingNumbers) {
        if (seenTracking.has(number)) throw createConflictError(`物流单号 ${number} 在本次流水中重复付款`, 'LOGISTICS_ALREADY_PAID')
        seenTracking.add(number)
        const conflict = getLogisticsPayments(db, number).find(item => !previousKeys.has(item.syncKey))
        if (conflict) throw createConflictError(`该物流单号已付款：${number}（${conflict.date} / ${conflict.paymentMethod}）`, 'LOGISTICS_ALREADY_PAID')
      }
    }
    if (row.expenseSubtype !== 'PURCHASE' || !row.purchaseItems.length) continue
    for (const item of row.purchaseItems) {
      if (!item.purchaseOrderId) {
        if (seenTransfers.has(item.purchaseRecordId)) throw createValidationError('同一调货记录不能重复关联')
        seenTransfers.add(item.purchaseRecordId)
      }
    }

    const old = previousByKey.get(row.syncKey)
    const oldItems = oldItemsByKey.get(row.syncKey) ?? []
    const itemsAndValuesUnchanged = Boolean(
      old
      && old.entry_type === '费用'
      && old.expense_subtype === 'PURCHASE'
      && String(old.date) === row.date
      && String(old.payment_method) === row.paymentMethod
      && Number(old.amount_cents) === row.amountCents
      && oldItems.length === row.purchaseItems.length
      && oldItems.every((it, idx) =>
        purchasePaymentItemKey(it) === purchasePaymentItemKey(row.purchaseItems[idx])
        && it.amountCents === row.purchaseItems[idx].amountCents
        && it.diffReason === row.purchaseItems[idx].diffReason
        && it.diffNote === row.purchaseItems[idx].diffNote
      )
    )
    if (itemsAndValuesUnchanged) {
      if (row.subject !== String(old!.subject ?? '')) {
        throw createValidationError('关联货款仅可修改备注；请通过「登记调货货款」弹窗调整调货明细')
      }
      continue
    }

    requirePurchaseAccountPermissions(db)
    if (!row.paymentMethod) throw createValidationError('货款金额或收付款方式无效')
    let expectedSupplier = ''
    let expectedWarehouse = 0
    const resolvedItems: Array<{ code: string; supplierName: string }> = []
    for (const item of row.purchaseItems) {
      if (!item.purchaseOrderId) {
        const source = db.prepare('SELECT * FROM purchase_records WHERE id = ?').get(item.purchaseRecordId) as Record<string, unknown> | undefined
        const ownedByPreviousDay = oldTransferOwner.has(item.purchaseRecordId)
        const expectedPayStatus = ownedByPreviousDay ? 1 : 0
        if (
          !source
          || source.order_id != null
          || item.warehouseId == null
          || item.expectedPaymentVersion == null
          || Number(source.warehouse_id) !== item.warehouseId
          || Number(source.payment_version) !== item.expectedPaymentVersion
          || Number(source.pay_status) !== expectedPayStatus
        ) {
          throw createConflictError('调货记录已变化或已付款，请重新选择', 'PURCHASE_PAYMENT_CONFLICT')
        }
        if (!ownedByPreviousDay) {
          const existingItem = db.prepare(`
            SELECT e.sync_key FROM account_entry_purchase_items i
            JOIN account_entries e ON e.id = i.entry_id
            WHERE i.purchase_record_id = ?
          `).get(item.purchaseRecordId) as { sync_key: string } | undefined
          if (existingItem && !previousKeys.has(existingItem.sync_key)) {
            throw createConflictError('该调货记录已有付款流水', 'PURCHASE_PAYMENT_CONFLICT')
          }
        }
        const supplierName = String(source.supplier_name ?? '').trim()
        const warehouseId = Number(source.warehouse_id)
        if (!expectedSupplier) expectedSupplier = supplierName
        else if (supplierName !== expectedSupplier) throw createValidationError('同一笔合并货款流水只能选择同一供应商的调货记录')
        if (!expectedWarehouse) expectedWarehouse = warehouseId
        else if (warehouseId !== expectedWarehouse) throw createValidationError('同一笔合并货款流水只能选择同一仓库的调货记录')

        const sign = Number(source.qty) < 0 ? 1 : -1
        if (!Number(source.qty) || item.amountCents * sign <= 0) throw createValidationError('货款金额或收付款方式无效')
        const dueCents = Math.abs(moneyToCents(source.subtotal))
        const actualCents = Math.abs(item.amountCents)
        const diffCents = actualCents - dueCents
        const oldSameItem = oldItems.find(it => !it.purchaseOrderId && it.purchaseRecordId === item.purchaseRecordId)
        const legacyExempt = Boolean(oldSameItem && oldSameItem.diffReason === '' && oldSameItem.amountCents === item.amountCents)
        validateDiffReason({
          isOrder: false,
          diffCents,
          diffReason: item.diffReason,
          diffNote: item.diffNote,
          legacyExempt,
          code: String(source.code ?? ''),
        })

        resolvedItems.push({ code: String(source.code ?? ''), supplierName })
        const targetPayAmount = -item.amountCents / 100
        const skipIfUnchanged = ownedByPreviousDay
          && Number(source.pay_status) === 1
          && moneyToCents(Number(source.pay_amount ?? 0)) === moneyToCents(targetPayAmount)
          && String(source.pay_date ?? '') === row.date
          && String(source.pay_method ?? '') === row.paymentMethod
          && String(source.pay_diff_reason ?? '') === item.diffReason
          && String(source.pay_diff_note ?? '') === item.diffNote
        pendingTransferUpdates.push({
          purchaseRecordId: item.purchaseRecordId,
          payAmount: targetPayAmount,
          date: row.date,
          paymentMethod: row.paymentMethod,
          diffReason: item.diffReason,
          diffNote: item.diffNote,
          skipIfUnchanged,
        })
        continue
      }

      const orderId = item.purchaseOrderId
      const order = readOrderHeaderForPayment(db, orderId)
      const oldSameItem = oldItems.find(it => it.purchaseOrderId === orderId)
      const ownedByThisEntry = Boolean(oldSameItem)
      if (
        !order
        || order.status !== 'OPEN'
        || item.warehouseId == null
        || item.expectedPaymentVersion == null
        || Number(order.warehouse_id) !== item.warehouseId
        || Number(order.payment_version) !== item.expectedPaymentVersion
        || (!ownedByThisEntry && Number(order.pay_status) !== 0)
      ) {
        throw createConflictError('调货记录已变化或已付款，请重新选择', 'PURCHASE_PAYMENT_CONFLICT')
      }

      const supplierName = String(order.supplier_name ?? '').trim()
      const warehouseId = Number(order.warehouse_id)
      if (!expectedSupplier) expectedSupplier = supplierName
      else if (supplierName !== expectedSupplier) throw createValidationError('同一笔合并货款流水只能选择同一供应商的调货记录')
      if (!expectedWarehouse) expectedWarehouse = warehouseId
      else if (warehouseId !== expectedWarehouse) throw createValidationError('同一笔合并货款流水只能选择同一仓库的调货记录')

      if (item.amountCents >= 0) throw createValidationError('货款金额或收付款方式无效')

      const otherDateLinks = getOtherDateOrderLinks(orderId)
      const otherSurvivingLinks = [
        ...otherDateLinks,
        ...(desiredOrderLinksByOrderId.get(orderId) ?? []).filter(link => link.syncKey !== row.syncKey),
      ]
      if (
        ownedByThisEntry
        && Number(order.pay_status) === 1
        && otherSurvivingLinks.length > 0
        && (item.amountCents !== oldSameItem!.amountCents || item.diffReason !== oldSameItem!.diffReason)
      ) {
        const hasLaterOrClosingOther = oldSameItem!.diffReason === 'PARTIAL_PAYMENT'
          || otherSurvivingLinks.some(link => isClosingPurchaseDiffReason(link.diffReason) || link.date > row.date)
        if (hasLaterOrClosingOther) {
          const closing = [...otherSurvivingLinks].reverse().find(link => isClosingPurchaseDiffReason(link.diffReason))
            ?? otherSurvivingLinks[otherSurvivingLinks.length - 1]
          throw createValidationError(
            `采购单 ${order.order_no} 已由 ${closing.date} 货款流水结清，请先编辑或撤销该笔结清流水后再调整前期分批付款`,
          )
        }
      }

      const base = resolveOrderLedgerBase(order)
      orderBases.set(orderId, base)
      const linkKey = `${row.syncKey}:${orderId}`
      modifiedOrderLinkKeys.add(linkKey)
      if (oldSameItem && oldSameItem.diffReason === '' && oldSameItem.amountCents === item.amountCents) {
        legacyExemptOrderKeys.add(linkKey)
      }
      resolvedItems.push({ code: order.order_no, supplierName })
      touchedOrderIds.add(orderId)
    }
    row.subject = formatPurchaseSubject(expectedSupplier, resolvedItems)
  }

  // Handle removed transfer records
  for (const [recordId] of oldTransferOwner) {
    if (!seenTransfers.has(recordId)) {
      requirePurchaseAccountPermissions(db)
      db.prepare(`
        UPDATE purchase_records
        SET pay_status = 0, pay_amount = NULL, pay_date = NULL, pay_method = NULL, pay_diff_reason = '', pay_diff_note = ''
        WHERE id = ?
      `).run(recordId)
    }
  }

  // Handle removed purchase order links (unchecked or entry deleted)
  for (const [orderId, oldLinks] of oldOrderLinksByOrderId) {
    const desiredLinks = desiredOrderLinksByOrderId.get(orderId) ?? []
    const desiredKeys = new Set(desiredLinks.map(link => link.syncKey))
    const removedLinks = oldLinks.filter(entry => !desiredKeys.has(entry.syncKey))
    if (!removedLinks.length) continue
    requirePurchaseAccountPermissions(db)
    const order = readOrderHeaderForPayment(db, orderId)
    if (!order) continue
    const otherDateLinks = getOtherDateOrderLinks(orderId)
    const survivingLinks = [...otherDateLinks, ...desiredLinks]
    if (Number(order.pay_status) === 1 && survivingLinks.length > 0) {
      const removedPartial = removedLinks.some(entry => entry.item.diffReason === 'PARTIAL_PAYMENT')
      const hasClosingSurvivor = survivingLinks.some(link => isClosingPurchaseDiffReason(link.diffReason))
      if (removedPartial || hasClosingSurvivor) {
        const closing = [...survivingLinks].reverse().find(link => isClosingPurchaseDiffReason(link.diffReason))
          ?? survivingLinks[survivingLinks.length - 1]
        throw createValidationError(
          `采购单 ${order.order_no} 已由 ${closing.date} 货款流水结清，请先撤销该笔结清流水后再撤销前期分批付款`,
        )
      }
    }
    if (!orderBases.has(orderId)) orderBases.set(orderId, resolveOrderLedgerBase(order))
    touchedOrderIds.add(orderId)
  }

  const updatePurchasePay = db.prepare(`
    UPDATE purchase_records
    SET pay_status = 1, pay_amount = ?, pay_date = ?, pay_method = ?, pay_diff_reason = ?, pay_diff_note = ?
    WHERE id = ?
  `)
  for (const item of pendingTransferUpdates) {
    if (item.skipIfUnchanged) continue
    updatePurchasePay.run(item.payAmount, item.date, item.paymentMethod, item.diffReason, item.diffNote, item.purchaseRecordId)
  }

  for (const orderId of touchedOrderIds) {
    const base = orderBases.get(orderId)
    if (!base) continue
    const order = readOrderHeaderForPayment(db, orderId)
    if (!order) continue
    const payableCents = moneyToCents(order.payable_amount)
    const baseCents = moneyToCents(base.amount)
    const existingLinks = getAllExistingOrderLinks(orderId)
    const existingDueBySyncKey = new Map<string, { dueCents: number; diffCents: number }>()
    let prevRunningPaid = baseCents
    for (const prevLink of existingLinks) {
      const prevDue = payableCents - prevRunningPaid
      const prevActual = -prevLink.amountCents
      existingDueBySyncKey.set(prevLink.syncKey, { dueCents: prevDue, diffCents: prevActual - prevDue })
      prevRunningPaid += prevActual
    }

    const otherDateLinks = getOtherDateOrderLinks(orderId)
    const sameDayLinks = desiredOrderLinksByOrderId.get(orderId) ?? []
    const finalLinks = [...otherDateLinks, ...sameDayLinks].sort(compareOrderPaymentLinks)
    let runningPaidCents = baseCents
    let closedBy: OrderPaymentLink | null = null
    for (const link of finalLinks) {
      if (closedBy) {
        throw createValidationError(
          `采购单 ${order.order_no} 已在 ${closedBy.date} 结清，不能保留或追加后续付款（${link.date}）`,
        )
      }
      const dueCents = payableCents - runningPaidCents
      const actualCents = -link.amountCents
      const diffCents = actualCents - dueCents
      const linkKey = `${link.syncKey}:${orderId}`
      const isModifiedHere = modifiedOrderLinkKeys.has(linkKey)
      const prevSnapshot = existingDueBySyncKey.get(link.syncKey)
      const isUntouchedLegacy = !isModifiedHere
        && link.diffReason === ''
        && Boolean(prevSnapshot && prevSnapshot.diffCents !== 0 && prevSnapshot.dueCents === dueCents)
      const isLegacyExempt = legacyExemptOrderKeys.has(linkKey) || isUntouchedLegacy
      if (dueCents <= 0 && !isLegacyExempt) {
        throw createValidationError(`采购单 ${order.order_no} 已无剩余应付金额`)
      }
      const diffReason = normalizeStoredDiffReason(link.diffReason)
      try {
        validateDiffReason({
          isOrder: true,
          diffCents,
          diffReason,
          diffNote: link.diffNote,
          legacyExempt: isLegacyExempt,
          code: order.order_no,
        })
      } catch (err) {
        if (!isModifiedHere) {
          throw createValidationError(
            `采购单 ${order.order_no} 后续流水（${link.date}）的付款金额与差异原因已不再有效，请先编辑或撤销该笔流水`,
          )
        }
        throw err
      }
      runningPaidCents += actualCents
      if ((payableCents > 0 && runningPaidCents >= payableCents) || isClosingPurchaseDiffReason(diffReason)) {
        closedBy = link
      }
    }
    applyOrderPaymentFromLinks(db, orderId, base, finalLinks)
  }
}

export function syncTrackingNumbers(db: AppDatabase, rows: NormalizedAccountEntry[]) {
  const insert = db.prepare('INSERT INTO account_entry_logistics_numbers(entry_id, position, tracking_no) VALUES (?, ?, ?)')
  for (const row of rows) {
    const saved = db.prepare('SELECT id FROM account_entries WHERE sync_key = ?').get(row.syncKey) as {id: number}
    db.prepare('DELETE FROM account_entry_logistics_numbers WHERE entry_id = ?').run(saved.id)
    row.trackingNumbers.forEach((number, index) => insert.run(saved.id, index, number))
  }
}

export function syncPurchaseItems(db: AppDatabase, rows: NormalizedAccountEntry[]) {
  const selectId = db.prepare('SELECT id FROM account_entries WHERE sync_key = ?')
  const delTransfer = db.prepare('DELETE FROM account_entry_purchase_items WHERE entry_id = ?')
  const delOrder = db.prepare('DELETE FROM account_entry_purchase_order_items WHERE entry_id = ?')
  const insertTransfer = db.prepare(`
    INSERT INTO account_entry_purchase_items(entry_id, position, purchase_record_id, amount_cents, diff_reason, diff_note)
    SELECT ?, ?, id, ?, ?, ? FROM purchase_records WHERE id = ?
  `)
  const insertOrder = db.prepare(`
    INSERT INTO account_entry_purchase_order_items(entry_id, position, purchase_order_id, amount_cents, diff_reason, diff_note)
    VALUES (?, ?, ?, ?, ?, ?)
  `)
  const savedIds: Array<{ id: number; items: NormalizedAccountEntry['purchaseItems'] }> = []
  for (const row of rows) {
    const saved = selectId.get(row.syncKey) as { id: number } | undefined
    if (!saved) continue
    savedIds.push({ id: saved.id, items: row.purchaseItems })
  }
  // Delete all items for surviving entries on this date first so reassigned transfer records never hit UNIQUE mid-loop.
  for (const entry of savedIds) {
    delTransfer.run(entry.id)
    delOrder.run(entry.id)
  }
  for (const entry of savedIds) {
    entry.items.forEach((item, index) => {
      if (!item.purchaseOrderId) {
        insertTransfer.run(entry.id, index, item.amountCents, item.diffReason, item.diffNote, item.purchaseRecordId)
        return
      }
      insertOrder.run(entry.id, index, item.purchaseOrderId, item.amountCents, item.diffReason, item.diffNote)
    })
  }
}

/** Protect the existing procurement edit/revoke/delete paths as well. */
export function guardLinkedPurchaseUpdate(db: AppDatabase, before: Record<string, unknown>, input: Record<string, unknown>) {
  const purchaseId = Number(before.id)
  const linked = (db.prepare(`
    SELECT e.id, e.date, e.subject, e.payment_method, e.amount_cents, e.remark
    FROM account_entry_purchase_items i
    JOIN account_entries e ON e.id = i.entry_id
    WHERE i.purchase_record_id = ?
  `).get(purchaseId) ?? db.prepare('SELECT id, date, subject, payment_method, amount_cents, remark FROM account_entries WHERE purchase_record_id = ?').get(purchaseId)) as {
    id: number; date: string; subject: string; payment_method: string; amount_cents: number; remark: string
  } | undefined
  if (!linked) return
  const keys: Record<string,string> = { qty:'qty', price:'price', subtotal:'subtotal', supplierId:'supplier_id', supplierName:'supplier_name', warehouseId:'warehouse_id', code:'code', spec:'spec', date:'date', payStatus:'pay_status', payAmount:'pay_amount', payDate:'pay_date', payMethod:'pay_method' }
  const changes = Object.keys(keys).filter(key => input[key] !== undefined && String(input[key] ?? '') !== String(before[keys[key]] ?? ''))
  if (!changes.length) return
  if (Number(input.payStatus) === 0 && changes.every(key => ['payStatus','payAmount','payDate','payMethod'].includes(key))
    && ['payAmount','payDate','payMethod'].every(key => input[key] == null)) {
    requirePurchaseAccountPermissions(db)
    Object.assign(input, { payAmount: null, payDate: null, payMethod: null, payDiffReason: '', payDiffNote: '' })
    const allItems = readPurchaseItems(db, linked.id)
    const remaining = allItems.filter(item => item.purchaseRecordId !== purchaseId)
    const fmtSigned = (cents: number) => {
      const abs = Math.abs(centsToMoney(cents)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      return cents > 0 ? `收入 +¥${abs}` : cents < 0 ? `支出 -¥${abs}` : '¥0.00'
    }
    const revokedCode = String(before.code ?? '').trim() || `调货 #${purchaseId}`
    if (!remaining.length) {
      db.prepare('DELETE FROM account_entries WHERE id = ?').run(linked.id)
      writeLog(
        db,
        `删除流水：<strong>${escapeHtml(linked.date)}</strong> · <strong>费用（货款）</strong> · <strong>${escapeHtml(fmtSigned(Number(linked.amount_cents ?? 0)))}</strong> · 支付方式：${escapeHtml(String(linked.payment_method ?? '') || '未选')} · 科目：${escapeHtml(String(linked.subject ?? '') || '未填')}（由进货管理撤销「${escapeHtml(revokedCode)}」付款联动）`,
        'account',
      )
    } else {
      db.prepare('DELETE FROM account_entry_purchase_items WHERE entry_id = ? AND purchase_record_id = ?').run(linked.id, purchaseId)
      const totalCents = remaining.reduce((sum, item) => sum + moneyToCents(item.amount), 0)
      const supplierName = String(remaining.find(item => item.supplierName)?.supplierName ?? before.supplier_name ?? '')
      const subject = formatPurchaseSubject(supplierName, remaining)
      const direction = totalCents >= 0 ? 'INCOME' : 'EXPENSE'
      const singleId = remaining.length === 1 ? remaining[0].purchaseRecordId || null : null
      db.prepare(`
        UPDATE account_entries
        SET subject = ?, direction = ?, amount_cents = ?, purchase_record_id = ?, version = version + 1, updated_at = ?
        WHERE id = ?
      `).run(subject, direction, totalCents, singleId, nowLocal(), linked.id)
      writeLog(
        db,
        `修改流水：<strong>${escapeHtml(linked.date)}</strong> · <strong>费用（货款）</strong> · ${escapeHtml(subject)}（${escapeHtml(fmtSigned(totalCents))} / ${escapeHtml(String(linked.payment_method ?? '') || '未选支付方式')}）；金额：「${escapeHtml(fmtSigned(Number(linked.amount_cents ?? 0)))}」→「${escapeHtml(fmtSigned(totalCents))}」；科目：「${escapeHtml(String(linked.subject ?? ''))}」→「${escapeHtml(subject)}」（由进货管理撤销「${escapeHtml(revokedCode)}」付款联动）`,
        'account',
      )
    }
    incrementAccountDayRevision(db, linked.date)
    return
  }
  throw createValidationError('此调货已关联货款流水，请先撤销付款再修改结算信息')
}
