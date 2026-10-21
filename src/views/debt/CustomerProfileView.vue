<script setup lang="ts">
/**
 * 详细建档页 /debt/customer-profile/:id?——全系统两个新建客户入口里的「页面」那个
 * （另一个是 QuickCustomerDialog 快速建档弹窗）。
 *
 * 一个页面三件事：
 * · 新建客户（不带 id）：客户资料 + 可选的首个送货地址，一次建好（后端一个事务）；
 * · 编辑老客户（带 id）：改名称 / 电话 / 类型 / 销售价位 / 备注，设置活跃状态；
 * · 给老客户新增、修改送货地址。顶部的客户选择器可以直接换一位老客户。
 *
 * 资料和地址**各自保存**：改一个地址不会连带客户资料一起提交，以后加字段也是各加各的区块。
 * 电话必填且不能与别的客户重复（同一个客户多个档案，欠款总额就查不准了），重复时给出「去那位客户」的出口。
 * 备注：客户备注在资料里，地址备注在各自的地址上。
 * URL：?add=1 打开页面就展开「新增地址」；?edit=<ledgerId> 直接展开那个地址的编辑。
 */
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Button from 'primevue/button'
import ToggleSwitch from 'primevue/toggleswitch'
import FbSearchSelect from '../../components/frappe/FbSearchSelect.vue'
import {
  createCustomerWithLedger,
  createLedger,
  getCustomers,
  getLedgersByCustomer,
  setCustomerActive,
  updateCustomer,
  updateLedger,
} from '../../services/debtService'
import { getPriceTiers } from '../../services/pricingService'
import { useAppToast } from '../../composables/useAppToast'
import { useDataSyncRefresh } from '../../composables/useDataSyncRefresh'
import { formatMoney } from '../../utils/money'
import type { Customer, CustomerType, Ledger, PriceTier } from '../../types'
import type { IconName } from '../../components/common/icons'

const route = useRoute()
const router = useRouter()
const appToast = useAppToast()

const customerId = computed(() => Number(route.params.id) || 0)
const isNew = computed(() => customerId.value === 0)

const customers = ref<Customer[]>([])
const customer = ref<Customer | null>(null)
const ledgers = ref<Ledger[]>([])
const priceTiers = ref<PriceTier[]>([])
const loading = ref(false)
const notFound = ref(false)

const TYPES: Array<{ value: CustomerType; label: string; icon: IconName; hint: string }> = [
  { value: 'RETAIL', label: '零售客户', icon: 'bag', hint: '零售客户，涉及补退货短期无法结清欠款的客户' },
  { value: 'INDIVIDUAL', label: '个人客户', icon: 'person', hint: '包工头/项目经理等个体复购客户' },
  { value: 'COMPANY', label: '公司客户', icon: 'building', hint: '装饰公司客户' },
]
const typeHint = computed(() => TYPES.find(t => t.value === profile.type)?.hint ?? '')

/* ── 客户资料 ── */
const profile = reactive({ type: 'RETAIL' as CustomerType, name: '', phone: '', priceTier: '', remark: '' })
/** 新建模式下可选的首个送货地址 */
const firstAddress = reactive({ enabled: true, address: '', recipient: '', recipientPhone: '', remark: '' })
const savingProfile = ref(false)
const showProfileErrors = ref(false)

function fillProfile(source: Customer | null) {
  profile.type = source?.type ?? 'RETAIL'
  profile.name = source?.name ?? ''
  profile.phone = source?.phone ?? ''
  profile.priceTier = source?.priceTier ?? ''
  profile.remark = source?.remark ?? ''
}

/** 电话已属于别的客户（边输边提示；后端提交时还会再查一次） */
const phoneDup = computed(() => {
  const phone = profile.phone.trim()
  if (!phone) return null
  return customers.value.find(c => c.phone.trim() === phone && c.id !== customerId.value) ?? null
})
const nameMissing = computed(() => !profile.name.trim())
const phoneMissing = computed(() => !profile.phone.trim())
const firstAddressMissing = computed(() => isNew.value && firstAddress.enabled && !firstAddress.address.trim())
const canSaveProfile = computed(() =>
  !savingProfile.value && !nameMissing.value && !phoneMissing.value && !phoneDup.value && !firstAddressMissing.value)

