<script setup lang="ts">
import { reactive, ref, computed, watch, nextTick } from 'vue'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import Textarea from 'primevue/textarea'
import AutoComplete from 'primevue/autocomplete'
import Button from 'primevue/button'
import { getCustomers, getLedgers, avatarColor, customerInitial } from '../../services/debtService'
import type { Customer, Ledger, CreateLedgerDto } from '../../types'

const props = defineProps<{
  visible: boolean
  lockedCustomer?: Customer | null
  editingLedger?: Ledger | null
}>()

const emit = defineEmits<{
  save:  [data: CreateLedgerDto & { remark?: string }]
  close: []
}>()

interface FormState {
  customerId: number | null
  address: string
  recipient: string
  recipientPhone: string
  remark: string
}

const form = reactive<FormState>({ customerId: null, address: '', recipient: '', recipientPhone: '', remark: '' })
const allCustomers = ref<Customer[]>([])
const existingPairs = ref<{ cid: number; addr: string }[]>([])

// AutoComplete bindings
const selectedCustomer  = ref<Customer | null>(null)
const customerSuggestions = ref<Customer[]>([])
const isEditing = computed(() => !!props.editingLedger)
const customerInput = ref<any>(null)
const addressInput = ref<any>(null)
const recipientInput = ref<any>(null)
const recipientPhoneInput = ref<any>(null)
const remarkInput = ref<any>(null)

function focusInput(inputRef: any) {
  const target = inputRef?.value
  const input = target?.$el?.querySelector?.('input, textarea')
    ?? target?.input
    ?? target?.$el
    ?? target
  input?.focus?.()
  input?.select?.()
}

function focusFirstInput() {
  nextTick(() => focusInput(isLocked.value ? addressInput : customerInput))
}

function focusNextInput(current: 'customer' | 'address' | 'recipient' | 'recipientPhone' | 'remark') {
  if (current === 'customer') focusInput(addressInput)
  else if (current === 'address') focusInput(recipientInput)
  else if (current === 'recipient') focusInput(recipientPhoneInput)
  else if (current === 'recipientPhone') focusInput(remarkInput)
  else focusInput(isLocked.value ? addressInput : customerInput)
}

watch(() => props.visible, async (v) => {
  if (!v) return
  form.customerId = null; form.address = ''; form.remark = ''
  form.recipient = ''; form.recipientPhone = ''
  selectedCustomer.value = null
  const [list, ledgerList] = await Promise.all([getCustomers(), getLedgers()])
  allCustomers.value = list
  existingPairs.value = ledgerList
    .filter(l => l.id !== props.editingLedger?.id)
    .map(l => ({ cid: l.customerId, addr: l.address.trim() }))
  if (props.lockedCustomer) {
    form.customerId = props.lockedCustomer.id
    selectedCustomer.value = props.lockedCustomer
  }
  if (props.editingLedger) {
    form.customerId = props.editingLedger.customerId
    form.address = props.editingLedger.address
    form.recipient = props.editingLedger.recipient || ''
    form.recipientPhone = props.editingLedger.recipientPhone || ''
    form.remark = props.editingLedger.remark || ''
    selectedCustomer.value = list.find(c => c.id === props.editingLedger?.customerId) ?? props.lockedCustomer ?? null
  }
  focusFirstInput()
})

function searchCustomers(event: { query: string }) {
  const q = event.query.trim().toLowerCase()
  if (!q) { customerSuggestions.value = allCustomers.value.slice(0, 50); return }
  customerSuggestions.value = allCustomers.value.filter(c =>
    c.name.toLowerCase().includes(q) || (c.phone || '').includes(q)
  ).slice(0, 50)
}

function onCustomerSelect(e: { value: Customer }) { form.customerId = e.value.id }
function onCustomerClear() { form.customerId = null; selectedCustomer.value = null }

const isLocked = computed(() => !!props.lockedCustomer)

const addressDup = computed(() => {
  const cid = form.customerId
  const addr = form.address.trim()
  if (!cid || !addr) return false
  return existingPairs.value.some(p => p.cid === cid && p.addr === addr)
})

const canSave = computed(() => !!form.customerId && !!form.address.trim() && !addressDup.value)

