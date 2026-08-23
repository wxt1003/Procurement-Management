<script setup lang="ts">
import { reactive, watch, computed, ref, nextTick } from 'vue'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import Textarea from 'primevue/textarea'
import Button from 'primevue/button'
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
  else focusInput(nameInput)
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
  return `联系电话已关联客户「${names}」，请直接在该客户名下新建送货信息。`
})

const canSave = computed(() => {
  if (!form.name.trim()) return false
  if (!form.phone.trim()) return false
  if (phoneDupCustomers.value.length) return false
  if (form.withLedger && !form.address.trim()) return false
  return true
})

const previewName = computed(() => form.name.trim() || '新客户')
const previewPhone = computed(() => form.phone.trim() || '未填写电话')

const typeChipClass = computed(() => {
  if (form.type === 'COMPANY') return 'fui-pill--info'
  if (form.type === 'RETAIL') return 'fui-pill--warning'
  return 'fui-pill--success'
})

const typeChipIcon = computed(() => {
  if (form.type === 'COMPANY') return 'building'
  if (form.type === 'RETAIL') return 'bag'
  return 'person'
})

const typeChipLabel = computed(() => {
  if (form.type === 'COMPANY') return '公司客户'
  if (form.type === 'RETAIL') return '零售客户'
  return '个人客户'
})

