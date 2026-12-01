/**
 * 每日流水（account_entries）详细审计日志：
 * 统一负责变更前/后快照采集、字段级差异比对与可读 HTML 格式化。
 *
 * 注意 LogView / appendLogActionFilter 按正文关键词识别操作类型（删除 > 新增 > 修改 > 恢复），
 * 因此「修改流水」正文模板中避免出现「删除 / 新增 / 清空」等高优先级词，防止误判为删除或新增。
 */
import { type AppDatabase, centsToMoney, escapeHtml, moneyToCents } from '../core'
import { writeLog } from '../log'
import { expenseSubtypeOf, formatPurchaseDiffReason, purchasePaymentItemKey } from '../../../src/domain/accountExpense'
import { normalizeAccountEntryType, type NormalizedAccountEntry } from './accountEntry'
import { readPurchaseItems, readTrackingNumbers } from './accountExpenses'

export const ACCOUNT_LOG_CATEGORY = 'account'

export interface DepositLogInfo {
  id: number
  orderNo: string
  address: string
  contact: string
  contactPhone: string
  remark: string
}

export interface PurchaseItemLogInfo {
  key: string
  label: string
  supplierName: string
  amountCents: number
  diffReason: string
  diffNote: string
}

export interface AccountEntryLogSnapshot {
  syncKey: string
  date: string
  sortOrder: number
  entryType: string
  expenseSubtype: string
  subject: string
  paymentMethod: string
  amountCents: number
  remark: string
  trackingNumbers: string[]
  purchaseItems: PurchaseItemLogInfo[]
  debtLedgerId: number | null
  debtLedgerLabel: string
  depositId: number | null
  deposit: DepositLogInfo | null
}

function readDebtLedgerLabel(db: AppDatabase, ledgerId: number | null): string {
  if (!ledgerId) return ''
  const row = db.prepare(`
    SELECT l.address, c.name AS customer_name
    FROM debt_ledgers l
    LEFT JOIN debt_customers c ON c.id = l.customer_id
    WHERE l.id = ?
  `).get(ledgerId) as { address?: string; customer_name?: string } | undefined
  if (!row) return `账本 #${ledgerId}`
  const customer = String(row.customer_name ?? '').trim()
  const address = String(row.address ?? '').trim()
  if (customer && address) return `${customer} · ${address}`
  return address || customer || `账本 #${ledgerId}`
}

function readDepositLogInfo(db: AppDatabase, depositId: number | null): DepositLogInfo | null {
  if (!depositId) return null
  const row = db.prepare(`
    SELECT id, order_no, address, contact, contact_phone, remark
    FROM deposit_records
    WHERE id = ?
  `).get(depositId) as Record<string, unknown> | undefined
  if (!row) return null
  return {
    id: Number(row.id),
    orderNo: String(row.order_no ?? '').trim(),
    address: String(row.address ?? '').trim(),
    contact: String(row.contact ?? '').trim(),
    contactPhone: String(row.contact_phone ?? '').trim(),
    remark: String(row.remark ?? '').trim(),
  }
}

