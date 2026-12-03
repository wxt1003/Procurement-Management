<script setup lang="ts">
/**
 * 销售单据页 /sales-orders/:id（id = new 为新建出库单）。原型见 specs/002-inventory/prototypes/sales-v3.html。
 *
 * 一个页面看三种单据：出库单（草稿可编辑）、退货单、红冲单。
 * **过账和「记 / 冲减欠款」只在这里发生**——列表不放快捷过账：过账前人得先看一眼单据内容。
 * 退货页「保存并打印 / 仅过账不打印」也是跳到这里带 ?post=1（要打印再带 &print=1），由这里走同一套过账确认。
 * 打印（M5）：过账成功后打印；已过账的单页头有「打印」可补打。版式见 SalesPrintSheet。
 *
 * 欠款**人工确认，不自动写账**：出库和欠款是两件事，赊销要记、现结不记，只有人知道是哪种。
 * 收银台只分「已付款 / 未付款」；过账后不再弹「记欠款」，未付款的单由用户到本页查看态的
 * 「地址账本欠款」卡片里自己记（出库记正数、退货冲减记负数——方向相反，不能共用一个弹窗，
 * 共用过一次的结果是退货反而给客户加了欠款，生产库 debt_transactions #447）。
 * 走地址账本的常规接口，不碰每日流水。
 *
 * 散客（零散购买、现场结清）：客户下拉的第一项就是「散客」（SalesPartySelect）。散客不建档，
 * 单据挂系统内置的「散客」地址账本；收银台和普通单一样默认「未付款」，但散客必须收款：
 * 未付款可以存草稿；过账时还是未付款会被拦下并提示，由用户自己到收银台点「已付款」、选付款方式和实收金额（后端过账时也拦）。
 * 发现是常客时切回「客户开单」选客户，或点「新建客户」现场建档。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router'
import Button from 'primevue/button'
import SplitButton from 'primevue/splitbutton'
import SalesStatusDot from '../components/sales/SalesStatusDot.vue'
import SalesDebtBadge from '../components/sales/SalesDebtBadge.vue'
import SalesDocTimeline from '../components/sales/SalesDocTimeline.vue'
import SalesDebtCard from '../components/sales/SalesDebtCard.vue'
import SalesLedgerSelect from '../components/sales/SalesLedgerSelect.vue'
import SalesOrderItemsEditor from '../components/sales/SalesOrderItemsEditor.vue'
import SalesFeeEditor from '../components/sales/SalesFeeEditor.vue'
import SalesCashierCard from '../components/sales/SalesCashierCard.vue'
import SalesWalkInTag from '../components/sales/SalesWalkInTag.vue'
import SalesPartySelect from '../components/sales/SalesPartySelect.vue'
import SalesMoreInfoForm from '../components/sales/SalesMoreInfoForm.vue'
import QuickCustomerDialog from '../components/customer/QuickCustomerDialog.vue'
import ReversalConfirmModal from '../components/common/ReversalConfirmModal.vue'
import SalesPrintSheet from '../components/print/SalesPrintSheet.vue'
import DotMatrixSheet from '../components/print/DotMatrixSheet.vue'
import PrintModeDialog from '../components/print/PrintModeDialog.vue'
import { canPrintSilently, loadPrintChoice, savePrintChoice, useDotMatrixPrint, type PrintChoice } from '../composables/useDotMatrixPrint'
import type { DotMatrixKind } from '../domain/dotMatrixLayout'
import { useDocPrint } from '../composables/useDocPrint'
import {
  batchShortages, conversionRowOf, draftFromItem, feeDraftFrom, feeErrors, feeTotalCents, lineCents, locationShortLines,
  toFeeDtos, toItemDto, type SalesDraftItem, type SalesFeeDraft,
} from '../components/sales/salesDraft'
import { useSalesConversion } from '../composables/useSalesConversion'
import {
  createSalesOrder,
  createSalesReturn,
  deleteSalesOrder,
  getSalesLedger,
  getSalesOrder,
  getWalkInLedger,
  markSalesOrderPaid,
  postSalesOrder,
  previewSalesReversal,
  reverseSalesOrder,
  searchSalesLedgers,
  updateSalesOrder,
  updateSalesOrderMoreInfo,
  voidSalesOrder,
} from '../services/salesService'
import { getAttendanceEmployees } from '../services/attendanceService'
import { getAuthUser } from '../services/authSession'
import { emptyMoreInfo, filledMoreInfoCount, moreInfoOf, sameMoreInfo, toMoreInfoDto, type MoreInfoKind } from '../domain/salesMoreInfo'
import { createDebtTransaction, getCustomers, getLedgersByCustomer } from '../services/debtService'
import { getStockNegativePolicy } from '../services/stockService'
import { getPaymentMethods } from '../services/settingsService'
import { usePermissions } from '../composables/usePermissions'
import { useCurrentWarehouse, useWarehouseSwitchGuard } from '../composables/useCurrentWarehouse'
import { useAppToast } from '../composables/useAppToast'
import { useSalesConfirm } from '../composables/useSalesConfirm'
import { SALES_DOC_LABEL, paidSum, payStatusView } from '../domain/salesPresentation'
import { launchFireworks } from '../utils/fireworks'
import { formatMoney, rmbUpper } from '../utils/money'
import { todayIso } from '../utils/date'
import type {
  AttendanceEmployee,
  Customer,
  Ledger,
  SalesCashierValue,
  SalesOrderFee,
  SalesOrder,
  SalesLedgerOption,
  SalesReversalPreview,
  StockNegativePolicy,
} from '../types'
import { useColorLabel } from '../composables/useColorLabel'
import LegacyMatchButton from '../components/legacy/LegacyMatchButton.vue'

const { colorLabel } = useColorLabel()

/* 查看态明细的换算（数量后面图标的悬停提示）：key = 明细行 id；没有换算资料的行是 null，不显示图标 */
const { conversionOf, conversionTip, totalWeightView } = useSalesConversion()
const itemConversions = computed(() => new Map(
  (order.value?.items ?? []).map(item => [item.id, conversionOf(conversionRowOf(item))]),
))
/** 左下角统计区的总重量：编辑态按界面上的明细算（改数量跟着变），查看态按单据明细算 */
const draftWeight = computed(() => totalWeightView(items.value.map(conversionRowOf)))
const orderWeight = computed(() => totalWeightView((order.value?.items ?? []).map(conversionRowOf)))

const route = useRoute()
const router = useRouter()
const appToast = useAppToast()
const { ask, askDiscard } = useSalesConfirm()
const { canCreateOutbound, has } = usePermissions()
const canReverse = computed(() => has('stock.reverse'))
/**
 * 只能红冲当天过账的单（后端同样拦）：红冲会删掉它的收款流水，删往日的流水会让那天的余额对不上真实结余。
 * 收款流水记在往日的也不行。不能红冲时返回原因，按钮置灰并提示开退货单
 */
const reverseBlockReason = computed(() => {
  const target = order.value
  if (!target) return ''
  const today = todayIso()
  if (target.postedAt.slice(0, 10) !== today) return '只能红冲当天过账的单，这张单不是今天过账的；需要退回请开退货单'
  // 收款流水记在登记当天（paidAt），不看付款日期
  const entryDate = target.paymentMethod ? target.paidAt.slice(0, 10) : ''
  if (entryDate && entryDate !== today) {
    return `这张单的${target.docType === 'RETURN' ? '退款' : '收款'}记在 ${entryDate} 的每日流水里，不能红冲；需要退回请开退货单`
  }
  return ''
})
const { warehouses, currentWarehouseId, ensureCurrentWarehouse } = useCurrentWarehouse()

const order = ref<SalesOrder | null>(null)
const loading = ref(false)
const saving = ref(false)
const busy = ref(false)

const customers = ref<Customer[]>([])
/** 选中的送货地址。地址账本有几百上千个，不整表加载：下拉里边搜边取，这里只留选中的这一个 */
const selectedLedger = ref<SalesLedgerOption | null>(null)
const ledgerSelectRef = ref<InstanceType<typeof SalesLedgerSelect> | null>(null)
const walkInPhoneRef = ref<HTMLInputElement | null>(null)
/** 客户、负库存策略、付款方式这些只在进页面时取一次 */
let bootstrapped = false
/** 系统内置的「散客」地址账本。取不到（接口失败）就不显示散客开关 */
const walkInLedger = ref<SalesLedgerOption | null>(null)
const policy = ref<StockNegativePolicy>('WARN')
/** 系统设置里的付款方式，收银台用 */
const paymentMethods = ref<string[]>([])

const form = reactive({
  date: todayIso(),
  customerId: 0,
  ledgerId: 0,
  warehouseId: 0,
  /** 散客单的送货地址（现场填）；普通客户的地址跟着所选地址账本走，不用这个 */
  address: '',
  recipient: '',
  recipientPhone: '',
  remark: '',
  /** 收银台：payments 为空 = 未付款；各笔之和 + 抹零 = 合计（组合支付 + 抹零，见 SalesPayPopover） */
  cashier: emptyCashier(),
  /** 「更多信息」页签：业务员、送货信息，随草稿一起保存 */
  moreInfo: emptyMoreInfo(),
})

function emptyCashier(): SalesCashierValue {
  return { payments: [], roundOffCents: 0 }
}
const items = ref<SalesDraftItem[]>([])
const fees = ref<SalesFeeDraft[]>([])
const editorRef = ref<InstanceType<typeof SalesOrderItemsEditor> | null>(null)

const isNew = computed(() => String(route.params.id) === 'new')

/* ── 页签：明细 | 更多信息（业务员、送货）。换一张单回到「明细」 ── */
const activeTab = ref<'detail' | 'more'>('detail')
watch(() => route.params.id, () => { activeTab.value = 'detail' })
/** 考勤打卡里的人员，「更多信息」的业务员候选 */
const employees = ref<AttendanceEmployee[]>([])
/** 新建单默认业务员 = 考勤人员里和当前登录账号同名的那个；没有就空着 */
function defaultSalespersonId() {
  const name = getAuthUser()?.displayName?.trim()
  return (name && employees.value.find(employee => employee.name.trim() === name)?.id) || 0
}
/** 「更多信息」的显示文字按单据类型取：退货单（和冲退货单的红冲单）是 RETURN */
const moreInfoKind = computed<MoreInfoKind>(() =>
  order.value?.docType === 'RETURN' || order.value?.sourceDocType === 'RETURN' ? 'RETURN' : 'OUT')

/*
 * 查看态（已过账、退货草稿、红冲单）的「更多信息」不影响库存和金额，可以单独改、单独保存；作废的单只读。
 * 编辑态（出库单草稿）直接绑在 form.moreInfo 上，随草稿保存。
 */
const moreDraft = ref(emptyMoreInfo())
const moreSaving = ref(false)
// 换了一张单、或者没有没保存的修改时才跟着单据走：登记付款、记欠款等刷新单据时，不冲掉正在填的内容
watch(order, (value, old) => {
  if (!value) return
  if (value.id !== old?.id || !old || sameMoreInfo(moreDraft.value, moreInfoOf(old))) moreDraft.value = moreInfoOf(value)
})
const moreDirty = computed(() => !editable.value && order.value != null && !sameMoreInfo(moreDraft.value, moreInfoOf(order.value)))
const moreReadonly = computed(() => order.value?.status === 'VOID')
/** 页签上的数字：填了几项 */
const moreFilled = computed(() => filledMoreInfoCount(editable.value ? form.moreInfo : moreDraft.value))

