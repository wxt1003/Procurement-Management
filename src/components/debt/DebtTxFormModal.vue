<script lang="ts">
let sessionLockedOrderDate: Date | null = null
</script>

<script setup lang="ts">
import { reactive, computed, watch, ref, nextTick, onBeforeUnmount } from 'vue'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import InputNumber from 'primevue/inputnumber'
import Textarea from 'primevue/textarea'
import DatePicker from 'primevue/datepicker'
import Button from 'primevue/button'
import ToggleSwitch from 'primevue/toggleswitch'
import { getPaymentMethods } from '../../services/settingsService'
import { getDebtWriteOffSettings, lookupDebtSalesOrder, type DebtSalesOrderLookup } from '../../services/debtService'
import { DEBT_WRITE_OFF_REASONS } from '../../domain/ledgerPresentation'
import { LatestRequestGuard } from '../../utils/asyncCoordination'
import { centsToMoney, moneyToCents } from '../../utils/money'
import type { PendingDebtTxCommand } from '../../composables/debt/pendingTxCommand'
import type { Ledger, DebtTransaction, DebtTxType, CreateDebtTxDto } from '../../types'

interface PaymentPrefill {
  key: number
  amount: number
  method: string
  date?: string
  depositOrderNo?: string
  depositId?: number
  expectedDepositVersion?: number
  depositAmount?: number
  depositRemainingAmount?: number
  remark: string
}

const props = defineProps<{
  visible: boolean
  saving: boolean
  conflict?: string
  pendingCommand?: PendingDebtTxCommand | null
  mode: DebtTxType
  ledger: Ledger | null
  editingTx?: DebtTransaction | null
  resetKey?: number
  paymentPrefill?: PaymentPrefill | null
  /** 从待办快捷入口进来时，这笔收款就是在补这条待办 */
  activeReminderKey?: string | null
}>()

const emit = defineEmits<{
  save:  [data: CreateDebtTxDto, options?: { closeAfterSave: boolean }]
  close: []
  openDepositPicker: []
  reloadConflict: []
  retryPending: []
  discardPending: []
}>()

const pendingCommandLabel = computed(() => {
  const type = props.pendingCommand?.payload.type
  if (type === 'DEBT') return '欠款'
  if (type === 'WRITE_OFF') return '减免'
  return '收款'
})

interface FormState {
  debtType: 'order' | 'expense'
  orderSeq: string
  orderDate: Date
  expenseCategory: string
  amount: number | null
  method: string
  depositOrderNo: string
  depositId: number | null
  expectedDepositVersion: number | null
  depositAmount: number
  depositAvailable: number
  date: Date
  remark: string
  /** 减免原因（固定选项） */
  writeOffReason: string
  /** 记收款时没收齐的部分：留作欠款 / 一并减免（2026-10-23，原型 debt-tx-v4.html） */
  settle: 'keep' | 'waive'
  /** 一并减免的金额；没改过时跟着「还差多少」走 */
  waiveAmount: number | null
  waiveTouched: boolean
}

const form = reactive<FormState>({
  debtType: 'order', orderSeq: '', orderDate: new Date(), expenseCategory: '运费',
  amount: null, method: '微信', depositOrderNo: '', depositId: null, expectedDepositVersion: null,
  depositAmount: 0, depositAvailable: 0,
  date: new Date(), remark: '', writeOffReason: '抹零',
  settle: 'keep', waiveAmount: null, waiveTouched: false,
})
// Internal tab state - initialized from prop, but user can switch freely
const currentMode = ref<DebtTxType>(props.mode)
const depositEnabled = ref(false)
const depositPickerErr = ref(false)
const isFundingReminder = computed(() => Boolean(props.activeReminderKey)
  || props.editingTx?.sourceType === 'ACCOUNT_PAYMENT_REMINDER')
const isDepositDeduction = computed(() => currentMode.value === 'PAYMENT' && Boolean(form.depositId || form.depositOrderNo))
const depositAvailableCents = computed(() => moneyToCents(form.depositAvailable))
const editingSameDeposit = computed(() => Boolean(props.editingTx?.depositId && props.editingTx.depositId === form.depositId))
const depositUsedCents = computed(() => moneyToCents(form.depositAmount) - depositAvailableCents.value
  + (editingSameDeposit.value ? moneyToCents(props.editingTx?.amount) : 0))
const depositLeftCents = computed(() => depositAvailableCents.value - moneyToCents(form.amount))
const depositAmountError = computed(() => !isDepositDeduction.value ? ''
  : moneyToCents(form.amount) <= 0 ? '本次抵扣金额须大于 0'
    : depositLeftCents.value < 0 ? `不能超过可用余额 ¥${formatYuan(depositAvailableCents.value)}` : '')
const amountInput = ref<any>(null)
const orderSeqInput = ref<any>(null)
const remarkInput = ref<any>(null)
const amountErr = ref(false)
const writeOffLimitError = ref('')
const orderSeqErr = ref(false)
const methodErr = ref(false)
const writeOffRemarkErr = ref(false)
const waiveErr = ref('')
const waiveInput = ref<any>(null)
/** 减免原因选项和审核金额：开窗时从设置取，取不到用兜底 */
const writeOffReasons = ref<string[]>([...DEBT_WRITE_OFF_REASONS])
const writeOffThreshold = ref<number | null>(null)
let focusTimer: number | null = null
const orderDateLocked = ref(Boolean(sessionLockedOrderDate))

const paymentMethods = ref<string[]>([])
const expenseCategories = ref(['运费', '搬运费', '加工费', '其他杂费'])
const addingExpenseCategory = ref(false)
const newExpenseCategory = ref('')
// Debt type is toggled via the side-button on the amount input

const orderPrefix = computed(() => (Number(form.amount) || 0) < 0 ? 'XSTHD' : 'XSCKD')
const orderSeqRaw = computed(() => form.orderSeq.trim())
const orderSeqInvalid = computed(() => orderSeqRaw.value.length > 4)
const normalizedOrderSeq = computed(() => orderSeqRaw.value.padStart(4, '0'))
const generatedOrderNo = computed(() => {
  const y = String(form.orderDate.getFullYear())
  const m = String(form.orderDate.getMonth() + 1).padStart(2, '0')
  const d = String(form.orderDate.getDate()).padStart(2, '0')
  const seq = orderSeqRaw.value
  if (!seq) return `${orderPrefix.value}-${y}${m}${d}-`
  if (orderSeqInvalid.value) return `${orderPrefix.value}-${y}${m}${d}-${seq}`
  return `${orderPrefix.value}-${y}${m}${d}-${normalizedOrderSeq.value}`
})

const orderLookupLoading = ref(false)
const orderLookupResult = ref<DebtSalesOrderLookup | null>(null)
const orderLookupKey = ref('')
const orderLookupError = ref('')
const orderVerifying = ref(false)
const orderLookupGuard = new LatestRequestGuard()
let orderLookupTimer: number | null = null

/** 编辑老流水且未改单号/金额/类型时，允许直接改备注或日期，不拦历史外部单号 */
const isUnchangedEditingOrder = computed(() => {
  const editing = props.editingTx
  if (!editing || editing.type !== 'DEBT' || currentMode.value !== 'DEBT' || form.debtType !== 'order') return false
  return (editing.orderNo || '') === generatedOrderNo.value
    && moneyToCents(editing.amount) === moneyToCents(form.amount)
})

const currentOrderLookupKey = computed(() =>
  props.visible && props.ledger && currentMode.value === 'DEBT' && form.debtType === 'order'
    && orderSeqRaw.value && !orderSeqInvalid.value && !isUnchangedEditingOrder.value
    ? `${props.ledger.id}:${generatedOrderNo.value}:${props.editingTx?.id ?? ''}`
    : '',
)

function clearOrderLookup() {
  if (orderLookupTimer) window.clearTimeout(orderLookupTimer)
  orderLookupTimer = null
  orderLookupGuard.invalidate()
  orderLookupLoading.value = false
  orderLookupResult.value = null
  orderLookupKey.value = ''
  orderLookupError.value = ''
}

async function runOrderLookup(force = false): Promise<DebtSalesOrderLookup | null> {
  const key = currentOrderLookupKey.value
  if (!key || !props.ledger) {
    clearOrderLookup()
    return null
  }
  if (!force && orderLookupKey.value === key && orderLookupResult.value) {
    return orderLookupResult.value
  }
  const requestId = orderLookupGuard.begin()
  const orderNo = generatedOrderNo.value
  const ledgerId = props.ledger.id
  const excludeTxId = props.editingTx?.id
  orderLookupLoading.value = true
  orderLookupError.value = ''
  try {
    const result = await lookupDebtSalesOrder(orderNo, ledgerId, excludeTxId)
    if (!orderLookupGuard.isCurrent(requestId)) return null
    orderLookupResult.value = result
    orderLookupKey.value = key
    orderLookupError.value = ''
    return result
  } catch {
    if (!orderLookupGuard.isCurrent(requestId)) return null
    orderLookupResult.value = null
    orderLookupKey.value = ''
    orderLookupError.value = '销售单号核对失败，请重试'
    return null
  } finally {
    if (orderLookupGuard.isCurrent(requestId)) orderLookupLoading.value = false
  }
}

watch(currentOrderLookupKey, key => {
  if (orderLookupTimer) window.clearTimeout(orderLookupTimer)
  orderLookupTimer = null
  if (!key) {
    clearOrderLookup()
    return
  }
  if (orderLookupKey.value !== key) {
    orderLookupResult.value = null
    orderLookupKey.value = ''
    orderLookupError.value = ''
  }
  orderLookupTimer = window.setTimeout(() => {
    orderLookupTimer = null
    void runOrderLookup(true)
  }, 220)
})

const matchedSalesOrder = computed(() =>
  orderLookupKey.value === currentOrderLookupKey.value
  && orderLookupResult.value?.found
  && orderLookupResult.value.eligible
    ? (orderLookupResult.value.order ?? null)
    : null,
)

const orderLookupInvalidMessage = computed(() => {
  if (isUnchangedEditingOrder.value) return ''
  if (orderLookupError.value) return orderLookupError.value
  if (orderLookupKey.value === currentOrderLookupKey.value && orderLookupResult.value && (!orderLookupResult.value.found || !orderLookupResult.value.eligible)) {
    return orderLookupResult.value.reason || '该销售单不可记账'
  }
  return ''
})

const orderAmountMismatchError = computed(() => {
  const matched = matchedSalesOrder.value
  if (!matched) return ''
  const amtCents = moneyToCents(form.amount)
  if (amtCents === 0) return ''
  const expectedCents = moneyToCents(matched.expectedDebtAmount)
  if (amtCents === expectedCents) return ''
  return matched.docType === 'RETURN'
    ? `退货冲减金额须与退货单金额 ¥${formatYuan(moneyToCents(matched.totalAmount))} 一致`
    : `欠款金额须与销售单金额 ¥${formatYuan(moneyToCents(matched.totalAmount))} 一致`
})

function applyMatchedSalesOrderAmount() {
  const matched = matchedSalesOrder.value
  if (!matched) return
  form.amount = matched.expectedDebtAmount
  amountErr.value = false
}

onBeforeUnmount(() => {
  if (focusTimer) window.clearTimeout(focusTimer)
  if (orderLookupTimer) window.clearTimeout(orderLookupTimer)
})