async function saveProfile() {
  showProfileErrors.value = true
  if (!canSaveProfile.value) return
  savingProfile.value = true
  try {
    if (isNew.value) {
      const withAddress = firstAddress.enabled && firstAddress.address.trim()
      const result = await createCustomerWithLedger({
        type: profile.type,
        name: profile.name.trim(),
        phone: profile.phone.trim(),
        priceTier: profile.priceTier,
        remark: profile.remark.trim(),
        ...(withAddress
          ? {
              address: firstAddress.address.trim(),
              recipient: firstAddress.recipient.trim() || profile.name.trim(),
              recipientPhone: firstAddress.recipientPhone.trim() || profile.phone.trim(),
              ledgerRemark: firstAddress.remark.trim(),
            }
          : {}),
      })
      appToast.success('已建档', withAddress ? `${result.customer.name} · ${result.ledger?.address}` : result.customer.name)
      // 建完留在详细页（后面还可以接着加地址）
      await router.replace(`/debt/customer-profile/${result.customer.id}`)
      return
    }
    const updated = await updateCustomer(customerId.value, {
      type: profile.type,
      name: profile.name.trim(),
      phone: profile.phone.trim(),
      remark: profile.remark.trim(),
      priceTier: profile.priceTier,
    })
    appToast.success('已保存客户资料', updated.name)
    await load(true)
  } catch (error) {
    appToast.error('保存失败', error)
  } finally {
    savingProfile.value = false
  }
}

const profileDirty = computed(() => {
  const c = customer.value
  if (!c) return false
  return profile.type !== c.type || profile.name.trim() !== c.name || profile.phone.trim() !== c.phone
    || profile.priceTier !== (c.priceTier ?? '') || profile.remark.trim() !== c.remark
})

/* ── 活跃状态 ── */
const settingActive = ref(false)
async function toggleActive(next: boolean) {
  if (!customer.value || settingActive.value) return
  settingActive.value = true
  try {
    const updated = await setCustomerActive(customer.value.id, next)
    appToast.success(next ? '已恢复活跃客户' : '已设为不活跃客户', updated.name)
    await load(true)
  } catch (error) {
    appToast.error('操作失败', error)
  } finally {
    settingActive.value = false
  }
}

/* ── 送货地址 ── */
const editor = ref<{ id: number | null } | null>(null)
const addressForm = reactive({ address: '', recipient: '', recipientPhone: '', remark: '' })
const savingAddress = ref(false)
const showAddressErrors = ref(false)
const pageRef = ref<HTMLElement | null>(null)
/** 展开的地址编辑器里的第一个输入框（新增和行内编辑不会同时存在） */
function focusEditor() {
  void nextTick(() => pageRef.value?.querySelector<HTMLInputElement>('.cp-editor input')?.focus())
}

function openAddressEditor(ledger: Ledger | null) {
  editor.value = { id: ledger?.id ?? null }
  addressForm.address = ledger?.address ?? ''
  addressForm.recipient = ledger?.recipient ?? ''
  addressForm.recipientPhone = ledger?.recipientPhone ?? ''
  addressForm.remark = ledger?.remark ?? ''
  showAddressErrors.value = false
  focusEditor()
}

function closeAddressEditor() {
  editor.value = null
}

async function saveAddress() {
  showAddressErrors.value = true
  if (!editor.value || savingAddress.value || !customer.value) return
  if (!addressForm.address.trim()) {
    focusEditor()
    return
  }
  savingAddress.value = true
  const dto = {
    customerId: customer.value.id,
    address: addressForm.address.trim(),
    recipient: addressForm.recipient.trim(),
    recipientPhone: addressForm.recipientPhone.trim(),
    remark: addressForm.remark.trim(),
  }
  try {
    const saved = editor.value.id ? await updateLedger(editor.value.id, dto) : await createLedger(dto)
    appToast.success(editor.value.id ? '送货地址已更新' : '已新增送货地址', saved.address)
    editor.value = null
    await load(true)
  } catch (error) {
    appToast.error('保存地址失败', error)
  } finally {
    savingAddress.value = false
  }
}

