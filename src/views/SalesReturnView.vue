<script setup lang="ts">
/**
 * 销售退货页 /sales-orders/returns/new（可带 ?ledgerId=）与 /sales-orders/returns/:id/edit（改退货草稿）。
 * 原型见 specs/002-inventory/prototypes/sales-v3.html v3.2。
 *
 * **按地址退货、不分摊到出库单**：一个工地完工后余料一起退回，货天然跨很多张单。
 * 退货明细**不预先载入**，只列用户要退的那几行：
 * · 从某张出库单点「开销售退货」进来（?orderId=）：只载入那张单开过的「编号 × 色号」；
 * · 单独打开：选客户 → 选地址后表里只有一行空白行（下方「新增行」再加），编号列是带搜索的下拉框，在这个地址的出货记录里查（含这段文字的编号）：
 *   唯一命中直接加一行，多个就在候选弹窗里挑一个（和出库单一样，不会整批加进退货列表）；选错了的行可以删掉；
 * 每行可退量 = 这个地址累计已售 − 已退（按地址汇总）；填「本次退货」，核对单价——默认取这个地址
 * **最近一次出货**的单价，可以改。来源原单只用于追溯（展开行可看），不参与可退量计算。一次退货出一张 XSTHD 单。
 * 保存出来是草稿；「保存并打印 / 仅过账不打印」跳到单据页带 ?post=1，过账确认在那里走同一套流程（过账后不再追问冲减欠款，要冲的到查看页「地址账本欠款」里自己冲）。
 *
 * 散客（和出库单一样）：新建时客户行上方有「客户开单 | 散客」开关。散客退货挂系统内置的「散客」地址，
 * 没有可追溯的购买记录，所以**不限制是否买过、不限数量**（核对靠开单员认实物）：
 * · 新建：输入编号回车，从商品库里添加（和开销售单一样在所有商品里找），价格默认取开单取价，可改；
 * · 从散客销售单点「开销售退货」进来：载入那张单开过的编号，累计已售 / 已退仅供参考；
 * 散客没有欠款可冲，
 * 必须当场退款：未退款可以存草稿；过账时还是未退款会被拦下并提示，由用户自己到收银台点「已退款」（后端过账时也拦）。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import Button from 'primevue/button'
import SplitButton from 'primevue/splitbutton'
import SalesLedgerSelect from '../components/sales/SalesLedgerSelect.vue'
import SalesFeeEditor from '../components/sales/SalesFeeEditor.vue'
import SalesCashierCard from '../components/sales/SalesCashierCard.vue'
import LocationPicker from '../components/stock/LocationPicker.vue'
import { paidSum, payStatusView } from '../domain/salesPresentation'
import {
  conversionRowOf, feeDraftFrom, feeErrors, feeTotalCents, toFeeDtos, type SalesColorChoice, type SalesFeeDraft,
} from '../components/sales/salesDraft'
import {
  createSalesReturn,
  getSalesLedger,
  getSalesOrder,
  getWalkInLedger,
  prepareLedgerReturn,
  searchSalesGoods,
  searchSalesLedgers,
  updateSalesReturn,
} from '../services/salesService'
import { getCustomers } from '../services/debtService'
import { apiGet } from '../services/api'
import { getPaymentMethods, getStorageLocations } from '../services/settingsService'
import { usePermissions } from '../composables/usePermissions'
import { useCurrentWarehouse, useWarehouseSwitchGuard } from '../composables/useCurrentWarehouse'
import { useAppToast } from '../composables/useAppToast'
import { useSalesConfirm } from '../composables/useSalesConfirm'
import { formatMoney, rmbUpper, tryMoneyToCents } from '../utils/money'
import { todayIso } from '../utils/date'
import type {
  AttendanceEmployee,
  Customer,
  Ledger,
  LedgerReturnable,
  LedgerReturnableLine,
  SalesCashierValue,
  SalesGoodsOption,
  SalesLedgerOption,
  SalesOrder,
} from '../types'
import SalesGoodsAdvancedSearch from '../components/sales/SalesGoodsAdvancedSearch.vue'
import SalesPartySelect from '../components/sales/SalesPartySelect.vue'
import SalesColorSelect from '../components/sales/SalesColorSelect.vue'
import SalesMoreInfoForm from '../components/sales/SalesMoreInfoForm.vue'
import { getAttendanceEmployees } from '../services/attendanceService'
import { getAuthUser } from '../services/authSession'
import { emptyMoreInfo, filledMoreInfoCount, moreInfoOf, toMoreInfoDto } from '../domain/salesMoreInfo'
import { useColorLabel } from '../composables/useColorLabel'
import { useSalesConversion } from '../composables/useSalesConversion'
import LegacyMatchButton from '../components/legacy/LegacyMatchButton.vue'

const { colorLabel } = useColorLabel()

/** 「完工退货」覆盖 95% 的场景，默认选中；原因整体选填，再点一次可取消 */
const REASONS = ['完工退货', '色差', '破损', '多发', '客户取消', '规格不符']

const route = useRoute()
const router = useRouter()
const appToast = useAppToast()
const { askDiscard } = useSalesConfirm()
const { canCreateOutbound } = usePermissions()

const editing = ref<SalesOrder | null>(null)
const isEdit = computed(() => route.path.endsWith('/edit'))

const customers = ref<Customer[]>([])
/** 退回的仓库不在本页选，跟着顶栏的「当前仓库」走；编辑已保存的草稿以单据上存的仓库为准 */
const { warehouses, currentWarehouseId, ensureCurrentWarehouse } = useCurrentWarehouse()
const warehouseId = ref(0)
const warehouseName = computed(() => warehouses.value.find(w => w.id === warehouseId.value)?.name ?? '')
const warehouseMismatch = computed(() => Boolean(warehouseId.value) && warehouseId.value !== currentWarehouseId.value)
/** 选中的送货地址。地址账本有几百上千个，不整表加载：下拉里边搜边取，这里只留选中的这一个 */
const selectedLedger = ref<SalesLedgerOption | null>(null)
const ledgerSelectRef = ref<InstanceType<typeof SalesLedgerSelect> | null>(null)
const customerId = ref(0)
const ledgerId = ref(0)
/** 系统内置的「散客」地址账本。取不到（接口失败）时开关仍可点，点的时候再取并说明原因 */
const walkInLedger = ref<SalesLedgerOption | null>(null)
const isWalkIn = computed(() => walkInLedger.value != null && customerId.value === walkInLedger.value.customerId)
const prepared = ref<LedgerReturnable | null>(null)
const loading = ref(false)
const saving = ref(false)

const date = ref(todayIso())
const reason = ref('完工退货')
const remark = ref('')
/** 散客退货单的送货地址（现场填）；普通客户的地址跟着所选地址账本走，不用这个 */
const walkInAddress = ref('')
/** 散客退货单的退货人 / 联系电话（现场填）；普通客户取地址账本，只读 */
const walkInRecipient = ref('')
const walkInRecipientPhone = ref('')
/** 「更多信息」页签：业务员、业务备注、送货信息，随退货草稿一起保存 */
const moreInfo = ref(emptyMoreInfo())
/** 考勤打卡里的人员，业务员候选 */
const employees = ref<AttendanceEmployee[]>([])
const activeTab = ref<'detail' | 'more'>('detail')
const moreFilled = computed(() => filledMoreInfoCount(moreInfo.value))
/** 新建退货单默认业务员 = 考勤人员里和当前登录账号同名的那个；没有就空着 */
function defaultSalespersonId() {
  const name = getAuthUser()?.displayName?.trim()
  return (name && employees.value.find(employee => employee.name.trim() === name)?.id) || 0
}
const walkInPhoneRef = ref<HTMLInputElement | null>(null)
/** 收银台：payments 为空 = 未退款；各笔之和 + 抹零 = 退款合计（组合退款 + 抹零，见 SalesPayPopover） */
const emptyCashier = (): SalesCashierValue => ({ payments: [], roundOffCents: 0 })
const cashier = ref<SalesCashierValue>(emptyCashier())
const paymentMethods = ref<string[]>([])
/** 本次退货量 / 单价 / 行备注（原样保存输入）。key = keyOf(line) */
const qtyMap = ref<Record<string, string>>({})
const priceMap = ref<Record<string, string>>({})
const remarkMap = ref<Record<string, string>>({})
const fees = ref<SalesFeeDraft[]>([])
const expanded = ref<Set<string>>(new Set())
const search = ref('')
/** 编号框查到的候选（弹窗里挑一个加进退货列表）；空 = 弹窗关着 */
const candidates = ref<LedgerReturnableLine[]>([])
/** 散客在商品库里搜到的候选（候选浮层）与「高级搜索」弹窗；和 candidates 不会同时开着 */
const goodsOptions = ref<SalesGoodsOption[]>([])
const advancedVisible = ref(false)
const advancedCode = ref('')
const tableRef = ref<HTMLElement | null>(null)
const popRef = ref<HTMLElement | null>(null)
const popStyle = ref<Record<string, string>>({})
const qtyInputs = ref<Record<string, HTMLInputElement | null>>({})
const priceInputs = ref<Record<string, HTMLInputElement | null>>({})
const remarkInputs = ref<Record<string, HTMLInputElement | null>>({})
/**
 * 编号列是「带搜索的下拉框」（原型 sales-workbench.html S2 的 Add Row）：哪一行的编号格正在输入。
 * key = keyOf(line)；BLANK = 末尾的空白行；null = 都没在输入。同一时刻只有一个编号框在搜。
 */
const BLANK = 'blank'
const activeKey = ref<string | null>(null)
/** 点「新增行」加出来的空白行，选了商品才进退货清单；选好地址、清单还空着时总留一行 */
const blankRow = ref(false)
/** 候选里用 ↑↓ 选中的那一项；-1 = 没选，回车按编号查 */
const highlight = ref(-1)
watch(() => [candidates.value, goodsOptions.value], () => { highlight.value = -1 })

/** 回车链：本次退货 → 单价 → 备注 → 新增一行 */
function focusPrice(line: LedgerReturnableLine) {
  const input = priceInputs.value[keyOf(line)]
  input?.focus()
  input?.select()
}

function focusRemark(line: LedgerReturnableLine) {
  const input = remarkInputs.value[keyOf(line)]
  input?.focus()
  input?.select()
}

/** 正在输入的那个编号框 */
function codeInput() {
  return tableRef.value?.querySelector<HTMLInputElement>('.code-input.is-active') ?? null
}