function cloneDate(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

function defaultOrderDate() {
  return sessionLockedOrderDate ? cloneDate(sessionLockedOrderDate) : new Date()
}

function toggleOrderDateLock() {
  if (orderDateLocked.value) {
    sessionLockedOrderDate = null
    orderDateLocked.value = false
    return
  }
  sessionLockedOrderDate = cloneDate(form.orderDate)
  orderDateLocked.value = true
}

function resetForm(resetMode = false) {
  amountErr.value = false
  writeOffLimitError.value = ''
  orderSeqErr.value = false
  methodErr.value = false
  writeOffRemarkErr.value = false
  waiveErr.value = ''
  clearOrderLookup()
  depositEnabled.value = false
  depositPickerErr.value = false
  form.settle = 'keep'
  form.waiveAmount = null
  form.waiveTouched = false
  if (props.editingTx) {
    currentMode.value = props.editingTx.type
    const orderNo = props.editingTx.orderNo || ''
    const expenseMatch = orderNo.match(/^\[(.+)\]$/)
    const orderMatch = orderNo.match(/^(XSCKD|XSTHD|CKD|THD)-(\d{4})(\d{2})(\d{2})-(.+)$/)
    form.debtType = expenseMatch ? 'expense' : 'order'
    form.orderSeq = expenseMatch ? '' : (orderMatch?.[5] || orderNo)
    form.orderDate = orderMatch
      ? new Date(`${orderMatch[2]}-${orderMatch[3]}-${orderMatch[4]}T00:00:00`)
      : new Date()
    form.expenseCategory = expenseMatch?.[1] || '运费'
    form.amount = props.editingTx.amount
    form.method = props.editingTx.method || paymentMethods.value[0] || ''
    form.depositOrderNo = props.editingTx.depositOrderNo || ''
    form.depositId = props.editingTx.depositId ?? null
    form.expectedDepositVersion = props.editingTx.expectedDepositVersion ?? null
    form.depositAmount = props.editingTx.depositAmount ?? props.editingTx.amount
    form.depositAvailable = centsToMoney(moneyToCents(props.editingTx.depositRemainingAmount ?? 0) + moneyToCents(props.editingTx.amount))
    form.date = new Date(`${props.editingTx.date}T00:00:00`)
    form.remark = props.editingTx.remark || ''
    form.writeOffReason = props.editingTx.writeOffReason || writeOffReasons.value[0] || '抹零'
  } else {
    if (resetMode) currentMode.value = props.mode
    form.debtType = 'order'
    form.orderSeq = ''
    form.orderDate = defaultOrderDate()
    form.expenseCategory = '运费'
    form.amount = null
    form.method = paymentMethods.value[0] || ''
    form.depositOrderNo = ''
    form.depositId = null
    form.expectedDepositVersion = null
    form.depositAmount = 0
    form.depositAvailable = 0
    form.date = new Date()
    form.remark = ''
    form.writeOffReason = writeOffReasons.value[0] || '抹零'
  }
}

function removeExpenseCategory(category: string) {
  if (expenseCategories.value.length <= 1) return
  expenseCategories.value = expenseCategories.value.filter(c => c !== category)
  if (form.expenseCategory === category) form.expenseCategory = expenseCategories.value[0] || ''
}

function startAddExpenseCategory() {
  addingExpenseCategory.value = true
  newExpenseCategory.value = ''
}

function saveExpenseCategory() {
  const value = newExpenseCategory.value.trim()
  if (!value) {
    addingExpenseCategory.value = false
    return
  }
  if (!expenseCategories.value.includes(value)) expenseCategories.value.push(value)
  form.expenseCategory = value
  newExpenseCategory.value = ''
  addingExpenseCategory.value = false
}

function onAmountInput(event: any) {
  amountErr.value = false
  writeOffLimitError.value = ''
  const val = event?.value ?? event?.target?.value
  if (val === undefined || val === null || val === '') {
    form.amount = null
  } else {
    const num = Number(val)
    form.amount = isNaN(num) ? null : num
  }
}

function focusInput(inputRef: any) {
  const target = inputRef?.value
  const input = target?.$el?.querySelector?.('input, textarea')
    ?? target?.input
    ?? target?.$el
    ?? target
  input?.focus?.({ preventScroll: true })
  input?.select?.()
  return input instanceof HTMLElement ? input : null
}

function focusAmount(force = false) {
  if (focusTimer) window.clearTimeout(focusTimer)
  nextTick(() => {
    focusTimer = window.setTimeout(() => {
      focusTimer = null
      if (!props.visible) return

      const active = document.activeElement
      if (!force && active instanceof HTMLElement && active.closest('.tx-dialog')) return
      focusInput(amountInput)
    }, 0)
  })
}

function focusNextTxInput(current: 'amount' | 'orderSeq' | 'waive' | 'remark') {
  if (current === 'amount') {
    if (currentMode.value === 'DEBT' && form.debtType === 'order') focusInput(orderSeqInput)
    // 收款还差钱：下一步可选择是否启用减免。
    else if (currentMode.value === 'PAYMENT' && !props.editingTx && settleState.value === 'owing') {
      nextTick(() => document.getElementById('dtx-waive-enabled')?.focus())
    } else focusInput(remarkInput)
    return
  }
  if (current === 'orderSeq' || current === 'waive') {
    focusInput(remarkInput)
    return
  }
  focusInput(amountInput)
}

/** 把待办 / 定金带来的预填写进表单。返回是否真的填了，调用方据此决定要不要强制聚焦金额。 */
function applyPaymentPrefill() {
  const prefill = props.paymentPrefill
  if (!prefill) return false
  currentMode.value = 'PAYMENT'
  form.amount = Number(prefill.amount || 0)
  form.method = prefill.method || form.method
  if (prefill.date) form.date = new Date(`${prefill.date}T00:00:00`)
  form.depositOrderNo = prefill.depositOrderNo || ''
  form.depositId = prefill.depositId ?? null
  depositPickerErr.value = false
  form.expectedDepositVersion = prefill.expectedDepositVersion ?? null
  form.depositAmount = prefill.depositAmount ?? prefill.amount
  form.depositAvailable = prefill.depositRemainingAmount ?? prefill.amount
  if (prefill.depositId) {
    if (form.method && !paymentMethods.value.includes(form.method)) paymentMethods.value.push(form.method)
  }
  form.remark = prefill.remark
  return true
}

watch(() => props.visible, async (v, _previous, onCleanup) => {
  if (!v) {
    if (focusTimer) window.clearTimeout(focusTimer)
    focusTimer = null
    return
  }
  resetForm(true)
  const prefilled = applyPaymentPrefill()
  const openingMethod = form.method
  focusAmount(prefilled)
  let active = true
  onCleanup(() => { active = false })
  const [methods, writeOff] = await Promise.all([
    getPaymentMethods(),
    getDebtWriteOffSettings().catch(() => null),
  ])
  if (!active) return
  // 继续显示既有收款或定金所用的付款方式，包括后来停用的方式。
  const editingMethod = props.editingTx?.type === 'PAYMENT' ? props.editingTx.method || '' : ''
  const sourceMethod = props.paymentPrefill?.method || editingMethod
  paymentMethods.value = sourceMethod && !methods.includes(sourceMethod) ? [...methods, sourceMethod] : methods
  // 设置到达后只补默认方式，保留用户已经输入的金额和备注。
  if (!form.method || (form.method === openingMethod && !paymentMethods.value.includes(form.method))) {
    form.method = methods[0] || ''
  }
  if (writeOff) {
    if (writeOff.reasons?.length) writeOffReasons.value = writeOff.reasons
    writeOffThreshold.value = writeOff.reviewThreshold
  }
})

watch(() => props.resetKey, () => {
  if (!props.visible) return
  resetForm(false)
  focusAmount()
})

/** 弹窗已经开着时换预填（定金选择器走这条路） */
watch(() => props.paymentPrefill?.key, () => {
  if (!props.visible) return
  if (applyPaymentPrefill()) focusAmount(true)
})

// Switching tabs resets the volatile fields but keeps date/remark/amount for convenience
function switchMode(m: DebtTxType) {
  if ((isFundingReminder.value || isLinkedCash.value) && m !== 'PAYMENT') return
  if (props.editingTx?.depositId && m !== 'PAYMENT') return
  if (currentMode.value === m) return
  if (isDepositDeduction.value) clearDeposit()
  depositEnabled.value = false
  selectSettle('keep')
  currentMode.value = m
}

function setDepositEnabled(enabled: boolean) {
  depositEnabled.value = enabled
  depositPickerErr.value = false
}

function clearDeposit() {
  if (props.editingTx?.depositId) return
  if (form.remark === `订单号：${form.depositOrderNo}`) form.remark = ''
  form.depositId = null
  form.depositOrderNo = ''
  form.expectedDepositVersion = null
  form.depositAmount = 0
  form.depositAvailable = 0
  form.amount = null
  form.method = paymentMethods.value[0] || ''
  amountErr.value = false
}

/** 页签只有记欠款 / 记收款；减免并进了收款，只在编辑一条减免时单独出现 */
const MODE_ORDER: DebtTxType[] = ['DEBT', 'PAYMENT']

function onModeTabKeydown(event: KeyboardEvent) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  const index = MODE_ORDER.indexOf(currentMode.value)
  const nextMode = event.key === 'Home' ? MODE_ORDER[0]
    : event.key === 'End' ? MODE_ORDER[MODE_ORDER.length - 1]
      : MODE_ORDER[(index + (event.key === 'ArrowRight' ? 1 : MODE_ORDER.length - 1)) % MODE_ORDER.length]
  switchMode(nextMode)
  nextTick(() => {
    document.querySelector<HTMLButtonElement>(`.tx-tab[data-mode="${nextMode}"]`)?.focus()
  })
}

function selectExpenseCategory(category: string) {
  form.expenseCategory = category
}

function selectWriteOffReason(reason: string) {
  form.writeOffReason = reason
  if (reason !== '其他') writeOffRemarkErr.value = false
}

function selectSettle(value: 'keep' | 'waive') {
  form.settle = value
  form.waiveAmount = null
  form.waiveTouched = false
  waiveErr.value = ''
  amountErr.value = false
}

function onWaiveInput(event: any) {
  const val = event?.value ?? event?.target?.value
  const num = val === undefined || val === null || val === '' ? null : Number(val)
  form.waiveAmount = num == null || isNaN(num) ? null : num
  form.waiveTouched = true
  waiveErr.value = ''
}

/* ── 收款：这次收完账本还剩多少、剩下的怎么处理（结余条） ── */
/** 记这笔之前账本还欠多少（分）；编辑时先把原来那笔撤掉 */
const paymentBaseCents = computed(() => {
  const cur = moneyToCents(props.ledger?.total ?? 0)
  const tx = props.editingTx
  if (!tx) return cur
  return tx.type === 'DEBT' ? cur - moneyToCents(tx.amount) : cur + moneyToCents(tx.amount)
})
const paidCents = computed(() => Math.max(0, moneyToCents(form.amount)))
/** 收完这笔还差多少（分）；负数 = 多收 */
const remainderCents = computed(() => paymentBaseCents.value - paidCents.value)
/** 还差的部分要一并减免：只在新建收款、确实还差钱时成立 */
const waiving = computed(() =>
  currentMode.value === 'PAYMENT' && !props.editingTx && form.settle === 'waive' && remainderCents.value > 0)
const waiveCents = computed(() => {
  if (!waiving.value) return 0
  return form.waiveTouched ? Math.max(0, moneyToCents(form.waiveAmount)) : remainderCents.value
})
/** 实收不填、只减免（坏账、整单折让）：存成一条减免 */
const onlyWaive = computed(() => waiving.value && paidCents.value <= 0)
const settleState = computed<'edit' | 'owing' | 'done' | 'credit'>(() => {
  if (props.editingTx) return 'edit'
  if (remainderCents.value < 0) return 'credit'
  if (remainderCents.value === 0 && paidCents.value > 0) return 'done'
  return 'owing'
})
/** 减免金额输入框没改过时显示的数：等于还差的 */
const waiveDisplay = computed(() =>
  form.waiveTouched ? form.waiveAmount : centsToMoney(Math.max(remainderCents.value, 0)))

const settleNote = computed(() => {
  if (settleState.value === 'edit') return '编辑一次只改这一条收款；要补减免，回账本新记一笔'
  if (settleState.value === 'done') return '没有剩下的钱要处理'
  if (settleState.value === 'credit') return '多收的钱留在账本上，显示为客户结余'
  return paidCents.value > 0
    ? `保存后账本还欠 ¥${formatYuan(remainderCents.value)}，下次收款再结`
    : '不收钱、只减免时，可直接填写减免金额和原因'
})

