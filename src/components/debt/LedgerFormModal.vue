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
  save: [data: CreateLedgerDto & { remark?: string }]
  close: []
}>()

interface FormState {
  customerId: number | null
  address: string
  recipient: string
  recipientPhone: string
  remark: string
}

const form = reactive<FormState>({
  customerId: null,
  address: '',
  recipient: '',
  recipientPhone: '',
  remark: '',
})

const allCustomers = ref<Customer[]>([])
const existingPairs = ref<{ cid: number; addr: string }[]>([])

// AutoComplete bindings
const selectedCustomer = ref<Customer | null>(null)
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
  form.customerId = null
  form.address = ''
  form.remark = ''
  form.recipient = ''
  form.recipientPhone = ''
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
  if (!q) {
    customerSuggestions.value = allCustomers.value.slice(0, 50)
    return
  }
  customerSuggestions.value = allCustomers.value.filter(c =>
    c.name.toLowerCase().includes(q) || (c.phone || '').includes(q),
  ).slice(0, 50)
}

function onCustomerSelect(e: { value: Customer }) {
  form.customerId = e.value.id
}

function onCustomerClear() {
  form.customerId = null
  selectedCustomer.value = null
}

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

function onUpdateVisible(v: boolean) {
  if (!v) emit('close')
}
</script>