/* ── 载入 ── */
async function load(keepForm = false) {
  loading.value = !keepForm
  notFound.value = false
  try {
    const [customerList, tierList] = await Promise.all([getCustomers({ includeInactive: true }), getPriceTiers()])
    customers.value = customerList
    priceTiers.value = tierList
    if (isNew.value) {
      customer.value = null
      ledgers.value = []
      if (!keepForm) {
        fillProfile(null)
        Object.assign(firstAddress, { enabled: true, address: '', recipient: '', recipientPhone: '', remark: '' })
        showProfileErrors.value = false
      }
      return
    }
    customer.value = customerList.find(c => c.id === customerId.value) ?? null
    if (!customer.value) {
      notFound.value = true
      return
    }
    ledgers.value = await getLedgersByCustomer(customerId.value)
    fillProfile(customer.value)
  } finally {
    loading.value = false
  }
}

/** 换一位老客户 / 回到新建 */
function pickCustomer(value: unknown) {
  const id = Number(value) || 0
  void router.push(id ? `/debt/customer-profile/${id}` : '/debt/customer-profile')
}

function applyQuery() {
  if (isNew.value || !customer.value) return
  const edit = Number(route.query.edit) || 0
  if (edit) {
    const target = ledgers.value.find(l => l.id === edit)
    if (target) openAddressEditor(target)
  } else if (route.query.add === '1') {
    openAddressEditor(null)
  }
}

const customerOptions = computed(() => customers.value.map(c => ({
  label: c.name,
  value: c.id,
  subtext: [typeLabel(c.type), c.phone, `${c.activeLedgers} 个送货地址`].filter(Boolean).join(' · '),
})))

function typeLabel(type: CustomerType) {
  return TYPES.find(t => t.value === type)?.label.replace('客户', '') ?? ''
}

function yuan(value: number) {
  return `${value < 0 ? '−' : ''}¥${formatMoney(Math.abs(value))}`
}

/**
 * 从哪个页面跳进来就回哪个页面（客户档案、销售单、地址账本……），页头文字也用来源页的标题。
 * 进来时记一次：页内换客户 / 建档后换地址不会改掉它；来源是本页自己或没有来源（直接打开）就回客户档案。
 */
const FALLBACK_ORIGIN = '/debt/customer'
const origin = (() => {
  const from = router.options.history.state.back
  if (typeof from !== 'string' || from.startsWith('/debt/customer-profile')) return null
  const resolved = router.resolve(from)
  const title = resolved.meta.title
  return resolved.matched.length && typeof title === 'string' ? { path: from, title } : null
})()
const originTitle = origin?.title ?? '客户档案'

function back() {
  void router.push(origin?.path ?? FALLBACK_ORIGIN)
}

watch(customerId, async () => {
  editor.value = null
  await load()
  applyQuery()
})
onMounted(async () => {
  await load()
  applyQuery()
})
useDataSyncRefresh(['debt-customers', 'debt-ledgers'], async () => {
  // 正在改资料 / 地址时别刷：会把用户填了一半的内容冲掉
  if (!profileDirty.value && !editor.value) await load(true)
})
</script>