function formatYuan(cents: number) {
  return centsToMoney(Math.abs(cents)).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/** 编辑一条减免：保存后要不要复核，超过审核金额的要（0 = 每笔都要） */
const writeOffNeedsReview = computed(() =>
  writeOffThreshold.value != null && moneyToCents(form.amount) > moneyToCents(writeOffThreshold.value))

function selectPaymentMethod(method: string) {
  if (isDepositDeduction.value) return
  form.method = method
}

function onOptionRadioKeydown(event: KeyboardEvent, options: string[], current: string, select: (value: string) => void, selector: string) {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
  if (!options.length) return
  event.preventDefault()

  const lastIndex = options.length - 1
  const currentIndex = Math.max(0, options.indexOf(current))
  let nextIndex = currentIndex
  if (event.key === 'Home') nextIndex = 0
  else if (event.key === 'End') nextIndex = lastIndex
  else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') nextIndex = currentIndex <= 0 ? lastIndex : currentIndex - 1
  else nextIndex = currentIndex >= lastIndex ? 0 : currentIndex + 1

  select(options[nextIndex])
  nextTick(() => {
    document.querySelectorAll<HTMLButtonElement>(selector)[nextIndex]?.focus()
  })
}

const previewBalance = computed(() => {
  if (!props.ledger) return 0
  const amtCents = moneyToCents(form.amount)
  if (currentMode.value === 'DEBT') return centsToMoney(paymentBaseCents.value + amtCents)
  return centsToMoney(paymentBaseCents.value - amtCents - waiveCents.value)
})

const isLinkedCash = computed(() => props.editingTx?.sourceType === 'LINKED_DEBT_RECEIPT')

const previewDelta = computed(() => {
  const amt = Number(form.amount) || 0
  return currentMode.value === 'DEBT' ? amt : -(amt + centsToMoney(waiveCents.value))
})
/** 客户条右下角：收款带减免时写明各多少 */
const previewSplit = computed(() => {
  if (!waiving.value || waiveCents.value <= 0) return ''
  return paidCents.value > 0 ? `收 ${formatYuan(paidCents.value)} + 减 ${formatYuan(waiveCents.value)}` : '减免'
})

const currentTabKey = computed(() => {
  if (currentMode.value === 'PAYMENT') return 'payment'
  if (currentMode.value === 'WRITE_OFF') return 'writeoff'
  return form.debtType === 'expense' ? 'expense' : 'order'
})

const amountLabel = computed(() =>
  isDepositDeduction.value ? '本次抵扣' : currentMode.value === 'PAYMENT' ? '实收金额' : currentMode.value === 'WRITE_OFF' ? '减免金额' : '金额')
const remarkRequired = computed(() =>
  (currentMode.value === 'WRITE_OFF' || waiving.value) && form.writeOffReason === '其他')
const remarkPlaceholder = computed(() => {
  if (currentMode.value === 'WRITE_OFF' || onlyWaive.value) return '减免说明，如：工地停工协商核销、破损两片折让…'
  if (waiving.value) return '经手人 / 货品概要；收款和减免两条流水都记这条备注'
  return '经手人 / 货品概要...'
})

const formattedDateLabel = computed(() => {
  if (!form.date) return '选择日期'
  const today = new Date()
  const d = form.date
  const isToday = d.getFullYear() === today.getFullYear() &&
                  d.getMonth() === today.getMonth() &&
                  d.getDate() === today.getDate()

  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)
  const isYesterday = d.getFullYear() === yesterday.getFullYear() &&
                      d.getMonth() === yesterday.getMonth() &&
                      d.getDate() === yesterday.getDate()

  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  const dateStr = `${m}-${day}`

  if (isToday) return `${dateStr} (今天)`
  if (isYesterday) return `${dateStr} (昨天)`
  return dateStr
})



