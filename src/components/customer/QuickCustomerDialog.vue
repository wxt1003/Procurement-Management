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
 * 客户类型用顶部的滑块选，缺省「零售」；价位、活跃状态等到详细页里改。
 * 建完 emit created(ledger)，调用方决定后续（刷新列表、选中地址、跳转……）。
 *
 * 从定金带入（allowDepositFill，目前只有开单页开）：先收定金后开单的客户，联系人 / 电话 / 地址
 * 定金记录里都有。只列「待抵扣」的定金；带入后顶部显示来源、可一键撤销，备注写上定金订单号方便对账。
 * 手输的电话和某条定金对上时，电话标签右侧给「带入」提示，不自动填。只填表，不关联定金和出库单。
 * 弹窗高度不能跟着变：入口行固定一行高（链接 / 来源条同高），候选列表是挂到 body 上的浮层。
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import Dialog from 'primevue/dialog'
import { ApiError } from '../../services/api'
import { createCustomerWithLedger, getCustomers } from '../../services/debtService'
import { getDeposits } from '../../services/depositService'
import { useAppToast } from '../../composables/useAppToast'
import { normalizeText } from '../../utils/text'
import { formatMoney } from '../../utils/money'
import { dropdownLayer } from '../frappe/dropdownLayer'
import type { Customer, CustomerType, DepositRecord, Ledger } from '../../types'
import type { IconName } from '../common/icons'

const props = defineProps<{ visible: boolean; allowDepositFill?: boolean }>()

const emit = defineEmits<{ close: []; created: [ledger: Ledger] }>()

const appToast = useAppToast()
const router = useRouter()

const TYPES: Array<{ value: CustomerType; label: string; icon: IconName; hint: string }> = [
  { value: 'RETAIL', label: '零售客户', icon: 'bag', hint: '零售客户，有补退货情况，通常只有一个送货地址' },
  { value: 'INDIVIDUAL', label: '个人客户', icon: 'person', hint: '包工头、项目经理等个体，且名下会有多个送货地址' },
  { value: 'COMPANY', label: '公司客户', icon: 'building', hint: '装饰公司等，名下有多名项目经理，不同送货地址' },
]
const emptyForm = () => ({ type: 'RETAIL' as CustomerType, name: '', phone: '', recipient: '', recipientPhone: '', address: '', remark: '' })
const form = ref(emptyForm())
const typeHint = computed(() => TYPES.find(t => t.value === form.value.type)?.hint ?? '')
/** 判断电话是否重复要拿现有客户比对：弹窗打开时取一次 */
const customers = ref<Customer[]>([])
const serverDup = ref<{ customerId: number; customerName: string; phone: string } | null>(null)
const busy = ref(false)
const showErrors = ref(false)
const nameInput = ref<HTMLInputElement | null>(null)
const phoneInput = ref<HTMLInputElement | null>(null)
const addressInput = ref<HTMLInputElement | null>(null)
const submitBtn = ref<HTMLButtonElement | null>(null)

let loadSeq = 0

watch(() => props.visible, async (open) => {
  const seq = ++loadSeq
  if (!open) {
    closePicker()
    return
  }
  form.value = emptyForm()
  serverDup.value = null
  showErrors.value = false
  busy.value = false
  resetDepositFill()
  void nextTick(() => nameInput.value?.focus())
  const [customerList, depositList] = await Promise.all([
    getCustomers({ includeInactive: true }),
    // 带入只是省事，取不到就不显示入口，不打扰建档
    props.allowDepositFill ? getDeposits('', 'PENDING_DEDUCTION').catch(() => []) : Promise.resolve([]),
  ])
  if (seq !== loadSeq || !props.visible) return
  customers.value = customerList
  deposits.value = depositList
  if (!depositList.length) closePicker()
})

/* ── 从定金带入 ── */
type QuickForm = ReturnType<typeof emptyForm>
const deposits = ref<DepositRecord[]>([])
const pickerOpen = ref(false)
const depositQuery = ref('')
const activeIndex = ref(0)
const pickerInput = ref<HTMLInputElement | null>(null)
/** 浮层贴着入口行下方、和表单同宽 */
const depositRow = ref<HTMLElement | null>(null)
const pickerPanel = ref<HTMLElement | null>(null)
const pickerStyle = ref<Record<string, string>>({})
/** 当前表单是从哪条定金带入的；before = 带入前的表单，撤销时恢复 */
const filled = ref<{ deposit: DepositRecord; before: QuickForm } | null>(null)
/** 刚带入的字段闪一下底色，让人看到填了哪几格 */
const flashKeys = ref<Set<keyof QuickForm>>(new Set())
let flashTimer: ReturnType<typeof setTimeout> | undefined

const customerPhones = computed(() => new Set(customers.value.map(c => c.phone.trim()).filter(Boolean)))