async function saveMoreInfo(): Promise<boolean> {
  const target = order.value
  if (!target || !moreDirty.value || moreSaving.value) return false
  moreSaving.value = true
  try {
    order.value = await updateSalesOrderMoreInfo(target.id, toMoreInfoDto(moreDraft.value))
    appToast.success('更多信息已保存', '业务员、送货信息不影响库存和金额', 2500)
    return true
  } catch (err) {
    appToast.error('保存失败', err)
    return false
  } finally {
    moreSaving.value = false
  }
}
const docType = computed(() => order.value?.docType ?? 'OUT')
/** 只有出库单草稿在这里编辑；退货草稿去退货页编辑，红冲单没有草稿态 */
const editable = computed(() => isNew.value || (order.value?.status === 'DRAFT' && order.value.docType === 'OUT'))
const posted = computed(() => order.value?.status === 'POSTED')

const title = computed(() => {
  if (order.value?.orderNo) return order.value.orderNo
  if (isNew.value) return '销售出库单'
  // 草稿不再在标题里写「草稿」：标题后面的状态点已经标了
  return SALES_DOC_LABEL[docType.value]
})

/* ── 脏检查：离开或切到别的单据前提醒 ── */
const snapshot = ref('')
function serialize() {
  return JSON.stringify({ form, items: items.value, fees: fees.value })
}
const dirty = computed(() => editable.value && snapshot.value !== '' && serialize() !== snapshot.value)
function markClean() {
  snapshot.value = serialize()
}

/** 弹窗主按钮「保存并离开」：草稿走保存草稿，已过账的单只有「更多信息」可存 */
function confirmDiscard() {
  if (!dirty.value && !moreDirty.value) return Promise.resolve(true)
  return askDiscard(() => (dirty.value ? save(false, true) : saveMoreInfo()))
}
/** 去详细建档页新增送货地址：草稿已暂存，离开不用再问「放弃修改」 */
let leavingForAddress = false
onBeforeRouteLeave(() => leavingForAddress || confirmDiscard())
onBeforeRouteUpdate(() => confirmDiscard())

/* ── 加载 ── */

function resetForm() {
  form.date = todayIso()
  form.customerId = 0
  form.ledgerId = 0
  form.warehouseId = currentWarehouseId.value
  form.address = ''
  form.recipient = ''
  form.recipientPhone = ''
  form.remark = ''
  form.cashier = emptyCashier()
  form.moreInfo = { ...emptyMoreInfo(), salespersonId: defaultSalespersonId() }
  items.value = []
  fees.value = []
  selectedLedger.value = null
  allLedgersArchived.value = false
}

function fillForm(source: SalesOrder) {
  form.date = source.date
  form.customerId = source.customerId
  form.ledgerId = source.ledgerId
  form.warehouseId = source.warehouseId
  form.address = source.isWalkIn ? source.address : ''
  form.recipient = source.recipient
  form.recipientPhone = source.recipientPhone
  form.remark = source.remark
  form.cashier = { payments: (source.payments ?? []).map(payment => ({ ...payment })), roundOffCents: source.roundOffCents ?? 0 }
  form.moreInfo = moreInfoOf(source)
  items.value = (source.items ?? []).map(draftFromItem)
  fees.value = (source.fees ?? []).map(feeDraftFrom)
}

async function load() {
  // 只认 /sales-orders/new 与 /sales-orders/<数字>：离开本页时 params 监听会先看到下一个路由
  if (!/^\/sales-orders\/(new|\d+)$/.test(route.path)) return
  loading.value = true
  try {
    if (!bootstrapped) {
      const [customerList, currentPolicy, methodList, employeeList] = await Promise.all([
        getCustomers(), getStockNegativePolicy(), getPaymentMethods(),
        // 业务员候选（考勤人员）取不到不影响开单，「更多信息」里只是选不了
        getAttendanceEmployees().catch(() => [] as AttendanceEmployee[]),
      ])
      customers.value = customerList
      policy.value = currentPolicy
      paymentMethods.value = methodList
      employees.value = employeeList
      bootstrapped = true
    }
    await ensureCurrentWarehouse()
    // 每次进页面都补一次：上次没取到（后端刚重启、网络抖动）不该让散客开关一直不可用
    if (!walkInLedger.value) walkInLedger.value = await fetchWalkInLedger(false)
    if (isNew.value) {
      order.value = null
      resetForm()
      await applyPrefillLedger(Number(route.query.ledgerId) || 0)
    } else {
      order.value = await getSalesOrder(Number(route.params.id))
      void refreshLedgerBalance()
      if (editable.value) {
        fillForm(order.value)
        // 草稿挂着的地址后来可能被归档了：不受「归档不能选」限制，照样显示，并提示换地址
        selectedLedger.value = await getSalesLedger(order.value.ledgerId)
        allLedgersArchived.value = false
      }
    }
    markClean()
    await restoreAfterAddAddress()
  } catch (err) {
    appToast.error('打开单据失败', err)
    void router.replace('/sales-orders')
    return
  } finally {
    loading.value = false
  }
  // 退货页「保存并打印 / 仅过账不打印」跳过来时带 ?post=1（打印再带 print=1）：直接进过账确认，
  // 用完把参数清掉，刷新不会再弹
  if (route.query.post === '1' && order.value?.status === 'DRAFT') {
    const print = route.query.print === '1'
    void router.replace({ query: { ...route.query, post: undefined, print: undefined } })
    void confirmPost(print)
  }
  // 新建：业务上是拿地址或电话找人，光标先放在地址上（不自动展开下拉）；带了地址进来的直接录明细
  if (isNew.value) void nextTick(() => (form.ledgerId ? editorRef.value?.focusCode() : ledgerSelectRef.value?.focus()))
}

/**
 * 「新增送货地址」去详细建档页（/debt/customer-profile/:id?add=1）建，建完点返回回到这张单。
 * 离开前把没保存的草稿（表头、明细、费用）暂存在 sessionStorage，并记下当时客户名下已有的地址；
 * 回来后恢复草稿，再把新出现的那个地址选上。新单还没选地址存不了库，所以暂存的是界面上的草稿。
 */
const ADDRESS_STASH_KEY = 'pm.salesDoc.addAddressStash'
interface AddressStash {
  routeId: string
  customerId: number
  knownLedgerIds: number[]
  form: Omit<typeof form, 'warehouseId'>
  items: SalesDraftItem[]
  fees: SalesFeeDraft[]
}

function customerLedgers(customerId: number) {
  return searchSalesLedgers({ customerId, includeArchived: true, limit: 100 })
}

async function goAddAddress() {
  const customerId = form.customerId
  if (!customerId) return
  let known: SalesLedgerOption[]
  try {
    known = await customerLedgers(customerId)
  } catch (err) {
    appToast.error('打开详细建档失败', err)
    return
  }
  const { warehouseId: _warehouseId, ...head } = form
  const stash: AddressStash = {
    routeId: String(route.params.id),
    customerId,
    knownLedgerIds: known.map(l => l.id),
    form: { ...head },
    items: items.value,
    fees: fees.value,
  }
  try { sessionStorage.setItem(ADDRESS_STASH_KEY, JSON.stringify(stash)) } catch { /* 存不下就只丢草稿，地址照常能建 */ }
  leavingForAddress = true
  await router.push(`/debt/customer-profile/${customerId}?add=1`)
  leavingForAddress = false
}

async function restoreAfterAddAddress() {
  let stash: AddressStash | null = null
  try {
    const raw = sessionStorage.getItem(ADDRESS_STASH_KEY)
    sessionStorage.removeItem(ADDRESS_STASH_KEY)
    stash = raw ? JSON.parse(raw) as AddressStash : null
  } catch { stash = null }
  if (!stash || stash.routeId !== String(route.params.id) || !editable.value) return
  Object.assign(form, stash.form)
  items.value = stash.items
  fees.value = stash.fees
  const own = await customerLedgers(stash.customerId).catch(() => [] as SalesLedgerOption[])
  const known = new Set(stash.knownLedgerIds)
  const created = own.filter(l => !known.has(l.id) && l.status !== 'ARCHIVED').sort((a, b) => b.id - a.id)[0]
  if (created) {
    pickLedger(created)
    appToast.success('已选上新地址', created.address, 2500)
  } else if (stash.form.ledgerId) {
    selectedLedger.value = await getSalesLedger(stash.form.ledgerId)
  }
}

/** 带 ?ledgerId= 进来（比如从别处「给这个地址开单」） */
async function applyPrefillLedger(ledgerId: number) {
  if (!ledgerId) return
  const hit = await getSalesLedger(ledgerId)
  if (!hit) return
  if (hit.status === 'ARCHIVED') {
    appToast.warn('这个送货地址已归档', `「${hit.address}」已归档，不能开单。请另选地址，或先到「地址账本」恢复它。`, 6000)
    return
  }
  pickLedger(hit)
}

/* ── 单头 ── */
const customerOptions = computed(() => customers.value.map(c => ({
  label: c.name,
  value: c.id,
  subtext: [c.phone, c.priceTier ? `价位 ${c.priceTier}` : ''].filter(Boolean).join(' · '),
})))
const selectedCustomer = computed(() => customers.value.find(c => c.id === form.customerId) ?? null)

/* ── 相关单据：同一地址账本 / 收货电话 / 地址，浮窗内可扩大到整个客户 ── */
const legacyButtonRef = ref<InstanceType<typeof LegacyMatchButton> | null>(null)
const legacyEditMatch = computed(() => ({
  customerId: form.customerId, ledgerId: form.ledgerId, warehouseId: form.warehouseId,
  excludeOrderId: order.value?.id, isWalkIn: isWalkIn.value,
  phone: form.recipientPhone,
  addr: isWalkIn.value ? form.address : (selectedLedger.value?.address ?? ''),
  cust: isWalkIn.value ? '' : (selectedCustomer.value?.name ?? ''),
  label: form.recipient || (isWalkIn.value ? '' : selectedCustomer.value?.name ?? ''),
  goodsIds: items.value.map(item => item.goodsId),
}))
const legacyViewMatch = computed(() => {
  const target = order.value
  if (!target) return {}
  return {
    customerId: target.customerId, ledgerId: target.ledgerId, warehouseId: target.warehouseId,
    excludeOrderId: target.id, isWalkIn: target.isWalkIn,
    phone: target.recipientPhone,
    addr: target.address,
    cust: target.isWalkIn ? '' : target.customerName,
    label: target.recipient || (target.isWalkIn ? '' : target.customerName),
    goodsIds: (target.items ?? []).map(item => item.goodsId),
  }
})
/** 明细行上的「老价」：打开浮窗的「商品价格」页签并定位到这个商品 */
function openLegacyPrice(goodsId: number) {
  void legacyButtonRef.value?.open('goods', goodsId)
}
/** 选了客户、但他名下的地址全都归档了：提示去地址账本恢复 */
const allLedgersArchived = ref(false)

function notifyCustomerSwitched() {
  if (items.value.length > 0) {
    appToast.info('客户已切换', '已录入的明细单价不会自动重算，如需按新客户取价请删行重录', 3500)
  }
}

/** 换客户：地址清空重选；已录的明细单价不会自动重算（同一编号对不同客户是不同的价） */
async function onCustomerChange() {
  const customerId = form.customerId
  selectedLedger.value = null
  form.ledgerId = 0
  form.recipient = ''
  form.recipientPhone = ''
  allLedgersArchived.value = false
  notifyCustomerSwitched()
  if (!customerId) return
  // 一个客户名下的地址不多，一次取完；只有一个能开单的就直接选上——多点一次没有信息量
  const own = await searchSalesLedgers({ customerId, includeArchived: true, limit: 100 })
  if (form.customerId !== customerId) return
  const usable = own.filter(l => l.status !== 'ARCHIVED')
  if (usable.length === 1) pickLedger(usable[0])
  else allLedgersArchived.value = own.length > 0 && usable.length === 0
}