function toIsoDate(d: Date) {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

async function doSave(closeAfterSave: boolean) {
  if (!props.ledger || props.saving || orderVerifying.value) return
  depositPickerErr.value = currentMode.value === 'PAYMENT' && depositEnabled.value && !isDepositDeduction.value
  if (depositPickerErr.value) {
    nextTick(() => document.querySelector<HTMLButtonElement>('.dtx-deposit-pick')?.focus())
    return
  }
  const amt = Number(form.amount) || 0
  const mode = currentMode.value
  const amountCents = moneyToCents(amt)
  const writeOffLimit = Math.max(0, paymentBaseCents.value)
  const changingWriteOff = props.editingTx?.type !== 'WRITE_OFF' || moneyToCents(props.editingTx.amount) !== amountCents
  writeOffLimitError.value = mode === 'WRITE_OFF' && changingWriteOff && amountCents > writeOffLimit
    ? `减免不能超过账本还欠的 ¥${formatYuan(writeOffLimit)}`
    : ''
  amountErr.value = (mode === 'DEBT' && amt === 0)
    || (mode === 'WRITE_OFF' && amt <= 0)
    || (mode === 'PAYMENT' && amt <= 0 && !waiving.value)
    || Boolean(depositAmountError.value || writeOffLimitError.value)
  orderSeqErr.value = mode === 'DEBT' && form.debtType === 'order' && !form.orderSeq.trim()
  methodErr.value = mode === 'PAYMENT' && amt > 0 && !form.method && !props.activeReminderKey
  waiveErr.value = !waiving.value ? ''
    : waiveCents.value <= 0 ? '减免金额要大于 0；不减免可关闭减免开关'
      : waiveCents.value > remainderCents.value ? `减免不能超过还差的 ¥${formatYuan(remainderCents.value)}`
        : ''
  writeOffRemarkErr.value = remarkRequired.value && !form.remark.trim()

  if (amountErr.value) { nextTick(() => focusInput(amountInput)); return }
  if (waiveErr.value) { focusInput(waiveInput); return }
  if (writeOffRemarkErr.value) { focusInput(remarkInput); return }
  if (mode === 'DEBT' && form.debtType === 'order' && (orderSeqErr.value || orderSeqInvalid.value)) {
    focusInput(orderSeqInput)
    return
  }
  if (methodErr.value) return

  if (mode === 'DEBT' && form.debtType === 'order' && !isUnchangedEditingOrder.value) {
    orderVerifying.value = true
    let lookup: DebtSalesOrderLookup | null = null
    try {
      lookup = await runOrderLookup(false)
    } finally {
      orderVerifying.value = false
    }
    if (!props.visible || !props.ledger || props.saving) return
    if (!lookup || !lookup.found || !lookup.eligible || !lookup.order) {
      focusInput(orderSeqInput)
      return
    }
    if (amountCents !== moneyToCents(lookup.order.expectedDebtAmount)) {
      amountErr.value = true
      nextTick(() => focusInput(amountInput))
      return
    }
  }

  const base: CreateDebtTxDto = {
    ledgerId: props.ledger.id,
    type: mode,
    amount: amt,
    date: toIsoDate(form.date),
    remark: form.remark.trim() || undefined,
  }
  if (mode === 'DEBT') {
    if (form.debtType === 'order') base.orderNo = generatedOrderNo.value
    else base.orderNo = `[${form.expenseCategory}]`
  } else if (mode === 'WRITE_OFF') {
    base.writeOffReason = form.writeOffReason
  } else if (onlyWaive.value) {
    // 只减免、不收钱：就是一条减免
    base.type = 'WRITE_OFF'
    base.amount = centsToMoney(waiveCents.value)
    base.writeOffReason = form.writeOffReason
  } else {
    base.method = form.method
    if (form.depositOrderNo) base.depositOrderNo = form.depositOrderNo
    if (form.depositId != null) base.depositId = form.depositId
    if (form.expectedDepositVersion != null) base.expectedDepositVersion = form.expectedDepositVersion
    if (waiving.value) base.writeOff = { amount: centsToMoney(waiveCents.value), reason: form.writeOffReason }
  }
  emit('save', base, { closeAfterSave })
}

function onUpdateVisible(v: boolean) { if (!v) emit('close') }
</script>

<template>
  <Dialog :visible="visible" @update:visible="onUpdateVisible" modal
          :style="{ width: '490px', maxWidth: 'calc(100vw - 32px)' }" :draggable="false"
          :dismissable-mask="!saving" :close-on-escape="!saving" :closable="!saving"
          class="tx-dialog"
          :pt="{
            header: { class: 'dtx-hd' },
            content: { class: 'dtx-ct' },
            footer: { class: 'dtx-ft' },
          }">

    <!-- ── Header ── -->
    <template #header>
      <div class="dtx-header">
        <div class="dtx-header-text">
          <h2 class="dtx-title">流水管理</h2>
          <p class="dtx-subtitle">
            {{ editingTx ? '编辑当前流水记录' : (currentMode === 'DEBT' ? '为该账本登记一笔欠款' : currentMode === 'WRITE_OFF' ? '为该账本登记一笔减免（抹零 / 优惠 / 折让）' : '为该账本登记一笔收款') }}
          </p>
        </div>
      </div>
    </template>

    <!-- ── Context Info Bar ── -->
    <div v-if="ledger" class="dtx-ctx">
      <!-- Top Row: Customer Name (Left) & Current Debt (Right) -->
      <div class="dtx-ctx-top">
        <div class="dtx-ctx-left-top">
          <span class="dtx-ctx-cap">客户</span>
          <span class="dtx-ctx-name">{{ ledger.customer }}</span>
        </div>
        <div class="dtx-ctx-right-top">
          <span class="dtx-ctx-cap">{{ ledger.total < 0 ? '客户结余' : '当前待收' }}</span>
          <span class="dtx-ctx-debt" :class="ledger.total < 0 ? 'clr-credit' : (ledger.total === 0 ? 'clr-clear' : '')">
            ¥{{ Math.abs(ledger.total).toLocaleString() }}
          </span>
        </div>
      </div>

      <!-- Shared Horizontal Divider Line (100% aligned) -->
      <div class="dtx-ctx-divider"></div>

      <!-- Bottom Row: Address (Left) & Live calculation preview (Right) -->
      <div class="dtx-ctx-bottom">
        <div class="dtx-ctx-left-bottom">
          <FluentIcon name="location" :size="14" />
          <div class="dtx-ctx-addr-body">
            <span class="dtx-ctx-cap">送货地址</span>
            <span class="dtx-ctx-addr-val">{{ ledger.address }}</span>
          </div>
        </div>

        <div class="dtx-ctx-right-bottom">
          <!-- Live calculation preview -->
          <div v-if="previewDelta" class="dtx-calc">
            <div class="dtx-calc-row">
              <span class="dtx-calc-sign" :class="previewDelta >= 0 ? 'sign-debt' : 'sign-paid'">
                {{ previewDelta >= 0 ? '+' : '−' }}
              </span>
              <span>¥{{ Math.abs(previewDelta).toLocaleString() }}</span>
              <span v-if="previewSplit" class="dtx-calc-split">{{ previewSplit }}</span>
            </div>
            <div class="dtx-calc-result">
              <span class="dtx-calc-lbl">变动后:</span>
              <span class="dtx-calc-val" :class="previewBalance > 0 ? '' : (previewBalance < 0 ? 'clr-credit' : 'clr-clear')">
                {{ previewBalance < 0 ? '-' : '' }}¥{{ Math.abs(previewBalance).toLocaleString() }}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- ── Form Body ── -->
    <!-- 新建时能切页签、点「减免掉」：正文固定成最高那种的高度，内容少时备注框拉长补齐，弹窗不忽高忽低 -->
    <div class="dtx-body" :class="{ 'is-fixed': !editingTx }">
      <div v-if="pendingCommand" class="dtx-pending-banner" role="alert">
        <div class="dtx-pending-text">
          上次{{ pendingCommand.editingTxId != null ? '修改' : '登记' }}的{{ pendingCommandLabel }}（{{ pendingCommand.payload.date }} ¥{{ Number(pendingCommand.payload.amount).toLocaleString() }}）未收到服务器确认，可能已保存。为避免重复入账，请先重试确认结果。
        </div>
        <div class="dtx-pending-actions">
          <Button type="button" size="small" label="重试确认结果" :disabled="saving" @click="emit('retryPending')" />
          <Button type="button" size="small" severity="secondary" outlined label="核对账本并放弃"
                  :disabled="saving" @click="emit('discardPending')" />
        </div>
      </div>

      <div v-if="conflict" class="dtx-order-error" role="status">
        {{ conflict }}
        <Button v-if="editingTx" type="button" size="small" outlined label="核对最新记录"
                :disabled="saving" @click="emit('reloadConflict')" />
      </div>

      <!-- Segmented Tab Control -->
      <div class="dtx-seg-wrap">
        <div v-if="currentMode === 'WRITE_OFF'" class="dtx-seg is-single" role="tablist" aria-label="流水类型">
          <!-- 减免不是钱：不挂收款方式、不进每日流水，超过审核金额要复核 -->
          <button type="button" class="tx-tab dtx-seg-btn tab-writeoff active" data-mode="WRITE_OFF" role="tab" aria-selected="true">
            <FluentIcon name="tag" :size="16" class="dtx-tab-icon" />
            <span>减免</span>
          </button>
        </div>
        <div v-else class="dtx-seg" role="tablist" aria-label="流水类型">
          <button type="button" class="tx-tab dtx-seg-btn tab-debt" data-mode="DEBT" role="tab"
                  :aria-selected="currentMode === 'DEBT'"
                  :tabindex="currentMode === 'DEBT' ? 0 : -1"
                  :class="{ active: currentMode === 'DEBT' }"
                  :disabled="isFundingReminder || isLinkedCash || Boolean(editingTx?.depositId)"
                  @keydown="onModeTabKeydown"
                  @click="switchMode('DEBT')">
            <FluentIcon name="receipt" :size="16" class="dtx-tab-icon" />
            <span>记欠款</span>
          </button>
          <button type="button" class="tx-tab dtx-seg-btn tab-payment" data-mode="PAYMENT" role="tab"
                  :aria-selected="currentMode === 'PAYMENT'"
                  :tabindex="currentMode === 'PAYMENT' ? 0 : -1"
                  :class="{ active: currentMode === 'PAYMENT' }"
                  @keydown="onModeTabKeydown"
                  @click="switchMode('PAYMENT')">
            <FluentIcon name="money" :size="16" class="dtx-tab-icon" />
            <span>记收款</span>
          </button>
        </div>
      </div>

      <!-- Amount Input (Big) -->
      <div class="dtx-field dtx-amount-field">
        <div class="dtx-lbl-row">
          <div class="dtx-lbl-left">
            <label class="dtx-lbl">{{ amountLabel }}</label>
            <span v-if="onlyWaive" class="dtx-lbl-aside">只减免，不收钱</span>
          </div>
          <div v-if="currentMode === 'PAYMENT' && !isFundingReminder && (!editingTx || isDepositDeduction)" class="dtx-feature-toggle">
            <label for="dtx-deposit-enabled">定金分次抵扣</label>
            <ToggleSwitch :model-value="depositEnabled" input-id="dtx-deposit-enabled"
                          aria-controls="dtx-deposit-card"
                          @update:model-value="setDepositEnabled" />
          </div>
        </div>
        <div class="dtx-amount-wrap" :class="{ 'is-invalid': amountErr || Boolean(depositAmountError) }">
          <span class="dtx-amount-yen">¥</span>
          <InputNumber ref="amountInput" v-model="form.amount"
                       :min="currentMode !== 'DEBT' ? 0 : undefined" :max-fraction-digits="2"
                       :placeholder="onlyWaive ? '不收钱可以不填' : '输入金额'" mode="decimal" :use-grouping="false"
                       :show-buttons="false" class="dtx-amount-num"
                       :disabled="isFundingReminder"
                       :update-on-input="true"
                       @input="onAmountInput"
                       :pt="{ pcInputText: { root: {
                         autofocus: true,
                         'aria-invalid': amountErr,
                         'aria-describedby': writeOffLimitError ? 'dtx-write-off-limit-error' : undefined,
                       } } }"
                       @keydown.enter.prevent="focusNextTxInput('amount')" />
          <button v-if="currentMode === 'DEBT'" type="button" class="dtx-type-toggle"
                  @click="form.debtType = form.debtType === 'order' ? 'expense' : 'order'">
            <FluentIcon name="sync" :size="12" />
            <span>{{ form.debtType === 'order' ? '费用' : '单据号' }}</span>
          </button>
          <button v-if="currentMode === 'PAYMENT' && !isFundingReminder && (!editingTx || isDepositDeduction)"
                  type="button" class="dtx-deposit-btn" :class="{ 'is-active': isDepositDeduction }"
                  @click="emit('openDepositPicker')">
            <FluentIcon name="money" :size="12" />
            <span>定金</span>
          </button>
        </div>

        <small v-if="writeOffLimitError" id="dtx-write-off-limit-error" class="dtx-order-error">
          {{ writeOffLimitError }}
        </small>

        <!-- 右侧吸附式黄色信息框：单个信息框承载定金分次抵扣与减免，双开时合并展示并平滑向下展开 -->
        <div v-if="currentMode === 'PAYMENT' && (depositEnabled || (!editingTx && form.settle === 'waive'))"
             class="dtx-side-dock"
             :class="{ 'is-waive-only': !depositEnabled && form.settle === 'waive' }">
          <div class="dtx-subdialog" aria-live="polite">
            <!-- 分区 1：定金分次抵扣（无标题栏，超链接按钮） -->
            <Transition name="dtx-callout-expand">
              <div v-if="depositEnabled && !isFundingReminder" id="dtx-deposit-card" class="dtx-callout-sec">
                <div class="dtx-callout-sec-inner">
                  <div v-if="!isDepositDeduction" class="dtx-deposit-empty">
                    <span>选择一笔定金，填写本次抵扣金额</span>
                    <button type="button" class="dtx-deposit-pick dtx-link-btn" @click="emit('openDepositPicker')">选择定金</button>
                    <small v-if="depositPickerErr" class="dtx-feature-error">请先选择用于抵扣的定金</small>
                  </div>
                  <div v-else class="dtx-deposit-summary">
                    <div class="dtx-callout-row" role="group" aria-label="原定金信息">
                      <span class="dtx-deposit-source">
                        <span :title="form.depositOrderNo">定金 <b>{{ form.depositOrderNo || '定金记录' }}</b></span>
                        <span v-if="form.method" class="dtx-deposit-method">（{{ form.method }}）</span>
                      </span>
                      <span class="dtx-callout-links">
                        <button type="button" class="dtx-deposit-change dtx-link-btn" @click="emit('openDepositPicker')">更换定金</button>
                        <button v-if="!editingTx" type="button" class="dtx-link-btn is-muted" @click="clearDeposit">取消抵扣</button>
                      </span>
                    </div>

                    <div class="dtx-callout-row" role="group" aria-label="本次抵扣余额">
                      <span>
                        本次可用{{ editingSameDeposit ? '（含原抵扣）' : '' }}
                        <b class="dtx-callout-em">¥{{ formatYuan(depositAvailableCents) }}</b>
                      </span>
                      <span class="dtx-callout-links" role="group" aria-label="快捷填入抵扣金额">
                        <button v-if="paymentBaseCents > 0 && paymentBaseCents < depositAvailableCents"
                                type="button" class="dtx-link-btn"
                                :class="{ active: moneyToCents(form.amount) === paymentBaseCents }"
                                @click="form.amount = centsToMoney(paymentBaseCents); amountErr = false">
                          抵完欠款
                        </button>
                        <button type="button" class="dtx-link-btn"
                                :class="{ active: moneyToCents(form.amount) === depositAvailableCents }"
                                @click="form.amount = form.depositAvailable; amountErr = false">
                          使用全部余额
                        </button>
                      </span>
                    </div>

                    <div class="dtx-callout-row is-sub">
                      <span>原额 ¥{{ formatYuan(moneyToCents(form.depositAmount)) }} · 已抵 ¥{{ formatYuan(Math.max(0, depositUsedCents)) }}</span>
                      <span :class="{ 'dtx-callout-err': Boolean(depositAmountError) }">
                        {{ depositAmountError || (depositLeftCents === 0 ? '抵扣后定金池清零' : `抵扣后余 ¥${formatYuan(depositLeftCents)}`) }}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </Transition>

            <!-- 分区 2：减免（双开时合并在同一个黄色信息框内平滑向下展开） -->
            <Transition name="dtx-callout-expand">
              <div v-if="!editingTx && form.settle === 'waive'"
                   id="dtx-waive-card"
                   class="dtx-callout-sec"
                   :class="{ 'is-merged': depositEnabled }">
                <div class="dtx-callout-sec-inner dtx-settle">
                  <div class="dtx-callout-row">
                    <span class="dtx-settle-msg">
                      <template v-if="settleState === 'owing'">
                        {{ paidCents > 0 ? '还差' : '账本待收' }} <b>¥{{ formatYuan(remainderCents) }}</b> 没收
                      </template>
                      <template v-else-if="settleState === 'done'"><b>收齐了</b>，保存后账本清零</template>
                      <template v-else-if="settleState === 'credit'">多收 <b>¥{{ formatYuan(remainderCents) }}</b>，保存后形成客户结余</template>
                      <template v-else-if="previewBalance === 0">改完后账本<b>清零</b></template>
                      <template v-else-if="previewBalance < 0">改完后形成客户结余 <b>¥{{ Math.abs(previewBalance).toLocaleString() }}</b></template>
                      <template v-else>改完后账本还欠 <b>¥{{ previewBalance.toLocaleString() }}</b></template>
                    </span>
                  </div>
                  <div v-if="waiving" class="dtx-waive">
                    <div class="dtx-waive-row">
                      <label class="dtx-waive-lbl" for="dtx-waive-amount">减免金额</label>
                      <span class="dtx-waive-amt" :class="{ 'is-invalid': waiveErr || waiveCents > remainderCents }" title="默认等于还差的数，可以改小">
                        <span class="dtx-waive-yen">¥</span>
                        <InputNumber ref="waiveInput" :model-value="waiveDisplay" :min="0" :max-fraction-digits="2"
                                     mode="decimal" :use-grouping="false" :update-on-input="true"
                                     input-id="dtx-waive-amount" class="dtx-waive-num"
                                     @input="onWaiveInput"
                                     @keydown.enter.prevent="focusNextTxInput('waive')" />
                      </span>
                    </div>
                    <div class="dtx-waive-row">
                      <span class="dtx-waive-lbl">减免原因</span>
                      <span class="dtx-waive-reasons" role="radiogroup" aria-label="减免原因">
                        <button v-for="r in writeOffReasons" :key="r" type="button"
                                :class="['dtx-waive-reason', 'dtx-link-btn', { active: form.writeOffReason === r }]"
                                role="radio" :aria-checked="form.writeOffReason === r"
                                :tabindex="form.writeOffReason === r ? 0 : -1"
                                @keydown="onOptionRadioKeydown($event, writeOffReasons, r, selectWriteOffReason, '.dtx-waive-reason')"
                                @click="selectWriteOffReason(r)">
                          {{ r }}
                        </button>
                      </span>
                    </div>
                  </div>
                  <span v-else class="dtx-settle-note">{{ settleNote }}</span>
                </div>
              </div>
            </Transition>
          </div>
        </div>
      </div>

      <!-- Fixed-height 3-Panel Tab Container (Hidden Tab Headers) -->
      <div class="dtx-tab-container">
        <!-- 新旧面板同时淡入淡出：离开的那块绝对定位叠在上面，新面板立刻占位，录入区不会先塌再撑开 -->
        <Transition name="dtx-tab-fade">
          <!-- Panel 1: Order Builder (销售单号) -->
          <div v-if="currentTabKey === 'order'" key="tab-order" class="dtx-tab-panel">
            <label class="dtx-lbl">销售单号 <span class="dtx-req">*</span></label>
            <div class="dtx-order-builder">
              <div class="dtx-order-row">
                <span class="dtx-order-prefix" :class="orderPrefix === 'XSTHD' ? 'pfx-return' : 'pfx-out'">{{ orderPrefix }}</span>
                <DatePicker v-model="form.orderDate" date-format="yy-mm-dd" class="dtx-order-date" show-icon />
                <span class="dtx-order-seq-wrap" :class="{ locked: orderDateLocked }">
                  <InputText ref="orderSeqInput" v-model="form.orderSeq" placeholder="单号(自动补全)"
                             class="dtx-order-seq" :class="{ 'p-invalid': orderSeqInvalid || orderSeqErr || Boolean(orderLookupInvalidMessage) }"
                             @keydown.enter.prevent="focusNextTxInput('orderSeq')" />
                  <button type="button" class="dtx-lock-btn" :class="{ locked: orderDateLocked }"
                          :aria-pressed="orderDateLocked"
                          :aria-label="orderDateLocked ? '取消锁定销售单日期' : '锁定销售单日期'"
                          @click="toggleOrderDateLock">
                    <FluentIcon :name="orderDateLocked ? 'lock' : 'lock-open'" :size="12" />
                  </button>
                </span>
              </div>
              <div class="dtx-order-preview">
                <span class="dtx-order-preview-lbl">完整单号预览：</span>
                <span class="dtx-order-preview-val">{{ generatedOrderNo }}</span>
              </div>
              <small v-if="orderSeqInvalid" class="dtx-order-error">
                <FluentIcon name="warning" :size="12" />销售单号数字最多 4 位
              </small>
              <small v-else-if="orderSeqErr" class="dtx-order-error">
                <FluentIcon name="warning" :size="12" />请填写销售单号
              </small>
              <small v-else-if="orderLookupLoading" class="dtx-order-status is-checking">
                <FluentIcon name="sync" :size="12" />正在核对销售单…
              </small>
              <small v-else-if="orderLookupInvalidMessage" class="dtx-order-error">
                <FluentIcon name="warning" :size="12" />{{ orderLookupInvalidMessage }}
              </small>
              <small v-else-if="orderAmountMismatchError && matchedSalesOrder" class="dtx-order-error dtx-order-error-row">
                <span class="dtx-order-error-msg">
                  <FluentIcon name="warning" :size="12" />{{ orderAmountMismatchError }}
                </span>
                <button type="button" class="dtx-order-fill-btn" @click="applyMatchedSalesOrderAmount">
                  改为 ¥{{ formatYuan(moneyToCents(matchedSalesOrder.totalAmount)) }}
                </button>
              </small>
              <small v-else-if="matchedSalesOrder" class="dtx-order-status is-matched">
                <span class="dtx-order-matched-msg">
                  <FluentIcon name="checkmark-circle" :size="12" />
                  已匹配{{ matchedSalesOrder.docType === 'RETURN' ? '退货单' : '出库单' }} · {{ matchedSalesOrder.date }} · ¥{{ formatYuan(moneyToCents(matchedSalesOrder.totalAmount)) }}
                </span>
                <button
                  v-if="moneyToCents(form.amount) !== moneyToCents(matchedSalesOrder.expectedDebtAmount)"
                  type="button"
                  class="dtx-order-fill-btn"
                  @click="applyMatchedSalesOrderAmount"
                >填入单据金额</button>
              </small>
            </div>
          </div>

          <!-- Panel 2: Expense Categories (费用类目) -->
          <div v-else-if="currentTabKey === 'expense'" key="tab-expense" class="dtx-tab-panel">
            <label class="dtx-lbl">费用类目 <span class="dtx-req">*</span></label>
            <div class="dtx-pill-grid" role="radiogroup" aria-label="费用类目">
              <button v-for="c in expenseCategories" :key="c" type="button"
                      :class="['dtx-pill', 'expense-pill', { active: form.expenseCategory === c }]"
                      role="radio" :aria-checked="form.expenseCategory === c"
                      :tabindex="form.expenseCategory === c ? 0 : -1"
                      @keydown="onOptionRadioKeydown($event, expenseCategories, c, selectExpenseCategory, '.expense-pill')"
                      @click="selectExpenseCategory(c)">
                <span>{{ c }}</span>
                <FluentIcon name="dismiss" :size="10" class="dtx-pill-remove" role="button" tabindex="-1"
                   :aria-label="`删除类目 ${c}`" @click.stop="removeExpenseCategory(c)" />
              </button>
              <span v-if="addingExpenseCategory" class="dtx-add-inline">
                <InputText v-model="newExpenseCategory" placeholder="新类目" size="small"
                           @keydown.enter.prevent="saveExpenseCategory"
                           @keydown.esc.prevent="addingExpenseCategory = false" />
                <button type="button" class="dtx-add-confirm" @click="saveExpenseCategory">
                  <FluentIcon name="checkmark" :size="12" />
                </button>
              </span>
              <button v-else type="button" class="dtx-pill dtx-pill-add" @click="startAddExpenseCategory">
                <FluentIcon name="add" :size="12" />新增
              </button>
            </div>
          </div>

          <!-- Panel 4: Write-off reasons (减免原因) -->
          <div v-else-if="currentTabKey === 'writeoff'" key="tab-writeoff" class="dtx-tab-panel">
            <!-- 提示和标题同一行：放在原因下面会让这个标签页比别的高，切换时弹窗跟着跳 -->
            <div class="dtx-writeoff-lbl-row">
              <label class="dtx-lbl">减免原因 <span class="dtx-req">*</span></label>
              <small v-if="writeOffNeedsReview" class="dtx-writeoff-hint"
                     :title="`超过 ¥${writeOffThreshold!.toLocaleString()}，保存后要管理员在地址账本复核`">
                <FluentIcon name="info" :size="12" />
                <span>超过 ¥{{ writeOffThreshold!.toLocaleString() }}，保存后要管理员在地址账本复核</span>
              </small>
              <small v-else-if="writeOffThreshold != null" class="dtx-writeoff-hint is-muted"
                     :title="`减免不算收款、不进每日流水；单笔超过 ¥${writeOffThreshold.toLocaleString()} 要复核`">
                <span>减免不算收款、不进每日流水；单笔超过 ¥{{ writeOffThreshold.toLocaleString() }} 要复核</span>
              </small>
            </div>
            <div class="dtx-pill-grid is-writeoff-grid" role="radiogroup" aria-label="减免原因">
              <button v-for="r in writeOffReasons" :key="r" type="button"
                      :class="['dtx-pill', 'writeoff-pill', 'is-writeoff', { active: form.writeOffReason === r }]"
                      role="radio" :aria-checked="form.writeOffReason === r"
                      :tabindex="form.writeOffReason === r ? 0 : -1"
                      @keydown="onOptionRadioKeydown($event, writeOffReasons, r, selectWriteOffReason, '.writeoff-pill')"
                      @click="selectWriteOffReason(r)">
                {{ r }}
              </button>
            </div>
          </div>

          <!-- Panel 3: Payment Methods (收款方式)：右上角挂「减免」开关，展开内容在右侧副弹窗 -->
          <div v-else-if="currentTabKey === 'payment'" key="tab-payment" class="dtx-tab-panel is-payment">
            <div class="dtx-field">
              <div class="dtx-lbl-row">
                <label class="dtx-lbl">
                  {{ isDepositDeduction ? '原定金收款方式' : '收款方式（可以在系统设置中管理）' }}
                  <span v-if="onlyWaive" class="dtx-lbl-hint">只减免不用选</span>
                  <span v-else class="dtx-req">*</span>
                </label>
                <div v-if="!editingTx" class="dtx-feature-toggle">
                  <label for="dtx-waive-enabled">减免</label>
                  <ToggleSwitch :model-value="form.settle === 'waive'" input-id="dtx-waive-enabled"
                                aria-controls="dtx-waive-card"
                                :disabled="remainderCents <= 0 && form.settle !== 'waive'"
                                @update:model-value="selectSettle($event ? 'waive' : 'keep')" />
                </div>
              </div>
              <div class="dtx-pill-grid" role="radiogroup" aria-label="收款方式">
                <button v-for="m in paymentMethods" :key="m" type="button"
                        :class="['dtx-pill', 'payment-pill', { active: form.method === m && !onlyWaive }]"
                        role="radio" :aria-checked="form.method === m && !onlyWaive"
                        :tabindex="form.method === m ? 0 : -1"
                        :disabled="isDepositDeduction || onlyWaive || Boolean(activeReminderKey)"
                        @keydown="!activeReminderKey && onOptionRadioKeydown($event, paymentMethods, m, selectPaymentMethod, '.payment-pill')"
                        @click="selectPaymentMethod(m)">
                  {{ m }}
                </button>
                <span v-if="!paymentMethods.length" class="dtx-pill-empty">未配置付款方式，请前往系统设置添加</span>
              </div>
              <small v-if="methodErr" class="dtx-order-error">
                <FluentIcon name="warning" :size="12" />请选择收款方式
              </small>
            </div>
          </div>
        </Transition>
      </div>

      <!-- Remarks -->
      <div class="dtx-field dtx-remark-field">
        <label class="dtx-lbl">
          备注
          <span v-if="remarkRequired" class="dtx-req">*</span>
          <span v-else class="dtx-lbl-hint">(选填)</span>
        </label>
        <Textarea ref="remarkInput" v-model="form.remark"
                  :placeholder="remarkPlaceholder" :readonly="Boolean(activeReminderKey)" rows="1"
                  :auto-resize="Boolean(editingTx)" class="dtx-full dtx-remark" :class="{ 'p-invalid': writeOffRemarkErr }"
                  @keydown.enter.prevent="focusNextTxInput('remark')" />
        <small v-if="writeOffRemarkErr" class="dtx-order-error">
          <FluentIcon name="warning" :size="12" />减免原因选「其他」时请写明说明
        </small>
      </div>
    </div>

    <!-- ── Footer ── -->
    <template #footer>
      <div class="dtx-ft-left">
        <div class="dtx-ft-date" title="点击修改记账日期">
          <FluentIcon name="calendar" :size="14" />
          <span class="dtx-ft-date-val">{{ formattedDateLabel }}</span>
          <DatePicker v-if="!activeReminderKey" v-model="form.date" date-format="yy-mm-dd" class="dtx-ft-datepicker" />
        </div>
      </div>
      <div class="dtx-ft-actions" :aria-busy="saving">
        <button type="button" class="dtx-btn-cancel" :disabled="saving" @click="emit('close')">取消</button>
        <Button size="small" v-if="!editingTx" label="保存并继续"
                severity="secondary" outlined
                class="dtx-btn-continue" :disabled="saving || orderVerifying || Boolean(conflict) || Boolean(pendingCommand)" @click="doSave(false)">
          <FluentIcon name="copy" :size="14" />
          <span>保存并继续</span>
        </Button>
        <button type="button" class="dtx-btn-save" :disabled="saving || orderVerifying || Boolean(conflict) || Boolean(pendingCommand)" @click="doSave(true)">
          <FluentIcon name="save" :size="14" />
          {{ saving ? '保存中…' : orderVerifying ? '核对单号…' : editingTx ? '保存修改' : '保存并关闭' }}
        </button>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
