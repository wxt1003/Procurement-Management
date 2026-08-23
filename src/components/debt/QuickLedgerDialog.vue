<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import Textarea from 'primevue/textarea'
import { getCustomers } from '../../services/debtService'
import type { Customer } from '../../types'

export interface QuickLedgerDraft {
  name: string
  phone: string
  address: string
  remark: string
}

const props = defineProps<{
  visible: boolean
}>()

const emit = defineEmits<{
  close: []
  save: [draft: QuickLedgerDraft]
}>()

const form = reactive<QuickLedgerDraft>({ name: '', phone: '', address: '', remark: '' })
const quickNameInput = ref<any>(null)
const quickPhoneInput = ref<any>(null)
const quickAddressInput = ref<any>(null)
const quickRemarkInput = ref<any>(null)
const existingCustomers = ref<Customer[]>([])

const phoneDupCustomers = computed(() => {
  const phone = form.phone.trim()
  return phone ? existingCustomers.value.filter(customer => customer.phone.trim() === phone) : []
})
const phoneDupMessage = computed(() => {
  const names = phoneDupCustomers.value.map(customer => customer.name).join('、')
  return `联系电话已关联客户「${names}」，请直接在该客户名下新建送货信息。`
})
const canSave = computed(() => !!form.name.trim() && !!form.phone.trim() && !!form.address.trim() && !phoneDupCustomers.value.length)
const previewName = computed(() => form.name.trim() || '零售客户')
const previewPhone = computed(() => form.phone.trim() || '未填写电话')

watch(() => props.visible, async (visible) => {
  if (!visible) return
  form.name = ''
  form.phone = ''
  form.address = ''
  form.remark = ''
  existingCustomers.value = await getCustomers({ includeInactive: true })
  nextTick(() => focusInput(quickNameInput))
})

function focusInput(inputRef: any) {
  const target = inputRef?.value
  const input = target?.$el?.querySelector?.('input, textarea')
    ?? target?.input
    ?? target?.$el
    ?? target
  input?.focus?.()
  input?.select?.()
}

function focusNext(current: 'name' | 'phone' | 'address' | 'remark') {
  if (current === 'name') focusInput(quickPhoneInput)
  else if (current === 'phone') focusInput(quickAddressInput)
  else if (current === 'address') focusInput(quickRemarkInput)
  else focusInput(quickNameInput)
}

function submit() {
  if (!canSave.value) return
  emit('save', { ...form })
}
</script>