function resolvePurchaseItemLogInfo(
  db: AppDatabase,
  item: {
    purchaseRecordId: number
    purchaseOrderId?: number
    amountCents: number
    diffReason?: string
    diffNote?: string
    code?: string
    supplierName?: string
  },
): PurchaseItemLogInfo {
  const key = purchasePaymentItemKey(item)
  const diffReason = String(item.diffReason ?? '')
  const diffNote = diffReason === 'OTHER' ? String(item.diffNote ?? '').trim() : ''
  if (item.purchaseOrderId) {
    let orderNo = String(item.code ?? '').trim()
    let supplierName = String(item.supplierName ?? '').trim()
    if (!orderNo || !supplierName) {
      const row = db.prepare('SELECT order_no, supplier_name FROM purchase_orders WHERE id = ?')
        .get(item.purchaseOrderId) as { order_no?: string; supplier_name?: string } | undefined
      if (!orderNo) orderNo = String(row?.order_no ?? '').trim()
      if (!supplierName) supplierName = String(row?.supplier_name ?? '').trim()
    }
    return {
      key,
      label: orderNo ? `采购单 ${orderNo}` : `采购单 #${item.purchaseOrderId}`,
      supplierName,
      amountCents: item.amountCents,
      diffReason,
      diffNote,
    }
  }
  let code = String(item.code ?? '').trim()
  let supplierName = String(item.supplierName ?? '').trim()
  if (!code || !supplierName) {
    const row = db.prepare('SELECT code, supplier_name FROM purchase_records WHERE id = ?')
      .get(item.purchaseRecordId) as { code?: string; supplier_name?: string } | undefined
    if (!code) code = String(row?.code ?? '').trim()
    if (!supplierName) supplierName = String(row?.supplier_name ?? '').trim()
  }
  return {
    key,
    label: code || `调货 #${item.purchaseRecordId}`,
    supplierName,
    amountCents: item.amountCents,
    diffReason,
    diffNote,
  }
}

export function snapshotExistingAccountRow(db: AppDatabase, row: Record<string, unknown>): AccountEntryLogSnapshot {
  const entryId = Number(row.id ?? 0)
  const entryType = normalizeAccountEntryType(row.entry_type)
  const expenseSubtype = expenseSubtypeOf({ entryType: String(row.entry_type ?? ''), expenseSubtype: String(row.expense_subtype ?? '') })
  const debtLedgerId = Number(row.debt_ledger_id ?? 0) || null
  const depositId = Number(row.deposit_id ?? 0) || null
  const trackingNumbers = entryId > 0 && expenseSubtype === 'LOGISTICS'
    ? readTrackingNumbers(db, entryId)
    : []
  const rawPurchaseItems = entryId > 0 && (expenseSubtype === 'PURCHASE' || row.purchase_record_id != null)
    ? readPurchaseItems(db, entryId)
    : []
  const purchaseItems = rawPurchaseItems.map(item => resolvePurchaseItemLogInfo(db, {
    purchaseRecordId: item.purchaseRecordId,
    purchaseOrderId: item.purchaseOrderId,
    amountCents: moneyToCents(item.amount),
    diffReason: item.diffReason,
    diffNote: item.diffNote,
    code: item.code,
    supplierName: item.supplierName,
  }))
  return {
    syncKey: String(row.sync_key ?? ''),
    date: String(row.date ?? ''),
    sortOrder: Math.max(0, Number(row.sort_order ?? 0)),
    entryType,
    expenseSubtype: expenseSubtype ?? '',
    subject: String(row.subject ?? '').trim(),
    paymentMethod: String(row.payment_method ?? '').trim(),
    amountCents: Number(row.amount_cents ?? 0),
    remark: String(row.remark ?? '').trim(),
    trackingNumbers,
    purchaseItems,
    debtLedgerId,
    debtLedgerLabel: readDebtLedgerLabel(db, debtLedgerId),
    depositId,
    deposit: readDepositLogInfo(db, depositId),
  }
}

export function snapshotNormalizedAccountEntry(db: AppDatabase, entry: NormalizedAccountEntry): AccountEntryLogSnapshot {
  const debtLedgerId = entry.debtLedgerId || null
  const depositId = entry.depositId || null
  const purchaseItems = entry.expenseSubtype === 'PURCHASE'
    ? entry.purchaseItems.map(item => resolvePurchaseItemLogInfo(db, {
        purchaseRecordId: item.purchaseRecordId,
        purchaseOrderId: item.purchaseOrderId,
        amountCents: item.amountCents,
        diffReason: item.diffReason,
        diffNote: item.diffNote,
      }))
    : []
  return {
    syncKey: entry.syncKey,
    date: entry.date,
    sortOrder: entry.sortOrder,
    entryType: entry.entryType,
    expenseSubtype: entry.expenseSubtype ?? '',
    subject: entry.subject,
    paymentMethod: entry.paymentMethod,
    amountCents: entry.amountCents,
    remark: entry.remark,
    trackingNumbers: [...entry.trackingNumbers],
    purchaseItems,
    debtLedgerId,
    debtLedgerLabel: readDebtLedgerLabel(db, debtLedgerId),
    depositId,
    deposit: readDepositLogInfo(db, depositId),
  }
}

