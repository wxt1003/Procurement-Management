<script setup lang="ts">
import { reactive, ref, computed, watch, nextTick } from 'vue'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import Textarea from 'primevue/textarea'
import AutoComplete from 'primevue/autocomplete'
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
  else if (current === 'remark' && canSave.value) doSave()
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
  <!-- ── Fluent 2 Ledger Form Modal (480px Standard Cardless Flat Layout) ── -->
  <Dialog
    :visible="visible"
    modal
    class="fui-ledger-dialog"
    :style="{ width: '480px', maxWidth: 'calc(100vw - 32px)' }"
    :draggable="false"
    :dismissable-mask="true"
    @update:visible="onUpdateVisible"
  >
    <!-- ── Header ── -->
    <template #header>
      <div class="f-header">
        <div class="f-header-badge" :class="{ 'is-edit': isEditing }">
          <FluentIcon :name="isEditing ? 'edit' : 'location'" :size="18" />
        </div>
        <div class="f-header-text">
          <div class="f-title">{{ isEditing ? '修改送货地址' : '新建地址账本' }}</div>
          <p class="f-desc">
            {{ isEditing ? '更新该账本的送货地址、收货人与联系电话' : '为客户建立送货地址，用于后续记录欠款与收款' }}
          </p>
        </div>
      </div>
    </template>

    <!-- ── Body ── -->
    <div class="f-body">
      <!-- 贯穿分割线 1: 标题与客户选择之间 -->
      <div class="f-divider" role="separator"></div>

      <!-- ── Section 1: 归属客户 ── -->
      <div class="f-section">
        <!-- 客户已锁定/编辑模式展示 -->
        <div v-if="isLocked && lockedCustomer" class="f-locked-customer">
          <div class="f-cust-avatar" :style="{ background: avatarColor(lockedCustomer.id) }">
            {{ customerInitial(lockedCustomer.name, lockedCustomer.type) }}
          </div>
          <div class="f-locked-meta">
            <span class="f-locked-name">{{ lockedCustomer.name }}</span>
            <span class="f-locked-sub">
              {{ lockedCustomer.type === 'COMPANY' ? '公司客户' : lockedCustomer.type === 'RETAIL' ? '零售客户' : '个人客户' }}
              <template v-if="lockedCustomer.phone"> · {{ lockedCustomer.phone }}</template>
            </span>
          </div>
          <span class="f-locked-pill">已锁定</span>
        </div>

        <!-- 客户选择器（新建模式） -->
        <div v-else class="f-field">
          <label class="f-label" for="ledger-customer">
            <span>客户名称 <span class="f-req">*</span></span>
          </label>
          <AutoComplete
            input-id="ledger-customer"
            ref="customerInput"
            v-model="selectedCustomer"
            :suggestions="customerSuggestions"
            option-label="name"
            placeholder="搜索客户姓名或手机号"
            class="f-autocomplete"
            dropdown
            @complete="searchCustomers"
            @item-select="onCustomerSelect"
            @clear="onCustomerClear"
            @keydown.enter.prevent="focusNextInput('customer')"
          >
            <template #option="{ option }">
              <div class="f-cust-opt">
                <div class="f-cust-avatar small" :style="{ background: avatarColor(option.id) }">
                  {{ customerInitial(option.name, option.type) }}
                </div>
                <div class="f-cust-opt-meta">
                  <span class="f-cust-opt-name">{{ option.name }}</span>
                  <span class="f-cust-opt-sub">
                    {{ option.type === 'COMPANY' ? '公司' : option.type === 'RETAIL' ? '零售' : '个人' }}
                    <template v-if="option.phone"> · {{ option.phone }}</template>
                  </span>
                </div>
                <span class="f-cust-opt-count tnum">{{ option.activeLedgers }} 本</span>
              </div>
            </template>
          </AutoComplete>

          <!-- 选中客户信息展示卡片 -->
          <div v-if="selectedCustomer && typeof selectedCustomer === 'object' && selectedCustomer.id" class="f-selected-customer">
            <div class="f-cust-avatar" :style="{ background: avatarColor(selectedCustomer.id) }">
              {{ customerInitial(selectedCustomer.name, selectedCustomer.type) }}
            </div>
            <div class="f-selected-meta">
              <div class="f-selected-title-row">
                <strong class="f-selected-name">{{ selectedCustomer.name }}</strong>
                <span class="f-selected-type-badge">
                  {{ selectedCustomer.type === 'COMPANY' ? '公司客户' : selectedCustomer.type === 'RETAIL' ? '零售客户' : '个人客户' }}
                </span>
              </div>
              <div class="f-selected-sub">
                <span v-if="selectedCustomer.phone" class="f-selected-info-item tnum">
                  <FluentIcon name="phone" :size="11" />{{ selectedCustomer.phone }}
                </span>
                <span class="f-selected-info-item tnum">
                  <FluentIcon name="book-2" :size="11" />已建 {{ selectedCustomer.activeLedgers ?? 0 }} 本送货账本
                </span>
              </div>
            </div>
            <button
              type="button"
              class="f-clear-selected-btn"
              title="清除选择"
              aria-label="清除选择"
              @click="onCustomerClear"
            >
              <FluentIcon name="dismiss" :size="12" />
            </button>
          </div>
        </div>
      </div>

      <!-- 贯穿分割线 2: 客户与地址联系人之间 -->
      <div class="f-divider" role="separator"></div>

      <!-- ── Section 2: 地址与交接联系人 ── -->
      <div class="f-section">
        <!-- 项目 / 送货地址 -->
        <div class="f-field">
          <label class="f-label" for="ledger-address">
            <span>项目 / 送货地址 <span class="f-req">*</span></span>
          </label>
          <InputText
            id="ledger-address"
            ref="addressInput"
            v-model="form.address"
            class="f-input"
            :class="{ 'is-invalid': addressDup }"
            @keydown.enter.prevent="focusNextInput('address')"
          />
        </div>

        <!-- 地址重复提示 (固定高度容器，防高度抖动) -->
        <div class="f-warn-banner-container" :class="{ 'is-visible': addressDup }">
          <div v-if="addressDup" class="f-warn-banner">
            <FluentIcon name="warning" :size="13" class="f-warn-icon" />
            <span class="f-warn-text">该客户名下已存在相同地址的账本，请更换或补充区分后缀</span>
          </div>
        </div>

        <!-- 收货人 & 联系电话 (双列严格 1fr 1fr 栅格) -->
        <div class="f-row-2col">
          <div class="f-field">
            <label class="f-label" for="ledger-recipient">收货人</label>
            <InputText
              id="ledger-recipient"
              ref="recipientInput"
              v-model="form.recipient"
              class="f-input"
              @keydown.enter.prevent="focusNextInput('recipient')"
            />
          </div>

          <div class="f-field">
            <label class="f-label" for="ledger-recipient-phone">联系电话</label>
            <InputText
              id="ledger-recipient-phone"
              ref="recipientPhoneInput"
              v-model="form.recipientPhone"
              class="f-input tnum"
              @keydown.enter.prevent="focusNextInput('recipientPhone')"
            />
          </div>
        </div>
      </div>

      <!-- 贯穿分割线 3: 地址联系人与备注之间 -->
      <div class="f-divider" role="separator"></div>

      <!-- ── Section 3: 账本备注说明 ── -->
      <div class="f-section">
        <div class="f-field">
          <label class="f-label" for="ledger-remark">账本备注说明</label>
          <Textarea
            id="ledger-remark"
            ref="remarkInput"
            v-model="form.remark"
            rows="2"
            auto-resize
            placeholder="例如：账期约定、送货时间要求或其他补充说明（选填）"
            class="f-textarea"
            @keydown.enter.prevent="focusNextInput('remark')"
          />
        </div>
      </div>
    </div>

    <!-- ── Footer ── -->
    <template #footer>
      <div class="f-footer-layout">
        <div class="f-footer-hint">
          <FluentIcon name="info" :size="13" />
          <span>{{ isEditing ? '仅修改地址资料，不影响账目流水' : '创建后初始余额为 ¥0，可直接记账' }}</span>
        </div>

        <div class="f-footer-actions">
          <button
            type="button"
            class="f-btn f-btn-sec"
            @click="emit('close')"
          >
            取消
          </button>
          <button
            type="button"
            class="f-btn f-btn-pri"
            :disabled="!canSave"
            @click="doSave"
          >
            <FluentIcon name="checkmark-circle" :size="14" />
            <span>{{ isEditing ? '保存修改' : '创建账本' }}</span>
          </button>
        </div>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
