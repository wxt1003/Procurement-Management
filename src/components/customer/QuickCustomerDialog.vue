<script setup lang="ts">
/**
 * 快速建档弹窗——全系统唯一的「弹窗式」新建客户入口（客户档案页、地址账本页、开单页共用）。
 * 另一个入口是详细建档页（/debt/customer-profile），要改客户资料、设类型 / 价位 / 活跃状态时去那里。
 *
 * 两种形态：
 * · 新客户：客户姓名（称呼）/ 电话 / 收货人 / 收货电话 / 送货地址 / 备注，后端一个事务建客户 + 首个地址。
 *   电话必填且不能重复——同一个客户出现多个档案，以后查欠款总额、对账都对不上。
 *   电话撞上老客户时不只是报错：给出「给 TA 新增送货地址」，点了就切到下面那种形态，已填的地址不丢。
 * · 老客户新增地址（lockedCustomer）：客户锁定，只填地址 / 收货人 / 收货电话 / 备注。
 *
 * 备注写到**地址账本备注**（账期约定、送货时间之类），客户自己的备注到详细建档页里维护。
 * 类型缺省「个人」；零售客户（短期不会结清欠款）、公司客户到详细页里改。
 * 建完 emit created(ledger)，调用方决定后续（刷新列表、选中地址、跳转……）。
 */