export function formatEntryTypeLabel(entryType: string, expenseSubtype?: string | null): string {
  if (entryType === '费用') {
    if (expenseSubtype === 'LOGISTICS') return '费用（物流费）'
    if (expenseSubtype === 'PURCHASE') return '费用（货款）'
  }
  return entryType || '费用'
}

export function formatYuan(amountCents: number): string {
  const abs = Math.abs(centsToMoney(amountCents))
  return abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

export function formatCompactSignedYuan(amountCents: number): string {
  if (amountCents > 0) return `+¥${formatYuan(amountCents)}`
  if (amountCents < 0) return `-¥${formatYuan(amountCents)}`
  return '¥0.00'
}

export function formatSignedAmount(amountCents: number): string {
  if (amountCents > 0) return `收入 +¥${formatYuan(amountCents)}`
  if (amountCents < 0) return `支出 -¥${formatYuan(amountCents)}`
  return '¥0.00'
}

function formatTrackingList(numbers: string[]): string {
  if (!numbers.length) return ''
  const preview = numbers.slice(0, 5).join('、')
  return numbers.length > 5 ? `${preview} 等共 ${numbers.length} 个` : preview
}

function formatPurchaseItemsList(items: PurchaseItemLogInfo[]): string {
  if (!items.length) return ''
  const preview = items.slice(0, 5)
    .map(item => {
      const reason = formatPurchaseDiffReason(item.diffReason, item.diffNote)
      return reason
        ? `${item.label}（${formatCompactSignedYuan(item.amountCents)} · ${reason}）`
        : `${item.label}（${formatCompactSignedYuan(item.amountCents)}）`
    })
    .join('、')
  return items.length > 5 ? `${preview} 等共 ${items.length} 项` : preview
}

function formatDepositDetails(deposit: DepositLogInfo | null): string {
  if (!deposit) return ''
  const parts: string[] = []
  if (deposit.orderNo) parts.push(`单号 ${deposit.orderNo}`)
  if (deposit.address) parts.push(`地址 ${deposit.address}`)
  const contactText = [deposit.contact, deposit.contactPhone].filter(Boolean).join(' ')
  if (contactText) parts.push(`联系人 ${contactText}`)
  if (deposit.remark) parts.push(`定金备注 ${deposit.remark}`)
  return parts.join('、')
}

function formatEntrySummaryParts(entry: AccountEntryLogSnapshot): string[] {
  const typeLabel = formatEntryTypeLabel(entry.entryType, entry.expenseSubtype)
  const parts = [
    `<strong>${escapeHtml(entry.date)}</strong>`,
    `<strong>${escapeHtml(typeLabel)}</strong>`,
    `<strong>${escapeHtml(formatSignedAmount(entry.amountCents))}</strong>`,
    `支付方式：${escapeHtml(entry.paymentMethod || '未选')}`,
    `科目：${escapeHtml(entry.subject || '未填')}`,
  ]
  if (entry.debtLedgerLabel) {
    parts.push(`关联账本：${escapeHtml(entry.debtLedgerLabel)}`)
  }
  const depositText = formatDepositDetails(entry.deposit)
  if (depositText) {
    parts.push(`关联定金：${escapeHtml(depositText)}`)
  }
  const trackingText = formatTrackingList(entry.trackingNumbers)
  if (trackingText) {
    parts.push(`物流单号：${escapeHtml(trackingText)}`)
  }
  const purchaseText = formatPurchaseItemsList(entry.purchaseItems)
  if (purchaseText) {
    parts.push(`关联货款：${escapeHtml(purchaseText)}`)
  }
  if (entry.remark) {
    parts.push(`备注：${escapeHtml(entry.remark)}`)
  }
  return parts
}

function purchaseSignature(items: PurchaseItemLogInfo[]): string {
  return JSON.stringify(items.map(item => [item.key, item.amountCents, item.diffReason, item.diffNote]))
}

export function formatAccountEntryCreatedLog(entry: AccountEntryLogSnapshot, suffix = ''): string {
  return `新增流水：${formatEntrySummaryParts(entry).join(' · ')}${suffix}`
}

export function formatAccountEntryUpdatedLog(
  before: AccountEntryLogSnapshot,
  after: AccountEntryLogSnapshot,
  suffix = '',
): string | null {
  const changes: string[] = []
  const pushDiff = (label: string, oldVal: string, newVal: string) => {
    if (oldVal === newVal) return
    changes.push(`${label}：「${escapeHtml(oldVal || '空')}」→「${escapeHtml(newVal || '空')}」`)
  }

  const beforeType = formatEntryTypeLabel(before.entryType, before.expenseSubtype)
  const afterType = formatEntryTypeLabel(after.entryType, after.expenseSubtype)
  pushDiff('类型', beforeType, afterType)
  pushDiff('科目', before.subject, after.subject)
  pushDiff('支付方式', before.paymentMethod, after.paymentMethod)
  if (before.amountCents !== after.amountCents) {
    pushDiff('金额', formatSignedAmount(before.amountCents), formatSignedAmount(after.amountCents))
  }
  pushDiff('备注', before.remark, after.remark)

  if (before.debtLedgerId !== after.debtLedgerId) {
    pushDiff('关联账本', before.debtLedgerLabel || '无', after.debtLedgerLabel || '无')
  }
  if (JSON.stringify(before.trackingNumbers) !== JSON.stringify(after.trackingNumbers)) {
    pushDiff('物流单号', formatTrackingList(before.trackingNumbers) || '无', formatTrackingList(after.trackingNumbers) || '无')
  }
  if (purchaseSignature(before.purchaseItems) !== purchaseSignature(after.purchaseItems)) {
    pushDiff('关联货款', formatPurchaseItemsList(before.purchaseItems) || '无', formatPurchaseItemsList(after.purchaseItems) || '无')
  }

  if (before.depositId !== after.depositId) {
    pushDiff('关联定金', formatDepositDetails(before.deposit) || '无', formatDepositDetails(after.deposit) || '无')
  } else if (before.deposit && after.deposit) {
    pushDiff('定金单号', before.deposit.orderNo, after.deposit.orderNo)
    pushDiff('定金地址', before.deposit.address, after.deposit.address)
    pushDiff('定金联系人', before.deposit.contact, after.deposit.contact)
    pushDiff('定金电话', before.deposit.contactPhone, after.deposit.contactPhone)
    pushDiff('定金备注', before.deposit.remark, after.deposit.remark)
  }

  if (!changes.length) {
    if (before.sortOrder !== after.sortOrder) {
      const label = `${afterType} · ${after.subject || '未填科目'}（${formatCompactSignedYuan(after.amountCents)}）`
      return `调整流水排序：<strong>${escapeHtml(after.date)}</strong> · 「${escapeHtml(label)}」第 ${before.sortOrder + 1} 行 → 第 ${after.sortOrder + 1} 行${suffix}`
    }
    return null
  }

  const headerSubject = after.subject || before.subject || '未填科目'
  const headerMeta = `${formatSignedAmount(after.amountCents)} / ${after.paymentMethod || '未选支付方式'}`
  return `修改流水：<strong>${escapeHtml(after.date)}</strong> · <strong>${escapeHtml(afterType)}</strong> · ${escapeHtml(headerSubject)}（${escapeHtml(headerMeta)}）；${changes.join('；')}${suffix}`
}

export function formatAccountEntryDeletedLog(
  entry: AccountEntryLogSnapshot,
  options: { salesRevertedOrderNos?: string[]; depositSoftDeleted?: boolean; suffix?: string } = {},
): string {
  const extras: string[] = []
  if (options.salesRevertedOrderNos?.length) {
    extras.push(`联动退回销售单：${escapeHtml(options.salesRevertedOrderNos.join('、'))}`)
  }
  if (options.depositSoftDeleted) {
    extras.push('同步撤销关联待抵扣定金')
  }
  if (options.suffix) {
    extras.push(escapeHtml(options.suffix))
  }
  const extraText = extras.length ? `（${extras.join('；')}）` : ''
  return `删除流水：${formatEntrySummaryParts(entry).join(' · ')}${extraText}`
}

function detectSingleMovedKey(beforeKeys: string[], afterKeys: string[]): { key: string; fromIndex: number; toIndex: number } | null {
  if (beforeKeys.length !== afterKeys.length || beforeKeys.length < 2) return null
  const afterIndex = new Map(afterKeys.map((key, idx) => [key, idx]))
  let best: { key: string; fromIndex: number; toIndex: number; dist: number } | null = null
  for (let i = 0; i < beforeKeys.length; i += 1) {
    const key = beforeKeys[i]
    const j = afterIndex.get(key)
    if (j === undefined || j === i) continue
    const restBefore = beforeKeys.filter(item => item !== key)
    const restAfter = afterKeys.filter(item => item !== key)
    if (restBefore.every((item, idx) => item === restAfter[idx])) {
      const dist = Math.abs(j - i)
      if (!best || dist > best.dist) best = { key, fromIndex: i, toIndex: j, dist }
    }
  }
  return best ? { key: best.key, fromIndex: best.fromIndex, toIndex: best.toIndex } : null
}

function formatCompactEntryTag(entry: AccountEntryLogSnapshot): string {
  const typeLabel = formatEntryTypeLabel(entry.entryType, entry.expenseSubtype)
  const subject = entry.subject || '未填科目'
  return `<strong>${escapeHtml(typeLabel)}</strong> · ${escapeHtml(subject)} · ${escapeHtml(formatCompactSignedYuan(entry.amountCents))}`
}

export function formatAccountEntriesReorderedLog(
  date: string,
  beforeRows: AccountEntryLogSnapshot[],
  afterKeys: string[],
): string | null {
  const beforeKeys = beforeRows.map(row => row.syncKey)
  if (beforeKeys.length !== afterKeys.length || beforeKeys.every((key, idx) => key === afterKeys[idx])) {
    return null
  }
  const byKey = new Map(beforeRows.map(row => [row.syncKey, row]))
  const single = detectSingleMovedKey(beforeKeys, afterKeys)
  if (single) {
    const moved = byKey.get(single.key)
    if (moved) {
      return `调整流水排序：<strong>${escapeHtml(date)}</strong> · 将「${formatCompactEntryTag(moved)}」从第 ${single.fromIndex + 1} 行移至第 ${single.toIndex + 1} 行（共 ${afterKeys.length} 条流水）`
    }
  }
  const beforeIndex = new Map(beforeKeys.map((key, idx) => [key, idx]))
  const movedItems: string[] = []
  let movedCount = 0
  afterKeys.forEach((key, newIdx) => {
    const oldIdx = beforeIndex.get(key)
    if (oldIdx === undefined || oldIdx === newIdx) return
    movedCount += 1
    if (movedItems.length < 4) {
      const row = byKey.get(key)
      const label = row ? `${formatEntryTypeLabel(row.entryType, row.expenseSubtype)}·${row.subject || '未填科目'}` : key
      movedItems.push(`「${escapeHtml(label)}」第 ${oldIdx + 1}→${newIdx + 1} 行`)
    }
  })
  const tail = movedCount > movedItems.length ? ` 等共 ${movedCount} 条` : ''
  return `调整流水排序：<strong>${escapeHtml(date)}</strong> · 共调整 ${movedCount} 条位置（共 ${afterKeys.length} 条流水）：${movedItems.join('、')}${tail}`
}

export function isDepositSoftDeleted(db: AppDatabase, depositId: number | null): boolean {
  if (!depositId) return false
  const row = db.prepare('SELECT deleted_at FROM deposit_records WHERE id = ?').get(depositId) as { deleted_at?: string } | undefined
  return Boolean(row && String(row.deleted_at ?? '') !== '')
}

export function logAccountEntryCreated(db: AppDatabase, entry: AccountEntryLogSnapshot) {
  writeLog(db, formatAccountEntryCreatedLog(entry), ACCOUNT_LOG_CATEGORY)
}

export function logAccountEntryUpdated(db: AppDatabase, before: AccountEntryLogSnapshot, after: AccountEntryLogSnapshot) {
  const message = formatAccountEntryUpdatedLog(before, after)
  if (message) writeLog(db, message, ACCOUNT_LOG_CATEGORY)
}

export function logAccountEntryDeleted(
  db: AppDatabase,
  entry: AccountEntryLogSnapshot,
  options: { salesRevertedOrderNos?: string[]; depositSoftDeleted?: boolean; suffix?: string } = {},
) {
  writeLog(db, formatAccountEntryDeletedLog(entry, options), ACCOUNT_LOG_CATEGORY)
}

export function logAccountEntriesReordered(db: AppDatabase, date: string, beforeRows: AccountEntryLogSnapshot[], afterKeys: string[]) {
  const message = formatAccountEntriesReorderedLog(date, beforeRows, afterKeys)
  if (message) writeLog(db, message, ACCOUNT_LOG_CATEGORY)
}

/**
 * 整日保存（对账助手同步 / 批量登记调货货款）按行拆分写明细日志：
 * 每条实际新增、修改、删除的流水各记一条完整日志；若仅调整了顺序则记排序日志。
 */
export function logAccountDayChanges(
  db: AppDatabase,
  date: string,
  beforeRows: AccountEntryLogSnapshot[],
  afterRows: AccountEntryLogSnapshot[],
  options: { salesRevertedOrderNos?: string[] } = {},
) {
  const beforeByKey = new Map(beforeRows.map(row => [row.syncKey, row]))
  const afterByKey = new Map(afterRows.map(row => [row.syncKey, row]))
  let loggedContentChange = false

  for (const after of afterRows) {
    const before = beforeByKey.get(after.syncKey)
    if (!before) {
      logAccountEntryCreated(db, after)
      loggedContentChange = true
      continue
    }
    // 整日保存里若同时改了顺序和字段，只按字段变更记「修改流水」，不把相邻行被动位移误记为修改
    const beforeSameOrder = { ...before, sortOrder: after.sortOrder }
    const message = formatAccountEntryUpdatedLog(beforeSameOrder, after)
    if (message) {
      writeLog(db, message, ACCOUNT_LOG_CATEGORY)
      loggedContentChange = true
    }
  }

  for (const before of beforeRows) {
    if (afterByKey.has(before.syncKey)) continue
    const revertedForRow = before.entryType === '销售单' && options.salesRevertedOrderNos?.includes(before.subject)
      ? [before.subject]
      : undefined
    logAccountEntryDeleted(db, before, {
      salesRevertedOrderNos: revertedForRow,
      depositSoftDeleted: isDepositSoftDeleted(db, before.depositId),
    })
    loggedContentChange = true
  }

  if (!loggedContentChange) {
    const sortedBefore = [...beforeRows].sort((a, b) => a.sortOrder - b.sortOrder)
    const sortedAfterKeys = [...afterRows].sort((a, b) => a.sortOrder - b.sortOrder).map(row => row.syncKey)
    logAccountEntriesReordered(db, date, sortedBefore, sortedAfterKeys)
  }
}