/** 选地址 = 同时定客户：地址只属于一个客户，客户、收货人、电话都从地址账本带出 */
function pickLedger(ledger: SalesLedgerOption | null) {
  if (ledger && ledger.customerId !== form.customerId) {
    const hadCustomer = form.customerId !== 0
    form.customerId = ledger.customerId
    if (hadCustomer) notifyCustomerSwitched()
  }
  selectedLedger.value = ledger
  form.ledgerId = ledger?.id ?? 0
  allLedgersArchived.value = false
  // 收货人和电话默认取地址账本，这张单可以单独改
  form.recipient = ledger?.recipient ?? ''
  form.recipientPhone = ledger?.recipientPhone || ledger?.phone || ''
}

/*
 * 出库仓库不在本页选，跟着顶栏的「当前仓库」走。新建单还没有明细时，切换当前仓库就跟着换；
 * 录了明细 / 有未保存修改时可用库存是按旧仓库查的，顶栏会拒绝切换。已保存的草稿以单据上存的仓库为准。
 */
useWarehouseSwitchGuard(() =>
  editable.value && (items.value.length > 0) && (isNew.value || dirty.value)
    ? '出库单里已有未保存的商品明细，库存是按当前仓库查的。请先保存草稿或清空明细后再切换。'
    : false)

watch(currentWarehouseId, id => {
  if (!isNew.value || items.value.length > 0 || form.warehouseId === id) return
  const wasDirty = dirty.value
  form.warehouseId = id
  if (!wasDirty) markClean()
})

const warehouseName = computed(() => warehouses.value.find(w => w.id === form.warehouseId)?.name ?? '')
/**
 * 已保存的单据属于别的仓库。所有作业只针对当前仓库：这时保存、过账、编辑退货草稿、红冲都不允许，
 * 要先在顶栏切到那个仓库。新建单的仓库就是当前仓库，不会不一致。
 */
const warehouseMismatch = computed(() =>
  Boolean(order.value?.warehouseId) && order.value!.warehouseId !== currentWarehouseId.value)
const orderWarehouseName = computed(() =>
  order.value?.warehouseName || warehouses.value.find(w => w.id === order.value?.warehouseId)?.name || '')
function blockedByWarehouse() {
  if (!warehouseMismatch.value) return false
  appToast.warn('不是当前仓库的单据', `这张单属于「${orderWarehouseName.value}」，先在顶栏切换到该仓库再操作`, 3500)
  return true
}

/* ── 散客 ── */
/** 当前单据挂的是内置的散客档案（编辑态用；查看态看 order.isWalkIn） */
const isWalkIn = computed(() => walkInLedger.value != null && form.customerId === walkInLedger.value.customerId)
/** 取散客地址。载入页面时静默（取不到就先不显示散客状态），用户点「散客」时失败要说清楚 */
async function fetchWalkInLedger(notify: boolean): Promise<SalesLedgerOption | null> {
  try {
    return await getWalkInLedger()
  } catch (err) {
    if (notify) appToast.error('没取到散客档案', err)
    return null
  }
}

async function switchToWalkIn() {
  if (isWalkIn.value) return
  const ledger = walkInLedger.value ?? (walkInLedger.value = await fetchWalkInLedger(true))
  if (!ledger) return
  if (form.customerId) notifyCustomerSwitched()
  selectedLedger.value = ledger
  form.customerId = ledger.customerId
  form.ledgerId = ledger.id
  // 地址、收货人、电话是每张散客单自己填的，不沿用上一个客户的
  form.address = ''
  form.recipient = ''
  form.recipientPhone = ''
  allLedgersArchived.value = false
  // 收银台回到「未付款」：散客必须收款，但付款方式和金额由用户自己在收银台确认，不替他默认
  form.cashier = emptyCashier()
}

function switchToCustomer() {
  if (!isWalkIn.value) return
  selectedLedger.value = null
  form.customerId = 0
  form.ledgerId = 0
  form.address = ''
  form.recipient = ''
  form.recipientPhone = ''
  // 收银台回到「未付款」，由开单员按新客户的情况自己决定
  form.cashier = emptyCashier()
  void nextTick(() => ledgerSelectRef.value?.focus())
}

/* ── 现场建档：共用「快速建档」弹窗（新建客户）；老客户新增地址去详细建档页，见 goAddAddress ── */
const quickVisible = ref(false)

async function onQuickCreated(ledger: Ledger) {
  quickVisible.value = false
  // 建好的地址直接选上（换客户时 pickLedger 会同步客户、收货人、电话）
  pickLedger({
    id: ledger.id,
    customerId: ledger.customerId,
    customer: ledger.customer,
    phone: ledger.phone,
    address: ledger.address,
    recipient: ledger.recipient ?? '',
    recipientPhone: ledger.recipientPhone ?? '',
    status: ledger.status,
  })
  // 客户下拉要认得新客户（价位提示等），失败返回空表时不覆盖现有的
  const list = await getCustomers()
  if (list.length) customers.value = list
}

/* ── 合计与提示 ── */
const draftTotals = computed(() => {
  const goodsCents = items.value.reduce((sum, item) => sum + lineCents(item), 0)
  const feeCents = feeTotalCents(fees.value)
  // 定金抵扣行（depositId 非空）金额为负数；加回定金后即为含普通费用的「金额合计」
  const depositFeeCents = feeTotalCents(fees.value.filter(fee => Boolean(fee.depositId)))
  const depositCents = depositFeeCents === 0 ? 0 : -depositFeeCents
  const cents = goodsCents + feeCents
  return {
    qty: Math.round(items.value.reduce((sum, item) => sum + (Number(item.qty) || 0), 0) * 10000) / 10000,
    goodsCents,
    feeCents,
    depositCents,
    /** 金额合计：货款 + 费用（不扣定金） */
    actualCents: cents + depositCents,
    /** 应付金额：金额合计 − 定金 */
    cents,
  }
})

/** 费用里的「定金抵扣」：本单货款决定最多能抵多少，地址、收货人、电话给定金列表排序（见 SalesDepositPicker） */
const depositOptions = computed(() => ({
  goodsCents: draftTotals.value.goodsCents,
  match: {
    address: isWalkIn.value ? form.address : (selectedLedger.value?.address ?? ''),
    recipient: form.recipient,
    phone: form.recipientPhone,
  },
}))

/**
 * 整批结存都不够的「编号 × 色号」（同色号按库位分的几行合计）。拦不拦由负库存策略决定：
 * 禁止 → 不能过账；警告 → 过账后转负；关闭 → 不管
 */
const overLines = computed(() => (editable.value && policy.value !== 'OFF')
  ? batchShortages(items.value)
  : [])
/** 选了库位、那一处不够但整批够的行：只提醒，过账时不足的部分先进先出从别处补 */
const locationShort = computed(() => editable.value && docType.value !== 'RETURN' ? locationShortLines(items.value) : [])
const locationShortText = (item: SalesDraftItem) =>
  `${item.code}/${colorLabel(item.colorCode)} 本单 ${item.qty}，${item.location} 只有 ${item.availableQty}，`
  + `不足的 ${Math.round((item.qty - item.availableQty) * 10000) / 10000} 从别处补`

/* ── 保存 ── */
/** leaving：从「有未保存的修改」弹窗保存后离开——正在离开，新单存完不要再跳到它的单据页 */
async function save(silent = false, leaving = false): Promise<boolean> {
  if (saving.value || !editable.value) return false
  if (blockedByWarehouse()) return false
  if (!form.customerId) {
    appToast.warn('请选择客户', '', 2500)
    return false
  }
  if (!form.ledgerId) {
    appToast.warn('请选择送货地址', '单据挂的是地址账本，欠款按地址记', 3000)
    return false
  }
  // 散客地址选填，但必须填电话：以后查出货记录、联系顾客都靠它（散客不建档，只记在这张单上）
  if (isWalkIn.value && !form.recipientPhone.trim()) {
    appToast.warn('请填写收货电话', '散客单必须填联系电话，以后查出货记录、联系顾客都要用', 3000)
    void nextTick(() => walkInPhoneRef.value?.focus())
    return false
  }
  const feeProblems = feeErrors(fees.value)
  if (feeProblems.length) {
    appToast.warn('单据费用没填完整', feeProblems.join('；'), 4000)
    return false
  }
  if (draftTotals.value.cents < 0) {
    appToast.warn('应付金额不能为负', '费用扣减后超过了货款，请检查费用金额', 3500)
    return false
  }
  // 散客未付款也能存草稿（先存着、回头再收款）；「必须当场收款」只在过账时拦，见 confirmPost
  saving.value = true
  try {
    const dto = {
      date: form.date,
      customerId: form.customerId,
      ledgerId: form.ledgerId,
      // 只有散客单带地址；普通客户的地址后端取地址账本
      ...(isWalkIn.value ? { address: form.address.trim() } : {}),
      warehouseId: form.warehouseId,
      recipient: form.recipient.trim(),
      recipientPhone: form.recipientPhone.trim(),
      remark: form.remark.trim(),
      payments: form.cashier.payments,
      roundOffCents: form.cashier.payments.length ? form.cashier.roundOffCents : 0,
      ...toMoreInfoDto(form.moreInfo),
      items: items.value.map(toItemDto),
      fees: toFeeDtos(fees.value),
    }
    const saved = order.value ? await updateSalesOrder(order.value.id, dto) : await createSalesOrder(dto)
    order.value = saved
    fillForm(saved)
    markClean()
    if (!silent) appToast.success('草稿已保存', '草稿不占单号，过账时才分配', 2500)
    if (isNew.value && !leaving) await router.replace(`/sales-orders/${saved.id}`)
    return true
  } catch (err) {
    appToast.error('保存失败', err)
    return false
  } finally {
    saving.value = false
  }
}

/** 页头胶囊、「应付金额」下一行用的收银台状态；还没有应付金额时不显示 */
const draftPay = computed(() => draftTotals.value.cents > 0
  ? payStatusView('OUT', form.cashier, draftTotals.value.cents)
  : null)
/** 收银台浮层摘要：客户 · 地址（散客没有真实地址，只写「散客」） */
const cashierParty = computed(() => isWalkIn.value
  ? '散客'
  : [selectedLedger.value?.customer, selectedLedger.value?.address].filter(Boolean).join(' · '))

/* ── 过账 ── */
const postMenuItems = [
  { label: '仅过账不打印', command: () => { void confirmPost(false) } },
]

