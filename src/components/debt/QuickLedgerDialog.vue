<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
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
  return `电话已关联现有客户「${names}」，请使用【已有客户建档】功能！`
})
const nameErr = ref(false)
const phoneErr = ref(false)
const addressErr = ref(false)

watch(() => props.visible, async (visible) => {
  if (!visible) return
  form.name = ''
  form.phone = ''
  form.address = ''
  form.remark = ''
  nameErr.value = false
  phoneErr.value = false
  addressErr.value = false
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
  else if (current === 'remark') submit()
}

function submit() {
  nameErr.value = !form.name.trim()
  phoneErr.value = !form.phone.trim()
  addressErr.value = !form.address.trim()
  if (nameErr.value) { focusInput(quickNameInput); return }
  if (phoneErr.value || phoneDupCustomers.value.length) { focusInput(quickPhoneInput); return }
  if (addressErr.value) { focusInput(quickAddressInput); return }
  emit('save', { ...form })
}
</script>

<template>
  <!-- ── Fluent 2 Quick Customer Modal (460px Compact Cardless Flat Layout) ── -->
  <Dialog
    :visible="props.visible"
    modal
    class="fui-quick-dialog"
    :style="{ width: '460px', maxWidth: 'calc(100vw - 32px)' }"
    :draggable="false"
    :dismissable-mask="true"
    @update:visible="v => { if (!v) emit('close') }"
  >
    <!-- ── Header ── -->
    <template #header>
      <div class="f-header">
        <div class="f-header-badge">
          <FluentIcon name="flash" :size="18" />
        </div>
        <div class="f-header-text">
          <div class="f-title">零售客户快速建档</div>
          <p class="f-desc">一次录入，自动生成零售客户档案与首个送货账本</p>
        </div>
      </div>
    </template>

    <!-- ── Body ── -->
    <div class="f-body">
      <!-- 贯穿分割线 1: 标题与客户基本信息之间 -->
      <div class="f-divider" role="separator"></div>

      <!-- ── Section 1: 客户身份信息 (姓名 & 电话 严格双列对齐) ── -->
      <div class="f-section">
        <div class="f-row-2col">
          <!-- 客户姓名 -->
          <div class="f-field">
            <label class="f-label" for="quick-name">客户姓名 <span class="f-req">*</span></label>
            <InputText
              id="quick-name"
              ref="quickNameInput"
              v-model="form.name"
              class="f-input"
              :class="{ 'is-invalid': nameErr }"
              autofocus
              @keydown.enter.prevent="focusNext('name')"
            />
          </div>

          <!-- 联系电话 -->
          <div class="f-field">
            <label class="f-label" for="quick-phone">联系电话 <span class="f-req">*</span></label>
            <InputText
              id="quick-phone"
              ref="quickPhoneInput"
              v-model="form.phone"
              class="f-input tnum"
              :class="{ 'is-invalid': phoneDupCustomers.length > 0 || phoneErr }"
              @keydown.enter.prevent="focusNext('phone')"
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

        <!-- 项目 / 送货地址 -->
        <div class="f-field">
          <label class="f-label" for="quick-address">项目 / 送货地址 <span class="f-req">*</span></label>
          <InputText
            id="quick-address"
            ref="quickAddressInput"
            v-model="form.address"
            class="f-input"
            :class="{ 'is-invalid': addressErr }"
            @keydown.enter.prevent="focusNext('address')"
          />
        </div>
      </div>

      <!-- 贯穿分割线 2: 基础信息与备注说明之间 -->
      <div class="f-divider" role="separator"></div>

      <!-- ── Section 2: 账本备注说明 ── -->
      <div class="f-section">
        <div class="f-field">
          <label class="f-label" for="quick-remark">账本备注说明</label>
          <Textarea
            id="quick-remark"
            ref="quickRemarkInput"
            v-model="form.remark"
            rows="3"
            auto-resize
            placeholder="例如：账期约定、特定送货时间或其他说明（选填）"
            class="f-textarea"
            @keydown.enter.prevent="focusNext('remark')"
          />
        </div>
      </div>
    </div>

    <!-- ── Footer ── -->
    <template #footer>
      <div class="f-footer-layout">
        <div class="f-footer-hint">
          <FluentIcon name="info" :size="13" />
          <span>创建后将自动定位至该账本</span>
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
            @click="submit"
          >
            <FluentIcon name="checkmark-circle" :size="14" />
            <span>创建零售账本</span>
          </button>
        </div>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
/* ═══════════════════════════════════════════════════════════════════════════
   Fluent 2 — Quick Ledger Dialog (Cardless Flat + Edge-to-Edge Dividers)
   ═══════════════════════════════════════════════════════════════════════════ */

/* ── Dialog Shell Overrides ── */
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
  margin: 2px -16px;
  width: calc(100% + 32px);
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

/* ── 3. Input Controls：外观交给 Aura 全局 token，仅保留布局宽度与校验反馈 ── */
.f-input,
.f-textarea {
  width: 100%;
}

:deep(.fui-quick-dialog .f-input.p-inputtext.is-invalid),
:global(.fui-quick-dialog .f-input.p-inputtext.is-invalid) {
  border-color: var(--fui-status-danger-fg, #BC1010) !important;
}

/* ── 4. Anti-Layout-Shift Warning Container ── */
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

/* ── 5. Footer 布局 ── */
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

/* ── 6. Buttons ── */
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
