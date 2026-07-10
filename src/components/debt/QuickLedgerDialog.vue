<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import Textarea from 'primevue/textarea'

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

const canSave = computed(() => !!form.name.trim() && !!form.address.trim())
const previewName = computed(() => form.name.trim() || '零售客户')
const previewPhone = computed(() => form.phone.trim() || '未填写电话')

watch(() => props.visible, (visible) => {
  if (!visible) return
  form.name = ''
  form.phone = ''
  form.address = ''
  form.remark = ''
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
    :style="{ width: '520px' }"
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
          <div class="ql-header-title">快速建账</div>
          <div class="ql-header-sub">为一次性零售客户快速创建客户档案和地址账本</div>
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
      </div>

      <div class="field-row">
        <div class="field">
          <label class="lbl">姓名 <span class="req">*</span></label>
          <span class="p-input-icon-left full">
            <i class="ti ti-user in-icon"></i>
            <InputText ref="quickNameInput" v-model="form.name" placeholder="例：张先生" class="full has-icon" autofocus @keydown.enter.prevent="focusNext('name')" />
          </span>
        </div>
        <div class="field">
          <label class="lbl">电话</label>
          <span class="p-input-icon-left full">
            <i class="ti ti-phone in-icon"></i>
            <InputText ref="quickPhoneInput" v-model="form.phone" placeholder="请输入联系电话" class="full has-icon" @keydown.enter.prevent="focusNext('phone')" />
          </span>
        </div>
      </div>
      <div class="field">
        <label class="lbl">地址 <span class="req">*</span></label>
        <span class="p-input-icon-left full">
          <i class="ti ti-map-pin in-icon"></i>
          <InputText ref="quickAddressInput" v-model="form.address" placeholder="送货地址" class="full has-icon" @keydown.enter.prevent="focusNext('address')" />
        </span>
      </div>
      <div class="field">
        <label class="lbl">备注</label>
        <Textarea ref="quickRemarkInput" v-model="form.remark" placeholder="账期 / 说明，例如：2天账期" rows="3" auto-resize class="full" @keydown.enter.prevent="focusNext('remark')" />
      </div>
    </div>

    <template #footer>
      <div class="ql-footer">
        <div class="ql-footer-tip">
          <i class="ti ti-info-circle"></i>
          <span>创建后自动打开右侧流水</span>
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
:global(.ql-dlg-header) { padding: 0 !important; border-bottom: 1px solid #eef0f5; }
:global(.ql-dlg-content) { padding: 18px 22px 6px !important; background: #fff; }
:global(.ql-dlg-footer) { padding: 12px 18px !important; border-top: 1px solid #eef0f5; background: #fafbfc; }
.ql-header { display: flex; align-items: center; gap: 12px; padding: 16px 22px 14px; width: 100%; }
.ql-header-icon { width: 38px; height: 38px; display: grid; place-items: center; border-radius: 12px; background: #fff7ed; border: 1px solid #fed7aa; color: #c2410c; font-size: 20px; }
.ql-header-title { font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 15px; font-weight: 700; color: #1e293b; line-height: 1.2; }
.ql-header-sub { font-family: var(--font-sans); font-size: 11.5px; color: #94a3b8; margin-top: 3px; line-height: 1.35; }
.quick-form { display: flex; flex-direction: column; gap: 14px; }
.ql-preview { display: flex; align-items: center; gap: 12px; padding: 12px; border: 1px solid #eef0f5; border-radius: 12px; background: #fafafa; }
.ql-preview-avatar { width: 42px; height: 42px; display: grid; place-items: center; border-radius: 12px; border: 1px solid; flex-shrink: 0; }
.ql-preview-avatar.type-retail { color: #b45309; background: #fffbeb; border-color: #fde68a; }
.ql-preview-avatar i { font-size: 21px; }
.ql-preview-meta { flex: 1; min-width: 0; }
.ql-preview-name { color: #1e293b; font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 15px; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ql-preview-name.placeholder { color: #cbd5e1; font-weight: 600; font-style: italic; }
.ql-preview-sub { display: flex; align-items: center; gap: 8px; margin-top: 5px; font-size: 11px; }
.ql-chip { display: inline-flex; align-items: center; gap: 4px; padding: 2px 7px; border-radius: 999px; background: #fff7ed; color: #9a3412; font-weight: 700; }
.ql-chip i { font-size: 11px; }
.ql-preview-phone { display: inline-flex; align-items: center; gap: 4px; color: #64748b; font-variant-numeric: tabular-nums; }
.ql-preview-phone.muted { color: #cbd5e1; }
.ql-preview-phone i { font-size: 12px; }
.field-row { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.lbl { color: #475569; font-size: 12px; font-weight: 700; }
.req { color: #e11d48; }
.full { width: 100%; }
.in-icon { position: absolute; left: 10px; top: 50%; transform: translateY(-50%); color: #94a3b8; z-index: 1; }
.has-icon { padding-left: 32px; }
.ql-footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; }
.ql-footer-tip { display: inline-flex; align-items: center; gap: 5px; color: #94a3b8; font-size: 11px; }
.ql-footer-tip i { font-size: 13px; color: #cbd5e1; }
.ql-footer-actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
</style>