/** print：过账成功后打印这张单。过账只确认这一次，不再追问欠款 */
async function confirmPost(print = false) {
  if (!canCreateOutbound.value) return
  if (blockedByWarehouse()) return
  const isReturn = docType.value === 'RETURN'
  if (editable.value) {
    if (!items.value.length) {
      appToast.warn('单据没有明细', '至少录入一行才能过账', 2500)
      return
    }
    if (overLines.value.length && policy.value === 'FORBID') {
      appToast.error(
        '库存不足，不能过账',
        `当前禁止负库存：${overLines.value.map(i => `${i.code}/${colorLabel(i.colorCode)} 本单 ${i.qty}，结存 ${i.batchQty}`).join('；')}`,
      )
      return
    }
    // 散客不建档、记不了欠款，过账前必须当场收款（后端过账时也拦）。不替用户默认：收银台点「已付款」登记收款
    if (isWalkIn.value && draftTotals.value.cents > 0 && !form.cashier.payments.length) {
      appToast.warn(
        '散客单无法记录欠款',
        '请在左侧收银台点「已付款」登记收款后再过账。也可以先保存草稿，收款后再过账；客户要赊账的话，请切到「客户开单」选客户。',
        5000,
      )
      return
    }
    // 先存再过账：过账的是库里的那张单，不是界面上还没保存的修改
    if ((dirty.value || !order.value) && !(await save(true))) return
  }
  const target = order.value
  if (!target) return
  // 散客退货草稿可以未退款存着，但过账前必须退款（后端也拦）。本页不能改收银台，去「编辑」里登记
  if (isReturn && target.isWalkIn && target.totalCents > 0 && !target.paymentMethod) {
    appToast.warn(
      '散客退货必须退款',
      '这张草稿还未退款：请点「编辑」，在左侧收银台点「已退款」登记退款后再过账。散客不建档，冲减不了欠款。',
      5000,
    )
    return
  }
  // 已付款（已退款）直接过账，不弹确认；只有库存会转负时仍要先提醒一次
  const unpaid = !target.paymentMethod
  const overStock = !isReturn && overLines.value.length > 0
  const shortAt = isReturn ? [] : locationShort.value
  // 退货里有没有出货记录的部分（老系统时期卖的货等）：过账前再提醒一次核对
  const untracked = isReturn && !target.isWalkIn ? target.untrackedQty ?? 0 : 0
  if (!unpaid && !overStock && !shortAt.length && !untracked) {
    await doPost(target, print)
    return
  }
  ask({
    header: isReturn ? '过账退货单' : '过账销售单',
    tone: 'primary',
    body: unpaid
      ? `这张单据还未${isReturn ? '退款' : '付款'}，是否继续过账！`
      : '是否继续过账？',
    note: [
      overStock ? `${overLines.value.length} 个编号超出可用库存，过账后这些编号的结存会变成负数。` : '',
      shortAt.length ? `选的库位不够，不足的部分从别处补：${shortAt.map(locationShortText).join('；')}` : '',
      untracked ? `其中 ${untracked} 没有出货记录（多为老系统时期卖的货），照常回补库存、退款，请核对实物和单价。` : '',
    ].filter(Boolean).join('\n') || undefined,
    acceptLabel: '确认过账',
    onAccept: () => doPost(target, print),
  })
}

async function doPost(target: SalesOrder, print = false) {
  busy.value = true
  try {
    const result = await postSalesOrder(target.id)
    if (result.negativeLines.length > 0) {
      // 「警告放行」策略下会走到这里。不能静默——库存已经是负的了
      appToast.warn(
        `已过账 ${result.order.orderNo}，但库存转负`,
        result.negativeLines.map(line => `${line.code}/${colorLabel(line.colorCode)} 结存 ${line.balanceQty}`).join('；'),
        6000,
      )
    } else {
      appToast.success(
        target.docType === 'RETURN' ? '退货已过账，库存已回补' : '已过账出库',
        `${result.order.orderNo} · ${target.itemCount} 行${result.order.paymentMethod ? '，收款已记入每日流水' : ''}`, 3000,
      )
    }
    order.value = await getSalesOrder(target.id)
    markClean()
    void refreshLedgerBalance()
    if (print) await printOrder()
  } catch (err) {
    appToast.error('过账失败', err)
  } finally {
    busy.value = false
  }
}

/* ── 欠款：用户在查看态的「地址账本欠款」卡片里手动记，一次确认 ── */
function askRecordDebt(target: SalesOrder) {
  if (!target.ledgerId || target.totalCents <= 0) return
  const amount = target.totalCents / 100
  ask({
    header: '确认记一笔欠款？',
    tone: 'info',
    body: `该操作将把本单金额记入对应地址账本，这个地址的欠款会增加 ${yuan(target.totalCents)}。请确认是否继续。`,
    acceptLabel: '记入地址账本',
    rejectLabel: '取消',
    onAccept: () => writeDebt(target, amount, ''),
  })
}

/**
 * 退货冲减：沿用外部进销存留下的记法（欠款账本里已有 19 笔 XSTHD）——
 * **类型「欠款」、金额为负、单号填退货单号**。
 */
function askOffsetDebt(target: SalesOrder) {
  if (!target.ledgerId || target.totalCents <= 0) return
  const amount = target.totalCents / 100
  ask({
    header: '确认冲减欠款？',
    tone: 'info',
    body: `该操作将把本单金额记入对应地址账本，这个地址的欠款会减少 ${yuan(target.totalCents)}。请确认是否继续。`,
    acceptLabel: '记入地址账本',
    rejectLabel: '取消',
    onAccept: () => writeDebt(target, -amount, target.reason ? `退货：${target.reason}` : '退货'),
  })
}

/** 已过账的未付款单补登「已付款（已退款）」：客户晚点才付款，不用到地址账本记欠款 */
async function markPaid(target: SalesOrder, payload: SalesCashierValue & { paidDate?: string }) {
  const isReturn = target.docType === 'RETURN'
  // 烟花从「已付款」按钮升起：登记成功后这个按钮会随状态变化消失，所以先记下位置
  const anchor = document.querySelector('.sd-conn-actions button[aria-haspopup="dialog"]')?.getBoundingClientRect()
  try {
    order.value = await markSalesOrderPaid(target.id, payload)
    appToast.success(
      isReturn ? '已登记退款' : '已登记付款',
      `${target.orderNo} · ${payStatusView(isReturn ? 'RETURN' : 'OUT', payload, target.totalCents).line}，已记入每日流水`,
      3000,
    )
    launchFireworks(anchor ? { x: anchor.left + anchor.width / 2, y: anchor.top + anchor.height / 2 } : undefined)
  } catch (err) {
    appToast.error(isReturn ? '登记退款失败' : '登记付款失败', err)
  }
}

/**
 * 记账日期 = 点「记入欠款账本 / 冲减欠款」的当天，不是单据日期：地址账本时间线按真实发生记账的日子排，
 * 单据是哪天开的看单号就知道（流水和单据按单号对应，不靠日期）。
 */
async function writeDebt(target: SalesOrder, amount: number, remark: string) {
  try {
    await createDebtTransaction({
      ledgerId: target.ledgerId, type: 'DEBT', amount, date: todayIso(), orderNo: target.orderNo, remark,
    })
    appToast.success(amount > 0 ? '已记入欠款' : '已冲减欠款', `${target.customerName} ${yuan(Math.round(amount * 100))}`, 3000)
    if (order.value?.id === target.id) order.value = await getSalesOrder(target.id)
    void refreshLedgerBalance()
  } catch (err) {
    // 记账失败不影响已经过账的单据，说清楚就行，别让人以为库存也回滚了；已归档的账本会走到这里
    appToast.error(amount > 0 ? '欠款未记入（单据已过账，不受影响）' : '欠款未冲减（单据已过账，库存不受影响）', err)
  }
}

/**
 * 这张单所挂地址当前的欠款余额（元），只在查看态的欠款卡片里用。
 * 地址账本接口按客户取，一个客户名下的地址不多；取不到就不显示，不影响单据本身。
 */
const ledgerBalance = ref<number | null>(null)
async function refreshLedgerBalance() {
  const target = order.value
  ledgerBalance.value = null
  // 散客不记欠款，没有地址欠款余额可看
  if (!target?.ledgerId || target.status !== 'POSTED' || target.docType === 'REVERSAL' || target.isWalkIn) return
  const ledgers = await getLedgersByCustomer(target.customerId)
  if (order.value?.id !== target.id) return
  ledgerBalance.value = ledgers.find(l => l.id === target.ledgerId)?.total ?? null
}

/* ── 作废 / 删除 / 放弃 ── */
function confirmVoid() {
  const target = order.value
  if (!target) return
  ask({
    header: '作废这张草稿？',
    tone: 'danger',
    body: '作废后这张草稿不能再修改或过账，只保留记录备查。库存和欠款都不受影响。',
    acceptLabel: '作废',
    onAccept: async () => {
      try {
        order.value = await voidSalesOrder(target.id)
        markClean()
        appToast.info('已作废', target.customerName, 2000)
      } catch (err) {
        appToast.error('作废失败', err)
      }
    },
  })
}

function confirmDelete() {
  const target = order.value
  if (!target) return
  ask({
    header: '删除这张空草稿？',
    tone: 'danger',
    body: '这张草稿还没有明细，删除后不留记录。',
    acceptLabel: '删除',
    onAccept: async () => {
      try {
        await deleteSalesOrder(target.id)
        markClean()
        appToast.info('已删除', target.customerName, 2000)
        void router.replace('/sales-orders')
      } catch (err) {
        appToast.error('删除失败', err)
      }
    },
  })
}

/* ── 红冲：先预检再确认。预检在「会退的比卖的多」这类情形直接抛错，那时不该弹确认框 ── */
const reversalVisible = ref(false)
const reversalPreview = ref<SalesReversalPreview | null>(null)
const reversalBusy = ref(false)

/** 本次红冲后要不要照原单再开一张草稿（出库单 → 出库草稿，退货单 → 退货草稿） */
const reversalCopy = ref(false)

const reverseMenuItems = [
  { label: '红冲并复制', command: () => { void openReversal(true) } },
]

async function openReversal(copy = false) {
  if (!order.value) return
  if (blockedByWarehouse()) return
  reversalCopy.value = copy
  try {
    reversalPreview.value = await previewSalesReversal(order.value.id)
    reversalVisible.value = true
  } catch (err) {
    appToast.error('不能红冲这张单', err)
  }
}

async function doReverse(payload: { reason: string; remark: string }) {
  const preview = reversalPreview.value
  if (!preview) return
  reversalBusy.value = true
  // 红冲后原单的明细照旧能读，但先把要复制的单据拿在手里
  const source = reversalCopy.value ? order.value : null
  try {
    const result = await reverseSalesOrder(preview.order.id, payload)
    reversalVisible.value = false
    appToast.success(
      '已红冲',
      `${preview.order.orderNo} → ${result.reversal.orderNo}，库存已${preview.order.docType === 'RETURN' ? '扣回' : '回补'}`
      + (result.paymentDates?.length ? `，每日流水里的${preview.order.docType === 'RETURN' ? '退款' : '收款'}已删除` : '')
      + (result.deletedDebtCount ? `，已撤销地址账本中的 ${result.deletedDebtCount} 笔欠款流水` : ''),
      4000,
    )
    order.value = await getSalesOrder(preview.order.id)
    if (source) await copyAsDraft(source)
  } catch (err) {
    appToast.error('红冲失败', err)
  } finally {
    reversalBusy.value = false
  }
}

