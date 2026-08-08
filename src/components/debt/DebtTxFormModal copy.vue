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
import SelectButton from 'primevue/selectbutton'
import Button from 'primevue/button'
import { avatarColor, customerInitial } from '../../services/debtService'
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
const DEBT_TYPE_OPTIONS = [
  { label: '销售单', value: 'order' as const },
  { label: '费用',   value: 'expense' as const },
]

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

const previewNetDelta = computed(() => {
  if (!props.ledger) return 0
  return previewBalance.value - props.ledger.total
})

const previewNetDeltaText = computed(() => {
  const delta = previewNetDelta.value
  if (delta === 0) return '¥0'
  const sign = delta < 0 ? '-' : '+'
  return `${sign}¥${Math.abs(delta).toLocaleString()}`
})

const previewNetDeltaClass = computed(() => {
  if (previewNetDelta.value > 0) return 'delta-debt'
  if (previewNetDelta.value < 0) return 'delta-paid'
  return 'delta-neutral'
})

const previewDeltaText = previewNetDeltaText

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
          class="tx-dialog" :pt="{ header: { class: 'tx-dlg-header' }, content: { class: 'tx-dlg-content' }, footer: { class: 'tx-dlg-footer' } }">
    <template #header>
      <div class="tx-header">
        <div class="tx-header-icon" :class="currentMode === 'DEBT' ? 'icon-debt' : 'icon-paid'">
          <i :class="currentMode === 'DEBT' ? 'ti ti-receipt' : 'ti ti-cash'"></i>
        </div>
        <div class="tx-header-text">
          <div class="tx-header-title">流水管理</div>
          <div class="tx-header-sub">
            {{ editingTx ? '编辑当前流水记录' : (currentMode === 'DEBT' ? '为该账本登记一笔欠款' : '为该账本登记一笔收款') }}
          </div>
        </div>
      </div>
    </template>

    <div class="tx-panel">
      <div class="tx-tabs" role="tablist" aria-label="流水类型">
        <button type="button" class="tx-tab" data-mode="DEBT" role="tab"
                :aria-selected="currentMode === 'DEBT'"
                :tabindex="currentMode === 'DEBT' ? 0 : -1"
                :class="{ active: currentMode === 'DEBT', 'tab-debt': currentMode === 'DEBT' }"
                :disabled="isReminderEdit"
                @keydown="onModeTabKeydown"
                @click="switchMode('DEBT')">
          <i class="ti ti-arrow-down-right"></i>
          <span>记欠款</span>
        </button>
        <button type="button" class="tx-tab" data-mode="PAYMENT" role="tab"
                :aria-selected="currentMode === 'PAYMENT'"
                :tabindex="currentMode === 'PAYMENT' ? 0 : -1"
                :class="{ active: currentMode === 'PAYMENT', 'tab-paid': currentMode === 'PAYMENT' }"
                @keydown="onModeTabKeydown"
                @click="switchMode('PAYMENT')">
          <i class="ti ti-arrow-up-left"></i>
          <span>记收款</span>
        </button>
        <div class="tx-tab-indicator" :class="currentMode === 'DEBT' ? 'pos-left' : 'pos-right'"></div>
      </div>

      <div v-if="ledger" class="ctx">
        <div class="ctx-avatar" :style="{ background: avatarColor(ledger.customerId) }">{{ customerInitial(ledger.customer, ledger.type) }}</div>
        <div class="ctx-meta">
          <div class="ctx-addr">{{ ledger.address }}</div>
          <div class="ctx-cust">{{ ledger.customer }}</div>
        </div>
        <div class="ctx-total">
          <div class="ctx-total-label">{{ ledger.total < 0 ? '客户结余' : '当前待收' }}</div>
          <div class="ctx-total-value" :class="ledger.total < 0 ? 'num-credit' : (ledger.total === 0 ? 'num-clear' : '')">
            ¥{{ Math.abs(ledger.total).toLocaleString() }}
          </div>
        </div>
      </div>

      <div class="tx-form">
        <div v-if="currentMode === 'DEBT'" class="field">
          <label class="lbl">单据类型</label>
          <SelectButton v-model="form.debtType" :options="DEBT_TYPE_OPTIONS" option-label="label" option-value="value"
                        size="small" :allow-empty="false" />
        </div>

        <div class="form-row first-row">
          <div class="field">
            <label class="lbl">记账日期 <span class="req">*</span></label>
            <DatePicker v-model="form.date" date-format="yy-mm-dd" class="tx-date-picker" show-icon />
          </div>
          <div class="field">
            <label class="lbl">{{ currentMode === 'DEBT' ? '单据金额' : '收款金额' }} <span class="req">*</span></label>
            <div class="amount-action-row">
              <InputNumber ref="amountInput" v-model="form.amount" :min="currentMode === 'PAYMENT' ? 0 : undefined" :max-fraction-digits="2" placeholder="0.00"
                           mode="currency" currency="CNY" locale="zh-CN" :show-buttons="false" class="full"
                           :disabled="isReminderEdit || isDepositDeduction"
                           :class="currentMode === 'DEBT' ? 'amt-debt' : 'amt-paid'"
                           :pt="{ pcInputText: { root: { autofocus: true } } }"
                           @keydown.enter.prevent="focusNextTxInput('amount')" />
              <Button
                v-if="currentMode === 'PAYMENT' && (!editingTx || isDepositDeduction)"
                type="button"
                icon="ti ti-coins"
                :label="isDepositDeduction ? '更换定金' : '定金'"
                severity="secondary"
                outlined
                class="deposit-pick-btn"
                @click="emit('openDepositPicker')"
              />
            </div>
          </div>
        </div>

        <div v-if="currentMode === 'DEBT' && form.debtType === 'order'" class="field">
          <label class="lbl">销售单号<span class="req">*</span></label>
          <div class="order-builder">
            <div class="order-number-row">
              <span class="order-prefix" :class="orderPrefix === 'XSTHD' ? 'return' : 'out'">{{ orderPrefix }}</span>
              <DatePicker v-model="form.orderDate" date-format="yy-mm-dd" class="order-date-picker" show-icon />
              <span class="order-seq-wrap" :class="{ 'is-locked': orderDateLocked }">
                <InputText ref="orderSeqInput" v-model="form.orderSeq" placeholder="单号(自动补全)" class="order-seq" :class="{ 'p-invalid': orderSeqInvalid }"
                           @keydown.enter.prevent="focusNextTxInput('orderSeq')" />
                <button
                  type="button"
                  class="order-date-lock-btn"
                  :class="{ 'is-locked': orderDateLocked }"
                  :aria-pressed="orderDateLocked"
                  :aria-label="orderDateLocked ? '取消锁定销售单日期' : '锁定销售单日期'"
                  @click="toggleOrderDateLock"
                >
                  <i :class="orderDateLocked ? 'ti ti-lock' : 'ti ti-lock-open'"></i>
                </button>
              </span>
            </div>
            <div class="order-preview">完整单号预览：{{ generatedOrderNo }}</div>
            <small v-if="orderSeqInvalid" class="order-error">
              <i class="ti ti-alert-triangle"></i>销售单号数字最多 4 位
            </small>
          </div>
        </div>

        <div v-if="currentMode === 'DEBT' && form.debtType === 'expense'" class="field">
          <label class="lbl">费用类目 <span class="req">*</span></label>
          <div class="expense-tags method-grid" role="radiogroup" aria-label="费用类目">
            <button v-for="c in expenseCategories" :key="c" type="button"
                    :class="['expense-tag', 'method-card', { active: form.expenseCategory === c }]"
                    role="radio"
                    :aria-checked="form.expenseCategory === c"
                    :tabindex="form.expenseCategory === c ? 0 : -1"
                    @keydown="onOptionRadioKeydown($event, expenseCategories, c, selectExpenseCategory, '.expense-tag.method-card')"
                    @click="selectExpenseCategory(c)">
              <span>{{ c }}</span>
              <i class="ti ti-x expense-tag-remove" role="button" tabindex="-1" :aria-label="`删除类目 ${c}`" @click.stop="removeExpenseCategory(c)"></i>
            </button>
            <span v-if="addingExpenseCategory" class="expense-add-inline">
              <InputText v-model="newExpenseCategory" placeholder="新类目" size="small"
                         @keydown.enter.prevent="saveExpenseCategory"
                         @keydown.esc.prevent="addingExpenseCategory = false" />
              <button type="button" class="expense-mini-btn" @click="saveExpenseCategory">
                <i class="ti ti-check"></i>
              </button>
            </span>
            <button v-else type="button" class="expense-add-btn method-card" @click="startAddExpenseCategory">
              <i class="ti ti-plus"></i>新增
            </button>
          </div>
        </div>

        <div v-if="currentMode === 'PAYMENT'" class="field">
          <label class="lbl">收款方式 <span class="req">*</span></label>
          <div class="method-grid" role="radiogroup" aria-label="收款方式">
            <button v-for="m in paymentMethods" :key="m" type="button"
                    :class="['method-card', 'payment-method-card', { active: form.method === m }]"
                    role="radio"
                    :aria-checked="form.method === m"
                    :tabindex="form.method === m ? 0 : -1"
                    :disabled="isDepositDeduction"
                    @keydown="onOptionRadioKeydown($event, paymentMethods, m, selectPaymentMethod, '.payment-method-card')"
                    @click="selectPaymentMethod(m)">{{ m }}</button>
            <span v-if="!paymentMethods.length" class="method-empty">未配置付款方式，请前往系统设置添加</span>
          </div>
        </div>

        <div class="field">
          <label class="lbl">备注 <span class="lbl-hint">(选填)</span></label>
          <Textarea ref="remarkInput" v-model="form.remark" placeholder="经手人 / 货品概要..." rows="2" auto-resize class="full"
                    @keydown.enter.prevent="focusNextTxInput('remark')" />
        </div>

        <div v-if="ledger" class="preview" :class="currentMode === 'DEBT' ? 'pv-debt' : 'pv-paid'">
          <div class="preview-flow">
            <div class="preview-step">
              <div class="preview-step-label">当前</div>
              <div class="preview-step-value" :class="ledger.total < 0 ? 'num-credit' : ''">
                {{ ledger.total < 0 ? '结余 ¥' + Math.abs(ledger.total).toLocaleString() : '¥' + ledger.total.toLocaleString() }}
              </div>
            </div>
            <div class="preview-delta-wrap">
              <span class="preview-delta" :class="previewNetDeltaClass">
                {{ previewDeltaText }}
              </span>
              <i class="ti ti-arrow-right preview-arrow"></i>
            </div>
            <div class="preview-step align-right">
              <div class="preview-step-label">变动后</div>
              <div class="preview-step-value"
                   :class="previewBalance > 0 ? 'num-debt' : (previewBalance < 0 ? 'num-credit' : 'num-clear')">
                {{ previewBalance < 0 ? '结余 ¥' + Math.abs(previewBalance).toLocaleString() : '¥' + previewBalance.toLocaleString() }}
              </div>
            </div>
          </div>
          <div v-if="!(form.amount ?? 0)" class="preview-tip tip-muted">
            <i class="ti ti-info-circle"></i>输入金额后将自动计算变动后的账本余额
          </div>
          <div v-else-if="currentMode === 'PAYMENT' && previewBalance === 0" class="preview-tip tip-clear">
            <i class="ti ti-circle-check"></i>此次收款将清零账本
          </div>
          <div v-else-if="currentMode === 'PAYMENT' && previewBalance < 0" class="preview-tip tip-credit">
            <i class="ti ti-info-circle"></i>本次收款超出待收，将形成 ¥{{ Math.abs(previewBalance).toLocaleString() }} 客户结余，可抵扣后续欠款
          </div>
          <div v-else class="preview-tip tip-muted">
            <i class="ti ti-calculator"></i>保存后账本余额将按上方金额更新
          </div>
        </div>
      </div>
    </div>

    <template #footer>
      <Button label="取消" severity="secondary" outlined class="tx-cancel-btn" @click="emit('close')" />
      <Button v-if="!editingTx" label="保存并继续"
              icon="ti ti-copy-plus" :disabled="!canSave"
              severity="secondary" outlined class="save-continue-btn" @click="doSave(false)" />
      <Button :label="editingTx ? '保存修改' : '保存并关闭'"
              icon="ti ti-device-floppy" :disabled="!canSave"
              :severity="currentMode === 'DEBT' ? 'danger' : 'success'" @click="doSave(true)" />
    </template>
  </Dialog>