<template>
  <div ref="pageRef" class="cp-page" role="main" aria-label="详细建档">
    <div class="cp-wrap">
      <!-- ── 页头：标题 + 选客户 + 保存（ERPNext 风格：保存在页头右上） ── -->
      <header class="cp-bar">
        <button type="button" class="cp-back" :title="`返回${originTitle}`" :aria-label="`返回${originTitle}`" @click="back">
          <FluentIcon name="chevron-left" :size="16" />
          <span>返回<span class="cp-back-to">{{ originTitle }}</span></span>
        </button>
        <div class="cp-heading">
          <h1>
            <span v-if="customer" class="cp-badge" :class="customer.status === 'ACTIVE' ? 'is-on' : 'is-off'">
              {{ customer.status === 'ACTIVE' ? '活跃' : '不活跃' }}
            </span>
            <span v-if="!isNew && profileDirty" class="cp-badge is-dirty">未保存</span>
          </h1>
        </div>
        <Button v-if="!isNew" size="small" severity="secondary" outlined @click="pickCustomer(0)">新建客户</Button>
        <Button v-if="!loading && !notFound" size="small" :disabled="!canSaveProfile || (!isNew && !profileDirty)" @click="saveProfile">
          <FluentIcon :name="savingProfile ? 'sync' : 'checkmark'" :size="14" :class="{ 'cp-spin': savingProfile }" />
          <span>{{ isNew ? '建档' : '保存' }}</span>
        </Button>
      </header>

      <!-- 选老客户：独占一行，客户名 / 类型 / 电话 / 地址数才显示得下 -->
      <div class="cp-picker">
        <label>选择已有客户</label>
        <FbSearchSelect
          :model-value="customerId || null" :options="customerOptions" :allow-custom="false"
          placeholder="搜索客户姓名或电话，切换到这位客户…" search-placeholder="输入客户名或电话…"
          @update:model-value="pickCustomer"
        />
      </div>

      <div v-if="loading" class="cp-state"><FluentIcon name="sync" :size="22" class="cp-spin" /><span>正在载入…</span></div>
      <div v-else-if="notFound" class="cp-state">
        <strong>没有找到这个客户</strong>
        <Button size="small" severity="secondary" outlined @click="back">返回{{ originTitle }}</Button>
      </div>

      <template v-else>
        <!-- ── 客户资料 ── -->
        <section class="cp-section">
          <h2>客户资料</h2>
          <div class="cp-grid">
            <div class="cp-field cp-span">
              <label>客户类型</label>
              <div class="cp-seg" role="radiogroup" aria-label="客户类型">
                <button
                  v-for="t in TYPES" :key="t.value" type="button" role="radio"
                  :class="{ on: profile.type === t.value }" :aria-checked="profile.type === t.value"
                  @click="profile.type = t.value"
                >
                  <FluentIcon :name="t.icon" :size="14" />
                  <span>{{ t.label }}</span>
                </button>
              </div>
              <span v-if="typeHint" class="cp-hint">{{ typeHint }}</span>
            </div>

            <div class="cp-field">
              <label>客户姓名（称呼） <span class="cp-req">*</span></label>
              <input v-model="profile.name" class="cp-input" :class="{ 'is-err': showProfileErrors && nameMissing }" maxlength="50">
            </div>
            <div class="cp-field">
              <label>电话 <span class="cp-req">*</span></label>
              <input v-model="profile.phone" class="cp-input tnum" :class="{ 'is-err': phoneDup || (showProfileErrors && phoneMissing) }" maxlength="30">
            </div>
            <div v-if="phoneDup" class="cp-warn cp-span">
              <FluentIcon name="warning" :size="14" />
              <span>电话已属于客户「<b>{{ phoneDup.name }}</b>」，不能重复建档。</span>
              <button type="button" class="cp-link" @click="pickCustomer(phoneDup.id)">去「{{ phoneDup.name }}」，给 TA 新增送货地址</button>
            </div>

            <div class="cp-field">
              <label>销售价位</label>
              <select v-model="profile.priceTier" class="cp-input">
                <option value="">未指定 · 开单取最近成交价</option>
                <option v-for="tier in priceTiers" :key="tier.code" :value="tier.code">{{ tier.label }}（{{ tier.code }}）</option>
              </select>
              <span class="cp-hint">指定后开销售单默认取这一档的价；该档没维护价的商品落回最近成交价。</span>
            </div>
            <div class="cp-field">
              <label>客户备注</label>
              <textarea v-model="profile.remark" class="cp-input cp-textarea" rows="2" maxlength="500" />
            </div>
          </div>
        </section>

        <!-- ── 新建：可选的首个送货地址 ── -->
        <section v-if="isNew" class="cp-section">
          <h2>新的送货地址</h2>
          <label class="cp-check">
            <input v-model="firstAddress.enabled" type="checkbox">
            <span>创建新的送货地址</span>
          </label>
          <div v-if="firstAddress.enabled" class="cp-grid">
            <div class="cp-field cp-span">
              <label>送货地址 <span class="cp-req">*</span></label>
              <input v-model="firstAddress.address" class="cp-input" :class="{ 'is-err': showProfileErrors && firstAddressMissing }" maxlength="100">
            </div>
            <div class="cp-field">
              <label>收货人</label>
              <input v-model="firstAddress.recipient" class="cp-input" maxlength="50" placeholder="">
            </div>
            <div class="cp-field">
              <label>收货人电话</label>
              <input v-model="firstAddress.recipientPhone" class="cp-input tnum" maxlength="30" placeholder="">
            </div>
            <div class="cp-field cp-span">
              <label>地址备注</label>
              <input v-model="firstAddress.remark" class="cp-input" maxlength="200" placeholder="">
            </div>
          </div>
        </section>

        <!-- ── 编辑：活跃状态 ── -->
        <section v-else-if="customer" class="cp-section">
          <h2>状态</h2>
          <div class="cp-active">
            <ToggleSwitch
              :model-value="customer.status === 'ACTIVE'" :disabled="settingActive"
              @update:model-value="toggleActive"
            />
            <div>
              <b>{{ customer.status === 'ACTIVE' ? '活跃客户' : '不活跃客户' }}</b>
              <span class="cp-hint">不活跃的客户默认不出现在客户列表里，历史账目不受影响。</span>
            </div>
          </div>
        </section>

        <!-- ── 送货地址（老客户） ── -->
        <section v-if="!isNew && customer" class="cp-section">
          <div class="cp-section-head">
            <h2>送货地址 <span class="cp-count">{{ ledgers.length }}</span></h2>
            <Button size="small" severity="secondary" outlined :disabled="!!editor" @click="openAddressEditor(null)">
              <FluentIcon name="add" :size="14" />
              <span>新增地址</span>
            </Button>
          </div>

          <div v-if="editor && editor.id === null" class="cp-editor">
            <div class="cp-editor-title">新增送货地址</div>
            <div class="cp-grid">
              <div class="cp-field cp-span">
                <label>送货地址 <span class="cp-req">*</span></label>
                <input v-model="addressForm.address" class="cp-input" :class="{ 'is-err': showAddressErrors && !addressForm.address.trim() }" maxlength="100" @keydown.enter.prevent="saveAddress">
              </div>
              <div class="cp-field"><label>收货人</label><input v-model="addressForm.recipient" class="cp-input" maxlength="50" @keydown.enter.prevent="saveAddress"></div>
              <div class="cp-field"><label>收货人电话</label><input v-model="addressForm.recipientPhone" class="cp-input tnum" maxlength="30" @keydown.enter.prevent="saveAddress"></div>
              <div class="cp-field cp-span"><label>地址备注</label><input v-model="addressForm.remark" class="cp-input" maxlength="200" placeholder="选填：账期约定、送货时间要求等" @keydown.enter.prevent="saveAddress"></div>
            </div>
            <div class="cp-editor-foot">
              <Button size="small" severity="secondary" outlined @click="closeAddressEditor">取消</Button>
              <Button size="small" :disabled="savingAddress" @click="saveAddress">保存地址</Button>
            </div>
          </div>

          <div v-if="!ledgers.length && !editor" class="cp-empty">
            还没有送货地址。
            <button type="button" class="cp-link" @click="openAddressEditor(null)">立即添加首个送货地址</button>
          </div>

          <ul class="cp-ledgers">
            <li v-for="l in ledgers" :key="l.id" :class="{ 'is-archived': l.status === 'ARCHIVED' }">
              <div v-if="editor && editor.id === l.id" class="cp-editor">
                <div class="cp-editor-title">修改送货地址</div>
                <div class="cp-grid">
                  <div class="cp-field cp-span">
                    <label>送货地址 <span class="cp-req">*</span></label>
                    <input v-model="addressForm.address" class="cp-input" :class="{ 'is-err': showAddressErrors && !addressForm.address.trim() }" maxlength="100" @keydown.enter.prevent="saveAddress">
                  </div>
                  <div class="cp-field"><label>收货人</label><input v-model="addressForm.recipient" class="cp-input" maxlength="50" @keydown.enter.prevent="saveAddress"></div>
                  <div class="cp-field"><label>收货人电话</label><input v-model="addressForm.recipientPhone" class="cp-input tnum" maxlength="30" @keydown.enter.prevent="saveAddress"></div>
                  <div class="cp-field cp-span"><label>地址备注</label><input v-model="addressForm.remark" class="cp-input" maxlength="200" @keydown.enter.prevent="saveAddress"></div>
                </div>
                <div class="cp-editor-foot">
                  <Button size="small" severity="secondary" outlined @click="closeAddressEditor">取消</Button>
                  <Button size="small" :disabled="savingAddress" @click="saveAddress">保存修改</Button>
                </div>
              </div>
              <template v-else>
                <div class="cp-ledger-main">
                  <div class="cp-ledger-addr">
                    {{ l.address }}
                    <span v-if="l.status === 'ARCHIVED'" class="cp-badge">已归档</span>
                  </div>
                  <div class="cp-ledger-sub">
                    <span v-if="l.recipient">{{ l.recipient }}</span>
                    <span v-if="l.recipientPhone" class="tnum">{{ l.recipientPhone }}</span>
                    <span v-if="l.remark" class="cp-ledger-remark" :title="l.remark">{{ l.remark }}</span>
                  </div>
                </div>
                <div class="cp-ledger-side">
                  <span class="cp-ledger-debt tnum" :class="{ 'is-debt': l.total > 0 }">{{ yuan(l.total) }}</span>
                  <span class="cp-ledger-actions">
                    <button type="button" class="cp-link" :disabled="!!editor" @click="openAddressEditor(l)">编辑</button>
                    <button type="button" class="cp-link" @click="router.push(`/debt/ledger?focus=${l.id}`)">账本 →</button>
                  </span>
                </div>
              </template>
            </li>
          </ul>
        </section>
      </template>
    </div>
  </div>