/** 点某一行的编号（或空白行）开始搜：已有的行带出原编号并全选，直接打字就是换一个 */
async function startEdit(key: string, code = '') {
  if (activeKey.value !== key) {
    activeKey.value = key
    search.value = code
    closeCandidates()
  }
  await nextTick()
  const input = codeInput()
  input?.focus()
  input?.select()
}

let searchTimer: ReturnType<typeof setTimeout> | undefined
function stopEdit() {
  clearTimeout(searchTimer)
  activeKey.value = null
  search.value = ''
  closeCandidates()
}

/** 「新增行」：末尾加一行空白行（已经有空白行就不再加），光标落在它的编号框上 */
function addRow() {
  if (!ledgerId.value) {
    appToast.warn('请先选择客户和送货地址', '选好地址后再输入编号查找要退的货', 2500)
    return
  }
  blankRow.value = true
  void startEdit(BLANK)
}

/**
 * 从商品库添加的行没有出货记录（free）：散客的行，以及这个地址在新系统里没卖过的（老系统时期卖的货，2026-10-24）。
 * 累计已售 / 已退 / 可退不适用，整行都记成无出货记录
 */
type ReturnLine = LedgerReturnableLine & { free?: boolean; rowId?: number }
/**
 * 退回的货分放几处时，同色号按库位分几行（2026-10-23），各放回各的库位；同一商品（同色号同库位也行）
 * 也可以再开一行（2026-10-25），所以行不能拿 编号 × 色号 × 库位 当 key：进表时发一个 rowId（withRowId），
 * 数量、单价、展开状态都按它存。
 */
let rowSeq = 0
const withRowId = (line: ReturnLine): ReturnLine => ({ ...line, rowId: ++rowSeq })
const keyOf = (line: LedgerReturnableLine) => `row-${(line as ReturnLine).rowId ?? 0}`
/** 候选浮层里的一项（还没进表，没有 rowId） */
const candidateKey = (line: LedgerReturnableLine) => `${line.goodsId}|${line.colorCode}|${line.location}`
const colorKeyOf = (line: { goodsId: number; colorCode: string }) => `${line.goodsId}|${line.colorCode}`
const sameLine = (a: LedgerReturnableLine, b: LedgerReturnableLine) =>
  a.goodsId === b.goodsId && a.colorCode === b.colorCode && a.location === b.location

/* ── 脏检查 ── */
const snapshot = ref('')
function serialize() {
  return JSON.stringify({
    ledgerId: ledgerId.value, warehouseId: warehouseId.value, date: date.value, reason: reason.value,
    remark: remark.value, address: walkInAddress.value, recipient: walkInRecipient.value, recipientPhone: walkInRecipientPhone.value, moreInfo: moreInfo.value, cashier: cashier.value, qty: qtyMap.value, price: priceMap.value, lineRemark: remarkMap.value, fees: fees.value,
  })
}
const dirty = computed(() => snapshot.value !== '' && serialize() !== snapshot.value)
function markClean() {
  snapshot.value = serialize()
}
useWarehouseSwitchGuard(() => (dirty.value ? '退货单里有未保存的修改。请先保存草稿或取消后再切换仓库。' : false))
watch(currentWarehouseId, id => {
  if (editing.value || warehouseId.value === id) return
  const wasDirty = dirty.value
  warehouseId.value = id
  if (!wasDirty) markClean()
})
onBeforeRouteLeave(() => (dirty.value ? askDiscard(() => save(false, false, true)) : true))

/* ── 客户 / 地址 ── */
const customerOptions = computed(() => customers.value.map(c => ({ label: c.name, value: c.id, subtext: c.phone })))
/**
 * 已归档的地址**也列出来**（SalesLedgerSelect 的 include-archived）：工地完工 → 退余料 → 归档，顺序不一定。
 * 归档的账本只是不能再记账，退货本身没问题（冲减欠款那一步会失败并说明）。
 */
const selectedCustomerName = computed(() => customers.value.find(c => c.id === customerId.value)?.name ?? '')
const accountLedgers = ref<Ledger[]>([])
const accountLoading = ref(false)
const accountError = ref(false)
const accountDebt = computed(() => accountLedgers.value.reduce((sum, ledger) => sum + Math.max(0, Math.round(ledger.total * 100)), 0))
const accountCredit = computed(() => accountLedgers.value.reduce((sum, ledger) => sum + Math.max(0, -Math.round(ledger.total * 100)), 0))
const debtAddressCount = computed(() => accountLedgers.value.filter(ledger => Math.round(ledger.total * 100) > 0).length)
const addressBalance = computed(() => accountLedgers.value.find(ledger => ledger.id === ledgerId.value)?.total ?? null)
let accountRequest = 0
async function loadCustomerAccount() {
  const request = ++accountRequest
  const id = customerId.value
  accountLedgers.value = []
  accountError.value = false
  accountLoading.value = false
  if (!id || isWalkIn.value) return
  accountLoading.value = true
  try {
    const ledgers = await apiGet<Ledger[]>(`/api/debt/ledgers?customerId=${id}`)
    if (request === accountRequest) accountLedgers.value = ledgers
  } catch {
    if (request === accountRequest) accountError.value = true
  } finally {
    if (request === accountRequest) accountLoading.value = false
  }
}
watch([customerId, isWalkIn], () => { void loadCustomerAccount() }, { immediate: true })
/** 收货人 / 电话只读：新建时取地址账本（后端建单也是从账本带）；编辑草稿时取单上已存的那份，改账本不会回写 */
const recipient = computed(() => (editing.value ? editing.value.recipient : selectedLedger.value?.recipient) || '—')
const recipientPhone = computed(() => (editing.value ? editing.value.recipientPhone : selectedLedger.value?.recipientPhone) || '—')

/* ── 散客 ── */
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
  // 收银台回到「未退款」：散客必须当场退款，但方式和金额由用户自己在收银台确认
  cashier.value = emptyCashier()
  walkInAddress.value = ''
  walkInRecipient.value = ''
  walkInRecipientPhone.value = ''
  await pickLedger(ledger)
}

function switchToCustomer() {
  if (!isWalkIn.value) return
  walkInAddress.value = ''
  walkInRecipient.value = ''
  walkInRecipientPhone.value = ''
  customerId.value = 0
  ledgerId.value = 0
  selectedLedger.value = null
  prepared.value = null
  cashier.value = emptyCashier()
  resetLines()
  void nextTick(() => ledgerSelectRef.value?.focus())
}

async function onCustomerChange() {
  const id = customerId.value
  selectedLedger.value = null
  ledgerId.value = 0
  prepared.value = null
  resetLines()
  if (!id) return
  // 一个客户名下的地址不多，一次取完；只有一个地址、或只有一个没归档的，就直接选上——多点一次没有信息量
  const own = await searchSalesLedgers({ customerId: id, includeArchived: true, limit: 100 })
  if (customerId.value !== id) return
  const active = own.filter(l => l.status !== 'ARCHIVED')
  const only = own.length === 1 ? own[0] : active.length === 1 ? active[0] : null
  if (only) await pickLedger(only)
}

/** 选地址 = 同时定客户：地址只属于一个客户 */
async function pickLedger(ledger: SalesLedgerOption | null) {
  if (ledger) customerId.value = ledger.customerId
  selectedLedger.value = ledger
  ledgerId.value = ledger?.id ?? 0
  resetLines()
  loadLines()
}

function resetLines() {
  qtyMap.value = {}
  priceMap.value = {}
  remarkMap.value = {}
  expanded.value = new Set()
  blankRow.value = false
  stopEdit()
}

/** 明细不预载出库记录：先给一个空清单 */
function emptyPrepared(): LedgerReturnable {
  return {
    ledgerId: ledgerId.value,
    customerId: customerId.value,
    customerName: selectedLedger.value?.customer ?? '',
    address: selectedLedger.value?.address ?? '',
    ledgerStatus: 'ACTIVE',
    lines: [],
    totalReturnableQty: 0,
  }
}

/**
 * 并进现有清单，每行发一个 rowId。返回真正新增的行（带 rowId）。
 * at：插到第几行（在哪一行选的商品就落在哪一行），这时不去重——同一商品可以再开一行；
 * 不给就是整批载入（按编号、色号排序）：表里已经有的「编号 × 色号」不再加，草稿按库位分的几行由 applyDraftItems 展开
 */
function mergeLines(found: ReturnLine[], at?: number) {
  const current = prepared.value ?? emptyPrepared()
  const known = new Set(at === undefined ? current.lines.map(colorKeyOf) : [])
  const added = found
    .filter(line => at !== undefined || (!known.has(colorKeyOf(line)) && Boolean(known.add(colorKeyOf(line)))))
    .map(withRowId)
  const next = [...current.lines]
  if (at === undefined) {
    next.push(...added)
    next.sort((a, b) => a.code.localeCompare(b.code) || a.colorCode.localeCompare(b.colorCode) || a.location.localeCompare(b.location))
  } else {
    next.splice(Math.min(at, next.length), 0, ...added)
  }
  prepared.value = { ...current, lines: next }
  return added
}

/** 没有出货记录的行（散客从商品库添加 / 编辑草稿时还原）：累计已售等都是 0，界面显示「—」，不限数量 */
function freeLine(
  goods: {
    goodsId: number; code: string; spec: string; unit: string; colorCode: string; brand?: string; location?: string
    specId?: number; goodsSpec?: string
  },
  priceCents: number,
): ReturnLine {
  return {
    goodsId: goods.goodsId, code: goods.code, spec: goods.spec, brand: goods.brand ?? '', location: goods.location ?? '',
    specId: goods.specId ?? 0, goodsSpec: goods.goodsSpec ?? '',
    unit: goods.unit, colorCode: goods.colorCode,
    soldQty: 0, returnedQty: 0, returnableQty: 0, lastPriceCents: priceCents, lastOrderNo: '', sources: [], free: true,
  }
}

/**
 * 在商品库里找（和开销售单一样在所有商品里找，不限于卖出过的）。散客只走这里；
 * 其他客户在出货记录里找不到时也走这里——老系统时期卖的货，按无出货记录退（2026-10-24）。
 * 单价是这位客户现在的售价（同开出库单的取价链）
 */
function findCatalogGoods(code: string) {
  return searchSalesGoods(code, customerId.value || undefined, warehouseId.value || undefined)
}

