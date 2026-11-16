<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import InputText from 'primevue/inputtext'
import InputNumber from 'primevue/inputnumber'
import EntryTypeSplitButton from './EntryTypeSplitButton.vue'
import PaymentMethodDropdown from './PaymentMethodDropdown.vue'
import { expenseSubtypeOf } from '../../domain/accountExpense'
import type { ExpenseSubtype } from '../../types'
import type { AccountEntryType } from '../../types'
import type { ReconciliationRow } from '../../domain/accountReconciliation'
import { reconciliationEntryIssue, reconciliationFingerprint } from '../../domain/accountReconciliation'
import { cloneValue, formatBillNoSuffix, matchFullBillNo, saleOrderPrefix } from '../../composables/account/entryRules'
import { formatSignedMoney } from '../../composables/account/format'

const props = defineProps<{ row: ReconciliationRow, index: number, methods: string[], disabled: boolean, focused: boolean }>()
const emit = defineEmits<{
  save: [entry: ReconciliationRow['entry']]
  toggle: []
  remove: []
  next: []
  focus: []
  special: [type: '定金' | '欠款入账']
  'expense-special': [subtype: ExpenseSubtype]
}>()
type Field = 'entryType' | 'subject' | 'paymentMethod' | 'amount' | 'remark'
const selected = ref<Field | null>(null)
const editing = ref<Field | null>(null)
const element = ref<HTMLTableRowElement | null>(null)
const entry = computed(() => props.row.entry)
const expenseKind = computed(() => expenseSubtypeOf(entry.value))
const specialExpense = computed(() => expenseKind.value === 'LOGISTICS' || expenseKind.value === 'PURCHASE')
const issue = computed(() => reconciliationEntryIssue(entry.value))
const billPrefix = computed(() => `${saleOrderPrefix(entry.value)}-${matchFullBillNo(entry.value.subject)?.[2] || entry.value.date.replace(/-/g, '')}-`)
const billSuffix = computed(() => matchFullBillNo(entry.value.subject)?.[3] || '')
const deposit = computed(() => entry.value.linkedDeposit)
const plainRemark = computed(() => deposit.value?.remark ?? entry.value.remark)