/* ── Label 行右侧内联 Switch 开关与右侧吸附式副弹窗（定金分次抵扣 / 减免） ── */
.dtx-amount-field {
  position: relative;
}

.dtx-lbl-left {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.dtx-feature-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
  margin-left: auto;
}

.dtx-feature-toggle label {
  color: var(--fui-text-2);
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  line-height: 16px;
  cursor: pointer;
  user-select: none;
}

/* 右侧吸附式黄色信息框容器：
   · 默认 top: 0 与「实收金额 / 定金分次抵扣」Switch 行平齐；
   · 仅开启减免时（.is-waive-only），top: 88px 与下方「收款方式 / 减免」Switch 行平齐；
   · 两个开关同时开启时，合并在同一个 .dtx-subdialog 内，新开启的一块通过 grid-template-rows (0fr -> 1fr) 缓缓向下展开。 */
.dtx-side-dock {
  position: absolute;
  top: 0;
  left: calc(100% + 32px);
  z-index: var(--fui-z-popover);
  width: 348px;
  transition: top 0.24s cubic-bezier(0.16, 1, 0.3, 1);
}

.dtx-side-dock.is-waive-only {
  top: 88px;
}

.dtx-subdialog {
  position: relative;
  width: 100%;
  box-sizing: border-box;
  padding: 10px 12px;
  border: 1px solid var(--fui-warning-stroke);
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-warning-bg);
  box-shadow: var(--fui-shadow-flyout);
  color: var(--fui-text-2);
  font-size: var(--fui-fs-sm);
  font-variant-numeric: tabular-nums;
}

/* 左上角指向主弹窗的尖角 */
.dtx-subdialog::before {
  content: '';
  position: absolute;
  top: 8px;
  left: -5px;
  width: 8px;
  height: 8px;
  background-color: var(--fui-warning-bg);
  border-left: 1px solid var(--fui-warning-stroke);
  border-bottom: 1px solid var(--fui-warning-stroke);
  transform: rotate(45deg);
}

/* 合并信息框内的可展开分区（0fr -> 1fr 平滑高度过渡） */
.dtx-callout-sec {
  display: grid;
  grid-template-rows: 1fr;
  transition:
    margin-top 0.24s cubic-bezier(0.16, 1, 0.3, 1),
    padding-top 0.24s cubic-bezier(0.16, 1, 0.3, 1),
    border-color 0.24s ease;
}

.dtx-callout-sec.is-merged {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px dashed var(--fui-warning-stroke);
}

.dtx-callout-sec-inner {
  overflow: hidden;
  min-height: 0;
}