/** 普通客户：在这个地址的出货记录里找（含这段文字的编号） */
async function findLedgerLines(code: string) {
  return (await prepareLedgerReturn(ledgerId.value, code, warehouseId.value || undefined)).lines
}

/** 边输边搜：停顿一下再查，只把候选列出来，不自动加行 */
function onCodeInput() {
  clearTimeout(searchTimer)
  const code = search.value.trim()
  if (!code || !ledgerId.value) {
    closeCandidates()
    return
  }
  const walkIn = isWalkIn.value
  searchTimer = setTimeout(async () => {
    try {
      // 先在这个地址的出货记录里找；找不到（老系统时期卖的货）就列商品库
      const sold = walkIn ? [] : await findLedgerLines(code)
      const catalog = sold.length ? [] : await findCatalogGoods(code)
      // 结果回来时人已经改了字或点到别处：作废
      if (code !== search.value.trim() || document.activeElement !== codeInput()) return
      candidates.value = sold
      goodsOptions.value = catalog
    } catch { /* 边输边搜失败不打扰，回车时会报 */ }
  }, 300)
}

/**
 * 编号框回车：用 ↑↓ 选中了候选就加它；否则散客从商品库添加，其他客户先在这个地址的出货记录里查，
 * 查不到再从商品库添加（记成无出货记录）——唯一命中直接加一行，多个就列在候选浮层里挑
 * （浮层底部「高级搜索」复用出库单的弹窗）。
 */
async function onSearchEnter() {
  clearTimeout(searchTimer)
  if (!ledgerId.value) {
    appToast.warn('请先选择客户和退货地址', '选好地址后再输入编号查找要退的货', 2500)
    return
  }
  const option = goodsOptions.value[highlight.value]
  if (option) return pickGoods(option)
  const candidate = candidates.value[highlight.value]
  if (candidate) return pickCandidate(candidate)
  const code = search.value.trim()
  closeCandidates()
  if (!code) return
  try {
    const found = isWalkIn.value ? [] : await findLedgerLines(code)
    if (found.length === 1) await pickCandidate(found[0])
    // 等结果回来的这会儿人已经点到别处去了：不再弹一个没人要的列表（回车可以重新查）
    else if (found.length > 1) candidates.value = document.activeElement === codeInput() ? found : []
    else await showCatalog(code)
  } catch (err) {
    appToast.error('查找商品失败', err)
  }
}

/** 从商品库找：唯一命中直接加，多个列出来挑 */
async function showCatalog(code: string) {
  const options = await findCatalogGoods(code)
  if (!options.length) appToast.warn('商品库里没有这个编号', code, 2500)
  else if (options.length === 1) await pickGoods(options[0])
  else goodsOptions.value = document.activeElement === codeInput() ? options : []
}

/** 出货记录候选浮层底部「从商品库添加」：要退的不是这个地址在新系统里卖的（老系统时期卖的货） */
async function switchToCatalog() {
  const code = search.value.trim()
  candidates.value = []
  highlight.value = 0
  try {
    goodsOptions.value = await findCatalogGoods(code)
    if (!goodsOptions.value.length) appToast.warn('商品库里没有这个编号', code, 2500)
  } catch (err) {
    appToast.error('查找商品失败', err)
  }
}

/** ↑↓ 在候选里移动 */
function moveHighlight(step: number) {
  const count = goodsOptions.value.length || candidates.value.length
  if (!count) return
  highlight.value = (highlight.value + step + count) % count
  void nextTick(() => popRef.value?.querySelector('.is-hl')?.scrollIntoView({ block: 'nearest' }))
}

function onCodeEsc() {
  if (candidates.value.length || goodsOptions.value.length) closeCandidates()
  else stopEdit()
}

/**
 * 选中的商品落到正在输入的那一行：空白行 = 加一行（表里已经有同一商品也照样加）；
 * 已有的行 = 换成这个商品（本次退货量留着，单价按新商品默认）。光标落到「本次退货」框。
 * 只是换色号（同一编号）时，手填的单价也留着。target 默认是正在输入编号的那一行。
 */
async function placeLine(line: ReturnLine, target = activeKey.value) {
  stopEdit()
  const replacing = target && target !== BLANK ? target : null
  // 在哪一行选的就落在哪一行：换商品留在原位，空白行里选的接在最后
  const index = replacing ? lines.value.findIndex(l => keyOf(l) === replacing) : -1
  const old = index >= 0 ? lines.value[index] : undefined
  let key = old ? keyOf(old) : ''
  // 在这一行里选了它本来的商品：什么都不变
  if (!old || !sameLine(old, line)) {
    const carried = replacing ? qtyMap.value[replacing] : undefined
    const carriedPrice = old?.goodsId === line.goodsId ? priceMap.value[replacing!] : undefined
    const carriedRemark = replacing ? remarkMap.value[replacing] : undefined
    if (old) removeLine(old)
    const [added] = mergeLines([line], index >= 0 ? index : lines.value.length)
    key = keyOf(added)
    if (carried !== undefined) qtyMap.value = { ...qtyMap.value, [key]: carried }
    if (carriedPrice !== undefined) priceMap.value = { ...priceMap.value, [key]: carriedPrice }
    if (carriedRemark !== undefined) remarkMap.value = { ...remarkMap.value, [key]: carriedRemark }
    if (!replacing) blankRow.value = false
  }
  await nextTick()
  qtyInputs.value[key]?.focus()
}

/**
 * 色号下拉的候选：同一编号的各色号。散客从商品库取（带库位），其他客户从这个地址的出货记录取（带可退量，已退完的不能选）。
 */
async function loadColors(line: LedgerReturnableLine): Promise<SalesColorChoice<ReturnLine>[]> {
  if (isWalkIn.value) {
    const options = (await findCatalogGoods(line.code)).filter(option => option.goodsId === line.goodsId)
    // 同一色号分放几处时每处一项：选的那一处就是退回的货放回去的地方
    return options.map(option => ({
      colorCode: option.colorCode,
      side: option.location || '未记库位',
      key: `${option.colorCode}|${option.location}`,
      current: option.colorCode === line.colorCode && option.location === line.location,
      value: freeLine(option, option.priceCents ?? 0),
    }))
  }
  const [found, catalog] = await Promise.all([findLedgerLines(line.code), findCatalogGoods(line.code)])
  const sold = found.filter(item => item.goodsId === line.goodsId)
  // 这个地址卖过的色号在前（带可退量）；商品库里其他色号接在后面，选了按无出货记录退
  const seen = new Set(sold.map(item => item.colorCode))
  const others = catalog.filter(option => option.goodsId === line.goodsId && !seen.has(option.colorCode) && seen.add(option.colorCode))
  return [
    ...sold.map(item => ({
      colorCode: item.colorCode,
      side: item.returnableQty <= 0 ? '已退完 · 再退记无出货记录' : `可退 ${item.returnableQty} ${item.unit}`,
      value: item as ReturnLine,
    })),
    ...others.map(option => ({
      colorCode: option.colorCode,
      side: '没卖过 · 无出货记录',
      value: freeLine(option, option.priceCents ?? 0),
    })),
  ]
}

function pickColor(line: LedgerReturnableLine, choice: SalesColorChoice<ReturnLine>) {
  void placeLine(choice.value, keyOf(line))
}

/**
 * 从商品库选中一个商品。这个地址在新系统里卖过同一批（编号 × 色号）的，按出货记录那一行退
 * （可退量、上次出货价都在）；没卖过的整行记成无出货记录，单价取客户现在的售价
 */
async function pickGoods(option: SalesGoodsOption) {
  if (!isWalkIn.value) {
    const sold = (await findLedgerLines(option.code))
      .find(line => line.goodsId === option.goodsId && line.colorCode === option.colorCode)
    if (sold) return placeLine({ ...sold, location: option.location || sold.location })
  }
  return placeLine(freeLine(option, option.priceCents ?? 0))
}

/** 候选浮层底部的「高级搜索」：把已输入的编号带进去，选中的商品还是落到正在输入的那一行 */
function openAdvanced() {
  advancedCode.value = search.value
  goodsOptions.value = []
  advancedVisible.value = true
}

function pickFromAdvanced(option: SalesGoodsOption) {
  advancedVisible.value = false
  void pickGoods(option)
}

function closeAdvanced() {
  advancedVisible.value = false
  stopEdit()
}

/** 品牌、供货商合成一列：「品牌 · 供货商」，缺哪个就只显示另一个，都没有显示「—」 */
const brandSupplier = (option: SalesGoodsOption) => [option.brand, option.supplierName].filter(Boolean).join(' · ') || '—'

/** 把这几个「编号 × 色号」从这个地址的出货记录里查出来并进清单（累计已售 / 已退 / 可退按地址汇总） */
async function loadLinesFor(wanted: Array<{ goodsId: number; code: string; colorCode: string }>) {
  const keys = new Set(wanted.map(colorKeyOf))
  const codes = [...new Set(wanted.map(item => item.code))]
  const results = await Promise.all(codes.map(code => prepareLedgerReturn(ledgerId.value, code, warehouseId.value || undefined)))
  mergeLines(results.flatMap(result => result.lines).filter(line => keys.has(colorKeyOf(line))))
}

/** 从出库单点退货进来：只载入那张单开过的「编号 × 色号」，不列这个地址的其他出库记录 */
async function loadOrderLines(orderId: number) {
  try {
    const source = await getSalesOrder(orderId)
    // 从散客出库单开退货：送货地址照原单带过来，可以改
    if (source.isWalkIn && !walkInAddress.value) walkInAddress.value = source.address
    if (source.isWalkIn && !walkInRecipient.value) walkInRecipient.value = source.recipient
    if (source.isWalkIn && !walkInRecipientPhone.value) walkInRecipientPhone.value = source.recipientPhone
    // 业务员默认跟原单走（人还在考勤人员里才带）
    if (source.salespersonId && employees.value.some(employee => employee.id === source.salespersonId)) {
      moreInfo.value = { ...moreInfo.value, salespersonId: source.salespersonId }
    }
    await loadLinesFor(source.items ?? [])
  } catch (err) {
    appToast.error('载入原单商品失败', err)
  }
}

/** 从出货记录候选里选一个。已退完的也能选：这次退的记成无出货记录（老系统时期卖的同一批货） */
async function pickCandidate(line: LedgerReturnableLine) {
  if (line.returnableQty <= 0) {
    appToast.info('出货记录里已经退完了', `${line.code} / 色号 ${colorLabel(line.colorCode)}：这次退的记成无出货记录`, 3000)
  }
  await placeLine(line)
}