const depositOptions = computed(() => {
  const q = normalizeText(depositQuery.value)
  const rows = q
    ? deposits.value.filter(row => [row.contact, row.contactPhone, row.address, row.orderNo]
      .some(value => normalizeText(value).includes(q)))
    : deposits.value
  return rows.slice().sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id).slice(0, 50)
})

watch(depositQuery, () => { activeIndex.value = 0 })

/** 手输电话正好对上一条定金：提示可以带入（已经带入过、或电话已属老客户时不提示） */
const phoneDepositHit = computed(() => {
  if (!props.allowDepositFill || filled.value || dup.value) return null
  const phone = form.value.phone.trim()
  if (!phone) return null
  return deposits.value.find(row => row.contactPhone.trim() === phone) ?? null
})

function resetDepositFill() {
  closePicker()
  depositQuery.value = ''
  filled.value = null
  flashKeys.value = new Set()
  clearTimeout(flashTimer)
}

function togglePicker() {
  if (pickerOpen.value) {
    closePicker()
    return
  }
  pickerOpen.value = true
  depositQuery.value = ''
  activeIndex.value = 0
  placePicker()
  document.addEventListener('mousedown', onOutsideMousedown, true)
  window.addEventListener('resize', placePicker)
  window.addEventListener('scroll', onWindowScroll, true)
  void nextTick(() => {
    placePicker()
    pickerInput.value?.focus()
  })
}

function closePicker() {
  if (!pickerOpen.value) return
  pickerOpen.value = false
  document.removeEventListener('mousedown', onOutsideMousedown, true)
  window.removeEventListener('resize', placePicker)
  window.removeEventListener('scroll', onWindowScroll, true)
}

onBeforeUnmount(closePicker)

function onWindowScroll(event: Event) {
  if (pickerPanel.value && event.target instanceof Node && pickerPanel.value.contains(event.target)) return
  placePicker()
}

/** 下方放不下就往上开；宽度对齐表单区（入口行就是整行宽） */
function placePicker() {
  const anchor = depositRow.value
  if (!anchor) return
  const rect = anchor.getBoundingClientRect()
  const below = window.innerHeight - rect.bottom - 16
  const above = rect.top - 16
  const up = below < 240 && above > below
  const maxHeight = Math.min(320, Math.max(160, up ? above : below))
  pickerStyle.value = {
    position: 'fixed',
    left: `${Math.round(rect.left)}px`,
    width: `${Math.round(rect.width)}px`,
    maxHeight: `${Math.round(maxHeight)}px`,
    // 跟着所属 PrimeVue 弹窗遮罩的动态 z-index 走（同 FbSearchSelect），避免遮罩升过 12000 后被盖在后面
    zIndex: dropdownLayer(anchor),
    ...(up ? { bottom: `${Math.round(window.innerHeight - rect.top + 4)}px` } : { top: `${Math.round(rect.bottom + 4)}px` }),
  }
}

function onOutsideMousedown(event: MouseEvent) {
  const target = event.target as Node | null
  if (target && (pickerPanel.value?.contains(target) || depositRow.value?.contains(target))) return
  closePicker()
}

function depositRemark(deposit: DepositRecord) {
  return deposit.orderNo.trim() ? `定金订单号：${deposit.orderNo.trim()}` : ''
}

function applyDeposit(deposit: DepositRecord) {
  const before = filled.value?.before ?? { ...form.value }
  // 再选一条时先回到带入前，免得上一条的备注、地址残留
  const next: QuickForm = { ...before }
  const keys = new Set<keyof QuickForm>()
  const put = (key: 'name' | 'phone' | 'address', value: string) => {
    if (!value.trim()) return
    next[key] = value.trim()
    keys.add(key)
  }
  put('name', deposit.contact)
  put('phone', deposit.contactPhone)
  put('address', deposit.address)
  const line = depositRemark(deposit)
  if (line && !next.remark.includes(line)) {
    next.remark = next.remark.trim() ? `${next.remark.trim()}；${line}` : line
    keys.add('remark')
  }
  form.value = next
  filled.value = { deposit, before }
  closePicker()
  showErrors.value = false
  flash(keys)
  void nextTick(focusNextMissing)
}

function undoDeposit() {
  if (!filled.value) return
  form.value = { ...filled.value.before }
  resetDepositFill()
  void nextTick(() => nameInput.value?.focus())
}

function flash(keys: Set<keyof QuickForm>) {
  clearTimeout(flashTimer)
  flashKeys.value = keys
  flashTimer = setTimeout(() => { flashKeys.value = new Set() }, 1200)
}

/** 带入后焦点落到第一个还空着的必填项；都齐了就停在「建档」上，回车即可提交 */
function focusNextMissing() {
  if (nameMissing.value) nameInput.value?.focus()
  else if (phoneMissing.value) phoneInput.value?.focus()
  else if (addressMissing.value) addressInput.value?.focus()
  else submitBtn.value?.focus()
}

