<script setup lang="ts">
/**
 * 采购单据页 /purchase/orders/:id（id = new 为新建）。原型见 specs/002-inventory/prototypes/purchase-doc.html v3。
 * 2026-10-11 替换「新建 / 编辑采购单」弹窗（PurchaseOrderFormModal）和列表里的展开详情，版式照搬销售单据页。
 *
 * 状态：新建中 →「保存草稿」→ 草稿 →「确认开单」→ 已开单。
 * · 草稿不占单号，不能提货、付款，也不进待提货和指标；确认开单时才分配单号、明细才写进进货明细。
 * · 已开单 = 过账，整张单锁定（2026-10-14 用户定）：明细、费用、日期、备注都不能再改，没有「保存修改」，
 *   只能登记提货、付款、作废（后端同样拦）。开错了作废重开；已入库的走采购退货或红冲。
 * · 提货在本页登记：明细行提货图标 → 行内浮层（只提一个编号）；页头「登记提货」→ 弹窗勾选（一车多个编号）。
 *   「提货记录」页签按提货日期分组。有没保存的修改时先保存再提货。
 * · 付款按整张采购单结算，侧栏「登记付款」弹出收款浮层 PurchaseOrderPayPopover（版式同销售收银台，里面能更正已付）。
 *   付过款的可以「撤销付款」：整张单退回未付款，已付金额、付款日期、付款方式清空（2026-10-21）。
 * · 整单费用名称只能从「设置 → 系统字段管理 → 采购单费用名称」选。
 * · 已开单的不删除，只能「作废」（2026-10-12）：有货入库、已付款的不能作废，要先撤销付款。
 *   作废后单号后面挂「已作废」，整张单只读，明细和提货记录按作废时的样子留档。草稿仍是直接删除。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router'
import Button from 'primevue/button'
import DatePicker from 'primevue/datepicker'
import FbSearchSelect from '../components/frappe/FbSearchSelect.vue'
import SalesFeeEditor from '../components/sales/SalesFeeEditor.vue'
import PurchaseOrderItemsEditor from '../components/purchase/PurchaseOrderItemsEditor.vue'
import PurchasePickupPopover from '../components/purchase/PurchasePickupPopover.vue'
import PurchasePickupDialog from '../components/purchase/PurchasePickupDialog.vue'
import PurchasePickupRecords from '../components/purchase/PurchasePickupRecords.vue'
import PurchaseOrderPayPopover from '../components/purchase/PurchaseOrderPayPopover.vue'
import PurchasePaymentStatus from '../components/purchase/PurchasePaymentStatus.vue'
import { formatPurchaseDiffReason } from '../domain/accountExpense'
import GoodsFormModal from '../components/goods/GoodsFormModal.vue'
import {
  draftFromItem, draftTotals, feeDraftFromPurchase, itemErrors, mergeDuplicateRows, toItemDraft, toPurchaseFeeDrafts,
  type PurchaseDraftItem,
} from '../components/purchase/purchaseDraft'
import { feeErrors, type SalesFeeDraft } from '../components/sales/salesDraft'
import {
  correctPurchaseOrderPayAmount,
  createPurchaseOrder,
  createPurchasePickupBatch,
  deletePurchaseOrder,
  deletePurchasePickup,
  getPurchaseOrder,
  openPurchaseOrder,
  payPurchaseOrder,
  undoPurchaseOrderPayment,
  updatePurchaseOrder,
  voidPurchaseOrder,
} from '../services/purchaseOrderService'
import { getSuppliers } from '../services/supplierService'
import { createGoods, getGoodsSpecs, getGoodsUnits } from '../services/goodsService'
import { getPaymentMethods, getPurchaseFeeNames } from '../services/settingsService'
import { useCurrentWarehouse, useWarehouseSwitchGuard } from '../composables/useCurrentWarehouse'
import { useDataSyncRefresh } from '../composables/useDataSyncRefresh'
import { usePermissions } from '../composables/usePermissions'
import { useAppToast } from '../composables/useAppToast'
import { useSalesConfirm } from '../composables/useSalesConfirm'
import { useSalesConversion } from '../composables/useSalesConversion'
import { formatMoney, rmbUpper } from '../utils/money'
import { dateToIso, isoToDate, todayIso } from '../utils/date'
import type {
  Goods,
  PurchaseOrderDetail,
  PurchaseOrderDraft,
  PurchaseOrderPayCorrectionDraft,
  PurchaseOrderPaymentDraft,
  PurchasePickup,
  PurchasePickupBatchDraft,
  Supplier,
} from '../types'

const route = useRoute()
const router = useRouter()
const appToast = useAppToast()
const { ask, askDiscard } = useSalesConfirm()
const { totalWeightView } = useSalesConversion()
const { warehouses, currentWarehouseId, ensureCurrentWarehouse } = useCurrentWarehouse()

const order = ref<PurchaseOrderDetail | null>(null)
const loading = ref(false)
const saving = ref(false)
const busy = ref(false)

const suppliers = ref<Supplier[]>([])
const goodsUnits = ref<string[]>([])
const goodsSpecs = ref<string[]>([])
const paymentMethods = ref<string[]>([])
let bootstrapped = false

const form = reactive({ date: todayIso(), supplierId: 0, supplierName: '', remark: '' })
const formDateModel = computed<Date | null>({
  get: () => isoToDate(form.date),
  set: (val) => {
    if (val instanceof Date && !Number.isNaN(val.getTime())) form.date = dateToIso(val)
  },
})
const items = ref<PurchaseDraftItem[]>([])
const fees = ref<SalesFeeDraft[]>([])
const editorRef = ref<InstanceType<typeof PurchaseOrderItemsEditor> | null>(null)

const isNew = computed(() => String(route.params.id) === 'new')
const status = computed<'NEW' | 'DRAFT' | 'OPEN' | 'VOID'>(() => order.value?.status ?? 'NEW')
const opened = computed(() => status.value === 'OPEN')
/** 已作废：只读，不能改、不能提货付款 */
const voided = computed(() => status.value === 'VOID')
/** 只有「查看进货管理」权限：和作废的单一样整张只读，没有任何操作按钮（后端同样拦写接口） */
const { canEditPurchase, canPayPurchase } = usePermissions()
const viewOnly = computed(() => voided.value || !canEditPurchase.value)
const activeTab = ref<'detail' | 'pickups'>('detail')
watch(() => route.params.id, () => { activeTab.value = 'detail' })

