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
    @update:visible="v => { if (!v) emit('close') }"
    modal
    class="ql-dialog"
    :style="{ width: '560px' }"
    :draggable="false"
    :dismissable-mask="true"
    :pt="{
      header: { class: 'ql-dlg-header' },
      content: { class: 'ql-dlg-content' },
      footer: { class: 'ql-dlg-footer' },
    }"
  >
    <template #header>
      <div class="ql-header">
        <div class="ql-header-icon"><i class="ti ti-bolt"></i></div>
        <div class="ql-header-text">
          <div class="ql-header-title">零售客户快速建档</div>
          <div class="ql-header-sub">一次填写，同时创建客户档案与地址账本</div>
        </div>
      </div>
    </template>

    <div class="quick-form">
      <div class="ql-preview">
        <div class="ql-preview-avatar type-retail"><i class="ti ti-building-store"></i></div>
        <div class="ql-preview-meta">
          <div class="ql-preview-name" :class="{ placeholder: !form.name.trim() }">{{ previewName }}</div>
          <div class="ql-preview-sub">
            <span class="ql-chip"><i class="ti ti-building-store"></i>零售客户</span>
            <span class="ql-preview-phone" :class="{ muted: !form.phone.trim() }">
              <i class="ti ti-phone"></i>{{ previewPhone }}
            </span>
          </div>
        </div>
        <div class="ql-preview-result">
          <span><i class="ti ti-user-check"></i>客户档案</span>
          <i class="ti ti-plus ql-result-plus"></i>
          <span><i class="ti ti-book-2"></i>地址账本</span>
        </div>
      </div>

      <div class="field-row">
        <div class="field">
          <label class="lbl" for="quick-ledger-name"><span>客户姓名 <span class="req">*</span></span></label>
          <div class="ql-input-wrap">
            <i class="ti ti-user"></i>
            <InputText id="quick-ledger-name" ref="quickNameInput" v-model="form.name" placeholder="例如：张先生" class="ql-input" autofocus @keydown.enter.prevent="focusNext('name')" />
          </div>
        </div>
        <div class="field">
          <label class="lbl" for="quick-ledger-phone"><span>联系电话 <span class="req">*</span></span></label>
          <div class="ql-input-wrap" :class="{ 'is-invalid': phoneDupCustomers.length }">
            <i class="ti ti-phone"></i>
            <InputText id="quick-ledger-phone" ref="quickPhoneInput" v-model="form.phone" placeholder="请输入联系电话" class="ql-input" @keydown.enter.prevent="focusNext('phone')" />
          </div>
        </div>
      </div>
      <small v-if="phoneDupCustomers.length" class="ql-phone-warn" :title="phoneDupMessage"><i class="ti ti-alert-triangle"></i><span>{{ phoneDupMessage }}</span></small>
      <div class="field">
        <label class="lbl" for="quick-ledger-address"><span>项目 / 送货地址 <span class="req">*</span></span></label>
        <div class="ql-input-wrap">
          <i class="ti ti-map-pin"></i>
          <InputText id="quick-ledger-address" ref="quickAddressInput" v-model="form.address" placeholder="请输入项目名称或详细送货地址" class="ql-input" @keydown.enter.prevent="focusNext('address')" />
        </div>
      </div>
      <div class="field">
        <label class="lbl" for="quick-ledger-remark"><span>账本备注</span><small>选填</small></label>
        <div class="ql-input-wrap ql-textarea-wrap">
          <i class="ti ti-note"></i>
          <Textarea id="quick-ledger-remark" ref="quickRemarkInput" v-model="form.remark" placeholder="例如：2 天账期、送货时间或其他说明" rows="3" auto-resize class="ql-input ql-textarea" @keydown.enter.prevent="focusNext('remark')" />
        </div>
      </div>
    </div>

    <template #footer>
      <div class="ql-footer">
        <div class="ql-footer-tip">
          <i class="ti ti-info-circle"></i>
          <span>创建完成后将自动打开账本流水</span>
        </div>
        <div class="ql-footer-actions">
          <Button label="取消" severity="secondary" text @click="emit('close')" />
          <Button label="创建零售账本" icon="ti ti-device-floppy" :disabled="!canSave" @click="submit" />
        </div>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
