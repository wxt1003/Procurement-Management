<script setup lang="ts">
/**
 * 销售退货页 /sales-orders/returns/new（可带 ?ledgerId=）与 /sales-orders/returns/:id/edit（改退货草稿）。
 * 原型见 specs/002-inventory/prototypes/sales-v3.html v3.2。
 *
 * **按地址退货、不分摊到出库单**：一个工地完工后余料一起退回，货天然跨很多张单。
 * 退货明细**不预先载入**，只列用户要退的那几行：
 * · 从某张出库单点「开销售退货」进来（?orderId=）：只载入那张单开过的「编号 × 色号」；
 * · 单独打开：选客户 → 选地址后是空表，输入编号回车，在这个地址的出货记录里查（含这段文字的编号）：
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
import FbSearchSelect from '../components/frappe/FbSearchSelect.vue'
import SalesLedgerSelect from '../components/sales/SalesLedgerSelect.vue'
import SalesFeeEditor from '../components/sales/SalesFeeEditor.vue'
import SalesCashierCard from '../components/sales/SalesCashierCard.vue'
import { paidSum, payStatusView } from '../domain/salesPresentation'
import { conversionRowOf, feeDraftFrom, feeErrors, feeTotalCents, toFeeDtos, type SalesFeeDraft } from '../components/sales/salesDraft'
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
import { getPaymentMethods } from '../services/settingsService'
import { usePermissions } from '../composables/usePermissions'
import { useCurrentWarehouse, useWarehouseSwitchGuard } from '../composables/useCurrentWarehouse'
import { useAppToast } from '../composables/useAppToast'
import { useSalesConfirm } from '../composables/useSalesConfirm'
import { formatMoney, rmbUpper, tryMoneyToCents } from '../utils/money'
import { todayIso } from '../utils/date'
import type {
  Customer,
  LedgerReturnable,
  LedgerReturnableLine,
  SalesCashierValue,
  SalesGoodsOption,
  SalesLedgerOption,
  SalesOrder,
} from '../types'
import SalesGoodsAdvancedSearch from '../components/sales/SalesGoodsAdvancedSearch.vue'
import SalesWalkInTag from '../components/sales/SalesWalkInTag.vue'
import { useColorLabel } from '../composables/useColorLabel'
import { useSalesConversion } from '../composables/useSalesConversion'

const { colorLabel } = useColorLabel()

/** 「完工退货」覆盖 95% 的场景，默认选中；原因整体选填，再点一次可取消 */
const REASONS = ['完工退货', '色差', '破损', '多发', '客户取消', '规格不符']

const route = useRoute()
const router = useRouter()
const appToast = useAppToast()
const { askDiscard } = useSalesConfirm()
const { canApproveInbound } = usePermissions()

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
const loadingLines = ref(false)
const saving = ref(false)

const date = ref(todayIso())
const reason = ref('完工退货')
const remark = ref('')
/** 散客退货单的送货地址（现场填）；普通客户的地址跟着所选地址账本走，不用这个 */
const walkInAddress = ref('')
const walkInAddressRef = ref<HTMLInputElement | null>(null)
/** 收银台：payments 为空 = 未退款；各笔之和 + 抹零 = 退款合计（组合退款 + 抹零，见 SalesPayPopover） */
const emptyCashier = (): SalesCashierValue => ({ payments: [], roundOffCents: 0 })
const cashier = ref<SalesCashierValue>(emptyCashier())
const paymentMethods = ref<string[]>([])
/** 本次退货量 / 单价（元，原样保存输入）。key = `${goodsId}|${colorCode}` */
const qtyMap = ref<Record<string, string>>({})
const priceMap = ref<Record<string, string>>({})
const fees = ref<SalesFeeDraft[]>([])
const expanded = ref<Set<string>>(new Set())
const search = ref('')
/** 编号框查到的候选（弹窗里挑一个加进退货列表）；空 = 弹窗关着 */
const candidates = ref<LedgerReturnableLine[]>([])
/** 散客在商品库里搜到的候选（候选浮层）与「高级搜索」弹窗；和 candidates 不会同时开着 */
const goodsOptions = ref<SalesGoodsOption[]>([])
const advancedVisible = ref(false)
const advancedCode = ref('')
const searchRef = ref<HTMLInputElement | null>(null)
const popRef = ref<HTMLElement | null>(null)
const popStyle = ref<Record<string, string>>({})
const qtyInputs = ref<Record<string, HTMLInputElement | null>>({})
const priceInputs = ref<Record<string, HTMLInputElement | null>>({})