</template>

<style scoped>
/* ERPNext 风格表单：内容居中、限宽，不做卡片；各组（section）之间用分割线隔开，
   控件样式与快速建档弹窗一致（白底细边框，聚焦变色）。 */
.cp-page { height: 100%; overflow: auto; padding: 0 0 48px; color: var(--fui-text-1); }
/* 分割线贯穿整个页面宽度，内容仍居中限宽：每一段自己撑满，用左右留白把内容收到 860px */
.cp-wrap { --cp-gutter: max(20px, calc((100% - 860px) / 2)); }
.cp-bar, .cp-picker, .cp-state, .cp-section { padding-left: var(--cp-gutter); padding-right: var(--cp-gutter); }

/* 页头 */
.cp-bar { display: flex; align-items: center; gap: 10px; padding-top: 16px; padding-bottom: 12px; border-bottom: 1px solid var(--fui-stroke-2); }
.cp-back {
  height: 28px; padding: 0 10px 0 6px; display: inline-flex; align-items: center; justify-content: center; gap: 4px; flex: none;
  border: none; border-radius: var(--fui-radius-md); background: transparent; color: var(--fui-text-2);
  font: inherit; font-size: var(--fui-fs-sm); white-space: nowrap; cursor: pointer;
}
.cp-back:hover { background: var(--fui-neutral-hover); }
.cp-back-to { color: var(--fui-brand); }
.cp-heading { min-width: 0; flex: 1; }
.cp-heading h1 { display: flex; align-items: center; gap: 8px; margin: 0; font-size: var(--fui-fs-xl); font-weight: 600; line-height: 28px; }
.cp-picker { display: flex; flex-direction: column; gap: 6px; padding-top: 16px; padding-bottom: 16px; }
.cp-picker > label { font-size: var(--fui-fs-sm); font-weight: 500; color: var(--fui-text-3); }
.cp-badge {
  padding: 0 8px; border-radius: var(--fui-radius-full); background: var(--fui-neutral-bg-3);
  font-size: var(--fui-fs-xs); font-weight: 500; line-height: 20px; color: var(--fui-text-2);
}
.cp-badge.is-on { background: var(--fui-success-bg); color: var(--fui-success-fg); }
.cp-badge.is-off { background: var(--fui-neutral-bg-3); color: var(--fui-text-3); }
.cp-badge.is-dirty { background: var(--fui-warning-bg); color: var(--fui-warning-fg); }