</template>
<style scoped>
:deep(.tx-dialog) {
  border-radius: 11px;
  overflow: hidden;
  box-shadow: 0 14px 35px rgba(15, 23, 42, .25);
}

:deep(.tx-dlg-header) {
  padding: 0 !important;
  border-bottom: 0;
}

:deep(.tx-dlg-content) {
  padding: 0 23px 0 !important;
  overflow: visible;
}

:deep(.tx-dlg-footer) {
  display: flex;
  justify-content: flex-end;
  gap: 9px;
  padding: 15px 23px 23px !important;
  border-top: 1px solid #e5eaf1;
  background: #fbfcfe;
}

:deep(.tx-dlg-footer .p-button) {
  min-width: 102px;
  height: 39px;
  border-radius: 6px;
  font-weight: 700;
}

:deep(.tx-dlg-footer .tx-cancel-btn.p-button:not(:disabled)) {
  border-color: #94a3b8 !important;
  background: #f1f5f9 !important;
  color: #334155 !important;
}

:deep(.tx-dlg-footer .tx-cancel-btn.p-button:not(:disabled):hover) {
  border-color: #64748b !important;
  background: #e2e8f0 !important;
  color: #0f172a !important;
}

:deep(.tx-dlg-footer .save-continue-btn.p-button:not(:disabled)) {
  border-color: #2563eb !important;
  background: #fff !important;
  color: #2563eb !important;
  box-shadow: none;
}

