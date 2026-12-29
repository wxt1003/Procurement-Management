/**
 * 定金：定金记录列表（定金管理页签）、流水行上的「定金」弹窗、状态变更（抵扣 / 退款需填原因）、删除。
 */
import { computed, ref } from 'vue'
import type { Ref } from 'vue'
import type { DepositRecord, DepositStatus, LinkedDepositDraft } from '../../types'
import type { DepositFormDraft, EntryDialogDraftOptions, EntryRow } from './types'
import { cloneValue, dateToIso } from './entryRules'
import { LatestRequestGuard } from '../../utils/asyncCoordination'
import { depositStatusLabel, normalizeDepositStatus } from '../../domain/accountPresentation'
import { sumMoney } from '../../utils/money'
import { applyDepositToEntryRow, extractDepositAddress, extractDepositOrderNo, extractDepositPlainRemark, extractDepositRemarkField, findDepositRecordForRow } from './depositLink'
import { errMsg } from '../../utils/errors'
import { createDeposit, deleteDeposit, getDeposits, updateDeposit } from '../../services/depositService'

import type { AccountSyncHandle } from './types'
import type { ToastServiceMethods } from 'primevue/toastservice'
import type { ConfirmationOptions } from 'primevue/confirmationoptions'

export interface DepositsDeps {
  accountSync: AccountSyncHandle
  activeDate: Ref<string, string>
  confirm: { require: (option: ConfirmationOptions) => void; close: () => void }
  destructiveEditSyncKey: Ref<string | null, string | null>
  findRowBySyncKey: (syncKey: string | null) => EntryRow | null
  flushAutoSave: (force?: boolean) => Promise<void>
  focusAndFlashRow: (row: EntryRow) => void
  loadDay: (silent?: boolean) => Promise<void>
  paymentMethods: Ref<string[], string[]>
  /** 只读（没有「编辑每日流水 / 定金」权限）：新增、编辑、改状态、删除都不做 */
  readOnly: Readonly<Ref<boolean>>
  /** 当前日期的每日流水是否只读（用于流水行上打开 / 保存定金弹窗） */
  ledgerReadOnly?: Readonly<Ref<boolean>>
  /** 指定日期的每日流水是否因历史日期被锁定（非管理员不能改删历史流水生成的定金） */
  isPastAccountDateLocked?: (date: string | null | undefined) => boolean
  rows: Ref<EntryRow[]>
  selectedDate: Ref<Date, Date>
  toast: ToastServiceMethods
}