/** 回车链：本次退货 → 单价 → 编号搜索框 */
function focusPrice(line: LedgerReturnableLine) {
  const input = priceInputs.value[keyOf(line)]
  input?.focus()
  input?.select()
}
function focusSearch() {
  searchRef.value?.focus()
}

/** 散客从商品库添加的行没有出货记录（free）：累计已售 / 已退 / 可退不适用 */
type ReturnLine = LedgerReturnableLine & { free?: boolean }
const keyOf = (line: LedgerReturnableLine) => `${line.goodsId}|${line.colorCode}`
/** 「已退完」：散客不限数量，永远不算退完 */
const isDoneLine = (line: LedgerReturnableLine) => !isWalkIn.value && line.returnableQty <= 0

/* ── 脏检查 ── */
const snapshot = ref('')
function serialize() {
  return JSON.stringify({
    ledgerId: ledgerId.value, warehouseId: warehouseId.value, date: date.value, reason: reason.value,
    remark: remark.value, address: walkInAddress.value, cashier: cashier.value, qty: qtyMap.value, price: priceMap.value, fees: fees.value,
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
onBeforeRouteLeave(() => (dirty.value ? askDiscard() : true))

/* ── 客户 / 地址 ── */
const customerOptions = computed(() => customers.value.map(c => ({ label: c.name, value: c.id, subtext: c.phone })))
/**
 * 已归档的地址**也列出来**（SalesLedgerSelect 的 include-archived）：工地完工 → 退余料 → 归档，顺序不一定。
 * 归档的账本只是不能再记账，退货本身没问题（冲减欠款那一步会失败并说明）。
 */
const selectedCustomerName = computed(() => customers.value.find(c => c.id === customerId.value)?.name ?? '')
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
  await pickLedger(ledger)
}

function switchToCustomer() {
  if (!isWalkIn.value) return
  walkInAddress.value = ''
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
  expanded.value = new Set()
  search.value = ''
  closeCandidates()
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

/** 并进现有清单：已经在表里的行保留（填过的退货量跟着 key 走，不会丢）。返回真正新增的行 */
function mergeLines(found: ReturnLine[]) {
  const current = prepared.value ?? emptyPrepared()
  const known = new Set(current.lines.map(keyOf))
  const added = found.filter(line => !known.has(keyOf(line)))
  const next = [...current.lines, ...added].sort((a, b) => a.code.localeCompare(b.code) || a.colorCode.localeCompare(b.colorCode))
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
 * 散客：输入编号回车，从商品库里找（和开销售单一样在所有商品里找，不限于卖出过的）。
 * 唯一命中直接加一行，多个就列在候选浮层里挑（和出库单一样），浮层底部「高级搜索」复用出库单的弹窗。
 */
async function addWalkInGoods() {
  const code = search.value.trim()
  goodsOptions.value = []
  if (!code || !ledgerId.value) return
  loadingLines.value = true
  try {
    const options = await searchSalesGoods(code, customerId.value || undefined, warehouseId.value || undefined)
    if (!options.length) {
      appToast.warn('商品库里没有这个编号', code, 2500)
      return
    }
    if (options.length === 1) await pickGoods(options[0])
    // 等结果回来的这会儿人已经点到别处去了：不再弹一个没人要的列表（回车可以重新查）
    else goodsOptions.value = document.activeElement === searchRef.value ? options : []
  } catch (err) {
    appToast.error('查找商品失败', err)
  } finally {
    loadingLines.value = false
  }
}

/** 选中一个商品 = 加一行并把光标放到它的「本次退货」框；已经在表里就直接定位过去 */
async function pickGoods(option: SalesGoodsOption) {
  goodsOptions.value = []
  search.value = ''
  const added = mergeLines([freeLine(option, option.priceCents ?? 0)])
  await nextTick()
  const key = `${option.goodsId}|${option.colorCode}`
  const target = added[0] ?? lines.value.find(line => keyOf(line) === key)
  if (target) qtyInputs.value[keyOf(target)]?.focus()
  if (!added.length) appToast.info('这个商品已经在表里了', `${option.code} / 色号 ${colorLabel(option.colorCode)}`, 2000)
}

/** 候选浮层底部的「高级搜索」：把已输入的编号带进去 */
function openAdvanced() {
  advancedCode.value = search.value
  goodsOptions.value = []
  advancedVisible.value = true
}

function pickFromAdvanced(option: SalesGoodsOption) {
  advancedVisible.value = false
  void pickGoods(option)
}

/** 品牌、供货商合成一列：「品牌 · 供货商」，缺哪个就只显示另一个，都没有显示「—」 */
const brandSupplier = (option: SalesGoodsOption) => [option.brand, option.supplierName].filter(Boolean).join(' · ') || '—'

/** 把这几个「编号 × 色号」从这个地址的出货记录里查出来并进清单（累计已售 / 已退 / 可退按地址汇总） */
async function loadLinesFor(wanted: Array<{ goodsId: number; code: string; colorCode: string }>) {
  const keys = new Set(wanted.map(item => `${item.goodsId}|${item.colorCode}`))
  const codes = [...new Set(wanted.map(item => item.code))]
  const results = await Promise.all(codes.map(code => prepareLedgerReturn(ledgerId.value, code, warehouseId.value || undefined)))
  mergeLines(results.flatMap(result => result.lines).filter(line => keys.has(keyOf(line))))
}

/** 从出库单点退货进来：只载入那张单开过的「编号 × 色号」，不列这个地址的其他出库记录 */
async function loadOrderLines(orderId: number) {
  try {
    const source = await getSalesOrder(orderId)
    // 从散客出库单开退货：送货地址照原单带过来，可以改
    if (source.isWalkIn && !walkInAddress.value) walkInAddress.value = source.address
    await loadLinesFor(source.items ?? [])
  } catch (err) {
    appToast.error('载入原单商品失败', err)
  }
}

/** 单独打开：输入编号回车，在这个地址的出货记录里查（含这段文字的编号）：唯一命中直接加，多个进候选弹窗 */
async function addLedgerGoods() {
  const code = search.value.trim()
  candidates.value = []
  if (!code || !ledgerId.value) return
  loadingLines.value = true
  try {
    const found = (await prepareLedgerReturn(ledgerId.value, code, warehouseId.value || undefined)).lines
    if (!found.length) {
      appToast.warn('这个地址没有卖出过这个编号', code, 2500)
      return
    }
    if (found.length === 1) pickCandidate(found[0])
    // 等结果回来的这会儿人已经点到别处去了：不再弹一个没人要的列表（回车可以重新查）
    else candidates.value = document.activeElement === searchRef.value ? found : []
  } catch (err) {
    appToast.error('查找出货记录失败', err)
  } finally {
    loadingLines.value = false
  }
}

/** 从候选里选一个：加进退货列表并把光标放到它的「本次退货」框。已退完的不能选 */
async function pickCandidate(line: LedgerReturnableLine) {
  if (line.returnableQty <= 0) {
    appToast.warn('这个商品已经退完了', `${line.code} / 色号 ${colorLabel(line.colorCode)}`, 2500)
    return
  }
  candidates.value = []
  search.value = ''
  const added = mergeLines([line])
  await nextTick()
  qtyInputs.value[keyOf(line)]?.focus()
  if (!added.length) appToast.info('这个商品已经在表里了', `${line.code} / 色号 ${colorLabel(line.colorCode)}`, 2000)
}

/**
 * 候选弹窗用 fixed 定位贴在编号框下面（单据外框 overflow:hidden，absolute 会被截）；
 * 下面放不下就翻到上面。窄屏往左靠，不伸出窗口右边。
 */
function placePop() {
  const input = searchRef.value
  if (!input || !(candidates.value.length || goodsOptions.value.length)) return
  const width = goodsOptions.value.length ? 690 : 640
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

/** 候选只在编号框（或弹窗自己）有焦点时开着：焦点去了别处就收起 */
function closeCandidatesUnlessInside(next: EventTarget | null) {
  if (next instanceof Node && (popRef.value?.contains(next) || next === searchRef.value)) return
  closeCandidates()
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
  delete qty[key]
  delete price[key]
  qtyMap.value = qty
  priceMap.value = price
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

/** 「规格 / 品牌」一列：规格在前，品牌在后（和出库单一致） */
const specBrand = (line: LedgerReturnableLine) => [line.spec, line.brand].filter(Boolean).join(' ')

function toggleExpand(line: LedgerReturnableLine) {
  const next = new Set(expanded.value)
  const key = keyOf(line)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  expanded.value = next
}

const lines = computed(() => prepared.value?.lines ?? [])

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
    else if (!isWalkIn.value && q > line.returnableQty) list.push(`${name} 最多还能退 ${line.returnableQty}，填了 ${q}`)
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
  canApproveInbound.value && Boolean(ledgerId.value) && totals.value.count > 0 && errors.value.length === 0
  && feeProblems.value.length === 0 && !saving.value
  // 所有作业只针对当前仓库：别的仓库的退货草稿要先在顶栏切过去
  && !warehouseMismatch.value)

/** 编号框回车：散客从商品库添加，其他客户在这个地址的出货记录里查 */
async function onSearchEnter() {
  if (!ledgerId.value) {
    appToast.warn('请先选择客户和送货地址', '选好地址后再输入编号查找要退的货', 2500)
    return
  }
  if (isWalkIn.value) await addWalkInGoods()
  else await addLedgerGoods()
}

/* ── 保存 ── */
/** post：保存后去单据页过账；print：过账成功后打印 */
async function save(post: boolean, print = false) {
  if (!canSave.value) return
  // 散客没有欠款可冲，过账前必须当场退款；只存草稿不拦（先存着、回头再退款）。
  // 不替用户默认：收银台点「已退款」，选方式、确认实退金额
  if (post && isWalkIn.value && totals.value.cents > 0 && !cashier.value.payments.length) {
    appToast.warn(
      '散客退货必须退款',
      '请在左侧收银台点「已退款」，选择退款方式并确认实退金额后再过账。也可以先保存草稿，退款后再过账；散客不建档，冲减不了欠款。',
      5000,
    )
    return
  }
  // 散客也要填送货地址：取货、以后查退货记录都靠它（散客不建档，地址只记在这张单上）
  if (isWalkIn.value && !walkInAddress.value.trim()) {
    appToast.warn('请填写送货地址', '散客退货单也要填送货地址，以后查退货记录要用', 3000)
    void nextTick(() => walkInAddressRef.value?.focus())
    return
  }
  saving.value = true
  try {
    const payload = {
      date: date.value,
      // 只有散客单带地址；普通客户的地址后端取地址账本
      ...(isWalkIn.value ? { address: walkInAddress.value.trim() } : {}),
      reason: reason.value || undefined,
      warehouseId: warehouseId.value || undefined,
      remark: remark.value.trim(),
      payments: cashier.value.payments,
      roundOffCents: cashier.value.payments.length ? cashier.value.roundOffCents : 0,
      lines: lines.value
        .filter(line => qtyOf(line) > 0)
        .map(line => ({ goodsId: line.goodsId, colorCode: line.colorCode, qty: qtyOf(line), priceCents: priceCentsOf(line) })),
      fees: toFeeDtos(fees.value),
    }
    const saved = editing.value
      ? await updateSalesReturn(editing.value.id, payload)
      : await createSalesReturn({ ...payload, ledgerId: ledgerId.value })
    markClean()
    if (!post) {
      appToast.success('退货草稿已保存', `${totals.value.count} 行 · 退款 ¥${formatMoney(saved.totalCents / 100)}，过账后回补库存`, 3500)
    }
    await router.replace({ path: `/sales-orders/${saved.id}`, query: post ? { post: '1', ...(print ? { print: '1' } : {}) } : {} })
  } catch (err) {
    appToast.error('保存失败', err)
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
    const [customerList, methodList] = await Promise.all([getCustomers(), getPaymentMethods(), ensureCurrentWarehouse()])
    customers.value = customerList
    paymentMethods.value = methodList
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
      cashier.value = { payments: (order.payments ?? []).map(payment => ({ ...payment })), roundOffCents: order.roundOffCents ?? 0 }
      fees.value = (order.fees ?? []).map(feeDraftFrom)
      if (isWalkIn.value) loadWalkInDraftLines(order)
      else await loadLinesFor(order.items ?? [])
      applyDraftItems(order)
    } else {
      editing.value = null
      date.value = todayIso()
      warehouseId.value = currentWarehouseId.value
      reason.value = '完工退货'
      remark.value = ''
      walkInAddress.value = ''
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
  const byKey = new Map(lines.value.map(line => [keyOf(line), line]))
  const qty: Record<string, string> = {}
  const price: Record<string, string> = {}
  const missing: string[] = []
  for (const item of order.items ?? []) {
    const key = `${item.goodsId}|${item.colorCode}`
    const line = byKey.get(key)
    if (!line) {
      missing.push(`${item.code}/${colorLabel(item.colorCode)}`)
      continue
    }
    qty[key] = String(item.qty)
    if (item.priceCents !== line.lastPriceCents) price[key] = (item.priceCents / 100).toFixed(2)
  }
  qtyMap.value = qty
  priceMap.value = price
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
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('resize', placePop)
  window.addEventListener('scroll', placePop, true)
  void load()
})
onBeforeUnmount(() => {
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
            <span class="sd-lbl">怎么退</span>
            <div class="sd-side-val">选地址 → 输入编号查这个工地卖出过的货 → 填退多少，核对单价。从出库单点「开销售退货」进来，只带那张单的商品。</div>
          </div>
          <div class="sd-side-item">
            <span class="sd-lbl">可退量</span>
            <div class="sd-side-val">按地址汇总：累计已售 − 已退。不分摊到具体出库单。</div>
          </div>
          <div class="sd-side-item">
            <span class="sd-lbl">单价</span>
            <div class="sd-side-val">默认取这个地址最近一次出货的单价，可改。</div>
          </div>
          <div class="sd-side-item">
            <span class="sd-lbl">库存</span>
            <div class="sd-side-val">过账后回补</div>
          </div>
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
              <h1>{{ editing ? '编辑退货单草稿' : '销售退货单' }}</h1>
              <span class="draft-dot">草稿</span>
              <span v-if="draftPay" class="sd-pay-chip" :class="draftPay.paid ? 'is-paid' : 'is-unpaid'">{{ draftPay.chip }}</span>
            </div>
          </div>
          <div class="sd-actions">
            <Button size="small" severity="secondary" outlined @click="cancel">取消</Button>
            <Button
              size="small" severity="secondary" outlined :disabled="!canSave" :loading="saving"
              :title="canApproveInbound ? '' : '需要「审核采购入库」权限——退货会让库存回补'"
              @click="save(false)"
            >
              <FluentIcon name="save" :size="13" />
              <span>保存草稿</span>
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

        <div v-if="!canApproveInbound" class="sd-callout is-warn">
          <div>你没有「审核采购入库」权限，可以查看可退清单，但不能保存退货单——退货会让库存回补，和入库审核是同一类权力。</div>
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

        <section class="sd-body">
          <!-- 散客：零散购买、现场结清的顾客，不建档。编辑草稿时不能换（地址不能改） -->
          <div v-if="!editing" class="sd-party-bar">
            <div class="sd-party-seg" role="radiogroup" aria-label="客户类型">
              <button type="button" role="radio" :class="{ on: !isWalkIn }" :aria-checked="!isWalkIn" @click="switchToCustomer">客户退货</button>
              <button
                type="button" role="radio" :class="{ on: isWalkIn }" :aria-checked="isWalkIn"
                title="零售散客退货，现场退款，不用建客户档案" @click="switchToWalkIn"
              >散客</button>
            </div>
            <span v-if="isWalkIn" class="sd-desc">零散购买、现场退款：不建档、不冲欠款</span>
          </div>
          <div class="sd-grid">
            <!-- 散客：客户格放类型标签；地址现场填（散客不建档，地址只记在这张单上），排版同客户退货的「客户 | 送货地址」 -->
            <div v-if="isWalkIn" class="sd-field">
              <label>客户</label>
              <div class="sd-walkin">
                <SalesWalkInTag />
              </div>
              <span class="sd-desc">不限是否买过、不限数量，请核对实物；在下方输入编号从商品库添加</span>
            </div>
            <div v-if="isWalkIn" class="sd-field">
              <label>送货地址 <span class="sd-req">*</span></label>
              <input ref="walkInAddressRef" v-model="walkInAddress" class="sd-input" maxlength="100" placeholder="送货地址">
            </div>
            <div v-if="!isWalkIn" class="sd-field">
              <!-- 0 = 未选。下拉只把 null / 空串当「没选」，直接传 0 会显示成「0」 -->
              <label>客户 <span class="sd-req">*</span></label>
              <FbSearchSelect
                :model-value="customerId || null" :options="customerOptions" :allow-custom="false" :disabled="Boolean(editing)"
                @update:model-value="value => customerId = Number(value) || 0"
                placeholder="选择客户…" search-placeholder="输入客户名或电话…" @change="onCustomerChange"
              />
            </div>
            <div v-if="!isWalkIn" class="sd-field">
              <label>送货地址 <span class="sd-req">*</span></label>
              <SalesLedgerSelect
                ref="ledgerSelectRef" :selected="selectedLedger" :customer-id="customerId" :customer-name="selectedCustomerName"
                include-archived exclude-walk-in :disabled="Boolean(editing)"
                @pick="pickLedger"
              />
              <span v-if="selectedLedger?.status === 'ARCHIVED'" class="sd-desc is-warn">已归档：可以退货，但不能冲减这个地址的欠款</span>
              <span v-else-if="editing" class="sd-desc">退货单的地址不能改；要换地址请作废后重开</span>
              <span v-else-if="customerId" class="sd-desc">退货按地址开，一个工地的余料一次退完</span>
              <span v-else class="sd-desc">可直接搜地址、电话、收货人，客户自动带出</span>
            </div>
            <div class="sd-field">
              <label>日期 <span class="sd-req">*</span></label>
              <input v-model="date" type="date" class="sd-input tnum">
            </div>
            <div class="sd-field"><label>收货人</label><div class="sd-val">{{ recipient }}</div></div>
            <div class="sd-field"><label>收货电话</label><div class="sd-val tnum">{{ recipientPhone }}</div></div>
            <div class="sd-field">
              <label>收货仓库</label>
              <div class="sd-val" :title="warehouseMismatch ? '这张单属于别的仓库；当前仓库在顶栏切换' : '一个门店对应一个仓库，这里不能改'">{{ warehouseName }}<span v-if="warehouseMismatch">（非当前仓库）</span></div>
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
          <div class="entry-strip">
            <div class="sd-field entry-code">
              <label>编号</label>
              <input
                v-model="search" class="sd-input tnum"
                ref="searchRef" @keydown.enter.prevent="onSearchEnter" @keydown.esc="closeCandidates"
                @blur="closeCandidatesUnlessInside(($event as FocusEvent).relatedTarget)"
              >
              <!-- fixed 定位（见 placePop）；点列表时别让输入框失焦，否则 blur 先把列表收了，点击落空 -->
              <div
                v-if="candidates.length" ref="popRef" class="rp-pop" :style="popStyle" tabindex="-1"
                @mousedown.prevent @focusout="closeCandidatesUnlessInside(($event as FocusEvent).relatedTarget)"
              >
                <div class="rp-head">
                  <span>匹配到 {{ candidates.length }} 个商品，点选加入退货</span>
                  <span class="num">累计已售</span><span class="num">已退</span><span class="num">可退</span><span class="num">最近出货价</span>
                </div>
                <button
                  v-for="line in candidates" :key="keyOf(line)" type="button" class="rp-opt"
                  :class="{ 'is-done': line.returnableQty <= 0 }" @click="pickCandidate(line)"
                >
                  <span class="rp-main">
                    <span class="sd-batch" :class="{ 'is-df': line.colorCode === 'DF' }">{{ colorLabel(line.colorCode) }}</span>
                    <span class="strong tnum">{{ line.code }}</span>
                    <span class="muted rp-spec" :title="line.spec">{{ line.spec }}</span>
                  </span>
                  <span class="num tnum">{{ line.soldQty }}</span>
                  <span class="num tnum muted">{{ line.returnedQty || '—' }}</span>
                  <span class="num tnum strong">{{ line.returnableQty <= 0 ? '已退完' : line.returnableQty }}</span>
                  <span class="num tnum">¥{{ formatMoney(line.lastPriceCents / 100) }}</span>
                </button>
              </div>
              <!-- 散客：商品库候选，样式和出库单一致；底部「高级搜索」复用出库单的弹窗 -->
              <div
                v-if="goodsOptions.length" ref="popRef" class="entry-pop" :style="popStyle" tabindex="-1"
                @mousedown.prevent @focusout="closeCandidatesUnlessInside(($event as FocusEvent).relatedTarget)"
              >
                <div class="entry-pop-head">
                  <span>匹配到 {{ goodsOptions.length }} 个编号，点选加入退货。</span>
                  <span class="entry-opt-side">库位 · 单价</span>
                  <span>品牌 · 供货商</span>
                </div>
                <button
                  v-for="option in goodsOptions" :key="`${option.goodsId}|${option.colorCode}`"
                  type="button" class="entry-opt" @click="pickGoods(option)"
                >
                  <span class="entry-opt-main">
                    <span class="sd-batch" :class="{ 'is-df': option.colorCode === 'DF' }">{{ colorLabel(option.colorCode) }}</span>
                    <span class="strong tnum">{{ option.code }}</span>
                    <span class="muted">{{ option.spec }}</span>
                  </span>
                  <span class="entry-opt-side">
                    <span v-if="option.location" class="sd-loc">{{ option.location }}</span>
                    <span v-else class="sd-loc-none">未记库位</span>
                    <span class="tnum">{{ option.priceCents == null ? '无参考价' : `¥${formatMoney(option.priceCents / 100)}` }}</span>
                  </span>
                  <span class="entry-opt-cell" :title="brandSupplier(option)">{{ brandSupplier(option) }}</span>
                </button>
                <div class="entry-pop-foot">
                  <button type="button" class="entry-adv" @click="openAdvanced">
                    <FluentIcon name="search" :size="13" />
                    <span>高级搜索</span>
                  </button>
                </div>
              </div>
            </div>
            <span class="sd-hint">退货商品仅在该地址出货记录里面查询；数量、单价在行里修改</span>
          </div>
          <div class="sd-table-scroll"><table class="sd-table">
            <colgroup>
              <col style="width: 44px"><col style="width: 132px"><col><col style="width: 56px"><col style="width: 76px"><col style="width: 76px">
              <!-- 本次退货列多留一个换算图标的位置 -->
              <col style="width: 56px"><col style="width: 64px"><col style="width: 168px"><col style="width: 176px"><col style="width: 100px"><col style="width: 44px">
            </colgroup>
            <thead>
              <tr>
                <th /><th>编号</th><th>规格 / 品牌</th><th>色号</th><th>库位</th><th class="num">累计已售</th><th class="num">已退</th>
                <th class="num">可退</th><th class="num">本次退货</th><th class="num">单价</th><th class="num">退款</th><th />
              </tr>
            </thead>
            <tbody>
              <tr v-if="loadingLines" class="empty"><td colspan="12">正在读取可退清单…</td></tr>
              <tr v-else-if="!ledgerId" class="empty"><td colspan="12">先选送货地址（可直接搜地址或电话）</td></tr>
              <tr v-else-if="!lines.length" class="empty">
                <td colspan="12">{{ isWalkIn
                  ? '散客不预先载入出库记录：在上面输入编号，回车从商品库添加要退的货（不限于散客买过的）'
                  : '在上面输入编号，回车从这个地址的出货记录里添加要退的货' }}</td>
              </tr>
              <template v-else>
                <template v-for="line in lines" :key="keyOf(line)">
                <tr :class="{ 'is-done': isDoneLine(line) }">
                  <td>
                    <button v-if="line.sources.length" type="button" class="expand" :title="expanded.has(keyOf(line)) ? '收起' : '展开来源原单'" @click="toggleExpand(line)">
                      <FluentIcon :name="expanded.has(keyOf(line)) ? 'chevron-down' : 'chevron-right'" :size="12" />
                    </button>
                  </td>
                  <td class="strong tnum">{{ line.code }}</td>
                  <td class="ellipsis" :title="specBrand(line)">{{ specBrand(line) || '—' }}</td>
                  <td><span class="sd-batch" :class="{ 'is-df': line.colorCode === 'DF' }">{{ colorLabel(line.colorCode) }}</span></td>
                  <td>
                    <span v-if="line.location" class="sd-loc">{{ line.location }}</span>
                    <span v-else class="sd-loc-none">未记库位</span>
                  </td>
                  <td class="num" :class="{ muted: (line as ReturnLine).free }">{{ (line as ReturnLine).free ? '—' : line.soldQty }}</td>
                  <td class="num muted">{{ (line as ReturnLine).free ? '—' : (line.returnedQty || '—') }}</td>
                  <td class="num strong" :class="{ muted: isWalkIn }">{{ isWalkIn ? '—' : line.returnableQty }}</td>
                  <td class="num">
                    <input
                      :ref="el => { qtyInputs[keyOf(line)] = el as HTMLInputElement | null }"
                      class="sd-cell-input" :class="{ 'is-err': !isWalkIn && qtyOf(line) > line.returnableQty }"
                      :value="qtyMap[keyOf(line)] ?? ''" :disabled="isDoneLine(line)"
                      :placeholder="isDoneLine(line) ? '已退完' : '0'"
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
                        class="sd-cell-input" :class="{ 'is-err': qtyOf(line) > 0 && !Number.isFinite(priceCentsOf(line)) }"
                        :value="priceInputValue(line)" :disabled="isDoneLine(line)"
                        title="清空恢复为上次出货价"
                        @change="setPrice(line, ($event.target as HTMLInputElement).value)"
                        @keydown.enter.prevent="($event.target as HTMLInputElement).blur(); focusSearch()"
                      >
                    </span>
                  </td>
                  <td class="num strong">{{ amountOf(line) ? `−¥${formatMoney(amountOf(line) / 100)}` : '—' }}</td>
                  <td class="ctr">
                    <button type="button" class="row-remove" title="删除这一行" @click="removeLine(line)">
                      <FluentIcon name="dismiss" :size="12" />
                    </button>
                  </td>
                </tr>
                <tr v-if="expanded.has(keyOf(line))" class="is-sub">
                  <td />
                  <td colspan="11">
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
              </template>
            </tbody>
          </table></div>
        </section>

        <SalesGoodsAdvancedSearch
          :visible="advancedVisible" :customer-id="customerId" :warehouse-id="warehouseId" :initial-code="advancedCode"
          @close="advancedVisible = false" @pick="pickFromAdvanced"
        />

        <section class="sd-totals">
          <div>
            <div class="sd-t-row"><span>退货行数</span><span class="val">{{ totals.count }}</span></div>
            <div class="sd-t-row"><span>退货数量</span><span class="val is-back">+{{ totals.qty }}</span></div>
            <div class="sd-t-row" :title="returnWeight.title || undefined"><span>总重量</span><span class="val">{{ returnWeight.text }}</span></div>
          </div>
          <div>
            <div class="sd-t-row"><span>货款退款</span><span class="val">−¥{{ formatMoney(totals.goodsCents / 100) }}</span></div>
            <SalesFeeEditor v-model="fees" doc-type="RETURN" />
            <div class="sd-t-row is-grand">
              <span>退款合计</span>
              <span class="val" :class="{ 'is-err-text': totals.cents < 0 }">−¥{{ formatMoney(Math.abs(totals.cents) / 100) }}</span>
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
      </main>
    </div>
  </div>
</template>

<style scoped src="../components/sales/sales-doc.css"></style>
<style scoped>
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
.entry-strip { padding: 4px 24px 12px; display: flex; align-items: flex-end; gap: 10px; }
.entry-code { width: 300px; max-width: 100%; }
.entry-code .sd-input { width: 100%; }
.entry-strip .sd-hint { margin-left: auto; line-height: 32px; }
.rp-pop {
  position: fixed;
  z-index: 20;
  width: 640px;
  overflow-y: auto;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-flyout);
  font-weight: 400;
}
/* 散客候选浮层：和出库单 SalesOrderItemsEditor 的 .entry-pop 一致（少一列可用量） */
.entry-pop {
  position: fixed;
  z-index: 20;
  width: 690px;
  overflow-y: auto;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-flyout);
  font-weight: 400;
}
.entry-pop-head, .entry-opt {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 190px 150px;
  align-items: center;
  column-gap: 10px;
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
.entry-opt:hover, .entry-opt:focus-visible { background: var(--fui-neutral-hover); outline: none; }
.entry-opt-main { min-width: 0; display: flex; align-items: center; gap: 10px; }
.entry-opt-side { display: flex; align-items: center; justify-content: flex-end; gap: 10px; }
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
  grid-template-columns: minmax(0, 1fr) 72px 56px 64px 96px;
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
.rp-opt:hover, .rp-opt:focus-visible { background: var(--fui-neutral-hover); outline: none; }
.rp-opt.is-done { color: var(--fui-text-disabled); cursor: not-allowed; }
.rp-main { min-width: 0; display: flex; align-items: center; gap: 10px; }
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

tr.is-done td { color: var(--fui-text-disabled); }
/* 压过 .sd-in-words 的灰字：保存按钮为什么是灰的，要看得出来 */
.sd-in-words.is-warn-text { color: var(--fui-warning-fg); }
.unit { margin-left: 4px; }
</style>
