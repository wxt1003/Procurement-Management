<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import Select from 'primevue/select'
import InputNumber from 'primevue/inputnumber'
import InputText from 'primevue/inputtext'
import Textarea from 'primevue/textarea'
import EntryTypeSplitButton from './EntryTypeSplitButton.vue'
import { expenseSubtypeOf } from '../../domain/accountExpense'
import type { ExpenseSubtype } from '../../types'
import type { ReconciliationRow } from '../../domain/accountReconciliation'
import type { AccountEntryType, Ledger, LinkedDepositDraft } from '../../types'
import { getLedgers } from '../../services/debtService'
import { useConfirmDialog } from '../../composables/useConfirmDialog'
import { buildDebtEntrySubject, cloneValue, createAccountEntrySyncKey, isSalesPaymentRow, isPurchasePaymentRow, matchFullBillNo, formatBillNoSuffix } from '../../composables/account/entryRules'
import { applyDepositToEntryRow, findDepositRecordForRow } from '../../composables/account/depositLink'
import { errMsg } from '../../utils/errors'

const props = defineProps<{
  visible: boolean
  entry: ReconciliationRow['entry'] | null
  date: string
  method: string
  methods: string[]
}>()
const emit = defineEmits<{
  close: []
  save: [entry: ReconciliationRow['entry']]
  special: [entry: ReconciliationRow['entry'], type: AccountEntryType]
  'expense-special': [entry: ReconciliationRow['entry'], subtype: ExpenseSubtype]
}>()
const { askConfirm } = useConfirmDialog()
const draft = ref<ReconciliationRow['entry'] | null>(null)
const amount = ref<number | null>(null)
const deposit = ref<LinkedDepositDraft | null>(null)
const error = ref('')
const loading = ref(false)
const sourceError = ref(false)
const ledgers = ref<Ledger[]>([])
const lockedSale = computed(() => Boolean(draft.value && (isSalesPaymentRow(draft.value) || isPurchasePaymentRow(draft.value))))
const paymentOptions = computed(() => [...new Set([...props.methods, draft.value?.paymentMethod || ''])].filter(Boolean))
let loadId = 0

function changeType(type: AccountEntryType) {
  if (!draft.value || lockedSale.value) return
  if (type === '定金' || type === '欠款入账') {
    emit('special', { ...cloneValue(draft.value), amount: amount.value ?? 0 }, type)
    return
  }
  Object.assign(draft.value, {entryType:type, expenseSubtype:type === '费用' ? 'DAILY' : null, purchaseRecordId:null, purchaseItems:[], purchasePayment:undefined, trackingNumbers:[], subject:''})
}

function changeExpenseSubtype(subtype: ExpenseSubtype) {
  if (!draft.value || lockedSale.value) return
  if (subtype === 'PURCHASE' || subtype === 'LOGISTICS') {emit('expense-special', {...cloneValue(draft.value), amount:amount.value ?? 0}, subtype);return}
  if (expenseSubtypeOf(draft.value) === subtype) return
  Object.assign(draft.value,{entryType:'费用',expenseSubtype:subtype,purchaseRecordId:null,purchaseItems:[],purchasePayment:undefined,trackingNumbers:[],subject:''})
}

watch(() => props.visible, async visible => {
  const id = ++loadId
  if (!visible) return
  error.value = ''
  loading.value = true
  sourceError.value = false
  const key = createAccountEntrySyncKey()
  draft.value = props.entry ? cloneValue(props.entry) : {
    id: key, syncKey: key, date: props.date, entryType: '费用', direction: 'EXPENSE',
    subject: '', paymentMethod: props.method || props.methods[0] || '', amount: 0, remark: '',
  }
  amount.value = props.entry?.amount ?? null
  deposit.value = draft.value.linkedDeposit ? cloneValue(draft.value.linkedDeposit) : null
  try {
    if (draft.value.entryType === '定金' && !deposit.value) {
      const record = await findDepositRecordForRow(draft.value)
      if (id !== loadId) return
      if (!record) throw new Error('未找到对应定金，请在定金管理中核对来源。')
      if (record.status !== 'PENDING_DEDUCTION') throw new Error('这笔定金已有抵扣或退款，不能在对账助手修改。')
      deposit.value = { ...record, expectedVersion: record.version }
    }
    const all = await getLedgers()
    if (id === loadId) ledgers.value = all.filter(item => item.status === 'ACTIVE' || item.id === draft.value?.debtLedgerId)
  } catch (cause) { if (id === loadId) { error.value = errMsg(cause); sourceError.value = true } }
  finally { if (id === loadId) loading.value = false }
})
watch(() => draft.value?.entryType, type => {
  if (type === '定金' && !deposit.value) deposit.value = {
    date: props.date, orderNo: '', depositAmount: 0, paymentMethod: draft.value?.paymentMethod || '',
    address: '', contact: '', contactPhone: '', remark: '', status: 'PENDING_DEDUCTION',
  }
})