.cp-state { display: flex; flex-direction: column; align-items: center; gap: 10px; padding-top: 48px; padding-bottom: 48px; color: var(--fui-text-3); }
.cp-spin { animation: cp-spin 1s linear infinite; }
@keyframes cp-spin { to { transform: rotate(360deg); } }

/* 分组：用分割线，不用卡片 */
.cp-section { display: flex; flex-direction: column; gap: 12px; padding-top: 24px; padding-bottom: 24px; border-top: 1px solid var(--fui-stroke-2); }
.cp-section h2 { margin: 0; font-size: var(--fui-fs-md); font-weight: 600; }
.cp-section-head { display: flex; align-items: center; justify-content: space-between; }
.cp-count { margin-left: 4px; font-size: var(--fui-fs-sm); font-weight: 500; color: var(--fui-text-3); }

/* 控件两列栅格 */
.cp-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px 32px; }
.cp-span { grid-column: 1 / -1; }
.cp-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.cp-field > label { font-size: var(--fui-fs-sm); font-weight: 500; color: var(--fui-text-3); }
.cp-req { color: var(--fui-danger-fg); }
.cp-hint { font-size: var(--fui-fs-sm); line-height: 1.5; color: var(--fui-text-3); }
.cp-input {
  height: 32px; padding: 0 10px; width: 100%; box-sizing: border-box;
  border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-1); font: inherit; font-size: var(--fui-fs-base); outline: none;
}
.cp-input:focus { border-color: var(--fui-stroke-focus-1); }
.cp-input.is-err { border-color: var(--fui-danger-fg); }
.cp-input.tnum { font-family: var(--fui-font-number); }
.cp-textarea { height: auto; padding: 6px 10px; resize: vertical; line-height: 1.5; }