/**
 * 候选弹窗用 fixed 定位贴在正在输入的编号框下面（单据外框 overflow:hidden，absolute 会被截）；
 * 下面放不下就翻到上面。窄屏往左靠，不伸出窗口右边。
 */
function placePop() {
  const input = codeInput()
  if (!input || !(candidates.value.length || goodsOptions.value.length)) return
  const width = goodsOptions.value.length ? 690 : 710
  const rect = input.getBoundingClientRect()
  const below = window.innerHeight - rect.bottom - 12
  const above = rect.top - 12
  const flip = below < 160 && above > below
  const maxHeight = Math.max(120, Math.min(360, flip ? above : below))
  popStyle.value = {
    left: `${Math.round(Math.max(8, Math.min(rect.left, window.innerWidth - width - 12)))}px`,
    maxHeight: `${Math.round(maxHeight)}px`,
    ...(flip ? { bottom: `${Math.round(window.innerHeight - rect.top + 2)}px` } : { top: `${Math.round(rect.bottom + 2)}px` }),
  }
}
watch(() => candidates.value.length + goodsOptions.value.length, count => { if (count) void nextTick(placePop) })

/** 候选只在编号框（或弹窗自己）有焦点时开着：焦点去了别处就收起，编号格回到显示状态 */
function closeCandidatesUnlessInside(next: EventTarget | null) {
  if (next instanceof Node && (popRef.value?.contains(next) || next === codeInput())) return
  // 去「高级搜索」时编号框会失焦，但选中的商品还要落到这一行
  if (advancedVisible.value) {
    closeCandidates()
    return
  }
  stopEdit()
}

function closeCandidates() {
  candidates.value = []
  goodsOptions.value = []
}

/** 删掉选错的行：连同填的数量、单价一起清掉 */
function removeLine(line: LedgerReturnableLine) {
  const key = keyOf(line)
  if (prepared.value) prepared.value = { ...prepared.value, lines: prepared.value.lines.filter(l => keyOf(l) !== key) }
  const qty = { ...qtyMap.value }
  const price = { ...priceMap.value }
  const lineRemarks = { ...remarkMap.value }
  delete qty[key]
  delete price[key]
  delete lineRemarks[key]
  qtyMap.value = qty
  priceMap.value = price
  remarkMap.value = lineRemarks
  const open = new Set(expanded.value)
  open.delete(key)
  expanded.value = open
}

/** 编辑散客退货草稿：行就是草稿里那几行，数量和单价由 applyDraftItems 回填 */
function loadWalkInDraftLines(order: SalesOrder) {
  prepared.value = emptyPrepared()
  mergeLines((order.items ?? []).map(item => freeLine(item, item.priceCents)))
}

/** 明细不预载：换地址后是空表，要退什么由用户输入编号查 */
function loadLines() {
  prepared.value = ledgerId.value ? emptyPrepared() : null
}

/* ── 行计算 ── */
function qtyOf(line: LedgerReturnableLine): number {
  const raw = qtyMap.value[keyOf(line)]
  if (!raw || !raw.trim()) return 0
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? n : 0
}

/** 单价（分）：没填就是上次出货价；填了非法值返回 NaN，由校验拦下 */
function priceCentsOf(line: LedgerReturnableLine): number {
  const raw = priceMap.value[keyOf(line)]
  if (raw === undefined || raw.trim() === '') return line.lastPriceCents
  const cents = tryMoneyToCents(raw)
  return cents !== null && cents >= 0 ? cents : Number.NaN
}

const amountOf = (line: LedgerReturnableLine) => {
  const cents = priceCentsOf(line)
  return Number.isFinite(cents) ? Math.round(qtyOf(line) * cents) : 0
}

function priceInputValue(line: LedgerReturnableLine) {
  const raw = priceMap.value[keyOf(line)]
  return raw !== undefined ? raw : (line.lastPriceCents / 100).toFixed(2)
}

function setPrice(line: LedgerReturnableLine, raw: string) {
  const next = { ...priceMap.value }
  // 清空或改回原价 = 恢复默认，不算手填
  if (raw.trim() === '' || tryMoneyToCents(raw) === line.lastPriceCents) delete next[keyOf(line)]
  else next[keyOf(line)] = raw.trim()
  priceMap.value = next
}

function setQty(line: LedgerReturnableLine, raw: string) {
  qtyMap.value = { ...qtyMap.value, [keyOf(line)]: raw.trim() }
}

function setRemark(line: LedgerReturnableLine, raw: string) {
  remarkMap.value = { ...remarkMap.value, [keyOf(line)]: raw }
}

/* ── 库位：退回的货放哪。同色号可以分几处放，一处一行 ── */
const storageLocations = ref<string[]>([])

/** 这一行的货改放到别的库位（rowId 不变，填的数量、单价跟着走）。同色号别的行已经放在那儿也可以 */
function relocateLine(line: LedgerReturnableLine, to: string) {
  if (to === line.location || !prepared.value) return
  const key = keyOf(line)
  prepared.value = { ...prepared.value, lines: prepared.value.lines.map(item => (keyOf(item) === key ? { ...item, location: to } : item)) }
}

/** 「再退一处」：同色号加一行，先挑字典里第一个还没用过的库位（都用过了就和这一行同一处），数量由用户填 */
async function addLocationLine(line: LedgerReturnableLine) {
  if (!prepared.value) return
  const used = new Set(lines.value.filter(item => colorKeyOf(item) === colorKeyOf(line)).map(item => item.location))
  const free = [...storageLocations.value, ''].find(name => !used.has(name)) ?? line.location
  const sibling = withRowId({ ...line, location: free })
  const index = prepared.value.lines.findIndex(item => keyOf(item) === keyOf(line))
  const next = [...prepared.value.lines]
  next.splice(index + 1, 0, sibling)
  prepared.value = { ...prepared.value, lines: next }
  await nextTick()
  qtyInputs.value[keyOf(sibling)]?.focus()
}

/** 「规格 / 品牌」一列：规格在前，品牌在后（和出库单一致） */
const specBrand = (line: LedgerReturnableLine) => [line.spec, line.brand].filter(Boolean).join(' ')

function escapeHtml(text: string) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;')
}

/** 「可退」列圆形感叹号悬停提示：展示该地址此商品的累计已售与已退数据 */
function returnableTip(line: LedgerReturnableLine) {
  if ((line as ReturnLine).free) {
    return {
      value: '<div class="tt-card"><div class="tt-title">出退统计</div><div class="tt-row"><span class="tt-label">累计已售</span><span class="tt-val tnum">—</span></div><div class="tt-row"><span class="tt-label">已退</span><span class="tt-val tnum">—</span></div><div class="tt-hint">无本系统出货记录，不限退货数量</div></div>',
      escape: false,
      class: 'rich-tooltip',
      showDelay: 120,
    }
  }
  const unit = line.unit ? ` ${escapeHtml(line.unit)}` : ''
  const body = [
    '<div class="tt-title">出退统计</div>',
    `<div class="tt-row"><span class="tt-label">累计已售</span><span class="tt-val tnum">${escapeHtml(String(line.soldQty))}${unit}</span></div>`,
    `<div class="tt-row"><span class="tt-label">已退</span><span class="tt-val tnum">${escapeHtml(String(line.returnedQty || 0))}${unit}</span></div>`,
  ].join('')
  return { value: `<div class="tt-card">${body}</div>`, escape: false, class: 'rich-tooltip', showDelay: 120 }
}

function toggleExpand(line: LedgerReturnableLine) {
  const next = new Set(expanded.value)
  const key = keyOf(line)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  expanded.value = next
}

const lines = computed(() => prepared.value?.lines ?? [])

/* ── 相关单据：按退货单地址账本 / 电话 / 地址，同时查询本系统与老系统 ── */
const legacyMatch = computed(() => ({
  customerId: customerId.value, ledgerId: ledgerId.value, warehouseId: warehouseId.value,
  excludeOrderId: editing.value?.id, isWalkIn: isWalkIn.value,
  phone: isWalkIn.value ? walkInRecipientPhone.value : recipientPhone.value.replace(/^—$/, ''),
  addr: isWalkIn.value ? walkInAddress.value : (editing.value?.address ?? selectedLedger.value?.address ?? ''),
  cust: isWalkIn.value ? '' : (selectedLedger.value?.customer ?? ''),
  label: (isWalkIn.value ? walkInRecipient.value : recipient.value.replace(/^—$/, '')) || (isWalkIn.value ? '' : selectedLedger.value?.customer ?? ''),
  goodsIds: lines.value.filter(line => Number(qtyMap.value[keyOf(line)]) > 0).map(line => line.goodsId),
}))

/* 换算（本次退货后面图标的悬停提示）：按本次退货数量算，key = keyOf(line)；没有换算资料的行是 null，不显示图标 */
const { conversionOf, conversionTip, totalWeightView } = useSalesConversion()
/** 统计区的总重量：只算填了本次退货数量的行 */
const returnWeight = computed(() => totalWeightView(lines.value.map(line => conversionRowOf({ ...line, qty: qtyOf(line) }))))
const lineConversions = computed(() => new Map(lines.value.map(line => [
  keyOf(line),
  conversionOf(conversionRowOf({ ...line, qty: qtyOf(line) })),
])))
const errors = computed(() => {
  const list: string[] = []
  for (const line of lines.value) {
    const q = qtyOf(line)
    const raw = qtyMap.value[keyOf(line)]
    const name = `${line.code}/${colorLabel(line.colorCode)}`
    if (raw && raw.trim() && !(Number(raw) >= 0)) list.push(`${name} 退货量不是有效数字`)
    if (q > 0 && !Number.isFinite(priceCentsOf(line))) list.push(`${name} 单价无效`)
  }
  return list
})

/** 页头胶囊、「退款合计」下一行用的收银台状态；还没有金额时不显示 */
const draftPay = computed(() => totals.value.cents > 0
  ? payStatusView('RETURN', cashier.value, totals.value.cents)
  : null)
const cashierParty = computed(() => isWalkIn.value
  ? '散客'
  : [selectedLedger.value?.customer, selectedLedger.value?.address].filter(Boolean).join(' · '))