/* ── 脏检查 ── */
const snapshot = ref('')
const serialize = () => JSON.stringify({ form, items: items.value, fees: fees.value })
const dirty = computed(() => snapshot.value !== '' && serialize() !== snapshot.value)
function markClean() {
  snapshot.value = serialize()
}
function confirmDiscard() {
  if (!dirty.value || contentLocked.value) return Promise.resolve(true)
  return askDiscard(() => saveDraft(true, true))
}
onBeforeRouteLeave(() => confirmDiscard())
onBeforeRouteUpdate(() => confirmDiscard())

/* ── 载入 ── */
function resetForm() {
  form.date = todayIso()
  form.supplierId = 0
  form.supplierName = ''
  form.remark = ''
  items.value = []
  fees.value = []
}

function fillForm(source: PurchaseOrderDetail) {
  form.date = source.date
  form.supplierId = source.supplierId
  form.supplierName = source.supplierName
  form.remark = source.remark
  items.value = source.items.map(draftFromItem)
  fees.value = source.fees.map(feeDraftFromPurchase)
}

/** 服务器回来的最新单据：表单、明细跟着换，算干净 */
function absorb(detail: PurchaseOrderDetail) {
  order.value = detail
  fillForm(detail)
  markClean()
}

async function load() {
  if (!/^\/purchase\/orders\/(new|\d+)$/.test(route.path)) return
  if (isNew.value && !canEditPurchase.value) {
    appToast.warn('没有编辑进货的权限', '不能新建采购单', 3000)
    backToList()
    return
  }
  loading.value = true
  try {
    if (!bootstrapped) {
      const [supplierList, units, specs, methods] = await Promise.all([
        getSuppliers(), getGoodsUnits(), getGoodsSpecs(), getPaymentMethods(),
      ])
      suppliers.value = supplierList
      goodsUnits.value = units
      goodsSpecs.value = specs
      paymentMethods.value = methods
      bootstrapped = true
    }
    await ensureCurrentWarehouse()
    if (isNew.value) {
      order.value = null
      resetForm()
      markClean()
    } else {
      absorb(await getPurchaseOrder(Number(route.params.id)))
    }
  } catch (err) {
    appToast.error('打开采购单失败', err)
    void router.replace({ path: '/purchase', query: { tab: 'orders' } })
    return
  } finally {
    loading.value = false
  }
  if (isNew.value) void nextTick(() => editorRef.value?.focusCode())
}

/* ── 供货商：有明细后锁定，否则会把 A 家的编号存成 B 家的单 ── */
const supplierOptions = computed(() => suppliers.value.map(supplier => ({
  label: supplier.name,
  value: supplier.id,
  subtext: [supplier.address, supplier.phone].filter(Boolean).join(' · '),
})))
const supplierLocked = computed(() => opened.value || viewOnly.value || items.value.length > 0)
/** 单据内容不能改：已开单（过账）、已作废或没有编辑权限 */
const contentLocked = computed(() => opened.value || viewOnly.value)
const selectedSupplier = computed(() => suppliers.value.find(supplier => supplier.id === form.supplierId) ?? null)
function pickSupplier(value: string | number | null) {
  const supplier = suppliers.value.find(item => item.id === Number(value)) ?? null
  form.supplierId = supplier?.id ?? 0
  form.supplierName = supplier?.name ?? ''
  if (supplier) editorRef.value?.focusCode()
}

/* ── 仓库：单据属于开单时的当前仓库；不是当前仓库的单只读，先在顶栏切过去 ── */
const orderWarehouseId = computed(() => order.value?.warehouseId || currentWarehouseId.value)
const warehouseName = computed(() => warehouses.value.find(w => w.id === orderWarehouseId.value)?.name ?? '')
const warehouseMismatch = computed(() => Boolean(order.value?.warehouseId) && order.value!.warehouseId !== currentWarehouseId.value)
function blockedByWarehouse() {
  if (!warehouseMismatch.value) return false
  appToast.warn('不是当前仓库的采购单', `这张单属于「${warehouseName.value}」，先在顶栏切换到该仓库再操作`, 3500)
  return true
}
useWarehouseSwitchGuard(() =>
  isNew.value && items.value.length > 0 ? '采购单里已有未保存的明细，请先保存草稿或清空明细后再切换仓库。' : false)

