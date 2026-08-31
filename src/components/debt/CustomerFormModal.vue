<script setup lang="ts">
import { reactive, watch, computed, ref, nextTick } from 'vue'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import Textarea from 'primevue/textarea'
import ToggleSwitch from 'primevue/toggleswitch'
import { getCustomers } from '../../services/debtService'
import type { Customer, CreateCustomerDto, CustomerType } from '../../types'

const props = defineProps<{
  visible: boolean
  editingCustomer?: Customer | null
}>()

const emit = defineEmits<{
  save: [data: CreateCustomerDto & { withLedger: boolean; address?: string; recipient?: string; recipientPhone?: string }]
  close: []
}>()

interface FormState {
  type: CustomerType
  name: string
  phone: string
  remark: string
  withLedger: boolean
  address: string
  recipient: string
  recipientPhone: string
}

const form = reactive<FormState>({
  type: 'COMPANY',
  name: '',
  phone: '',
  remark: '',
  withLedger: false,
  address: '',
  recipient: '',
  recipientPhone: '',
})

const existingCustomers = ref<Customer[]>([])
const isEditing = computed(() => !!props.editingCustomer)
const nameInput = ref<any>(null)
const phoneInput = ref<any>(null)
const remarkInput = ref<any>(null)
const addressInput = ref<any>(null)
const recipientInput = ref<any>(null)
const recipientPhoneInput = ref<any>(null)

function focusInput(inputRef: any) {
  const target = inputRef?.value
  const input = target?.$el?.querySelector?.('input, textarea')
    ?? target?.input
    ?? target?.$el
    ?? target
  input?.focus?.()
  input?.select?.()
}

function focusNameInput() {
  nextTick(() => focusInput(nameInput))
}

function focusNextInput(current: 'name' | 'phone' | 'remark' | 'address' | 'recipient' | 'recipientPhone') {
  if (current === 'name') focusInput(phoneInput)
  else if (current === 'phone') focusInput(remarkInput)
  else if (current === 'remark' && form.withLedger) focusInput(addressInput)
  else if (current === 'address') focusInput(recipientInput)
  else if (current === 'recipient') focusInput(recipientPhoneInput)
  else if ((current === 'remark' || current === 'recipientPhone') && canSave.value) doSave()
}

watch(() => props.visible, async (v) => {
  if (!v) return
  form.withLedger = false
  form.address = ''
  form.recipient = ''
  form.recipientPhone = ''
  existingCustomers.value = (await getCustomers({ includeInactive: true }))
    .filter(c => c.id !== props.editingCustomer?.id)
  if (props.editingCustomer) {
    form.type = props.editingCustomer.type
    form.name = props.editingCustomer.name
    form.phone = props.editingCustomer.phone
    form.remark = props.editingCustomer.remark
  } else {
    form.type = 'COMPANY'
    form.name = ''
    form.phone = ''
    form.remark = ''
  }
  focusNameInput()
})

const phoneDupCustomers = computed(() => {
  const phone = form.phone.trim()
  return phone ? existingCustomers.value.filter(customer => customer.phone.trim() === phone) : []
})

const phoneDupMessage = computed(() => {
  const names = phoneDupCustomers.value.map(customer => customer.name).join('、')
  return `电话已关联现有客户「${names}」，请直接在其名下新建送货账本`
})

const canSave = computed(() => {
  if (!form.name.trim()) return false
  if (!form.phone.trim()) return false
  if (phoneDupCustomers.value.length) return false
  if (form.withLedger && !form.address.trim()) return false
  return true
})

function selectType(t: CustomerType) {
  form.type = t
}

function doSave() {
  if (!canSave.value) return
  emit('save', {
    type: form.type,
    name: form.name.trim(),
    phone: form.phone.trim(),
    remark: form.remark.trim(),
    withLedger: form.withLedger,
    address: form.withLedger ? form.address.trim() : undefined,
    recipient: form.withLedger ? form.recipient.trim() : undefined,
    recipientPhone: form.withLedger ? form.recipientPhone.trim() : undefined,
  })
}

function onUpdateVisible(v: boolean) {
  if (!v) emit('close')
}
</script>