.cp-seg { display: inline-grid; grid-template-columns: repeat(3, 110px); gap: 4px; padding: 4px; border-radius: var(--fui-radius-md); background: var(--fui-neutral-bg-3); align-self: flex-start; }
.cp-seg button {
  height: 28px; display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  border: none; border-radius: var(--fui-radius-sm); background: transparent;
  color: var(--fui-text-2); font: inherit; font-size: var(--fui-fs-sm); cursor: pointer;
}
.cp-seg button:hover:not(.on) { background: var(--fui-neutral-hover); }
.cp-seg button.on { background: var(--fui-neutral-bg-1); color: var(--fui-brand); font-weight: 600; box-shadow: var(--fui-shadow-card, 0 1px 2px rgba(0, 0, 0, 0.08)); }

.cp-warn {
  display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; padding: 8px 10px;
  border-radius: var(--fui-radius-md); background: var(--fui-warning-bg); color: var(--fui-warning-fg); font-size: var(--fui-fs-sm); line-height: 1.6;
}
.cp-link { padding: 0; border: none; background: transparent; color: var(--fui-brand); font: inherit; font-size: var(--fui-fs-sm); font-weight: 500; cursor: pointer; }
.cp-link:hover:not(:disabled) { text-decoration: underline; }
.cp-link:disabled { color: var(--fui-text-disabled); cursor: not-allowed; }

.cp-check { display: flex; align-items: center; gap: 8px; font-size: var(--fui-fs-base); cursor: pointer; }
.cp-active { display: flex; align-items: flex-start; gap: 12px; font-size: var(--fui-fs-base); }
.cp-active > div { display: flex; flex-direction: column; gap: 2px; }

/* 地址列表：行与行之间一条细线 */
.cp-empty { padding: 8px 0; font-size: var(--fui-fs-base); color: var(--fui-text-3); }
.cp-ledgers { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; }
.cp-ledgers > li { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 0; border-top: 1px solid var(--fui-stroke-subtle); }
.cp-ledgers > li:first-child { border-top: none; }
.cp-ledgers > li.is-archived .cp-ledger-addr { color: var(--fui-text-3); }
.cp-ledger-main { min-width: 0; flex: 1; }
.cp-ledger-addr { display: flex; align-items: center; gap: 8px; font-size: var(--fui-fs-base); font-weight: 600; }
.cp-ledger-sub { display: flex; flex-wrap: wrap; gap: 2px 12px; margin-top: 2px; font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.cp-ledger-remark { max-width: 320px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cp-ledger-side { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; flex: none; }
.cp-ledger-debt { font-size: var(--fui-fs-base); font-weight: 600; color: var(--fui-text-2); }
.cp-ledger-debt.is-debt { color: var(--fui-danger-fg); }
.cp-ledger-actions { display: flex; gap: 12px; }

/* 行内编辑器：同样不加底色，用上下分割线与列表隔开 */
.cp-editor { display: flex; flex-direction: column; gap: 12px; width: 100%; padding: 12px 0; border-top: 1px dashed var(--fui-stroke-2); border-bottom: 1px dashed var(--fui-stroke-2); }
.cp-editor-title { font-size: var(--fui-fs-sm); font-weight: 600; }
.cp-editor-foot { display: flex; justify-content: flex-end; gap: 8px; }
.tnum { font-variant-numeric: tabular-nums; }

@media (max-width: 760px) {
  .cp-grid { grid-template-columns: minmax(0, 1fr); }
  .cp-bar { flex-wrap: wrap; }
}
</style>