/* ── 合计 ── */
const totals = computed(() => draftTotals(items.value, fees.value))
const weight = computed(() => totalWeightView(items.value.map(item => ({
  spec: item.spec, unit: item.unit, qty: item.qty, specId: item.specId,
}))))
const remainingQty = computed(() => Math.round((totals.value.qty - totals.value.picked) * 10000) / 10000)
const unpaid = computed(() => Math.max(0, Math.round(((order.value ? totals.value.payable : 0) - (order.value?.payAmount ?? 0)) * 100) / 100))
const pickState = computed(() => {
  if (!opened.value) return null
  if (totals.value.picked <= 0) return { label: '未提货', tone: 'is-warn' }
  if (remainingQty.value <= 0) return { label: '已提完', tone: 'is-done' }
  return { label: '部分提货', tone: 'is-brand' }
})
const payState = computed(() => {
  if (!opened.value || !order.value || order.value.payableAmount <= 0) return null
  if (order.value.payStatus === 1) return { label: '已结清', tone: 'is-paid' }
  if (order.value.payAmount <= 0) return { label: '未付款', tone: 'is-unpaid' }
  if (order.value.unpaidAmount <= 0) return { label: '已结清', tone: 'is-paid' }
  return { label: '部分付款', tone: 'is-unpaid' }
})
const payDiffReasonText = computed(() => formatPurchaseDiffReason(order.value?.payDiffReason, order.value?.payDiffNote))
const yuan = (value: number) => `${value < 0 ? '−' : ''}¥${formatMoney(Math.abs(value))}`
const title = computed(() => order.value?.orderNo || (isNew.value ? '新建采购单' : '采购单'))

/* ── 保存 ── */
function buildDraft(strict: boolean): PurchaseOrderDraft | null {
  if (!form.supplierId) {
    appToast.warn('请先选择供货商', '编号只在所选供货商的商品档案里查找', 2500)
    return null
  }
  if (!form.date) {
    appToast.warn('开单日期不能为空', '', 2500)
    return null
  }
  const feeProblems = feeErrors(fees.value)
  if (feeProblems.length) {
    appToast.warn('整单费用没填完整', feeProblems.join('；'), 4000)
    return null
  }
  const merged = mergeDuplicateRows(items.value)
  const problems = itemErrors(merged, strict)
  if (problems.length) {
    appToast.warn(strict ? '还不能保存' : '草稿里有填错的数', problems.slice(0, 3).join('；'), 4000)
    return null
  }
  return {
    date: form.date,
    supplierId: form.supplierId,
    supplierName: form.supplierName,
    remark: form.remark.trim(),
    items: merged.map(toItemDraft),
    fees: toPurchaseFeeDrafts(fees.value),
  }
}

/**
 * 保存草稿。leaving：从「有未保存的修改」弹窗保存后离开，新单存完不要再跳到它的单据页；
 * navigate = false：确认开单先存再开，跳转留到开单之后——否则跳转触发的重新载入可能晚于开单返回，把草稿状态盖回来
 */
async function saveDraft(silent = false, leaving = false, navigate = true): Promise<boolean> {
  if (saving.value || opened.value || blockedByWarehouse()) return false
  const draft = buildDraft(false)
  if (!draft) return false
  saving.value = true
  try {
    const saved = order.value
      ? await updatePurchaseOrder(order.value.id, draft)
      : await createPurchaseOrder({ ...draft, draft: true })
    absorb(saved)
    if (!silent) appToast.success('草稿已保存', '草稿不占单号，确认开单时才分配', 2500)
    if (isNew.value && !leaving && navigate) await router.replace(`/purchase/orders/${saved.id}`)
    return true
  } catch (err) {
    appToast.error('保存失败', err)
    return false
  } finally {
    saving.value = false
  }
}

/** 确认开单：先存草稿（存的是界面上的内容），再按正式规则开单、分配单号 */
async function confirmOpen() {
  if (busy.value || saving.value || blockedByWarehouse()) return
  if (!buildDraft(true)) return
  if ((dirty.value || !order.value) && !(await saveDraft(true, false, false))) return
  const target = order.value
  if (!target) return
  busy.value = true
  try {
    const detail = await openPurchaseOrder(target.id)
    absorb(detail)
    appToast.success(`已开单 ${detail.orderNo}`, '单号已分配，可以登记提货、付款了', 3000)
    if (isNew.value) await router.replace(`/purchase/orders/${detail.id}`)
  } catch (err) {
    appToast.error('开单失败', err)
  } finally {
    busy.value = false
  }
}

/** 删除草稿：草稿没有单号，删了不留记录 */
function confirmDelete() {
  const target = order.value
  if (!target || target.status !== 'DRAFT' || blockedByWarehouse()) return
  ask({
    header: '删除这张草稿？',
    tone: 'danger',
    body: '草稿没有单号，删除后不留记录。',
    acceptLabel: '删除',
    onAccept: async () => {
      try {
        await deletePurchaseOrder(target.id)
        markClean()
        appToast.info('草稿已删除', target.supplierName, 2000)
        void router.replace({ path: '/purchase', query: { tab: 'orders' } })
      } catch (err) {
        appToast.error('删除失败', err)
      }
    },
  })
}