const totals = computed(() => {
  let qty = 0
  let cents = 0
  let count = 0
  for (const line of lines.value) {
    const q = qtyOf(line)
    if (!(q > 0)) continue
    count += 1
    qty += q
    cents += amountOf(line)
  }
  const feeCents = feeTotalCents(fees.value)
  return { qty: Math.round(qty * 10000) / 10000, goodsCents: cents, feeCents, cents: cents + feeCents, count }
})

/** 费用行的问题单独算：不混进明细的 errors，那边是逐行标在表格里的 */
const feeProblems = computed(() => {
  const list = feeErrors(fees.value)
  if (totals.value.cents < 0) list.push('费用扣减后超过了退款，退款合计不能为负')
  return list
})

const canSave = computed(() =>
  canCreateOutbound.value && Boolean(ledgerId.value) && totals.value.count > 0 && errors.value.length === 0
  && feeProblems.value.length === 0 && !saving.value
  // 所有作业只针对当前仓库：别的仓库的退货草稿要先在顶栏切过去
  && !warehouseMismatch.value)

/* ── 保存 ── */
/**
 * post：保存后去单据页过账；print：过账成功后打印。
 * leaving：从「有未保存的修改」弹窗保存后离开——只存草稿，不再跳到单据页。返回是否存成功
 */
async function save(post: boolean, print = false, leaving = false): Promise<boolean> {
  if (!canSave.value) {
    // 平时按钮是灰的点不到；离开弹窗里点「保存并离开」得说清楚为什么没走
    if (leaving) appToast.warn('现在还不能保存', '请先选好地址、填好退货数量，并改掉标红的问题；也可以选「不保存离开」', 4000)
    return false
  }
  // 散客没有欠款可冲，过账前必须当场退款；只存草稿不拦（先存着、回头再退款）。
  // 不替用户默认：收银台点「已退款」，选方式、确认实退金额
  if (post && isWalkIn.value && totals.value.cents > 0 && !cashier.value.payments.length) {
    appToast.warn(
      '散客退货必须退款',
      '请在左侧收银台点「已退款」，选择退款方式并确认实退金额后再过账。也可以先保存草稿，退款后再过账；散客不建档，冲减不了欠款。',
      5000,
    )
    return false
  }
  // 散客地址选填，但必须填联系电话：以后查退货记录、联系顾客都靠它（散客不建档，只记在这张单上）
  if (isWalkIn.value && !walkInRecipientPhone.value.trim()) {
    appToast.warn('请填写联系电话', '散客退货单必须填联系电话，以后查退货记录、联系顾客都要用', 3000)
    void nextTick(() => walkInPhoneRef.value?.focus())
    return false
  }
  saving.value = true
  try {
    const payload = {
      date: date.value,
      // 只有散客单带地址、退货人、电话；普通客户的后端取地址账本
      ...(isWalkIn.value ? {
        address: walkInAddress.value.trim(),
        recipient: walkInRecipient.value.trim(),
        recipientPhone: walkInRecipientPhone.value.trim(),
      } : {}),
      reason: reason.value || undefined,
      warehouseId: warehouseId.value || undefined,
      remark: remark.value.trim(),
      ...toMoreInfoDto(moreInfo.value),
      payments: cashier.value.payments,
      roundOffCents: cashier.value.payments.length ? cashier.value.roundOffCents : 0,
      lines: lines.value
        .filter(line => qtyOf(line) > 0)
        // 库位 = 退回的货放哪：散客按选的那一处，普通客户默认这批货最近进货的那一处
        .map(line => ({
          goodsId: line.goodsId,
          colorCode: line.colorCode,
          qty: qtyOf(line),
          priceCents: priceCentsOf(line),
          location: line.location,
          remark: (remarkMap.value[keyOf(line)] ?? '').trim(),
        })),
      fees: toFeeDtos(fees.value),
    }
    const saved = editing.value
      ? await updateSalesReturn(editing.value.id, payload)
      : await createSalesReturn({ ...payload, ledgerId: ledgerId.value })
    markClean()
    if (!post) {
      appToast.success('退货草稿已保存', `${totals.value.count} 行 · 退款 ¥${formatMoney(saved.totalCents / 100)}，过账后回补库存`, 3500)
    }
    if (!leaving) await router.replace({ path: `/sales-orders/${saved.id}`, query: post ? { post: '1', ...(print ? { print: '1' } : {}) } : {} })
    return true
  } catch (err) {
    appToast.error('保存失败', err)
    return false
  } finally {
    saving.value = false
  }
}

/* 主按钮「保存并打印」、菜单「仅过账不打印」，和出库单一致。过账和打印都在单据页做 */
const postMenuItems = [
  { label: '仅过账不打印', command: () => { void save(true) } },
]

function cancel() {
  if (editing.value) void router.push(`/sales-orders/${editing.value.id}`)
  else void router.push({ path: '/sales-orders', query: { tab: 'return' } })
}

/* ── 加载 ── */
async function load() {
  loading.value = true
  let opened = false
  try {
    const [customerList, methodList, employeeList] = await Promise.all([
      getCustomers(), getPaymentMethods(),
      // 业务员候选（考勤人员）取不到不影响开单，「更多信息」里只是选不了
      getAttendanceEmployees().catch(() => [] as AttendanceEmployee[]),
      ensureCurrentWarehouse(),
    ])
    customers.value = customerList
    paymentMethods.value = methodList
    employees.value = employeeList
    activeTab.value = 'detail'
    // 每次进页面都补一次：上次没取到不该让散客开关一直不可用；放在预填地址之前，预填的是散客地址时才认得出来
    if (!walkInLedger.value) walkInLedger.value = await fetchWalkInLedger(false)
    resetLines()
    if (isEdit.value) {
      const order = await getSalesOrder(Number(route.params.id))
      if (order.docType !== 'RETURN' || order.status !== 'DRAFT') {
        appToast.warn('这张单不能编辑', '只有退货单草稿可以在这里修改', 3000)
        void router.replace(`/sales-orders/${order.id}`)
        return
      }
      editing.value = order
      customerId.value = order.customerId
      ledgerId.value = order.ledgerId
      selectedLedger.value = await getSalesLedger(order.ledgerId)
      date.value = order.date
      warehouseId.value = order.warehouseId || currentWarehouseId.value
      reason.value = order.reason
      remark.value = order.remark
      walkInAddress.value = order.isWalkIn ? order.address : ''
      walkInRecipient.value = order.isWalkIn ? order.recipient : ''
      walkInRecipientPhone.value = order.isWalkIn ? order.recipientPhone : ''
      moreInfo.value = moreInfoOf(order)
      cashier.value = { payments: (order.payments ?? []).map(payment => ({ ...payment })), roundOffCents: order.roundOffCents ?? 0 }
      fees.value = (order.fees ?? []).map(feeDraftFrom)
      if (isWalkIn.value) loadWalkInDraftLines(order)
      else {
        await loadLinesFor(order.items ?? [])
        // 出货记录里没有的行（无出货记录退货）按草稿明细还原，单价就是草稿上的单价
        const known = new Set(lines.value.map(colorKeyOf))
        mergeLines((order.items ?? []).filter(item => !known.has(colorKeyOf(item))).map(item => freeLine(item, item.priceCents)))
      }
      applyDraftItems(order)
    } else {
      editing.value = null
      date.value = todayIso()
      warehouseId.value = currentWarehouseId.value
      reason.value = '完工退货'
      remark.value = ''
      walkInAddress.value = ''
      walkInRecipient.value = ''
      walkInRecipientPhone.value = ''
      moreInfo.value = { ...emptyMoreInfo(), salespersonId: defaultSalespersonId() }
      cashier.value = emptyCashier()
      fees.value = []
      customerId.value = 0
      ledgerId.value = 0
      selectedLedger.value = null
      prepared.value = null
      const prefill = Number(route.query.ledgerId) || 0
      const hit = prefill ? await getSalesLedger(prefill) : null
      if (hit) await pickLedger(hit)
      // 从出库单点「开销售退货」：只载入那张单开过的商品
      const fromOrder = Number(route.query.orderId) || 0
      if (hit && fromOrder) await loadOrderLines(fromOrder)
    }
    markClean()
    opened = true
  } catch (err) {
    appToast.error('打开退货单失败', err)
    void router.replace({ path: '/sales-orders', query: { tab: 'return' } })
  } finally {
    loading.value = false
  }
  // 新建：业务上是拿地址或电话找人，光标先放在地址上（不自动展开下拉）
  if (opened && !isEdit.value && !ledgerId.value) void nextTick(() => ledgerSelectRef.value?.focus())
}

/** 草稿里的数量和单价回填到可退清单上；单价与现在的上次出货价不同的，按手填显示 */
function applyDraftItems(order: SalesOrder) {
  // 可退清单里每个色号一行；草稿里同色号可能分了几行（按库位分，或同一处开了几行），按草稿一行一行展开
  const items = order.items ?? []
  const itemsByColor = new Map<string, typeof items>()
  for (const item of items) {
    const list = itemsByColor.get(colorKeyOf(item)) ?? []
    list.push(item)
    itemsByColor.set(colorKeyOf(item), list)
  }
  const qty: Record<string, string> = {}
  const price: Record<string, string> = {}
  const lineRemarks: Record<string, string> = {}
  const seenColor = new Set<string>()
  if (prepared.value) {
    const expandedLines = prepared.value.lines.flatMap(line => {
      const own = itemsByColor.get(colorKeyOf(line))
      if (!own) return [line]
      if (seenColor.has(colorKeyOf(line))) return []
      seenColor.add(colorKeyOf(line))
      return own.map(item => {
        const row = withRowId({ ...line, location: item.location })
        qty[keyOf(row)] = String(item.qty)
        if (item.priceCents !== row.lastPriceCents) price[keyOf(row)] = (item.priceCents / 100).toFixed(2)
        if (item.remark) lineRemarks[keyOf(row)] = item.remark
        return row
      })
    })
    prepared.value = { ...prepared.value, lines: expandedLines }
  }
  const missing = items
    .filter(item => !seenColor.has(colorKeyOf(item)))
    .map(item => `${item.code}/${colorLabel(item.colorCode)}`)
  qtyMap.value = qty
  priceMap.value = price
  remarkMap.value = lineRemarks
  if (missing.length) {
    appToast.warn('有几行已经不能退了', `${missing.join('、')}：这个地址的出库单被红冲了，这些行保存时会去掉`, 6000)
  }
}

