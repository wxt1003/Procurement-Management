<script lang="ts">
let sessionLockedOrderDate: Date | null = null
</script>

<script setup lang="ts">
import { reactive, computed, watch, ref, nextTick } from 'vue'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import InputNumber from 'primevue/inputnumber'
import Textarea from 'primevue/textarea'
import DatePicker from 'primevue/datepicker'
import Button from 'primevue/button'
import { getPaymentMethods } from '../../services/settingsService'
import type { Ledger, DebtTransaction, DebtTxType, CreateDebtTxDto } from '../../types'

interface PaymentPrefill {
  key: number
  amount: number
  method: string
  date?: string
  depositOrderNo?: string
  depositId?: number
  expectedDepositVersion?: number
  remark: string
}

const props = defineProps<{
  visible: boolean
  mode: DebtTxType
  ledger: Ledger | null
  editingTx?: DebtTransaction | null
  resetKey?: number
  paymentPrefill?: PaymentPrefill | null
}>()

const emit = defineEmits<{
  save:  [data: CreateDebtTxDto, options?: { closeAfterSave: boolean }]
  close: []
  openDepositPicker: []
}>()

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
  date: Date
  remark: string
}

const form = reactive<FormState>({
  debtType: 'order', orderSeq: '', orderDate: new Date(), expenseCategory: '运费',
  amount: null, method: '微信', depositOrderNo: '', depositId: null, expectedDepositVersion: null,
  date: new Date(), remark: '',
})
// Internal tab state - initialized from prop, but user can switch freely
const currentMode = ref<DebtTxType>(props.mode)
const isReminderEdit = computed(() => props.editingTx?.sourceType === 'ACCOUNT_PAYMENT_REMINDER')
const isDepositDeduction = computed(() => Boolean(
  props.editingTx
  && props.editingTx.type === 'PAYMENT'
  && (props.editingTx.depositId || props.editingTx.depositOrderNo),
))
const amountInput = ref<any>(null)
const orderSeqInput = ref<any>(null)
const remarkInput = ref<any>(null)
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
    form.date = new Date(`${props.editingTx.date}T00:00:00`)
    form.remark = props.editingTx.remark || ''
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
    form.date = new Date()
    form.remark = ''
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

function focusNextTxInput(current: 'amount' | 'orderSeq' | 'remark') {
  if (current === 'amount') {
    if (currentMode.value === 'DEBT' && form.debtType === 'order') focusInput(orderSeqInput)
    else focusInput(remarkInput)
    return
  }
  if (current === 'orderSeq') {
    focusInput(remarkInput)
    return
  }
  focusInput(amountInput)
}

watch(() => props.visible, async (v) => {
  if (!v) {
    if (focusTimer) window.clearTimeout(focusTimer)
    focusTimer = null
    return
  }
  paymentMethods.value = await getPaymentMethods()
  resetForm(true)
  focusAmount()
})

watch(() => props.resetKey, () => {
  if (!props.visible) return
  resetForm(false)
  focusAmount()
})

watch(() => props.editingTx, () => {
  if (!props.visible) return
  resetForm(true)
  focusAmount()
})

watch(() => props.paymentPrefill?.key, () => {
  const prefill = props.paymentPrefill
  if (!props.visible || !prefill) return
  currentMode.value = 'PAYMENT'
  form.amount = Number(prefill.amount || 0)
  form.method = prefill.method || form.method
  if (prefill.date) form.date = new Date(`${prefill.date}T00:00:00`)
  form.depositOrderNo = prefill.depositOrderNo || ''
  form.depositId = prefill.depositId ?? null
  form.expectedDepositVersion = prefill.expectedDepositVersion ?? null
  form.remark = prefill.remark
  focusAmount(true)
})

// Switching tabs resets the volatile fields but keeps date/remark/amount for convenience
function switchMode(m: DebtTxType) {
  if (isReminderEdit.value && m !== 'PAYMENT') return
  if (currentMode.value === m) return
  currentMode.value = m
}

function onModeTabKeydown(event: KeyboardEvent) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  const nextMode = event.key === 'ArrowRight' || event.key === 'End' ? 'PAYMENT' : 'DEBT'
  switchMode(nextMode)
  nextTick(() => {
    document.querySelector<HTMLButtonElement>(`.tx-tab[data-mode="${nextMode}"]`)?.focus()
  })
}

function selectExpenseCategory(category: string) {
  form.expenseCategory = category
}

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
  const cur = props.ledger.total
  const amt = Number(form.amount) || 0
  const editingBase = props.editingTx
    ? (props.editingTx.type === 'DEBT' ? cur - props.editingTx.amount : cur + props.editingTx.amount)
    : cur
  return currentMode.value === 'DEBT' ? editingBase + amt : editingBase - amt
})

const previewDelta = computed(() => {
  const amt = Number(form.amount) || 0
  return currentMode.value === 'DEBT' ? amt : -amt
})