function update(patch: Partial<ReconciliationRow['entry']>) {
  if (props.disabled) return
  const value = { ...cloneValue(entry.value), ...patch }
  value.direction = value.amount < 0 ? 'EXPENSE' : 'INCOME'
  if (value.entryType === '销售单') {
    const match = matchFullBillNo(value.subject)
    if (match) value.subject = `${saleOrderPrefix(value)}-${match[2]}-${match[3]}`
  }
  if (reconciliationFingerprint(value) !== reconciliationFingerprint(entry.value)) emit('save', value)
}
function updateRemark(value: string | undefined) {
  const remark = value ?? ''
  update({ remark, ...(deposit.value ? { linkedDeposit: { ...cloneValue(deposit.value), remark } } : {}) })
}
function updateBill(value: string | undefined, commit = false) {
  const match = matchFullBillNo(value || '')
  const digits = match?.[3] ?? (value || '').replace(/\D/g, '')
  const prefix = match ? `${saleOrderPrefix(entry.value)}-${match[2]}-` : billPrefix.value
  update({ subject: digits ? `${prefix}${commit ? formatBillNoSuffix(digits) : digits}` : '' })
}
async function changeType(type: AccountEntryType) {
  if (props.disabled) return
  if (type === '定金' || type === '欠款入账') { emit('special', type); return }
  if (type === entry.value.entryType) return
  update({ entryType: type, expenseSubtype: type === '费用' ? 'DAILY' : null, purchaseRecordId: null, purchaseItems: [], purchasePayment: undefined, trackingNumbers: [], subject: '', debtLedgerId: null, depositId: null, linkedDeposit: undefined })
  await nextTick()
  void focus('subject')
}
async function changeExpenseSubtype(subtype: ExpenseSubtype) {
  if (props.disabled) return
  if (subtype === 'LOGISTICS' || subtype === 'PURCHASE') { emit('expense-special', subtype); return }
  if (expenseKind.value === subtype) return
  update({entryType:'费用', expenseSubtype:subtype, purchaseRecordId:null, purchaseItems:[], purchasePayment:undefined, trackingNumbers:[], subject:'', debtLedgerId:null, depositId:null, linkedDeposit:undefined})
  await nextTick(); void focus('subject')
}
function showEditor(field: Field) {
  if (field === 'amount' && (entry.value.entryType === '定金' || expenseKind.value === 'PURCHASE')) return false
  return !props.disabled && (editing.value === field || (field === 'amount' ? !entry.value.amount : field === 'subject' ? !entry.value.subject : false))
}
async function focus(field: Field) {
  if (props.disabled) return
  if ((field === 'subject' && (entry.value.entryType === '定金' || entry.value.entryType === '欠款入账'))
    || (field === 'amount' && entry.value.entryType === '定金')) {
    emit('special', entry.value.entryType as '定金' | '欠款入账')
    return
  }
  if (specialExpense.value && (field === 'subject' || expenseKind.value === 'PURCHASE' && (field === 'amount' || field === 'paymentMethod'))) { emit('expense-special', expenseKind.value!); return }
  selected.value = field
  editing.value = field
  await nextTick()
  const control = element.value?.querySelector<HTMLElement>(`[data-field="${field}"] input, [data-field="${field}"] button`)
  control?.focus()
  if (control instanceof HTMLInputElement) control.select()
}
function finish(field: Field) {
  if (field === 'subject' && entry.value.entryType === '销售单') updateBill(billSuffix.value, true)
  else if (field === 'subject' && entry.value.entryType !== '定金' && entry.value.entryType !== '欠款入账') update({ subject: entry.value.subject.trim() })
  if (editing.value === field) editing.value = null
}
function next() {
  editing.value = null
  emit('next')
}
defineExpose({ focus })
</script>