export function createDeposits(deps: DepositsDeps) {
  const { accountSync, activeDate, confirm, destructiveEditSyncKey, findRowBySyncKey, flushAutoSave, focusAndFlashRow, loadDay, paymentMethods, readOnly, rows, selectedDate, toast } = deps
  const ledgerReadOnly = deps.ledgerReadOnly ?? readOnly
  const isPastAccountDateLocked = deps.isPastAccountDateLocked ?? (() => false)
  const depositDialogVisible = ref(false)
  const depositSaving = ref(false)
  const depositLoading = ref(false)
  const depositSearch = ref('')
  const depositStatusFilter = ref<DepositStatus | ''>('')
  const deposits = ref<DepositRecord[]>([])
  const depositsLoaded = ref(false)
  const depositTargetSyncKey = ref<string | null>(null)
  const draftTarget = ref<EntryRow | null>(null)
  let draftOptions: EntryDialogDraftOptions | null = null
  const depositEditingId = ref<number | null>(null)
  const depositEditingVersion = ref<number | null>(null)
  const depositStatusReasonVisible = ref(false)
  const depositStatusReasonSaving = ref(false)
  const depositStatusReason = ref('')
  const depositStatusChangeTarget = ref<{ record: DepositRecord, status: DepositStatus } | null>(null)
  const depositForm = ref<DepositFormDraft>({
    date: dateToIso(selectedDate.value),
    orderNo: '',
    depositAmount: null,
    paymentMethod: '',
    address: '',
    contact: '',
    contactPhone: '',
    remark: '',
    status: 'PENDING_DEDUCTION',
    statusChangeReason: '',
  })
  const depositLoadGuard = new LatestRequestGuard()
  const depositEditorGuard = new LatestRequestGuard()
  const depositTargetRow = computed(() => draftTarget.value ?? findRowBySyncKey(depositTargetSyncKey.value))
  const activeDeposits = computed(() =>
    deposits.value.filter(item => ['PENDING_DEDUCTION', 'PARTIALLY_DEDUCTED'].includes(normalizeDepositStatus(item.status))),
  )
  const depositTotal = computed(() =>
    sumMoney(activeDeposits.value.map(item => item.remainingAmount ?? item.depositAmount)),
  )
  const depositDialogTitle = computed(() => depositEditingId.value ? '编辑定金信息' : '新增定金')
  async function openDepositDialog(row: EntryRow, options?: EntryDialogDraftOptions) {
    if (ledgerReadOnly.value || depositSaving.value) return
    const requestId = depositEditorGuard.begin()
    draftOptions = options ?? null
    draftTarget.value = options ? cloneValue(row) : null
    depositTargetSyncKey.value = row.syncKey || null
    const orderNo = extractDepositOrderNo(row.subject)
    const address = extractDepositAddress(row.subject)
    const contact = extractDepositRemarkField(row.remark, '联系人')
    const contactPhone = extractDepositRemarkField(row.remark, '联系电话')
    const remark = extractDepositPlainRemark(row.remark)
    let existing: DepositRecord | null
    try {
      existing = options && row.linkedDeposit ? null : await findDepositRecordForRow(row)
    } catch (error) {
      if (depositEditorGuard.isCurrent(requestId)) {
        depositTargetSyncKey.value = null
        draftTarget.value = null
        draftOptions = null
        toast.add({ severity: 'error', summary: '定金信息加载失败', detail: errMsg(error), life: 3500 })
      }
      return
    }
    if (!depositEditorGuard.isCurrent(requestId) || depositTargetSyncKey.value !== row.syncKey) return
    if (options && (row.linkedDeposit || existing)) {
      const deposit = row.linkedDeposit ?? existing!
      if (normalizeDepositStatus(deposit.status) !== 'PENDING_DEDUCTION') {
        toast.add({ severity: 'warn', summary: '只有待抵扣定金可以在对账助手修改', life: 3000 })
        draftTarget.value = null
        draftOptions = null
        depositTargetSyncKey.value = null
        return
      }
      depositEditingId.value = deposit.id ?? null
      depositEditingVersion.value = row.linkedDeposit?.expectedVersion ?? existing?.version ?? null
      depositForm.value = { ...cloneValue(deposit), date: row.date, statusChangeReason: '' }
      depositDialogVisible.value = true
      return
    }
    depositEditingId.value = existing?.id ?? null
    depositEditingVersion.value = existing?.version ?? null
    depositForm.value = existing
      ? {
          date: existing.date,
          orderNo: existing.orderNo,
          depositAmount: existing.depositAmount,
          paymentMethod: row.paymentMethod || existing.paymentMethod,
          address: existing.address,
          contact: existing.contact,
          contactPhone: existing.contactPhone,
          remark: existing.remark,
          status: normalizeDepositStatus(existing.status),
          statusChangeReason: '',
        }
      : {
          date: options ? row.date : activeDate.value,
          orderNo,
          depositAmount: Number(row.amount || 0) ? Math.abs(Number(row.amount || 0)) : null,
          paymentMethod: row.paymentMethod || paymentMethods.value[0] || '',
          address,
          contact,
          contactPhone,
          remark,
          status: 'PENDING_DEDUCTION',
          statusChangeReason: '',
        }
    depositDialogVisible.value = true
  }
  async function saveDepositDialog() {
    const row = depositTargetRow.value
    if ((row ? ledgerReadOnly.value : readOnly.value) || depositSaving.value || !depositDialogVisible.value) return
    const options = draftOptions
    const form = depositForm.value
    const orderNo = String(form.orderNo ?? '').trim()
    const depositAmount = Number(form.depositAmount)
    const address = String(form.address ?? '').trim()
    const contactPhone = String(form.contactPhone ?? '').trim()
    if (!orderNo) {
      toast.add({ severity: 'warn', summary: '订单号不能为空', life: 2200 })
      return
    }
    if (!Number.isFinite(depositAmount) || depositAmount <= 0) {
      toast.add({ severity: 'warn', summary: '定金金额必须大于 0', life: 2200 })
      return
    }
    if (!address) {
      toast.add({ severity: 'warn', summary: '地址不能为空', life: 2400 })
      return
    }
    if (!form.paymentMethod.trim()) {
      toast.add({ severity: 'warn', summary: '付款方式不能为空', life: 2200 })
      return
    }
    if (!row && normalizeDepositStatus(form.status) !== 'PENDING_DEDUCTION' && !form.statusChangeReason?.trim()) {
      toast.add({ severity: 'warn', summary: '请填写状态变更原因', life: 2400 })
      return
    }
    depositSaving.value = true
    try {
      const draft = {
        ...form,
        orderNo,
        depositAmount,
        address,
        contactPhone,
        expectedVersion: depositEditingVersion.value ?? undefined,
        statusChangeReason: form.statusChangeReason?.trim() || undefined,
      }
      if (options && row) {
        if (draft.date !== row.date) throw new Error('定金日期必须与对账流水日期一致。')
        const entry = cloneValue(row)
        entry.linkedDeposit = { ...draft, id: depositEditingId.value ?? undefined }
        entry.debtLedgerId = null
        entry.direction = 'INCOME'
        entry.remark = draft.remark
        applyDepositToEntryRow(entry, entry.linkedDeposit)
        options.onSave(entry)
        depositDialogVisible.value = false
        return
      }
      if (row) {
        if (draft.date !== activeDate.value) {
          throw new Error('流水页面中的定金日期必须与当前流水日期一致；跨日期移动请在定金管理中编辑。')
        }
        const linkedDeposit: LinkedDepositDraft = {
          ...draft,
          id: depositEditingId.value ?? undefined,
        }
        row.linkedDeposit = linkedDeposit
        applyDepositToEntryRow(row, {
          id: depositEditingId.value ?? undefined,
          orderNo: draft.orderNo,
          address: draft.address,
          depositAmount: draft.depositAmount,
          paymentMethod: draft.paymentMethod,
        })
        await flushAutoSave(true)
        const savedRow = findRowBySyncKey(row.syncKey || null)
        if (savedRow) {
          focusAndFlashRow(savedRow)
          const rowIndex = rows.value.findIndex(item => item.syncKey === savedRow.syncKey) + 1
          toast.add({
            severity: 'success',
            summary: '定金与流水已同时保存',
            detail: `${activeDate.value} · 第 ${rowIndex} 行`,
            life: 2600,
          })
        }
      } else {
        await flushAutoSave(true)
        if (depositEditingId.value) await updateDeposit(depositEditingId.value, draft)
        else await createDeposit(draft)
        await loadDay(true)
        toast.add({ severity: 'success', summary: depositEditingId.value ? '定金信息已更新' : '定金记录已新增', life: 2200 })
      }
      depositDialogVisible.value = false
      await loadDeposits()
    } catch (error) {
      toast.add({ severity: 'error', summary: '定金保存失败', detail: errMsg(error), life: 3500 })
    } finally {
      depositSaving.value = false
      if (!options) accountSync.refreshIfNeeded()
    }
  }
  async function loadDeposits(silentOrEvent: boolean | Event = false) {
    const silent = typeof silentOrEvent === 'boolean' ? silentOrEvent : false
    const requestId = depositLoadGuard.begin()
    const showLoading = !silent || deposits.value.length === 0
    if (showLoading) depositLoading.value = true
    try {
      const loaded = await getDeposits(depositSearch.value, depositStatusFilter.value)
      if (!depositLoadGuard.isCurrent(requestId)) return
      deposits.value = loaded
      depositsLoaded.value = true
    } catch (error) {
      if (!silent) {
        toast.add({ severity: 'error', summary: '加载定金失败', detail: errMsg(error), life: 3500 })
        return
      }
      throw error
    } finally {
      if (depositLoadGuard.isCurrent(requestId)) depositLoading.value = false
    }
  }
  function setDepositStatusFilter(status: DepositStatus | '') {
    if (depositStatusFilter.value === status) return
    depositStatusFilter.value = status
    void loadDeposits()
  }
  function newDepositRecord() {
    if (readOnly.value) return
    draftTarget.value = null
    draftOptions = null
    depositTargetSyncKey.value = null
    depositEditingId.value = null
    depositEditingVersion.value = null
    depositForm.value = {
      date: dateToIso(new Date()),
      orderNo: '',
      depositAmount: null,
      paymentMethod: paymentMethods.value[0] || '',
      address: '',
      contact: '',
      contactPhone: '',
      remark: '',
      status: 'PENDING_DEDUCTION',
      statusChangeReason: '',
    }
    depositDialogVisible.value = true
  }
  function editDepositRecord(record: DepositRecord) {
    if (readOnly.value) return
    if (record.origin === 'ACCOUNT_ENTRY' && isPastAccountDateLocked(record.date)) {
      toast.add({
        severity: 'info',
        summary: '当前为只读状态',
        detail: '往日流水生成的定金当前仅支持查看。',
        life: 3200,
      })
      return
    }
    draftTarget.value = null
    draftOptions = null
    const status = normalizeDepositStatus(record.status)
    if (status !== 'PENDING_DEDUCTION') {
      toast.add({
        severity: 'warn',
        summary: '无法编辑此定金',
        detail: `订单号 ${record.orderNo} 当前状态为「${depositStatusLabel(status)}」，只有「待抵扣」状态的定金才能编辑。`,
        life: 3600,
      })
      return
    }
    depositTargetSyncKey.value = null
    depositEditingId.value = record.id
    depositEditingVersion.value = record.version
    depositForm.value = {
      date: record.date,
      orderNo: record.orderNo,
      depositAmount: record.depositAmount,
      paymentMethod: record.paymentMethod,
      address: record.address,
      contact: record.contact,
      contactPhone: record.contactPhone,
      remark: record.remark,
      status: normalizeDepositStatus(record.status),
      statusChangeReason: '',
    }
    depositDialogVisible.value = true
  }
  function updateDepositStatus(record: DepositRecord, status: DepositStatus) {
    if (readOnly.value) return
    const previous = normalizeDepositStatus(record.status)
    if (previous === status) return
    if (previous !== 'PENDING_DEDUCTION') {
      toast.add({
        severity: 'warn',
        summary: '无法修改此定金',
        detail: `订单号 ${record.orderNo} 当前状态为「${depositStatusLabel(previous)}」，只有「待抵扣」状态的定金才能修改。`,
        life: 3600,
      })
      return
    }
    depositStatusChangeTarget.value = { record, status }
    depositStatusReason.value = ''
    depositStatusReasonVisible.value = true
  }
  async function confirmDepositStatusChange() {
    const target = depositStatusChangeTarget.value
    const reason = depositStatusReason.value.trim()
    if (!target || !reason) {
      toast.add({ severity: 'warn', summary: '请填写状态变更原因', life: 2200 })
      return
    }
    const { record, status } = target
    const previous = normalizeDepositStatus(record.status)
    depositStatusReasonSaving.value = true
    try {
      await flushAutoSave(true)
      const saved = await updateDeposit(record.id, {
        date: record.date,
        orderNo: record.orderNo,
        depositAmount: record.depositAmount,
        paymentMethod: record.paymentMethod,
        address: record.address,
        contact: record.contact,
        contactPhone: record.contactPhone,
        remark: record.remark,
        status,
        expectedVersion: record.version,
        statusChangeReason: reason,
      })
      Object.assign(record, saved, { status: normalizeDepositStatus(saved.status) })
      depositStatusReasonVisible.value = false
      depositStatusChangeTarget.value = null
      depositStatusReason.value = ''
      await loadDay(true)
    } catch (error) {
      record.status = previous
      toast.add({ severity: 'error', summary: '状态保存失败', detail: errMsg(error), life: 3500 })
    } finally {
      depositStatusReasonSaving.value = false
    }
  }
  function handleDepositStatusReasonHide() {
    if (depositStatusReasonSaving.value) return
    const target = depositStatusChangeTarget.value
    if (target?.record) {
      target.record.status = normalizeDepositStatus(target.record.status)
    }
    depositStatusChangeTarget.value = null
    depositStatusReason.value = ''
  }
  async function deleteDepositRecordConfirmed(record: DepositRecord) {
    await flushAutoSave(true)
    await deleteDeposit(record.id, record.version)
    await loadDay(true)
    toast.add({ severity: 'success', summary: '定金记录已删除', life: 1800 })
    await loadDeposits()
  }
  function removeDepositRecord(record: DepositRecord) {
    if (readOnly.value) return
    if (record.origin === 'ACCOUNT_ENTRY' && isPastAccountDateLocked(record.date)) {
      toast.add({
        severity: 'info',
        summary: '当前为只读状态',
        detail: '往日流水生成的定金当前为只读，暂不可删除。',
        life: 3200,
      })
      return
    }
    const status = normalizeDepositStatus(record.status)
    if (status !== 'PENDING_DEDUCTION') {
      toast.add({
        severity: 'warn',
        summary: '无法删除此定金',
        detail: `订单号 ${record.orderNo} 当前状态为「${depositStatusLabel(status)}」，只有「待抵扣」状态的定金才能删除。`,
        life: 3600,
      })
      return
    }
    destructiveEditSyncKey.value = `deposit-record-${record.id}`
    confirm.require({
      message: `确认删除定金记录「${record.orderNo}」？删除后不可恢复。`,
      header: '删除定金确认',
      rejectLabel: '取消',
      acceptLabel: '删除',
      acceptClass: 'p-button-danger',
      accept: async () => {
        try {
          await deleteDepositRecordConfirmed(record)
        } catch (error) {
          toast.add({ severity: 'error', summary: '删除失败', detail: errMsg(error), life: 3500 })
        } finally {
          destructiveEditSyncKey.value = null
          accountSync.refreshIfNeeded()
        }
      },
      reject: () => {
        destructiveEditSyncKey.value = null
        accountSync.refreshIfNeeded()
      },
    })
  }
  function handleDepositDialogHide() {
    const wasDraft = Boolean(draftOptions)
    depositEditorGuard.invalidate()
    draftTarget.value = null
    draftOptions = null
    depositTargetSyncKey.value = null
    depositEditingId.value = null
    depositEditingVersion.value = null
    if (!wasDraft) accountSync.refreshIfNeeded()
  }

  return {
    depositDialogVisible,
    depositSaving,
    depositLoading,
    depositSearch,
    depositStatusFilter,
    deposits,
    depositsLoaded,
    depositStatusReasonVisible,
    depositStatusReasonSaving,
    depositStatusReason,
    depositStatusChangeTarget,
    depositForm,
    depositTargetRow,
    activeDeposits,
    depositTotal,
    depositDialogTitle,
    openDepositDialog,
    saveDepositDialog,
    loadDeposits,
    setDepositStatusFilter,
    newDepositRecord,
    editDepositRecord,
    updateDepositStatus,
    confirmDepositStatusChange,
    handleDepositStatusReasonHide,
    removeDepositRecord,
    handleDepositDialogHide,
  }
}