function onKeydown(event: KeyboardEvent) {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault()
    void save(false)
  }
}

watch(() => route.fullPath, (next, prev) => {
  if (next !== prev && route.path.startsWith('/sales-orders/returns/')) void load()
})
onMounted(() => {
  getStorageLocations().then(list => { storageLocations.value = list }).catch(() => {})
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('resize', placePop)
  window.addEventListener('scroll', placePop, true)
  void load()
})
onBeforeUnmount(() => {
  clearTimeout(searchTimer)
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('resize', placePop)
  window.removeEventListener('scroll', placePop, true)
})
</script>

<template>
  <div class="sd-page">
    <nav class="sd-nav">
      <button type="button" class="sd-back" @click="cancel">
        <FluentIcon name="chevron-left" :size="14" />
        <span>{{ editing ? '返回退货单' : '返回销售业务' }}</span>
      </button>
      <span v-if="dirty" class="sd-dirty">有未保存的修改</span>
    </nav>

    <div v-if="loading" class="sd-loading">
      <FluentIcon name="sync" :size="24" class="spin" />
      <span>正在载入…</span>
    </div>

    <div v-else class="sd-layout">
      <aside class="sd-side">
        <div class="sd-side-card">
          <div class="sd-side-item">
            <span class="sd-lbl">客户账务</span>
            <div class="sd-side-val">{{ isWalkIn ? '散客不记欠款' : selectedCustomerName || '请选择退货客户' }}</div>
          </div>
          <div v-if="accountLoading" class="sd-side-item sd-side-val" role="status">正在查询账务…</div>
          <div v-else-if="accountError" class="sd-side-item">
            <div class="sd-side-val" role="status">账务查询失败</div>
            <button type="button" class="sd-link-btn" @click="loadCustomerAccount">重新查询</button>
          </div>
          <template v-else-if="customerId && !isWalkIn">
            <div class="sd-side-item">
              <span class="sd-lbl">客户总欠款</span>
              <div class="sd-account-amount tnum" :class="{ 'has-debt': accountDebt > 0 }">¥{{ formatMoney(accountDebt / 100) }}</div>
              <div class="sd-side-val">{{ debtAddressCount ? `${debtAddressCount} 个地址有欠款` : '当前无欠款' }}</div>
            </div>
            <div v-if="accountCredit > 0" class="sd-side-item">
              <span class="sd-lbl">地址贷方余额</span>
              <div class="sd-side-val tnum">¥{{ formatMoney(accountCredit / 100) }}</div>
            </div>
            <div class="sd-side-item">
              <span class="sd-lbl">当前退货地址{{ addressBalance !== null && addressBalance < 0 ? '贷方余额' : '欠款' }}</span>
              <div class="sd-side-val tnum">{{ !ledgerId ? '请选择送货地址' : addressBalance === null ? '未查到账务余额' : `¥${formatMoney(Math.abs(addressBalance))}` }}</div>
            </div>
          </template>
        </div>
        <SalesCashierCard
          v-model="cashier" doc-type="RETURN"
          :methods="paymentMethods" :total-cents="totals.cents"
          :title="editing ? '编辑退货单草稿' : '新建销售退货单'" :party="cashierParty" :must-pay="isWalkIn"
        />
        <div class="sd-side-card">
          <div class="sd-side-item">
            <span class="sd-lbl">快捷键</span>
            <div class="sd-kbd-row"><span>保存草稿</span><span class="sd-kbd">Ctrl+S</span></div>
            <div class="sd-kbd-row"><span>编号框查找并添加</span><span class="sd-kbd">Enter</span></div>
          </div>
        </div>
      </aside>

      <main class="sd-sheet">
        <header class="sd-head">
          <div>
            <div class="sd-crumb"><span>进销存</span><span>/</span><span>销售业务</span><span>/</span><span>销售退货单</span></div>
            <div class="sd-title">
              <!-- 草稿不在标题里写「草稿」：后面的状态点已经标了 -->
              <h1>销售退货单</h1>
              <span class="draft-dot">草稿</span>
              <span v-if="draftPay" class="sd-pay-chip" :class="draftPay.paid ? 'is-paid' : 'is-unpaid'">{{ draftPay.chip }}</span>
            </div>
          </div>
          <div class="sd-actions">
            <Button size="small" severity="secondary" outlined @click="cancel">取消</Button>
            <Button
              size="small" severity="secondary" outlined :disabled="!canSave" :loading="saving"
              :title="canCreateOutbound ? '' : '需要「开销售出库单 / 退货单」权限'"
              @click="save(false)"
            >
              <FluentIcon name="save" :size="13" />
              <span>保存草稿</span>
              <span class="sd-kbd">Ctrl+S</span>
            </Button>
            <SplitButton
              size="small" :model="postMenuItems" :disabled="!canSave"
              :button-props="{ title: '保存、过账回补库存后打印' }"
              :menu-button-props="{ 'aria-label': '更多过账方式', title: '更多过账方式' }"
              @click="save(true, true)"
            >
              <FluentIcon name="print" :size="13" />
              <span>保存并打印</span>
            </SplitButton>
          </div>
        </header>

        <div v-if="!canCreateOutbound" class="sd-callout is-warn">
          <div>你没有「开销售出库单 / 退货单」权限，可以查看可退清单，但不能保存退货单。</div>
        </div>
        <div v-if="warehouseMismatch" class="sd-callout is-warn">
          <div>这张退货草稿属于「{{ warehouseName }}」，不是当前仓库。保存、过账前先在顶栏把当前仓库切换到「{{ warehouseName }}」。</div>
        </div>
        <div v-if="errors.length" class="sd-callout is-danger">
          <div>
            <strong>还不能保存：</strong>
            <ul><li v-for="error in errors" :key="error" class="tnum">{{ error }}</li></ul>
          </div>
        </div>

        <!-- 页签：明细 | 更多信息（原型 sales-workbench.html S2），和出库单一样 -->
        <nav class="sd-tabs" role="tablist" aria-label="单据内容">
          <button
            type="button" role="tab" class="sd-tab" :class="{ on: activeTab === 'detail' }"
            :aria-selected="activeTab === 'detail'" @click="activeTab = 'detail'"
          >明细</button>
          <button
            type="button" role="tab" class="sd-tab" :class="{ on: activeTab === 'more' }"
            :aria-selected="activeTab === 'more'" @click="activeTab = 'more'"
          >
            <span>更多信息</span>
            <span v-if="moreFilled" class="sd-tab-count">{{ moreFilled }}</span>
          </button>
        </nav>

        <div v-show="activeTab === 'detail'">
          <section class="sd-body">
            <div class="sd-grid">
              <!-- 客户格：散客是下拉的第一项（零散购买、现场退款，不建档）。编辑草稿时不能换（地址不能改） -->
              <div class="sd-field">
                <label>客户 <span class="sd-req">*</span></label>
                <SalesPartySelect
                  v-model:customer-id="customerId" :options="customerOptions" :is-walk-in="isWalkIn" :disabled="Boolean(editing)"
                  walk-in-hint="零散现退 · 不建档、不冲欠款"
                  @change="onCustomerChange" @walk-in="switchToWalkIn" @customer="switchToCustomer"
                />
              </div>
              <!-- 散客的地址现场填（不建档，地址只记在这张单上） -->
              <div v-if="isWalkIn" class="sd-field">
                <label>退货地址</label>
                <input v-model="walkInAddress" class="sd-input" maxlength="100" placeholder="退货地址">
              </div>
              <div v-else class="sd-field">
                <label>退货地址 <span class="sd-req">*</span></label>
                <SalesLedgerSelect
                  ref="ledgerSelectRef" :selected="selectedLedger" :customer-id="customerId" :customer-name="selectedCustomerName"
                  include-archived exclude-walk-in :disabled="Boolean(editing)"
                  @pick="pickLedger"
                />
                <span v-if="selectedLedger?.status === 'ARCHIVED'" class="sd-desc is-warn">已归档：可以退货，但不能冲减这个地址的欠款</span>
                <span v-else-if="editing" class="sd-desc">退货单的地址不能改；要换地址请作废后重开</span>
              </div>
              <div class="sd-field">
                <label>日期 <span class="sd-req">*</span></label>
                <input v-model="date" type="date" class="sd-input tnum">
              </div>
              <!-- 散客：退货人、电话现场填（散客不建档，只记在这张单上）；普通客户取地址账本，只读 -->
              <template v-if="isWalkIn">
                <div class="sd-field">
                  <label>退货人</label>
                  <input v-model="walkInRecipient" class="sd-input" maxlength="50">
                </div>
                <div class="sd-field">
                  <label>联系电话 <span class="sd-req">*</span></label>
                  <input ref="walkInPhoneRef" v-model="walkInRecipientPhone" class="sd-input tnum" maxlength="30">
                  <span class="sd-legacy"><LegacyMatchButton v-bind="legacyMatch" /></span>
                </div>
              </template>
              <template v-else>
                <div class="sd-field"><label>收货人</label><div class="sd-val">{{ recipient }}</div></div>
                <div class="sd-field">
                  <label>收货电话</label>
                  <div class="sd-val tnum sd-val-legacy"><span>{{ recipientPhone }}</span><LegacyMatchButton v-bind="legacyMatch" /></div>
                </div>
              </template>
              <div class="sd-field">
                <label>收货仓库</label>
                <div class="sd-val" :title="warehouseMismatch ? '这张单属于别的仓库；当前仓库在顶栏切换' : '一个门店对应一个仓库，这里不能改'">
                  <span>{{ warehouseName }}<span v-if="warehouseMismatch" class="is-warn-text">（非当前仓库）</span></span>
                </div>
              </div>
              <div class="sd-field sd-span-3">
                <label>退货原因</label>
                <div class="reasons">
                  <button
                    v-for="item in REASONS" :key="item" type="button" class="reason"
                    :class="{ 'is-on': reason === item }" @click="reason = reason === item ? '' : item"
                  >{{ item }}</button>
                </div>
              </div>
              <div class="sd-field sd-span-3">
                <label>备注</label>
                <input v-model="remark" class="sd-input" maxlength="200">
              </div>
            </div>
          </section>

          <section class="items-section">
            <div class="sd-sec-head">
              <span>退货明细</span>
            </div>
            <!-- 编号候选：fixed 定位，贴着正在输入的那个编号框（见 placePop）；点列表时别让输入框失焦，否则 blur 先把列表收了，点击落空 -->
            <div
              v-if="candidates.length" ref="popRef" class="rp-pop" :style="popStyle" tabindex="-1"
              @mousedown.prevent @focusout="closeCandidatesUnlessInside(($event as FocusEvent).relatedTarget)"
            >
              <div class="rp-head">
                <span>匹配到 {{ candidates.length }} 个商品，点选加入退货</span>
                <span class="num">结存</span><span class="num">累计已售</span><span class="num">已退</span><span class="num">可退</span><span class="num">最近出货价</span>
              </div>
              <button
                v-for="(line, i) in candidates" :key="candidateKey(line)" type="button" class="rp-opt"
                :class="{ 'is-done': line.returnableQty <= 0, 'is-hl': i === highlight }" @click="pickCandidate(line)"
              >
                <span class="rp-main">
                  <span class="sd-batch" :class="{ 'is-df': line.colorCode === 'DF' }" :title="colorLabel(line.colorCode)">{{ colorLabel(line.colorCode) }}</span>
                  <span class="strong tnum">{{ line.code }}</span>
                  <span class="muted rp-spec" :title="specBrand(line)">{{ specBrand(line) }}</span>
                </span>
                <span class="num tnum">{{ line.stockQty ?? 0 }}</span>
                <span class="num tnum">{{ line.soldQty }}</span>
                <span class="num tnum muted">{{ line.returnedQty || '—' }}</span>
                <span class="num tnum strong">{{ line.returnableQty <= 0 ? '已退完' : line.returnableQty }}</span>
                <span class="num tnum">¥{{ formatMoney(line.lastPriceCents / 100) }}</span>
              </button>
              <div class="entry-pop-foot">
                <button type="button" class="entry-adv" title="要退的不是这个地址在新系统里卖的（老系统时期卖的货）：从商品库选，记成无出货记录" @click="switchToCatalog">
                  <FluentIcon name="search" :size="13" />
                  <span>从商品库添加</span>
                </button>
              </div>
            </div>
            <!-- 商品库候选（散客；其他客户出货记录里没有时），样式和出库单一致；底部「高级搜索」复用出库单的弹窗 -->
            <div
              v-if="goodsOptions.length" ref="popRef" class="entry-pop" :style="popStyle" tabindex="-1"
              @mousedown.prevent @focusout="closeCandidatesUnlessInside(($event as FocusEvent).relatedTarget)"
            >
              <div class="entry-pop-head">
                <span>匹配到 {{ goodsOptions.length }} 个编号，点选加入退货。</span>
                <span>色号</span>
                <span class="num">结存</span>
                <span>库位</span>
                <span class="num">单价</span>
              </div>
              <button
                v-for="(option, i) in goodsOptions" :key="`${option.goodsId}|${option.colorCode}|${option.location}`"
                type="button" class="entry-opt" :class="{ 'is-hl': i === highlight }" @click="pickGoods(option)"
              >
                <span class="entry-opt-main">
                  <span class="strong tnum">{{ option.code }}</span>
                  <span class="muted">{{ option.spec }}</span>
                  <span class="entry-opt-cell muted" :title="brandSupplier(option)">{{ brandSupplier(option) }}</span>
                </span>
                <span class="entry-opt-cell" :title="colorLabel(option.colorCode)"><span class="sd-batch" :class="{ 'is-df': option.colorCode === 'DF' }">{{ colorLabel(option.colorCode) }}</span></span>
                <span class="num tnum">{{ option.availableQty }}</span>
                <span class="entry-opt-cell" :title="option.location || undefined">
                  <span v-if="option.location" class="sd-loc">{{ option.location }}</span>
                  <span v-else class="sd-loc-none">未记库位</span>
                </span>
                <span class="num tnum">{{ option.priceCents == null ? '无参考价' : `¥${formatMoney(option.priceCents / 100)}` }}</span>
              </button>
              <div class="entry-pop-foot">
                <button type="button" class="entry-adv" @click="openAdvanced">
                  <FluentIcon name="search" :size="13" />
                  <span>高级搜索</span>
                </button>
              </div>
            </div>
            <div ref="tableRef" class="sd-table-scroll"><table class="sd-table">
              <colgroup>
                <!-- 按内容定宽，省下的宽度都给「规格 / 品牌」（不定宽的那列），规格显示不完的悬停看全：
                     固定列总宽 980px，在 .sd-sheet 最大内宽 1184px 下不出现横向滚动条且给「规格 / 品牌」留出约 204px -->
                <col style="width: 40px"><col style="width: 26px"><col style="width: 136px"><col><col style="width: 90px"><col style="width: 112px">
                <col style="width: 76px"><col style="width: 122px"><col style="width: 92px">
                <col style="width: 102px"><col style="width: 140px"><col style="width: 44px">
              </colgroup>
              <thead>
                <tr>
                  <th class="num">#</th><th class="expand-cell" /><th>编号</th><th>规格 / 品牌</th><th>色号</th><th>库位</th>
                  <th class="num">可退</th><th class="num">本次退货</th><th class="num">单价</th><th class="num">小计</th><th>备注</th><th />
                </tr>
              </thead>
              <tbody>
                <template v-for="(line, index) in lines" :key="keyOf(line)">
                <tr>
                  <td class="num muted">{{ index + 1 }}</td>
                  <td class="expand-cell">
                    <button v-if="line.sources.length" type="button" class="expand" :title="expanded.has(keyOf(line)) ? '收起' : '展开来源原单'" @click="toggleExpand(line)">
                      <FluentIcon :name="expanded.has(keyOf(line)) ? 'chevron-down' : 'chevron-right'" :size="12" />
                    </button>
                  </td>
                  <td>
                    <span class="sd-code-select" :class="{ 'is-open': activeKey === keyOf(line) }">
                      <input
                        v-if="activeKey === keyOf(line)" v-model="search" class="code-input is-active tnum"
                        @input="onCodeInput" @keydown.enter.prevent="onSearchEnter" @keydown.esc.prevent="onCodeEsc"
                        @keydown.down.prevent="moveHighlight(1)" @keydown.up.prevent="moveHighlight(-1)"
                        @blur="closeCandidatesUnlessInside(($event as FocusEvent).relatedTarget)"
                      >
                      <button v-else type="button" class="code-trigger strong tnum" :title="`${line.code} · 点击换一个编号`" @click="startEdit(keyOf(line), line.code)">{{ line.code }}</button>
                      <FluentIcon name="chevron-down" :size="12" class="sd-code-chevron" />
                    </span>
                  </td>
                  <td class="ellipsis" :title="specBrand(line)">{{ specBrand(line) || '—' }}</td>
                  <td class="color-cell">
                    <SalesColorSelect :color-code="line.colorCode" :load="() => loadColors(line)" @pick="pickColor(line, $event)" />
                  </td>
                  <td>
                    <!-- 退回的货放哪：可改；同色号要分几处放就点 + 再加一行 -->
                    <span class="rp-loc">
                      <LocationPicker
                        v-if="storageLocations.length"
                        class="rp-loc-picker"
                        variant="compact"
                        :model-value="line.location"
                        :locations="storageLocations"
                        placeholder="不指定"
                        empty-action-label="不指定库位"
                        :pop-title="`${line.code} · 退回库位`"
                        title="退回的货放到哪个库位"
                        aria-label="退回库位"
                        @select="relocateLine(line, $event)"
                      />
                      <template v-else>
                        <span v-if="line.location" class="sd-loc">{{ line.location }}</span>
                        <span v-else class="sd-loc-none">未记库位</span>
                      </template>
                      <button
                        v-if="storageLocations.length" type="button" class="rp-loc-add"
                        title="同一色号再退一处库位（分几处放回时各填各的数量）" aria-label="再退一处库位" @click="addLocationLine(line)"
                      >
                        <FluentIcon name="add" :size="12" />
                      </button>
                    </span>
                  </td>
                  <td class="num strong" :class="{ muted: (line as ReturnLine).free }">
                    <span>{{ (line as ReturnLine).free ? '—' : line.returnableQty }}</span>
                    <FluentIcon
                      v-tooltip.top="returnableTip(line)"
                      name="error-circle"
                      :size="14"
                      class="sd-conv-icon"
                    />
                  </td>
                  <td class="num">
                    <input
                      :ref="el => { qtyInputs[keyOf(line)] = el as HTMLInputElement | null }"
                      class="sd-cell-input qty-input"
                      :class="{ 'is-err': Boolean(qtyMap[keyOf(line)]?.trim()) && !(Number(qtyMap[keyOf(line)]) >= 0) }"
                      :value="qtyMap[keyOf(line)] ?? ''" placeholder="0"
                      @input="setQty(line, ($event.target as HTMLInputElement).value)"
                      @keydown.enter.prevent="focusPrice(line)"
                    >
                    <span class="muted unit">{{ line.unit }}</span>
                    <FluentIcon
                      v-if="lineConversions.get(keyOf(line))" v-tooltip.top="conversionTip(lineConversions.get(keyOf(line)) ?? null, qtyOf(line) > 0)"
                      name="info" :size="14" class="sd-conv-icon"
                    />
                  </td>
                  <td class="num">
                    <span class="sd-price">
                      <input
                        :ref="el => { priceInputs[keyOf(line)] = el as HTMLInputElement | null }"
                        class="sd-cell-input price-input" :class="{ 'is-err': qtyOf(line) > 0 && !Number.isFinite(priceCentsOf(line)) }"
                        :value="priceInputValue(line)"
                        :title="(line as ReturnLine).free ? '清空恢复为客户现在的售价' : '清空恢复为上次出货价'"
                        @change="setPrice(line, ($event.target as HTMLInputElement).value)"
                        @keydown.enter.prevent="($event.target as HTMLInputElement).blur(); focusRemark(line)"
                      >
                    </span>
                  </td>
                  <td class="num strong">{{ amountOf(line) ? `−¥${formatMoney(amountOf(line) / 100)}` : '—' }}</td>
                  <td>
                    <input
                      :ref="el => { remarkInputs[keyOf(line)] = el as HTMLInputElement | null }"
                      class="sd-cell-input is-text remark-input"
                      :value="remarkMap[keyOf(line)] ?? ''"
                      maxlength="100"
                      @input="setRemark(line, ($event.target as HTMLInputElement).value)"
                      @keydown.enter.prevent="($event.target as HTMLInputElement).blur(); addRow()"
                    >
                  </td>
                  <td class="ctr">
                    <button type="button" class="row-remove" title="删除这一行" @click="removeLine(line)">
                      <FluentIcon name="dismiss" :size="12" />
                    </button>
                  </td>
                </tr>
                <tr v-if="expanded.has(keyOf(line))" class="is-sub">
                  <td /><td />
                  <td colspan="10">
                    <div class="sd-alloc">
                      <div class="sd-alloc-title">来源原单</div>
                      <div v-for="(source, index) in line.sources" :key="source.sourceItemId" class="sd-alloc-line">
                        <span class="strong">{{ source.orderNo }}</span>
                        <span class="muted">{{ source.date }}</span>
                        <span>出库 {{ source.soldQty }} {{ line.unit }}</span>
                        <span>单价 ¥{{ formatMoney(source.priceCents / 100) }}</span>
                        <span class="muted">{{ index === 0 ? '← 默认单价' : '' }}</span>
                      </div>
                    </div>
                  </td>
                </tr>
                </template>
                <!-- 空白行：选了商品才进退货清单，保存时不带它。没选地址也先给一行，输入编号回车时再提示先选地址 -->
                <tr v-if="blankRow || !lines.length" class="is-blank">
                  <td class="num muted">{{ lines.length + 1 }}</td>
                  <td />
                  <td>
                    <span class="sd-code-select" :class="{ 'is-open': activeKey === BLANK }">
                      <input
                        :value="activeKey === BLANK ? search : ''" class="code-input tnum" :class="{ 'is-active': activeKey === BLANK }"
                        @focus="startEdit(BLANK)" @input="search = ($event.target as HTMLInputElement).value; onCodeInput()"
                        @keydown.enter.prevent="onSearchEnter" @keydown.esc.prevent="onCodeEsc"
                        @keydown.down.prevent="moveHighlight(1)" @keydown.up.prevent="moveHighlight(-1)"
                        @blur="closeCandidatesUnlessInside(($event as FocusEvent).relatedTarget)"
                      >
                      <FluentIcon name="chevron-down" :size="12" class="sd-code-chevron" />
                    </span>
                  </td>
                  <td />
                  <td class="color-cell"><SalesColorSelect color-code="" disabled :load="async () => []" /></td>
                  <td colspan="7" />
                </tr>
              </tbody>
            </table></div>

            <div class="sd-grid-foot">
              <button type="button" class="sd-add-row" :disabled="!ledgerId" :title="ledgerId ? undefined : '先选送货地址'" @click="addRow">
                <FluentIcon name="add" :size="12" />
                <span>新增一行</span>
              </button>
            </div>
          </section>

          <SalesGoodsAdvancedSearch
            :visible="advancedVisible" :customer-id="customerId" :warehouse-id="warehouseId" :initial-code="advancedCode"
            @close="closeAdvanced" @pick="pickFromAdvanced"
          />

          <section class="sd-totals">
            <div>
              <div class="sd-t-row"><span>退货行数</span><span class="val">{{ totals.count }}</span></div>
              <div class="sd-t-row"><span>退货数量</span><span class="val is-back">+{{ totals.qty }}</span></div>
              <div class="sd-t-row" :title="returnWeight.title || undefined"><span>总重量</span><span class="val">{{ returnWeight.text }}</span></div>
            </div>
            <div>
              <div class="sd-t-row"><span>货款退款</span><span class="val">{{ totals.goodsCents > 0 ? '−' : '' }}¥{{ formatMoney(totals.goodsCents / 100) }}</span></div>
              <SalesFeeEditor v-model="fees" doc-type="RETURN" />
              <div class="sd-t-row is-grand">
                <span>退款合计</span>
                <span class="val" :class="{ 'is-err-text': totals.cents < 0 }">{{ totals.cents > 0 ? '−' : totals.cents < 0 ? '+' : '' }}¥{{ formatMoney(Math.abs(totals.cents) / 100) }}</span>
              </div>
              <!-- 费用没填完时「保存」是灰的，原因就写在大写金额这一行，不另起提示条 -->
              <div v-if="feeProblems.length" class="sd-in-words is-warn-text">{{ feeProblems[0] }}</div>
              <div v-else class="sd-in-words">大写：{{ rmbUpper(totals.cents) }}</div>
              <div v-if="draftPay" class="sd-pay-line" :class="draftPay.paid ? 'is-paid' : 'is-unpaid'">
                <span>{{ draftPay.line }}</span>
                <span v-if="draftPay.paid" class="t tnum">¥{{ formatMoney(paidSum(cashier.payments) / 100) }}</span>
              </div>
            </div>
          </section>
        </div>
        <SalesMoreInfoForm
          v-show="activeTab === 'more'" v-model="moreInfo" kind="RETURN" :employees="employees"
          :salesperson-name="editing?.salespersonName"
        />
      </main>
    </div>
  </div>
