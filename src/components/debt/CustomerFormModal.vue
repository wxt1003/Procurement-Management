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
const emit  = defineEmits<{
  save:  [data: CreateCustomerDto & { withLedger: boolean; address?: string; recipient?: string; recipientPhone?: string }]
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
  type: 'COMPANY', name: '', phone: '', remark: '',
  withLedger: false, address: '', recipient: '', recipientPhone: '',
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
  form.withLedger = false; form.address = ''
  form.recipient = ''; form.recipientPhone = ''
  existingCustomers.value = (await getCustomers({ includeInactive: true }))
    .filter(c => c.id !== props.editingCustomer?.id)
  if (props.editingCustomer) {
    form.type = props.editingCustomer.type
    form.name = props.editingCustomer.name
    form.phone = props.editingCustomer.phone
    form.remark = props.editingCustomer.remark
  } else {
    form.type = 'COMPANY'; form.name = ''; form.phone = ''; form.remark = ''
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
  if (form.type === 'COMPANY') return 'chip-company'
  if (form.type === 'RETAIL') return 'chip-retail'
  return 'chip-individual'
})
const typeChipIcon = computed(() => {
  if (form.type === 'COMPANY') return 'ti ti-building'
  if (form.type === 'RETAIL') return 'ti ti-shopping-bag'
  return 'ti ti-user'
})
const typeChipLabel = computed(() => {
  if (form.type === 'COMPANY') return '公司客户'
  if (form.type === 'RETAIL') return '零售客户'
  return '个人客户'
})
const typeLogoClass = computed(() => `type-${form.type.toLowerCase()}`)

function selectType(t: CustomerType) { form.type = t }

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

function onUpdateVisible(v: boolean) { if (!v) emit('close') }
</script>