function doSave() {
  if (!canSave.value) return
  emit('save', {
    customerId: form.customerId!,
    address: form.address.trim(),
    recipient: form.recipient.trim(),
    recipientPhone: form.recipientPhone.trim(),
    remark: form.remark.trim(),
  })
}

function onUpdateVisible(v: boolean) { if (!v) emit('close') }
</script>

<template>
  <Dialog
    :visible="visible"
    @update:visible="onUpdateVisible"
    modal
    :style="{ width: '540px' }"
    :draggable="false"
    :dismissable-mask="true"
    :pt="{
      header: { style: 'padding: 16px 20px; border-bottom: 1px solid #e5e7eb;' },
      content: { style: 'padding: 0; background: #f8fafc;' },
      footer: { style: 'padding: 12px 20px; border-top: 1px solid #e5e7eb; background: #fff;' },
    }"
  >
    <template #header>
      <div class="lf-header">
        <span class="lf-header-icon">
          <i class="ti ti-map-pin-plus"></i>
        </span>
        <div class="lf-header-text">
          <span class="lf-header-title">{{ isEditing ? '修改送货地址' : '新建地址账本' }}</span>
          <span class="lf-header-sub">{{ isEditing ? '更新该账本的送货地址、收货人与联系电话' : '为客户建立一个送货地址，用于后续记录欠款与收款' }}</span>
        </div>
      </div>
    </template>

    <div class="lf-body">
      <section class="lf-section">
        <header class="lf-section-hd">
          <span class="lf-section-title">归属客户</span>
          <span class="lf-section-aside"><span class="req">*</span> 为必填项</span>
        </header>
        <div v-if="isLocked && lockedCustomer" class="locked-cust">
          <div class="cust-avatar" :style="{ background: avatarColor(lockedCustomer.id) }">{{ customerInitial(lockedCustomer.name, lockedCustomer.type) }}</div>
          <div class="locked-meta">
            <div class="locked-name">{{ lockedCustomer.name }}</div>
            <div class="locked-sub">
              {{ lockedCustomer.type === 'COMPANY' ? '公司' : lockedCustomer.type === 'RETAIL' ? '零售' : '个人' }}
              <span v-if="lockedCustomer.phone"> · {{ lockedCustomer.phone }}</span>
            </div>
          </div>
          <span class="locked-tag">已锁定</span>
        </div>
        <AutoComplete v-else
          ref="customerInput"
          v-model="selectedCustomer"
          :suggestions="customerSuggestions"
          option-label="name"
          placeholder="搜索客户名 / 电话…"
          class="full"
          dropdown
          @complete="searchCustomers"
          @item-select="onCustomerSelect"
          @clear="onCustomerClear"
          @keydown.enter.prevent="focusNextInput('customer')">
          <template #option="{ option }">
            <div class="cust-opt">
              <div class="cust-avatar small" :style="{ background: avatarColor(option.id) }">{{ customerInitial(option.name, option.type) }}</div>
              <div class="cust-opt-meta">
                <div class="cust-opt-name">{{ option.name }}</div>
                <div class="cust-opt-sub">
                  {{ option.type === 'COMPANY' ? '公司' : option.type === 'RETAIL' ? '零售' : '个人' }}
                  <span v-if="option.phone"> · {{ option.phone }}</span>
                </div>
              </div>
              <span class="cust-opt-count">{{ option.activeLedgers }} 账本</span>
            </div>
          </template>
        </AutoComplete>
      </section>

      <section class="lf-section">
        <header class="lf-section-hd">
          <span class="lf-section-title">送货信息</span>
        </header>
        <div class="field">
          <label class="lbl">送货地址 <span class="req">*</span></label>
          <InputText ref="addressInput" v-model="form.address" placeholder="例：航天城二期商业街商铺装修"
                     class="full" :class="{ 'p-invalid': addressDup }"
                     @keydown.enter.prevent="focusNextInput('address')" />
          <small v-if="addressDup" class="warn"><i class="ti ti-alert-triangle"></i>该客户已存在相同地址的账本</small>
        </div>

        <div class="field-row">
          <div class="field">
            <label class="lbl">收货人</label>
            <InputText ref="recipientInput" v-model="form.recipient" placeholder="例：陈经理" class="full"
                       @keydown.enter.prevent="focusNextInput('recipient')" />
          </div>
          <div class="field">
            <label class="lbl">收货电话</label>
            <InputText ref="recipientPhoneInput" v-model="form.recipientPhone" placeholder="请输入联系电话" class="full"
                       @keydown.enter.prevent="focusNextInput('recipientPhone')" />
          </div>
        </div>

        <div class="field">
          <label class="lbl">备注</label>
          <Textarea ref="remarkInput" v-model="form.remark" placeholder="项目说明 / 联系人…" rows="2" auto-resize class="full"
                    @keydown.enter.prevent="focusNextInput('remark')" />
        </div>
      </section>
    </div>

    <template #footer>
      <div class="lf-footer">
        <div class="lf-tip">
          <i class="ti ti-info-circle"></i>
          <span>{{ isEditing ? '仅修改地址资料，不影响账目流水和余额' : '创建后期初余额为 ¥0，可在账本详情中补录历史欠款' }}</span>
        </div>
        <div class="lf-footer-actions">
          <Button label="取消" severity="secondary" outlined @click="emit('close')" />
          <Button :label="isEditing ? '保存修改' : '创建账本'" icon="ti ti-device-floppy" :disabled="!canSave" @click="doSave" />
        </div>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