<template>
  <tr ref="element" tabindex="-1" class="is-new reconciliation-entry-row" :class="{ 'is-checked': row.checked, 'is-incomplete': issue, 'is-focused': focused }" :data-entry-key="entry.syncKey" @focusin="emit('focus')">
    <td class="reconciliation-check"><input type="checkbox" :aria-label="`核对 ${entry.subject || '补录流水'}`" :checked="row.checked" :disabled="disabled || Boolean(issue)" @change="emit('toggle')" /></td>
    <td><span class="reconciliation-change-tag tag-new" :title="issue">{{ issue ? '待补全' : '+新增' }}</span></td>
    <td class="reconciliation-muted">#{{ index + 1 }}</td>
    <td data-field="entryType">
      <EntryTypeSplitButton :type="entry.entryType" :expense-subtype="entry.expenseSubtype" :selected="selected === 'entryType'" :disabled="disabled"
        @select="selected = 'entryType'" @change="changeType" @expense-change="changeExpenseSubtype" @click-main="focus('subject')" @dblclick-main="focus('subject')" />
    </td>
    <td data-field="subject" class="reconciliation-entry-subject">
      <button v-if="specialExpense" type="button" class="reconciliation-cell-view logistics-ledger-subject" :disabled="disabled" :title="entry.subject" @click="focus('subject')">
        <span class="logistics-ledger-label">{{ entry.subject || (expenseKind === 'LOGISTICS' ? '录入物流单号' : '选择调货记录') }}</span><span class="logistics-ledger-count">{{ expenseKind === 'LOGISTICS' ? `${entry.trackingNumbers?.length || 0}个单号` : `${entry.purchaseItems?.length || (entry.purchaseRecordId ? 1 : 0)}笔调货` }}</span>
      </button>
      <button v-else-if="entry.entryType === '欠款入账' || entry.entryType === '定金'" type="button" class="reconciliation-cell-view" :disabled="disabled" :title="entry.subject" @click="focus('subject')">
        <FluentIcon :name="entry.entryType === '定金' ? 'money' : 'link'" :size="12" />
        {{ entry.subject || (entry.entryType === '定金' ? '录入定金信息' : '选择欠款地址') }}
      </button>
      <div v-else-if="entry.entryType === '销售单' && showEditor('subject')" class="reconciliation-bill-control">
        <span>{{ billPrefix }}</span><InputText :model-value="billSuffix" aria-label="销售 / 退货单号尾号" placeholder="0001" inputmode="numeric"
          @update:model-value="updateBill" @focus="editing = 'subject'" @blur="finish('subject')" @keydown.enter.prevent="finish('subject'); focus('paymentMethod')" />
      </div>
      <InputText v-else-if="showEditor('subject')" :model-value="entry.subject" aria-label="补录科目" placeholder="输入科目名称" maxlength="200"
        @update:model-value="update({ subject: $event ?? '' })" @focus="editing = 'subject'" @blur="finish('subject')" @keydown.enter.prevent="focus('paymentMethod')" />
      <button v-else type="button" class="reconciliation-cell-view" :class="{ 'is-selected': selected === 'subject' }" :disabled="disabled" :title="entry.subject"
        @click="selected = 'subject'" @dblclick="focus('subject')" @keydown.enter.prevent="focus('subject')">{{ entry.subject }}</button>
    </td>
    <td data-field="paymentMethod">
      <PaymentMethodDropdown :method="entry.paymentMethod" :options="methods" :selected="selected === 'paymentMethod'" :disabled="disabled"
        @select="selected = 'paymentMethod'" @change="expenseKind === 'PURCHASE' ? emit('expense-special', 'PURCHASE') : entry.entryType === '定金' ? emit('special', '定金') : update({ paymentMethod: $event })" />
    </td>
    <td data-field="amount" class="reconciliation-money" :class="entry.amount >= 0 ? 'is-income' : 'is-expense'">
      <InputNumber v-if="showEditor('amount')" :model-value="entry.amount || null" aria-label="补录金额，收入为正，支出为负" placeholder="0.00" locale="zh-CN"
        :min-fraction-digits="2" :max-fraction-digits="2" :min="entry.entryType === '定金' ? 0 : undefined"
        @input="update({ amount: Number($event.value || 0) })" @update:model-value="update({ amount: $event ?? 0 })"
        @focus="editing = 'amount'" @blur="finish('amount')" @keydown.enter.prevent="focus('remark')" />
      <button v-else type="button" class="reconciliation-cell-view reconciliation-cell-amount" :class="[entry.amount >= 0 ? 'is-income' : 'is-expense', { 'is-selected': selected === 'amount' }]"
        :disabled="disabled" @click="selected = 'amount'" @dblclick="focus('amount')" @keydown.enter.prevent="focus('amount')">{{ formatSignedMoney(entry.amount) }}</button>
    </td>
    <td data-field="remark">
      <InputText v-if="showEditor('remark')" :model-value="plainRemark" aria-label="补录备注" placeholder="输入备注" maxlength="2000"
        @update:model-value="updateRemark" @blur="finish('remark')" @keydown.enter.prevent="next" />
      <button v-else type="button" class="reconciliation-cell-view" :class="{ 'is-selected': selected === 'remark' }" :disabled="disabled" :title="plainRemark"
        @click="plainRemark ? selected = 'remark' : focus('remark')" @dblclick="focus('remark')" @keydown.enter.prevent="focus('remark')">{{ plainRemark || '—' }}</button>
    </td>
    <td class="reconciliation-row-actions"><button type="button" class="reconciliation-row-btn reconciliation-row-btn--delete" aria-label="删除补录流水" title="删除补录流水" :disabled="disabled" @click="emit('remove')"><FluentIcon name="delete" :size="14" /></button></td>
  </tr>
</template>
