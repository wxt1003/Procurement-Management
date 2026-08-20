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
    class="lf-dialog"
    :style="{ width: '600px' }"
    :draggable="false"
    :dismissable-mask="true"
    :pt="{
      header: { class: 'lf-dlg-header' },
      content: { class: 'lf-dlg-content' },
      footer: { class: 'lf-dlg-footer' },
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
          <span class="lf-section-title"><i class="ti ti-user-search"></i>归属客户</span>
          <span class="lf-section-aside">选择需要建立地址账本的客户</span>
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
        <template v-else>
          <label class="lbl" for="ledger-customer"><span>客户名称 <span class="req">*</span></span></label>
          <div class="lf-autocomplete-wrap">
            <i class="ti ti-user-search"></i>
            <AutoComplete
              input-id="ledger-customer"
              ref="customerInput"
              v-model="selectedCustomer"
              :suggestions="customerSuggestions"
              option-label="name"
              placeholder="搜索客户名称或电话"
              class="lf-customer-input"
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
          </div>
          <div v-if="selectedCustomer" class="selected-customer">
            <div class="cust-avatar" :style="{ background: avatarColor(selectedCustomer.id) }">{{ customerInitial(selectedCustomer.name, selectedCustomer.type) }}</div>
            <div><strong>{{ selectedCustomer.name }}</strong><span>{{ selectedCustomer.type === 'COMPANY' ? '公司客户' : selectedCustomer.type === 'RETAIL' ? '零售客户' : '个人客户' }}<template v-if="selectedCustomer.phone"> · {{ selectedCustomer.phone }}</template></span></div>
            <i class="ti ti-circle-check"></i>
          </div>
        </template>
      </section>

      <section class="lf-section">
        <header class="lf-section-hd">
          <span class="lf-section-title"><i class="ti ti-map-pin"></i>地址与联系信息</span>
          <span class="lf-section-aside">用于识别账本和后续送货联系</span>
        </header>
        <div class="field">
          <label class="lbl" for="ledger-address"><span>项目 / 送货地址 <span class="req">*</span></span></label>
          <div class="lf-input-wrap" :class="{ invalid: addressDup }">
            <i class="ti ti-map-pin"></i>
            <InputText id="ledger-address" ref="addressInput" v-model="form.address" placeholder="请输入项目名称或详细送货地址"
                       class="lf-input" @keydown.enter.prevent="focusNextInput('address')" />
          </div>
          <small v-if="addressDup" class="warn"><i class="ti ti-alert-triangle"></i>该客户已存在相同地址的账本</small>
        </div>

        <div class="field-row">
          <div class="field">
            <label class="lbl" for="ledger-recipient"><span>收货人</span><small>选填</small></label>
            <div class="lf-input-wrap">
              <i class="ti ti-user"></i>
              <InputText id="ledger-recipient" ref="recipientInput" v-model="form.recipient" placeholder="例如：陈经理" class="lf-input"
                         @keydown.enter.prevent="focusNextInput('recipient')" />
            </div>
          </div>
          <div class="field">
            <label class="lbl" for="ledger-recipient-phone"><span>联系电话</span><small>选填</small></label>
            <div class="lf-input-wrap">
              <i class="ti ti-phone"></i>
              <InputText id="ledger-recipient-phone" ref="recipientPhoneInput" v-model="form.recipientPhone" placeholder="请输入联系电话" class="lf-input"
                         @keydown.enter.prevent="focusNextInput('recipientPhone')" />
            </div>
          </div>
        </div>

        <div class="field">
          <label class="lbl" for="ledger-remark"><span>账本备注</span><small>选填</small></label>
          <div class="lf-input-wrap lf-textarea-wrap">
            <i class="ti ti-note"></i>
            <Textarea id="ledger-remark" ref="remarkInput" v-model="form.remark" placeholder="例如：账期、送货时间或其他项目说明" rows="2" auto-resize class="lf-input lf-textarea"
                      @keydown.enter.prevent="focusNextInput('remark')" />
          </div>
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
:global(.lf-dialog) { overflow: hidden; border: 1px solid var(--color-mute, #d8d3c5); border-radius: var(--radius-lg, 16px); box-shadow: var(--shadow-modal, 0 24px 64px rgba(32, 21, 21, .22)); }
:global(.lf-dlg-header) { padding: 0 !important; border-bottom: 1px solid var(--color-border-subtle, #eae5d9); background: #fff; }
:global(.lf-dlg-header .p-dialog-header-actions) { position: absolute; right: 14px; top: 14px; }
:global(.lf-dialog .p-dialog-header-actions .p-button),
:global(.lf-dialog .p-dialog-close-button),
:global(.lf-dialog .p-dialog-header-icon) {
  width: 32px !important;
  height: 32px !important;
  min-width: 32px !important;
  border: 0 !important;
  border-style: none !important;
  outline: none !important;
  background: transparent !important;
  color: var(--color-body-mid, #525252) !important;
  box-shadow: none !important;
  transition: all 0.15s ease !important;
}

:global(.lf-dialog .p-dialog-header-actions .p-button:hover),
:global(.lf-dialog .p-dialog-close-button:hover),
:global(.lf-dialog .p-dialog-header-icon:hover) {
  border: 0 !important;
  border-style: none !important;
  outline: none !important;
  background: var(--color-canvas-soft, #f4efe9) !important;
  color: var(--color-ink, #201515) !important;
  box-shadow: none !important;
}

:global(.lf-dlg-content) { padding: 14px 18px !important; background: var(--color-canvas, #f8f6f0); }
:global(.lf-dlg-footer) { padding: 11px 18px !important; border-top: 1px solid var(--color-border-subtle, #eae5d9); background: var(--color-canvas-soft, #f4efe9); }
.lf-header { display: flex; align-items: center; gap: 12px; width: 100%; padding: 15px 20px 13px; }
.lf-header-icon { display: inline-flex; align-items: center; justify-content: center; width: 40px; height: 40px; flex: 0 0 40px; border: 1px solid var(--color-primary-soft, #fff3ec); border-radius: var(--radius-lg, 12px); background: var(--color-primary-soft, #fff3ec); color: var(--color-primary, #ff4f00); font-size: 20px; }
.lf-header-text { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.lf-header-title { color: var(--color-ink, #201515); font-family: inherit; font-size: 16px; font-weight: 600; line-height: 1.25; }
.lf-header-sub { color: var(--color-body-mid, #525252); font-size: 12px; line-height: 1.35; }
.lf-body { display: flex; flex-direction: column; gap: 12px; }
.lf-section { display: flex; flex-direction: column; gap: 10px; padding: 13px 14px; border: 1px solid var(--color-mute, #d8d3c5); border-radius: var(--radius-lg, 12px); background: #fff; box-shadow: var(--shadow-card); }
.lf-section-hd { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding-bottom: 2px; }
.lf-section-title { display: inline-flex; align-items: center; gap: 6px; color: var(--text-primary, #272835); font-size: 13px; font-weight: 600; }
.lf-section-title i { color: var(--color-primary, #ff4f00); font-size: 15px; }
.lf-section-aside { color: var(--text-secondary, #525866); font-size: 12px; }
.field { display: flex; flex-direction: column; gap: 7px; min-width: 0; }
.field-row { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.lbl { display: flex; align-items: center; justify-content: space-between; gap: 8px; color: var(--text-secondary, #525866); font-size: 12px; line-height: 18px; font-weight: 500; }
.lbl .req { color: var(--status-danger-solid, #dc2626); font-size: 12px; font-weight: 500; margin-left: 2px; }
.lbl small { padding: 2px 6px; border-radius: var(--radius-pill, 9999px); font-size: 11px; font-style: normal; font-weight: 500; line-height: 1.25; background: var(--color-canvas-soft, #f4efe9); color: var(--text-secondary, #525866); }
.warn { display: inline-flex; align-items: center; gap: 5px; margin-top: 1px; color: var(--status-warning-text, #b06000); font-size: 12px; }
.lf-input-wrap,.lf-autocomplete-wrap { display: flex; align-items: center; min-width: 0; min-height: 42px; overflow: hidden; border: 1px solid var(--color-mute, #d8d3c5); border-radius: var(--radius-md, 9px); background: #fff; transition: all .16s ease; }
.lf-input-wrap:hover,.lf-autocomplete-wrap:hover { border-color: var(--color-body-mid, #525252); background: #fff; }
.lf-input-wrap:focus-within,.lf-autocomplete-wrap:focus-within { border-color: var(--color-primary, #ff4f00); background: #fff; box-shadow: 0 0 0 3px var(--color-primary-glow, rgba(255, 79, 0, .14)); }
.lf-input-wrap.invalid { border-color: var(--status-warning-solid, #f59e0b); background: var(--status-warning-bg, #fef8eb); box-shadow: 0 0 0 3px rgba(245, 158, 11, .12); }
.lf-input-wrap>i,.lf-autocomplete-wrap>i { width: 38px; flex: 0 0 38px; color: var(--color-body-mid, #525252); text-align: center; font-size: 15px; transition: color .16s ease; }
.lf-input-wrap:focus-within>i,.lf-autocomplete-wrap:focus-within>i { color: var(--color-primary, #ff4f00); }
:deep(.lf-input) { box-sizing: border-box; flex: 1 1 auto; width: 100%; min-width: 0; border: 0 !important; border-radius: 0; outline: 0; background: transparent !important; color: var(--text-primary, #272835); font-size: 13px; box-shadow: none !important; }
:deep(input.lf-input) { height: 40px; padding: 0 12px 0 0; }
:deep(.lf-input::placeholder) { color: #9AA0AC; font-size: 13px; font-weight: 400; }
.lf-textarea-wrap { align-items: flex-start; min-height: 72px; }
.lf-textarea-wrap>i { padding-top: 13px; }
:deep(textarea.lf-textarea) { min-height: 70px; padding: 11px 12px 11px 0; line-height: 1.55; resize: none; }
:deep(.lf-customer-input.p-autocomplete) { display: flex; flex: 1 1 auto; width: 100%; min-width: 0; }
:deep(.lf-customer-input .p-autocomplete-input) { width: 100%; min-width: 0; height: 40px; padding: 0 10px 0 0; border: 0 !important; background: transparent !important; color: var(--text-primary, #272835); font-size: 13px; box-shadow: none !important; }
:deep(.lf-customer-input .p-autocomplete-input::placeholder) { color: #9AA0AC; font-size: 13px; font-weight: 400; }
:deep(.lf-customer-input .p-autocomplete-dropdown) { width: 40px; height: 40px; border: 0; border-left: 1px solid var(--color-border-subtle, #eae5d9); border-radius: 0; background: transparent; color: var(--color-body-mid, #525252); box-shadow: none; }
.locked-cust { display: flex; align-items: center; gap: 10px; min-height: 52px; padding: 9px 11px; border: 1px solid var(--color-border-subtle, #eae5d9); border-radius: var(--radius-md, 9px); background: var(--color-canvas-soft, #f4efe9); }
.locked-meta { flex: 1; min-width: 0; }
.locked-name { color: var(--text-primary, #272835); font-size: 13px; font-weight: 600; }
.locked-sub { margin-top: 3px; color: var(--text-secondary, #525866); font-size: 12px; }
.locked-tag { padding: 3px 7px; border: 1px solid var(--color-border-subtle, #eae5d9); border-radius: var(--radius-pill, 9999px); background: #fff; color: var(--text-secondary, #525866); font-size: 11px; font-weight: 500; }
.selected-customer { display: flex; align-items: center; gap: 9px; padding: 8px 10px; border: 1px solid var(--status-success-border, #bbf7d0); border-radius: var(--radius-md, 9px); background: var(--status-success-bg, #f0fdf4); }
.selected-customer>div:nth-child(2) { display: flex; flex: 1; min-width: 0; flex-direction: column; }
.selected-customer strong { overflow: hidden; color: var(--text-primary, #272835); font-size: 13px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
.selected-customer span { margin-top: 2px; color: var(--text-secondary, #525866); font-size: 12px; }
.selected-customer>i { color: var(--status-success-solid, #16a34a); font-size: 17px; }
.cust-avatar { width: 30px; height: 30px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; border-radius: var(--radius-md, 8px); color: #fff; font-size: 12px; font-weight: 600; }
.cust-avatar.small { width: 26px; height: 26px; border-radius: var(--radius-sm, 7px); font-size: 12px; }
.cust-opt { display: flex; align-items: center; gap: 9px; width: 100%; }
.cust-opt-meta { flex: 1; min-width: 0; }
.cust-opt-name { color: var(--text-primary, #272835); font-size: 13px; font-weight: 600; }
.cust-opt-sub { margin-top: 2px; color: var(--text-secondary, #525866); font-size: 12px; }
.cust-opt-count { color: var(--text-secondary, #525866); font-size: 12px; font-family: var(--font-number); font-variant-numeric: tabular-nums; white-space: nowrap; }
.lf-footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; }
.lf-tip { display: inline-flex; align-items: center; gap: 6px; color: var(--text-secondary, #525866); font-size: 12px; }
.lf-tip i { color: var(--text-tertiary, #868C98); font-size: 14px; }
.lf-footer-actions { display: flex; gap: 8px; flex-shrink: 0; }
.lf-footer-actions :deep(.p-button) { min-width: 78px; height: 36px; border-radius: var(--radius-md, 8px); font-size: 13px; font-weight: 500; }
.lf-footer-actions :deep(.p-button:last-child) { min-width: 112px; }

@media (max-width: 680px) {
  :global(.lf-dialog) { width: calc(100vw - 24px) !important; }
  :global(.lf-dlg-content) { padding: 14px !important; }
  .lf-header { padding-right: 16px; padding-left: 16px; }
  .field-row { grid-template-columns: 1fr; }
  .lf-section-hd { align-items: flex-start; flex-direction: column; gap: 3px; }
  .lf-footer { align-items: flex-end; flex-direction: column; }
  .lf-tip { align-self: flex-start; }
}
</style>