/** 红冲并复制：原单已红冲，照它的内容开一张新草稿（日期取今天）并跳过去。失败不影响已完成的红冲 */
async function copyAsDraft(source: SalesOrder) {
  try {
    const walkIn = source.isWalkIn ? {
      address: source.address,
      recipient: source.recipient,
      recipientPhone: source.recipientPhone,
    } : {}
    const common = {
      date: todayIso(),
      warehouseId: source.warehouseId,
      remark: source.remark,
      ...toMoreInfoDto(moreInfoOf(source)),
      payments: (source.payments ?? []).map(payment => ({ ...payment })),
      roundOffCents: source.roundOffCents ?? 0,
      // 定金抵扣不跟着复制：那笔定金已经被原单占用了，新单要用定金得重新选
      fees: (source.fees ?? []).filter(fee => !fee.depositId),
    }
    const draft = source.docType === 'RETURN'
      ? await createSalesReturn({
        ...common,
        ...walkIn,
        ledgerId: source.ledgerId,
        reason: source.reason || undefined,
        // 同色号可能按库位分了几行退：带上库位，不然几行撞成同一行
        lines: (source.items ?? []).map(item => ({
          goodsId: item.goodsId, colorCode: item.colorCode, qty: item.qty, priceCents: item.priceCents, location: item.location, remark: item.remark,
        })),
      })
      : await createSalesOrder({
        ...common,
        ...(source.isWalkIn ? { address: source.address } : {}),
        customerId: source.customerId,
        ledgerId: source.ledgerId,
        recipient: source.recipient,
        recipientPhone: source.recipientPhone,
        items: (source.items ?? []).map(item => toItemDto(draftFromItem(item))),
      })
    appToast.success('已复制为新草稿', '照原单内容生成，改完再过账', 3000)
    await router.push(`/sales-orders/${draft.id}`)
  } catch (err) {
    appToast.error('红冲已完成，但复制新单失败', err)
  }
}

/** 红冲单冲的是退货单：明细是从库存扣回，不是回补 */
const reversesReturn = computed(() => order.value?.docType === 'REVERSAL' && order.value.sourceDocType === 'RETURN')

/* ── 打印 ──
 * 先弹小窗选方式（四联针式 / PDF / JPG），勾了「不再询问」就直接用上次的方式。
 * 四联和 JPG 用页面里藏着的 DotMatrixSheet 取每页 HTML 交给桌面端；PDF 用原来的 A4 / A5 版式（SalesPrintSheet）。
 * 原型 prototypes/print-dotmatrix.html。 */
const { exportPdf, companyInfo } = useDocPrint()
const { layouts: dotLayouts, loadLayout: loadDotLayout, printPages, exportJpg } = useDotMatrixPrint()
/** 只有已过账的出库 / 退货单能打：草稿没有单号，红冲单不给客户 */
const printable = computed(() => Boolean(order.value && posted.value && order.value.docType !== 'REVERSAL'))
const dotKind = computed<DotMatrixKind>(() => (order.value?.docType === 'RETURN' ? 'return' : 'sales'))
const dotSheet = ref<InstanceType<typeof DotMatrixSheet> | null>(null)
const printDialogVisible = ref(false)
const printChoice = ref<PrintChoice>(loadPrintChoice())
const printing = ref(false)
const printSummary = computed(() => {
  const target = order.value
  if (!target) return ''
  const party = target.isWalkIn ? '散客' : target.customerName
  return `${SALES_DOC_LABEL[target.docType]} · ${party} · ${target.itemCount} 行 · ¥${formatMoney(target.totalCents / 100)}`
})

async function printOrder() {
  if (!order.value || !printable.value) return
  await loadDotLayout(dotKind.value)
  printChoice.value = loadPrintChoice()
  if (printChoice.value.skipDialog) await runPrint(printChoice.value)
  else printDialogVisible.value = true
}

async function runPrint(choice: PrintChoice) {
  const target = order.value
  if (!target) return
  savePrintChoice(choice)
  printChoice.value = choice
  const name = `${SALES_DOC_LABEL[target.docType]}-${target.orderNo}`
  printing.value = true
  try {
    if (choice.mode === 'pdf') {
      const saved = await exportPdf(name, () => nextTick())
      if (saved) appToast.success('PDF 已保存', saved, 4000)
    } else {
      await nextTick()
      const pages = dotSheet.value?.pageHtmls() ?? []
      if (!pages.length) throw new Error('四联版式还没准备好，请再点一次打印')
      const layout = dotLayouts.value[dotKind.value]
      if (choice.mode === 'dot') {
        await printPages(pages, layout, choice.printer)
        if (canPrintSilently()) appToast.success('已送到打印机', `${choice.printer || '默认打印机'} · 共 ${pages.length} 页`, 3000)
      } else {
        const saved = await exportJpg(pages, layout, name)
        if (saved.length) appToast.success('JPG 已保存', saved.length > 1 ? `共 ${saved.length} 张：${saved[0]} 等` : saved[0], 4000)
      }
    }
    printDialogVisible.value = false
  } catch (err) {
    appToast.error(choice.mode === 'dot' ? '打印失败' : '导出失败', err)
  } finally {
    printing.value = false
  }
}

/* ── 跳转 ── */
function backToList() {
  // 冲退货单的红冲单列在退货页签
  const returnTab = docType.value === 'RETURN' || reversesReturn.value
  void router.push({ path: '/sales-orders', query: returnTab ? { tab: 'return' } : {} })
}
function openReturn() {
  if (order.value) void router.push({ path: '/sales-orders/returns/new', query: { ledgerId: String(order.value.ledgerId), orderId: String(order.value.id) } })
}
function editReturn() {
  if (blockedByWarehouse()) return
  if (order.value) void router.push(`/sales-orders/returns/${order.value.id}/edit`)
}

/* ── 查看态的派生数据 ── */
/** 商品货款（分）：不扣费用、定金之前的商品合计 */
const orderGoodsCents = computed(() => (order.value ? order.value.totalCents - order.value.feeCents : 0))
/** 金额合计（分）：货款 + 费用（不扣定金），应付金额 = 金额合计 − 定金 */
const orderActualCents = computed(() => (order.value ? order.value.totalCents + (order.value.depositCents ?? 0) : 0))
/** 退货单各行来源快照的并集，按出现顺序去重 */
const returnSources = computed(() => {
  const seen = new Map<number, { orderId: number; orderNo: string; date: string }>()
  for (const item of order.value?.items ?? []) {
    for (const source of item.sources ?? []) if (!seen.has(source.orderId)) seen.set(source.orderId, source)
  }
  return [...seen.values()]
})

/** 退货明细每行的「来源原单」默认折叠，点行首的箭头展开。key = 明细行 id；换一张单就全部收起 */
const expandedSources = ref<Set<number>>(new Set())
function toggleSources(itemId: number) {
  const next = new Set(expandedSources.value)
  if (!next.delete(itemId)) next.add(itemId)
  expandedSources.value = next
}
watch(() => order.value?.id, () => { expandedSources.value = new Set() })

/** 金额（分）→「¥1,234.00」/「−¥80.00」：负号放在 ¥ 前面，冲减欠款是负数 */
function yuan(cents: number) {
  return `${cents < 0 ? '−' : ''}¥${formatMoney(Math.abs(cents) / 100)}`
}
/** 费用带正负号：「+¥50.00」/「−¥20.00」 */
function signedYuan(cents: number) {
  return cents > 0 ? `+${yuan(cents)}` : yuan(cents)
}
/** 定金抵扣行名称后面的说明：订单号 · 地址 */
function depositLabel(fee: SalesOrderFee) {
  return [fee.depositOrderNo, fee.depositAddress].filter(Boolean).join(' · ')
}

function onKeydown(event: KeyboardEvent) {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    if (editable.value) {
      event.preventDefault()
      void save()
    } else if (moreDirty.value) {
      event.preventDefault()
      void saveMoreInfo()
    }
  }
}