<template>
  <Dialog
    :visible="visible"
    modal
    class="fui-ledger-dialog"
    :style="{ width: '580px', maxWidth: 'calc(100vw - 32px)' }"
    :draggable="false"
    :dismissable-mask="true"
    :pt="{
      header: { class: 'fui-dlg-header' },
      content: { class: 'fui-dlg-content' },
      footer: { class: 'fui-dlg-footer' },
    }"
    @update:visible="onUpdateVisible"
  >
    <!-- ── 1. Header (Fluent 2 对话框标题栏) ── -->
    <template #header>
      <div class="fui-dialog-header">
        <div class="fui-header-icon" :class="{ 'is-edit': isEditing }">
          <FluentIcon :name="isEditing ? 'edit' : 'add'" :size="18" aria-hidden="true" />
        </div>
        <div class="fui-header-text">
          <div class="fui-header-title-row">
            <span class="fui-title">{{ isEditing ? '修改送货地址' : '新建地址账本' }}</span>
          </div>
          <p class="fui-desc">
            {{ isEditing ? '更新该账本的送货地址、收货人与联系电话' : '为客户建立一个送货地址，用于后续记录欠款与收款' }}
          </p>
        </div>
      </div>
    </template>

    <!-- ── 2. Form Body (Fluent 2 表单区域) ── -->
    <div class="fui-dialog-form">
      <!-- Section 1: 归属客户 -->
      <section class="fui-form-card" aria-label="归属客户">
        <header class="fui-card-hd">
          <span class="fui-card-title"><FluentIcon name="search" :size="14" aria-hidden="true" />归属客户</span>
          <span class="fui-card-aside">选择需要建立送货账本的客户</span>
        </header>

        <div v-if="isLocked && lockedCustomer" class="fui-locked-cust">
          <div class="fui-cust-avatar" :style="{ background: avatarColor(lockedCustomer.id) }">
            {{ customerInitial(lockedCustomer.name, lockedCustomer.type) }}
          </div>
          <div class="fui-locked-meta">
            <div class="fui-locked-name">{{ lockedCustomer.name }}</div>
            <div class="fui-locked-sub">
              {{ lockedCustomer.type === 'COMPANY' ? '公司客户' : lockedCustomer.type === 'RETAIL' ? '零售客户' : '个人客户' }}
              <span v-if="lockedCustomer.phone" class="tnum"> · {{ lockedCustomer.phone }}</span>
            </div>
          </div>
          <span class="fui-status-pill fui-status-pill--neutral">已锁定</span>
        </div>

        <template v-else>
          <div class="fui-form-field">
            <label class="fui-form-label" for="ledger-customer">
              <span>客户名称 <span class="req">*</span></span>
            </label>
            <div class="fui-input-box">
              <FluentIcon name="search" :size="14" class="fui-input-icon" aria-hidden="true" />
              <AutoComplete
                input-id="ledger-customer"
                ref="customerInput"
                v-model="selectedCustomer"
                :suggestions="customerSuggestions"
                option-label="name"
                placeholder="搜索客户名称或手机号"
                class="fui-customer-autocomplete"
                dropdown
                @complete="searchCustomers"
                @item-select="onCustomerSelect"
                @clear="onCustomerClear"
                @keydown.enter.prevent="focusNextInput('customer')"
              >
                <template #option="{ option }">
                  <div class="fui-cust-opt">
                    <div class="fui-cust-avatar small" :style="{ background: avatarColor(option.id) }">
                      {{ customerInitial(option.name, option.type) }}
                    </div>
                    <div class="fui-cust-opt-meta">
                      <div class="fui-cust-opt-name">{{ option.name }}</div>
                      <div class="fui-cust-opt-sub">
                        {{ option.type === 'COMPANY' ? '公司' : option.type === 'RETAIL' ? '零售' : '个人' }}
                        <span v-if="option.phone" class="tnum"> · {{ option.phone }}</span>
                      </div>
                    </div>
                    <span class="fui-cust-opt-count tnum">{{ option.activeLedgers }} 本</span>
                  </div>
                </template>
              </AutoComplete>
            </div>
          </div>

          <div v-if="selectedCustomer" class="fui-selected-cust">
            <div class="fui-cust-avatar" :style="{ background: avatarColor(selectedCustomer.id) }">
              {{ customerInitial(selectedCustomer.name, selectedCustomer.type) }}
            </div>
            <div class="fui-selected-cust-info">
              <strong>{{ selectedCustomer.name }}</strong>
              <span>
                {{ selectedCustomer.type === 'COMPANY' ? '公司客户' : selectedCustomer.type === 'RETAIL' ? '零售客户' : '个人客户' }}
                <template v-if="selectedCustomer.phone"> · {{ selectedCustomer.phone }}</template>
              </span>
            </div>
            <FluentIcon name="checkmark-circle" :filled="true" :size="14" class="fui-check-icon" aria-hidden="true" />
          </div>
        </template>
      </section>

      <!-- Section 2: 地址与联系信息 -->
      <section class="fui-form-card" aria-label="地址与联系信息">
        <header class="fui-card-hd">
          <span class="fui-card-title"><FluentIcon name="location" :size="14" aria-hidden="true" />地址与联系信息</span>
          <span class="fui-card-aside">用于账本识别与送货交接</span>
        </header>

        <div class="fui-form-field">
          <label class="fui-form-label" for="ledger-address">
            <span>项目 / 送货地址 <span class="req">*</span></span>
          </label>
          <div class="fui-input-box" :class="{ 'is-invalid': addressDup }">
            <FluentIcon name="location" :size="14" class="fui-input-icon" aria-hidden="true" />
            <InputText
              id="ledger-address"
              ref="addressInput"
              v-model="form.address"
              placeholder="例如：天河区天河路 123 号工程项目部"
              class="fui-inner-input"
              @keydown.enter.prevent="focusNextInput('address')"
            />
          </div>
          <small v-if="addressDup" class="fui-warn-text">
            <FluentIcon name="warning" :size="12" aria-hidden="true" />该客户已存在相同地址的账本
          </small>
        </div>

        <div class="fui-form-row">
          <div class="fui-form-field">
            <label class="fui-form-label" for="ledger-recipient">
              <span>收货人</span>
              <small class="fui-optional-tag">选填</small>
            </label>
            <div class="fui-input-box">
              <FluentIcon name="person" :size="14" class="fui-input-icon" aria-hidden="true" />
              <InputText
                id="ledger-recipient"
                ref="recipientInput"
                v-model="form.recipient"
                placeholder="例如：陈经理"
                class="fui-inner-input"
                @keydown.enter.prevent="focusNextInput('recipient')"
              />
            </div>
          </div>

          <div class="fui-form-field">
            <label class="fui-form-label" for="ledger-recipient-phone">
              <span>联系电话</span>
              <small class="fui-optional-tag">选填</small>
            </label>
            <div class="fui-input-box">
              <FluentIcon name="phone" :size="14" class="fui-input-icon" aria-hidden="true" />
              <InputText
                id="ledger-recipient-phone"
                ref="recipientPhoneInput"
                v-model="form.recipientPhone"
                placeholder="例如：13800138000"
                class="fui-inner-input tnum"
                @keydown.enter.prevent="focusNextInput('recipientPhone')"
              />
            </div>
          </div>
        </div>

        <div class="fui-form-field">
          <label class="fui-form-label" for="ledger-remark">
            <span>账本备注</span>
            <small class="fui-optional-tag">选填</small>
          </label>
          <div class="fui-input-box fui-textarea-box">
            <FluentIcon name="note" :size="14" class="fui-input-icon" aria-hidden="true" />
            <Textarea
              id="ledger-remark"
              ref="remarkInput"
              v-model="form.remark"
              placeholder="例如：账期约定、送货时间要求或其他补充说明"
              rows="2"
              auto-resize
              class="fui-inner-input fui-inner-textarea"
              @keydown.enter.prevent="focusNextInput('remark')"
            />
          </div>
        </div>
      </section>
    </div>

    <!-- ── 3. Footer (Fluent 2 底部操作栏) ── -->
    <template #footer>
      <div class="fui-dialog-footer">
        <div class="fui-footer-tip">
          <FluentIcon name="info" :size="14" aria-hidden="true" />
          <span>{{ isEditing ? '仅修改地址资料，不影响账目流水和余额' : '创建后初始余额为 ¥0，可直接录入欠款或收款' }}</span>
        </div>
        <div class="fui-footer-actions">
          <Button
            label="取消"
            severity="secondary"
            class="fui-btn-secondary"
            @click="emit('close')"
          />
          <Button
            :label="isEditing ? '保存修改' : '创建账本'"
            :disabled="!canSave"
            class="fui-btn-primary"
            @click="doSave"
          >
            <FluentIcon name="save" :size="14" />
            <span>{{ isEditing ? '保存修改' : '创建账本' }}</span>
          </Button>
        </div>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