/* ═══════════════════════════════════════════════════════════════════════════
   Fluent 2 — Ledger Form Modal (Cardless Flat + Edge-to-Edge Dividers)
   ═══════════════════════════════════════════════════════════════════════════ */

/* ── Dialog Shell Overrides ── */
:deep(.p-dialog.fui-ledger-dialog),
:global(.fui-ledger-dialog.p-dialog) {
  border-radius: var(--fui-radius-lg, 8px) !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  box-shadow: var(--fui-shadow-dialog, 0 8px 32px rgba(0, 0, 0, 0.16)) !important;
  border: 1px solid var(--fui-stroke-2, #E0E0E0) !important;
  overflow: hidden !important;
}

:deep(.fui-ledger-dialog .p-dialog-header),
:global(.fui-ledger-dialog .p-dialog-header) {
  padding: 14px 20px 12px 20px !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  border-bottom: none !important;
}

:deep(.fui-ledger-dialog .p-dialog-content),
:global(.fui-ledger-dialog .p-dialog-content) {
  padding: 0 20px 14px 20px !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  overflow-x: hidden !important;
}

:deep(.fui-ledger-dialog .p-dialog-footer),
:global(.fui-ledger-dialog .p-dialog-footer) {
  padding: 12px 20px !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  border-top: 1px solid var(--fui-stroke-2, #E0E0E0) !important;
}

/* ── 1. Header ── */
.f-header {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  width: 100%;
}

.f-header-badge {
  width: 36px;
  height: 36px;
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-brand-subtle, #EBF3FC);
  color: var(--fui-brand, #0F6CBD);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.f-header-badge.is-edit {
  background: #F0F4F8;
  color: #2B579A;
}

.f-header-text {
  flex: 1;
  min-width: 0;
}

.f-title {
  font-size: 15px;
  font-weight: 650;
  color: var(--fui-text-1, #242424);
  line-height: 22px;
}

.f-desc {
  font-size: 12px;
  color: var(--fui-text-3, #616161);
  margin: 2px 0 0;
  line-height: 17px;
}

/* ── 2. Body & Sections ── */
.f-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 0;
}

/* ── 贯穿分割线 (Edge-to-Edge) ── */
.f-divider {
  height: 1px;
  background-color: var(--fui-stroke-2, #E0E0E0);
  margin: 2px -20px;
  width: calc(100% + 40px);
  border: none;
  flex-shrink: 0;
}

.f-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.f-row-2col {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  align-items: start;
}

.f-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.f-label {
  display: flex;
  align-items: center;
  gap: 3px;
  color: var(--fui-text-2, #424242);
  font-size: 12px;
  font-weight: 600;
  line-height: 16px;
}

.f-req {
  color: var(--fui-status-danger-fg, #BC1010);
  font-weight: 700;
  margin-left: 1px;
}

/* ── 3. Filled Subtle Input Controls & AutoComplete ── */
:deep(.fui-ledger-dialog .f-input.p-inputtext),
:global(.fui-ledger-dialog .f-input.p-inputtext) {
  height: 32px !important;
  background: var(--fui-neutral-bg-2, #FAFAFA) !important;
  border: 1px solid var(--fui-stroke-2, #E0E0E0) !important;
  border-radius: var(--fui-radius-md, 4px) !important;
  color: var(--fui-text-1, #242424) !important;
  font-size: 13px !important;
  font-weight: 500 !important;
  padding: 0 10px !important;
  transition: all 80ms ease !important;
  box-shadow: none !important;
  outline: none !important;
  width: 100% !important;
}

:deep(.fui-ledger-dialog .f-input.p-inputtext.is-invalid),
:global(.fui-ledger-dialog .f-input.p-inputtext.is-invalid) {
  border-color: var(--fui-status-danger-fg, #BC1010) !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
}

:deep(.fui-ledger-dialog .f-textarea.p-textarea),
:global(.fui-ledger-dialog .f-textarea.p-textarea) {
  background: var(--fui-neutral-bg-2, #FAFAFA) !important;
  border: 1px solid var(--fui-stroke-2, #E0E0E0) !important;
  border-radius: var(--fui-radius-md, 4px) !important;
  color: var(--fui-text-1, #242424) !important;
  font-size: 13px !important;
  font-weight: 500 !important;
  padding: 8px 10px !important;
  transition: all 80ms ease !important;
  box-shadow: none !important;
  outline: none !important;
  width: 100% !important;
  line-height: 1.45 !important;
}

/* AutoComplete */
:deep(.fui-ledger-dialog .f-autocomplete.p-autocomplete),
:global(.fui-ledger-dialog .f-autocomplete.p-autocomplete) {
  height: 32px !important;
  background: var(--fui-neutral-bg-2, #FAFAFA) !important;
  border: 1px solid var(--fui-stroke-2, #E0E0E0) !important;
  border-radius: var(--fui-radius-md, 4px) !important;
  transition: all 80ms ease !important;
  box-shadow: none !important;
  outline: none !important;
  width: 100% !important;
  display: flex !important;
}

:deep(.fui-ledger-dialog .f-autocomplete .p-autocomplete-input),
:deep(.fui-ledger-dialog .f-autocomplete .p-inputtext),
:global(.fui-ledger-dialog .f-autocomplete .p-autocomplete-input) {
  height: 100% !important;
  padding: 0 10px !important;
  font-size: 13px !important;
  font-weight: 500 !important;
  color: var(--fui-text-1, #242424) !important;
  background: transparent !important;
  border: none !important;
  box-shadow: none !important;
  outline: none !important;
  flex: 1 1 auto !important;
}

:deep(.fui-ledger-dialog .f-autocomplete .p-autocomplete-dropdown),
:global(.fui-ledger-dialog .f-autocomplete .p-autocomplete-dropdown) {
  width: 32px !important;
  height: 100% !important;
  border: none !important;
  border-left: 1px solid var(--fui-stroke-2, #E0E0E0) !important;
  background: transparent !important;
  color: var(--fui-text-3, #616161) !important;
}

/* Hover States */
:deep(.fui-ledger-dialog .f-input.p-inputtext:hover),
:deep(.fui-ledger-dialog .f-textarea.p-textarea:hover),
:deep(.fui-ledger-dialog .f-autocomplete:hover),
:global(.fui-ledger-dialog .f-input.p-inputtext:hover),
:global(.fui-ledger-dialog .f-textarea.p-textarea:hover),
:global(.fui-ledger-dialog .f-autocomplete:hover) {
  background: var(--fui-neutral-bg-3, #F5F5F5) !important;
  border-color: var(--fui-stroke-1, #D1D1D1) !important;
}

/* Focus States */
:deep(.fui-ledger-dialog .f-input.p-inputtext:focus),
:deep(.fui-ledger-dialog .f-textarea.p-textarea:focus),
:deep(.fui-ledger-dialog .f-autocomplete:focus-within),
:global(.fui-ledger-dialog .f-input.p-inputtext:focus),
:global(.fui-ledger-dialog .f-textarea.p-textarea:focus),
:global(.fui-ledger-dialog .f-autocomplete:focus-within) {
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  border-color: var(--fui-brand, #0F6CBD) !important;
  outline: none !important;
  box-shadow: none !important;
}

/* ── 4. Locked Customer Card ── */
.f-locked-customer {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-2, #FAFAFA);
}

.f-cust-avatar {
  width: 28px;
  height: 28px;
  border-radius: 4px;
  color: #FFFFFF;
  font-size: 12px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.f-cust-avatar.small {
  width: 22px;
  height: 22px;
  font-size: 11px;
}

.f-locked-meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.f-locked-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--fui-text-1, #242424);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.f-locked-sub {
  font-size: 11.5px;
  color: var(--fui-text-3, #616161);
  margin-top: 1px;
}

.f-locked-pill {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 9999px;
  background: var(--fui-neutral-bg-4, #F0F0F0);
  color: var(--fui-text-2, #424242);
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  flex-shrink: 0;
}

/* ── Selected Customer Card ── */
.f-selected-customer {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  margin-top: 4px;
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-2, #FAFAFA);
  animation: fadeIn 0.15s ease;
}

@keyframes fadeIn {
  from { opacity: 0; transform: translateY(-2px); }
  to { opacity: 1; transform: translateY(0); }
}

.f-selected-meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.f-selected-title-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.f-selected-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--fui-text-1, #242424);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.f-selected-type-badge {
  font-size: 10.5px;
  padding: 1px 6px;
  border-radius: 9999px;
  background: var(--fui-neutral-bg-4, #F0F0F0);
  color: var(--fui-text-2, #424242);
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  flex-shrink: 0;
  line-height: 14px;
}

.f-selected-sub {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 11.5px;
  color: var(--fui-text-3, #616161);
}

.f-selected-info-item {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.f-clear-selected-btn {
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid transparent;
  border-radius: var(--fui-radius-md, 4px);
  background: transparent;
  color: var(--fui-text-3, #616161);
  cursor: pointer;
  padding: 0;
  flex-shrink: 0;
  transition: all 80ms ease;
}

.f-clear-selected-btn:hover {
  background: var(--fui-neutral-hover, rgba(0, 0, 0, 0.04));
  color: var(--fui-text-1, #242424);
  border-color: var(--fui-stroke-2, #E0E0E0);
}

/* ── AutoComplete Customer Option ── */
.f-cust-opt {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 2px 0;
}

.f-cust-opt-meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.f-cust-opt-name {
  font-size: 13px;
  font-weight: 500;
  color: var(--fui-text-1, #242424);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.f-cust-opt-sub {
  font-size: 11px;
  color: var(--fui-text-3, #616161);
}

.f-cust-opt-count {
  font-size: 11px;
  color: var(--fui-text-3, #616161);
  background: var(--fui-neutral-bg-3, #F5F5F5);
  padding: 2px 6px;
  border-radius: 4px;
  flex-shrink: 0;
}

/* ── 5. Anti-Layout-Shift Warning Container ── */
.f-warn-banner-container {
  min-height: 0;
  transition: all 120ms ease;
}
.f-warn-banner-container.is-visible {
  margin-top: 2px;
}

.f-warn-banner {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border: 1px solid #FECACA;
  border-radius: var(--fui-radius-md, 4px);
  background: #FEF2F2;
  color: var(--fui-status-danger-fg, #BC1010);
  font-size: 12px;
  line-height: 16px;
}

.f-warn-icon {
  flex-shrink: 0;
  color: var(--fui-status-danger-fg, #BC1010);
}

.f-warn-text {
  flex: 1;
  min-width: 0;
}

/* ── 6. Footer 布局 ── */
.f-footer-layout {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
}

.f-footer-hint {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--fui-text-3, #616161);
  font-size: 12px;
  font-weight: 500;
}

.f-footer-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

/* ── 7. Buttons ── */
.f-btn {
  height: 32px;
  padding: 0 16px;
  border-radius: var(--fui-radius-md, 4px);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  transition: all 80ms ease;
  user-select: none;
  box-sizing: border-box;
}

.f-btn-sec {
  border: 1px solid var(--fui-stroke-1, #D1D1D1);
  background: var(--fui-neutral-bg-1, #FFFFFF);
  color: var(--fui-text-2, #424242);
}
.f-btn-sec:hover:not(:disabled) {
  background: var(--fui-neutral-hover, rgba(0, 0, 0, 0.04));
  border-color: var(--fui-text-3, #616161);
}

.f-btn-pri {
  border: 1px solid transparent;
  background: var(--fui-brand, #0F6CBD);
  color: var(--fui-on-brand, #FFFFFF);
}
.f-btn-pri:hover:not(:disabled) {
  background: var(--fui-brand-hover, #115EA3);
}

.f-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.tnum {
  font-variant-numeric: tabular-nums;
}
</style>