.dtx-callout-expand-enter-active,
.dtx-callout-expand-leave-active {
  transition:
    grid-template-rows 0.24s cubic-bezier(0.16, 1, 0.3, 1),
    opacity 0.2s ease,
    margin-top 0.24s cubic-bezier(0.16, 1, 0.3, 1),
    padding-top 0.24s cubic-bezier(0.16, 1, 0.3, 1),
    border-top-width 0.24s cubic-bezier(0.16, 1, 0.3, 1),
    border-color 0.2s ease;
}

/* 与 .dtx-callout-sec.is-merged 保持相同优先级，避免收起后残留 17px 再突然消失。 */
.dtx-callout-sec.dtx-callout-expand-enter-from,
.dtx-callout-sec.dtx-callout-expand-leave-to {
  grid-template-rows: 0fr;
  opacity: 0;
  margin-top: 0;
  padding-top: 0;
  border-top-width: 0;
  border-top-color: transparent;
}

.dtx-deposit-empty {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  color: var(--fui-text-2);
  font-size: var(--fui-fs-sm);
}

.dtx-feature-error {
  flex-basis: 100%;
  color: var(--fui-danger-fg);
  font-size: var(--fui-fs-xs);
}

/* ── 黄色信息框通用行与超链接按钮 ── */
.dtx-deposit-summary {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-variant-numeric: tabular-nums;
}

.dtx-callout-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
  line-height: 1.4;
}