:global(.ql-dialog) {
  overflow: hidden;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-lg, 16px);
  box-shadow: var(--shadow-modal, 0 24px 64px rgba(32, 21, 21, .22));
}
:global(.ql-dlg-header) { padding: 0 !important; border-bottom: 1px solid var(--color-border-subtle, #eae5d9); background: #fff; }
:global(.ql-dlg-header .p-dialog-header-actions) { position: absolute; right: 14px; top: 14px; }
:global(.ql-dlg-header .p-dialog-header-actions .p-button) { width: 32px; height: 32px; border-radius: var(--radius-md, 8px); color: var(--color-body-mid, #525252); transition: all .16s ease; }
:global(.ql-dlg-header .p-dialog-header-actions .p-button:hover) { background: var(--color-canvas-soft, #f4efe9); color: var(--color-ink, #201515); }
:global(.ql-dlg-content) { padding: 20px 22px 18px !important; background: #fff; }
:global(.ql-dlg-footer) { padding: 13px 18px !important; border-top: 1px solid var(--color-border-subtle, #eae5d9); background: var(--color-canvas-soft, #f4efe9); }
.ql-header { display: flex; align-items: center; gap: 12px; width: 100%; padding: 17px 22px 15px; }
.ql-header-icon { width: 40px; height: 40px; display: grid; place-items: center; flex: 0 0 40px; border: 1px solid var(--color-primary-soft, #fff3ec); border-radius: var(--radius-lg, 12px); background: var(--color-primary-soft, #fff3ec); color: var(--color-primary, #ff4f00); font-size: 20px; }
.ql-header-text { min-width: 0; }
.ql-header-title { color: var(--text-primary, #272835); font-family: inherit; font-size: 16px; font-weight: 600; line-height: 24px; }
.ql-header-sub { margin-top: 4px; color: var(--text-secondary, #525866); font-family: inherit; font-size: 12px; line-height: 18px; }
.quick-form { display: flex; flex-direction: column; gap: 16px; }
.ql-preview { display: flex; align-items: center; gap: 12px; min-height: 70px; padding: 13px 14px; border: 1px solid var(--color-mute, #d8d3c5); border-radius: var(--radius-lg, 12px); background: var(--color-canvas, #f8f6f0); }
.ql-preview-avatar { width: 42px; height: 42px; display: grid; place-items: center; flex: 0 0 42px; border: 1px solid; border-radius: var(--radius-lg, 12px); }
.ql-preview-avatar.type-retail { border-color: var(--status-warning-border, #f9e2af); background: var(--status-warning-bg, #fef8eb); color: var(--status-warning-text, #b06000); }
.ql-preview-avatar i { font-size: 21px; }
.ql-preview-meta { flex: 1; min-width: 0; }
.ql-preview-name { overflow: hidden; color: var(--text-primary, #272835); font-family: inherit; font-size: 14px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
.ql-preview-name.placeholder { color: var(--text-tertiary, #868C98); font-weight: 500; }
.ql-preview-sub { display: flex; align-items: center; gap: 8px; margin-top: 6px; font-size: 12px; }
.ql-chip { display: inline-flex; align-items: center; gap: 4px; padding: 2px 6px; border-radius: var(--radius-pill, 9999px); background: var(--status-warning-bg, #fef8eb); color: var(--status-warning-text, #b06000); font-size: 11px; font-weight: 500; }
.ql-chip i { font-size: 12px; }
.ql-preview-phone { display: inline-flex; align-items: center; gap: 4px; color: var(--text-secondary, #525866); font-family: var(--font-number); font-variant-numeric: tabular-nums; }
.ql-preview-phone.muted { color: var(--text-tertiary, #868C98); }
.ql-preview-phone i { font-size: 12px; }
.ql-preview-result { display: flex; align-items: center; gap: 7px; flex-shrink: 0; padding-left: 13px; border-left: 1px solid var(--color-border-subtle, #eae5d9); color: var(--text-primary, #272835); font-size: 12px; font-weight: 500; }
.ql-preview-result span { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
.ql-preview-result span i { color: var(--color-primary, #ff4f00); font-size: 13px; }
.ql-result-plus { color: var(--text-tertiary, #868C98); font-size: 12px; }
.field-row { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.field { display: flex; flex-direction: column; gap: 7px; min-width: 0; }
.lbl { display: flex; align-items: center; justify-content: space-between; gap: 8px; color: var(--text-secondary, #525866); font-size: 12px; line-height: 18px; font-weight: 500; }
.lbl .req { color: var(--status-danger-solid, #dc2626); font-size: 12px; font-weight: 500; margin-left: 2px; }
.lbl small { padding: 2px 6px; border-radius: var(--radius-pill, 9999px); font-size: 11px; font-style: normal; font-weight: 500; line-height: 1.25; background: var(--color-canvas-soft, #f4efe9); color: var(--text-secondary, #525866); }
.ql-input-wrap { display: flex; align-items: center; min-width: 0; min-height: 42px; overflow: hidden; border: 1px solid var(--color-mute, #d8d3c5); border-radius: var(--radius-md, 9px); background: #fff; transition: all .16s ease; }
.ql-input-wrap:hover { border-color: var(--color-body-mid, #525252); background: #fff; }
.ql-input-wrap:focus-within { border-color: var(--color-primary, #ff4f00); background: #fff; box-shadow: 0 0 0 3px var(--color-primary-glow, rgba(255, 79, 0, .14)); }
.ql-input-wrap.is-invalid { border-color: var(--status-danger-solid, #dc2626); }
.ql-input-wrap>i { width: 38px; flex: 0 0 38px; color: var(--color-body-mid, #525252); text-align: center; font-size: 15px; transition: color .16s ease; }
.ql-input-wrap:focus-within>i { color: var(--color-primary, #ff4f00); }
:deep(.ql-input) { box-sizing: border-box; flex: 1 1 auto; width: 100%; min-width: 0; border: 0 !important; border-radius: 0; outline: 0; background: transparent !important; color: var(--text-primary, #272835); font-size: 13px; box-shadow: none !important; }
:deep(input.ql-input) { height: 40px; padding: 0 12px 0 0; }
:deep(.ql-input::placeholder) { color: #9AA0AC; font-size: 13px; font-weight: 400; }
.ql-phone-warn { display: flex; align-items: center; gap: 4px; min-width: 0; margin-top: -10px; color: var(--status-danger-solid, #dc2626); font-size: 12px; white-space: nowrap; }
.ql-phone-warn i { flex-shrink: 0; }
.ql-phone-warn span { overflow: hidden; text-overflow: ellipsis; }
.ql-textarea-wrap { align-items: flex-start; min-height: 76px; }
.ql-textarea-wrap>i { padding-top: 13px; }
:deep(textarea.ql-textarea) { min-height: 74px; padding: 11px 12px 11px 0; line-height: 1.55; resize: none; }
.ql-footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; }
.ql-footer-tip { display: inline-flex; align-items: center; gap: 6px; color: var(--text-secondary, #525866); font-size: 12px; }
.ql-footer-tip i { color: var(--text-tertiary, #868C98); font-size: 14px; }
.ql-footer-actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
.ql-footer-actions :deep(.p-button) { min-width: 78px; height: 36px; border-radius: var(--radius-md, 8px); font-size: 13px; font-weight: 500; }
.ql-footer-actions :deep(.p-button:last-child) { min-width: 132px; }

@media (max-width: 640px) {
  :global(.ql-dialog) { width: calc(100vw - 24px) !important; }
  :global(.ql-dlg-content) { padding: 16px !important; }
  .ql-header { padding-right: 16px; padding-left: 16px; }
  .field-row { grid-template-columns: 1fr; }
  .ql-preview-result { display: none; }
  .ql-footer { align-items: flex-end; flex-direction: column; }
  .ql-footer-tip { align-self: flex-start; }
}
</style>