/** 浮层里：上下选、回车带入、Esc 只收起列表（不关弹窗）。浮层挂在 body 上，回车不会冒泡到表单的提交 */
function onPickerKeydown(event: KeyboardEvent) {
  const count = depositOptions.value.length
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    if (!count) return
    activeIndex.value = (activeIndex.value + (event.key === 'ArrowDown' ? 1 : count - 1)) % count
  } else if (event.key === 'Enter') {
    // 焦点在某一项上时回车就是点它
    if ((event.target as HTMLElement | null)?.tagName === 'BUTTON') return
    event.preventDefault()
    event.stopPropagation()
    const row = depositOptions.value[activeIndex.value]
    if (row) applyDeposit(row)
  } else if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    closePicker()
    depositRow.value?.querySelector('button')?.focus()
  }
}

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

const tip = '点击左下角「更多信息」可以补充更多信息。'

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

/** 回车提交；焦点在按钮（比如「给 TA 新增送货地址」「更多信息」）上时回车就是点它，别抢 */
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

      <!-- 从定金带入：没有待抵扣定金时整块不显示。固定一行高，选前选后弹窗高度不变 -->
      <div v-if="allowDepositFill && deposits.length" ref="depositRow" class="qc-deposit" :class="{ 'is-filled': filled }">
        <template v-if="filled">
          <FluentIcon name="checkmark-circle" :size="14" />
          <span class="qc-source-text">
            已从定金<template v-if="filled.deposit.orderNo"> <b class="tnum">{{ filled.deposit.orderNo }}</b></template>（{{ filled.deposit.contact || '未填联系人' }} · <span class="tnum">¥{{ formatMoney(filled.deposit.depositAmount) }}</span>）带入
          </span>
          <button type="button" class="qc-link" :aria-expanded="pickerOpen" @click="togglePicker">换一条</button>
          <button type="button" class="qc-link" @click="undoDeposit">
            <FluentIcon name="arrow-undo" :size="12" />
            <span>撤销</span>
          </button>
        </template>
        <button v-else type="button" class="qc-link qc-deposit-toggle" :aria-expanded="pickerOpen" @click="togglePicker">
          <FluentIcon name="wallet" :size="14" />
          <span>从定金记录带入（{{ deposits.length }} 条待抵扣）</span>
          <FluentIcon :name="pickerOpen ? 'chevron-up' : 'chevron-down'" :size="12" />
        </button>
      </div>

      <!-- 候选列表：挂到 body 上的浮层，盖在表单上面，不撑高弹窗 -->
      <Teleport to="body">
        <div v-if="pickerOpen" ref="pickerPanel" class="qc-picker" :style="pickerStyle" @keydown="onPickerKeydown">
          <div class="qc-picker-search">
            <FluentIcon name="search" :size="14" />
            <input
              ref="pickerInput" v-model="depositQuery" class="qc-picker-input"
              placeholder="搜联系人 / 电话 / 地址 / 订单号"
            >
          </div>
          <ul v-if="depositOptions.length" class="qc-picker-list" role="listbox">
            <li v-for="(row, index) in depositOptions" :key="row.id" role="option" :aria-selected="index === activeIndex">
              <button
                type="button" class="qc-picker-item" :class="{ on: index === activeIndex }"
                @mouseenter="activeIndex = index" @click="applyDeposit(row)"
              >
                <span class="qc-picker-line">
                  <b>{{ row.contact || '未填联系人' }}</b>
                  <span class="tnum">{{ row.contactPhone }}</span>
                  <span v-if="customerPhones.has(row.contactPhone.trim())" class="qc-tag">已建档</span>
                  <span class="qc-picker-amt tnum">¥{{ formatMoney(row.depositAmount) }}</span>
                </span>
                <span class="qc-picker-sub">
                  {{ [row.address, row.orderNo, row.date].filter(Boolean).join(' · ') }}
                </span>
              </button>
            </li>
          </ul>
          <div v-else class="qc-picker-empty">没有匹配的待抵扣定金</div>
        </div>
      </Teleport>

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
          <input
            ref="nameInput" v-model="form.name" class="qc-input"
            :class="{ 'is-err': showErrors && nameMissing, 'is-flash': flashKeys.has('name') }" maxlength="50"
          >
        </div>
        <div class="qc-field">
          <!-- 定金提示放在标签行右侧，出现 / 消失都不改变弹窗高度 -->
          <div class="qc-label-row">
            <label>电话 <span class="qc-req">*</span></label>
            <span
              v-if="phoneDepositHit" class="qc-hit"
              :title="[phoneDepositHit.contact, phoneDepositHit.address].filter(Boolean).join(' · ')"
            >
              <span class="qc-hit-text">定金：{{ phoneDepositHit.contact || phoneDepositHit.address }}</span>
              <button type="button" class="qc-link" @click="applyDeposit(phoneDepositHit)">带入</button>
            </span>
          </div>
          <input
            ref="phoneInput" v-model="form.phone" class="qc-input tnum"
            :class="{ 'is-err': dup || (showErrors && phoneMissing), 'is-flash': flashKeys.has('phone') }" maxlength="30"
          >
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
            ref="addressInput" v-model="form.address" class="qc-input"
            :class="{ 'is-err': showErrors && addressMissing, 'is-flash': flashKeys.has('address') }"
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
          <input v-model="form.remark" class="qc-input" :class="{ 'is-flash': flashKeys.has('remark') }" maxlength="200">
        </div>
      </div>

      <div class="qc-divider" role="separator"></div>
    </div>

    <template #footer>
      <div class="qc-footer">
        <button type="button" class="qc-btn qc-btn-ghost" @click="openFullProfile">
          <span>更多信息</span>
        </button>
        <span class="qc-footer-gap"></span>
        <button type="button" class="qc-btn qc-btn-sec" @click="emit('close')">取消</button>
        <button ref="submitBtn" type="button" class="qc-btn qc-btn-pri" :disabled="!canSubmit" @click="submit">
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
  display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 4px; padding: 4px;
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
.qc-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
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