</template>

<style scoped src="../components/sales/sales-doc.css"></style>
<style scoped>
.sd-account-amount { font-size: var(--fui-fs-xl); font-weight: 600; line-height: 1.4; }
.sd-account-amount.has-debt { color: var(--fui-warning-fg); }
/* 电话旁的相关单据入口及来源张数 */
.sd-legacy { display: flex; }
.sd-legacy:empty { display: none; }
.sd-val-legacy { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.draft-dot {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  color: var(--fui-text-3);
}
.draft-dot::before { content: ''; width: 7px; height: 7px; border-radius: 50%; background: var(--fui-text-disabled); }
.sd-actions :deep(.p-button) { gap: 6px; }
.sd-actions .sd-kbd { margin-left: 2px; }

.reasons { display: flex; flex-wrap: wrap; gap: 6px; }
.reason {
  height: 28px;
  padding: 0 12px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-full);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-2);
  font: inherit;
  font-size: var(--fui-fs-sm);
  cursor: pointer;
}
.reason:hover { background: var(--fui-neutral-hover); }
.reason.is-on { border-color: var(--fui-brand); background: var(--fui-brand-subtle); color: var(--fui-brand); font-weight: 600; }

.items-section { border-top: 1px solid var(--fui-stroke-subtle); }
.items-section .sd-sec-head { border-bottom: none; }
/* 固定列之和为 980px，低于 .sd-sheet 1184px 内宽不出现横向滚动条，同时保证「规格 / 品牌」列留足宽度 */
.items-section .sd-table { min-width: 1120px; }
.rp-pop {
  position: fixed;
  z-index: 20;
  width: 710px;
  max-width: calc(100vw - 16px);
  overflow-y: auto;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-flyout);
  font-weight: 400;
}
/* 散客候选浮层：和出库单 SalesOrderItemsEditor 的 .entry-pop 一致，结存列显示这一处的结存（同一批货分放几处时每处一行）。
   列：编号 规格 品牌 · 供货商 | 色号 | 结存 | 库位 | 单价 */
