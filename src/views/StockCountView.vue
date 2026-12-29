<script setup lang="ts">
/**
 * 盘点单页面（/stock/counts/:id，id = new 为新建）。原型见 specs/002-inventory/prototypes/m1-stock.html（v3）场景④。
 * 2026-09-25 替换原来的新建 / 编辑弹窗，业务口径不变：
 *
 * · 状态 DRAFT → POSTED / VOID。只有草稿能改、能过账、能作废；已过账只读，错了再开一张反向盘点单。
 * · **账面数在加入明细时定格**写进明细行。过账时若中途有出入库、账面变了，后端返回 409，
 *   这里让人选按当前账面重算（过账后结存 = 实盘数）还是仍按录入时账面（见 askBookMode）。
 * · 加明细三条路：「添加商品」弹窗里搜索挑选（日常十几行）、从仓库带出在库（全盘）、CSV 导入（期初几百行）。
 *   档案行与导入共用后端 import-preview 取账面数——「导入认为的账面数」和「手工看到的账面数」
 *   必须是同一处实现；带出在库直接用结存表的当前结存，与 import-preview 同一口径。
 * · 有未保存的修改时离开会提示。
 */
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import Button from 'primevue/button'
import Select from 'primevue/select'
import StockCountGoodsPicker from '../components/stock/StockCountGoodsPicker.vue'
import {
  createStockCountOrder,
  deleteStockCountOrder,
  getStockCountOrder,
  postStockCountOrder,
  reverseStockCountOrder,
  previewStockCountImport,
  updateStockCountOrder,
  voidStockCountOrder,
} from '../services/stockCountService'
import { getStockBalances } from '../services/stockService'
import { readDelimitedRows } from '../utils/excel'
import { useAppToast } from '../composables/useAppToast'
import { useConfirmDialog } from '../composables/useConfirmDialog'
import { ApiError } from '../services/api'
import type { StockCountBookDrift, StockCountBookMode } from '../services/stockCountService'
import { usePermissions } from '../composables/usePermissions'
import { useCurrentWarehouse, useWarehouseSwitchGuard } from '../composables/useCurrentWarehouse'
import {
  STOCK_COUNT_STATUS_LABEL,
  STOCK_COUNT_STATUS_TONE,
  STOCK_COUNT_TYPE_LABEL,
} from '../components/stock/stockCountLabels'
import type {
  PickedCountLine,
  StockCountImportPreview,
  StockCountItemDto,
  StockCountOrder,
  StockCountType,
} from '../types'
import { useColorLabel } from '../composables/useColorLabel'

const { colorLabel, dfLabel } = useColorLabel()

const route = useRoute()
const router = useRouter()
const appToast = useAppToast()
const { confirm, confirmDanger } = useConfirmDialog()
const { canApproveCount, has } = usePermissions()
const { warehouses, currentWarehouseId, currentWarehouseName, ensureCurrentWarehouse } = useCurrentWarehouse()

interface DraftItem {
  goodsId: number
  code: string
  /** 只用来显示（编号会重名），不随单保存 */
  supplierName: string
  spec: string
  colorCode: string
  unit: string
  bookQty: number
  actualQty: number
  /** 期初建账的单位成本（元），空串 = 没填。日常盘点不显示也不保存 */
  costPrice: number | ''
  remark: string
}

const order = ref<StockCountOrder | null>(null)
const form = reactive({
  date: localDate(),
  countType: 'ROUTINE' as StockCountType,
  warehouseId: 0,
  remark: '',
})
const items = ref<DraftItem[]>([])
const loading = ref(false)
const saving = ref(false)
const snapshot = ref('')

const typeOptions = [
  { label: '日常盘点', value: 'ROUTINE' as const },
  { label: '期初建账', value: 'OPENING' as const },
]

const status = computed(() => order.value?.status ?? 'DRAFT')
const isOpening = computed(() => form.countType === 'OPENING')
/** 单据上的仓库和当前仓库不一致（打开了别的仓库的历史单据 / 草稿） */
const warehouseMismatch = computed(() => Boolean(form.warehouseId) && form.warehouseId !== currentWarehouseId.value)
/** 所有作业只针对当前仓库：别的仓库的草稿只读，切到那个仓库才能改、才能过账 */
const editable = computed(() => status.value === 'DRAFT' && !warehouseMismatch.value)
const isNew = computed(() => !order.value)

