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

const existingNames = ref<string[]>([])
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
  const list = await getCustomers()
  existingNames.value = list
    .filter(c => c.id !== props.editingCustomer?.id)
    .map(c => c.name.trim())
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

const nameDup = computed(() => {
  const n = form.name.trim()
  return !!n && existingNames.value.includes(n)
})

const canSave = computed(() => {
  if (!form.name.trim()) return false
  if (nameDup.value) return false
  if (form.withLedger && !form.address.trim()) return false
  return true
})

const previewName = computed(() => form.name.trim() || '新客户')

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
          :style="{ width: '520px' }" :draggable="false" :dismissable-mask="true"
          class="cf-dialog" :pt="{ header: { class: 'cf-dlg-header' }, content: { class: 'cf-dlg-content' }, footer: { class: 'cf-dlg-footer' } }">
    <template #header>
      <div class="cf-header">
        <div class="cf-header-icon"><i :class="isEditing ? 'ti ti-user-edit' : 'ti ti-user-plus'"></i></div>
        <div class="cf-header-text">
          <div class="cf-header-title">{{ isEditing ? '修改客户信息' : '添加客户' }}</div>
          <div class="cf-header-sub">{{ isEditing ? '更新客户类型、名称、电话与备注' : '建立客户档案，可同步创建首个送货账本' }}</div>
        </div>
      </div>
    </template>

    <div class="cf-form">
      <!-- Live preview card -->
      <div class="cf-preview">
        <div class="cf-preview-logo" :class="typeLogoClass">
          <i :class="typeChipIcon"></i>
        </div>
        <div class="cf-preview-meta">
          <div class="cf-preview-name" :class="{ placeholder: !form.name.trim() }">{{ previewName }}</div>
          <div class="cf-preview-sub">
            <span class="cf-chip" :class="typeChipClass">
              <i :class="typeChipIcon"></i>
              {{ typeChipLabel }}
            </span>
            <span v-if="form.phone" class="cf-preview-phone"><i class="ti ti-phone"></i>{{ form.phone }}</span>
          </div>
        </div>
      </div>

      <!-- Type selector -->
      <div class="field">
        <label class="lbl">客户类型 <span class="req">*</span></label>
        <div class="type-grid">
          <button type="button" :class="['type-card', { active: form.type === 'COMPANY' }]" @click="selectType('COMPANY')">
            <div class="type-icon company"><i class="ti ti-building"></i></div>
            <div class="type-meta">
              <div class="type-title">公司</div>
              <div class="type-sub">长期合作的装饰公司等</div>
            </div>
            <i v-if="form.type === 'COMPANY'" class="ti ti-check type-check"></i>
          </button>
          <button type="button" :class="['type-card', { active: form.type === 'INDIVIDUAL' }]" @click="selectType('INDIVIDUAL')">
            <div class="type-icon individual"><i class="ti ti-user"></i></div>
            <div class="type-meta">
              <div class="type-title">个人</div>
              <div class="type-sub">包工头、项目经理等</div>
            </div>
            <i v-if="form.type === 'INDIVIDUAL'" class="ti ti-check type-check"></i>
          </button>
          <button type="button" :class="['type-card', { active: form.type === 'RETAIL' }]" @click="selectType('RETAIL')">
            <div class="type-icon retail"><i class="ti ti-shopping-bag"></i></div>
            <div class="type-meta">
              <div class="type-title">零售</div>
              <div class="type-sub">一次性客户、短账期客户</div>
            </div>
            <i v-if="form.type === 'RETAIL'" class="ti ti-check type-check"></i>
          </button>
        </div>
      </div>

      <!-- Name + Phone in one row for tighter layout -->
      <div class="field-row">
        <div class="field flex-2">
          <label class="lbl">客户名称 <span class="req">*</span></label>
          <span class="p-input-icon-left full">
            <i class="ti ti-id-badge-2 in-icon"></i>
            <InputText ref="nameInput" v-model="form.name"
                       :placeholder="form.type === 'COMPANY' ? '例：建材公司A' : '例：张老板'"
                       class="full has-icon" :class="{ 'p-invalid': nameDup }" autofocus
                       @keydown.enter.prevent="focusNextInput('name')" />
          </span>
          <small v-if="nameDup" class="warn"><i class="ti ti-alert-triangle"></i>已存在同名客户</small>
        </div>
        <div class="field flex-1">
          <label class="lbl">联系电话 <span class="lbl-hint">(选填)</span></label>
          <span class="p-input-icon-left full">
            <i class="ti ti-phone in-icon"></i>
            <InputText ref="phoneInput" v-model="form.phone" placeholder="请输入联系电话" class="full has-icon"
                       @keydown.enter.prevent="focusNextInput('phone')" />
          </span>
        </div>
      </div>

      <!-- Remark -->
      <div class="field">
        <label class="lbl">备注 <span class="lbl-hint">(选填)</span></label>
        <Textarea ref="remarkInput" v-model="form.remark" placeholder="经办人 / 联系地址 / 其他说明…"
                  rows="2" auto-resize class="full"
                  @keydown.enter.prevent="focusNextInput('remark')" />
      </div>

      <!-- Section divider for ledger -->
      <div v-if="!isEditing" class="cf-divider"><span class="cf-divider-chip">附加选项</span></div>

      <!-- With ledger toggle -->
      <div v-if="!isEditing" class="ledger-box" :class="{ active: form.withLedger }">
        <button type="button" class="ledger-toggle" @click="form.withLedger = !form.withLedger">
          <div class="ledger-toggle-icon"><i class="ti ti-map-pin-plus"></i></div>
          <div class="ledger-toggle-text">
            <div class="ledger-title">同时创建首个送货账本</div>
            <div class="ledger-sub">勾选后立即为该客户建立一个地址账本</div>
          </div>
          <div class="switch" :class="{ on: form.withLedger }"><span class="dot"></span></div>
        </button>

        <transition name="ledger-expand">
          <div v-if="form.withLedger" class="ledger-addr">
            <div class="field">
              <label class="lbl">送货地址 <span class="req">*</span></label>
              <span class="p-input-icon-left full">
                <i class="ti ti-map-pin in-icon"></i>
                <InputText ref="addressInput" v-model="form.address" placeholder="例：航天城二期商业街商铺装修" class="full has-icon"
                           @keydown.enter.prevent="focusNextInput('address')" />
              </span>
            </div>
            <div class="field-row">
              <div class="field">
                <label class="lbl">收货人</label>
                <span class="p-input-icon-left full">
                  <i class="ti ti-user-circle in-icon"></i>
                  <InputText ref="recipientInput" v-model="form.recipient" placeholder="例：陈经理" class="full has-icon"
                             @keydown.enter.prevent="focusNextInput('recipient')" />
                </span>
              </div>
              <div class="field">
                <label class="lbl">收货电话</label>
                <span class="p-input-icon-left full">
                  <i class="ti ti-phone in-icon"></i>
                  <InputText ref="recipientPhoneInput" v-model="form.recipientPhone" placeholder="13800138000" class="full has-icon"
                             @keydown.enter.prevent="focusNextInput('recipientPhone')" />
                </span>
              </div>
            </div>
          </div>
        </transition>
      </div>
    </div>

    <template #footer>
      <div class="cf-footer">
        <div class="cf-footer-tip">
          <i class="ti ti-info-circle"></i>
          <span>带 <em>*</em> 为必填项</span>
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
:deep(.cf-dlg-header)  { padding: 0 !important; border-bottom: 1px solid #eef0f5; }
:deep(.cf-dlg-content) { padding: 18px 22px 4px !important; }
:deep(.cf-dlg-footer)  { padding: 12px 18px !important; border-top: 1px solid #eef0f5; background: #fafbfc; }

.cf-header        { display: flex; align-items: center; gap: 12px; padding: 16px 22px 14px; width: 100%; }
.cf-header-icon   { width: 38px; height: 38px; border-radius: 10px;
                    display: flex; align-items: center; justify-content: center;
                    background: linear-gradient(135deg, #4f63d2 0%, #6d7fe6 100%);
                    color: #fff; font-size: 18px; flex-shrink: 0;
                    box-shadow: 0 4px 10px rgba(79, 99, 210, .25); }
.cf-header-title  { font-size: 15px; font-weight: 600; color: #111827; }
.cf-header-sub    { font-size: 11.5px; color: #94a3b8; margin-top: 2px; }

/* ── Form layout ─────────────────────────────────────────────────────── */
.cf-form    { display: flex; flex-direction: column; gap: 14px; }
.field      { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.field-row  { display: flex; gap: 10px; }
.flex-1     { flex: 1; }
.flex-2     { flex: 2; }
.lbl        { font-size: 11.5px; font-weight: 500; color: #475569; letter-spacing: .2px; }
.lbl-hint   { color: #cbd5e1; font-weight: 400; margin-left: 2px; }
.req        { color: #dc2626; margin-left: 2px; }
.full       { width: 100%; }

.warn       { display: inline-flex; align-items: center; gap: 4px; color: #d97706;
              font-size: 11px; margin-top: 2px; }

/* Inputs with icon affordance */
:deep(.has-icon) { padding-left: 32px !important; }
.p-input-icon-left { position: relative; display: block; }
.in-icon   { position: absolute; left: 10px; top: 50%; transform: translateY(-50%);
             color: #94a3b8; font-size: 14px; pointer-events: none; z-index: 1; }

/* ── Live preview ────────────────────────────────────────────────────── */
.cf-preview        { display: flex; align-items: center; gap: 12px; padding: 12px 14px;
                     background: linear-gradient(135deg, #f8fafc 0%, #f1f5f9 100%);
                     border: 1px solid #e4e8f0; border-radius: 10px; }
.cf-preview-logo   { width: 40px; height: 40px; border-radius: 10px;
                     display: flex; align-items: center; justify-content: center; flex-shrink: 0;
                     border: 1px solid; box-shadow: 0 2px 6px rgba(0, 0, 0, .05); }
.cf-preview-logo i { font-size: 20px; }
.cf-preview-logo.type-company { color: #1d4ed8; background: #eff6ff; border-color: #bfdbfe; }
.cf-preview-logo.type-individual { color: #047857; background: #ecfdf5; border-color: #a7f3d0; }
.cf-preview-logo.type-retail { color: #b45309; background: #fffbeb; border-color: #fde68a; }
.cf-preview-meta   { flex: 1; min-width: 0; }
.cf-preview-name   { font-size: 14px; font-weight: 600; color: #1f2937;
                     white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cf-preview-name.placeholder { color: #cbd5e1; font-weight: 500; font-style: italic; }
.cf-preview-sub    { display: flex; align-items: center; gap: 8px; margin-top: 4px; font-size: 11px; }
.cf-preview-phone  { display: inline-flex; align-items: center; gap: 4px; color: #6b7280; font-variant-numeric: tabular-nums; }
.cf-preview-phone i { font-size: 12px; }

.cf-chip   { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px;
             border-radius: 999px; font-size: 11px; font-weight: 500; }
.cf-chip i { font-size: 11px; }
.chip-company    { background: #dbeafe; color: #1d4ed8; }
.chip-individual { background: #d1fae5; color: #047857; }
.chip-retail     { background: #fffbeb; color: #b45309; }

/* ── Type selector ───────────────────────────────────────────────────── */
.type-grid    { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
.type-card    { position: relative; display: flex; align-items: center; gap: 10px;
                padding: 11px 12px; border: 1.5px solid #e4e8f0;
                background: #fff; border-radius: 10px; cursor: pointer;
                text-align: left; transition: all .18s ease; }
.type-card:hover  { border-color: #c7d2fe; background: #fafbff; }
.type-card.active { border-color: #4f63d2; background: #eef2ff;
                    box-shadow: 0 0 0 3px rgba(79, 99, 210, .08); }
.type-icon        { width: 34px; height: 34px; border-radius: 8px; display: flex;
                    align-items: center; justify-content: center; flex-shrink: 0;
                    background: #f1f5f9; color: #64748b; transition: all .18s; }
.type-icon i      { font-size: 17px; }
.type-card.active .type-icon.company    { background: #dbeafe; color: #1d4ed8; }
.type-card.active .type-icon.individual { background: #d1fae5; color: #047857; }
.type-card.active .type-icon.retail     { background: #fef3c7; color: #b45309; }
.type-meta   { flex: 1; min-width: 0; }
.type-title  { font-size: 13px; font-weight: 600; color: #1f2937; }
.type-sub    { font-size: 11px; color: #94a3b8; margin-top: 2px; }
.type-check  { color: #4f63d2; font-size: 16px; flex-shrink: 0; }

/* ── Section divider ─────────────────────────────────────────────────── */
.cf-divider        { position: relative; text-align: center; margin: 4px 0 -2px; }
.cf-divider::before { content: ''; position: absolute; left: 0; right: 0; top: 50%;
                      height: 1px; background: #eef0f5; }
.cf-divider-chip   { position: relative; padding: 2px 10px; background: #fff;
                     font-size: 11px; color: #94a3b8; letter-spacing: 1px; }

/* ── Ledger panel ────────────────────────────────────────────────────── */
.ledger-box        { border: 1.5px solid #e4e8f0; border-radius: 10px; overflow: hidden;
                     transition: border-color .18s, background .18s; }
.ledger-box.active { border-color: #c7d2fe; background: #fafbff; }
.ledger-toggle     { display: flex; align-items: center; gap: 12px; padding: 11px 12px;
                     width: 100%; background: transparent; border: none; cursor: pointer;
                     text-align: left; }
.ledger-toggle:hover { background: rgba(79, 99, 210, .04); }
.ledger-toggle-icon  { width: 32px; height: 32px; border-radius: 8px; display: flex;
                       align-items: center; justify-content: center; flex-shrink: 0;
                       background: #f1f5f9; color: #64748b; }
.ledger-box.active .ledger-toggle-icon { background: #e0e7ff; color: #4f63d2; }
.ledger-toggle-icon i { font-size: 16px; }
.ledger-toggle-text   { flex: 1; min-width: 0; }
.ledger-title  { font-size: 13px; font-weight: 600; color: #374151; }
.ledger-sub    { font-size: 11px; color: #94a3b8; margin-top: 2px; }

/* iOS-style switch */
.switch { width: 36px; height: 20px; border-radius: 999px; background: #cbd5e1;
          position: relative; flex-shrink: 0; transition: background .2s; }
.switch.on { background: #4f63d2; }
.switch .dot { position: absolute; top: 2px; left: 2px; width: 16px; height: 16px;
               border-radius: 50%; background: #fff; transition: transform .2s;
               box-shadow: 0 1px 2px rgba(0, 0, 0, .15); }
.switch.on .dot { transform: translateX(16px); }

.ledger-addr   { padding: 12px; border-top: 1px solid #e4e8f0; background: #fff;
                 display: flex; flex-direction: column; gap: 10px; }
.ledger-box.active .ledger-addr { background: #fff; }

/* expand transition */
.ledger-expand-enter-active,
.ledger-expand-leave-active { transition: all .22s ease; overflow: hidden; }
.ledger-expand-enter-from,
.ledger-expand-leave-to     { max-height: 0; opacity: 0; }
.ledger-expand-enter-to,
.ledger-expand-leave-from   { max-height: 240px; opacity: 1; }

/* ── Footer ──────────────────────────────────────────────────────────── */
.cf-footer         { display: flex; align-items: center; justify-content: space-between;
                     width: 100%; gap: 12px; }
.cf-footer-tip     { display: inline-flex; align-items: center; gap: 5px;
                     font-size: 11px; color: #94a3b8; }
.cf-footer-tip i   { font-size: 13px; color: #cbd5e1; }
.cf-footer-tip em  { color: #dc2626; font-style: normal; font-weight: 600; }
.cf-footer-actions { display: flex; gap: 8px; }
</style>