<template>
  <Dialog :visible="visible" @update:visible="onUpdateVisible" modal
          :style="{ width: '580px' }" :draggable="false" :dismissable-mask="true"
          class="cf-dialog"
          :pt="{
            header: { class: 'cf-dlg-header' },
            content: { class: 'cf-dlg-content' },
            footer: { class: 'cf-dlg-footer' },
          }">
    <template #header>
      <div class="cf-header">
        <div class="cf-header-icon" :class="{ 'cf-header-icon--edit': isEditing }">
          <i :class="isEditing ? 'ti ti-user-edit' : 'ti ti-user-plus'"></i>
        </div>
        <div class="cf-header-text">
          <div class="cf-header-title">{{ isEditing ? '修改客户信息' : '添加客户' }}</div>
          <div class="cf-header-sub">{{ isEditing ? '更新客户类型、名称、电话与备注' : '建立客户档案，可同步创建首个送货账本' }}</div>
        </div>
      </div>
    </template>

    <div class="cf-form">
      <!-- Live preview card -->
      <div class="cf-preview">
        <div class="cf-preview-avatar" :class="typeLogoClass">
          <i :class="typeChipIcon"></i>
        </div>
        <div class="cf-preview-meta">
          <div class="cf-preview-name" :class="{ placeholder: !form.name.trim() }">{{ previewName }}</div>
          <div class="cf-preview-sub">
            <span class="cf-chip" :class="typeChipClass">
              <i :class="typeChipIcon"></i>
              {{ typeChipLabel }}
            </span>
            <span class="cf-preview-phone" :class="{ muted: !form.phone.trim() }">
              <i class="ti ti-phone"></i>{{ previewPhone }}
            </span>
          </div>
        </div>
        <div v-if="!isEditing && form.withLedger" class="cf-preview-result">
          <span><i class="ti ti-user-check"></i>客户档案</span>
          <i class="ti ti-plus cf-result-plus"></i>
          <span><i class="ti ti-book-2"></i>送货账本</span>
        </div>
      </div>

      <!-- Type selector -->
      <div class="cf-field">
        <label class="cf-lbl"><span>客户类型 <span class="req">*</span></span></label>
        <div class="type-grid">
          <button type="button" :class="['type-card', { active: form.type === 'COMPANY' }]" @click="selectType('COMPANY')">
            <div class="type-icon company"><i class="ti ti-building"></i></div>
            <div class="type-meta">
              <div class="type-title">公司</div>
              <div class="type-sub">长期合作的装饰公司等</div>
            </div>
            <i v-if="form.type === 'COMPANY'" class="ti ti-circle-check-filled type-check"></i>
          </button>
          <button type="button" :class="['type-card', { active: form.type === 'INDIVIDUAL' }]" @click="selectType('INDIVIDUAL')">
            <div class="type-icon individual"><i class="ti ti-user"></i></div>
            <div class="type-meta">
              <div class="type-title">个人</div>
              <div class="type-sub">包工头、项目经理等</div>
            </div>
            <i v-if="form.type === 'INDIVIDUAL'" class="ti ti-circle-check-filled type-check"></i>
          </button>
          <button type="button" :class="['type-card', { active: form.type === 'RETAIL' }]" @click="selectType('RETAIL')">
            <div class="type-icon retail"><i class="ti ti-shopping-bag"></i></div>
            <div class="type-meta">
              <div class="type-title">零售</div>
              <div class="type-sub">一次性客户、短账期客户</div>
            </div>
            <i v-if="form.type === 'RETAIL'" class="ti ti-circle-check-filled type-check"></i>
          </button>
        </div>
      </div>

      <!-- Name + Phone -->
      <div class="cf-field-row">
        <div class="cf-field cf-flex-2">
          <label class="cf-lbl" for="cf-name"><span>客户名称 <span class="req">*</span></span></label>
          <div class="cf-input-wrap">
            <i class="ti ti-id-badge-2"></i>
            <InputText id="cf-name" ref="nameInput" v-model="form.name"
                       :placeholder="form.type === 'COMPANY' ? '例如：建材公司A' : '例如：张老板'"
                       class="cf-input" autofocus
                       @keydown.enter.prevent="focusNextInput('name')" />
          </div>
        </div>
        <div class="cf-field cf-flex-1">
          <label class="cf-lbl" for="cf-phone"><span>联系电话 <span class="req">*</span></span></label>
          <div class="cf-input-wrap" :class="{ 'is-invalid': phoneDupCustomers.length }">
            <i class="ti ti-phone"></i>
            <InputText id="cf-phone" ref="phoneInput" v-model="form.phone" placeholder="请输入联系电话" class="cf-input"
                       @keydown.enter.prevent="focusNextInput('phone')" />
          </div>
        </div>
      </div>
      <small v-if="phoneDupCustomers.length" class="cf-phone-warn" :title="phoneDupMessage"><i class="ti ti-alert-triangle"></i><span>{{ phoneDupMessage }}</span></small>

      <!-- Remark -->
      <div class="cf-field">
        <label class="cf-lbl" for="cf-remark"><span>备注</span></label>
        <div class="cf-input-wrap cf-textarea-wrap">
          <i class="ti ti-note"></i>
          <Textarea id="cf-remark" ref="remarkInput" v-model="form.remark" placeholder="经办人 / 联系地址 / 其他说明…"
                    rows="2" auto-resize class="cf-input cf-textarea"
                    @keydown.enter.prevent="focusNextInput('remark')" />
        </div>
      </div>

      <!-- Ledger section -->
      <template v-if="!isEditing">
        <div class="cf-divider"><span class="cf-divider-chip">附加选项</span></div>

        <div class="ledger-box" :class="{ active: form.withLedger }">
          <button type="button" class="ledger-toggle" @click="form.withLedger = !form.withLedger">
            <div class="ledger-toggle-icon"><i class="ti ti-map-pin-plus"></i></div>
            <div class="ledger-toggle-text">
              <div class="ledger-title">同时创建首个送货账本</div>
              <div class="ledger-sub">勾选后立即为该客户建立一个地址账本</div>
            </div>
            <div class="switch" :class="{ on: form.withLedger }"><span class="dot"></span></div>
          </button>

          <transition name="ledger-expand">
            <div v-if="form.withLedger" class="ledger-fields">
              <div class="cf-field">
                <label class="cf-lbl" for="cf-address"><span>项目 / 送货地址 <span class="req">*</span></span></label>
                <div class="cf-input-wrap">
                  <i class="ti ti-map-pin"></i>
                  <InputText id="cf-address" ref="addressInput" v-model="form.address" placeholder="例如：航天城二期商业街商铺装修" class="cf-input"
                             @keydown.enter.prevent="focusNextInput('address')" />
                </div>
              </div>
              <div class="cf-field-row">
                <div class="cf-field">
                  <label class="cf-lbl" for="cf-recipient"><span>收货人</span></label>
                  <div class="cf-input-wrap">
                    <i class="ti ti-user-circle"></i>
                    <InputText id="cf-recipient" ref="recipientInput" v-model="form.recipient" placeholder="例如：陈经理" class="cf-input"
                               @keydown.enter.prevent="focusNextInput('recipient')" />
                  </div>
                </div>
                <div class="cf-field">
                  <label class="cf-lbl" for="cf-recipient-phone"><span>收货电话</span></label>
                  <div class="cf-input-wrap">
                    <i class="ti ti-phone"></i>
                    <InputText id="cf-recipient-phone" ref="recipientPhoneInput" v-model="form.recipientPhone" placeholder="13800138000" class="cf-input"
                               @keydown.enter.prevent="focusNextInput('recipientPhone')" />
                  </div>
                </div>
              </div>
            </div>
          </transition>
        </div>
      </template>
    </div>

    <template #footer>
      <div class="cf-footer">
        <div class="cf-footer-tip">
          <i class="ti ti-info-circle"></i>
          <span>带 <em class="req-tip">*</em> 标记的为必填项</span>
        </div>
        <div class="cf-footer-actions">
          <Button label="取消" severity="secondary" text @click="emit('close')" />
          <Button :label="isEditing ? '保存修改' : (form.withLedger ? '保存并建账本' : '保存客户')"
                  icon="ti ti-device-floppy" :disabled="!canSave" @click="doSave" />
        </div>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