/* ═══════════════════════════════════════════════════
   FLUENT 2 LEDGER DIALOG SPECIFICATION STYLES
═══════════════════════════════════════════════════ */

:global(.fui-ledger-dialog) {
  overflow: hidden;
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-lg, 8px);
  box-shadow: var(--fui-shadow-dialog, 0 0 8px rgba(0, 0, 0, 0.12), 0 16px 32px rgba(0, 0, 0, 0.16));
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
  font-family: var(--fui-font-base, "Segoe UI", -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif);
}

:global(.fui-dlg-header) {
  padding: 0 !important;
  border-bottom: 1px solid var(--fui-stroke-2, #E0E0E0);
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
}

:global(.fui-dlg-header .p-dialog-header-actions) {
  position: absolute;
  right: 14px;
  top: 14px;
}

:global(.fui-dlg-header .p-dialog-header-actions .p-button) {
  width: 32px;
  height: 32px;
  border: 1px solid transparent;
  border-radius: var(--fui-radius-md, 4px);
  background: transparent;
  color: var(--fui-text-3, #616161);
  transition: background-color 0.12s ease, color 0.12s ease;
}

:global(.fui-dlg-header .p-dialog-header-actions .p-button:hover) {
  background-color: var(--fui-neutral-hover, rgba(0, 0, 0, 0.04));
  color: var(--fui-text-1, #242424);
}

:global(.fui-dlg-content) {
  padding: 16px 20px !important;
  background-color: var(--fui-neutral-bg-3, #F5F5F5);
  overflow-y: auto;
}

:global(.fui-dlg-footer) {
  padding: 12px 20px !important;
  border-top: 1px solid var(--fui-stroke-2, #E0E0E0);
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
}

/* ── Header ── */
.fui-dialog-header {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 16px 20px 14px;
}

.fui-header-icon {
  width: 38px;
  height: 38px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  border: 1px solid var(--fui-brand-border, #B4D6FA);
  border-radius: var(--fui-radius-md, 4px);
  background-color: var(--fui-brand-subtle, #EBF3FC);
  color: var(--fui-brand-foreground, #0F6CBD);
  font-size: 19px;
}

.fui-header-icon.is-edit {
  border-color: var(--fui-status-info-stroke, #B8D9F8);
  background-color: var(--fui-status-info-bg, #EFF6FC);
  color: var(--fui-status-info-fg, #0F6CBD);
}

.fui-header-text {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.fui-title {
  color: var(--fui-text-1, #242424);
  font-size: 16px;
  font-weight: 600;
  letter-spacing: -0.2px;
}

.fui-desc {
  margin: 0;
  color: var(--fui-text-3, #616161);
  font-size: 12px;
  line-height: 1.4;
}

/* ── Form Body Layout ── */
.fui-dialog-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.fui-form-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 16px;
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-lg, 8px);
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
  box-shadow: var(--fui-shadow-card, 0 0 2px rgba(0, 0, 0, 0.12), 0 1px 2px rgba(0, 0, 0, 0.14));
}

.fui-card-hd {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 2px;
}

.fui-card-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--fui-text-1, #242424);
  font-size: 13px;
  font-weight: 600;
}

.fui-card-title i {
  color: var(--fui-brand-foreground, #0F6CBD);
  font-size: 15px;
}

.fui-card-aside {
  color: var(--fui-text-3, #616161);
  font-size: 12px;
}

.fui-form-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.fui-form-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.fui-form-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: var(--fui-text-2, #424242);
  font-size: 12px;
  font-weight: 600;
  line-height: 16px;
}

.fui-form-label .req {
  color: var(--fui-status-danger-fg, #BC1010);
  font-size: 12px;
  font-weight: 600;
  margin-left: 2px;
}

.fui-optional-tag {
  color: var(--fui-text-3, #616161);
  font-size: 11px;
  font-weight: 400;
}

/* ── Input Box & Controls ── */
.fui-input-box {
  display: flex;
  align-items: center;
  min-width: 0;
  height: 34px;
  border: 1px solid var(--fui-stroke-1, #D1D1D1);
  border-radius: var(--fui-radius-md, 4px);
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
  transition: border-color 0.12s ease;
  overflow: hidden;
}

.fui-input-box:hover {
  border-color: var(--fui-text-3, #616161);
}

.fui-input-box:focus-within {
  border-color: var(--fui-brand, #0F6CBD) !important;
  box-shadow: none !important;
  outline: none !important;
}

.fui-input-box.is-invalid {
  border-color: var(--fui-status-danger-fg, #BC1010) !important;
  box-shadow: none !important;
  outline: none !important;
}

.fui-input-icon {
  width: 32px;
  flex: 0 0 32px;
  color: var(--fui-text-3, #616161);
  text-align: center;
  font-size: 15px;
  transition: color 0.12s ease;
}

.fui-input-box:focus-within .fui-input-icon {
  color: var(--fui-brand, #0F6CBD);
}

:deep(.fui-inner-input),
:deep(.fui-inner-input:focus),
:deep(.fui-inner-input:focus-visible) {
  box-sizing: border-box;
  flex: 1 1 auto;
  width: 100%;
  min-width: 0;
  height: 100%;
  border: 0 !important;
  border-radius: 0 !important;
  outline: none !important;
  background: transparent !important;
  color: var(--fui-text-1, #242424) !important;
  font-size: 13px !important;
  font-weight: 400 !important;
  box-shadow: none !important;
  padding: 0 10px 0 0 !important;
}

:deep(.fui-inner-input::placeholder),
:deep(.fui-customer-autocomplete .p-autocomplete-input::placeholder),
:deep(.fui-customer-autocomplete input::placeholder),
:deep(textarea.fui-inner-textarea::placeholder) {
  color: #707070 !important;
  font-size: 13px !important;
  font-weight: 400 !important;
  opacity: 1 !important;
}

.fui-textarea-box {
  align-items: flex-start;
  min-height: 68px;
  height: auto;
}

.fui-textarea-box .fui-input-icon {
  padding-top: 8px;
}

:deep(textarea.fui-inner-textarea),
:deep(textarea.fui-inner-textarea:focus),
:deep(textarea.fui-inner-textarea:focus-visible) {
  min-height: 52px;
  padding: 8px 10px 8px 0 !important;
  line-height: 1.5;
  resize: none;
  border: 0 !important;
  outline: none !important;
  box-shadow: none !important;
  color: var(--fui-text-1, #242424) !important;
}

.fui-warn-text {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--fui-status-warning-fg, #835B00);
  font-size: 12px;
}

/* ── AutoComplete & Customer Chips ── */
:deep(.fui-customer-autocomplete.p-autocomplete),
:deep(.fui-customer-autocomplete) {
  display: flex !important;
  flex: 1 1 auto !important;
  width: 100% !important;
  min-width: 0 !important;
  border: 0 !important;
  border-radius: 0 !important;
  background: transparent !important;
  box-shadow: none !important;
  outline: none !important;
}

:deep(.fui-customer-autocomplete.p-focus),
:deep(.fui-customer-autocomplete:focus),
:deep(.fui-customer-autocomplete:focus-within),
:deep(.fui-customer-autocomplete:has(:focus)) {
  border: 0 !important;
  border-color: transparent !important;
  box-shadow: none !important;
  outline: none !important;
}

:deep(.fui-customer-autocomplete .p-autocomplete-input),
:deep(.fui-customer-autocomplete input) {
  box-sizing: border-box !important;
  flex: 1 1 auto !important;
  width: 100% !important;
  min-width: 0 !important;
  height: 32px !important;
  padding: 0 10px 0 0 !important;
  border: 0 !important;
  border-radius: 0 !important;
  background: transparent !important;
  color: var(--fui-text-1, #242424) !important;
  font-size: 13px !important;
  font-weight: 400 !important;
  box-shadow: none !important;
  outline: none !important;
}

:deep(.fui-customer-autocomplete .p-autocomplete-input:focus),
:deep(.fui-customer-autocomplete .p-autocomplete-input:focus-visible),
:deep(.fui-customer-autocomplete input:focus),
:deep(.fui-customer-autocomplete input:focus-visible) {
  border: 0 !important;
  border-color: transparent !important;
  box-shadow: none !important;
  outline: none !important;
}

:deep(.fui-customer-autocomplete .p-autocomplete-dropdown),
:deep(.fui-customer-autocomplete button) {
  width: 32px !important;
  height: 32px !important;
  border: 0 !important;
  border-left: 1px solid var(--fui-stroke-2, #E0E0E0) !important;
  border-radius: 0 !important;
  background: transparent !important;
  color: var(--fui-text-3, #616161) !important;
  box-shadow: none !important;
  outline: none !important;
  transition: background-color 0.12s ease, color 0.12s ease;
}

:deep(.fui-customer-autocomplete .p-autocomplete-dropdown:hover),
:deep(.fui-customer-autocomplete button:hover) {
  background: var(--fui-neutral-hover, rgba(0, 0, 0, 0.04)) !important;
  color: var(--fui-text-1, #242424) !important;
}

:deep(.fui-customer-autocomplete .p-autocomplete-dropdown:focus),
:deep(.fui-customer-autocomplete .p-autocomplete-dropdown:focus-visible),
:deep(.fui-customer-autocomplete button:focus),
:deep(.fui-customer-autocomplete button:focus-visible) {
  border: 0 !important;
  border-left: 1px solid var(--fui-stroke-2, #E0E0E0) !important;
  box-shadow: none !important;
  outline: none !important;
}

.fui-locked-cust {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 48px;
  padding: 8px 12px;
  border: 1px solid var(--fui-stroke-subtle, #F0F0F0);
  border-radius: var(--fui-radius-md, 4px);
  background-color: var(--fui-neutral-bg-2, #FAFAFA);
}

.fui-locked-meta {
  flex: 1;
  min-width: 0;
}

.fui-locked-name {
  color: var(--fui-text-1, #242424);
  font-size: 13px;
  font-weight: 600;
}

.fui-locked-sub {
  margin-top: 2px;
  color: var(--fui-text-3, #616161);
  font-size: 12px;
}

.fui-selected-cust {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  border: 1px solid var(--fui-status-success-stroke, #B1E5AF);
  border-radius: var(--fui-radius-md, 4px);
  background-color: var(--fui-status-success-bg, #DFF6DD);
}

.fui-selected-cust-info {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
}

.fui-selected-cust-info strong {
  overflow: hidden;
  color: var(--fui-text-1, #242424);
  font-size: 13px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.fui-selected-cust-info span {
  margin-top: 2px;
  color: var(--fui-status-success-fg, #0E700E);
  font-size: 12px;
}

.fui-check-icon {
  color: var(--fui-status-success-fg, #0E700E);
  font-size: 17px;
}

.fui-cust-avatar {
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  border-radius: var(--fui-radius-md, 4px);
  color: #FFFFFF;
  font-size: 12px;
  font-weight: 600;
}

.fui-cust-avatar.small {
  width: 24px;
  height: 24px;
  font-size: 11px;
}

.fui-cust-opt {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
}

.fui-cust-opt-meta {
  flex: 1;
  min-width: 0;
}

.fui-cust-opt-name {
  color: var(--fui-text-1, #242424);
  font-size: 13px;
  font-weight: 600;
}

.fui-cust-opt-sub {
  margin-top: 1px;
  color: var(--fui-text-3, #616161);
  font-size: 11px;
}

.fui-cust-opt-count {
  color: var(--fui-text-3, #616161);
  font-size: 11px;
  white-space: nowrap;
}

/* ── Status Pills ── */
.fui-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 20px;
  padding: 0 7px;
  border-radius: var(--fui-radius-full, 9999px);
  font-size: 11px;
  font-weight: 600;
  line-height: 1;
}

.fui-status-pill--neutral {
  background-color: var(--fui-neutral-bg-4, #F0F0F0);
  color: var(--fui-text-3, #616161);
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
}

/* ── Footer ── */
.fui-dialog-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
}

.fui-footer-tip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--fui-text-3, #616161);
  font-size: 12px;
}

.fui-footer-tip i {
  font-size: 14px;
}

.fui-footer-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

/* ── Buttons (Fluent 2) ── */
:deep(.fui-btn-primary.p-button) {
  height: 32px;
  padding: 0 16px;
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-brand, #0F6CBD) !important;
  border: 1px solid var(--fui-brand, #0F6CBD) !important;
  color: var(--fui-on-brand, #FFFFFF) !important;
  font-size: 13px !important;
  font-weight: 600 !important;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  box-shadow: none !important;
  transition: background-color 0.12s ease, border-color 0.12s ease;
}

:deep(.fui-btn-primary.p-button:hover:not(:disabled)) {
  background: var(--fui-brand-hover, #115EA3) !important;
  border-color: var(--fui-brand-hover, #115EA3) !important;
}

:deep(.fui-btn-primary.p-button:active:not(:disabled)) {
  background: var(--fui-brand-pressed, #0C3B5E) !important;
  border-color: var(--fui-brand-pressed, #0C3B5E) !important;
}

:deep(.fui-btn-secondary.p-button) {
  height: 32px;
  padding: 0 14px;
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  border: 1px solid var(--fui-stroke-1, #D1D1D1) !important;
  color: var(--fui-text-1, #242424) !important;
  font-size: 13px !important;
  font-weight: 600 !important;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  box-shadow: none !important;
  transition: background-color 0.12s ease, border-color 0.12s ease;
}

:deep(.fui-btn-secondary.p-button:hover:not(:disabled)) {
  background: var(--fui-neutral-hover, rgba(0, 0, 0, 0.04)) !important;
  border-color: var(--fui-text-3, #616161) !important;
}

:deep(.p-button:focus-visible) {
  outline: 2px solid var(--fui-stroke-focus-1, #000000) !important;
  outline-offset: 1px !important;
  box-shadow: 0 0 0 3px var(--fui-stroke-focus-2, #FFFFFF) !important;
}

.tnum {
  font-family: var(--fui-font-number, "Segoe UI", "PingFang SC", "Microsoft YaHei UI", sans-serif);
  font-variant-numeric: tabular-nums;
}

/* ── Responsive & Reduced Motion ── */
@media (max-width: 680px) {
  :global(.fui-ledger-dialog) { width: calc(100vw - 20px) !important; }
  :global(.fui-dlg-content) { padding: 14px !important; }
  .fui-dialog-header { padding: 14px 16px 12px; }
  .fui-form-row { grid-template-columns: 1fr; }
  .fui-card-hd { flex-direction: column; align-items: flex-start; gap: 2px; }
  .fui-dialog-footer { flex-direction: column; align-items: flex-end; gap: 8px; }
  .fui-footer-tip { align-self: flex-start; }
}

@media (prefers-reduced-motion: reduce) {
  :deep(.p-button) {
    transition-duration: 0.01ms !important;
  }
}
</style>