watch(() => route.params.id, () => { void load() })
onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  void load()
})
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div class="sd-page">
    <nav class="sd-nav">
      <button type="button" class="sd-back" @click="backToList">
        <FluentIcon name="chevron-left" :size="14" />
        <span>返回销售业务</span>
      </button>
      <span v-if="dirty || moreDirty" class="sd-dirty">有未保存的修改</span>
    </nav>

    <div v-if="loading" class="sd-loading">
      <FluentIcon name="sync" :size="24" class="spin" />
      <span>正在载入单据…</span>
    </div>

    <div v-else class="sd-layout">
      <!-- ── 侧栏 ── -->
      <aside class="sd-side">
        <div class="sd-side-card">
          <div class="sd-side-item">
            <span class="sd-lbl">单据编号</span>
            <span v-if="order?.orderNo" class="sd-side-no">{{ order.orderNo }}</span>
            <span v-else class="muted">过账时自动分配</span>
          </div>
          <div class="sd-side-item">
            <span class="sd-lbl">状态</span>
            <SalesStatusDot v-if="order" :order="order" />
            <span v-else class="muted">新建中</span>
          </div>
          <div v-if="order && posted && order.docType !== 'REVERSAL' && !order.isWalkIn" class="sd-side-item">
            <span class="sd-lbl">地址账本欠款</span>
            <SalesDebtBadge :order="order" />
          </div>
        </div>
        <SalesCashierCard
          v-if="editable"
          v-model="form.cashier"
          :methods="paymentMethods" :total-cents="draftTotals.cents"
          :title="title" :party="cashierParty" :must-pay="isWalkIn"
        />
        <!-- 已过账单据的关联信息放在侧栏；单据履历一直在最下面 -->
        <template v-if="order && posted && order.docType === 'RETURN'">
          <div class="sd-conn-card is-side">
            <h4><span>关联单据</span><span class="sd-count">{{ returnSources.length }}</span></h4>
            <div v-for="source in returnSources" :key="source.orderId" class="sd-conn-row">
              <router-link :to="`/sales-orders/${source.orderId}`" class="sd-link tnum">{{ source.orderNo }}</router-link>
              <span class="tnum muted">{{ source.date }}</span>
            </div>
            <div v-if="!returnSources.length" class="sd-conn-empty">无</div>
          </div>
          <SalesDebtCard
            class="is-side" :order="order" :ledger-balance="ledgerBalance" :methods="paymentMethods"
            :can-pay="canCreateOutbound" @act="askOffsetDebt(order)" @paid="markPaid(order, $event)"
          />
        </template>
        <!-- 出库单的关联信息：两张折叠卡片，放在单据履历上面 -->
        <template v-else-if="order && posted && order.docType === 'OUT'">
          <details class="sd-conn-card is-side">
            <summary>
              <h4>
                <span title="退货按地址开、不分摊到单；这里列的是把本单记为来源原单的退货单">引用本单的退货单</span>
                <span class="sd-count">{{ order.referencingReturns?.length ?? 0 }}</span>
              </h4>
            </summary>
            <div v-for="ret in order.referencingReturns ?? []" :key="ret.id" class="sd-conn-row">
              <router-link :to="`/sales-orders/${ret.id}`" class="sd-link tnum">{{ ret.orderNo }}</router-link>
              <span class="tnum muted">{{ ret.date }}</span>
            </div>
            <div v-if="!order.referencingReturns?.length" class="sd-conn-empty">没有引用的退货单</div>
          </details>
          <SalesDebtCard
            class="is-side" :order="order" :ledger-balance="ledgerBalance" :methods="paymentMethods"
            :can-pay="canCreateOutbound" @act="askRecordDebt(order)" @paid="markPaid(order, $event)"
          />
        </template>

        <!-- 编辑态（新建 / 出库单草稿）才在侧栏写履历；查看态的完整履历在单据合计下面 -->
        <div v-if="editable" class="sd-side-card">
          <div class="sd-side-item">
            <span class="sd-lbl">单据履历</span>
            <div class="sd-timeline">
              <div v-if="!order">录入中，还没保存</div>
              <div v-else><b>{{ order.createdByName || '—' }}</b> 制单<br><span class="tnum">{{ order.createdAt }}</span></div>
            </div>
          </div>
          <div v-if="editable" class="sd-side-item is-split">
            <span class="sd-lbl">快捷键</span>
            <div class="sd-kbd-row"><span>保存草稿</span><span class="sd-kbd">Ctrl+S</span></div>
            <div class="sd-kbd-row"><span>识别编号 / 加入明细</span><span class="sd-kbd">Enter</span></div>
          </div>
        </div>
      </aside>

      <!-- ── 单据 ── -->
      <main class="sd-sheet">
        <header class="sd-head">
          <div>
            <div class="sd-crumb"><span>进销存</span><span>/</span><span>销售业务</span><span>/</span><span>{{ SALES_DOC_LABEL[docType] }}</span></div>
            <div class="sd-title">
              <h1 :class="{ 'is-no': order?.orderNo }">{{ title }}</h1>
              <SalesStatusDot v-if="order" :order="order" />
              <span v-if="editable && draftPay" class="sd-pay-chip" :class="draftPay.paid ? 'is-paid' : 'is-unpaid'">{{ draftPay.chip }}</span>
            </div>
          </div>

          <div class="sd-actions">
            <!-- 出库单草稿 -->
            <template v-if="editable">
              <Button v-if="!order" size="small" severity="secondary" outlined @click="backToList">放弃</Button>
              <Button v-else-if="order.itemCount > 0" size="small" severity="danger" outlined @click="confirmVoid">作废草稿</Button>
              <Button v-else size="small" severity="danger" outlined @click="confirmDelete">删除草稿</Button>
              <Button size="small" severity="secondary" outlined :loading="saving" :disabled="warehouseMismatch" @click="save()">
                <FluentIcon name="save" :size="13" />
                <span>保存草稿</span>
                <span class="sd-kbd">Ctrl+S</span>
              </Button>
              <!-- 主按钮「保存并打印」：保存、过账后打印；菜单「仅过账不打印」 -->
              <SplitButton
                size="small" :model="postMenuItems"
                :disabled="!canCreateOutbound || busy || saving || warehouseMismatch"
                :button-props="{ title: canCreateOutbound ? '保存、过账扣减库存后打印' : '需要「开销售出库单」权限' }"
                :menu-button-props="{ 'aria-label': '更多过账方式', title: '更多过账方式' }"
                @click="confirmPost(true)"
              >
                <FluentIcon name="print" :size="13" />
                <span>保存并打印</span>
              </SplitButton>
            </template>

            <!-- 退货单草稿 -->
            <template v-else-if="order?.status === 'DRAFT' && order.docType === 'RETURN'">
              <Button size="small" severity="danger" outlined @click="confirmVoid">作废草稿</Button>
              <Button
                size="small" severity="secondary" outlined :disabled="!canCreateOutbound || warehouseMismatch"
                :title="canCreateOutbound ? '改数量、单价、原因' : '需要「开销售出库单 / 退货单」权限'"
                @click="editReturn"
              >
                <FluentIcon name="edit" :size="13" />
                <span>编辑</span>
              </Button>
              <!-- 和出库单草稿同一个按钮：主按钮过账后打印，菜单只过账 -->
              <SplitButton
                size="small" :model="postMenuItems"
                :disabled="!canCreateOutbound || busy || warehouseMismatch"
                :button-props="{ title: canCreateOutbound ? '过账回补库存后打印' : '需要「开销售出库单」权限' }"
                :menu-button-props="{ 'aria-label': '更多过账方式', title: '更多过账方式' }"
                @click="confirmPost(true)"
              >
                <FluentIcon name="print" :size="13" />
                <span>保存并打印</span>
              </SplitButton>
            </template>

            <!-- 已过账、未红冲的退货单：红冲放在打印左边 -->
            <SplitButton
              v-if="order && posted && order.docType === 'RETURN' && !order.reversedById"
              size="small" severity="danger" outlined :model="reverseMenuItems" :disabled="!canReverse || warehouseMismatch || Boolean(reverseBlockReason)"
              :button-props="{ title: !canReverse ? '需要「红冲单据」权限' : reverseBlockReason || '这张退货单开错了 → 红冲。只能整单冲，退回的货从库存扣回，原单从此只读' }"
              :menu-button-props="{ 'aria-label': '更多红冲方式', title: '更多红冲方式' }"
              @click="openReversal()"
            >
              <FluentIcon name="dismiss-circle" :size="13" />
              <span>整单红冲</span>
            </SplitButton>

            <!-- 已过账的出库 / 退货单：补打。出库单的其余动作按钮跟在后面 -->
            <Button v-if="printable" size="small" severity="secondary" outlined title="打印这张单据" @click="printOrder">
              <FluentIcon name="print" :size="13" />
              <span>打印</span>
            </Button>

            <!-- 已过账、未红冲的出库单 -->
            <template v-if="order && posted && order.docType === 'OUT' && !order.reversedById">
              <Button
                size="small" severity="secondary" outlined :disabled="!canCreateOutbound"
                :title="canCreateOutbound
                  ? '货真的出去过又回来了 → 退货。按地址开，可部分退、可多次退，计入销售统计'
                  : '需要「开销售出库单 / 退货单」权限'"
                @click="openReturn"
              >
                <FluentIcon name="arrow-undo" :size="13" />
                <span>开销售退货</span>
              </Button>
              <SplitButton
                size="small" severity="danger" outlined :model="reverseMenuItems" :disabled="!canReverse || warehouseMismatch || Boolean(reverseBlockReason)"
                :button-props="{ title: !canReverse ? '需要「红冲单据」权限' : reverseBlockReason || '这张单从头到尾就是个错误 → 红冲。只能整单冲，原单从此只读' }"
                :menu-button-props="{ 'aria-label': '更多红冲方式', title: '更多红冲方式' }"
                @click="openReversal()"
              >
                <FluentIcon name="dismiss-circle" :size="13" />
                <span>整单红冲</span>
              </SplitButton>
            </template>
          </div>
        </header>

        <!-- ── 提示条 ── -->
        <div v-if="warehouseMismatch && order && (order.status === 'DRAFT' || (posted && !order.reversedById))" class="sd-callout is-warn">
          <div>
            这张单属于「{{ orderWarehouseName }}」，不是当前仓库。保存、过账、红冲前先在顶栏把当前仓库切换到「{{ orderWarehouseName }}」。
          </div>
        </div>
        <div v-if="overLines.length" class="sd-callout" :class="policy === 'FORBID' ? 'is-danger' : 'is-warn'">
          <div>
            <strong>{{ overLines.length }} 个编号超出可用库存。</strong>
            {{ policy === 'FORBID' ? '当前禁止负库存，改好之前不能过账。' : '当前是警告后放行，过账后这些编号的结存会变成负数。' }}
            <ul>
              <li v-for="item in overLines" :key="`${item.goodsId}|${item.colorCode}`" class="tnum">
                {{ item.code }} / {{ colorLabel(item.colorCode) }}：本单 {{ item.qty }}，结存 {{ item.batchQty }} {{ item.unit }}
              </li>
            </ul>
          </div>
        </div>
        <div v-if="locationShort.length" class="sd-callout is-warn">
          <div>
            <strong>{{ locationShort.length }} 处选的库位不够。</strong>
            可以过账：不足的部分按先进先出从这批货的其他库位补，配货单上会写明各从哪儿拿。
            <ul>
              <li v-for="item in locationShort" :key="`${item.goodsId}|${item.colorCode}|${item.location}`" class="tnum">
                {{ item.code }} / {{ colorLabel(item.colorCode) }} / {{ item.location }}：本单 {{ item.qty }}，这一处只有 {{ item.availableQty }} {{ item.unit }}
              </li>
            </ul>
          </div>
        </div>
        <div v-if="order?.docType === 'RETURN' && order.status === 'DRAFT'" class="sd-callout is-info">
          <div>过账时库存回补，并按地址再核一次可退量（草稿期间可能有别的退货先过账了）。要改数量或单价，点「编辑」。</div>
        </div>
        <div v-if="order?.docType === 'RETURN' && !order.isWalkIn && (order.untrackedQty ?? 0) > 0" class="sd-callout is-warn">
          <div>
            这张退货单有 <strong class="tnum">{{ order.untrackedQty }}</strong> 没有出货记录（这个地址在新系统里没卖过，或超出了可退量，多为老系统时期卖的货）：
            照常回补库存、退款 / 冲欠款，不占这个地址的可退量。请核对实物和单价。
          </div>
        </div>
        <div v-if="order?.reversedById" class="sd-callout is-danger">
          <div>
            这张单已被
            <router-link :to="`/sales-orders/${order.reversedById}`" class="sd-link tnum">{{ order.reversedByNo }}</router-link>
            红冲，库存已全部{{ order.docType === 'RETURN' ? '扣回' : '回补' }}，原单从此只读。
            <template v-if="order.debtState === 'hanging'">
              <br><strong>关联的欠款流水（合计 {{ yuan(order.debtCents) }}）还在地址账本上。</strong>
              请到「地址账本」核对这笔历史欠款。
            </template>
          </div>
        </div>
        <div v-if="order?.debtState === 'wrong'" class="sd-callout is-danger">
          <div v-if="order.docType === 'RETURN'">
            <strong>这张退货单关联的欠款是正数（合计 {{ yuan(order.debtCents) }}）</strong>，给客户多记了欠款。
            退货冲减欠款应记为负数，请到「地址账本」手工更正。
          </div>
          <div v-else>
            <strong>这张出库单关联的欠款金额（{{ yuan(order.debtCents) }}）与单据金额（{{ yuan(order.totalCents) }}）不一致</strong>，
            请到「地址账本」核对更正。
          </div>
        </div>
        <div v-if="order?.docType === 'REVERSAL'" class="sd-callout is-info">
          <div>
            红冲单是对原单
            <router-link :to="`/sales-orders/${order.sourceOrderId}`" class="sd-link tnum">{{ order.sourceOrderNo }}</router-link>
            的整单更正，两张单互相抵消，<strong>都不计入销售统计</strong>。
          </div>
        </div>

        <!-- 页签：明细 | 更多信息（原型 sales-workbench.html S2）。更多信息不影响库存和金额，过账后也能改 -->
        <nav v-if="editable || order" class="sd-tabs" role="tablist" aria-label="单据内容">
          <button
            type="button" role="tab" class="sd-tab" :class="{ on: activeTab === 'detail' }"
            :aria-selected="activeTab === 'detail'" @click="activeTab = 'detail'"
          >明细</button>
          <button
            type="button" role="tab" class="sd-tab" :class="{ on: activeTab === 'more' }"
            :aria-selected="activeTab === 'more'" @click="activeTab = 'more'"
          >
            <span>更多信息</span>
            <span v-if="moreDirty" class="sd-tab-dot" title="有没保存的修改" />
            <span v-else-if="moreFilled" class="sd-tab-count">{{ moreFilled }}</span>
          </button>
        </nav>
        <!-- ══ 编辑态：出库单草稿 ══ -->
        <template v-if="editable">
          <div v-show="activeTab === 'detail'">
            <section class="sd-body">
              <div class="sd-grid">
                <!-- 客户格：散客是下拉的第一项（零散购买、现场结清，不建档）；选了散客客户格显示散客标签，× 改回按客户开单 -->
                <div class="sd-field">
                  <label>客户 <span class="sd-req">*</span></label>
                  <SalesPartySelect
                    v-model:customer-id="form.customerId" :options="customerOptions" :is-walk-in="isWalkIn"
                    walk-in-hint="零散现结 · 不建档、不记欠款" creatable
                    @change="onCustomerChange" @walk-in="switchToWalkIn" @customer="switchToCustomer" @create="quickVisible = true"
                  />
                </div>
                <!-- 散客的地址现场填（不建档，地址只记在这张单上） -->
                <div v-if="isWalkIn" class="sd-field">
                  <label>送货地址</label>
                  <input v-model="form.address" class="sd-input" maxlength="100" placeholder="送货地址">
                </div>
                <div v-else class="sd-field">
                  <label>送货地址 <span class="sd-req">*</span></label>
                  <SalesLedgerSelect
                    ref="ledgerSelectRef" :selected="selectedLedger" :customer-id="form.customerId"
                    :customer-name="selectedCustomer?.name" exclude-walk-in
                    @pick="pickLedger"
                  />
                  <span v-if="allLedgersArchived" class="sd-desc is-err">
                    这个客户的地址全部已归档，不能开单。请先到「地址账本」恢复，或
                    <button type="button" class="sd-link-btn" @click="goAddAddress">新增送货地址</button>
                  </span>
                  <span v-else-if="selectedLedger?.status === 'ARCHIVED'" class="sd-desc is-err">
                    这个地址已归档，保存会被拒绝，请换一个地址，或
                    <button type="button" class="sd-link-btn" @click="goAddAddress">新增送货地址</button>
                  </span>
                  <span v-else-if="form.customerId" class="sd-desc">
                    欠款按地址记账、对账 ·
                    <button type="button" class="sd-link-btn" @click="goAddAddress">新增送货地址</button>
                  </span>
                </div>
                <div class="sd-field">
                  <label>日期 <span class="sd-req">*</span></label>
                  <input v-model="form.date" type="date" class="sd-input tnum">
                </div>
                <div class="sd-field">
                  <label>{{ isWalkIn ? '收货人 / 称呼' : '收货人' }}</label>
                  <input v-model="form.recipient" class="sd-input" :placeholder="isWalkIn ? '' : ''">
                </div>
                <div class="sd-field">
                  <label>收货电话 <span v-if="isWalkIn" class="sd-req">*</span></label>
                  <input ref="walkInPhoneRef" v-model="form.recipientPhone" class="sd-input tnum" :placeholder="isWalkIn ? '' : ''">
                  <span class="sd-legacy"><LegacyMatchButton ref="legacyButtonRef" v-bind="legacyEditMatch" /></span>
                </div>
                <div class="sd-field">
                  <label>出库仓库</label>
                  <div class="sd-val" :title="warehouseMismatch ? '这张单属于别的仓库；当前仓库在顶栏切换' : '一个门店对应一个仓库，这里不能改'">
                    <span>{{ warehouseName }}<span v-if="warehouseMismatch" class="is-warn-text">（非当前仓库）</span></span>
                  </div>
                </div>
                <div class="sd-field sd-span-3">
                  <label>备注</label>
                  <input v-model="form.remark" class="sd-input" placeholder="" maxlength="200">
                </div>
              </div>
            </section>

            <SalesOrderItemsEditor
              ref="editorRef" v-model="items" :customer-id="form.customerId" :warehouse-id="form.warehouseId"
              :legacy-price="legacyButtonRef?.available ?? false" @legacy-price="openLegacyPrice"
            />

            <section class="sd-totals">
              <div>
                <div class="sd-t-row"><span>行数</span><span class="val">{{ items.length }}</span></div>
                <div class="sd-t-row"><span>数量合计</span><span class="val">{{ draftTotals.qty }}</span></div>
                <div class="sd-t-row" :title="draftWeight.title || undefined"><span>总重量</span><span class="val">{{ draftWeight.text }}</span></div>
              </div>
              <div>
                <div class="sd-t-row"><span>货款</span><span class="val">{{ yuan(draftTotals.goodsCents) }}</span></div>
                <SalesFeeEditor v-model="fees" doc-type="OUT" :deposit="depositOptions" />
                <div class="sd-t-row is-summary">
                  <span>金额合计</span>
                  <span class="val" :class="{ 'is-err-text': draftTotals.actualCents < 0 }">{{ yuan(draftTotals.actualCents) }}</span>
                </div>
                <div class="sd-t-row is-grand">
                  <span>应付金额</span>
                  <span class="val" :class="{ 'is-err-text': draftTotals.cents < 0 }">{{ yuan(draftTotals.cents) }}</span>
                </div>
                <div class="sd-in-words">{{ draftTotals.cents < 0 ? '费用扣减后超过了货款' : `大写：${rmbUpper(draftTotals.cents)}` }}</div>
                <div v-if="draftPay" class="sd-pay-line" :class="draftPay.paid ? 'is-paid' : 'is-unpaid'">
                  <span>{{ draftPay.line }}</span>
                  <span v-if="draftPay.paid" class="t tnum">{{ yuan(paidSum(form.cashier.payments)) }}</span>
                </div>
              </div>
            </section>
          </div>
          <SalesMoreInfoForm
            v-show="activeTab === 'more'" v-model="form.moreInfo" :kind="moreInfoKind" :employees="employees"
            :salesperson-name="order?.salespersonName"
          />
        </template>

        <!-- ══ 查看态 ══ -->
        <template v-else-if="order">
          <div v-show="activeTab === 'detail'">
            <!-- 单头 -->
            <div class="sd-sec-head"><span>客户信息</span></div>
            <section class="sd-body">
              <div class="sd-grid">
                <div class="sd-field">
                  <label>客户</label>
                  <div class="sd-val"><SalesWalkInTag v-if="order.isWalkIn" /><template v-else>{{ order.customerName || '—' }}</template></div>
                </div>
                <div class="sd-field"><label>送货地址</label><div class="sd-val">{{ order.address || '—' }}</div></div>
                <div class="sd-field"><label>日期</label><div class="sd-val tnum">{{ order.date }}</div></div>
                <div class="sd-field"><label>{{ order.isWalkIn ? '收货人 / 称呼' : '收货人' }}</label><div class="sd-val">{{ order.recipient || '—' }}</div></div>
                <div class="sd-field">
                  <label>联系电话</label>
                  <div class="sd-val tnum sd-val-legacy">
                    <span>{{ order.recipientPhone || '—' }}</span>
                    <LegacyMatchButton v-bind="legacyViewMatch" />
                  </div>
                </div>
                <div class="sd-field">
                  <label>{{ order.docType === 'OUT' ? '出库仓库' : '入库仓库' }}</label>
                  <div class="sd-val">{{ order.warehouseName || '—' }}</div>
                </div>
                <div v-if="order.docType === 'RETURN'" class="sd-field"><label>退货原因</label><div class="sd-val">{{ order.reason || '—' }}</div></div>
                <template v-if="order.docType === 'REVERSAL'">
                  <div class="sd-field">
                    <label>原单</label>
                    <div class="sd-val"><router-link :to="`/sales-orders/${order.sourceOrderId}`" class="sd-link tnum">{{ order.sourceOrderNo }}</router-link></div>
                  </div>
                  <div class="sd-field"><label>红冲原因</label><div class="sd-val">{{ order.reason || '—' }}</div></div>
                </template>
                <!-- 整张单的备注：一直显示，没填写「—」（以前没填就整块不出现，像是没有这一项） -->
                <div class="sd-field sd-span-3"><label>备注</label><div class="sd-val" :class="{ muted: !order.remark }">{{ order.remark || '—' }}</div></div>
              </div>
            </section>

            <!-- 出库明细 -->
            <section v-if="order.docType === 'OUT'">
              <div class="sd-sec-head">
                <span>出库明细</span>
                <span class="sd-hint">{{ posted ? '已过账，只读 · 库位是过账时的批次库位' : '' }}</span>
              </div>
              <div class="sd-table-scroll sd-rows-scroll"><table class="sd-table">
                <colgroup>
                  <!-- 按内容定宽（单元格左右各留 12px），只有最后的「备注」不定宽、吸收剩余宽度：
                       编号 144 ≈ 14 个字符（13px 粗体约 8.5px/字），更长的省略、悬停看全；规格 / 品牌 180（现有规格最长约 11 个字）；库位 96（多库位截断悬停看全）；
                       出库量 104 = 4 位数 + 单位 + 换算图标；单价 100 =「¥9,999.00」；金额 110 =「¥99,999.00」 -->
                  <col style="width: 40px"><col style="width: 144px"><col style="width: 180px"><col style="width: 84px"><col style="width: 96px">
                  <col style="width: 104px"><col style="width: 100px"><col style="width: 110px"><col>
                </colgroup>
                <thead>
                  <tr><th class="num">#</th><th>编号</th><th>规格 / 品牌</th><th>色号</th><th>库位</th><th class="num">出库量</th><th class="num">单价</th><th class="num">金额</th><th>备注</th></tr>
                </thead>
                <tbody>
                  <tr v-for="(item, index) in order.items ?? []" :key="item.id">
                    <td class="num muted">{{ index + 1 }}</td>
                    <td class="strong tnum ellipsis" :title="item.code">{{ item.code }}</td>
                    <td class="ellipsis" :title="item.spec">{{ item.spec || '—' }}</td>
                    <td><span class="sd-batch" :class="{ 'is-df': item.colorCode === 'DF' }" :title="colorLabel(item.colorCode)">{{ colorLabel(item.colorCode) }}</span></td>
                    <td class="sd-loc-cell" :title="item.pickedLocation || item.location || item.locationSummary || undefined">
                      <span v-if="item.pickedLocation || item.location || item.locationSummary" class="sd-loc">{{ item.pickedLocation || item.location || item.locationSummary }}</span>
                      <span v-else class="sd-loc-none">未记库位</span>
                    </td>
                    <td class="num">
                      {{ item.qty }} <span class="muted">{{ item.unit }}</span>
                      <FluentIcon
                        v-if="itemConversions.get(item.id)" v-tooltip.top="conversionTip(itemConversions.get(item.id) ?? null)"
                        name="info" :size="14" class="sd-conv-icon"
                      />
                    </td>
                    <td class="num">¥{{ formatMoney(item.priceCents / 100) }}</td>
                    <td class="num strong">¥{{ formatMoney(item.amountCents / 100) }}</td>
                    <td class="ellipsis muted" :title="item.remark">{{ item.remark || '' }}</td>
                  </tr>
                </tbody>
              </table></div>
            </section>

            <!-- 退货明细（来源原单跟在每行下面） -->
            <section v-else-if="order.docType === 'RETURN'">
              <div class="sd-sec-head">
                <span>退货明细</span>
                <span class="sd-hint">{{ posted ? '已过账，库存已回补' : '过账后库存回补' }}</span>
              </div>
              <div class="sd-table-scroll sd-rows-scroll"><table class="sd-table">
                <colgroup>
                  <!-- 同出库单：按内容定宽，最后的「备注」吸收剩余宽度。退款 120 =「−¥99,999.00」 -->
                  <col style="width: 36px"><col style="width: 40px"><col style="width: 144px"><col style="width: 180px"><col style="width: 84px">
                  <col style="width: 104px"><col style="width: 100px"><col style="width: 120px"><col>
                </colgroup>
                <thead>
                  <tr><th class="expand-cell" /><th class="num">#</th><th>编号</th><th>规格 / 品牌</th><th>色号</th><th class="num">退货量</th><th class="num">单价</th><th class="num">退款</th><th>备注</th></tr>
                </thead>
                <tbody>
                  <template v-for="(item, index) in order.items ?? []" :key="item.id">
                    <tr>
                      <td class="expand-cell">
                        <button type="button" class="expand" :title="expandedSources.has(item.id) ? '收起来源原单' : '展开来源原单'" @click="toggleSources(item.id)">
                          <FluentIcon :name="expandedSources.has(item.id) ? 'chevron-down' : 'chevron-right'" :size="12" />
                        </button>
                      </td>
                      <td class="num muted">{{ index + 1 }}</td>
                      <td class="strong tnum ellipsis" :title="item.code">{{ item.code }}</td>
                      <td class="ellipsis" :title="item.spec">{{ item.spec || '—' }}</td>
                      <td><span class="sd-batch" :class="{ 'is-df': item.colorCode === 'DF' }" :title="colorLabel(item.colorCode)">{{ colorLabel(item.colorCode) }}</span></td>
                      <td class="num is-back">
                        +{{ item.qty }} <span class="muted">{{ item.unit }}</span>
                        <FluentIcon
                          v-if="itemConversions.get(item.id)" v-tooltip.top="conversionTip(itemConversions.get(item.id) ?? null)"
                          name="info" :size="14" class="sd-conv-icon"
                        />
                      </td>
                      <td class="num">¥{{ formatMoney(item.priceCents / 100) }}</td>
                      <td class="num strong">−¥{{ formatMoney(item.amountCents / 100) }}</td>
                      <td class="ellipsis muted" :title="item.remark">{{ item.remark || '' }}</td>
                    </tr>
                    <tr v-if="expandedSources.has(item.id)" class="is-sub">
                      <td />
                      <td colspan="8">
                        <div class="sd-alloc">
                          <div class="sd-alloc-title">来源原单</div>
                          <div v-for="source in item.sources ?? []" :key="source.orderId" class="sd-alloc-line">
                            <router-link :to="`/sales-orders/${source.orderId}`" class="sd-link tnum">{{ source.orderNo }}</router-link>
                            <span class="muted">{{ source.date }}</span>
                          </div>
                          <div v-if="!item.sources?.length" class="muted">{{ (item.untrackedQty ?? 0) > 0 ? '无（这个地址在新系统里没有出货记录，多为老系统时期卖的货）' : '无' }}</div>
                        </div>
                      </td>
                    </tr>
                  </template>
                </tbody>
              </table></div>
            </section>

            <!-- 红冲明细：冲出库单回补库存，冲退货单扣回库存 -->
            <section v-else>
              <div class="sd-sec-head">
                <span>红冲明细</span>
                <span class="sd-hint">与原单逐行相同，{{ reversesReturn ? '退回的货已全部从库存扣回' : '库存已全部退回' }}</span>
              </div>
              <div class="sd-table-scroll sd-rows-scroll"><table class="sd-table">
                <colgroup>
                  <!-- 同出库单：按内容定宽，最后的「备注」吸收剩余宽度 -->
                  <col style="width: 40px"><col style="width: 144px"><col style="width: 180px"><col style="width: 84px">
                  <col style="width: 104px"><col style="width: 100px"><col style="width: 110px"><col>
                </colgroup>
                <thead>
                  <tr><th class="num">#</th><th>编号</th><th>规格 / 品牌</th><th>色号</th><th class="num">{{ reversesReturn ? '扣回量' : '回补量' }}</th><th class="num">单价</th><th class="num">金额</th><th>备注</th></tr>
                </thead>
                <tbody>
                  <tr v-for="(item, index) in order.items ?? []" :key="item.id">
                    <td class="num muted">{{ index + 1 }}</td>
                    <td class="strong tnum ellipsis" :title="item.code">{{ item.code }}</td>
                    <td class="ellipsis" :title="item.spec">{{ item.spec || '—' }}</td>
                    <td><span class="sd-batch" :class="{ 'is-df': item.colorCode === 'DF' }" :title="colorLabel(item.colorCode)">{{ colorLabel(item.colorCode) }}</span></td>
                    <td class="num" :class="{ 'is-back': !reversesReturn }">
                      {{ reversesReturn ? '−' : '+' }}{{ item.qty }} <span class="muted">{{ item.unit }}</span>
                      <FluentIcon
                        v-if="itemConversions.get(item.id)" v-tooltip.top="conversionTip(itemConversions.get(item.id) ?? null)"
                        name="info" :size="14" class="sd-conv-icon"
                      />
                    </td>
                    <td class="num">¥{{ formatMoney(item.priceCents / 100) }}</td>
                    <td class="num">¥{{ formatMoney(item.amountCents / 100) }}</td>
                    <td class="ellipsis muted" :title="item.remark">{{ item.remark || '' }}</td>
                  </tr>
                </tbody>
              </table></div>
            </section>

            <!-- 合计 -->
            <section class="sd-totals">
              <div>
                <div class="sd-t-row"><span>行数</span><span class="val">{{ order.itemCount }}</span></div>
                <div class="sd-t-row">
                  <span>{{ order.docType === 'OUT' ? '出库数量' : order.docType === 'RETURN' ? '退货数量' : reversesReturn ? '扣回数量' : '回补数量' }}</span>
                  <span class="val" :class="{ 'is-back': order.docType === 'RETURN' || (order.docType === 'REVERSAL' && !reversesReturn) }">{{ order.docType === 'OUT' ? '' : reversesReturn ? '−' : '+' }}{{ order.totalQty }}</span>
                </div>
                <div class="sd-t-row" :title="orderWeight.title || undefined"><span>总重量</span><span class="val">{{ orderWeight.text }}</span></div>
              </div>
              <div>
                <!-- 货款一直显示；费用逐条列在货款下面，和编辑态同一个位置 -->
                <div class="sd-t-row">
                  <span>{{ order.docType === 'RETURN' ? '货款退款' : '货款' }}</span>
                  <span class="val">{{ order.docType === 'RETURN' ? '−' : '' }}{{ yuan(orderGoodsCents) }}</span>
                </div>
                <div v-for="(fee, index) in order.fees ?? []" :key="index" class="sd-t-row">
                  <span class="sd-fee-name">
                    {{ fee.name }}
                    <span v-if="fee.depositOrderNo" class="muted sd-fee-deposit" :title="`抵扣定金 ${depositLabel(fee)}`">{{ depositLabel(fee) }}</span>
                  </span>
                  <span class="val">{{ signedYuan(fee.amountCents) }}</span>
                </div>
                <template v-if="order.docType === 'OUT'">
                  <div class="sd-t-row is-summary">
                    <span>金额合计</span>
                    <span class="val">
                      <s v-if="order.reversedById">{{ yuan(orderActualCents) }}</s>
                      <template v-else>{{ yuan(orderActualCents) }}</template>
                    </span>
                  </div>
                  <div class="sd-t-row is-grand">
                    <span>{{ order.reversedById ? '应付金额（已红冲）' : '应付金额' }}</span>
                    <span class="val">
                      <s v-if="order.reversedById">{{ yuan(order.totalCents) }}</s>
                      <template v-else>{{ yuan(order.totalCents) }}</template>
                    </span>
                  </div>
                </template>
                <div v-else class="sd-t-row is-grand">
                  <span>{{ order.docType === 'RETURN' ? '退款合计' : '冲销金额' }}</span>
                  <span class="val">
                    <s v-if="order.reversedById">¥{{ formatMoney(order.totalCents / 100) }}</s>
                    <template v-else-if="order.docType === 'RETURN'">−¥{{ formatMoney(order.totalCents / 100) }}</template>
                    <span v-else class="muted">(¥{{ formatMoney(order.totalCents / 100) }})</span>
                  </span>
                </div>
                <div class="sd-in-words">{{ order.docType === 'REVERSAL' ? '不计入销售统计' : `大写：${rmbUpper(order.totalCents)}` }}</div>
              </div>
            </section>

            <SalesDocTimeline v-if="order.timeline?.length" :events="order.timeline" :order-id="order.id" />
          </div>
          <div v-show="activeTab === 'more'">
            <SalesMoreInfoForm
              v-model="moreDraft" :kind="moreInfoKind" :employees="employees"
              :salesperson-name="order.salespersonName" :disabled="moreReadonly"
            />
            <div v-if="!moreReadonly" class="sd-more-bar">
              <span class="sd-hint">不影响库存和金额，过账后也能改</span>
              <Button size="small" :disabled="!moreDirty" :loading="moreSaving" @click="saveMoreInfo">
                <FluentIcon name="save" :size="13" />
                <span>保存</span>
                <span class="sd-kbd">Ctrl+S</span>
              </Button>
            </div>
          </div>
        </template>
      </main>
    </div>

    <QuickCustomerDialog
      :visible="quickVisible" allow-deposit-fill @created="onQuickCreated" @close="quickVisible = false"
    />

    <!-- 打印版式：屏幕上不显示，打印时才露出来 -->
    <SalesPrintSheet v-if="printable && order" :order="order" />
    <!-- 四联针式版式：不显示，打印 / 导出 JPG 时取每页 HTML -->
    <div v-if="printable && order" class="sd-dot-source" aria-hidden="true">
      <DotMatrixSheet ref="dotSheet" :layout="dotLayouts[dotKind]" :kind="dotKind" :order="order" :company="companyInfo" />
    </div>
    <PrintModeDialog
      v-if="printable && order"
      v-model:visible="printDialogVisible" :order-no="order.orderNo" :summary="printSummary"
      :page-count="dotSheet?.pageCount ?? 1" :choice="printChoice" :busy="printing" @confirm="runPrint"
    />

    <ReversalConfirmModal
      v-if="reversalPreview"
      :visible="reversalVisible"
      :kind="reversalPreview.order.docType === 'RETURN' ? 'salesReturn' : 'sales'"
      :order-no="reversalPreview.order.orderNo"
      :party-name="reversalPreview.order.customerName"
      :stock-lines="reversalPreview.stockLines"
      :linked-debts="reversalPreview.linkedDebts"
      :has-payment-entries="reversalPreview.hasPaymentEntries"
      :negative-line-count="reversalPreview.negativeLineCount"
      :busy="reversalBusy"
      @confirm="doReverse"
      @close="reversalVisible = false"
    />
  </div>