<template>
  <!-- ── Fluent 2 Customer Modal (480px Standard Cardless Flat Layout) ── -->
  <Dialog
    :visible="visible"
    modal
    class="fui-customer-dialog"
    :style="{ width: '480px', maxWidth: 'calc(100vw - 32px)' }"
    :draggable="false"
    :dismissable-mask="true"
    @update:visible="onUpdateVisible"
  >
    <!-- ── Header ── -->
    <template #header>
      <div class="f-header">
        <div class="f-header-badge" :class="{ 'is-edit': isEditing }">
          <FluentIcon :name="isEditing ? 'edit' : 'person-add'" :size="18" />
        </div>
        <div class="f-header-text">
          <div class="f-title">{{ isEditing ? '修改客户信息' : '添加客户' }}</div>
          <p class="f-desc">
            {{ isEditing ? '更新客户类型、名称、电话与备注说明' : '建立客户档案，可同步创建首个送货账本' }}
          </p>
        </div>
      </div>
    </template>

    <!-- ── Body ── -->
    <div class="f-body">
      <!-- 贯穿分割线 1: 标题与客户类型之间 -->
      <div class="f-divider" role="separator"></div>

      <!-- ── Section 1: 客户类型选择器 (Segmented Group) ── -->
      <div class="f-section">
        <div class="f-field">
          <label class="f-label">客户类型 <span class="f-req">*</span></label>
          <div class="f-type-segment" role="radiogroup" aria-label="选择客户类型">
            <button
              type="button"
              role="radio"
              :aria-checked="form.type === 'COMPANY'"
              class="f-type-btn"
              :class="{ active: form.type === 'COMPANY' }"
              @click="selectType('COMPANY')"
            >
              <FluentIcon name="building" :size="14" />
              <span>公司客户</span>
            </button>

            <button
              type="button"
              role="radio"
              :aria-checked="form.type === 'INDIVIDUAL'"
              class="f-type-btn"
              :class="{ active: form.type === 'INDIVIDUAL' }"
              @click="selectType('INDIVIDUAL')"
            >
              <FluentIcon name="person" :size="14" />
              <span>个人客户</span>
            </button>

            <button
              type="button"
              role="radio"
              :aria-checked="form.type === 'RETAIL'"
              class="f-type-btn"
              :class="{ active: form.type === 'RETAIL' }"
              @click="selectType('RETAIL')"
            >
              <FluentIcon name="bag" :size="14" />
              <span>零售客户</span>
            </button>
          </div>
        </div>
      </div>

      <!-- ── Section 2: 客户姓名与电话 (双列严格 1fr 1fr 栅格) ── -->
      <div class="f-section">
        <div class="f-row-2col">
          <!-- 客户名称 -->
          <div class="f-field">
            <label class="f-label" for="cf-name">
              <span>客户名称 <span class="f-req">*</span></span>
            </label>
            <InputText
              id="cf-name"
              ref="nameInput"
              v-model="form.name"
              class="f-input"
              autofocus
              @keydown.enter.prevent="focusNextInput('name')"
            />
          </div>

          <!-- 联系电话 -->
          <div class="f-field">
            <label class="f-label" for="cf-phone">
              <span>联系电话 <span class="f-req">*</span></span>
            </label>
            <InputText
              id="cf-phone"
              ref="phoneInput"
              v-model="form.phone"
              class="f-input tnum"
              :class="{ 'is-invalid': phoneDupCustomers.length > 0 }"
              @keydown.enter.prevent="focusNextInput('phone')"
            />
          </div>
        </div>

        <!-- 电话重复提示 (固定高度容器，防高度抖动) -->
        <div class="f-warn-banner-container" :class="{ 'is-visible': phoneDupCustomers.length > 0 }">
          <div v-if="phoneDupCustomers.length > 0" class="f-warn-banner">
            <FluentIcon name="warning" :size="13" class="f-warn-icon" />
            <span class="f-warn-text">{{ phoneDupMessage }}</span>
          </div>
        </div>

        <!-- 备注说明 -->
        <div class="f-field">
          <label class="f-label" for="cf-remark">备注说明</label>
          <Textarea
            id="cf-remark"
            ref="remarkInput"
            v-model="form.remark"
            rows="2"
            auto-resize
            class="f-textarea"
            @keydown.enter.prevent="focusNextInput('remark')"
          />
        </div>
      </div>

      <!-- ── Section 3: 附加选项 - 同时创建首个送货账本 (仅在新增模式下显示) ── -->
      <template v-if="!isEditing">
        <!-- 贯穿分割线 2 -->
        <div class="f-divider" role="separator"></div>

        <div class="f-section">
          <div class="f-toggle-row" @click="form.withLedger = !form.withLedger">
            <div class="f-toggle-meta">
              <span class="f-toggle-title">
                <FluentIcon name="location" :size="14" />
                <span>同时创建首个送货账本</span>
              </span>
              <span class="f-toggle-desc">建立客户档案的同时，为其新建首个项目送货地址</span>
            </div>
            <ToggleSwitch :model-value="form.withLedger" @click.stop="form.withLedger = !form.withLedger" />
          </div>

          <!-- 账本表单字段 -->
          <div v-if="form.withLedger" class="f-ledger-fields">
            <div class="f-field">
              <label class="f-label" for="cf-address">
                <span>项目 / 送货地址 <span class="f-req">*</span></span>
              </label>
              <InputText
                id="cf-address"
                ref="addressInput"
                v-model="form.address"
                class="f-input"
                @keydown.enter.prevent="focusNextInput('address')"
              />
            </div>

            <div class="f-row-2col">
              <div class="f-field">
                <label class="f-label" for="cf-recipient">收货人</label>
                <InputText
                  id="cf-recipient"
                  ref="recipientInput"
                  v-model="form.recipient"
                  class="f-input"
                  @keydown.enter.prevent="focusNextInput('recipient')"
                />
              </div>

              <div class="f-field">
                <label class="f-label" for="cf-recipient-phone">收货电话</label>
                <InputText
                  id="cf-recipient-phone"
                  ref="recipientPhoneInput"
                  v-model="form.recipientPhone"
                  class="f-input tnum"
                  @keydown.enter.prevent="focusNextInput('recipientPhone')"
                />
              </div>
            </div>
          </div>
        </div>
      </template>
    </div>

    <!-- ── Footer ── -->
    <template #footer>
      <div class="f-footer-layout">
        <div class="f-footer-hint">
          <FluentIcon name="info" :size="13" />
          <span>带 <span class="f-req">*</span> 为必填项</span>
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
            <span>{{ isEditing ? '保存修改' : (form.withLedger ? '保存并建账本' : '保存客户') }}</span>
          </button>
        </div>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