async function save() {
  if (!draft.value || loading.value || sourceError.value) return
  error.value = ''
  const entry = cloneValue(draft.value)
  if (amount.value === null || !Number.isFinite(amount.value) || amount.value === 0) {
    error.value = '请输入非零金额；收入为正数，支出为负数。'; return
  }
  entry.amount = amount.value
  entry.direction = entry.amount >= 0 ? 'INCOME' : 'EXPENSE'
  entry.subject = entry.subject.trim()
  entry.remark = entry.remark.trim()
  if (!entry.paymentMethod) { error.value = '请选择收付款方式。'; return }
  if (!lockedSale.value && entry.entryType === '定金') {
    if (!deposit.value?.orderNo.trim() || entry.amount <= 0) { error.value = '请填写定金订单号，定金金额必须大于零。'; return }
    entry.linkedDeposit = { ...deposit.value, date: props.date, orderNo: deposit.value.orderNo.trim(),
      depositAmount: entry.amount, paymentMethod: entry.paymentMethod, remark: entry.remark }
    applyDepositToEntryRow(entry, entry.linkedDeposit)
    entry.debtLedgerId = null
  } else if (!lockedSale.value) {
    entry.depositId = null
    entry.linkedDeposit = undefined
    if (entry.entryType === '欠款入账') {
      const ledger = ledgers.value.find(item => item.id === entry.debtLedgerId)
      if (!ledger) { error.value = '请选择欠款地址账本。'; return }
      entry.subject = buildDebtEntrySubject(ledger)
    } else entry.debtLedgerId = null
    if (entry.entryType === '销售单') {
      const match = matchFullBillNo(entry.subject)
      if (!match) { error.value = '请输入完整单号，例如 XSCKD-20261113-0001。'; return }
      entry.subject = `${entry.amount < 0 ? 'XSTHD' : 'XSCKD'}-${match[2]}-${formatBillNoSuffix(match[3])}`
    }
  }
  if (!entry.subject) { error.value = '请填写科目。'; return }
  if (props.entry?.entryType === '定金' && entry.entryType !== '定金') {
    if (!await askConfirm({ header: '更改定金类型', message: '同步时将删除这条流水对应的待抵扣定金，确认更改？', acceptLabel: '确认更改', danger: true })) return
  }
  emit('save', entry)
}
</script>

<template>
  <Dialog :visible="visible" modal :header="entry ? '修改流水信息' : '补录一笔流水到对账助手'" class="reconciliation-edit-dialog"
    :style="{ width: '480px', maxWidth: 'calc(100vw - 24px)' }" :draggable="false" @update:visible="!$event && emit('close')">
    <template #header>
      <div class="reconciliation-edit-header">
        <FluentIcon :name="entry ? 'edit' : 'add'" :size="16" />
        <span>{{ entry ? '修改流水信息' : '补录一笔流水到对账助手' }}</span>
      </div>
    </template>
    <form v-if="draft" class="reconciliation-form" @submit.prevent="save">
      <p v-if="lockedSale" class="reconciliation-hint">关联单据的流水仅可修改备注；同步删除会撤销对应单据的收付款状态。</p>
      <div v-if="error" class="reconciliation-error" role="alert">{{ error }}</div>
      <fieldset :disabled="loading">
        <span>业务类型</span>
        <EntryTypeSplitButton :type="draft.entryType" :expense-subtype="draft.expenseSubtype" :type-locked="lockedSale" @change="changeType" @expense-change="changeExpenseSubtype" />
        <template v-if="draft.entryType === '定金' && deposit">
          <label for="reconcile-deposit-order">定金订单号</label>
          <InputText id="reconcile-deposit-order" v-model="deposit.orderNo" maxlength="100" required />
          <label for="reconcile-deposit-address">地址</label>
          <InputText id="reconcile-deposit-address" v-model="deposit.address" maxlength="200" />
          <div class="reconciliation-form-pair">
            <label>联系人<InputText v-model="deposit.contact" maxlength="100" /></label>
            <label>联系电话<InputText v-model="deposit.contactPhone" maxlength="50" /></label>
          </div>
        </template>
        <template v-else-if="draft.entryType === '欠款入账'">
          <label for="reconcile-ledger">欠款地址账本</label>
          <Select input-id="reconcile-ledger" v-model="draft.debtLedgerId" :options="ledgers" option-label="address" option-value="id" filter placeholder="搜索并选择地址" />
          <small>沿用地址账本关联；同步后仍由原有待办流程核对收款。</small>
        </template>
        <template v-else-if="expenseSubtypeOf(draft) === 'LOGISTICS' || expenseSubtypeOf(draft) === 'PURCHASE'">
          <span>科目 / 关联记录</span><button type="button" class="reconciliation-button" @click="emit('expense-special', {...draft, amount:amount ?? 0}, expenseSubtypeOf(draft)!)">{{ draft.subject || '选择关联记录' }}</button>
        </template>
        <template v-else>
          <label for="reconcile-subject">{{ draft.entryType === '销售单' ? '销售 / 退货单号' : '科目 / 单号 / 客户' }}</label>
          <InputText id="reconcile-subject" v-model="draft.subject" :disabled="lockedSale" maxlength="200" placeholder="如：XS-20261113-0009 或 汇福居 3-201" autofocus />
        </template>
        <label for="reconcile-payment">收款/付款方式</label>
        <Select input-id="reconcile-payment" v-model="draft.paymentMethod" :options="paymentOptions" :disabled="lockedSale" />
        <label for="reconcile-amount">金额 (元，收入为正数，支出为负数)</label>
        <InputNumber input-id="reconcile-amount" v-model="amount" :min-fraction-digits="2" :max-fraction-digits="2" :disabled="lockedSale" placeholder="如 1500.00 或 -800.00" />
        <label for="reconcile-remark">核对备注</label>
        <Textarea id="reconcile-remark" v-model="draft.remark" rows="2" maxlength="2000" placeholder="如：银行到账补录单据" />
      </fieldset>
      <div class="reconciliation-form-actions">
        <button type="button" class="reconciliation-button" @click="emit('close')">取消</button>
        <button type="submit" class="reconciliation-button reconciliation-primary" :disabled="loading || sourceError">确认保存</button>
      </div>
    </form>
  </Dialog>
</template>