/** 作废已开单的采购单。入库过、付过款的先在这里拦下说清楚（后端同样拦） */
function confirmVoid() {
  const target = order.value
  if (!target || !opened.value || blockedByWarehouse()) return
  const receivedCount = target.items.filter(item => item.receivedQty > 0).length
  if (receivedCount > 0) {
    appToast.warn('不能作废', `已有 ${receivedCount} 个编号入库，库存已经按它记过账了。如需更正请走采购退货或红冲`, 5000)
    return
  }
  if (target.payAmount > 0) {
    appToast.warn('不能作废', `这张单已付 ${yuan(target.payAmount)}。请先点左侧「撤销付款」再作废`, 5000)
    return
  }
  const hasReversedInbound = (target.reversedInboundCount ?? 0) > 0
  const traceHint = hasReversedInbound
    ? '作废后单号与明细快照保留，已红冲的入库单和红冲单仍可追溯到本采购单，不再计入待提货和统计，不能恢复。'
    : '作废后单号保留、单据只读，不再计入待提货和统计，不能恢复。'
  ask({
    header: `作废采购单 ${target.orderNo}？`,
    tone: 'danger',
    body: target.pickedQty > 0
      ? `该单已提货 ${target.pickedQty}，这些提货会一并撤下，也从待入库审核里撤下。${traceHint}`
      : traceHint,
    acceptLabel: '作废',
    onAccept: async () => {
      busy.value = true
      try {
        absorb(await voidPurchaseOrder(target.id))
        activeTab.value = 'detail'
        appToast.info('采购单已作废', target.orderNo, 2500)
      } catch (err) {
        appToast.error('作废失败', err)
      } finally {
        busy.value = false
      }
    },
  })
}

function backToList() {
  void router.push({ path: '/purchase', query: { tab: 'orders' } })
}

/* ── 提货 ── */
/** 上一次提货填的日期、车牌司机：连着提不用重填 */
const pickDefaults = reactive({ date: todayIso(), remark: '' })
const pickTarget = ref<PurchaseDraftItem | null>(null)
const pickPopover = ref<InstanceType<typeof PurchasePickupPopover> | null>(null)
const pickDialogVisible = ref(false)

function pickupBlocked() {
  return blockedByWarehouse()
}

async function onPickRow(item: PurchaseDraftItem, anchor: HTMLElement) {
  if (pickTarget.value?.key === item.key) {
    pickPopover.value?.hide()
    return
  }
  if (pickupBlocked()) return
  const wasOpen = !!pickTarget.value
  pickTarget.value = item
  // 等浮层拿到新的 target 再打开：show() 里按它的未提量填默认数量
  await nextTick()
  // PrimeVue 靠 event.currentTarget 认「点的是触发按钮」；传空事件会被紧接着冒泡到 document 的这次点击当成外部点击立刻关掉
  pickPopover.value?.show({ currentTarget: anchor } as unknown as Event, anchor)
  if (wasOpen) {
    await nextTick()
    pickPopover.value?.alignOverlay()
  }
}

function openPickDialog() {
  if (pickupBlocked()) return
  pickPopover.value?.hide()
  pickDialogVisible.value = true
}

async function submitPickup(payload: PurchasePickupBatchDraft) {
  const target = order.value
  if (!target) return false
  busy.value = true
  try {
    absorb(await createPurchasePickupBatch(target.id, payload))
    pickDefaults.date = payload.date
    pickDefaults.remark = payload.remark
    return true
  } catch (err) {
    appToast.error('提货登记失败', err)
    return false
  } finally {
    busy.value = false
  }
}

async function confirmRowPickup(payload: { qty: number; date: string; remark: string }) {
  const item = pickTarget.value
  if (!item?.id) return
  const ok = await submitPickup({ date: payload.date, remark: payload.remark, lines: [{ recordId: item.id, qty: payload.qty }] })
  if (!ok) return
  pickPopover.value?.hide()
  appToast.success(`已提货 ${item.code} ${payload.qty}${item.unit}`, '已进入待入库审核', 2500)
}

async function confirmBatchPickup(payload: PurchasePickupBatchDraft) {
  if (!(await submitPickup(payload))) return
  pickDialogVisible.value = false
  appToast.success(`已登记提货 · ${payload.lines.length} 个编号`, '这一车已进入待入库审核', 2500)
}

function undoPickup(pickup: PurchasePickup) {
  const item = order.value?.items.find(row => row.id === pickup.recordId)
  ask({
    header: '撤销这笔提货？',
    tone: 'danger',
    body: `${item?.code ?? ''} · ${pickup.date} 提货 ${pickup.qty}${item?.unit ?? ''}。撤销后这些货回到「未提」，也从待入库审核里撤下。`,
    acceptLabel: '撤销',
    onAccept: async () => {
      busy.value = true
      try {
        const detail = await deletePurchasePickup(pickup.id)
        if (detail) absorb(detail)
        appToast.info('已撤销提货', '', 2000)
      } catch (err) {
        appToast.error('撤销失败', err)
      } finally {
        busy.value = false
      }
    },
  })
}