:deep(.tx-dlg-footer .save-continue-btn.p-button:not(:disabled):hover) {
  border-color: #1d4ed8 !important;
  background: #eff6ff !important;
  color: #1d4ed8 !important;
}

:deep(.tx-dlg-footer .save-continue-btn.p-button:disabled) {
  border-color: #e2e8f0 !important;
  background: #f8fafc !important;
  color: #94a3b8 !important;
  box-shadow: none;
  opacity: 1;
}

.tx-header {
  display: flex;
  align-items: center;
  gap: 14px;
  width: 100%;
  padding: 23px 23px 18px;
}

.tx-header-icon {
  width: 39px;
  height: 39px;
  border-radius: 9px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #fff;
  font-size: 19px;
  flex-shrink: 0;
  transition: all .25s ease;
}

.tx-header-icon.icon-debt {
  background: linear-gradient(135deg, #ef2333 0%, #ff6b76 100%);
  box-shadow: 0 6px 14px rgba(239, 35, 51, .28);
}

.tx-header-icon.icon-paid {
  background: linear-gradient(135deg, #059669 0%, #34d399 100%);
  box-shadow: 0 6px 14px rgba(5, 150, 105, .25);
}

.tx-header-title {
  font-size: 19px;
  line-height: 1.1;
  font-weight: 800;
  color: #111827;
}

.tx-header-sub {
  margin-top: 6px;
  font-size: 12px;
  font-weight: 600;
  color: #8a95a6;
}

.tx-panel {
  border: 1px solid #dbe1ea;
  border-radius: 7px;
  overflow: hidden;
  background: #fff;
}

.tx-tabs {
  position: relative;
  display: grid;
  grid-template-columns: 1fr 1fr;
  background: #f8fafc;
  border-bottom: 1px solid #dbe1ea;
}

.tx-tab {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 9px;
  height: 42px;
  background: transparent;
  border: none;
  cursor: pointer;
  font-family: inherit;
  font-size: 13px;
  font-weight: 800;
  color: #64748b;
  transition: color .2s ease;
}

.tx-tab i {
  font-size: 14px;
}

.tx-tab:hover {
  color: #334155;
}

.tx-tab.active.tab-debt {
  color: #dc2626;
}

.tx-tab.active.tab-paid {
  color: #047857;
}

.tx-tab-indicator {
  position: absolute;
  bottom: 0;
  width: 50%;
  height: 2px;
  transition: transform .25s ease, background .25s ease;
}

.tx-tab-indicator.pos-left {
  transform: translateX(0);
  background: #ef2333;
}

.tx-tab-indicator.pos-right {
  transform: translateX(100%);
  background: #047857;
}

.ctx {
  display: flex;
  align-items: center;
  gap: 14px;
  min-height: 62px;
  margin: 12px 12px 0;
  padding: 11px 12px;
  background: linear-gradient(135deg, #fbfcfe 0%, #f7f9fc 100%);
  border: 1px solid #dbe1ea;
  border-radius: 7px;
  box-shadow: 0 6px 14px rgba(15, 23, 42, .04);
}

.ctx-avatar {
  width: 39px;
  height: 39px;
  border-radius: 8px;
  color: #fff;
  font-weight: 800;
  font-size: 15px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  box-shadow: 0 5px 11px rgba(15, 23, 42, .12);
}

.ctx-meta {
  flex: 1;
  min-width: 0;
}

.ctx-addr {
  font-size: 16px;
  line-height: 1.2;
  font-weight: 800;
  color: #172033;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ctx-cust {
  margin-top: 6px;
  font-size: 12px;
  font-weight: 700;
  color: #788394;
}

.ctx-total {
  text-align: right;
  flex-shrink: 0;
}

.ctx-total-label {
  font-size: 11px;
  font-weight: 800;
  color: #7c8798;
}

.ctx-total-value {
  margin-top: 6px;
  font-size: 20px;
  line-height: 1;
  font-weight: 900;
  color: #b91c1c;
  font-variant-numeric: tabular-nums;
}

.tx-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 14px 12px 15px;
}

.form-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 18px;
  align-items: start;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.lbl {
  font-size: 12px;
  line-height: 1.15;
  font-weight: 800;
  color: #475569;
}

.lbl-hint {
  color: #9aa5b5;
  font-weight: 700;
}

.req {
  color: #ef2333;
  margin-left: 4px;
}

.full,
.tx-date-picker {
  width: 100%;
}

.amount-action-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
  align-items: stretch;
}

.deposit-pick-btn {
  height: 36px;
  flex-shrink: 0;
}

:deep(.p-inputtext),
:deep(.p-inputnumber),
:deep(.p-inputnumber-input),
:deep(.p-datepicker),
:deep(textarea.p-inputtextarea) {
  width: 100%;
}

:deep(.p-inputtext),
:deep(.p-inputnumber-input),
:deep(textarea.p-inputtextarea) {
  border-color: #cfd6e1;
  border-radius: 5px;
  color: #334155;
  font-size: 13px;
  font-weight: 500;
  box-shadow: none;
}

:deep(.p-inputtext),
:deep(.p-inputnumber-input) {
  height: 36px;
  padding: 0 11px;
}

:deep(.p-datepicker-dropdown) {
  width: 36px;
  border-color: #cfd6e1;
  color: #475569;
}

:deep(textarea.p-inputtextarea) {
  min-height: 56px;
  padding: 11px;
  resize: vertical;
}

:deep(.p-inputtext:enabled:focus),
:deep(.p-inputnumber-input:enabled:focus),
:deep(textarea.p-inputtextarea:enabled:focus) {
  border-color: #94a3b8;
  box-shadow: 0 0 0 3px rgba(148, 163, 184, .16);
}

:deep(.p-selectbutton) {
  width: 100%;
}

:deep(.p-selectbutton .p-togglebutton) {
  flex: 1;
  height: 30px;
  border-color: #cfd6e1;
  color: #475569;
  font-size: 12px;
  font-weight: 800;
}

:deep(.p-selectbutton .p-togglebutton:first-child) {
  border-radius: 7px 0 0 7px;
}

:deep(.p-selectbutton .p-togglebutton:last-child) {
  border-radius: 0 7px 7px 0;
}

:deep(.p-selectbutton .p-togglebutton.p-togglebutton-checked) {
  background: #fff1f2;
  border-color: #cfd6e1;
  color: #dc2626;
}

:deep(.amt-debt input) {
  color: #b91c1c;
  font-weight: 800;
}

:deep(.amt-paid input) {
  color: #047857;
  font-weight: 800;
}

:deep(.amt-paid .p-inputnumber-input:disabled) {
  background: #fff !important;
  color: #047857 !important;
  opacity: 1;
  -webkit-text-fill-color: #047857;
}

.order-builder {
  display: flex;
  flex-direction: column;
  border: 1px solid #cfd6e1;
  border-radius: 5px;
  overflow: hidden;
  background: #fff;
}

.order-number-row {
  display: grid;
  grid-template-columns: 63px 165px minmax(0, 1fr);
  align-items: stretch;
  min-width: 0;
  height: 39px;
  background: #fff;
}

.order-prefix {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #fff;
  font-size: 13px;
  font-weight: 900;
  letter-spacing: .2px;
}

.order-prefix.out {
  background: #ef2333;
}

.order-prefix.return {
  background: #d97706;
}

.order-date-picker {
  width: 165px;
  min-width: 0;
}

.order-date-picker :deep(.p-inputtext),
.order-date-picker :deep(.p-datepicker-dropdown),
.order-seq-wrap,
.order-seq {
  height: 39px;
  border-top: 0 !important;
  border-bottom: 0 !important;
  border-radius: 0 !important;
  box-shadow: none !important;
}

.order-date-picker :deep(.p-inputtext) {
  border-left: 0 !important;
  font-size: 13px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.order-date-picker :deep(.p-datepicker-dropdown) {
  border-right: 1px solid #cfd6e1 !important;
}

.order-seq {
  min-width: 0;
  border: 0 !important;
  padding-left: 12px !important;
  padding-right: 8px !important;
  font-weight: 700;
}

.order-seq.p-invalid {
  background: #fef2f2;
}

.order-seq-wrap {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 39px;
  min-width: 0;
  background: #fff;
}

.order-seq-wrap.is-locked {
  background: #fffbeb;
}

.order-seq-wrap.is-locked .order-seq {
  background: #fffbeb;
}

.order-date-lock-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 39px;
  height: 39px;
  border: 0;
  border-left: 1px solid #cfd6e1;
  background: #f8fafc;
  color: #64748b;
  cursor: pointer;
  font-size: 15px;
  transition: background-color .12s, color .12s;
}

.order-date-lock-btn:hover {
  background: #eef2f7;
  color: #334155;
}

.order-date-lock-btn.is-locked {
  background: #f59e0b;
  color: #fff;
}

.order-date-lock-btn.is-locked:hover {
  background: #d97706;
  color: #fff;
}

.order-preview {
  min-height: 30px;
  padding: 8px 11px;
  border-top: 1px solid #e5eaf1;
  background: #fbfcfe;
  color: #64748b;
  font-size: 12px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.order-error {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 11px 8px;
  color: #dc2626;
  font-size: 10px;
  font-weight: 700;
}

.method-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}

.method-card {
  min-height: 33px;
  padding: 8px 9px;
  border: 1.5px solid #d7dee8;
  background: #fff;
  border-radius: 6px;
  color: #475569;
  cursor: pointer;
  font-family: inherit;
  font-size: 12px;
  font-weight: 800;
  transition: all .15s;
}

.method-card:hover {
  border-color: #94a3b8;
  background: #f8fafc;
}

.method-card:disabled {
  cursor: not-allowed;
  opacity: .72;
}

.method-card.active {
  border-color: #10b981;
  background: #ecfdf5;
  color: #065f46;
  box-shadow: 0 0 0 3px rgba(16, 185, 129, .1);
}

.expense-tags.method-grid {
  display: grid;
  flex-wrap: initial;
  align-items: stretch;
}

.expense-tag.method-card {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}

.expense-tag-remove {
  width: 14px;
  height: 14px;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #94a3b8;
  font-size: 10px;
  opacity: 0;
  pointer-events: none;
  transition: opacity .12s, background-color .12s, color .12s;
}

.expense-tag.method-card:hover .expense-tag-remove,
.expense-tag.method-card:focus-within .expense-tag-remove {
  opacity: 1;
  pointer-events: auto;
}

.expense-tag-remove:hover {
  background: rgba(220, 38, 38, .1);
  color: #dc2626;
}

.expense-add-btn.method-card {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  border-style: dashed;
}

.expense-add-inline {
  display: flex;
  grid-column: span 2;
  gap: 6px;
}

.expense-mini-btn {
  width: 36px;
  height: 36px;
  border: 1px solid #a7f3d0;
  border-radius: 6px;
  background: #ecfdf5;
  color: #047857;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.preview {
  padding: 14px 17px;
  border: 1px solid #dbe1ea;
  border-radius: 6px;
  background: #fbfcfe;
}

.preview.pv-debt,
.preview.pv-paid {
  border-color: #dbe1ea;
  background: #fbfcfe;
}

.preview-flow {
  display: grid;
  grid-template-columns: 1fr 1.4fr 1fr;
  align-items: center;
  gap: 12px;
}

.preview-step {
  min-width: 0;
  padding: 0 2px;
}

.preview-step + .preview-step {
  border-left: 1px solid #dbe1ea;
}

.preview-step.align-right {
  text-align: right;
  border-left: 1px solid #dbe1ea;
  padding-left: 17px;
}

.preview-step-label {
  font-size: 11px;
  font-weight: 800;
  color: #7c8798;
}

.preview-step-value {
  margin-top: 8px;
  color: #334155;
  font-size: 17px;
  line-height: 1;
  font-weight: 900;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.preview-delta-wrap {
  min-height: 41px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 5px;
  border-left: 1px solid #dbe1ea;
}

.preview-delta {
  min-width: 47px;
  padding: 3px 9px;
  border-radius: 999px;
  background: #fff;
  border: 1px solid;
  font-size: 11px;
  line-height: 1.25;
  text-align: center;
  font-weight: 900;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.preview-delta.delta-debt {
  color: #dc2626;
  border-color: #fecaca;
  background: #fff7f7;
}

.preview-delta.delta-paid {
  color: #047857;
  border-color: #a7f3d0;
  background: #f0fdf4;
}

.preview-delta.delta-neutral {
  color: #64748b;
  border-color: #cbd5e1;
  background: #f8fafc;
}

.preview-arrow {
  color: #a8b3c3;
  font-size: 17px;
  line-height: 1;
}

.preview-tip {
  margin-top: 12px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: #64748b;
  font-size: 12px;
  font-weight: 700;
}

.preview-tip i {
  font-size: 14px;
}

.preview-tip.tip-clear {
  color: #047857;
}

.preview-tip.tip-credit {
  color: #2563eb;
}

.preview-tip.tip-muted {
  color: #64748b;
}

.num-debt {
  color: #b91c1c !important;
}

.num-clear,
.num-credit {
  color: #16875a !important;
}

.method-empty {
  grid-column: 1 / -1;
  color: #94a3b8;
  font-size: 11px;
  font-weight: 700;
  padding: 6px 0;
}

@media (max-width: 680px) {
  :deep(.tx-dlg-content) {
    padding: 0 18px !important;
  }

  :deep(.tx-dlg-footer) {
    padding: 16px 18px 22px !important;
    flex-wrap: wrap;
  }

  :deep(.tx-dlg-footer .p-button) {
    flex: 1 1 100%;
  }

  .tx-header {
    padding: 22px 18px 18px;
  }

  .tx-header-title {
    font-size: 22px;
  }

  .tx-panel {
    border-radius: 8px;
  }

  .ctx {
    align-items: flex-start;
    flex-wrap: wrap;
  }

  .ctx-total {
    width: 100%;
    text-align: left;
  }

  .form-row,
  .method-grid,
  .order-number-row,
  .preview-flow {
    grid-template-columns: 1fr;
  }

  .order-number-row {
    height: auto;
  }

  .order-prefix,
  .order-date-picker,
  .order-date-picker :deep(.p-inputtext),
  .order-date-picker :deep(.p-datepicker-dropdown),
  .order-seq {
    width: 100%;
    height: 48px;
  }

  .order-date-picker :deep(.p-inputtext),
  .order-date-picker :deep(.p-datepicker-dropdown),
  .order-seq {
    border: 0 !important;
    border-top: 1px solid #e5eaf1 !important;
  }

  .preview-delta-wrap,
  .preview-step.align-right {
    border-left: 0;
    padding-left: 0;
    text-align: left;
  }
}
</style>