</template>

<style scoped src="../components/sales/sales-doc.css"></style>
<style scoped>
/* 四联针式版式只当打印 / 导出的数据源，屏幕上不显示 */
.sd-dot-source { display: none; }
.sd-fee-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sd-fee-deposit { margin-left: 4px; font-size: var(--fui-fs-xs); }
.sd-loc-cell { overflow: hidden; }
.sd-alloc-line { grid-template-columns: 190px auto; justify-content: start; }
.sd-actions :deep(.p-button) { gap: 6px; }
.sd-actions .sd-kbd { margin-left: 2px; }
/*
 * 查看态明细在表格里滚动，看行不用滚整个页面：高度 = 视口减去上方单头、客户信息大约占的高度，
 * 至少留 6 行左右（240px）。表头吸顶。只用在查看态——编辑态的行内下拉放进滚动容器会被裁掉
 */
.sd-rows-scroll { max-height: max(240px, calc(100vh - 460px)); overflow-y: auto; }
.sd-rows-scroll .sd-table th { position: sticky; top: 0; z-index: 1; }
/* 收货电话下面的相关单据入口及来源张数；无历史库也能查询本系统 */
.sd-legacy { display: flex; }
.sd-legacy:empty { display: none; }
.sd-val-legacy { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
/* 金额合计（含费用、不扣定金）在应付金额上方，与上方费用区用分割线隔开；紧接其下的应付金额不再重复画线 */
.sd-t-row.is-summary {
  margin-top: 6px;
  padding-top: 10px;
  border-top: 1px solid var(--fui-stroke-2);
  font-size: var(--fui-fs-md);
  font-weight: 500;
  color: var(--fui-text-2);
}
.sd-t-row.is-summary .val { font-size: var(--fui-fs-lg); font-weight: 600; }
.sd-t-row.is-summary + .sd-t-row.is-grand { margin-top: 0; padding-top: 4px; border-top: none; }
.sd-t-row .val.is-err-text { color: var(--fui-danger-fg); }
</style>