/* ── 付款 ── */
const payPopover = ref<InstanceType<typeof PurchaseOrderPayPopover> | null>(null)
/** 收款浮层开着：Ctrl+S 不抢 */
const paymentOpen = ref(false)
const paymentSaving = ref(false)
function openPayment(event: Event) {
  if (!canPayPurchase.value || !order.value || blockedByWarehouse()) return
  paymentOpen.value = true
  payPopover.value?.show(event, event.currentTarget as HTMLElement)
}
async function runPayment(action: () => Promise<PurchaseOrderDetail>, failTitle: string) {
  if (!canPayPurchase.value) return
  paymentSaving.value = true
  try {
    const detail = await action()
    absorb(detail)
    payPopover.value?.hide()
    appToast.success(detail.payStatus === 1 ? '本单已结清' : '付款已记录', `累计已付 ${yuan(detail.payAmount)}`, 2500)
  } catch (err) {
    appToast.error(failTitle, err)
  } finally {
    paymentSaving.value = false
  }
}
function confirmPayment(payload: PurchaseOrderPaymentDraft) {
  const target = order.value
  if (target) void runPayment(() => payPurchaseOrder(target.id, payload), '付款登记失败')
}
function confirmPayCorrection(payload: PurchaseOrderPayCorrectionDraft) {
  const target = order.value
  if (target) void runPayment(() => correctPurchaseOrderPayAmount(target.id, payload), '更正失败')
}
/** 撤销付款：退回未付款，已付金额、日期、方式都清空 */
function confirmUndoPayment() {
  const target = order.value
  if (!canPayPurchase.value || !target || target.payAmount <= 0 || blockedByWarehouse()) return
  ask({
    header: `撤销 ${target.orderNo} 的付款？`,
    tone: 'danger',
    body: `已付 ${yuan(target.payAmount)} 将清零，付款日期、付款方式一并清空，这张单退回「未付款」。撤销会记入操作日志。`,
    acceptLabel: '撤销付款',
    onAccept: async () => {
      if (!canPayPurchase.value) return
      paymentSaving.value = true
      try {
        absorb(await undoPurchaseOrderPayment(target.id))
        appToast.info('已撤销付款', target.orderNo, 2500)
      } catch (err) {
        appToast.error('撤销付款失败', err)
      } finally {
        paymentSaving.value = false
      }
    },
  })
}

/* ── 就地建档：当前供货商名下没有这个编号 ── */
const quickAddVisible = ref(false)
const quickAddPrefill = ref<Goods | null>(null)
function openQuickAdd(code: string) {
  if (!form.supplierId) return
  quickAddPrefill.value = {
    id: 0, code, brand: '', spec: '', specUnit: '', specId: 0, unit: '',
    supplierId: form.supplierId, supplierName: form.supplierName, price: 0, remark: '',
  }
  quickAddVisible.value = true
}
async function onQuickAddSave(data: Omit<Goods, 'id' | 'specId'> & { specId: number }) {
  try {
    const created = await createGoods(data)
    quickAddVisible.value = false
    quickAddPrefill.value = null
    // 建档时把供货商改成了别家：这个编号不属于本单的供货商，不能加进来
    if (created.supplierId !== form.supplierId) {
      appToast.warn('商品已建档，但没有加入本单', `「${created.code}」建在「${created.supplierName}」名下，本单的供货商是「${form.supplierName}」`, 5000)
      return
    }
    // 建完直接成为一行，接着填数量
    editorRef.value?.addGoods(created)
  } catch (err) {
    appToast.error('创建商品失败', err)
  }
}
async function reloadGoodsMeta() {
  ;[goodsUnits.value, goodsSpecs.value] = await Promise.all([getGoodsUnits(), getGoodsSpecs()])
}