const currentTabKey = computed(() => {
  if (currentMode.value === 'PAYMENT') return 'payment'
  return form.debtType === 'expense' ? 'expense' : 'order'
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



const canSave = computed(() => {
  if (!props.ledger) return false
  const amt = Number(form.amount) || 0
  if (currentMode.value === 'PAYMENT' && amt <= 0) return false
  if (currentMode.value === 'DEBT' && amt === 0) return false
  if (currentMode.value === 'DEBT' && form.debtType === 'order' && !form.orderSeq.trim()) return false
  if (currentMode.value === 'DEBT' && form.debtType === 'order' && orderSeqInvalid.value) return false
  if (currentMode.value === 'PAYMENT' && !form.method) return false
  return true
})

function toIsoDate(d: Date) {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function doSave(closeAfterSave: boolean) {
  if (!canSave.value || !props.ledger) return
  const base: CreateDebtTxDto = {
    ledgerId: props.ledger.id,
    type: currentMode.value,
    amount: Number(form.amount) || 0,
    date: toIsoDate(form.date),
    remark: form.remark.trim() || undefined,
  }
  if (currentMode.value === 'DEBT') {
    if (form.debtType === 'order') base.orderNo = generatedOrderNo.value
    else base.orderNo = `[${form.expenseCategory}]`
  } else {
    base.method = form.method
    if (form.depositOrderNo) base.depositOrderNo = form.depositOrderNo
    if (form.depositId != null) base.depositId = form.depositId
    if (form.expectedDepositVersion != null) base.expectedDepositVersion = form.expectedDepositVersion
  }
  emit('save', base, { closeAfterSave })
}

function onUpdateVisible(v: boolean) { if (!v) emit('close') }
</script>

<template>
  <Dialog :visible="visible" @update:visible="onUpdateVisible" modal
          :style="{ width: '570px', maxWidth: 'calc(100vw - 32px)' }" :draggable="false" :dismissable-mask="true"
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
            {{ editingTx ? '编辑当前流水记录' : (currentMode === 'DEBT' ? '为该账本登记一笔欠款' : '为该账本登记一笔收款') }}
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
          <i class="ti ti-map-pin"></i>
          <div class="dtx-ctx-addr-body">
            <span class="dtx-ctx-cap">送货地址</span>
            <span class="dtx-ctx-addr-val">{{ ledger.address }}</span>
          </div>
        </div>

        <div class="dtx-ctx-right-bottom">
          <!-- Live calculation preview -->
          <div v-if="(form.amount ?? 0)" class="dtx-calc">
            <div class="dtx-calc-row">
              <span class="dtx-calc-sign" :class="previewDelta >= 0 ? 'sign-debt' : 'sign-paid'">
                {{ previewDelta >= 0 ? '+' : '−' }}
              </span>
              <span>¥{{ Math.abs(Number(form.amount) || 0).toLocaleString() }}</span>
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
    <div class="dtx-body">

      <!-- Segmented Tab Control -->
      <div class="dtx-seg-wrap">
        <div class="dtx-seg" role="tablist" aria-label="流水类型">
          <button type="button" class="tx-tab dtx-seg-btn tab-debt" data-mode="DEBT" role="tab"
                  :aria-selected="currentMode === 'DEBT'"
                  :tabindex="currentMode === 'DEBT' ? 0 : -1"
                  :class="{ active: currentMode === 'DEBT' }"
                  :disabled="isReminderEdit"
                  @keydown="onModeTabKeydown"
                  @click="switchMode('DEBT')">
            <i class="ti ti-receipt-2 dtx-tab-icon"></i>
            <span>记欠款</span>
          </button>
          <button type="button" class="tx-tab dtx-seg-btn tab-payment" data-mode="PAYMENT" role="tab"
                  :aria-selected="currentMode === 'PAYMENT'"
                  :tabindex="currentMode === 'PAYMENT' ? 0 : -1"
                  :class="{ active: currentMode === 'PAYMENT' }"
                  @keydown="onModeTabKeydown"
                  @click="switchMode('PAYMENT')">
            <i class="ti ti-cash dtx-tab-icon"></i>
            <span>记收款</span>
          </button>
        </div>
      </div>

      <!-- Amount Input (Big) -->
      <div class="dtx-field">
        <div class="dtx-lbl-row">
          <label class="dtx-lbl">金额</label>
          <div v-if="currentMode === 'PAYMENT' && (form.amount ?? 0) > 0 && previewBalance <= 0" class="dtx-amount-hint">
            <template v-if="previewBalance === 0">
              <i class="ti ti-circle-check tip-success"></i><span class="tip-success">此次收款将清零账本</span>
            </template>
            <template v-else-if="previewBalance < 0">
              <i class="ti ti-info-circle tip-info"></i><span class="tip-info">超出待收，将形成 ¥{{ Math.abs(previewBalance).toLocaleString() }} 客户结余</span>
            </template>
          </div>
        </div>
        <div class="dtx-amount-wrap">
          <span class="dtx-amount-yen">¥</span>
          <InputNumber ref="amountInput" v-model="form.amount"
                       :min="currentMode === 'PAYMENT' ? 0 : undefined" :max-fraction-digits="2"
                       placeholder="输入金额" mode="decimal" :use-grouping="false"
                       :show-buttons="false" class="dtx-amount-num"
                       :disabled="isReminderEdit || isDepositDeduction"
                       :update-on-input="true"
                       @input="onAmountInput"
                       :pt="{ pcInputText: { root: { autofocus: true } } }"
                       @keydown.enter.prevent="focusNextTxInput('amount')" />
          <button v-if="currentMode === 'DEBT'" type="button" class="dtx-type-toggle"
                  @click="form.debtType = form.debtType === 'order' ? 'expense' : 'order'">
            <i class="ti ti-switch-horizontal"></i>
            <span>{{ form.debtType === 'order' ? '费用' : '单据号' }}</span>
          </button>
          <button v-if="currentMode === 'PAYMENT' && (!editingTx || isDepositDeduction)"
                  type="button" class="dtx-deposit-btn"
                  @click="emit('openDepositPicker')">
            <i class="ti ti-coins"></i>
            <span>{{ isDepositDeduction ? '更换定金' : '定金' }}</span>
          </button>
        </div>
      </div>

      <!-- Fixed-height 3-Panel Tab Container (Hidden Tab Headers) -->
      <div class="dtx-tab-container">
        <Transition name="dtx-tab-fade" mode="out-in">
          <!-- Panel 1: Order Builder (销售单号) -->
          <div v-if="currentTabKey === 'order'" key="tab-order" class="dtx-tab-panel">
            <label class="dtx-lbl">销售单号 <span class="dtx-req">*</span></label>
            <div class="dtx-order-builder">
              <div class="dtx-order-row">
                <span class="dtx-order-prefix" :class="orderPrefix === 'XSTHD' ? 'pfx-return' : 'pfx-out'">{{ orderPrefix }}</span>
                <DatePicker v-model="form.orderDate" date-format="yy-mm-dd" class="dtx-order-date" show-icon />
                <span class="dtx-order-seq-wrap" :class="{ locked: orderDateLocked }">
                  <InputText ref="orderSeqInput" v-model="form.orderSeq" placeholder="单号(自动补全)"
                             class="dtx-order-seq" :class="{ 'p-invalid': orderSeqInvalid }"
                             @keydown.enter.prevent="focusNextTxInput('orderSeq')" />
                  <button type="button" class="dtx-lock-btn" :class="{ locked: orderDateLocked }"
                          :aria-pressed="orderDateLocked"
                          :aria-label="orderDateLocked ? '取消锁定销售单日期' : '锁定销售单日期'"
                          @click="toggleOrderDateLock">
                    <i :class="orderDateLocked ? 'ti ti-lock' : 'ti ti-lock-open'"></i>
                  </button>
                </span>
              </div>
              <div class="dtx-order-preview">完整单号预览：{{ generatedOrderNo }}</div>
              <small v-if="orderSeqInvalid" class="dtx-order-error">
                <i class="ti ti-alert-triangle"></i>销售单号数字最多 4 位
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
                <i class="ti ti-x dtx-pill-remove" role="button" tabindex="-1"
                   :aria-label="`删除类目 ${c}`" @click.stop="removeExpenseCategory(c)"></i>
              </button>
              <span v-if="addingExpenseCategory" class="dtx-add-inline">
                <InputText v-model="newExpenseCategory" placeholder="新类目" size="small"
                           @keydown.enter.prevent="saveExpenseCategory"
                           @keydown.esc.prevent="addingExpenseCategory = false" />
                <button type="button" class="dtx-add-confirm" @click="saveExpenseCategory">
                  <i class="ti ti-check"></i>
                </button>
              </span>
              <button v-else type="button" class="dtx-pill dtx-pill-add" @click="startAddExpenseCategory">
                <i class="ti ti-plus"></i>新增
              </button>
            </div>
          </div>

          <!-- Panel 3: Payment Methods (收款方式) -->
          <div v-else-if="currentTabKey === 'payment'" key="tab-payment" class="dtx-tab-panel">
            <label class="dtx-lbl">收款方式（可以在系统设置中管理）<span class="dtx-req">*</span></label>
            <div class="dtx-pill-grid" role="radiogroup" aria-label="收款方式">
              <button v-for="m in paymentMethods" :key="m" type="button"
                      :class="['dtx-pill', 'payment-pill', { active: form.method === m }]"
                      role="radio" :aria-checked="form.method === m"
                      :tabindex="form.method === m ? 0 : -1"
                      :disabled="isDepositDeduction"
                      @keydown="onOptionRadioKeydown($event, paymentMethods, m, selectPaymentMethod, '.payment-pill')"
                      @click="selectPaymentMethod(m)">{{ m }}</button>
              <span v-if="!paymentMethods.length" class="dtx-pill-empty">未配置付款方式，请前往系统设置添加</span>
            </div>
          </div>
        </Transition>
      </div>

      <!-- Remarks -->
      <div class="dtx-field">
        <label class="dtx-lbl">备注 <span class="dtx-lbl-hint">(选填)</span></label>
        <Textarea ref="remarkInput" v-model="form.remark" placeholder="经手人 / 货品概要..." rows="4"
                  auto-resize class="dtx-full"
                  @keydown.enter.prevent="focusNextTxInput('remark')" />
      </div>
    </div>

    <!-- ── Footer ── -->
    <template #footer>
      <div class="dtx-ft-left">
        <div class="dtx-ft-date" title="点击修改记账日期">
          <i class="ti ti-calendar"></i>
          <span class="dtx-ft-date-val">{{ formattedDateLabel }}</span>
          <DatePicker v-model="form.date" date-format="yy-mm-dd" class="dtx-ft-datepicker" />
        </div>
      </div>
      <div class="dtx-ft-actions">
        <button type="button" class="dtx-btn-cancel" @click="emit('close')">取消</button>
        <Button v-if="!editingTx" label="保存并继续" icon="ti ti-copy-plus"
                :disabled="!canSave" severity="secondary" outlined
                class="dtx-btn-continue" @click="doSave(false)" />
        <button type="button" class="dtx-btn-save" :disabled="!canSave" @click="doSave(true)">
          <i class="ti ti-device-floppy"></i>
          {{ editingTx ? '保存修改' : '保存并关闭' }}
        </button>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
/* ═══════════════════════════════════════════════
   Dialog Container Overrides (portal-rendered)
   ═══════════════════════════════════════════════ */
:global(.tx-dialog) {
  border-radius: var(--radius-lg, 16px) !important;
  overflow: hidden;
  box-shadow: var(--shadow-modal, 0 24px 64px rgba(32, 21, 21, .22));
  border: 1px solid var(--color-mute, #d8d3c5);
}

:global(.dtx-hd) {
  padding: 20px 28px 12px !important;
  border-bottom: none !important;
  background: #fff;
}

/* Close button: prevent border-flicker on hover */
:global(.dtx-hd .p-dialog-header-actions .p-button) {
  border: 0 !important;
  border-radius: 50% !important;
  box-shadow: none !important;
  outline: none !important;
  width: 36px;
  height: 36px;
  color: var(--color-body-mid, #525252);
  transition: all .15s;
}
:global(.dtx-hd .p-dialog-header-actions .p-button:hover) {
  background: var(--color-canvas-soft, #f4efe9) !important;
  color: var(--color-ink, #201515) !important;
  border: 0 !important;
  box-shadow: none !important;
}
:global(.dtx-hd .p-dialog-header-actions .p-button:focus) {
  border: 0 !important;
  box-shadow: none !important;
}

:global(.dtx-ct) {
  padding: 0 !important;
  overflow: visible;
}

:global(.dtx-ft) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 28px 20px !important;
  border-top: 1px solid var(--color-border-subtle, #eae5d9);
  background: var(--color-canvas-soft, #f4efe9);
}

/* ═══════════════════════════════════════════════
   Header
   ═══════════════════════════════════════════════ */
.dtx-header {
  width: 100%;
}

.dtx-title {
  font-size: 16px;
  line-height: 24px;
  font-weight: 600;
  letter-spacing: 0;
  color: var(--text-primary, #272835);
  margin: 0;
}

.dtx-subtitle {
  margin-top: 2px;
  font-size: 12px;
  line-height: 18px;
  color: var(--text-secondary, #525866);
}

/* ═══════════════════════════════════════════════
   Context Info Bar
   ═══════════════════════════════════════════════ */
.dtx-ctx {
  background: var(--color-canvas-soft, #f4efe9);
  padding: 12px 28px;
  border-top: 1px solid var(--color-border-subtle, #eae5d9);
  border-bottom: 1px solid var(--color-border-subtle, #eae5d9);
}

.dtx-ctx-top {
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  gap: 16px;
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
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0;
  text-transform: uppercase;
  color: var(--text-secondary, #525866);
  line-height: 1.2;
}

.dtx-ctx-name {
  font-size: 16px;
  font-weight: 600;
  color: var(--text-primary, #272835);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  line-height: 24px;
}

.dtx-ctx-debt {
  font-size: 20px;
  font-weight: 600;
  color: var(--status-danger-solid, #dc2626);
  font-family: var(--font-number);
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
}

/* Shared horizontal divider line */
.dtx-ctx-divider {
  height: 1px;
  background: var(--color-border-subtle, #eae5d9);
  margin: 8px 0;
}

.dtx-ctx-bottom {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  height: 38px;
}

.dtx-ctx-left-bottom {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--text-primary, #272835);
  flex: 1;
  min-width: 0;
}
.dtx-ctx-left-bottom i { font-size: 17px; color: var(--text-secondary, #525866); flex-shrink: 0; }
.dtx-ctx-addr-body { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.dtx-ctx-addr-val { font-size: 13px; font-weight: 600; color: var(--text-primary, #272835); line-height: 1.25; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

.dtx-ctx-right-bottom {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  justify-content: center;
  flex-shrink: 0;
  height: 38px;
}

/* Live calculation preview */
.dtx-calc {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  animation: dtx-fade-in .15s ease;
}

@keyframes dtx-fade-in {
  from { opacity: 0; transform: translateY(-3px); }
  to   { opacity: 1; transform: translateY(0); }
}

.dtx-calc-row {
  font-size: 13px;
  font-family: var(--font-number);
  font-variant-numeric: tabular-nums;
  color: var(--text-primary, #272835);
  display: flex;
  align-items: center;
  gap: 2px;
}

.dtx-calc-sign {
  font-size: 12px;
  font-weight: 600;
}
.dtx-calc-sign.sign-debt { color: var(--status-danger-solid, #dc2626); }
.dtx-calc-sign.sign-paid { color: var(--status-success-solid, #16a34a); }

.dtx-calc-result {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-top: 2px;
  font-size: 13px;
  font-weight: 600;
  font-family: var(--font-number);
  font-variant-numeric: tabular-nums;
}

.dtx-calc-lbl {
  font-size: 12px;
  color: var(--text-secondary, #525866);
  font-weight: 400;
}

.dtx-calc-val {
  color: var(--color-primary, #ff4f00);
  font-weight: 600;
}

/* ═══════════════════════════════════════════════
   Form Body
   ═══════════════════════════════════════════════ */
.dtx-body {
  padding: 16px 28px 14px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-height: 360px;
}

.dtx-tab-container {
  height: 106px;
  position: relative;
  overflow: hidden;
}

.dtx-tab-panel {
  height: 100%;
  width: 100%;
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  gap: 8px;
}

.dtx-tab-fade-enter-active {
  transition: opacity .25s cubic-bezier(0.16, 1, 0.3, 1), transform .25s cubic-bezier(0.16, 1, 0.3, 1);
}

.dtx-tab-fade-leave-active {
  transition: opacity .18s cubic-bezier(0.7, 0, 0.84, 0), transform .18s cubic-bezier(0.7, 0, 0.84, 0);
}

.dtx-tab-fade-enter-from {
  opacity: 0;
  transform: translateY(4px);
}

.dtx-tab-fade-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

/* ── Segmented Tab Control ── */
.dtx-seg-wrap {
  background: var(--color-canvas-soft, #f4efe9);
  border: 1px solid var(--color-mute, #d8d3c5);
  padding: 4px;
  border-radius: var(--radius-lg, 12px);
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
  border-radius: var(--radius-md, 8px);
  padding: 8px 0;
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  color: var(--text-secondary, #525866);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  transition: all .2s ease;
}

.dtx-tab-icon {
  font-size: 17px;
  transition: transform .2s ease;
}

.dtx-seg-btn:disabled {
  cursor: not-allowed;
  opacity: .5;
}

/* ── 记欠款 (DEBT - Red Accent Theme) ── */
.dtx-seg-btn[data-mode="DEBT"]:hover:not(.active):not(:disabled) {
  background: var(--status-danger-bg, #fef2f2);
  color: var(--status-danger-solid, #dc2626);
}

.dtx-seg-btn[data-mode="DEBT"].active {
  background: var(--status-danger-solid, #dc2626);
  color: #fff;
  border-color: var(--status-danger-solid, #dc2626);
  box-shadow: 0 2px 8px rgba(220, 38, 38, .28);
  font-weight: 600;
}
.dtx-seg-btn[data-mode="DEBT"].active .dtx-tab-icon {
  color: #fff;
  transform: scale(1.08);
}

/* ── 记收款 (PAID - Green Accent Theme) ── */
.dtx-seg-btn[data-mode="PAID"]:hover:not(.active):not(:disabled) {
  background: var(--status-success-bg, #f0fdf4);
  color: var(--status-success-solid, #16a34a);
}

.dtx-seg-btn[data-mode="PAID"].active {
  background: var(--status-success-solid, #16a34a);
  color: #fff;
  border-color: var(--status-success-solid, #16a34a);
  box-shadow: 0 2px 8px rgba(22, 163, 74, .28);
  font-weight: 600;
}
.dtx-seg-btn[data-mode="PAID"].active .dtx-tab-icon {
  color: #fff;
  transform: scale(1.08);
}

/* ── Amount Input ── */
.dtx-amount-wrap {
  display: flex;
  align-items: stretch;
  overflow: hidden;
  border: 2px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-lg, 12px);
  background: #fff;
  transition: border-color .2s, box-shadow .2s;
}

.dtx-amount-wrap:focus-within {
  border-color: var(--color-primary, #ff4f00);
  box-shadow: 0 0 0 4px var(--color-primary-glow, rgba(255, 79, 0, .14));
}

.dtx-amount-yen {
  display: flex;
  align-items: center;
  padding-left: 16px;
  font-size: 22px;
  font-weight: 500;
  color: var(--text-secondary, #525866);
  pointer-events: none;
  user-select: none;
}

:deep(.dtx-amount-num) {
  flex: 1;
  min-width: 0;
}

:deep(.dtx-amount-num .p-inputtext) {
  border: none !important;
  box-shadow: none !important;
  background: transparent !important;
  font-size: 22px;
  font-weight: 600;
  font-family: var(--font-number);
  color: var(--text-primary, #272835);
  padding: 10px 8px;
  height: auto;
  font-variant-numeric: tabular-nums;
}

:deep(.dtx-amount-num .p-inputtext::placeholder) {
  color: var(--color-ink-faint, #64748B);
}

:deep(.dtx-amount-num .p-inputtext:disabled) {
  opacity: 1;
  -webkit-text-fill-color: var(--text-primary, #272835);
}

.dtx-type-toggle {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 104px;
  flex-shrink: 0;
  padding: 0 12px;
  background: var(--color-canvas-soft, #f4efe9);
  border: none;
  border-left: 1px solid var(--color-mute, #d8d3c5);
  color: var(--color-primary, #ff4f00);
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background .15s;
}
.dtx-type-toggle:hover { background: var(--color-primary-soft, #fff3ec); }
.dtx-type-toggle i { font-size: 18px; }

.dtx-deposit-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 104px;
  flex-shrink: 0;
  padding: 0 12px;
  background: var(--status-success-bg, #f0fdf4);
  border: none;
  border-left: 1px solid var(--status-success-border, #bbf7d0);
  color: var(--status-success-solid, #16a34a);
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background .15s;
}
.dtx-deposit-btn:hover { background: #dcfce7; }
.dtx-deposit-btn i { font-size: 18px; }

/* ── Fields ── */
.dtx-field {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dtx-lbl-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 16px;
}

.dtx-lbl {
  font-size: 12px;
  line-height: 18px;
  font-weight: 500;
  letter-spacing: 0;
  text-transform: uppercase;
  color: var(--text-secondary, #525866);
}

.dtx-amount-hint {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  font-weight: 600;
  line-height: 16px;
  animation: dtx-fade-in .15s ease;
}

.dtx-amount-hint i {
  font-size: 14px;
}

.dtx-req { color: var(--status-danger-solid, #dc2626); margin-left: 2px; }

.dtx-lbl-hint {
  color: var(--color-body-mid, #525252);
  font-weight: 400;
  text-transform: none;
  letter-spacing: 0;
}

.dtx-full { width: 100%; }

/* PrimeVue input overrides */
:deep(.dtx-date-full) { width: 100%; }
:deep(.dtx-date-full .p-inputtext) { width: 100%; }

:deep(.p-inputtext),
:deep(.p-inputnumber-input) {
  border-color: var(--color-mute, #d8d3c5);
  border-radius: var(--radius-md, 8px);
  color: var(--color-ink, #201515);
  font-size: 14px;
  font-weight: 400;
  height: 40px;
  padding: 0 12px;
  transition: border-color .2s, box-shadow .2s;
}

:deep(.p-inputtext:enabled:focus),
:deep(.p-inputnumber-input:enabled:focus) {
  border-color: var(--color-primary, #ff4f00);
  box-shadow: 0 0 0 4px var(--color-primary-glow, rgba(255, 79, 0, .14));
}

:deep(textarea.p-inputtextarea) {
  border: 2px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-lg, 12px);
  color: var(--color-ink, #201515);
  font-size: 14px;
  font-weight: 400;
  padding: 10px 12px;
  min-height: 120px;
  resize: vertical;
  transition: border-color .2s, box-shadow .2s;
}

:deep(textarea.p-inputtextarea:enabled:focus) {
  border-color: var(--color-primary, #ff4f00);
  box-shadow: 0 0 0 4px var(--color-primary-glow, rgba(255, 79, 0, .14));
}

:deep(.p-datepicker-dropdown) {
  width: 36px;
  border-color: var(--color-mute, #d8d3c5);
  color: var(--color-body-mid, #525252);
}

/* ── Order Builder ── */
.dtx-order-builder {
  display: flex;
  flex-direction: column;
  border: 2px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-lg, 12px);
  overflow: hidden;
  background: #fff;
  transition: border-color .2s, box-shadow .2s;
}

.dtx-order-builder:focus-within {
  border-color: var(--color-primary, #ff4f00);
  box-shadow: 0 0 0 4px var(--color-primary-glow, rgba(255, 79, 0, .14));
}

.dtx-order-row {
  display: grid;
  grid-template-columns: 63px 165px minmax(0, 1fr);
  align-items: stretch;
  min-width: 0;
  height: 42px;
  background: #fff;
}

.dtx-order-prefix {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #fff;
  font-size: 12px;
  font-weight: 600;
  font-family: var(--font-number);
  letter-spacing: 0;
}
.dtx-order-prefix.pfx-out { background: var(--color-primary, #ff4f00); }
.dtx-order-prefix.pfx-return { background: var(--status-warning-solid, #d97706); }

.dtx-order-date { width: 165px; min-width: 0; }

.dtx-order-date :deep(.p-inputtext),
.dtx-order-date :deep(.p-datepicker-dropdown),
.dtx-order-seq-wrap,
.dtx-order-seq {
  height: 42px !important;
  border-top: 0 !important;
  border-bottom: 0 !important;
  border-radius: 0 !important;
  box-shadow: none !important;
}

.dtx-order-date :deep(.p-inputtext) {
  border-left: 0 !important;
  font-size: 13px;
  font-weight: 600;
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}

.dtx-order-date :deep(.p-datepicker-dropdown) {
  border-right: 1px solid var(--color-border-subtle, #eae5d9) !important;
}

.dtx-order-seq-wrap {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 42px;
  min-width: 0;
  background: #fff;
}
.dtx-order-seq-wrap.locked { background: var(--status-warning-bg, #fef8eb); }
.dtx-order-seq-wrap.locked .dtx-order-seq { background: var(--status-warning-bg, #fef8eb); }

.dtx-order-seq {
  min-width: 0;
  border: 0 !important;
  padding-left: 12px !important;
  padding-right: 8px !important;
  font-weight: 600 !important;
  font-family: var(--font-mono);
}
.dtx-order-seq.p-invalid { background: var(--status-danger-bg, #fef2f2) !important; }

.dtx-lock-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 42px;
  height: 42px;
  border: 0;
  border-left: 1px solid var(--color-border-subtle, #eae5d9);
  background: var(--color-canvas-soft, #f4efe9);
  color: var(--color-body-mid, #525252);
  cursor: pointer;
  font-size: 16px;
  transition: all .12s;
}
.dtx-lock-btn:hover { background: var(--color-primary-soft, #fff3ec); color: var(--color-primary, #ff4f00); }
.dtx-lock-btn.locked { background: var(--status-warning-solid, #f59e0b); color: #fff; }
.dtx-lock-btn.locked:hover { background: var(--status-warning-text, #d97706); }

.dtx-order-preview {
  min-height: 32px;
  padding: 8px 12px;
  border-top: 1px solid var(--color-border-subtle, #eae5d9);
  background: var(--color-canvas-soft, #f4efe9);
  color: var(--color-body-mid, #525252);
  font-size: 12px;
  font-weight: 600;
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}

.dtx-order-error {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0 4px;
  color: var(--status-danger-solid, #dc2626);
  font-size: 12px;
  font-weight: 500;
}

/* ── Pill Grid (expense categories / payment methods) ── */
.dtx-pill-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 8px;
  max-height: 80px;
  overflow-y: auto;
  padding-right: 2px;
}

.dtx-pill-grid::-webkit-scrollbar {
  width: 4px;
}
.dtx-pill-grid::-webkit-scrollbar-track {
  background: transparent;
}
.dtx-pill-grid::-webkit-scrollbar-thumb {
  background: var(--color-mute, #d8d3c5);
  border-radius: 999px;
}
.dtx-pill-grid::-webkit-scrollbar-thumb:hover {
  background: var(--color-body-mid, #525252);
}

.dtx-pill {
  min-height: 36px;
  padding: 8px 6px;
  border: 1px solid var(--color-mute, #d8d3c5);
  background: #fff;
  border-radius: var(--radius-lg, 12px);
  color: var(--color-body, #383838);
  cursor: pointer;
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  text-align: center;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  position: relative;
  transition: all .15s;
}

.dtx-pill:hover:not(.active):not(:disabled) {
  border-color: var(--color-primary, #ff4f00);
  background: var(--color-primary-soft, #fff3ec);
  color: var(--color-primary, #ff4f00);
}

.dtx-pill:active { transform: scale(.95); }

.dtx-pill.active {
  border-color: var(--color-primary, #ff4f00);
  background: var(--color-primary, #ff4f00);
  color: #fff;
  box-shadow: 0 2px 6px var(--color-primary-shadow, rgba(255, 79, 0, .2));
  font-weight: 600;
}

.dtx-pill:disabled {
  cursor: not-allowed;
  opacity: .6;
}

.dtx-pill-remove {
  position: absolute;
  right: 6px;
  width: 16px;
  height: 16px;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--color-body-mid, #525252);
  font-size: 12px;
  opacity: 0;
  pointer-events: none;
  transition: all .12s;
}
.dtx-pill:hover .dtx-pill-remove,
.dtx-pill:focus-within .dtx-pill-remove {
  opacity: 1;
  pointer-events: auto;
}
.dtx-pill.active .dtx-pill-remove { color: rgba(255, 255, 255, .7); }
.dtx-pill-remove:hover { background: rgba(220, 38, 38, .12); color: var(--status-danger-solid, #dc2626); }
.dtx-pill.active .dtx-pill-remove:hover { background: rgba(255, 255, 255, .2); color: #fff; }

.dtx-pill-add {
  border-style: dashed;
  color: var(--color-primary, #ff4f00);
  border-color: var(--color-primary, #ff4f00);
  background: transparent;
  gap: 4px;
}
.dtx-pill-add:hover { background: var(--color-primary-soft, #fff3ec); }

.dtx-add-inline {
  display: flex;
  grid-column: span 2;
  align-items: center;
  gap: 6px;
}
.dtx-add-inline :deep(.p-inputtext) {
  flex: 1;
  height: 36px !important;
  padding: 4px 10px !important;
  font-size: 13px !important;
  border-radius: var(--radius-md, 8px) !important;
}

.dtx-add-confirm {
  width: 36px;
  height: 36px;
  border: 1px solid var(--color-primary, #ff4f00);
  border-radius: var(--radius-md, 8px);
  background: var(--color-primary, #ff4f00);
  color: #fff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
  transition: background .12s;
}
.dtx-add-confirm:hover { background: var(--color-primary-hover, #e04500); }

.dtx-pill-empty {
  grid-column: 1 / -1;
  color: var(--text-secondary, #525866);
  font-size: 12px;
  font-weight: 500;
  padding: 8px 0;
}

/* ── Preview Tip ── */
.dtx-tip {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 10px 14px;
  border-radius: var(--radius-md, 8px);
  background: var(--color-canvas-soft, #f4efe9);
  border: 1px solid var(--color-border-subtle, #eae5d9);
  font-size: 13px;
  font-weight: 500;
  color: var(--text-primary, #272835);
}
.dtx-tip i { font-size: 16px; }
.tip-success { color: var(--status-success-solid, #16a34a) !important; }
.tip-info { color: var(--color-primary, #ff4f00) !important; }

/* ═══════════════════════════════════════════════
   Color Utilities
   ═══════════════════════════════════════════════ */
.clr-credit { color: var(--color-primary, #ff4f00) !important; }
.clr-clear  { color: var(--status-success-solid, #16a34a) !important; }
.delta-debt { color: var(--status-danger-solid, #dc2626); }
.delta-paid { color: var(--status-success-solid, #16a34a); }
.delta-neutral { color: var(--color-body-mid, #525252); }

/* ═══════════════════════════════════════════════
   Footer
   ═══════════════════════════════════════════════ */
.dtx-btn-cancel {
  background: transparent;
  border: none;
  color: var(--text-primary, #272835);
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  padding: 10px 20px;
  cursor: pointer;
  border-radius: var(--radius-md, 8px);
  transition: all .12s;
}
.dtx-btn-cancel:hover { background: var(--color-canvas-card, #fff); color: var(--color-ink, #201515); }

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
  gap: 5px;
  padding: 4px 8px;
  margin-left: -8px;
  border-radius: var(--radius-sm, 6px);
  background: transparent;
  border: none;
  color: var(--text-secondary, #525866);
  font-family: inherit;
  font-size: 13px;
  font-weight: 400;
  cursor: pointer;
  transition: all .15s ease;
  user-select: none;
}

.dtx-ft-date:hover {
  background: var(--color-canvas-card, #fff);
  color: var(--text-primary, #272835);
  border-color: var(--color-mute, #d8d3c5);
}

.dtx-ft-date i {
  font-size: 15px;
  color: var(--text-secondary, #525866);
  transition: color .15s ease;
}

.dtx-ft-date:hover i {
  color: var(--color-primary, #ff4f00);
}

.dtx-ft-date-val {
  font-family: var(--font-number);
  font-variant-numeric: tabular-nums;
}

:deep(.dtx-ft-datepicker) {
  position: absolute;
  inset: 0;
  opacity: 0;
  width: 100%;
  height: 100%;
  cursor: pointer;
}

:deep(.dtx-ft-datepicker .p-inputtext) {
  width: 100% !important;
  height: 100% !important;
  cursor: pointer !important;
}

.dtx-ft-actions {
  display: flex;
  gap: 10px;
}

:deep(.dtx-btn-continue.p-button) {
  border-color: var(--color-primary, #ff4f00) !important;
  background: #fff !important;
  color: var(--color-primary, #ff4f00) !important;
  font-weight: 500;
  font-size: 13px;
  height: 40px;
  border-radius: var(--radius-md, 8px);
  padding: 0 20px;
}
:deep(.dtx-btn-continue.p-button:hover) {
  background: var(--color-primary-soft, #fff3ec) !important;
}
:deep(.dtx-btn-continue.p-button:disabled) {
  border-color: var(--color-mute, #d8d3c5) !important;
  color: var(--text-disabled, #AEB2BA) !important;
  background: var(--color-canvas-soft, #f4efe9) !important;
  opacity: 1;
}

.dtx-btn-save {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 40px;
  padding: 0 24px;
  background: var(--color-primary, #ff4f00);
  color: #fff;
  border: none;
  border-radius: var(--radius-md, 8px);
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  box-shadow: 0 4px 14px var(--color-primary-shadow, rgba(255, 79, 0, .2));
  transition: all .15s;
}
.dtx-btn-save:hover:not(:disabled) {
  background: var(--color-primary-hover, #e04500);
  transform: scale(1.02);
}
.dtx-btn-save:active:not(:disabled) { transform: scale(.97); }
.dtx-btn-save:disabled {
  background: var(--color-mute, #d8d3c5);
  box-shadow: none;
  cursor: not-allowed;
}
.dtx-btn-save i { font-size: 16px; }

/* ═══════════════════════════════════════════════
   Responsive
   ═══════════════════════════════════════════════ */
@media (max-width: 680px) {
  :global(.dtx-ct) { padding: 0 !important; }
  :global(.dtx-hd) { padding: 22px 20px 14px !important; }
  :global(.dtx-ft) { padding: 14px 20px 22px !important; flex-wrap: wrap; }

  .dtx-ctx { padding: 14px 20px; }
  .dtx-body { padding: 20px; }

  .dtx-ctx-grid { flex-direction: column; gap: 12px; }
  .dtx-ctx-right { align-items: flex-start; }

  .dtx-amount-yen { font-size: 22px; }
  :deep(.dtx-amount-num .p-inputtext) { font-size: 22px; }

  .dtx-order-row {
    grid-template-columns: 1fr;
    height: auto;
  }
  .dtx-order-prefix,
  .dtx-order-date,
  .dtx-order-date :deep(.p-inputtext),
  .dtx-order-date :deep(.p-datepicker-dropdown),
  .dtx-order-seq-wrap,
  .dtx-order-seq {
    width: 100% !important;
    height: 48px !important;
  }
  .dtx-order-date :deep(.p-inputtext),
  .dtx-order-date :deep(.p-datepicker-dropdown),
  .dtx-order-seq-wrap {
    border: 0 !important;
    border-top: 1px solid var(--color-border-subtle, #eae5d9) !important;
  }

  .dtx-pill-grid {
    grid-template-columns: repeat(3, 1fr);
  }

  .dtx-ft-left { width: 100%; }
  .dtx-ft-actions { flex-wrap: wrap; flex: 1; }
  :deep(.dtx-btn-continue.p-button),
  .dtx-btn-save { flex: 1; justify-content: center; }
}
</style>