.entry-pop {
  position: fixed;
  z-index: 20;
  width: 690px;
  max-width: calc(100vw - 16px);
  overflow-y: auto;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-flyout);
  font-weight: 400;
}
.entry-pop-head, .entry-opt {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 76px 64px 64px 76px;
  align-items: center;
  column-gap: 12px;
}
.entry-pop-head {
  position: sticky;
  top: 0;
  padding: 8px 12px;
  border-bottom: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-2);
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
}
.entry-opt {
  width: 100%;
  padding: 8px 12px;
  border: none;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  background: transparent;
  color: var(--fui-text-2);
  font: inherit;
  font-size: var(--fui-fs-sm);
  text-align: left;
  cursor: pointer;
}
.entry-opt:last-child { border-bottom: none; }
.entry-opt:hover, .entry-opt:focus-visible, .entry-opt.is-hl { background: var(--fui-neutral-hover); outline: none; }
.entry-opt-main { min-width: 0; display: flex; align-items: center; gap: 10px; }
.entry-opt-main > :not(.entry-opt-cell) { flex-shrink: 0; white-space: nowrap; }
.entry-pop-head .num, .entry-opt .num { text-align: right; white-space: nowrap; }
.entry-opt-cell { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.entry-pop-foot {
  position: sticky;
  bottom: 0;
  padding: 6px 12px;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  border-top: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-2);
}
.entry-adv {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 6px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-brand);
  font: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  cursor: pointer;
}
.entry-adv:hover { background: var(--fui-neutral-hover); }
.rp-head, .rp-opt {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 60px 72px 56px 64px 96px;
  align-items: center;
  column-gap: 10px;
}
.rp-head {
  position: sticky;
  top: 0;
  padding: 8px 12px;
  border-bottom: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-2);
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
}
.rp-head .num, .rp-opt .num { text-align: right; }
.rp-opt {
  width: 100%;
  padding: 8px 12px;
  border: none;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  background: transparent;
  color: var(--fui-text-2);
  font: inherit;
  font-size: var(--fui-fs-sm);
  text-align: left;
  cursor: pointer;
}
.rp-opt:last-child { border-bottom: none; }
.rp-opt:hover, .rp-opt:focus-visible, .rp-opt.is-hl { background: var(--fui-neutral-hover); outline: none; }
.rp-opt.is-done { color: var(--fui-text-3); }
.rp-main { min-width: 0; display: flex; align-items: center; gap: 10px; }
.rp-main > :not(.rp-spec) { flex-shrink: 0; white-space: nowrap; }
.rp-spec { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.row-remove {
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--fui-danger-stroke);
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-danger-fg);
  cursor: pointer;
}
.row-remove:hover { background: var(--fui-danger-bg); }

/* 退回库位：选择器 + 「再退一处」 */
.rp-loc { display: flex; align-items: center; gap: 4px; min-width: 0; }
.rp-loc-picker { flex: 1; min-width: 0; }
.rp-loc-add {
  flex: none; width: 24px; height: 24px;
  display: inline-flex; align-items: center; justify-content: center;
  border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-md);
  background: transparent; color: var(--fui-text-3); cursor: pointer;
}
.rp-loc-add:hover { border-color: var(--fui-brand); color: var(--fui-brand); }

/* 压过 .sd-in-words 的灰字：保存按钮为什么是灰的，要看得出来 */
.sd-in-words.is-warn-text { color: var(--fui-warning-fg); }
.unit { margin-left: 4px; }
/* 和出库单一致：4 位数 + 小数够用，数量「1234.5」、单价「9999.00」 */
.qty-input { width: 56px; }
.price-input { width: 68px; }
</style>