/* ── Dialog chrome ───────────────────────────────────────────────────── */
:global(.cf-dialog) {
  overflow: hidden;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-lg, 16px);
  box-shadow: var(--shadow-modal, 0 24px 64px rgba(32, 21, 21, .22));
}
:global(.cf-dlg-header) { padding: 0 !important; border-bottom: 1px solid var(--color-border-subtle, #eae5d9); background: #fff; }
:global(.cf-dlg-header .p-dialog-header-actions) { position: absolute; right: 14px; top: 14px; }
:global(.cf-dlg-header .p-dialog-header-actions .p-button) { width: 32px; height: 32px; border-radius: var(--radius-md, 8px); color: var(--color-body-mid, #525252); transition: all .16s ease; }
:global(.cf-dlg-header .p-dialog-header-actions .p-button:hover) { background: var(--color-canvas-soft, #f4efe9); color: var(--color-ink, #201515); }
:global(.cf-dlg-content) { padding: 20px 22px 18px !important; background: #fff; }
:global(.cf-dlg-footer) { padding: 13px 18px !important; border-top: 1px solid var(--color-border-subtle, #eae5d9); background: var(--color-canvas-soft, #f4efe9); }

/* ── Header ──────────────────────────────────────────────────────────── */
.cf-header { display: flex; align-items: center; gap: 12px; width: 100%; padding: 17px 22px 15px; }
.cf-header-icon {
  width: 40px; height: 40px;
  display: grid; place-items: center;
  flex: 0 0 40px;
  border: 1px solid var(--color-primary-soft, #fff3ec);
  border-radius: var(--radius-lg, 12px);
  background: var(--color-primary-soft, #fff3ec);
  color: var(--color-primary, #ff4f00);
  font-size: 20px;
}
.cf-header-icon--edit {
  border-color: var(--status-warning-border, #f9e2af);
  background: var(--status-warning-bg, #fef8eb);
  color: var(--status-warning-text, #b06000);
}
.cf-header-text { min-width: 0; }
.cf-header-title { color: var(--color-ink, #201515); font-family: inherit; font-size: 16px; font-weight: 600; line-height: 1.25; }
.cf-header-sub { margin-top: 4px; color: var(--color-body-mid, #525252); font-family: inherit; font-size: 12px; line-height: 1.35; }

/* ── Form layout ─────────────────────────────────────────────────────── */
.cf-form { display: flex; flex-direction: column; gap: 16px; }
.cf-field { display: flex; flex-direction: column; gap: 7px; min-width: 0; }
.cf-field-row { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.cf-flex-1 { flex: 1; }
.cf-flex-2 { flex: 2; }

/* ── Labels (matches QuickLedgerDialog) ──────────────────────────────── */
.cf-lbl { display: flex; align-items: center; justify-content: space-between; gap: 8px; color: var(--text-secondary, #525866); font-size: 12px; line-height: 18px; font-weight: 500; }
.cf-lbl .req { color: var(--status-danger-solid, #dc2626); font-size: 12px; font-weight: 500; margin-left: 2px; }

/* ── Input wraps (matches QuickLedgerDialog) ─────────────────────────── */
.cf-input-wrap {
  display: flex; align-items: center;
  min-width: 0; min-height: 42px;
  overflow: hidden;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-md, 9px);
  background: #fff;
  transition: all .16s ease;
}
.cf-input-wrap:hover { border-color: var(--color-body-mid, #525252); background: #fff; }
.cf-input-wrap:focus-within { border-color: var(--color-primary, #ff4f00); background: #fff; box-shadow: 0 0 0 3px var(--color-primary-glow, rgba(255, 79, 0, .14)); }
.cf-input-wrap.is-invalid { border-color: var(--status-danger-solid, #dc2626); }
.cf-input-wrap > i { width: 38px; flex: 0 0 38px; color: var(--color-body-mid, #525252); text-align: center; font-size: 15px; transition: color .16s ease; }
.cf-input-wrap:focus-within > i { color: var(--color-primary, #ff4f00); }

:deep(.cf-input) { box-sizing: border-box; flex: 1 1 auto; width: 100%; min-width: 0; border: 0 !important; border-radius: 0; outline: 0; background: transparent !important; color: var(--text-primary, #272835); font-size: 13px; box-shadow: none !important; }
:deep(input.cf-input) { height: 40px; padding: 0 12px 0 0; }
:deep(.cf-input::placeholder) { color: #9AA0AC; font-size: 13px; font-weight: 400; }

.cf-phone-warn { display: flex; align-items: center; gap: 4px; min-width: 0; margin-top: -10px; color: var(--status-danger-solid, #dc2626); font-size: 12px; white-space: nowrap; }
.cf-phone-warn i { flex-shrink: 0; }
.cf-phone-warn span { overflow: hidden; text-overflow: ellipsis; }

.cf-textarea-wrap { align-items: flex-start; min-height: 76px; }
.cf-textarea-wrap > i { padding-top: 13px; }
:deep(textarea.cf-textarea) { min-height: 56px; padding: 11px 12px 11px 0; line-height: 1.55; resize: none; }

/* ── Live preview card ───────────────────────────────────────────────── */
.cf-preview {
  display: flex; align-items: center; gap: 12px;
  min-height: 70px; padding: 13px 14px;
  border: 1px solid var(--color-border-subtle, #eae5d9);
  border-radius: var(--radius-lg, 12px);
  background: var(--color-canvas-soft, #f4efe9);
}
.cf-preview-avatar {
  width: 42px; height: 42px;
  display: grid; place-items: center;
  flex: 0 0 42px;
  border: 1px solid; border-radius: var(--radius-lg, 12px);
  box-shadow: 0 2px 6px rgba(0, 0, 0, .05);
}
.cf-preview-avatar i { font-size: 21px; }
.cf-preview-avatar.type-company { border-color: var(--status-info-border, #bfdbfe); background: var(--status-info-bg, #eff6ff); color: var(--status-info-solid, #2563eb); }
.cf-preview-avatar.type-individual { border-color: var(--status-success-border, #bbf7d0); background: var(--status-success-bg, #f0fdf4); color: var(--status-success-solid, #16a34a); }
.cf-preview-avatar.type-retail { border-color: var(--status-warning-border, #f9e2af); background: var(--status-warning-bg, #fef8eb); color: var(--status-warning-text, #b06000); }
.cf-preview-meta { flex: 1; min-width: 0; }
.cf-preview-name { overflow: hidden; color: var(--text-primary, #272835); font-family: inherit; font-size: 14px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
.cf-preview-name.placeholder { color: var(--text-tertiary, #868C98); font-weight: 500; }
.cf-preview-sub { display: flex; align-items: center; gap: 8px; margin-top: 6px; font-size: 12px; }
.cf-preview-phone { display: inline-flex; align-items: center; gap: 4px; color: var(--text-secondary, #525866); font-family: var(--font-number); font-variant-numeric: tabular-nums; }
.cf-preview-phone.muted { color: var(--text-tertiary, #868C98); }
.cf-preview-phone i { font-size: 12px; }
.cf-preview-result { display: flex; align-items: center; gap: 7px; flex-shrink: 0; padding-left: 13px; border-left: 1px solid var(--color-border-subtle, #eae5d9); color: var(--text-primary, #272835); font-size: 12px; font-weight: 500; }
.cf-preview-result span { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
.cf-preview-result span i { color: var(--color-primary, #ff4f00); font-size: 13px; }
.cf-result-plus { color: var(--text-tertiary, #868C98); font-size: 12px; }

.cf-chip { display: inline-flex; align-items: center; gap: 4px; padding: 2px 6px; border-radius: var(--radius-pill, 9999px); font-size: 11px; font-weight: 500; }
.cf-chip i { font-size: 12px; }
.chip-company { background: var(--status-info-bg, #eff6ff); color: var(--status-info-text, #1e40af); }
.chip-individual { background: var(--status-success-bg, #f0fdf4); color: var(--status-success-solid, #16a34a); }
.chip-retail { background: var(--status-warning-bg, #fef8eb); color: var(--status-warning-text, #b06000); }

/* ── Type selector ───────────────────────────────────────────────────── */
.type-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
.type-card {
  position: relative; display: flex; align-items: center; gap: 10px;
  padding: 11px 12px;
  border: 1.5px solid var(--color-mute, #d8d3c5);
  background: #fff; border-radius: var(--radius-md, 10px);
  cursor: pointer; text-align: left;
  transition: all .18s ease;
}
.type-card:hover { border-color: var(--color-primary, #ff4f00); background: var(--color-primary-soft, #fff3ec); }
.type-card.active { border-color: var(--color-primary, #ff4f00); background: var(--color-primary-soft, #fff3ec); box-shadow: 0 0 0 3px var(--color-primary-glow, rgba(255, 79, 0, .12)); }
.type-icon {
  width: 34px; height: 34px; border-radius: var(--radius-md, 8px);
  display: flex; align-items: center; justify-content: center; flex-shrink: 0;
  background: var(--color-canvas-soft, #f4efe9); color: var(--color-body-mid, #525252);
  transition: all .18s;
}
.type-icon i { font-size: 17px; }
.type-card.active .type-icon.company { background: var(--status-info-bg, #eff6ff); color: var(--status-info-text, #1e40af); }
.type-card.active .type-icon.individual { background: var(--status-success-bg, #f0fdf4); color: var(--status-success-solid, #16a34a); }
.type-card.active .type-icon.retail { background: var(--status-warning-bg, #fef8eb); color: var(--status-warning-text, #b06000); }
.type-meta { flex: 1; min-width: 0; }
.type-title { font-size: 13px; font-weight: 600; color: var(--color-ink, #201515); }
.type-sub { font-size: 12px; color: var(--color-body-mid, #525252); margin-top: 2px; }
.type-check { color: var(--color-primary, #ff4f00); font-size: 18px; flex-shrink: 0; }

/* ── Section divider ─────────────────────────────────────────────────── */
.cf-divider { position: relative; text-align: center; margin: 4px 0 -2px; }
.cf-divider::before { content: ''; position: absolute; left: 0; right: 0; top: 50%; height: 1px; background: var(--color-border-subtle, #eae5d9); }
.cf-divider-chip { position: relative; padding: 2px 10px; background: #fff; font-size: 12px; color: var(--color-body-mid, #525252); letter-spacing: 1px; }

/* ── Ledger panel ────────────────────────────────────────────────────── */
.ledger-box { border: 1.5px solid var(--color-mute, #d8d3c5); border-radius: var(--radius-md, 10px); overflow: hidden; transition: border-color .18s, background .18s; }
.ledger-box.active { border-color: var(--color-primary, #ff4f00); background: var(--color-primary-soft, #fff3ec); }
.ledger-toggle {
  display: flex; align-items: center; gap: 12px; padding: 11px 12px;
  width: 100%; background: transparent; border: none; cursor: pointer; text-align: left;
}
.ledger-toggle:hover { background: var(--color-primary-glow, rgba(255, 79, 0, .04)); }
.ledger-toggle-icon {
  width: 34px; height: 34px; border-radius: var(--radius-md, 9px);
  display: flex; align-items: center; justify-content: center; flex-shrink: 0;
  background: var(--color-canvas-soft, #f4efe9); color: var(--color-body-mid, #525252); transition: all .18s;
}
.ledger-box.active .ledger-toggle-icon { background: var(--color-primary-soft, #fff3ec); color: var(--color-primary, #ff4f00); }
.ledger-toggle-icon i { font-size: 16px; }
.ledger-toggle-text { flex: 1; min-width: 0; }
.ledger-title { font-size: 13px; font-weight: 600; color: var(--color-ink, #201515); }
.ledger-sub { font-size: 12px; color: var(--color-body-mid, #525252); margin-top: 2px; }

/* iOS-style switch */
.switch { width: 38px; height: 21px; border-radius: var(--radius-pill, 9999px); background: var(--color-mute, #d8d3c5); position: relative; flex-shrink: 0; transition: background .2s; }
.switch.on { background: var(--color-primary, #ff4f00); }
.switch .dot { position: absolute; top: 2.5px; left: 2.5px; width: 16px; height: 16px; border-radius: 50%; background: #fff; transition: transform .2s; box-shadow: 0 1px 3px rgba(0, 0, 0, .18); }
.switch.on .dot { transform: translateX(17px); }

.ledger-fields { padding: 14px; border-top: 1px solid var(--color-border-subtle, #eae5d9); background: #fff; display: flex; flex-direction: column; gap: 14px; }
.ledger-box.active .ledger-fields { background: #fff; }

/* expand transition */
.ledger-expand-enter-active,
.ledger-expand-leave-active { transition: all .22s ease; overflow: hidden; }
.ledger-expand-enter-from,
.ledger-expand-leave-to { max-height: 0; opacity: 0; }
.ledger-expand-enter-to,
.ledger-expand-leave-from { max-height: 260px; opacity: 1; }

/* ── Footer ──────────────────────────────────────────────────────────── */
.cf-footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; }
.cf-footer-tip { display: inline-flex; align-items: center; gap: 6px; color: var(--color-body-mid, #525252); font-size: 12px; }
.cf-footer-tip i { color: var(--color-ink-faint, #64748B); font-size: 14px; }
.cf-footer-tip .req-tip { color: var(--status-danger-solid, #dc2626); font-size: 13px; font-weight: 500; font-style: normal; margin: 0 2px; }
.cf-footer-actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
.cf-footer-actions :deep(.p-button) { min-width: 78px; height: 36px; border-radius: var(--radius-md, 8px); font-size: 13px; font-weight: 500; }
.cf-footer-actions :deep(.p-button:last-child) { min-width: 132px; }

/* ── Responsive ──────────────────────────────────────────────────────── */
@media (max-width: 640px) {
  :global(.cf-dialog) { width: calc(100vw - 24px) !important; }
  :global(.cf-dlg-content) { padding: 16px !important; }
  .cf-header { padding-right: 16px; padding-left: 16px; }
  .cf-field-row { grid-template-columns: 1fr; }
  .type-grid { grid-template-columns: 1fr; }
  .cf-preview-result { display: none; }
  .cf-footer { align-items: flex-end; flex-direction: column; }
  .cf-footer-tip { align-self: flex-start; }
}
</style>