const typeLogoClass = computed(() => `type-${form.type.toLowerCase()}`)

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
  <Dialog
    :visible="visible"
    modal
    :style="{ width: '580px', maxWidth: 'calc(100vw - 32px)' }"
    :draggable="false"
    :dismissable-mask="true"
    class="fui-customer-dialog"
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
          <FluentIcon :name="isEditing ? 'user-edit' : 'user-plus'" :size="18" aria-hidden="true" />
        </div>
        <div class="fui-header-text">
          <div class="fui-header-title-row">
            <span class="fui-title">{{ isEditing ? '修改客户信息' : '添加客户' }}</span>
          </div>
          <p class="fui-desc">
            {{ isEditing ? '更新客户类型、名称、电话与备注' : '建立客户档案，可同步创建首个送货账本' }}
          </p>
        </div>
      </div>
    </template>

    <!-- ── 2. Form Body (Fluent 2 表单区域) ── -->
    <div class="fui-dialog-form">
      <!-- Live Preview Card (实时档案卡片) -->
      <div class="fui-preview-card" aria-label="档案预览">
        <div class="fui-preview-avatar" :class="typeLogoClass">
          <FluentIcon :name="typeChipIcon" :size="20" aria-hidden="true" />
        </div>
        <div class="fui-preview-meta">
          <div class="fui-preview-name" :class="{ placeholder: !form.name.trim() }">
            {{ previewName }}
          </div>
          <div class="fui-preview-sub">
            <span class="fui-status-pill" :class="typeChipClass">
              <FluentIcon :name="typeChipIcon" :size="12" aria-hidden="true" />
              {{ typeChipLabel }}
            </span>
            <span class="fui-preview-phone tnum" :class="{ muted: !form.phone.trim() }">
              <FluentIcon name="phone" :size="12" aria-hidden="true" />
              {{ previewPhone }}
            </span>
          </div>
        </div>
        <div v-if="!isEditing && form.withLedger" class="fui-preview-result">
          <span><FluentIcon name="user-check" :size="12" aria-hidden="true" />客户档案</span>
          <FluentIcon name="add" :size="10" class="fui-result-plus" aria-hidden="true" />
          <span><FluentIcon name="book-2" :size="12" aria-hidden="true" />送货账本</span>
        </div>
      </div>

      <!-- 客户类型选择卡片组 -->
      <div class="fui-form-field">
        <label class="fui-form-label">
          <span>客户类型 <span class="req">*</span></span>
        </label>
        <div class="fui-type-grid" role="radiogroup" aria-label="选择客户类型">
          <button
            type="button"
            role="radio"
            :aria-checked="form.type === 'COMPANY'"
            class="fui-type-card"
            :class="{ active: form.type === 'COMPANY' }"
            @click="selectType('COMPANY')"
          >
            <div class="fui-type-icon company"><FluentIcon name="building" :size="18" aria-hidden="true" /></div>
            <div class="fui-type-meta">
              <div class="fui-type-title">公司</div>
              <div class="fui-type-sub">长期合作的装饰/工程公司</div>
            </div>
            <FluentIcon v-if="form.type === 'COMPANY'" name="checkmark-circle" :filled="true" :size="14" class="fui-type-check" aria-hidden="true" />
          </button>

          <button
            type="button"
            role="radio"
            :aria-checked="form.type === 'INDIVIDUAL'"
            class="fui-type-card"
            :class="{ active: form.type === 'INDIVIDUAL' }"
            @click="selectType('INDIVIDUAL')"
          >
            <div class="fui-type-icon individual"><FluentIcon name="person" :size="18" aria-hidden="true" /></div>
            <div class="fui-type-meta">
              <div class="fui-type-title">个人</div>
              <div class="fui-type-sub">工长、项目经理、散户</div>
            </div>
            <FluentIcon v-if="form.type === 'INDIVIDUAL'" name="checkmark-circle" :filled="true" :size="14" class="fui-type-check" aria-hidden="true" />
          </button>

          <button
            type="button"
            role="radio"
            :aria-checked="form.type === 'RETAIL'"
            class="fui-type-card"
            :class="{ active: form.type === 'RETAIL' }"
            @click="selectType('RETAIL')"
          >
            <div class="fui-type-icon retail"><FluentIcon name="bag" :size="18" aria-hidden="true" /></div>
            <div class="fui-type-meta">
              <div class="fui-type-title">零售</div>
              <div class="fui-type-sub">一次性客户、现结短账期</div>
            </div>
            <FluentIcon v-if="form.type === 'RETAIL'" name="checkmark-circle" :filled="true" :size="14" class="fui-type-check" aria-hidden="true" />
          </button>
        </div>
      </div>

      <!-- 客户名称与联系电话 -->
      <div class="fui-form-row">
        <div class="fui-form-field fui-flex-2">
          <label class="fui-form-label" for="cf-name">
            <span>客户名称 <span class="req">*</span></span>
          </label>
          <div class="fui-input-box">
            <FluentIcon name="person" :size="14" class="fui-input-icon" aria-hidden="true" />
            <InputText
              id="cf-name"
              ref="nameInput"
              v-model="form.name"
              :placeholder="form.type === 'COMPANY' ? '例如：建材装饰公司A' : '例如：张老板'"
              class="fui-inner-input"
              autofocus
              @keydown.enter.prevent="focusNextInput('name')"
            />
          </div>
        </div>

        <div class="fui-form-field fui-flex-1">
          <label class="fui-form-label" for="cf-phone">
            <span>联系电话 <span class="req">*</span></span>
          </label>
          <div class="fui-input-box" :class="{ 'is-invalid': phoneDupCustomers.length }">
            <FluentIcon name="phone" :size="14" class="fui-input-icon" aria-hidden="true" />
            <InputText
              id="cf-phone"
              ref="phoneInput"
              v-model="form.phone"
              placeholder="请输入联系电话"
              class="fui-inner-input tnum"
              @keydown.enter.prevent="focusNextInput('phone')"
            />
          </div>
        </div>
      </div>

      <!-- 重复电话警告提示 -->
      <div v-if="phoneDupCustomers.length" class="fui-phone-warn-banner" :title="phoneDupMessage">
        <FluentIcon name="warning" :size="14" aria-hidden="true" />
        <span>{{ phoneDupMessage }}</span>
      </div>

      <!-- 备注信息 -->
      <div class="fui-form-field">
        <label class="fui-form-label" for="cf-remark">
          <span>备注说明</span>
        </label>
        <div class="fui-input-box fui-textarea-box">
          <FluentIcon name="note" :size="14" class="fui-input-icon" aria-hidden="true" />
          <Textarea
            id="cf-remark"
            ref="remarkInput"
            v-model="form.remark"
            placeholder="经办人 / 常驻联系地址 / 特别结算说明…"
            rows="2"
            auto-resize
            class="fui-inner-input fui-inner-textarea"
            @keydown.enter.prevent="focusNextInput('remark')"
          />
        </div>
      </div>

      <!-- 附加选项：同时创建首个送货账本 (仅在新增模式下显示) -->
      <template v-if="!isEditing">
        <div class="fui-form-divider">
          <span class="fui-divider-text">附加选项</span>
        </div>

        <div class="fui-ledger-accordion" :class="{ 'is-active': form.withLedger }">
          <button
            type="button"
            class="fui-ledger-toggle-btn"
            :aria-expanded="form.withLedger"
            @click="form.withLedger = !form.withLedger"
          >
            <div class="fui-ledger-toggle-icon">
              <FluentIcon name="location" :size="18" aria-hidden="true" />
            </div>
            <div class="fui-ledger-toggle-meta">
              <div class="fui-ledger-title">同时创建首个送货账本</div>
              <div class="fui-ledger-sub">勾选后立即为该客户建立一个项目送货地址账本</div>
            </div>
            <div class="fui-switch-pill" :class="{ on: form.withLedger }">
              <span class="fui-switch-dot"></span>
            </div>
          </button>

          <transition name="fui-collapse">
            <div v-if="form.withLedger" class="fui-ledger-subform">
              <div class="fui-form-field">
                <label class="fui-form-label" for="cf-address">
                  <span>项目 / 送货地址 <span class="req">*</span></span>
                </label>
                <div class="fui-input-box">
                  <FluentIcon name="location" :size="14" class="fui-input-icon" aria-hidden="true" />
                  <InputText
                    id="cf-address"
                    ref="addressInput"
                    v-model="form.address"
                    placeholder="例如：航天城二期商业街商铺装修"
                    class="fui-inner-input"
                    @keydown.enter.prevent="focusNextInput('address')"
                  />
                </div>
              </div>

              <div class="fui-form-row">
                <div class="fui-form-field">
                  <label class="fui-form-label" for="cf-recipient">
                    <span>收货人</span>
                  </label>
                  <div class="fui-input-box">
                    <FluentIcon name="person-circle" :size="14" class="fui-input-icon" aria-hidden="true" />
                    <InputText
                      id="cf-recipient"
                      ref="recipientInput"
                      v-model="form.recipient"
                      placeholder="例如：陈经理"
                      class="fui-inner-input"
                      @keydown.enter.prevent="focusNextInput('recipient')"
                    />
                  </div>
                </div>

                <div class="fui-form-field">
                  <label class="fui-form-label" for="cf-recipient-phone">
                    <span>收货电话</span>
                  </label>
                  <div class="fui-input-box">
                    <FluentIcon name="phone" :size="14" class="fui-input-icon" aria-hidden="true" />
                    <InputText
                      id="cf-recipient-phone"
                      ref="recipientPhoneInput"
                      v-model="form.recipientPhone"
                      placeholder="13800138000"
                      class="fui-inner-input tnum"
                      @keydown.enter.prevent="focusNextInput('recipientPhone')"
                    />
                  </div>
                </div>
              </div>
            </div>
          </transition>
        </div>
      </template>
    </div>

    <!-- ── 3. Footer (Fluent 2 底部操作栏) ── -->
    <template #footer>
      <div class="fui-dialog-footer">
        <div class="fui-footer-tip">
          <FluentIcon name="info" :size="14" aria-hidden="true" />
          <span>带 <em class="req-star">*</em> 标记的为必填项</span>
        </div>
        <div class="fui-footer-actions">
          <Button
            label="取消"
            severity="secondary"
            class="fui-btn-secondary"
            @click="emit('close')"
          />
          <Button
            :label="isEditing ? '保存修改' : (form.withLedger ? '保存并建账本' : '保存客户')"
            :disabled="!canSave"
            class="fui-btn-primary"
            @click="doSave"
          >
            <FluentIcon name="save" :size="14" />
            <span>{{ isEditing ? '保存修改' : (form.withLedger ? '保存并建账本' : '保存客户') }}</span>
          </Button>
        </div>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