/* ── 快捷键、刷新 ── */
function onKeydown(event: KeyboardEvent) {
  if (!((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's')) return
  if (pickDialogVisible.value || paymentOpen.value || quickAddVisible.value) return
  event.preventDefault()
  // 已开单、已作废的单不能改，没有可保存的
  if (contentLocked.value) return
  void saveDraft()
}

/* 别处改了这张单（另一台电脑提货、入库审核）：没有没保存的修改时跟着刷新 */
useDataSyncRefresh(['purchases', 'suppliers', 'goods'], async () => {
  suppliers.value = await getSuppliers()
  if (order.value && (!dirty.value || contentLocked.value) && !saving.value && !busy.value) {
    absorb(await getPurchaseOrder(order.value.id))
  }
})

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
        <span>返回进货管理</span>
      </button>
      <span v-if="dirty && !contentLocked" class="sd-dirty">有未保存的修改</span>
    </nav>

    <div v-if="loading" class="sd-loading">
      <FluentIcon name="sync" :size="24" class="spin" />
      <span>正在载入采购单…</span>
    </div>

    <div v-else class="sd-layout">
      <!-- ── 侧栏 ── -->
      <aside class="sd-side">
        <div class="sd-side-card">
          <div class="sd-side-item">
            <span class="sd-lbl">单据编号</span>
            <span v-if="order?.orderNo" class="sd-side-no">{{ order.orderNo }}</span>
            <span v-else class="muted">开单时自动分配</span>
          </div>
          <div class="sd-side-item">
            <span class="sd-lbl">状态</span>
            <span v-if="status === 'NEW'" class="muted">新建中</span>
            <span v-else-if="status === 'DRAFT'" class="po-dot">草稿</span>
            <span v-else-if="voided" class="po-dot is-void">已作废</span>
            <span v-else-if="pickState" class="po-dot" :class="pickState.tone">{{ pickState.label }}</span>
          </div>
        </div>

        <template v-if="opened && order">
          <div class="sd-side-card">
            <div class="sd-side-item">
              <span class="sd-lbl">提货进度</span>
              <div class="po-bar"><i :style="{ width: `${totals.qty ? Math.min(100, totals.picked / totals.qty * 100) : 0}%` }" /></div>
              <div class="po-num"><span>已提 / 开单</span><b class="tnum">{{ totals.picked }} / {{ totals.qty }}</b></div>
              <div class="po-num"><span>未提货</span><b class="tnum" :class="{ 'is-warn-text': remainingQty > 0 }">{{ remainingQty }}</b></div>
              <div class="po-num">
                <span>提货记录</span>
                <button type="button" class="sd-link" @click="activeTab = 'pickups'">{{ new Set(order.pickups.map(p => p.date)).size }} 天</button>
              </div>
            </div>
          </div>
          <div class="sd-side-card">
            <div class="sd-side-item">
              <span class="sd-lbl">付款</span>
              <div class="po-num"><span>应付</span><b class="tnum">{{ yuan(order.payableAmount) }}</b></div>
              <div class="po-num"><span>已付</span><b class="tnum">{{ yuan(order.payAmount) }}</b></div>
              <div class="po-num"><span>未结清</span><b class="tnum" :class="{ 'is-warn-text': order.unpaidAmount > 0 }">{{ yuan(order.unpaidAmount) }}</b></div>
              <div v-if="payDiffReasonText" class="po-num"><span>差异原因</span><b>{{ payDiffReasonText }}</b></div>
            </div>
            <!-- 还欠钱：主按钮登记付款；结清了：描边按钮，进去更正已付 -->
            <template v-if="canPayPurchase">
            <Button
              v-if="order.payStatus !== 1 && (order.unpaidAmount > 0 || order.payAmount <= 0)" size="small"
              :disabled="warehouseMismatch" @click="openPayment"
            >
              <FluentIcon name="wallet" :size="13" />
              <span>登记付款</span>
            </Button>
            <Button v-else size="small" outlined :disabled="warehouseMismatch" title="已结清，可以更正已付金额" @click="openPayment">
              <FluentIcon name="edit" :size="13" />
              <span>修改付款</span>
            </Button>
            <Button
              v-if="order.payAmount > 0" size="small" severity="danger" outlined
              :loading="paymentSaving" :disabled="warehouseMismatch"
              title="退回未付款：已付金额、付款日期、付款方式清空" @click="confirmUndoPayment"
            >
              <FluentIcon name="arrow-undo" :size="13" />
              <span>撤销付款</span>
            </Button>
            </template>
          </div>
        </template>

        <div class="sd-side-card">
          <div class="sd-side-item">
            <span class="sd-lbl">单据履历</span>
            <div class="sd-timeline">
              <div v-if="!order">录入中，还没保存</div>
              <template v-else>
                <div>存草稿<br><span class="tnum">{{ order.createdAt }}</span></div>
                <div v-if="order.openedAt">确认开单<br><span class="tnum">{{ order.openedAt }}</span></div>
                <div v-if="order.pickups[0]">最近提货<br><span class="tnum">{{ order.pickups[0].date }}</span></div>
                <div v-if="order.voidedAt">作废<br><span class="tnum">{{ order.voidedAt }}</span></div>
              </template>
            </div>
          </div>
          <div v-if="!contentLocked" class="sd-side-item is-split">
            <span class="sd-lbl">快捷键</span>
            <div class="sd-kbd-row"><span>保存草稿</span><span class="sd-kbd">Ctrl+S</span></div>
            <div class="sd-kbd-row"><span>选中编号 / 下一格</span><span class="sd-kbd">Enter</span></div>
            <div class="sd-kbd-row"><span>候选上下移动</span><span class="sd-kbd">↑ ↓</span></div>
          </div>
        </div>
      </aside>

      <!-- ── 单据 ── -->
      <main class="sd-sheet">
        <header class="sd-head">
          <div>
            <div class="sd-crumb"><span>进销存</span><span>/</span><span>进货管理</span><span>/</span><span>采购单</span></div>
            <div class="sd-title">
              <h1 :class="{ 'is-no': order?.orderNo }">{{ title }}</h1>
              <span v-if="status === 'DRAFT'" class="po-dot">草稿</span>
              <span v-if="voided" class="sd-pay-chip po-void-chip">已作废</span>
              <span v-if="pickState" class="po-dot" :class="pickState.tone">{{ pickState.label }}</span>
              <PurchasePaymentStatus v-if="payState && order" :payable="order.payableAmount" :paid="order.payAmount" :recorded="order.payAmount > 0" :reason="payDiffReasonText">
                <span class="sd-pay-chip" :class="payState.tone">{{ payState.label }}</span>
              </PurchasePaymentStatus>
            </div>
          </div>

          <div v-if="!viewOnly" class="sd-actions">
            <template v-if="!opened">
              <Button v-if="!order" size="small" severity="secondary" outlined @click="backToList">放弃</Button>
              <Button v-else size="small" severity="danger" outlined :disabled="warehouseMismatch" @click="confirmDelete">删除草稿</Button>
              <Button size="small" severity="secondary" outlined :loading="saving" :disabled="warehouseMismatch" @click="saveDraft()">
                <FluentIcon name="save" :size="13" />
                <span>保存草稿</span>
                <span class="sd-kbd">Ctrl+S</span>
              </Button>
              <Button size="small" :loading="busy" :disabled="saving || warehouseMismatch" @click="confirmOpen">
                <FluentIcon name="checkmark" :size="13" />
                <span>确认开单</span>
              </Button>
            </template>
            <template v-else>
              <Button
                size="small" severity="danger" outlined :disabled="warehouseMismatch || busy"
                title="作废后单号保留、单据只读，不再计入待提货和统计" @click="confirmVoid"
              >作废</Button>
              <Button
                size="small" :disabled="busy || remainingQty <= 0 || warehouseMismatch"
                :title="remainingQty <= 0 ? '已全部提完' : '一车拉的几个编号一次登记'" @click="openPickDialog"
              >
                <FluentIcon name="box" :size="13" />
                <span>登记提货</span>
              </Button>
            </template>
          </div>
        </header>

        <div v-if="voided" class="sd-callout is-warn">
          <div>这张采购单已于 {{ order?.voidedAt.slice(0, 16) }} 作废。明细和提货记录按作废时的样子留档，不计入待提货、待入库审核和统计，不能再修改。</div>
        </div>
        <div v-else-if="!canEditPurchase" class="sd-callout is-info">
          <div>你只有查看进货管理的权限，这张采购单只能查看，不能修改、提货或付款。</div>
        </div>
        <div v-else-if="warehouseMismatch" class="sd-callout is-warn">
          <div>这张单属于「{{ warehouseName }}」，不是当前仓库。保存、提货、付款前先在顶栏把当前仓库切换到「{{ warehouseName }}」。</div>
        </div>
        <div v-if="status === 'DRAFT'" class="sd-callout is-info">
          <div>草稿不占单号，不能提货、付款，也不计入待提货和统计。确认开单后才分配单号。</div>
        </div>
        <div v-else-if="opened" class="sd-callout is-info">
          <div>已开单的采购单不能再修改明细、费用，只能登记提货、付款。开错了可以作废后重开（有货入库或已付款的不能作废）。</div>
        </div>

        <nav v-if="opened || voided" class="sd-tabs" role="tablist" aria-label="采购单内容">
          <button
            type="button" role="tab" class="sd-tab" :class="{ on: activeTab === 'detail' }"
            :aria-selected="activeTab === 'detail'" @click="activeTab = 'detail'"
          >明细</button>
          <button
            type="button" role="tab" class="sd-tab" :class="{ on: activeTab === 'pickups' }"
            :aria-selected="activeTab === 'pickups'" @click="activeTab = 'pickups'"
          >
            <span>提货记录</span>
            <span class="sd-tab-count">{{ new Set(order?.pickups.map(p => p.date) ?? []).size }}</span>
          </button>
        </nav>

        <div v-show="activeTab === 'detail'">
          <section class="sd-body">
            <div class="sd-grid">
              <div class="sd-field">
                <label>供货商 <span class="sd-req">*</span></label>
                <div v-if="supplierLocked" class="sd-val" :title="opened ? '' : '已有明细，如需换供货商请先清空明细'">{{ form.supplierName || '—' }}</div>
                <FbSearchSelect
                  v-else
                  :model-value="form.supplierId || null" :options="supplierOptions" :allow-custom="false"
                  placeholder="先选供货商，再录编号…" search-placeholder="输入供货商名称…" aria-label="供货商"
                  @update:model-value="pickSupplier"
                />
                <span class="sd-desc">
                  <template v-if="selectedSupplier">
                    {{ [selectedSupplier.address, selectedSupplier.phone].filter(Boolean).join(' · ') || '—' }}
                    <template v-if="supplierLocked && !opened"> · 已有明细，供货商已锁定</template>
                  </template>
                  <template v-else>编号只在所选供货商的商品档案里查找</template>
                </span>
              </div>
              <div class="sd-field">
                <label for="po-doc-date">开单日期 <span class="sd-req">*</span></label>
                <div v-if="contentLocked" class="sd-val tnum">{{ form.date }}</div>
                <DatePicker
                  v-else
                  v-model="formDateModel"
                  input-id="po-doc-date"
                  date-format="yy-mm-dd"
                  show-icon
                  icon-display="input"
                  fluid
                  class="po-datepicker"
                  aria-label="开单日期"
                />
              </div>
              <div class="sd-field">
                <label>入库仓库</label>
                <div class="sd-val" title="开单时的当前仓库，提货都进这个仓库">
                  {{ warehouseName }}<span v-if="warehouseMismatch">（非当前仓库）</span>
                </div>
              </div>
              <div class="sd-field sd-span-3">
                <label>备注</label>
                <div v-if="contentLocked" class="sd-val">{{ form.remark || '—' }}</div>
                <input v-else v-model="form.remark" class="sd-input" maxlength="200">
              </div>
            </div>
          </section>

          <PurchaseOrderItemsEditor
            ref="editorRef" v-model="items" :supplier-id="form.supplierId" :supplier-name="form.supplierName"
            :opened="opened || voided" :readonly="viewOnly" :locked="opened" :picking-key="pickTarget?.key ?? null"
            @pick="onPickRow" @quick-add="openQuickAdd"
          />

          <section class="sd-totals">
            <div>
              <div class="sd-t-row"><span>行数</span><span class="val">{{ items.length }}</span></div>
              <div class="sd-t-row"><span>开单数量</span><span class="val">{{ totals.qty }}</span></div>
              <template v-if="opened || voided">
                <div class="sd-t-row"><span>已提货</span><span class="val">{{ totals.picked }}</span></div>
                <div class="sd-t-row"><span>未提货</span><span class="val" :class="{ 'is-warn-text': remainingQty > 0 }">{{ remainingQty }}</span></div>
              </template>
              <div class="sd-t-row" :title="weight.title || undefined"><span>总重量</span><span class="val">{{ weight.text }}</span></div>
            </div>
            <div>
              <div class="sd-t-row"><span>货款</span><span class="val">{{ yuan(totals.goods) }}</span></div>
              <div v-if="totals.itemFee !== 0" class="sd-t-row" title="各行 开单数量 × 上车费 之和">
                <span>上车费 <span class="muted po-sub">按行自动算</span></span>
                <span class="val">{{ yuan(totals.itemFee) }}</span>
              </div>
              <!-- 已开单、作废的单：整单费用只显示 -->
              <template v-if="contentLocked">
                <div v-for="(fee, index) in fees" :key="index" class="sd-t-row">
                  <span>{{ fee.name }}</span><span class="val">{{ yuan(Number(fee.amount) || 0) }}</span>
                </div>
              </template>
              <SalesFeeEditor
                v-else
                v-model="fees" doc-type="OUT" :load-names="getPurchaseFeeNames"
                hint="正数计入应付（如送货费 200），负数是抹零或优惠（如 -20）"
                empty-tip="还没有费用名称，请先到「设置 → 系统字段管理 → 采购单费用名称」添加"
              />
              <div class="sd-t-row is-grand">
                <span>应付合计</span>
                <span class="val" :class="{ 'is-err-text': totals.payable < 0 }">{{ yuan(totals.payable) }}</span>
              </div>
              <div class="sd-in-words">{{ totals.payable < 0 ? '费用扣减后超过了货款' : `大写：${rmbUpper(Math.round(totals.payable * 100))}` }}</div>
              <div v-if="opened && order" class="sd-pay-line" :class="unpaid > 0 ? 'is-unpaid' : 'is-paid'">
                <span>已付 {{ yuan(order.payAmount) }}</span>
                <span class="t">未结清 {{ yuan(unpaid) }}</span>
              </div>
            </div>
          </section>
        </div>

        <PurchasePickupRecords
          v-if="(opened || voided) && order" v-show="activeTab === 'pickups'"
          :items="order.items" :pickups="order.pickups" :busy="busy" :readonly="viewOnly"
          @undo="undoPickup"
        />
      </main>
    </div>

    <PurchasePickupPopover
      ref="pickPopover" :target="pickTarget" :saving="busy"
      :default-date="pickDefaults.date" :default-remark="pickDefaults.remark"
      @confirm="confirmRowPickup" @close="pickTarget = null"
    />
    <PurchasePickupDialog
      :visible="pickDialogVisible" :order-no="order?.orderNo ?? ''" :supplier-name="form.supplierName"
      :items="items" :saving="busy" :default-date="pickDefaults.date" :default-remark="pickDefaults.remark"
      @confirm="confirmBatchPickup" @close="pickDialogVisible = false"
    />
    <PurchaseOrderPayPopover
      ref="payPopover" :target="order" :methods="paymentMethods" :saving="paymentSaving"
      @close="paymentOpen = false" @confirm="confirmPayment" @correct="confirmPayCorrection"
    />
    <GoodsFormModal
      :visible="quickAddVisible" :editing="quickAddPrefill" :suppliers="suppliers"
      :goods-units="goodsUnits" :goods-specs="goodsSpecs" :initial-code="quickAddPrefill?.code"
      @save="onQuickAddSave"
      @close="() => { quickAddVisible = false; quickAddPrefill = null; editorRef?.focusCode() }"
      @unit-added="reloadGoodsMeta" @spec-added="reloadGoodsMeta"
    />
  </div>
</template>

<style scoped src="../components/sales/sales-doc.css"></style>
<style scoped>
.sd-actions :deep(.p-button) { gap: 6px; }
.sd-actions .sd-kbd { margin-left: 2px; }
.sd-side-card > :deep(.p-button) { width: 100%; justify-content: center; gap: 6px; }
.po-sub { margin-left: 4px; font-size: var(--fui-fs-sm); }

/* 状态点：颜色跟提货状态走 */
.po-dot { display: inline-flex; align-items: center; gap: 6px; font-size: var(--fui-fs-sm); font-weight: 500; color: var(--fui-text-1); white-space: nowrap; }
.po-dot::before { content: ''; width: 7px; height: 7px; border-radius: var(--fui-radius-full); background: var(--fui-text-3); }
.po-dot.is-warn::before { background: var(--fui-warning-fg); }
.po-dot.is-brand::before { background: var(--fui-brand); }
.po-dot.is-done::before { background: var(--fui-success-fg); }
.po-dot.is-void::before { background: var(--fui-danger-fg); }
.sd-head .sd-title .sd-pay-chip { border: none; }
.po-void-chip { background: var(--fui-danger-bg); color: var(--fui-danger-fg); }

/* 侧栏：提货进度、付款数字 */
.po-bar { height: 6px; overflow: hidden; border-radius: var(--fui-radius-full); background: var(--fui-neutral-bg-3); }
.po-bar > i { display: block; height: 100%; background: var(--fui-brand); }
.po-num { display: flex; justify-content: space-between; align-items: center; font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.po-num b { font-weight: 600; color: var(--fui-text-1); }
.po-num b.is-warn-text { color: var(--fui-warning-fg); }
.po-datepicker :deep(.p-inputtext) {
  height: 32px;
  padding-top: 0;
  padding-bottom: 0;
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-base);
}
</style>