import { computed, nextTick, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import Button from 'primevue/button'
import { ApiError } from '../../services/api'
import { createCustomerWithLedger, createLedger, getCustomers } from '../../services/debtService'
import { useAppToast } from '../../composables/useAppToast'
import type { Customer, Ledger } from '../../types'

export interface QuickCustomerSeed {
  name?: string
  phone?: string
  recipient?: string
  recipientPhone?: string
  address?: string
  remark?: string
}

export interface LockedCustomer {
  id: number
  name: string
  phone?: string
}

const props = withDefaults(defineProps<{
  visible: boolean
  /** 给这个老客户新增地址（只填地址部分） */
  lockedCustomer?: LockedCustomer | null
  /** 预填，比如散客转正式客户时带过来的收货人 / 电话 */
  initial?: QuickCustomerSeed
  /** 从散客转来：标题和说明不同 */
  fromWalkIn?: boolean
}>(), { lockedCustomer: null, initial: () => ({}), fromWalkIn: false })

const emit = defineEmits<{ close: []; created: [ledger: Ledger] }>()

const appToast = useAppToast()

const form = ref({ name: '', phone: '', recipient: '', recipientPhone: '', address: '', remark: '' })
const locked = ref<LockedCustomer | null>(null)
const customers = ref<Customer[]>([])
const serverDup = ref<{ customerId: number; customerName: string; phone: string } | null>(null)
const busy = ref(false)
const showErrors = ref(false)
const nameInput = ref<HTMLInputElement | null>(null)
const addressInput = ref<HTMLInputElement | null>(null)

watch(() => props.visible, async (open) => {
  if (!open) return
  const seed = props.initial
  form.value = {
    name: seed.name ?? seed.recipient ?? '',
    phone: seed.phone ?? seed.recipientPhone ?? '',
    recipient: seed.recipient ?? '',
    recipientPhone: seed.recipientPhone ?? '',
    address: seed.address ?? '',
    remark: seed.remark ?? '',
  }
  locked.value = props.lockedCustomer
  serverDup.value = null
  showErrors.value = false
  busy.value = false
  void nextTick(() => (locked.value ? addressInput.value : nameInput.value)?.focus())
  customers.value = await getCustomers({ includeInactive: true })
})

watch(() => form.value.phone, () => { serverDup.value = null })

/** 电话已经属于哪位客户：先看已加载的客户列表（边输边提示），提交时后端还会再兜一次 */
const dup = computed(() => {
  if (locked.value) return null
  const phone = form.value.phone.trim()
  if (!phone) return null
  const hit = customers.value.find(c => c.phone.trim() === phone)
  if (hit) return { customerId: hit.id, customerName: hit.name, phone }
  return serverDup.value
})

const nameMissing = computed(() => !locked.value && !form.value.name.trim())
const phoneMissing = computed(() => !locked.value && !form.value.phone.trim())
const addressMissing = computed(() => !form.value.address.trim())
const canSubmit = computed(() => !busy.value && !dup.value && !nameMissing.value && !phoneMissing.value && !addressMissing.value)

const title = computed(() => {
  if (locked.value) return `给「${locked.value.name}」新增送货地址`
  return props.fromWalkIn ? '转为正式客户' : '快速建档'
})
const tip = computed(() => {
  if (locked.value) return '客户已确定，只需要填这个新地址。欠款按地址分别记账。'
  if (props.fromWalkIn) return '建档后这张单改挂这个客户的地址账本，之后可以记欠款、对账。已录入的明细和价格不变。'
  return '同时建好客户档案和第一个送货地址。类型、价位等更多资料，之后到「详细建档」页里补。'
})

function useExistingCustomer() {
  const hit = dup.value
  if (!hit) return
  locked.value = { id: hit.customerId, name: hit.customerName, phone: hit.phone }
  void nextTick(() => addressInput.value?.focus())
}

async function submit() {
  showErrors.value = true
  if (!canSubmit.value) return
  busy.value = true
  const f = form.value
  try {
    let ledger: Ledger
    if (locked.value) {
      ledger = await createLedger({
        customerId: locked.value.id,
        address: f.address.trim(),
        recipient: f.recipient.trim(),
        recipientPhone: f.recipientPhone.trim(),
        remark: f.remark.trim(),
      })
    } else {
      const name = f.name.trim()
      const phone = f.phone.trim()
      const result = await createCustomerWithLedger({
        type: 'INDIVIDUAL',
        name,
        phone,
        address: f.address.trim(),
        // 收货人、收货电话留空 = 就是客户本人
        recipient: f.recipient.trim() || name,
        recipientPhone: f.recipientPhone.trim() || phone,
        ledgerRemark: f.remark.trim(),
      })
      ledger = result.ledger!
    }
    appToast.success(locked.value ? '已新增送货地址' : '已建档', `${ledger.customer} · ${ledger.address}`, 2500)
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
    appToast.error(locked.value ? '新增地址失败' : '建档失败', error)
  } finally {
    busy.value = false
  }
}

/** 回车提交；焦点在按钮（比如「给 TA 新增送货地址」）上时回车就是点它，别抢 */
function onEnter(event: KeyboardEvent) {
  if ((event.target as HTMLElement | null)?.tagName === 'BUTTON') return
  event.preventDefault()
  void submit()
}

function onUpdateVisible(value: boolean) {
  if (!value) emit('close')
}
</script>

<template>
  <Dialog
    :visible="visible" modal :draggable="false" :dismissable-mask="false"
    :style="{ width: '520px', maxWidth: 'calc(100vw - 32px)' }" :header="title"
    @update:visible="onUpdateVisible"
  >
    <div class="qc-body" @keydown.enter="onEnter">
      <p class="qc-tip">{{ tip }}</p>

      <template v-if="!locked">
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
          <button type="button" class="qc-link" @click="useExistingCustomer">给「{{ dup.customerName }}」新增送货地址</button>
        </div>
      </template>
      <div v-else class="qc-locked">
        <b>{{ locked.name }}</b>
        <span v-if="locked.phone" class="tnum">{{ locked.phone }}</span>
        <span class="qc-pill">已有客户</span>
      </div>

      <div class="qc-field qc-span">
        <label>送货地址 <span class="qc-req">*</span></label>
        <input
          ref="addressInput" v-model="form.address" class="qc-input" :class="{ 'is-err': showErrors && addressMissing }"
          maxlength="100" placeholder=""
        >
      </div>
      <div class="qc-field">
        <label>收货人</label>
        <input v-model="form.recipient" class="qc-input" maxlength="50" :placeholder="locked ? '' : ''">
      </div>
      <div class="qc-field">
        <label>收货人电话</label>
        <input v-model="form.recipientPhone" class="qc-input tnum" maxlength="30" :placeholder="locked ? '' : ''">
      </div>
      <div class="qc-field qc-span">
        <label>备注</label>
        <input v-model="form.remark" class="qc-input" maxlength="200" placeholder="">
      </div>
    </div>

    <template #footer>
      <Button label="取消" severity="secondary" outlined size="small" @click="emit('close')" />
      <Button size="small" :disabled="!canSubmit" @click="submit">
        <FluentIcon :name="busy ? 'sync' : 'checkmark'" :size="14" :class="{ 'qc-spin': busy }" />
        <span>{{ locked ? '新增地址' : fromWalkIn ? '建档并改挂' : '建档' }}</span>
      </Button>
    </template>
  </Dialog>
</template>

<style scoped>
.qc-body { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px 16px; }
.qc-tip { grid-column: 1 / -1; margin: 0; font-size: 12px; line-height: 1.6; color: var(--fui-text-3); }
.qc-span { grid-column: 1 / -1; }
.qc-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.qc-field > label { font-size: 11.5px; font-weight: 500; color: var(--fui-text-3); }
.qc-req { color: var(--fui-danger-fg); }
.qc-input {
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  font: inherit;
  font-size: 13px;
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
  font-size: 12px;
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

.qc-locked {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-2);
  font-size: 13px;
  color: var(--fui-text-1);
}
.qc-pill {
  margin-left: auto;
  padding: 2px 8px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: 9999px;
  background: var(--fui-neutral-bg-3);
  font-size: 11px;
  color: var(--fui-text-2);
}
.qc-spin { animation: qc-spin 1s linear infinite; }
@keyframes qc-spin { to { transform: rotate(360deg); } }
.tnum { font-variant-numeric: tabular-nums; }
</style>