.lf-header { display: flex; align-items: center; gap: 12px; }
.lf-header-icon {
  display: inline-flex; align-items: center; justify-content: center;
  width: 36px; height: 36px;
  border-radius: 10px;
  background: linear-gradient(135deg, #3b5998 0%, #2b5797 100%);
  color: #fff; font-size: 20px;
  flex-shrink: 0;
}
.lf-header-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.lf-header-title { font-size: 15px; font-weight: 700; color: #0f172a; line-height: 1.2; }
.lf-header-sub { font-size: 12px; color: #6b7280; line-height: 1.2; }
.lf-body { display: flex; flex-direction: column; gap: 14px; padding: 16px 20px; }
.lf-section {
  background: #fff;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.lf-section-hd { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; }
.lf-section-title { font-weight: 600; color: #334155; letter-spacing: .04em; }
.lf-section-aside { color: #64748b; }
.field    { display: flex; flex-direction: column; gap: 4px; }
.lbl      { font-size: 12px; font-weight: 500; color: #475569; }
.req      { color: #dc2626; }
.full     { width: 100%; }
.field-row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.warn     { display: inline-flex; align-items: center; gap: 4px; color: #d97706; font-size: 11px; margin-top: 2px; }

.locked-cust    { display: flex; align-items: center; gap: 10px; padding: 8px 10px;
                  border: 1px solid #e4e8f0; border-radius: 8px; background: #f8fafc; }
.locked-meta    { flex: 1; min-width: 0; }
.locked-name    { font-size: 13px; font-weight: 600; color: #1f2937; }
.locked-sub     { font-size: 11px; color: #6b7280; margin-top: 2px; }
.locked-tag     { font-size: 10px; color: #94a3b8; padding: 2px 6px; background: #fff; border-radius: 4px; border: 1px solid #e4e8f0; }

.cust-avatar       { width: 28px; height: 28px; border-radius: 6px; color: #fff; font-weight: 700; font-size: 12px;
                     display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
.cust-avatar.small { width: 24px; height: 24px; font-size: 11px; }

.cust-opt        { display: flex; align-items: center; gap: 8px; width: 100%; }
.cust-opt-meta   { flex: 1; min-width: 0; }
.cust-opt-name   { font-size: 13px; font-weight: 500; color: #1f2937; }
.cust-opt-sub    { font-size: 11px; color: #6b7280; margin-top: 1px; }
.cust-opt-count  { font-size: 10px; color: #cbd5e1; }

.lf-footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; }
.lf-tip { display: inline-flex; align-items: center; gap: 5px; color: #94a3b8; font-size: 11px; }
.lf-tip i { font-size: 13px; color: #cbd5e1; }
.lf-footer-actions { display: flex; gap: 8px; flex-shrink: 0; }
:deep(.full.p-autocomplete) { width: 100%; display: flex; }
:deep(.full.p-autocomplete input) { width: 100%; }
</style>