/* 从定金带入：入口行固定 32px（链接态 / 来源条同高），选前选后弹窗高度不变 */
.qc-link { display: inline-flex; align-items: center; gap: 4px; }
.qc-deposit {
  height: 32px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  border: 1px solid transparent;
  border-radius: var(--fui-radius-md);
  font-size: var(--fui-fs-sm);
}
.qc-deposit.is-filled {
  padding: 0 10px;
  border-color: var(--fui-brand-border);
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
}
.qc-deposit-toggle { font-weight: 500; }
.qc-source-text {
  flex: 1; min-width: 0;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  color: var(--fui-text-2);
}
.qc-source-text b { font-weight: 600; color: var(--fui-text-1); }

/* 候选浮层挂在 body 上：位置、宽、最大高度由 placePicker 算 */
.qc-picker {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-flyout);
  overflow: hidden;
  /* 拿不到弹窗里的字体，自己声明一次 */
  font-family: var(--fui-font-base);
  font-size: var(--fui-fs-base);
}
.qc-picker-search {
  flex-shrink: 0;
  display: flex; align-items: center; gap: 6px;
  padding: 0 10px;
  border-bottom: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-3);
}
.qc-picker-input {
  flex: 1; min-width: 0; height: 32px;
  border: none; outline: none; background: transparent;
  color: var(--fui-text-1); font: inherit;
}
.qc-picker-list { list-style: none; margin: 0; padding: 4px; min-height: 0; overflow-y: auto; }
.qc-picker-item {
  width: 100%; display: flex; flex-direction: column; gap: 2px;
  padding: 6px 8px;
  border: none; border-radius: var(--fui-radius-sm); background: transparent;
  font: inherit; text-align: left; cursor: pointer;
}
.qc-picker-item.on { background: var(--fui-neutral-hover); }
.qc-picker-line { display: flex; align-items: center; gap: 8px; color: var(--fui-text-1); }
.qc-picker-line b { font-weight: 600; }
.qc-picker-amt { margin-left: auto; color: var(--fui-text-2); }
.qc-picker-sub {
  font-size: var(--fui-fs-xs); color: var(--fui-text-3);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.qc-picker-empty { padding: 12px; font-size: var(--fui-fs-sm); color: var(--fui-text-3); text-align: center; }
.qc-tag {
  padding: 0 6px; border-radius: var(--fui-radius-sm);
  background: var(--fui-neutral-bg-3); color: var(--fui-text-3);
  font-size: var(--fui-fs-xs); line-height: 18px;
}

/* 电话标签行：右侧放定金提示，不占新的一行 */
.qc-label-row { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
.qc-label-row > label { flex-shrink: 0; font-size: var(--fui-fs-sm); font-weight: 500; color: var(--fui-text-3); }
.qc-hit {
  margin-left: auto; min-width: 0;
  display: inline-flex; align-items: baseline; gap: 4px;
  font-size: var(--fui-fs-xs); color: var(--fui-text-3);
}
.qc-hit-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.qc-hit .qc-link { flex-shrink: 0; }
.qc-input.is-flash { animation: qc-flash 1.2s ease-out; }
@keyframes qc-flash { from { background: var(--fui-brand-subtle); } to { background: var(--fui-neutral-bg-1); } }

.qc-spin { animation: qc-spin 1s linear infinite; }
@keyframes qc-spin { to { transform: rotate(360deg); } }
.tnum { font-variant-numeric: tabular-nums; }
</style>
