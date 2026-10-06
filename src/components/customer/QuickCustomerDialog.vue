<script setup lang="ts">
/**
 * 快速建档弹窗——全系统唯一的「弹窗式」新建客户入口（客户档案页、地址账本页、开单页共用）。
 * 另一个入口是详细建档页（/debt/customer-profile），要改客户资料、设类型 / 价位 / 活跃状态时去那里。
 *
 * 客户姓名（称呼）/ 电话 / 收货人 / 收货电话 / 送货地址 / 备注，后端一个事务建客户 + 首个地址。
 * 电话必填且不能重复——同一个客户出现多个档案，以后查欠款总额、对账都对不上。
 * 电话撞上老客户时给出「给 TA 新增送货地址」，点了跳到详细建档页（该客户的页面，直接打开新增地址）。
 *
 * 备注写到**地址账本备注**（账期约定、送货时间之类），客户自己的备注到详细建档页里维护。
 * 客户类型用顶部的滑块选，缺省「个人」；价位、活跃状态等到详细页里改。
 * 建完 emit created(ledger)，调用方决定后续（刷新列表、选中地址、跳转……）。
 */
import { computed, nextTick, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import Dialog from 'primevue/dialog'
import { ApiError } from '../../services/api'
import { createCustomerWithLedger, getCustomers } from '../../services/debtService'
import { useAppToast } from '../../composables/useAppToast'
import type { Customer, CustomerType, Ledger } from '../../types'
import type { IconName } from '../common/icons'

const props = defineProps<{ visible: boolean }>()

const emit = defineEmits<{ close: []; created: [ledger: Ledger] }>()

const appToast = useAppToast()
const router = useRouter()

const TYPES: Array<{ value: CustomerType; label: string; icon: IconName; hint: string }> = [
  { value: 'INDIVIDUAL', label: '个人客户', icon: 'person', hint: '包工头、项目经理等个体，且名下会有多个送货地址' },
  { value: 'RETAIL', label: '零售客户', icon: 'bag', hint: '零售客户，有补退货情况，通常只有一个送货地址' },
  { value: 'COMPANY', label: '公司客户', icon: 'building', hint: '装饰公司等，名下有多名项目经理，不同送货地址' },
]
const emptyForm = () => ({ type: 'INDIVIDUAL' as CustomerType, name: '', phone: '', recipient: '', recipientPhone: '', address: '', remark: '' })
const form = ref(emptyForm())
const typeHint = computed(() => TYPES.find(t => t.value === form.value.type)?.hint ?? '')
/** 判断电话是否重复要拿现有客户比对：弹窗打开时取一次 */
const customers = ref<Customer[]>([])
const serverDup = ref<{ customerId: number; customerName: string; phone: string } | null>(null)
const busy = ref(false)
const showErrors = ref(false)
const nameInput = ref<HTMLInputElement | null>(null)

watch(() => props.visible, async (open) => {
  if (!open) return
  form.value = emptyForm()
  serverDup.value = null
  showErrors.value = false
  busy.value = false
  void nextTick(() => nameInput.value?.focus())
  customers.value = await getCustomers({ includeInactive: true })
})

watch(() => form.value.phone, () => { serverDup.value = null })

/** 电话已经属于哪位客户：先看已加载的客户列表（边输边提示），提交时后端还会再兜一次 */
const dup = computed(() => {
  const phone = form.value.phone.trim()
  if (!phone) return null
  const hit = customers.value.find(c => c.phone.trim() === phone)
  if (hit) return { customerId: hit.id, customerName: hit.name, phone }
  return serverDup.value
})

const nameMissing = computed(() => !form.value.name.trim())
const phoneMissing = computed(() => !form.value.phone.trim())
const addressMissing = computed(() => !form.value.address.trim())
const canSubmit = computed(() => !busy.value && !dup.value && !nameMissing.value && !phoneMissing.value && !addressMissing.value)

const tip = '点击左下角「编辑完整信息」可以补充更多信息。'

/** 电话属于老客户：到详细建档页给 TA 新增送货地址 */
function addAddressForExisting() {
  const hit = dup.value
  if (!hit) return
  emit('close')
  void router.push(`/debt/customer-profile/${hit.customerId}?add=1`)
}

async function submit() {
  showErrors.value = true
  if (!canSubmit.value) return
  busy.value = true
  const f = form.value
  try {
    const name = f.name.trim()
    const phone = f.phone.trim()
    const result = await createCustomerWithLedger({
      type: f.type,
      name,
      phone,
      address: f.address.trim(),
      // 收货人、收货电话留空 = 就是客户本人
      recipient: f.recipient.trim() || name,
      recipientPhone: f.recipientPhone.trim() || phone,
      ledgerRemark: f.remark.trim(),
    })
    const ledger = result.ledger!
    appToast.success('已建档', `${ledger.customer} · ${ledger.address}`, 2500)
    emit('created', ledger)
  } catch (error) {
    if (error instanceof ApiError && error.code === 'CUSTOMER_PHONE_DUPLICATE') {
      const details = (error.details ?? {}) as { customerId?: number; customerName?: string; phone?: string }
      if (details.customerId) {
        serverDup.value = {
          customerId: details.customerId,
          customerName: String(details.customerName ?? ''),
          phone: String(details.phone ?? f.phone.trim()),
        }
        return
      }
    }
    appToast.error('建档失败', error)
  } finally {
    busy.value = false
  }
}

/** 回车提交；焦点在按钮（比如「给 TA 新增送货地址」「编辑完整信息」）上时回车就是点它，别抢 */
function onEnter(event: KeyboardEvent) {
  if ((event.target as HTMLElement | null)?.tagName === 'BUTTON') return
  event.preventDefault()
  void submit()
}

/** 切到详细建档页（空白的新建客户表单） */
function openFullProfile() {
  emit('close')
  void router.push('/debt/customer-profile')
}

function onUpdateVisible(value: boolean) {
  if (!value) emit('close')
}
</script>

<template>
  <Dialog
    :visible="visible" modal :draggable="false" :dismissable-mask="false"
    :style="{ width: '480px', maxWidth: 'calc(100vw - 32px)' }"
    @update:visible="onUpdateVisible"
  >
    <template #header>
      <div class="qc-header">
        <div class="qc-title">快速建档</div>
        <p class="qc-desc">{{ tip }}</p>
      </div>
    </template>

    <div class="qc-body" @keydown.enter="onEnter">
      <div class="qc-divider" role="separator"></div>

      <div class="qc-section">
        <div class="qc-field qc-span">
          <label>客户类型</label>
          <div class="qc-seg" role="radiogroup" aria-label="客户类型">
            <button
              v-for="t in TYPES" :key="t.value" type="button" role="radio"
              :class="{ on: form.type === t.value }" :aria-checked="form.type === t.value"
              @click="form.type = t.value"
            >
              <FluentIcon :name="t.icon" :size="14" />
              <span>{{ t.label }}</span>
            </button>
          </div>
          <span class="qc-hint">{{ typeHint }}</span>
        </div>
        <div class="qc-field">
          <label>客户姓名（称呼） <span class="qc-req">*</span></label>
          <input ref="nameInput" v-model="form.name" class="qc-input" :class="{ 'is-err': showErrors && nameMissing }" maxlength="50">
        </div>
        <div class="qc-field">
          <label>电话 <span class="qc-req">*</span></label>
          <input v-model="form.phone" class="qc-input tnum" :class="{ 'is-err': dup || (showErrors && phoneMissing) }" maxlength="30">
        </div>
        <div v-if="dup" class="qc-dup">
          <FluentIcon name="warning" :size="14" />
          <span>电话 {{ dup.phone }} 已属于客户「<b>{{ dup.customerName }}</b>」，不用重复建档。</span>
          <button type="button" class="qc-link" @click="addAddressForExisting">给「{{ dup.customerName }}」新增送货地址</button>
        </div>
      </div>

      <div class="qc-divider" role="separator"></div>

      <div class="qc-section">
        <div class="qc-field qc-span">
          <label>送货地址 <span class="qc-req">*</span></label>
          <input
            v-model="form.address" class="qc-input" :class="{ 'is-err': showErrors && addressMissing }"
            maxlength="100"
          >
        </div>
        <div class="qc-field">
          <label>收货人</label>
          <input v-model="form.recipient" class="qc-input" maxlength="50">
        </div>
        <div class="qc-field">
          <label>收货人电话</label>
          <input v-model="form.recipientPhone" class="qc-input tnum" maxlength="30">
        </div>
        <div class="qc-field qc-span">
          <label>备注</label>
          <input v-model="form.remark" class="qc-input" maxlength="200">
        </div>
      </div>

      <div class="qc-divider" role="separator"></div>
    </div>

    <template #footer>
      <div class="qc-footer">
        <button type="button" class="qc-btn qc-btn-ghost" @click="openFullProfile">
          <span>编辑完整信息</span>
        </button>
        <span class="qc-footer-gap"></span>
        <button type="button" class="qc-btn qc-btn-sec" @click="emit('close')">取消</button>
        <button type="button" class="qc-btn qc-btn-pri" :disabled="!canSubmit" @click="submit">
          <FluentIcon :name="busy ? 'sync' : 'checkmark'" :size="14" :class="{ 'qc-spin': busy }" />
          <span>建档</span>
        </button>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
.qc-header { min-width: 0; }
.qc-title { font-size: var(--fui-fs-lg); font-weight: 600; line-height: 22px; color: var(--fui-text-1); }
.qc-desc { margin: 2px 0 0; font-size: var(--fui-fs-sm); line-height: 17px; color: var(--fui-text-3); }
.qc-body { display: flex; flex-direction: column; gap: 12px; }
.qc-section { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 16px; }
.qc-divider {
  height: 1px;
  margin: 2px -16px;
  width: calc(100% + 32px);
  background: var(--fui-stroke-2);
  flex-shrink: 0;
}
.qc-footer { display: flex; align-items: center; gap: 8px; width: 100%; }
.qc-footer-gap { flex: 1; }
.qc-btn {
  height: 32px;
  padding: 0 16px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px solid transparent;
  border-radius: var(--fui-radius-md);
  font: inherit;
  font-size: var(--fui-fs-base);
  font-weight: 600;
  cursor: pointer;
}
.qc-btn:disabled { opacity: .5; cursor: default; }
.qc-btn-sec { background: var(--fui-neutral-bg-1); border-color: var(--fui-stroke-1); color: var(--fui-text-2); }
.qc-btn-sec:hover { background: var(--fui-neutral-hover); }
.qc-btn-pri { background: var(--fui-brand); color: var(--fui-on-brand); }
.qc-btn-pri:hover:not(:disabled) { background: var(--fui-brand-hover); }
.qc-btn-ghost { padding: 0 8px; background: transparent; color: var(--fui-brand); }
.qc-btn-ghost:hover { background: var(--fui-neutral-hover); }
.qc-span { grid-column: 1 / -1; }
.qc-seg {
  display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 4px; padding: 3px;
  border-radius: var(--fui-radius-md); background: var(--fui-neutral-bg-3);
}
.qc-seg button {
  height: 28px; display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  border: none; border-radius: var(--fui-radius-sm); background: transparent;
  color: var(--fui-text-2); font: inherit; font-size: var(--fui-fs-sm); cursor: pointer;
}
.qc-seg button:hover:not(.on) { background: var(--fui-neutral-hover); }
.qc-seg button.on { background: var(--fui-neutral-bg-1); color: var(--fui-brand); font-weight: 600; }
.qc-hint { font-size: var(--fui-fs-xs); color: var(--fui-text-3); }
.qc-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.qc-field > label { font-size: var(--fui-fs-sm); font-weight: 500; color: var(--fui-text-3); }
.qc-req { color: var(--fui-danger-fg); }
.qc-input {
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  font: inherit;
  font-size: var(--fui-fs-base);
  outline: none;
}
.qc-input:focus { border-color: var(--fui-stroke-focus-1); }
.qc-input.is-err { border-color: var(--fui-danger-fg); }
.qc-input.tnum { font-family: var(--fui-font-number); }

.qc-dup {
  grid-column: 1 / -1;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  padding: 8px 10px;
  border: 1px solid var(--fui-warning-stroke);
  border-radius: var(--fui-radius-md);
  background: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
  font-size: var(--fui-fs-sm);
  line-height: 1.6;
}
.qc-link {
  padding: 0;
  border: none;
  background: transparent;
  color: var(--fui-brand);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
.qc-link:hover { text-decoration: underline; }

.qc-spin { animation: qc-spin 1s linear infinite; }
@keyframes qc-spin { to { transform: rotate(360deg); } }
.tnum { font-variant-numeric: tabular-nums; }
</style>