<template>
  <Dialog
    :visible="props.visible"
    modal
    class="fui-quick-dialog"
    :style="{ width: '580px', maxWidth: 'calc(100vw - 32px)' }"
    :draggable="false"
    :dismissable-mask="true"
    :pt="{
      header: { class: 'fui-dlg-header' },
      content: { class: 'fui-dlg-content' },
      footer: { class: 'fui-dlg-footer' },
    }"
    @update:visible="v => { if (!v) emit('close') }"
  >
    <!-- ── 1. Header (Fluent 2 对话框标题栏) ── -->
    <template #header>
      <div class="fui-dialog-header">
        <div class="fui-header-icon">
          <FluentIcon name="flash" :size="18" aria-hidden="true" />
        </div>
        <div class="fui-header-text">
          <div class="fui-header-title-row">
            <span class="fui-title">零售客户快速建档</span>
          </div>
          <p class="fui-desc">一次填写，同时创建零售客户档案与首个送货地址账本</p>
        </div>
      </div>
    </template>

    <!-- ── 2. Form Body (Fluent 2 表单区域) ── -->
    <div class="fui-dialog-form">
      <!-- 档案实时预览卡 -->
      <div class="fui-preview-card" aria-label="档案预览">
        <div class="fui-preview-avatar type-retail">
          <FluentIcon name="bag" :size="20" aria-hidden="true" />
        </div>
        <div class="fui-preview-meta">
          <div class="fui-preview-name" :class="{ placeholder: !form.name.trim() }">
            {{ previewName }}
          </div>
          <div class="fui-preview-sub">
            <span class="fui-status-pill fui-pill--warning">
              <FluentIcon name="bag" :size="12" aria-hidden="true" />
              零售客户
            </span>
            <span class="fui-preview-phone tnum" :class="{ muted: !form.phone.trim() }">
              <FluentIcon name="phone" :size="12" aria-hidden="true" />
              {{ previewPhone }}
            </span>
          </div>
        </div>
        <div class="fui-preview-result">
          <span><FluentIcon name="user-check" :size="12" aria-hidden="true" />客户档案</span>
          <FluentIcon name="add" :size="10" class="fui-result-plus" aria-hidden="true" />
          <span><FluentIcon name="book-2" :size="12" aria-hidden="true" />送货账本</span>
        </div>
      </div>

      <!-- 客户姓名与联系电话 -->
      <div class="fui-form-row">
        <div class="fui-form-field">
          <label class="fui-form-label" for="quick-ledger-name">
            <span>客户姓名 <span class="req">*</span></span>
          </label>
          <div class="fui-input-box">
            <FluentIcon name="person" :size="14" class="fui-input-icon" aria-hidden="true" />
            <InputText
              id="quick-ledger-name"
              ref="quickNameInput"
              v-model="form.name"
              placeholder="例如：张先生"
              class="fui-inner-input"
              autofocus
              @keydown.enter.prevent="focusNext('name')"
            />
          </div>
        </div>

        <div class="fui-form-field">
          <label class="fui-form-label" for="quick-ledger-phone">
            <span>联系电话 <span class="req">*</span></span>
          </label>
          <div class="fui-input-box" :class="{ 'is-invalid': phoneDupCustomers.length }">
            <FluentIcon name="phone" :size="14" class="fui-input-icon" aria-hidden="true" />
            <InputText
              id="quick-ledger-phone"
              ref="quickPhoneInput"
              v-model="form.phone"
              placeholder="请输入联系电话"
              class="fui-inner-input tnum"
              @keydown.enter.prevent="focusNext('phone')"
            />
          </div>
        </div>
      </div>

      <!-- 电话重复警告 -->
      <div v-if="phoneDupCustomers.length" class="fui-phone-warn-banner" :title="phoneDupMessage">
        <FluentIcon name="warning" :size="14" aria-hidden="true" />
        <span>{{ phoneDupMessage }}</span>
      </div>

      <!-- 送货地址 -->
      <div class="fui-form-field">
        <label class="fui-form-label" for="quick-ledger-address">
          <span>项目 / 送货地址 <span class="req">*</span></span>
        </label>
        <div class="fui-input-box">
          <FluentIcon name="location" :size="14" class="fui-input-icon" aria-hidden="true" />
          <InputText
            id="quick-ledger-address"
            ref="quickAddressInput"
            v-model="form.address"
            placeholder="请输入项目名称或详细送货地址"
            class="fui-inner-input"
            @keydown.enter.prevent="focusNext('address')"
          />
        </div>
      </div>

      <!-- 账本备注 -->
      <div class="fui-form-field">
        <label class="fui-form-label" for="quick-ledger-remark">
          <span>账本备注</span>
          <small class="fui-optional-tag">选填</small>
        </label>
        <div class="fui-input-box fui-textarea-box">
          <FluentIcon name="note" :size="14" class="fui-input-icon" aria-hidden="true" />
          <Textarea
            id="quick-ledger-remark"
            ref="quickRemarkInput"
            v-model="form.remark"
            placeholder="例如：2 天账期约定、送货时间或其他说明…"
            rows="3"
            auto-resize
            class="fui-inner-input fui-inner-textarea"
            @keydown.enter.prevent="focusNext('remark')"
          />
        </div>
      </div>
    </div>

    <!-- ── 3. Footer (Fluent 2 底部操作栏) ── -->
    <template #footer>
      <div class="fui-dialog-footer">
        <div class="fui-footer-tip">
          <FluentIcon name="info" :size="14" aria-hidden="true" />
          <span>创建完成后将自动定位至该账本流水</span>
        </div>
        <div class="fui-footer-actions">
          <Button
            label="取消"
            severity="secondary"
            class="fui-btn-secondary"
            @click="emit('close')"
          />
          <Button
            label="创建零售账本"
            :disabled="!canSave"
            class="fui-btn-primary"
            @click="submit"
          >
            <FluentIcon name="save" :size="14" />
            <span>创建零售账本</span>
          </Button>
        </div>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
/* ═══════════════════════════════════════════════════
   FLUENT 2 QUICK LEDGER DIALOG SPECIFICATION STYLES
═══════════════════════════════════════════════════ */

:global(.fui-quick-dialog) {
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

.fui-pill--warning {
  background-color: var(--fui-status-warning-bg, #FFF4CE);
  color: var(--fui-status-warning-fg, #835B00);
  border: 1px solid var(--fui-status-warning-stroke, #FFE17B);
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
@media (max-width: 640px) {
  :global(.fui-quick-dialog) { width: calc(100vw - 20px) !important; }
  :global(.fui-dlg-content) { padding: 14px 16px !important; }
  .fui-dialog-header { padding: 14px 16px 12px; }
  .fui-form-row { grid-template-columns: 1fr; }
  .fui-preview-result { display: none; }
  .fui-dialog-footer { flex-direction: column; align-items: flex-end; gap: 8px; }
  .fui-footer-tip { align-self: flex-start; }
}

@media (prefers-reduced-motion: reduce) {
  :deep(.p-button) {
    transition-duration: 0.01ms !important;
  }
}
</style>