/* ═══════════════════════════════════════════════════════════════════════════
   Fluent 2 — Customer Form Modal (Cardless Flat + Edge-to-Edge Dividers)
   ═══════════════════════════════════════════════════════════════════════════ */

/* ── Dialog Shell Overrides ── */
:deep(.p-dialog.fui-customer-dialog),
:global(.fui-customer-dialog.p-dialog) {
  border-radius: var(--fui-radius-lg, 8px) !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  box-shadow: var(--fui-shadow-dialog, 0 8px 32px rgba(0, 0, 0, 0.16)) !important;
  border: 1px solid var(--fui-stroke-2, #E0E0E0) !important;
  overflow: hidden !important;
}

:deep(.fui-customer-dialog .p-dialog-header),
:global(.fui-customer-dialog .p-dialog-header) {
  padding: 14px 20px 12px 20px !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  border-bottom: none !important;
}

:deep(.fui-customer-dialog .p-dialog-content),
:global(.fui-customer-dialog .p-dialog-content) {
  padding: 0 20px 14px 20px !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  overflow-x: hidden !important;
}

:deep(.fui-customer-dialog .p-dialog-footer),
:global(.fui-customer-dialog .p-dialog-footer) {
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

/* ── 3. Customer Type Segmented Group ── */
.f-type-segment {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
  background: var(--fui-neutral-bg-2, #FAFAFA);
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-md, 4px);
  padding: 3px;
}

.f-type-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 28px;
  border-radius: var(--fui-radius-sm, 3px);
  border: 1px solid transparent;
  background: transparent;
  color: var(--fui-text-2, #424242);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition: all 80ms ease;
  user-select: none;
}

.f-type-btn:hover:not(.active) {
  background: var(--fui-neutral-hover, rgba(0, 0, 0, 0.04));
  color: var(--fui-text-1, #242424);
}

.f-type-btn.active {
  background: var(--fui-neutral-bg-1, #FFFFFF);
  color: var(--fui-brand, #0F6CBD);
  font-weight: 600;
  border-color: var(--fui-stroke-2, #E0E0E0);
  box-shadow: var(--fui-shadow-card, 0 1px 2px rgba(0, 0, 0, 0.06));
}

/* ── 4. Filled Subtle Input Controls ── */
:deep(.fui-customer-dialog .f-input.p-inputtext),
:global(.fui-customer-dialog .f-input.p-inputtext) {
  height: 32px !important;
  background: var(--fui-neutral-bg-2, #FAFAFA) !important;
  border: 1px solid var(--fui-stroke-2, #E0E0E0) !important;
  border-radius: var(--fui-radius-md, 4px) !important;
  color: var(--fui-text-1, #242424) !important;
  font-size: 13px !important;
  font-weight: 400 !important;
  padding: 0 10px !important;
  transition: all 80ms ease !important;
  box-shadow: none !important;
  outline: none !important;
  width: 100% !important;
}

:deep(.fui-customer-dialog .f-input.p-inputtext::placeholder),
:global(.fui-customer-dialog .f-input.p-inputtext::placeholder) {
  font-weight: 400 !important;
  color: var(--fui-text-3, #616161) !important;
}

:deep(.fui-customer-dialog .f-input.p-inputtext.is-invalid),
:global(.fui-customer-dialog .f-input.p-inputtext.is-invalid) {
  border-color: var(--fui-status-danger-fg, #BC1010) !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
}

:deep(.fui-customer-dialog .f-textarea.p-textarea),
:global(.fui-customer-dialog .f-textarea.p-textarea) {
  background: var(--fui-neutral-bg-2, #FAFAFA) !important;
  border: 1px solid var(--fui-stroke-2, #E0E0E0) !important;
  border-radius: var(--fui-radius-md, 4px) !important;
  color: var(--fui-text-1, #242424) !important;
  font-size: 13px !important;
  font-weight: 400 !important;
  padding: 8px 10px !important;
  transition: all 80ms ease !important;
  box-shadow: none !important;
  outline: none !important;
  width: 100% !important;
  line-height: 1.45 !important;
}

:deep(.fui-customer-dialog .f-textarea.p-textarea::placeholder),
:global(.fui-customer-dialog .f-textarea.p-textarea::placeholder) {
  font-weight: 400 !important;
  color: var(--fui-text-3, #616161) !important;
}

/* Hover States */
:deep(.fui-customer-dialog .f-input.p-inputtext:hover),
:deep(.fui-customer-dialog .f-textarea.p-textarea:hover),
:global(.fui-customer-dialog .f-input.p-inputtext:hover),
:global(.fui-customer-dialog .f-textarea.p-textarea:hover) {
  background: var(--fui-neutral-bg-3, #F5F5F5) !important;
  border-color: var(--fui-stroke-1, #D1D1D1) !important;
}

/* Focus States */
:deep(.fui-customer-dialog .f-input.p-inputtext:focus),
:deep(.fui-customer-dialog .f-textarea.p-textarea:focus),
:global(.fui-customer-dialog .f-input.p-inputtext:focus),
:global(.fui-customer-dialog .f-textarea.p-textarea:focus) {
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  border-color: var(--fui-brand, #0F6CBD) !important;
  outline: none !important;
  box-shadow: none !important;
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

/* ── 6. Toggle Row & Ledger Fields ── */
.f-toggle-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 12px;
  background: var(--fui-neutral-bg-2, #FAFAFA);
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-md, 4px);
  cursor: pointer;
  user-select: none;
  transition: all 80ms ease;
}

.f-toggle-row:hover {
  background: var(--fui-neutral-bg-3, #F5F5F5);
  border-color: var(--fui-stroke-1, #D1D1D1);
}

.f-toggle-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.f-toggle-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--fui-text-1, #242424);
}

.f-toggle-desc {
  font-size: 11.5px;
  color: var(--fui-text-3, #616161);
}

.f-ledger-fields {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px 12px;
  background: var(--fui-neutral-bg-2, #FAFAFA);
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-md, 4px);
  margin-top: 2px;
  animation: fadeIn 0.15s ease;
}

@keyframes fadeIn {
  from { opacity: 0; transform: translateY(-2px); }
  to { opacity: 1; transform: translateY(0); }
}

/* ── 7. Footer 布局 ── */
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

/* ── 8. Buttons ── */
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