/* ═══════════════════════════════════════════════════
   FLUENT 2 DIALOG SPECIFICATION STYLES
═══════════════════════════════════════════════════ */

:global(.fui-customer-dialog) {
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
  padding: 18px 22px !important;
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
  overflow-y: auto;
}

:global(.fui-dlg-footer) {
  padding: 12px 20px !important;
  border-top: 1px solid var(--fui-stroke-2, #E0E0E0);
  background-color: var(--fui-neutral-bg-2, #FAFAFA);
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
  border-color: var(--fui-status-warning-stroke, #FFE17B);
  background-color: var(--fui-status-warning-bg, #FFF4CE);
  color: var(--fui-status-warning-fg, #835B00);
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
  gap: 14px;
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

.fui-flex-1 { flex: 1; }
.fui-flex-2 { flex: 2; }

/* ── Labels ── */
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

/* ── Input Box & Wrappers ── */
.fui-input-box {
  display: flex;
  align-items: center;
  min-width: 0;
  height: 34px;
  border: 1px solid var(--fui-stroke-1, #D1D1D1);
  border-radius: var(--fui-radius-md, 4px);
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
  transition: border-color 0.12s ease, box-shadow 0.12s ease;
  overflow: hidden;
}

.fui-input-box:hover {
  border-color: var(--fui-text-3, #616161);
}

.fui-input-box:focus-within {
  border-color: var(--fui-brand, #0F6CBD);
  outline: none;
}

.fui-input-box.is-invalid {
  border-color: var(--fui-status-danger-fg, #BC1010) !important;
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

:deep(.fui-inner-input) {
  box-sizing: border-box;
  flex: 1 1 auto;
  width: 100%;
  min-width: 0;
  height: 100%;
  border: 0 !important;
  border-radius: 0 !important;
  outline: 0 !important;
  background: transparent !important;
  color: var(--fui-text-1, #242424) !important;
  font-size: 13px !important;
  font-weight: 400 !important;
  box-shadow: none !important;
  padding: 0 10px 0 0 !important;
}

:deep(.fui-inner-input::placeholder) {
  color: var(--fui-text-3, #616161) !important;
  font-size: 13px !important;
  font-weight: 400 !important;
}

.fui-textarea-box {
  align-items: flex-start;
  min-height: 68px;
  height: auto;
}

.fui-textarea-box .fui-input-icon {
  padding-top: 8px;
}

:deep(textarea.fui-inner-textarea) {
  min-height: 52px;
  padding: 8px 10px 8px 0 !important;
  line-height: 1.5;
  resize: none;
}

.fui-phone-warn-banner {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border: 1px solid var(--fui-status-danger-stroke, #F8B6BC);
  border-radius: var(--fui-radius-md, 4px);
  background-color: var(--fui-status-danger-bg, #FDF3F4);
  color: var(--fui-status-danger-fg, #BC1010);
  font-size: 12px;
  line-height: 1.4;
  margin-top: -4px;
}

.fui-phone-warn-banner i {
  font-size: 14px;
  flex-shrink: 0;
}

/* ── Live Preview Card ── */
.fui-preview-card {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 64px;
  padding: 10px 14px;
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-lg, 8px);
  background-color: var(--fui-neutral-bg-2, #FAFAFA);
  box-shadow: var(--fui-shadow-card, 0 0 2px rgba(0, 0, 0, 0.12), 0 1px 2px rgba(0, 0, 0, 0.14));
}

.fui-preview-avatar {
  width: 38px;
  height: 38px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  border: 1px solid;
  border-radius: var(--fui-radius-md, 4px);
}

.fui-preview-avatar i {
  font-size: 18px;
}

.fui-preview-avatar.type-company {
  border-color: var(--fui-status-info-stroke, #B8D9F8);
  background-color: var(--fui-status-info-bg, #EFF6FC);
  color: var(--fui-status-info-fg, #0F6CBD);
}

.fui-preview-avatar.type-individual {
  border-color: var(--fui-status-success-stroke, #B1E5AF);
  background-color: var(--fui-status-success-bg, #DFF6DD);
  color: var(--fui-status-success-fg, #0E700E);
}

.fui-preview-avatar.type-retail {
  border-color: var(--fui-status-warning-stroke, #FFE17B);
  background-color: var(--fui-status-warning-bg, #FFF4CE);
  color: var(--fui-status-warning-fg, #835B00);
}

.fui-preview-meta {
  flex: 1;
  min-width: 0;
}

.fui-preview-name {
  overflow: hidden;
  color: var(--fui-text-1, #242424);
  font-size: 14px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.fui-preview-name.placeholder {
  color: var(--fui-text-3, #616161);
  font-weight: 500;
}

.fui-preview-sub {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 4px;
  font-size: 12px;
}

.fui-preview-phone {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--fui-text-2, #424242);
}

.fui-preview-phone.muted {
  color: var(--fui-text-disabled, #A6A6A6);
}

.fui-preview-phone i {
  font-size: 12px;
}

.fui-preview-result {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
  padding-left: 12px;
  border-left: 1px solid var(--fui-stroke-2, #E0E0E0);
  color: var(--fui-text-1, #242424);
  font-size: 12px;
  font-weight: 500;
}

.fui-preview-result span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}

.fui-preview-result span i {
  color: var(--fui-brand, #0F6CBD);
  font-size: 13px;
}

.fui-result-plus {
  color: var(--fui-text-3, #616161);
  font-size: 12px;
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

.fui-pill--info {
  background-color: var(--fui-status-info-bg, #EFF6FC);
  color: var(--fui-status-info-fg, #0F6CBD);
  border: 1px solid var(--fui-status-info-stroke, #B8D9F8);
}

.fui-pill--success {
  background-color: var(--fui-status-success-bg, #DFF6DD);
  color: var(--fui-status-success-fg, #0E700E);
  border: 1px solid var(--fui-status-success-stroke, #B1E5AF);
}

.fui-pill--warning {
  background-color: var(--fui-status-warning-bg, #FFF4CE);
  color: var(--fui-status-warning-fg, #835B00);
  border: 1px solid var(--fui-status-warning-stroke, #FFE17B);
}

/* ── Type Selector Cards ── */
.fui-type-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}

.fui-type-card {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--fui-stroke-1, #D1D1D1);
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
  border-radius: var(--fui-radius-md, 4px);
  cursor: pointer;
  text-align: left;
  transition: border-color 0.12s ease, background-color 0.12s ease, box-shadow 0.12s ease;
  user-select: none;
}

.fui-type-card:hover {
  border-color: var(--fui-text-3, #616161);
  background-color: var(--fui-neutral-hover, rgba(0, 0, 0, 0.04));
}

.fui-type-card.active {
  border-color: var(--fui-brand, #0F6CBD);
  background-color: var(--fui-brand-subtle, #EBF3FC);
  box-shadow: 0 0 0 1px var(--fui-brand, #0F6CBD);
}

.fui-type-icon {
  width: 32px;
  height: 32px;
  border-radius: var(--fui-radius-sm, 2px);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  background-color: var(--fui-neutral-bg-4, #F0F0F0);
  color: var(--fui-text-2, #424242);
  transition: all 0.12s ease;
}

.fui-type-icon i {
  font-size: 16px;
}

.fui-type-card.active .fui-type-icon.company {
  background-color: var(--fui-status-info-bg, #EFF6FC);
  color: var(--fui-status-info-fg, #0F6CBD);
}

.fui-type-card.active .fui-type-icon.individual {
  background-color: var(--fui-status-success-bg, #DFF6DD);
  color: var(--fui-status-success-fg, #0E700E);
}

.fui-type-card.active .fui-type-icon.retail {
  background-color: var(--fui-status-warning-bg, #FFF4CE);
  color: var(--fui-status-warning-fg, #835B00);
}

.fui-type-meta {
  flex: 1;
  min-width: 0;
}

.fui-type-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--fui-text-1, #242424);
}

.fui-type-sub {
  font-size: 11px;
  color: var(--fui-text-3, #616161);
  margin-top: 2px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.fui-type-check {
  color: var(--fui-brand, #0F6CBD);
  font-size: 17px;
  flex-shrink: 0;
}

/* ── Section Divider ── */
.fui-form-divider {
  position: relative;
  text-align: center;
  margin: 4px 0;
}

.fui-form-divider::before {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  top: 50%;
  height: 1px;
  background-color: var(--fui-stroke-2, #E0E0E0);
}

.fui-divider-text {
  position: relative;
  padding: 2px 10px;
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
  font-size: 12px;
  font-weight: 600;
  color: var(--fui-text-3, #616161);
}

/* ── Ledger Accordion Panel ── */
.fui-ledger-accordion {
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-lg, 8px);
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
  overflow: hidden;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}

.fui-ledger-accordion.is-active {
  border-color: var(--fui-brand-border, #B4D6FA);
  background-color: var(--fui-brand-subtle, #EBF3FC);
}

.fui-ledger-toggle-btn {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 14px;
  width: 100%;
  background: transparent;
  border: none;
  cursor: pointer;
  text-align: left;
  transition: background-color 0.12s ease;
}

.fui-ledger-toggle-btn:hover {
  background-color: var(--fui-neutral-hover, rgba(0, 0, 0, 0.04));
}

.fui-ledger-toggle-icon {
  width: 32px;
  height: 32px;
  border-radius: var(--fui-radius-md, 4px);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  background-color: var(--fui-neutral-bg-4, #F0F0F0);
  color: var(--fui-text-2, #424242);
  transition: all 0.12s ease;
}

.fui-ledger-accordion.is-active .fui-ledger-toggle-icon {
  background-color: var(--fui-brand-subtle, #EBF3FC);
  color: var(--fui-brand-foreground, #0F6CBD);
}

.fui-ledger-toggle-icon i {
  font-size: 16px;
}

.fui-ledger-toggle-meta {
  flex: 1;
  min-width: 0;
}

.fui-ledger-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--fui-text-1, #242424);
}

.fui-ledger-sub {
  font-size: 11px;
  color: var(--fui-text-3, #616161);
  margin-top: 2px;
}

/* Toggle Switch Pill */
.fui-switch-pill {
  width: 36px;
  height: 20px;
  border-radius: var(--fui-radius-full, 9999px);
  background-color: var(--fui-neutral-bg-5, #EBEBEB);
  border: 1px solid var(--fui-stroke-1, #D1D1D1);
  position: relative;
  flex-shrink: 0;
  transition: background-color 0.18s ease, border-color 0.18s ease;
}

.fui-switch-pill.on {
  background-color: var(--fui-brand, #0F6CBD);
  border-color: var(--fui-brand, #0F6CBD);
}

.fui-switch-dot {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background-color: #FFFFFF;
  transition: transform 0.18s ease;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.2);
}

.fui-switch-pill.on .fui-switch-dot {
  transform: translateX(16px);
}

.fui-ledger-subform {
  padding: 14px 16px;
  border-top: 1px solid var(--fui-stroke-2, #E0E0E0);
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* Expand animation */
.fui-collapse-enter-active,
.fui-collapse-leave-active {
  transition: all 0.2s cubic-bezier(0.33, 1, 0.68, 1);
  overflow: hidden;
}

.fui-collapse-enter-from,
.fui-collapse-leave-to {
  max-height: 0;
  opacity: 0;
}

.fui-collapse-enter-to,
.fui-collapse-leave-from {
  max-height: 260px;
  opacity: 1;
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

.fui-footer-tip .req-star {
  color: var(--fui-status-danger-fg, #BC1010);
  font-size: 13px;
  font-weight: 600;
  font-style: normal;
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

:deep(.p-button:focus-visible),
.fui-type-card:focus-visible,
.fui-ledger-toggle-btn:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1, #000000) !important;
  outline-offset: 1px !important;
  box-shadow: 0 0 0 3px var(--fui-stroke-focus-2, #FFFFFF) !important;
}

.tnum {
  font-family: var(--fui-font-number, "Segoe UI", "PingFang SC", "Microsoft YaHei UI", sans-serif);
  font-variant-numeric: tabular-nums;
}

/* ── Responsive & Reduced Motion ── */
@media (max-width: 640px) {
  :global(.fui-customer-dialog) { width: calc(100vw - 20px) !important; }
  :global(.fui-dlg-content) { padding: 14px 16px !important; }
  .fui-dialog-header { padding: 14px 16px 12px; }
  .fui-form-row { grid-template-columns: 1fr; }
  .fui-type-grid { grid-template-columns: 1fr; }
  .fui-preview-result { display: none; }
  .fui-dialog-footer { flex-direction: column; align-items: flex-end; gap: 8px; }
  .fui-footer-tip { align-self: flex-start; }
}

@media (prefers-reduced-motion: reduce) {
  .fui-type-card,
  .fui-ledger-accordion,
  .fui-switch-pill,
  .fui-switch-dot,
  .fui-collapse-enter-active,
  .fui-collapse-leave-active,
  :deep(.p-button) {
    transition-duration: 0.01ms !important;
  }
}
</style>