.dtx-callout-row.is-sub {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.dtx-deposit-source {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dtx-deposit-source b {
  font-weight: 600;
  font-family: var(--fui-font-number);
  color: var(--fui-text-1);
}

.dtx-deposit-method {
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
}

.dtx-callout-em {
  color: var(--fui-text-1);
  font-weight: 600;
  font-family: var(--fui-font-number);
}

.dtx-callout-err {
  color: var(--fui-danger-fg);
  font-weight: 500;
}

.dtx-callout-links {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.dtx-link-btn {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--fui-brand);
  font-family: inherit;
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
  white-space: nowrap;
}

.dtx-link-btn:hover,
.dtx-link-btn.active {
  color: var(--fui-brand-hover);
  font-weight: 600;
}

.dtx-link-btn.is-muted {
  color: var(--fui-text-3);
}

.dtx-link-btn.is-muted:hover {
  color: var(--fui-danger-fg);
}

.dtx-link-btn:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: 2px;
  border-radius: var(--fui-radius-sm);
}
/* ═══════════════════════════════════════════════════
   FLUENT 2 DEBT TRANSACTION MODAL SPECIFICATION STYLES
═══════════════════════════════════════════════════ */

/* ── 1. Dialog Container Overrides (portal-rendered) ── */
:global(.tx-dialog) {
  border-radius: var(--fui-radius-lg, 8px);
  overflow: visible;
  box-shadow: var(--fui-shadow-dialog, 0 0 8px rgba(0, 0, 0, 0.12), 0 16px 32px rgba(0, 0, 0, 0.16));
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
  font-family: var(--fui-font-base, "Segoe UI", -apple-system, BlinkMacSystemFont, "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif);
}

:global(.dtx-hd) {
  padding: 16px 24px 12px !important;
  border-bottom: none;
  border-top-left-radius: var(--fui-radius-lg);
  border-top-right-radius: var(--fui-radius-lg);
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
}

:global(.dtx-hd .p-dialog-header-actions) {
  position: absolute;
  right: 14px;
  top: 14px;
}

:global(.dtx-hd .p-dialog-header-actions .p-button) {
  width: 32px;
  height: 32px;
  border: 1px solid transparent;
  border-radius: var(--fui-radius-md, 4px);
  background: transparent;
  color: var(--fui-text-3, #616161);
  box-shadow: none;
  outline: none;
  transition: background-color 0.12s ease, color 0.12s ease;
}

:global(.dtx-hd .p-dialog-header-actions .p-button:hover) {
  background-color: var(--fui-neutral-hover, rgba(0, 0, 0, 0.04)) !important;
  color: var(--fui-text-1, #242424) !important;
}

:global(.tx-dialog .p-dialog-content),
:global(.dtx-ct) {
  padding: 0;
  margin: 0;
  width: 100%;
  overflow: visible;
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
}

:global(.dtx-ft) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 24px !important;
  border-top: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-bottom-left-radius: var(--fui-radius-lg);
  border-bottom-right-radius: var(--fui-radius-lg);
  background-color: var(--fui-neutral-bg-2, #FAFAFA);
}

/* ── 2. Header ── */
.dtx-header {
  width: 100%;
}

.dtx-title {
  font-size: var(--fui-fs-lg);
  line-height: 22px;
  font-weight: 600;
  color: var(--fui-text-1, #242424);
  margin: 0;
  letter-spacing: -0.2px;
}

.dtx-subtitle {
  margin: 2px 0 0;
  font-size: var(--fui-fs-sm);
  line-height: 16px;
  color: var(--fui-text-3, #616161);
}

/* ── 3. Context Info Bar (Edge-to-Edge & Fixed Stable Height) ── */
.dtx-ctx {
  width: 100%;
  box-sizing: border-box;
  margin: 0;
  background-color: var(--fui-neutral-bg-2, #FAFAFA);
  padding: 10px 24px;
  border-top: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-bottom: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-left: none;
  border-right: none;
}

.dtx-ctx-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  height: 38px;
  min-height: 38px;
  max-height: 38px;
}

.dtx-ctx-left-top {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}

.dtx-ctx-right-top {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
  flex-shrink: 0;
}

.dtx-ctx-cap {
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  color: var(--fui-text-3, #616161);
  line-height: 1.2;
}

.dtx-ctx-name {
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-text-1, #242424);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  line-height: 22px;
}

.dtx-ctx-debt {
  font-size: var(--fui-fs-xl);
  font-weight: 600;
  color: var(--fui-danger-fg, #BC1010);
  font-family: var(--fui-font-number, "Segoe UI", sans-serif);
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
}

.dtx-ctx-divider {
  height: 1px;
  background-color: var(--fui-stroke-2, #E0E0E0);
  margin: 6px 0;
}

.dtx-ctx-bottom {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  height: 38px;
  min-height: 38px;
  max-height: 38px;
  overflow: hidden;
}

.dtx-ctx-left-bottom {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: var(--fui-fs-base);
  color: var(--fui-text-1, #242424);
  flex: 1;
  min-width: 0;
  height: 100%;
}

.dtx-ctx-left-bottom i {
  font-size: var(--fui-fs-lg);
  color: var(--fui-text-3, #616161);
  flex-shrink: 0;
}

.dtx-ctx-addr-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.dtx-ctx-addr-val {
  font-size: var(--fui-fs-base);
  font-weight: 600;
  color: var(--fui-text-1, #242424);
  line-height: 1.3;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dtx-ctx-right-bottom {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  justify-content: center;
  flex-shrink: 0;
  height: 38px;
  min-height: 38px;
  max-height: 38px;
}

.dtx-calc {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  justify-content: center;
  height: 100%;
}

.dtx-calc-row {
  font-size: var(--fui-fs-xs);
  line-height: 14px;
  font-family: var(--fui-font-number, "Segoe UI", sans-serif);
  font-variant-numeric: tabular-nums;
  color: var(--fui-text-2, #424242);
  display: flex;
  align-items: center;
  gap: 2px;
}

.dtx-calc-sign {
  font-size: var(--fui-fs-xs);
  font-weight: 600;
}

.dtx-calc-sign.sign-debt { color: var(--fui-danger-fg, #BC1010); }
.dtx-calc-sign.sign-paid { color: var(--fui-success-fg, #0E700E); }

.dtx-calc-result {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-top: 2px;
  font-size: var(--fui-fs-base);
  line-height: 18px;
  font-weight: 600;
  font-family: var(--fui-font-number, "Segoe UI", sans-serif);
  font-variant-numeric: tabular-nums;
}

.dtx-calc-lbl {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3, #616161);
  font-weight: 400;
}

.dtx-calc-val {
  color: var(--fui-brand, #0F6CBD);
  font-weight: 600;
}

/* ── 4. Form Body ── */
.dtx-body {
  width: 100%;
  box-sizing: border-box;
  padding: 16px 24px 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* 固定主弹窗与中部页签区高度：【记欠款】【记收款】来回切换时弹窗高度与下方备注框位置保持恒定 */
.dtx-body.is-fixed {
  min-height: 400px;
}

.dtx-body.is-fixed :deep(.dtx-remark) {
  resize: none;
}

.dtx-tab-container {
  position: relative;
  min-height: 102px;
}

.dtx-tab-panel {
  width: 100%;
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  gap: 6px;
}

.dtx-tab-panel > .dtx-lbl {
  display: inline-flex;
  align-items: center;
  min-height: 24px;
}

.dtx-tab-panel.is-payment {
  gap: 12px;
}

.dtx-tab-fade-enter-active {
  transition: opacity 0.14s ease-out, transform 0.14s ease-out;
}

.dtx-tab-fade-leave-active {
  position: absolute;
  top: 0;
  left: 0;
  pointer-events: none;
  transition: opacity 0.08s ease-in;
}

.dtx-tab-fade-enter-from {
  opacity: 0;
  transform: translateY(4px);
}

.dtx-tab-fade-leave-to {
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .dtx-tab-fade-enter-active,
  .dtx-tab-fade-leave-active {
    transition: none;
  }
}

/* ── 5. Segmented Tab Control (Fluent 2 §4.9) ── */
.dtx-seg-wrap {
  background-color: var(--fui-neutral-bg-4, #F0F0F0);
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  padding: 2px;
  border-radius: var(--fui-radius-md, 4px);
}

.dtx-seg {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px;
  position: relative;
}

.dtx-seg-btn {
  position: relative;
  z-index: 1;
  background: transparent;
  border: 1px solid transparent;
  border-radius: var(--fui-radius-sm, 2px);
  height: 32px;
  padding: 0 12px;
  font-family: inherit;
  font-size: var(--fui-fs-base);
  font-weight: 500;
  color: var(--fui-text-2, #424242);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  transition: background-color 0.12s ease, color 0.12s ease, border-color 0.12s ease;
}

.dtx-tab-icon {
  font-size: var(--fui-fs-lg);
}

/* 减免原因固定 5 个，一行排下 */
.dtx-pill-grid.is-writeoff-grid {
  grid-template-columns: repeat(5, minmax(0, 1fr));
}

.dtx-seg.is-single {
  grid-template-columns: 1fr;
}

.dtx-pill.is-writeoff:hover:not(.active):not(:disabled) {
  border-color: var(--fui-warning-fg);
  background-color: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
}

.dtx-pill.is-writeoff.active {
  border-color: var(--fui-warning-fg);
  background-color: var(--fui-warning-fg);
}

.dtx-seg-btn:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

/* ── 记欠款 (DEBT - Fluent 2 Danger Red Theme) ── */
.dtx-seg-btn[data-mode="DEBT"]:hover:not(.active):not(:disabled),
.dtx-seg-btn.tab-debt:hover:not(.active):not(:disabled) {
  background-color: var(--fui-danger-bg, #FDF3F4);
  color: var(--fui-danger-fg, #BC1010);
}

.dtx-seg-btn[data-mode="DEBT"].active,
.dtx-seg-btn.tab-debt.active {
  background-color: var(--fui-danger-fg, #BC1010);
  color: var(--fui-on-brand);
  border-color: var(--fui-danger-fg, #BC1010);
  box-shadow: var(--fui-shadow-card, 0 0 2px rgba(0, 0, 0, 0.12), 0 1px 2px rgba(0, 0, 0, 0.14));
  font-weight: 600;
}

.dtx-seg-btn[data-mode="DEBT"].active .dtx-tab-icon,
.dtx-seg-btn.tab-debt.active .dtx-tab-icon {
  color: var(--fui-on-brand);
}

/* ── 记收款 (PAYMENT / PAID - Fluent 2 Success Green Theme) ── */
.dtx-seg-btn[data-mode="PAYMENT"]:hover:not(.active):not(:disabled),
.dtx-seg-btn[data-mode="PAID"]:hover:not(.active):not(:disabled),
.dtx-seg-btn.tab-payment:hover:not(.active):not(:disabled) {
  background-color: var(--fui-success-bg, #DFF6DD);
  color: var(--fui-success-fg, #0E700E);
}

.dtx-seg-btn[data-mode="PAYMENT"].active,
.dtx-seg-btn[data-mode="PAID"].active,
.dtx-seg-btn.tab-payment.active {
  background-color: var(--fui-success-fg, #0E700E);
  color: var(--fui-on-brand);
  border-color: var(--fui-success-fg, #0E700E);
  box-shadow: var(--fui-shadow-card, 0 0 2px rgba(0, 0, 0, 0.12), 0 1px 2px rgba(0, 0, 0, 0.14));
  font-weight: 600;
}

.dtx-seg-btn[data-mode="PAYMENT"].active .dtx-tab-icon,
.dtx-seg-btn[data-mode="PAID"].active .dtx-tab-icon,
.dtx-seg-btn.tab-payment.active .dtx-tab-icon {
  color: var(--fui-on-brand);
}

/* ── 记减免 (WRITE_OFF - 警示琥珀：不是钱，和收款的绿区分开) ── */
.dtx-seg-btn.tab-writeoff:hover:not(.active):not(:disabled) {
  background-color: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
}

.dtx-seg-btn.tab-writeoff.active {
  background-color: var(--fui-warning-fg);
  color: var(--fui-on-brand);
  border-color: var(--fui-warning-fg);
  font-weight: 600;
}

.dtx-seg-btn.tab-writeoff.active .dtx-tab-icon {
  color: var(--fui-on-brand);
}

/* 标题和提示同一行，提示过长时省略、不换行 —— 换行一样会把弹窗撑高 */
.dtx-writeoff-lbl-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.dtx-writeoff-lbl-row .dtx-lbl { flex-shrink: 0; }

.dtx-writeoff-hint {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  overflow: hidden;
  color: var(--fui-warning-fg);
  font-size: var(--fui-fs-xs);
  white-space: nowrap;
}

.dtx-writeoff-hint > i { flex-shrink: 0; }

.dtx-writeoff-hint > span {
  overflow: hidden;
  text-overflow: ellipsis;
}

.dtx-writeoff-hint.is-muted { color: var(--fui-text-3); }

/* ── 6. Big Amount Input (Taller Height & Clear Prominence) ── */
.dtx-amount-wrap {
  display: flex;
  align-items: stretch;
  overflow: hidden;
  height: 48px;
  border: 1px solid var(--fui-stroke-1, #D1D1D1);
  border-radius: var(--fui-radius-md, 4px);
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
  transition: border-color 0.12s ease;
}

.dtx-amount-wrap:hover {
  border-color: var(--fui-text-3, #616161);
}

.dtx-amount-wrap:focus-within {
  border-color: var(--fui-brand, #0F6CBD);
  box-shadow: 0 0 0 1px var(--fui-brand, #0F6CBD) !important;
  outline: none;
}

.dtx-amount-wrap.is-invalid {
  border-color: var(--fui-danger-fg, #BC1010) !important;
}

.dtx-amount-yen {
  display: flex;
  align-items: center;
  padding-left: 12px;
  font-size: var(--fui-fs-xl);
  font-weight: 600;
  color: var(--fui-text-3, #616161);
  pointer-events: none;
  user-select: none;
}

/* InputNumber 需要完全融入 .dtx-amount-wrap（外层已负责边框/圆角/焦点环） */
:deep(.dtx-amount-num) {
  flex: 1;
  min-width: 0;
  height: 100%;
}

:deep(.dtx-amount-num .p-inputtext),
:deep(.dtx-amount-num .p-inputnumber-input),
:deep(.dtx-amount-num .p-inputnumber-input:hover),
:deep(.dtx-amount-num .p-inputnumber-input:focus),
:deep(.dtx-amount-num .p-inputnumber-input:focus-visible),
:deep(.dtx-amount-num .p-inputtext:hover),
:deep(.dtx-amount-num .p-inputtext:focus),
:deep(.dtx-amount-num .p-inputtext:focus-visible) {
  width: 100%;
  border: 0;
  border-radius: 0;
  box-shadow: none;
  outline: none;
  background: transparent;
  font-size: var(--fui-fs-display);
  font-weight: 600;
  font-family: var(--fui-font-number, "Segoe UI", sans-serif);
  color: var(--fui-text-1, #242424);
  padding: 0 10px;
  height: 100%;
  line-height: 48px;
  font-variant-numeric: tabular-nums;
}

:deep(.dtx-amount-num .p-inputtext::placeholder) {
  color: var(--fui-text-disabled, #A6A6A6) !important;
  font-size: var(--fui-fs-lg) !important;
  font-weight: 400 !important;
}

:deep(.dtx-amount-num .p-inputtext:disabled) {
  opacity: 1;
  -webkit-text-fill-color: var(--fui-text-1, #242424);
}

.dtx-type-toggle {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 104px;
  flex-shrink: 0;
  padding: 0 12px;
  background-color: var(--fui-neutral-bg-2, #FAFAFA);
  border: none;
  border-left: 1px solid var(--fui-stroke-2, #E0E0E0);
  color: var(--fui-brand, #0F6CBD);
  font-family: inherit;
  font-size: var(--fui-fs-base);
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.12s ease;
}

.dtx-type-toggle:hover {
  background-color: var(--fui-brand-subtle, #EBF3FC);
}

.dtx-type-toggle i {
  font-size: var(--fui-fs-lg);
}

.dtx-deposit-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 104px;
  flex-shrink: 0;
  padding: 0 12px;
  background-color: var(--fui-neutral-bg-2);
  border: none;
  border-left: 1px solid var(--fui-stroke-2);
  color: var(--fui-brand);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.dtx-deposit-btn.is-active {
  color: var(--fui-text-2);
  font-weight: 500;
}

.dtx-deposit-btn:hover {
  background-color: var(--fui-brand-subtle);
  color: var(--fui-brand);
}

.dtx-deposit-btn i {
  font-size: var(--fui-fs-lg);
}

/* ── 7. Fields ── */
.dtx-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.dtx-lbl-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 24px;
  min-height: 24px;
}

.dtx-lbl {
  font-size: var(--fui-fs-sm);
  line-height: 16px;
  font-weight: 600;
  color: var(--fui-text-2, #424242);
}

.dtx-lbl-aside {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3, #616161);
}

/* ── 减免黄色信息框（与定金分次抵扣共用 .dtx-subdialog 外壳，吸附在主弹窗右侧） ── */
.dtx-settle {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.dtx-settle-msg {
  flex: 1;
  min-width: 0;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dtx-settle-msg b {
  font-weight: 600;
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
  color: var(--fui-text-1);
}

.dtx-settle-note {
  font-size: var(--fui-fs-xs);
  line-height: 1.4;
  color: var(--fui-text-3);
}

.dtx-waive {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.dtx-waive-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 24px;
  min-width: 0;
}

.dtx-waive-lbl {
  flex-shrink: 0;
  width: 52px;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.dtx-waive-amt {
  display: flex;
  align-items: center;
  flex-shrink: 0;
  width: 108px;
  height: 24px;
  padding: 0 6px;
  border: 1px solid var(--fui-warning-stroke);
  border-radius: var(--fui-radius-sm);
  background-color: var(--fui-neutral-bg-1);
  box-sizing: border-box;
  transition: border-color 0.12s ease;
}

.dtx-waive-amt:focus-within { border-color: var(--fui-stroke-focus-1); }
.dtx-waive-amt.is-invalid { border-color: var(--fui-danger-fg); }

.dtx-waive-yen {
  margin-right: 4px;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

:deep(.dtx-waive-num) {
  flex: 1;
  min-width: 0;
  height: 100%;
}

:deep(.dtx-waive-num .p-inputtext),
:deep(.dtx-waive-num .p-inputtext:hover),
:deep(.dtx-waive-num .p-inputtext:focus) {
  width: 100%;
  height: 100%;
  padding: 0;
  border: 0;
  border-radius: 0;
  box-shadow: none;
  outline: none;
  background: transparent;
  text-align: right;
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  color: var(--fui-text-1);
}

.dtx-waive-reasons {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

/* 减免原因超链接样式：未选中低饱和，选中加粗带下划线 */
.dtx-waive-reason.dtx-link-btn {
  color: var(--fui-text-2);
  text-decoration: none;
}

.dtx-waive-reason.dtx-link-btn:hover {
  color: var(--fui-brand);
  text-decoration: underline;
}

.dtx-waive-reason.dtx-link-btn.active {
  color: var(--fui-brand);
  font-weight: 600;
  text-decoration: underline;
}

.dtx-calc-split {
  margin-left: 4px;
  color: var(--fui-text-3);
}

.dtx-req {
  color: var(--fui-danger-fg, #BC1010);
  margin-left: 2px;
  font-weight: 600;
}

.dtx-lbl-hint {
  color: var(--fui-text-3, #616161);
  font-weight: 400;
  font-size: var(--fui-fs-xs);
}

.dtx-full {
  width: 100%;
}

/* ── 8. Sales Order Builder (Resolved Unified Focus Ring) ── */
.dtx-order-builder {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--fui-stroke-1, #D1D1D1);
  border-radius: var(--fui-radius-md, 4px);
  overflow: hidden;
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
  transition: border-color 0.12s ease;
}

.dtx-order-builder:hover {
  border-color: var(--fui-text-3, #616161);
}

.dtx-order-builder:focus-within {
  border-color: var(--fui-brand, #0F6CBD);
  box-shadow: 0 0 0 1px var(--fui-brand, #0F6CBD) !important;
  outline: none;
}

.dtx-order-row {
  display: grid;
  grid-template-columns: 68px 165px minmax(0, 1fr);
  align-items: stretch;
  min-width: 0;
  height: 34px;
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
}

.dtx-order-prefix {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--fui-on-brand);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  font-family: var(--fui-font-number, "Segoe UI", sans-serif);
  letter-spacing: 0.5px;
}

.dtx-order-prefix.pfx-out {
  background-color: var(--fui-brand, #0F6CBD);
}

.dtx-order-prefix.pfx-return {
  background-color: var(--fui-warning-fg, #835B00);
}

.dtx-order-date {
  width: 165px;
  min-width: 0;
  height: 100%;
}

/* DatePicker / InputText 需要完全融入 .dtx-order-builder 的复合边框 */
:deep(.dtx-order-date),
:deep(.dtx-order-date .p-inputtext),
:deep(.dtx-order-date .p-inputtext:hover),
:deep(.dtx-order-date .p-inputtext:focus),
:deep(.dtx-order-date .p-inputtext:focus-visible),
:deep(.dtx-order-date .p-datepicker-dropdown),
:deep(.dtx-order-seq-wrap),
:deep(.dtx-order-seq),
:deep(.dtx-order-seq:hover),
:deep(.dtx-order-seq:focus),
:deep(.dtx-order-seq:focus-visible) {
  height: 100%;
  border: 0 !important;
  border-radius: 0;
  box-shadow: none;
  outline: none;
  background: transparent !important;
}

:deep(.dtx-order-date .p-inputtext) {
  font-size: var(--fui-fs-base);
  font-weight: 400;
  font-family: var(--fui-font-number, "Segoe UI", sans-serif);
  font-variant-numeric: tabular-nums;
  color: var(--fui-text-1, #242424);
  padding: 0 8px;
}

:deep(.dtx-order-date .p-datepicker-dropdown) {
  width: 32px;
  border-right: 1px solid var(--fui-stroke-2, #E0E0E0) !important;
  color: var(--fui-text-3, #616161) !important;
}

.dtx-order-seq-wrap {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 34px;
  min-width: 0;
  height: 100%;
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
}

.dtx-order-seq-wrap.locked {
  background-color: var(--fui-warning-bg, #FFF4CE);
}

.dtx-order-seq-wrap.locked .dtx-order-seq {
  background-color: var(--fui-warning-bg, #FFF4CE) !important;
}

.dtx-order-seq {
  min-width: 0;
  padding-left: 10px;
  padding-right: 6px;
  font-weight: 600;
  font-size: var(--fui-fs-base);
  font-family: var(--fui-font-number, "Segoe UI", sans-serif);
  font-variant-numeric: tabular-nums;
  color: var(--fui-text-1, #242424);
}

.dtx-order-seq.p-invalid {
  background-color: var(--fui-danger-bg, #FDF3F4) !important;
}

.dtx-lock-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border: 0;
  border-left: 1px solid var(--fui-stroke-2, #E0E0E0);
  background-color: var(--fui-neutral-bg-2, #FAFAFA);
  color: var(--fui-text-3, #616161);
  cursor: pointer;
  font-size: var(--fui-fs-md);
  transition: background-color 0.12s ease, color 0.12s ease;
}

.dtx-lock-btn:hover {
  background-color: var(--fui-brand-subtle, #EBF3FC);
  color: var(--fui-brand, #0F6CBD);
}

.dtx-lock-btn.locked {
  background-color: var(--fui-warning-fg, #835B00);
  color: var(--fui-on-brand);
}

.dtx-order-preview {
  min-height: 28px;
  padding: 6px 12px;
  background-color: var(--fui-neutral-bg-2, #FAFAFA);
  border-top: 1px solid var(--fui-stroke-2, #E0E0E0);
  line-height: 1.4;
  font-family: var(--fui-font-number, "Segoe UI", sans-serif);
  font-variant-numeric: tabular-nums;
  display: flex;
  align-items: center;
  gap: 4px;
}

.dtx-order-preview-lbl {
  color: var(--fui-text-3, #616161);
  font-size: var(--fui-fs-sm);
  font-weight: 500;
}

.dtx-order-preview-val {
  color: var(--fui-text-1, #242424);
  font-size: var(--fui-fs-base);
  font-weight: 600;
  letter-spacing: 0.3px;
}

.dtx-pending-banner {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--fui-radius-md, 6px);
  border: 1px solid var(--fui-warning-stroke, #F0C475);
  background: var(--fui-warning-bg, #FFF8EA);
  color: var(--fui-warning-fg, #8A4B08);
  font-size: var(--fui-fs-sm);
  line-height: 1.45;
}
.dtx-pending-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.dtx-order-error {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 12px;
  color: var(--fui-danger-fg, #BC1010);
  font-size: var(--fui-fs-sm);
  background-color: var(--fui-danger-bg, #FDF3F4);
  border-top: 1px solid var(--fui-danger-stroke, #F8B6BC);
}
.dtx-order-error-row {
  justify-content: space-between;
  gap: 8px;
}
.dtx-order-error-msg,
.dtx-order-matched-msg {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.dtx-order-status {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 12px;
  font-size: var(--fui-fs-sm);
  border-top: 1px solid var(--fui-stroke-2, #E0E0E0);
}
.dtx-order-status.is-checking {
  color: var(--fui-text-3, #616161);
  background-color: var(--fui-neutral-bg-2, #FAFAFA);
}
.dtx-order-status.is-matched {
  color: var(--fui-success-fg, #107C10);
  background-color: var(--fui-success-bg, #F1FAF1);
  border-top-color: var(--fui-success-stroke, #9FD89F);
}
.dtx-order-fill-btn {
  border: none;
  background: transparent;
  padding: 0;
  color: var(--fui-brand, #0F6CBD);
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}
.dtx-order-fill-btn:hover {
  text-decoration: underline;
}

/* ── 9. Category & Payment Method Pills ── */
.dtx-pill-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}

.dtx-pill {
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--fui-stroke-1, #D1D1D1);
  border-radius: var(--fui-radius-md, 4px);
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
  color: var(--fui-text-1, #242424);
  font-family: inherit;
  font-size: var(--fui-fs-base);
  font-weight: 500;
  cursor: pointer;
  text-align: center;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  position: relative;
  transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}

.dtx-pill:hover:not(.active):not(:disabled) {
  border-color: var(--fui-brand, #0F6CBD);
  background-color: var(--fui-brand-subtle, #EBF3FC);
  color: var(--fui-brand, #0F6CBD);
}

.dtx-pill.active {
  border-color: var(--fui-brand, #0F6CBD);
  background-color: var(--fui-brand, #0F6CBD);
  color: var(--fui-on-brand);
  box-shadow: none;
  font-weight: 600;
}

.dtx-pill:disabled {
  cursor: not-allowed;
  opacity: 0.6;
}

/* 选中的收款方式和资金流水对不上：角标挂在按钮右上角，不挤占按钮文字 */
.dtx-pill-remove {
  position: absolute;
  right: 5px;
  width: 16px;
  height: 16px;
  border-radius: 9999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--fui-text-3, #616161);
  font-size: var(--fui-fs-sm);
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.12s ease;
}

.dtx-pill:hover .dtx-pill-remove,
.dtx-pill:focus-within .dtx-pill-remove {
  opacity: 1;
  pointer-events: auto;
}

.dtx-pill.active .dtx-pill-remove {
  color: color-mix(in srgb, var(--fui-on-brand) 70%, transparent);
}

.dtx-pill-remove:hover {
  background-color: color-mix(in srgb, var(--fui-danger-fg) 15%, transparent);
  color: var(--fui-danger-fg, #BC1010);
}

.dtx-pill.active .dtx-pill-remove:hover {
  background-color: color-mix(in srgb, var(--fui-on-brand) 25%, transparent);
  color: var(--fui-on-brand);
}

.dtx-pill-add {
  border-style: dashed;
  color: var(--fui-brand, #0F6CBD);
  border-color: var(--fui-brand, #0F6CBD);
  background: transparent;
  gap: 4px;
}

.dtx-pill-add:hover {
  background-color: var(--fui-brand-subtle, #EBF3FC);
}

.dtx-add-inline {
  display: flex;
  grid-column: span 2;
  align-items: center;
  gap: 6px;
}

.dtx-add-inline :deep(.p-inputtext) {
  flex: 1;
  min-width: 0;
  height: 32px !important;
  padding: 0 10px !important;
  font-size: var(--fui-fs-base) !important;
  border: 1px solid var(--fui-stroke-1, #D1D1D1) !important;
  border-radius: var(--fui-radius-md, 4px) !important;
}

.dtx-add-inline :deep(.p-inputtext:focus) {
  border-color: var(--fui-brand, #0F6CBD) !important;
  box-shadow: none !important;
}

.dtx-add-confirm {
  width: 32px;
  height: 32px;
  border: 1px solid var(--fui-brand, #0F6CBD);
  border-radius: var(--fui-radius-md, 4px);
  background-color: var(--fui-brand, #0F6CBD);
  color: var(--fui-on-brand);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 0.12s ease;
}

.dtx-add-confirm:hover {
  background-color: var(--fui-brand-hover, #115EA3);
}

.dtx-pill-empty {
  grid-column: 1 / -1;
  color: var(--fui-text-3, #616161);
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  padding: 8px 0;
}

/* ── 10. Remarks Field ── */
:deep(textarea.p-inputtextarea),
:deep(textarea.p-textarea),
:deep(textarea.dtx-remark) {
  border: 1px solid var(--fui-stroke-1, #D1D1D1) !important;
  border-radius: var(--fui-radius-md, 4px) !important;
  color: var(--fui-text-1, #242424) !important;
  background-color: var(--fui-neutral-bg-1, #FFFFFF) !important;
  font-size: var(--fui-fs-base) !important;
  font-weight: 400 !important;
  padding: 6px 12px !important;
  height: 96px;
  min-height: 96px;
  line-height: 1.4;
  resize: vertical;
  box-shadow: none !important;
  transition: border-color 0.12s ease;
}

:deep(textarea.p-inputtextarea:hover) {
  border-color: var(--fui-text-3, #616161) !important;
}

:deep(textarea.p-inputtextarea:focus),
:deep(textarea.p-inputtextarea:focus-visible) {
  border-color: var(--fui-brand, #0F6CBD) !important;
  box-shadow: 0 0 0 1px var(--fui-brand, #0F6CBD) !important;
  outline: none !important;
}

/* ── 11. Color Utilities ── */
.clr-credit { color: var(--fui-brand, #0F6CBD) !important; }
.clr-clear { color: var(--fui-success-fg, #0E700E); }

/* ── 12. Footer Actions ── */
.dtx-ft-left {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-shrink: 0;
  margin-right: auto;
}

.dtx-ft-date {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  border-radius: var(--fui-radius-md, 4px);
  background: transparent;
  border: 1px solid transparent;
  color: var(--fui-text-2, #424242);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  cursor: pointer;
  transition: background-color 0.12s ease, border-color 0.12s ease;
  user-select: none;
}

.dtx-ft-date:hover {
  background-color: var(--fui-neutral-hover, rgba(0, 0, 0, 0.04));
  border-color: var(--fui-stroke-2, #E0E0E0);
}

.dtx-ft-date i {
  font-size: var(--fui-fs-lg);
  color: var(--fui-text-3, #616161);
}

.dtx-ft-date-val {
  font-family: var(--fui-font-number, "Segoe UI", sans-serif);
  font-variant-numeric: tabular-nums;
}

/* 底部日期选择器：透明覆盖在 .dtx-ft-date 上，只做点击触发 */
:deep(.dtx-ft-datepicker) {
  position: absolute;
  inset: 0;
  opacity: 0;
  width: 100%;
  height: 100%;
  cursor: pointer;
}

:deep(.dtx-ft-datepicker .p-inputtext) {
  width: 100%;
  height: 100%;
  cursor: pointer;
}

.dtx-ft-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.dtx-btn-cancel {
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
  border: 1px solid var(--fui-stroke-1, #D1D1D1);
  color: var(--fui-text-1, #242424);
  font-family: inherit;
  font-size: var(--fui-fs-base);
  font-weight: 600;
  height: 32px;
  padding: 0 16px;
  cursor: pointer;
  border-radius: var(--fui-radius-md, 4px);
  transition: background-color 0.12s ease, border-color 0.12s ease;
}

.dtx-btn-cancel:hover {
  background-color: var(--fui-neutral-hover, rgba(0, 0, 0, 0.04));
  border-color: var(--fui-text-3, #616161);
}

:deep(.dtx-btn-continue.p-button) {
  border-color: var(--fui-brand, #0F6CBD) !important;
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
  color: var(--fui-brand, #0F6CBD) !important;
  font-weight: 600;
  font-size: var(--fui-fs-base);
  height: 32px;
  border-radius: var(--fui-radius-md, 4px);
  padding: 0 12px;
  box-shadow: none;
  transition: background-color 0.12s ease;
}

:deep(.dtx-btn-continue.p-button:hover:not(:disabled)) {
  background-color: var(--fui-brand-subtle, #EBF3FC) !important;
}

:deep(.dtx-btn-continue.p-button:disabled) {
  border-color: var(--fui-stroke-2, #E0E0E0) !important;
  color: var(--fui-text-disabled, #A6A6A6) !important;
  background-color: var(--fui-neutral-bg-2, #FAFAFA) !important;
  opacity: 1;
}

.dtx-btn-save {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 16px;
  background-color: var(--fui-brand, #0F6CBD);
  color: var(--fui-on-brand);
  border: 1px solid var(--fui-brand, #0F6CBD);
  border-radius: var(--fui-radius-md, 4px);
  font-family: inherit;
  font-size: var(--fui-fs-base);
  font-weight: 600;
  cursor: pointer;
  box-shadow: none;
  transition: background-color 0.12s ease, border-color 0.12s ease;
}

.dtx-btn-save:hover:not(:disabled) {
  background-color: var(--fui-brand-hover, #115EA3);
  border-color: var(--fui-brand-hover, #115EA3);
}

.dtx-btn-save:active:not(:disabled) {
  background-color: var(--fui-brand-pressed, #0C3B5E);
  border-color: var(--fui-brand-pressed, #0C3B5E);
}

.dtx-btn-save:disabled {
  background-color: var(--fui-stroke-2, #E0E0E0);
  border-color: var(--fui-stroke-2, #E0E0E0);
  color: var(--fui-text-disabled, #A6A6A6);
  cursor: not-allowed;
}

.dtx-btn-save i {
  font-size: var(--fui-fs-lg);
}

/* ── 13. Responsive ── */
@media (max-width: 1180px) {
  .dtx-side-dock,
  .dtx-side-dock.is-waive-only {
    position: static;
    width: 100%;
    margin-top: 6px;
  }
}

@media (max-width: 680px) {
  :global(.dtx-hd) { padding: 12px 16px 10px !important; }
  :global(.dtx-ft) { padding: 12px 16px !important; flex-wrap: wrap; }
  .dtx-ctx { padding: 10px 16px; }
  .dtx-body { padding: 12px 16px; }
  .dtx-pill-grid { grid-template-columns: repeat(2, 1fr); }
  .dtx-ft-left { width: 100%; margin-bottom: 8px; }
  .dtx-ft-actions { width: 100%; justify-content: flex-end; }
}
</style>