function localDate(date = new Date()) {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function round(value: number) {
  return Math.round(value * 10000) / 10000
}

function diffOf(item: DraftItem) {
  return round(Number(item.actualQty || 0) - item.bookQty)
}

/** 期初成本：空串 = 没填；填了要是不小于 0 的数字 */
function costValid(item: DraftItem) {
  return item.costPrice === '' || (Number.isFinite(Number(item.costPrice)) && Number(item.costPrice) >= 0)
}

function costText(value: number | '') {
  return value === '' ? '—' : `¥${Number(value).toFixed(2)}`
}

function signed(value: number) {
  return value > 0 ? `+${value}` : value < 0 ? `−${Math.abs(value)}` : '0'
}

/* ── 加载 / 脏检查 ── */
function serialize() {
  return JSON.stringify({ form, items: items.value })
}

const dirty = computed(() => editable.value && snapshot.value !== '' && serialize() !== snapshot.value)

function markClean() {
  snapshot.value = serialize()
}

function fillFrom(source: StockCountOrder) {
  order.value = source
  form.date = source.date
  form.countType = source.countType
  form.warehouseId = source.warehouseId
  form.remark = source.remark
  items.value = (source.items ?? []).map(item => ({
    goodsId: item.goodsId,
    code: item.code,
    supplierName: item.supplierName,
    spec: item.spec,
    colorCode: item.colorCode,
    unit: item.unit,
    bookQty: item.bookQty,
    actualQty: item.actualQty,
    costPrice: item.costPrice ?? '',
    remark: item.remark,
  }))
}

async function load() {
  if (!route.path.startsWith('/stock/counts/')) return
  const param = String(route.params.id ?? '')
  loading.value = true
  preview.value = null
  pickerVisible.value = false
  onlyDiff.value = false
  try {
    await ensureCurrentWarehouse()
    if (param === 'new') {
      order.value = null
      form.date = localDate()
      form.countType = 'ROUTINE'
      form.warehouseId = currentWarehouseId.value
      form.remark = ''
      items.value = []
    } else {
      fillFrom(await getStockCountOrder(Number(param)))
    }
    markClean()
  } catch (err) {
    appToast.error('打开盘点单失败', err)
    void router.replace('/stock?tab=counts')
  } finally {
    loading.value = false
  }
}

onBeforeRouteLeave(() => {
  if (!dirty.value) return true
  return new Promise<boolean>(resolve => {
    confirm.require({
      header: '有未保存的修改',
      message: '离开后这些修改会丢失。',
      rejectLabel: '继续编辑',
      acceptLabel: '不保存离开',
      acceptClass: 'p-button-danger',
      accept: () => resolve(true),
      reject: () => resolve(false),
      onHide: () => resolve(false),
    })
  })
})

function backToList() {
  void router.push('/stock?tab=counts')
}

/* ── 添加商品：弹窗里搜索、挑选（本仓库的格子 / 商品档案） ── */
const pickerVisible = ref(false)
/** 本次弹窗加入的第一行，关弹窗后把焦点放到它的实盘框上 */
let firstPicked: string | null = null

const existingKeys = computed(() => items.value.map(item => `${item.goodsId}|${item.colorCode}`))
const warehouseName = computed(() => warehouses.value.find(w => w.id === form.warehouseId)?.name ?? '')

function openPicker() {
  if (!form.warehouseId) return
  firstPicked = null
  pickerVisible.value = true
}

function onPicked(line: PickedCountLine) {
  if (items.value.some(item => item.goodsId === line.goodsId && item.colorCode === line.colorCode)) return
  items.value.push({
    ...line,
    // 负库存的格子实物不可能是负数，实盘默认按 0，由盘点员核对
    actualQty: Math.max(line.bookQty, 0),
    costPrice: '',
    remark: '',
  })
  firstPicked ??= `${line.goodsId}|${line.colorCode}`
}

async function onPickerClose() {
  pickerVisible.value = false
  if (!firstPicked) return
  const key = firstPicked
  firstPicked = null
  // 新加的行实盘默认等于账面，「只看有差异」会把它藏起来；先取消再聚焦
  onlyDiff.value = false
  await nextTick()
  const position = visibleLines.value.findIndex(({ item }) => `${item.goodsId}|${item.colorCode}` === key)
  if (position >= 0) focusLine(position)
}

/* ── 从仓库带出在库：全盘时用，实盘默认等于账面，只改有差异的 ── */
const pulling = ref(false)

async function pullStock() {
  if (pulling.value || !form.warehouseId) return
  pulling.value = true
  try {
    const balances = await getStockBalances({ warehouseId: form.warehouseId, onlyNonZero: true })
    const have = new Set(items.value.map(item => `${item.goodsId}|${item.colorCode}`))
    let added = 0
    for (const row of balances) {
      if (have.has(`${row.goodsId}|${row.colorCode}`)) continue
      items.value.push({
        goodsId: row.goodsId,
        code: row.code,
        supplierName: row.supplierName,
        spec: row.spec,
        colorCode: row.colorCode,
        unit: row.unit,
        bookQty: row.qty,
        // 负库存的格子实物不可能是负数，实盘默认按 0 带出，由盘点员核对
        actualQty: Math.max(row.qty, 0),
        costPrice: '',
        remark: '',
      })
      added += 1
    }
    const skipped = balances.length - added
    appToast.success(
      `已带出 ${added} 行`,
      `实盘默认等于账面，只改有差异的${skipped > 0 ? `；${skipped} 行已在单里，没有重复带出` : ''}`,
      3500,
    )
  } catch (err) {
    appToast.error('带出失败', err)
  } finally {
    pulling.value = false
  }
}

/* ── CSV 导入 + 预检 ── */
const importing = ref(false)
const preview = ref<StockCountImportPreview | null>(null)

async function pickFile() {
  if (importing.value) return
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = '.csv,.tsv,.txt'
  input.onchange = async () => {
    const file = input.files?.[0]
    if (!file) return
    importing.value = true
    try {
      const { header, rows } = readDelimitedRows(await file.text())
      if (header.length === 0 || rows.length === 0) {
        appToast.warn('文件为空或格式不正确', '需要表头行 + 数据行', 3000)
        return
      }
      const col = {
        code: header.findIndex(h => /编号|货号|code/i.test(h)),
        // 可选：编号会重名，靠供货商区分。旧模板没有这一列也能导
        supplierName: header.findIndex(h => /供货商|供应商|厂家|supplier/i.test(h)),
        colorCode: header.findIndex(h => /色号|批次|color|batch/i.test(h)),
        actualQty: header.findIndex(h => /实盘|数量|qty|quantity/i.test(h)),
        // 可选：期初建账的单位成本。日常盘点导入时忽略
        costPrice: header.findIndex(h => /成本|进价|cost/i.test(h)),
      }
      if (col.code < 0 || col.actualQty < 0) {
        appToast.error('导入失败', new Error('未找到「编号」或「实盘数量」列，表头需包含：编号、供货商（可选）、色号（可选）、实盘数量'))
        return
      }
      const payload = rows.map(cells => ({
        code: cells[col.code] ?? '',
        supplierName: col.supplierName >= 0 ? (cells[col.supplierName] ?? '') : '',
        colorCode: col.colorCode >= 0 ? (cells[col.colorCode] ?? '') : '',
        actualQty: cells[col.actualQty] ?? '',
        costPrice: isOpening.value && col.costPrice >= 0 ? (cells[col.costPrice] ?? '') : '',
      })).filter(row => row.code.trim())
      preview.value = await previewStockCountImport(payload, form.warehouseId)
    } catch (err) {
      appToast.error('导入失败', err)
    } finally {
      importing.value = false
    }
  }
  input.click()
}

/** 只把匹配上的行并进明细。不匹配的留在预检结果里，由用户处置——丢掉就等于期初直接少货 */
function applyPreview() {
  if (!preview.value) return
  let added = 0
  let replaced = 0
  for (const row of preview.value.matched) {
    const existing = items.value.findIndex(item => item.goodsId === row.goodsId && item.colorCode === row.colorCode)
    if (existing >= 0) {
      items.value[existing].actualQty = row.actualQty
      // 文件里没填成本就保留已录的
      if (row.costPrice != null) items.value[existing].costPrice = row.costPrice
      replaced += 1
    } else {
      items.value.push({
        goodsId: row.goodsId,
        code: row.code,
        supplierName: row.supplierName,
        spec: row.spec,
        colorCode: row.colorCode,
        unit: row.unit,
        bookQty: row.bookQty,
        actualQty: row.actualQty,
        costPrice: row.costPrice ?? '',
        remark: '',
      })
      added += 1
    }
  }
  appToast.success('已并入明细', `新增 ${added} 行${replaced > 0 ? `，覆盖 ${replaced} 行` : ''}`, 2500)
  preview.value = null
}

function downloadTemplate() {
  // 供货商可留空：编号没重名时照常匹配；重名时不填会在预检里列出来。期初建账多一列单位成本（可留空）
  const csv = isOpening.value
    ? '﻿编号,供货商,色号,实盘数量,成本\n84301,佛山宏宇陶瓷,2605,700,4.6\n48006,,,240,\n'
    : '﻿编号,供货商,色号,实盘数量\n84301,佛山宏宇陶瓷,2605,700\n48006,,,240\n'
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = '盘点导入模板.csv'
  a.click()
  URL.revokeObjectURL(url)
}

/* ── 明细：只看有差异 / 回车跳下一行 ── */
const onlyDiff = ref(false)
const linesRef = ref<HTMLElement | null>(null)

const visibleLines = computed(() => items.value
  .map((item, index) => ({ item, index }))
  .filter(({ item }) => !onlyDiff.value || diffOf(item) !== 0))

const lineStats = computed(() => {
  let gainLines = 0; let lossLines = 0; let sameLines = 0; let gain = 0; let loss = 0
  for (const item of items.value) {
    const diff = diffOf(item)
    if (diff > 0) { gainLines += 1; gain += diff }
    else if (diff < 0) { lossLines += 1; loss += diff }
    else sameLines += 1
  }
  return { gainLines, lossLines, sameLines, gain: round(gain), loss: round(loss) }
})
/** 期初建账里没填成本的行：过账时退而取批次均价 / 档案进价，档案也没进价的卖出去就算不出毛利 */
const missingCostLines = computed(() => isOpening.value ? items.value.filter(item => item.costPrice === '').length : 0)

function focusLine(position: number) {
  const target = linesRef.value?.querySelector<HTMLInputElement>(`input[data-line="${position}"]`)
  if (target) {
    target.focus()
    target.select()
  }
}

function onActualKey(event: KeyboardEvent, position: number) {
  if (event.key === 'Enter' || event.key === 'ArrowDown') {
    event.preventDefault()
    focusLine(position + 1)
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    focusLine(position - 1)
  }
}

function removeItem(index: number) {
  items.value.splice(index, 1)
}

/* ── 保存 / 过账 / 作废 / 删除 ── */
function buildDto() {
  return {
    date: form.date,
    countType: form.countType,
    warehouseId: form.warehouseId,
    remark: form.remark,
    items: items.value.map<StockCountItemDto>(item => ({
      goodsId: item.goodsId,
      code: item.code,
      spec: item.spec,
      colorCode: item.colorCode,
      unit: item.unit,
      bookQty: item.bookQty,
      actualQty: Number(item.actualQty || 0),
      costPrice: isOpening.value && item.costPrice !== '' ? Number(item.costPrice) : null,
      remark: item.remark,
    })),
  }
}

/** 保存草稿。新建的单保存后换成正式地址（/stock/counts/:id） */
async function save(silent = false): Promise<boolean> {
  if (saving.value || !editable.value) return false
  if (items.value.length === 0) {
    appToast.warn('盘点单没有明细', '至少录入一行才能保存', 2500)
    return false
  }
  if (items.value.some(item => !Number.isFinite(Number(item.actualQty)) || Number(item.actualQty) < 0)) {
    appToast.warn('实盘数量无效', '需要是不小于 0 的数字', 2500)
    return false
  }
  if (isOpening.value && items.value.some(item => !costValid(item))) {
    appToast.warn('期初成本无效', '需要是不小于 0 的数字，不知道可以留空', 2500)
    return false
  }
  saving.value = true
  try {
    const saved = order.value
      ? await updateStockCountOrder(order.value.id, buildDto())
      : await createStockCountOrder(buildDto())
    fillFrom(saved.items ? saved : await getStockCountOrder(saved.id))
    markClean()
    if (!silent) appToast.success('已保存草稿', `${items.value.length} 行明细 · 草稿不影响库存`, 2000)
    if (String(route.params.id) !== String(saved.id)) {
      await router.replace(`/stock/counts/${saved.id}`)
    }
    return true
  } catch (err) {
    appToast.error('保存失败', err)
    return false
  } finally {
    saving.value = false
  }
}

function askPost() {
  if (items.value.length === 0) {
    appToast.warn('盘点单没有明细', '至少录入一行才能过账', 2500)
    return
  }
  confirmDanger({
    header: '过账盘点单',
    message: `过账后将按差异写入${form.countType === 'OPENING' ? '「期初建账」' : '「盘点调整」'}库存流水，且不能修改或作废。`,
    acceptLabel: '确认过账',
    onAccept: async () => {
      if (dirty.value || isNew.value) {
        const ok = await save(true)
        if (!ok) return
      }
      if (!order.value) return
      await doPost(order.value.id)
    },
  })
}

async function doPost(orderId: number, bookMode?: StockCountBookMode) {
  try {
    const result = await postStockCountOrder(orderId, bookMode)
    fillFrom(result.order.items ? result.order : await getStockCountOrder(orderId))
    markClean()
    appToast.success(
      '盘点已过账',
      `${result.postedLines} 行产生库存变动${result.skippedLines > 0 ? `，${result.skippedLines} 行无差异已跳过` : ''}`,
      3000,
    )
  } catch (err) {
    if (err instanceof ApiError && err.code === 'STOCK_COUNT_BOOK_CHANGED') {
      askBookMode(orderId, ((err.details as { drift?: StockCountBookDrift[] } | undefined)?.drift) ?? [])
      return
    }
    appToast.error('过账失败', err)
  }
}

/**
 * 录入后有出入库，账面变了：让人选按哪个账面过账。
 * 按当前账面重算 → 过账后结存 = 实盘数（推荐）；仍按录入时账面 → 差额照录入时算。
 * 关掉对话框 = 不过账。
 */
function askBookMode(orderId: number, drift: StockCountBookDrift[]) {
  const sample = drift.slice(0, 3)
    .map(line => `${line.code}（${colorLabel(line.colorCode)}）录入时 ${line.bookQty} → 现在 ${line.currentQty}，实盘 ${line.actualQty}`)
    .join('；')
  confirm.require({
    header: '录入后账面有变化',
    message: `录入后有 ${drift.length} 行发生了出入库：${sample}${drift.length > 3 ? ' 等' : ''}。`
      + '按当前账面重算，过账后结存等于实盘数；仍按录入时账面，差额照录入时计算。关闭对话框则不过账。',
    acceptLabel: '按当前账面过账（推荐）',
    rejectLabel: '仍按录入时账面',
    accept: () => { void doPost(orderId, 'current') },
    reject: () => { void doPost(orderId, 'snapshot') },
  })
}

function askReverse() {
  const current = order.value
  if (!current) return
  async function submit(confirmation?: string) {
    if (!current || order.value?.id !== current.id || warehouseMismatch.value || saving.value) return
    saving.value = true
    try {
      const updated = await reverseStockCountOrder(current.id, confirmation)
      if (order.value?.id === updated.id) fillFrom(updated)
      appToast.success('盘点单已红冲', current.orderNo)
    } catch (err) {
      if (err instanceof ApiError && err.code === 'COUNT_REVERSAL_NEGATIVE') {
        const details = err.details as { confirmation: string }
        confirmDanger({ header: '红冲将产生负库存', message: err.message,
          acceptLabel: '确认产生负库存并红冲', onAccept: () => submit(details.confirmation) })
      } else appToast.error('红冲失败', err)
    } finally {
      saving.value = false
    }
  }
  confirmDanger({ header: '红冲盘点单', message: `确认红冲「${current.orderNo}」？将按原盘点差额反向调整当前库存，保留之后的出入库记录。`,
    acceptLabel: '确认红冲', onAccept: () => submit() })
}

function askVoid() {
  if (!order.value) return
  const current = order.value
  confirmDanger({
    header: '作废盘点单',
    message: `确认作废「${current.orderNo}」？草稿还没有影响库存，作废后不能再编辑或过账。`,
    acceptLabel: '作废',
    onAccept: async () => {
      try {
        await voidStockCountOrder(current.id)
        fillFrom(await getStockCountOrder(current.id))
        markClean()
        appToast.info('已作废', current.orderNo, 2000)
      } catch (err) {
        appToast.error('作废失败', err)
      }
    },
  })
}

function askDelete() {
  if (!order.value) return
  const current = order.value
  confirmDanger({
    message: `确认删除草稿「${current.orderNo}」？`,
    onAccept: async () => {
      try {
        await deleteStockCountOrder(current.id)
        appToast.info('已删除', current.orderNo, 2000)
        snapshot.value = ''
        backToList()
      } catch (err) {
        appToast.error('删除失败', err)
      }
    },
  })
}

/** 已过账的单：点差异看这一格当天的流水 */
function openLineLedger(item: DraftItem) {
  void router.push({
    path: '/stock/ledger',
    query: {
      goodsId: String(item.goodsId),
      code: item.code,
      colorCode: item.colorCode,
      warehouseId: String(form.warehouseId),
      dateFrom: form.date,
      dateTo: form.date,
    },
  })
}

const banner = computed(() => {
  if (order.value?.reversedAt) return { tone: 'is-mute', title: '已红冲', text: `已于 ${order.value.reversedAt} 冲回原盘点差额，原始明细保留备查。` }
  if (status.value === 'POSTED') {
    const s = lineStats.value
    return {
      tone: 'is-done',
      title: '已过账',
      text: `写入 ${s.gainLines + s.lossLines} 条流水（盘盈 ${s.gainLines} 行、盘亏 ${s.lossLines} 行，${s.sameLines} 行无差异未写）。过账后不能修改或作废；红冲会按原差额反向调整当前库存。点差异可查看该格流水。`,
    }
  }
  if (status.value === 'VOID') {
    return { tone: 'is-mute', title: '已作废', text: '这张单没有过账，没有影响库存。' }
  }
  if (warehouseMismatch.value) {
    return {
      tone: 'is-warn',
      title: '非当前仓库',
      text: `这张草稿属于「${warehouseName.value}」，当前仓库是「${currentWarehouseName.value}」。要编辑或过账，先在顶栏切换到「${warehouseName.value}」。`,
    }
  }
  if (form.countType === 'OPENING') {
    return {
      tone: 'is-warn',
      title: '期初建账',
      text: '账面数取加入明细时的结存（新仓一般为 0），过账写入「期初建账」流水。一个仓库一般只做一次，几百行建议用导入。'
        + '「成本」填这批货的单位进价，会算进批次加权平均成本，卖出去才有毛利；留空则取商品档案进价。',
    }
  }
  return {
    tone: '',
    title: '日常盘点',
    text: '账面数取加入明细时的结存；过账按「实盘 − 账面」写入差额流水，差异为 0 的行不写。',
  }
})

/*
 * 仓库不在本页选，跟着顶栏的「当前仓库」走（useCurrentWarehouse）。
 * 新建单还没有明细时，切换当前仓库就跟着换；已经录了明细 / 有未保存修改时账面数是按旧仓库取的，
 * 顶栏会拒绝切换。已保存的单据（含草稿）以单据上存的仓库为准。
 */
useWarehouseSwitchGuard(() =>
  editable.value && items.value.length > 0 && (isNew.value || dirty.value)
    ? '盘点单里已有未保存的明细，账面数是按当前仓库取的。请先保存草稿或删除明细后再切换。'
    : false)

watch(currentWarehouseId, id => {
  if (!isNew.value || items.value.length > 0 || form.warehouseId === id) return
  const wasDirty = dirty.value
  form.warehouseId = id
  if (!wasDirty) markClean()
})

// 放在最后：load() 用到上面声明的各个 ref。
// 新建保存后本页自己把地址换成 /stock/counts/:id，那时数据已是最新的，不再重取——
// 否则这次重取可能晚于紧接着的过账返回，把「已过账」又盖回「草稿」
watch(() => route.params.id, (id) => {
  if (order.value && String(order.value.id) === String(id)) return
  void load()
}, { immediate: true })
</script>

<template>
  <div class="sk-page is-scroll">
    <!-- ── 单头：单号、状态、动作 ── -->
    <header class="sk-bar" role="region" aria-label="盘点单">
      <div class="sk-doc-inner">
        <div class="sk-heading">
          <div class="sk-title">
            <h1 class="tnum">{{ order ? order.orderNo : '新建盘点单' }}</h1>
            <span v-if="!order" class="pill pill--draft">未保存</span>
            <span v-else class="pill" :class="`pill--${STOCK_COUNT_STATUS_TONE[order.status]}`">
              {{ order.reversedAt ? '已红冲' : STOCK_COUNT_STATUS_LABEL[order.status] }}
            </span>
            <span class="pill pill--plain" :class="form.countType === 'OPENING' ? 'pill--draft' : 'pill--info'">
              {{ STOCK_COUNT_TYPE_LABEL[form.countType] }}
            </span>
            <span v-if="dirty" class="sk-dirty">有未保存的修改</span>
          </div>
          <p class="sk-desc">{{ editable ? '账面数在加入明细时定格；过账时账面若有变化会先提示' : '只读' }}</p>
        </div>
        <span class="sk-spacer"></span>
        <div class="sk-actions">
          <Button size="small" severity="secondary" text @click="backToList">
            <FluentIcon name="chevron-left" :size="14" />
            <span>返回列表</span>
          </Button>
          <Button v-if="order?.status === 'POSTED' && !order.reversedAt && has('stock.reverse')"
            size="small" severity="danger" outlined :disabled="saving || loading || warehouseMismatch || (!order.gainQty && !order.lossQty)"
            @click="askReverse">红冲</Button>
          <template v-if="editable">
            <Button
              v-if="order"
              size="small" severity="danger" outlined
              @click="order.itemCount > 0 ? askVoid() : askDelete()"
            >
              <span>{{ order.itemCount > 0 ? '作废' : '删除' }}</span>
            </Button>
            <Button size="small" severity="secondary" outlined :disabled="saving || items.length === 0" @click="save()">
              <FluentIcon :name="saving ? 'sync' : 'save'" :size="14" :class="{ spin: saving }" />
              <span>保存草稿</span>
            </Button>
            <Button
              size="small" class="fui-btn-primary"
              :disabled="!canApproveCount || saving || items.length === 0"
              :title="canApproveCount ? '过账后直接影响库存' : '需要「审核盘点单」权限'"
              @click="askPost"
            >
              <FluentIcon name="checkmark" :size="14" />
              <span>过账</span>
            </Button>
          </template>
        </div>
      </div>
    </header>

    <div v-if="loading" class="sk-empty">
      <FluentIcon name="sync" :size="24" class="spin" />
      <span>正在加载盘点单...</span>
    </div>

    <div v-else class="sk-doc">
      <!-- ── 基本信息 ── -->
      <section class="sk-sec">
        <div class="sk-sec-head"><h2 class="sk-card-title">基本信息</h2></div>
        <div class="sk-sec-body">
          <div class="sk-form" :class="{ 'is-readonly': !editable }">
            <div class="sk-field">
              <label>类型 <span class="req">*</span></label>
              <Select
                v-model="form.countType" :options="typeOptions" option-label="label" option-value="value"
                :disabled="!editable" class="sk-full"
              />
            </div>
            <div class="sk-field">
              <label>盘点日期 <span class="req">*</span></label>
              <input v-model="form.date" type="date" class="sk-input" :disabled="!editable" />
            </div>
            <div class="sk-field">
              <label>仓库 <span class="req">*</span></label>
              <!-- 仓库在顶栏固定选择，这里只读显示 -->
              <input
                class="sk-input" disabled :value="warehouseName + (warehouseMismatch ? '（非当前仓库）' : '')"
                :title="warehouseMismatch ? '这张单属于别的仓库；当前仓库在顶栏切换' : '一个门店对应一个仓库，这里不能改'"
              />
            </div>
            <div class="sk-field">
              <label>备注</label>
              <input v-model="form.remark" class="sk-input" :disabled="!editable" :placeholder="editable ? '选填，例如「9 月 A 区轮盘」' : '—'" />
            </div>
          </div>

          <div class="sk-banner" :class="banner.tone">
            <strong>{{ banner.title }}</strong>：{{ banner.text }}
          </div>

          <div v-if="order" class="sk-meta">
            <span>制单人<b>{{ order.createdByName || '—' }}</b></span>
            <span>创建时间<b class="tnum">{{ order.createdAt || '—' }}</b></span>
            <template v-if="order.status === 'POSTED'">
              <span>过账人<b>{{ order.postedByName || '—' }}</b></span>
              <span>过账时间<b class="tnum">{{ order.postedAt || '—' }}</b></span>
            </template>
          </div>
        </div>
      </section>

      <!-- ── 盘点明细 ── -->
      <section class="sk-sec">
        <div class="sk-sec-head">
          <h2 class="sk-card-title">盘点明细 <span class="sk-tag">{{ items.length }} 行</span></h2>
          <div v-if="editable" class="sk-tools">
            <Button size="small" severity="secondary" outlined :disabled="!form.warehouseId" @click="openPicker">
              <FluentIcon name="add" :size="13" />
              <span>添加商品</span>
            </Button>
            <Button size="small" severity="secondary" outlined :disabled="pulling || !form.warehouseId" @click="pullStock">
              <FluentIcon :name="pulling ? 'sync' : 'box'" :size="13" :class="{ spin: pulling }" />
              <span>从仓库带出在库</span>
            </Button>
            <Button size="small" severity="secondary" outlined :disabled="importing" @click="pickFile">
              <FluentIcon :name="importing ? 'sync' : 'arrow-import'" :size="13" :class="{ spin: importing }" />
              <span>导入 CSV</span>
            </Button>
            <Button size="small" severity="secondary" text @click="downloadTemplate">
              <FluentIcon name="arrow-download" :size="13" />
              <span>下载模板</span>
            </Button>
          </div>
        </div>

        <!-- 导入预检：不匹配的绝不静默丢弃，丢掉就等于期初直接少货 -->
        <div v-if="preview" class="sk-precheck">
          <div class="sk-precheck-head">
            <strong>导入预检</strong>
            <span class="muted">只有「编号匹配成功」的行会并入明细</span>
          </div>
          <table class="sk-table sk-precheck-table">
            <thead>
              <tr><th>校验项</th><th class="num" style="width: 80px">条数</th><th class="ctr" style="width: 100px">结果</th></tr>
            </thead>
            <tbody>
              <tr>
                <td>编号匹配成功</td>
                <td class="num strong">{{ preview.matched.length }}</td>
                <td class="ctr"><span class="pill pill--done">通过</span></td>
              </tr>
              <tr>
                <td>
                  编号（+ 供货商）在商品档案中找不到
                  <div v-if="preview.unknownCodes.length > 0" class="sk-precheck-detail">
                    {{ preview.unknownCodes.slice(0, 8).map(r => r.supplierName ? `${r.code}（${r.supplierName}）` : r.code).join('、') }}
                    <span v-if="preview.unknownCodes.length > 8">等 {{ preview.unknownCodes.length }} 个</span>
                    —— 这些行不会导入，请先建档或核对编号、供货商后重新导入
                  </div>
                </td>
                <td class="num strong" :class="{ 'is-danger': preview.unknownCodes.length > 0 }">{{ preview.unknownCodes.length }}</td>
                <td class="ctr">
                  <span class="pill" :class="preview.unknownCodes.length > 0 ? 'pill--pending' : 'pill--done'">
                    {{ preview.unknownCodes.length > 0 ? '需处理' : '通过' }}
                  </span>
                </td>
              </tr>
              <tr>
                <td>
                  编号重名，需要填供货商区分
                  <div v-if="preview.ambiguous.length > 0" class="sk-precheck-detail">
                    <template v-for="(r, i) in preview.ambiguous.slice(0, 5)" :key="`${r.code}|${r.colorCode}|${i}`">
                      <template v-if="i > 0">；</template>{{ r.code }}{{ r.supplierName ? `（填的是「${r.supplierName}」）` : '' }} 可能是 {{ r.candidates.join(' / ') }}
                    </template>
                    <span v-if="preview.ambiguous.length > 5"> 等 {{ preview.ambiguous.length }} 行</span>
                    —— 这些行不会导入，在文件的「供货商」列填上后重新导入
                  </div>
                </td>
                <td class="num strong" :class="{ 'is-danger': preview.ambiguous.length > 0 }">{{ preview.ambiguous.length }}</td>
                <td class="ctr">
                  <span class="pill" :class="preview.ambiguous.length > 0 ? 'pill--pending' : 'pill--done'">
                    {{ preview.ambiguous.length > 0 ? '需处理' : '通过' }}
                  </span>
                </td>
              </tr>
              <tr>
                <td>
                  实盘数量无效（非数字或负数）
                  <div v-if="preview.invalidQty.length > 0" class="sk-precheck-detail">
                    {{ preview.invalidQty.slice(0, 8).map(r => `${r.code}=${r.raw || '空'}`).join('、') }}
                  </div>
                </td>
                <td class="num strong" :class="{ 'is-danger': preview.invalidQty.length > 0 }">{{ preview.invalidQty.length }}</td>
                <td class="ctr">
                  <span class="pill" :class="preview.invalidQty.length > 0 ? 'pill--pending' : 'pill--done'">
                    {{ preview.invalidQty.length > 0 ? '需处理' : '通过' }}
                  </span>
                </td>
              </tr>
              <tr v-if="isOpening">
                <td>
                  成本无效（非数字或负数）
                  <div v-if="preview.invalidCost.length > 0" class="sk-precheck-detail">
                    {{ preview.invalidCost.slice(0, 8).map(r => `${r.code}=${r.raw}`).join('、') }} —— 这些行不会导入
                  </div>
                </td>
                <td class="num strong" :class="{ 'is-danger': preview.invalidCost.length > 0 }">{{ preview.invalidCost.length }}</td>
                <td class="ctr">
                  <span class="pill" :class="preview.invalidCost.length > 0 ? 'pill--pending' : 'pill--done'">
                    {{ preview.invalidCost.length > 0 ? '需处理' : '通过' }}
                  </span>
                </td>
              </tr>
              <tr>
                <td>
                  同一商品的同一色号重复出现
                  <div v-if="preview.duplicates.length > 0" class="sk-precheck-detail">仅保留第一次出现的行，其余已忽略</div>
                </td>
                <td class="num strong">{{ preview.duplicates.length }}</td>
                <td class="ctr">
                  <span class="pill" :class="preview.duplicates.length > 0 ? 'pill--pending' : 'pill--done'">
                    {{ preview.duplicates.length > 0 ? '已忽略' : '通过' }}
                  </span>
                </td>
              </tr>
              <tr>
                <td>色号留空 → 归入 {{ dfLabel }}（未指定色号）</td>
                <td class="num strong">{{ preview.defaultedColorCount }}</td>
                <td class="ctr"><span class="pill pill--info">提示</span></td>
              </tr>
            </tbody>
          </table>
          <div class="sk-precheck-foot">
            <Button size="small" severity="secondary" outlined @click="preview = null">取消</Button>
            <Button size="small" :disabled="preview.matched.length === 0" @click="applyPreview">
              <FluentIcon name="checkmark" :size="13" />
              <span>并入明细（{{ preview.matched.length }} 行）</span>
            </Button>
          </div>
        </div>

        <div class="sk-lines-bar">
          <span class="sk-line-sum">
            盘盈 <b class="is-in">{{ lineStats.gainLines }}</b> 行
            <span class="tnum is-in">({{ signed(lineStats.gain) }})</span> ·
            盘亏 <b class="is-danger">{{ lineStats.lossLines }}</b> 行
            <span class="tnum is-danger">({{ signed(lineStats.loss) }})</span> ·
            无差异 <b>{{ lineStats.sameLines }}</b> 行<template v-if="editable">（过账时跳过）</template>
            <template v-if="missingCostLines > 0">
              · <span class="is-warn" title="过账时取商品档案进价；档案也没进价的，卖出去算不出毛利">未填成本 <b>{{ missingCostLines }}</b> 行</span>
            </template>
          </span>
          <label class="sk-check"><input v-model="onlyDiff" type="checkbox" />只看有差异项</label>
        </div>

        <div ref="linesRef" class="sk-lines-scroll" tabindex="0" role="region" aria-label="盘点明细">
          <div v-if="items.length === 0" class="sk-empty sk-empty--sm">
            <span>{{ editable ? '还没有明细。用上面的「添加商品」「从仓库带出在库」或「导入 CSV」加进来。' : '没有明细。' }}</span>
          </div>
          <div v-else-if="visibleLines.length === 0" class="sk-empty sk-empty--sm">
            <span>没有有差异的明细</span>
          </div>
          <table v-else class="sk-table sc-lines-table">
            <thead>
              <tr>
                <th class="ctr" style="width: 44px">#</th>
                <th class="sc-code-col">编号</th>
                <th class="sc-supplier-col">供货商</th>
                <th class="sc-spec-col">规格</th>
                <th class="ctr" style="width: 86px">色号</th>
                <th style="width: 56px">单位</th>
                <th class="num" style="width: 96px">账面</th>
                <th class="num" style="width: 120px">实盘</th>
                <th class="num" style="width: 96px">差异</th>
                <th v-if="isOpening" class="num" style="width: 120px" title="单位进价（元），算进批次加权平均成本">成本</th>
                <th class="sc-remark-col">备注</th>
                <th v-if="editable" class="ctr" style="width: 44px"></th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="({ item, index }, position) in visibleLines"
                :key="`${item.goodsId}-${item.colorCode}`"
              >
                <td class="ctr muted">{{ index + 1 }}</td>
                <td class="sc-code-col strong">{{ item.code }}</td>
                <td class="sc-supplier-col sc-supplier" :class="{ muted: !item.supplierName }" :title="item.supplierName || undefined">{{ item.supplierName || '—' }}</td>
                <td class="sc-spec-col sc-spec muted" :title="item.spec || undefined">{{ item.spec }}</td>
                <td class="ctr">
                  <span class="batch" :class="{ 'batch--df': item.colorCode === 'DF' }">{{ colorLabel(item.colorCode) }}</span>
                </td>
                <td class="muted">{{ item.unit }}</td>
                <td class="num muted">{{ item.bookQty }}</td>
                <td class="num">
                  <input
                    v-if="editable"
                    v-model.number="item.actualQty"
                    class="sk-cell-input tnum"
                    inputmode="decimal"
                    :data-line="position"
                    @focus="($event.target as HTMLInputElement).select()"
                    @keydown="onActualKey($event, position)"
                  />
                  <span v-else class="strong">{{ item.actualQty }}</span>
                </td>
                <td class="num strong" :class="diffOf(item) > 0 ? 'is-in' : diffOf(item) < 0 ? 'is-danger' : 'muted'">
                  <button
                    v-if="status === 'POSTED' && diffOf(item) !== 0"
                    type="button" class="sk-link is-inherit tnum" title="查看这一格当天的流水"
                    @click="openLineLedger(item)"
                  >{{ signed(diffOf(item)) }}</button>
                  <template v-else>{{ signed(diffOf(item)) }}</template>
                </td>
                <td v-if="isOpening" class="num">
                  <input
                    v-if="editable"
                    v-model.number="item.costPrice"
                    class="sk-cell-input tnum" :class="{ 'is-invalid': !costValid(item) }"
                    inputmode="decimal" placeholder="档案进价"
                  />
                  <span v-else :class="{ muted: item.costPrice === '' }">{{ costText(item.costPrice) }}</span>
                </td>
                <td class="sc-remark-col">
                  <input v-if="editable" v-model="item.remark" class="sk-cell-input sk-cell-text" placeholder="" />
                  <span v-else class="muted">{{ item.remark || '—' }}</span>
                </td>
                <td v-if="editable" class="ctr">
                  <button type="button" class="sk-del" title="删除这一行" @click="removeItem(index)">
                    <FluentIcon name="dismiss" :size="12" />
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>

    <StockCountGoodsPicker
      :visible="pickerVisible"
      :warehouse-id="form.warehouseId"
      :warehouse-name="warehouseName"
      :count-type="form.countType"
      :existing-keys="existingKeys"
      @add="onPicked"
      @close="onPickerClose"
    />
  </div>
</template>

<style scoped src="../components/stock/stock-page.css"></style>
<style scoped>
/*
 * 单据页限宽居中（参照 ERPNext 表单页）：字段不再为了撑满宽屏被拉得很长。
 * 列表 / 报表页（台账、流水、盘点单列表）仍然撑满，表格要尽量多放列。
 */
.sk-doc, .sk-doc-inner { width: 100%; max-width: 1200px; margin: 0 auto; }
.sk-doc { display: flex; flex-direction: column; gap: 12px; }
/* 供货商 / 规格名可能很长，截断后悬停看全称 */
.sc-supplier,
.sc-spec { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sc-lines-table tbody td { white-space: nowrap; }
/* 编号按最长内容单行撑开不换行，超宽由明细容器横向滚动，不挤压其他列 */
.sc-lines-table .sc-code-col { width: 140px; min-width: 140px; white-space: nowrap; }
.sc-lines-table .sc-supplier-col { width: 130px; min-width: 110px; max-width: 130px; }
.sc-lines-table .sc-spec-col { width: 100px; min-width: 90px; max-width: 120px; }
.sc-lines-table .sc-remark-col { min-width: 144px; }
.sc-lines-table tbody td.sc-remark-col { white-space: normal; }
.sk-doc-inner { display: flex; align-items: center; gap: 16px; }
.sk-title .pill { border: none; }
.sk-card-title .sk-tag { border: none; }
.sk-table .batch { border: none; }
.sk-dirty { font-size: var(--fui-fs-sm); color: var(--fui-warning-fg); font-weight: 500; }

.sk-sec {
  flex-shrink: 0;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  overflow: hidden;
}
.sk-sec-head {
  display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
  padding: 8px 16px; background: var(--fui-card-head-bg); border-bottom: 1px solid var(--fui-stroke-2);
}
.sk-sec-body { padding: 16px; }
.sk-tools { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }

/* 控件按内容定宽，不为撑满容器而拉长；右侧留白是正常的 */
.sk-form { display: grid; grid-template-columns: 180px 180px 200px minmax(200px, 400px); gap: 12px 16px; }
.sk-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.sk-field > label { font-size: var(--fui-fs-sm); color: var(--fui-text-3); font-weight: 500; }
.sk-field .req { color: var(--fui-danger-fg); }
.sk-full { width: 100%; }

/*
 * 只读（已过账 / 已作废）：控件不再画成「灰掉的输入框」，改成 标签 + 文字值 的样子，
 * 只留一条底部细线对齐表单节奏；去掉下拉箭头和日期图标，看着就不像能点的东西。
 */
.sk-form.is-readonly .sk-input:disabled {
  padding-left: 0;
  border-color: transparent; border-bottom-color: var(--fui-stroke-subtle); border-radius: 0;
  background: transparent;
  color: var(--fui-text-1); -webkit-text-fill-color: var(--fui-text-1);
  cursor: default;
}
.sk-form.is-readonly .sk-input:disabled::placeholder { color: var(--fui-text-3); -webkit-text-fill-color: var(--fui-text-3); }
.sk-form.is-readonly .sk-input::-webkit-calendar-picker-indicator { display: none; }
.sk-form.is-readonly :deep(.p-select) {
  --p-select-disabled-background: transparent;
  --p-select-disabled-color: var(--fui-text-1);
  border-color: transparent; border-bottom-color: var(--fui-stroke-subtle); border-radius: 0;
  background: transparent; opacity: 1; cursor: default;
}
.sk-form.is-readonly :deep(.p-select-label) { padding-left: 0; color: var(--fui-text-1); }
.sk-form.is-readonly :deep(.p-select-dropdown) { display: none; }

.sk-banner {
  margin-top: 12px; padding: 8px 12px; border-radius: var(--fui-radius-md);
  font-size: var(--fui-fs-sm); line-height: 1.6; color: var(--fui-text-2);
  background: var(--fui-info-bg); border: 1px solid var(--fui-info-stroke);
}
.sk-banner strong { color: var(--fui-text-1); }
.sk-banner.is-warn { background: var(--fui-warning-bg); border-color: var(--fui-warning-stroke); }
.sk-banner.is-done { background: var(--fui-success-bg); border-color: var(--fui-success-stroke); }
.sk-banner.is-mute { background: var(--fui-neutral-bg-2); border-color: var(--fui-stroke-2); }

.sk-meta { display: flex; flex-wrap: wrap; gap: 24px; margin-top: 12px; font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.sk-meta b { margin-left: 4px; color: var(--fui-text-1); font-weight: 500; }

/* 导入预检 */
.sk-precheck { padding: 12px 16px; border-bottom: 1px solid var(--fui-stroke-2); background: var(--fui-neutral-bg-2); }
.sk-precheck-head { display: flex; align-items: baseline; gap: 10px; margin-bottom: 8px; font-size: var(--fui-fs-sm); }
.sk-precheck-head .muted { color: var(--fui-text-3); font-size: var(--fui-fs-sm); }
.sk-precheck-table { background: var(--fui-neutral-bg-1); border: 1px solid var(--fui-stroke-2); font-size: var(--fui-fs-sm); }
.sk-precheck-detail { margin-top: 2px; font-size: var(--fui-fs-xs); color: var(--fui-text-3); }
.sk-precheck-foot { display: flex; justify-content: flex-end; gap: 8px; margin-top: 10px; }

/* 明细 */
.sk-lines-bar { display: flex; align-items: center; gap: 20px; padding: 8px 16px; border-bottom: 1px solid var(--fui-stroke-subtle); flex-wrap: wrap; }
.sk-line-sum { font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.sk-line-sum b { font-family: var(--fui-font-number); color: var(--fui-text-1); }
.sk-line-sum b.is-in { color: var(--fui-success-fg); }
.sk-lines-scroll { max-height: 520px; overflow: auto; overscroll-behavior: contain; }
.sk-empty--sm { min-height: 120px; }

.sk-cell-input {
  width: 96px; height: 26px; padding: 0 6px;
  border: 1px solid var(--fui-stroke-1); border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-1);
  font-size: var(--fui-fs-base); text-align: right; outline: none;
}
.sk-cell-input:focus { border-color: var(--fui-stroke-focus-1); box-shadow: 0 0 0 1px var(--fui-stroke-focus-1); }
.sk-cell-input.is-invalid { border-color: var(--fui-danger-fg); }
/* 期初建账「未填成本 N 行」 */
.sk-line-sum .is-warn, .sk-line-sum .is-warn b { color: var(--fui-warning-fg); }
.sk-cell-text { width: 100%; min-width: 120px; text-align: left; font-family: inherit; }
.sk-del {
  width: 24px; height: 24px; border: none; border-radius: var(--fui-radius-md);
  background: transparent; color: var(--fui-text-3); cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center;
}
.sk-del:hover { background: var(--fui-danger-bg); color: var(--fui-danger-fg); }

@media (max-width: 960px) {
  .sk-form { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
