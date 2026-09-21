<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import Pagination from '../layout/Pagination.vue'
import PurchaseDetailDrawer from './PurchaseDetailDrawer.vue'
import {
  formatPurchaseStockStatus,
  formatPurchasePayStatus,
  isPurchaseRecordEditable as isRecordEditable,
  purchaseRecordLockReason as recordLockReason,
  supplierTypeLabel,
  supplierTypeClass,
  formatSignedCurrency,
  type PurchaseFilterState,
} from '../../domain/purchasePresentation'
import type { PurchaseRecord, QtyDirection, StockStatus } from '../../types'
import type { ConversionDisplay, ConvertibleRow } from '../../domain/specConversion'

const props = defineProps<{
  records: PurchaseRecord[]
  selected: PurchaseRecord[]
  loading: boolean
  total: number
  page: number
  pageSize: number
  totalPages: number
  totalQty: number
  totalSub: number
  filters?: PurchaseFilterState
  formatSpecDisplay: (spec: string, specUnit?: string | null) => string
  /** 阶段 4a：只读换算展示。返回 null 表示这一行算不出来，直接不显示 */
  describeConversion: (row: ConvertibleRow) => ConversionDisplay | null
  formatSignedNumber: (value: number, digits?: number) => string
  copyPurchaseCell: (value: unknown, label: string) => void | Promise<void>
}>()


/** 除不尽要看得见：它是「换算录错了」最直接的信号（也可能是厂家允许拆整）。 */
function toConversionHint(display: ConversionDisplay | null, withWeight = false) {
  if (!display) return null
  const weight = withWeight && display.weightText ? ` · ${display.weightText}` : ''
  return {
    text: `≈ ${display.boxText}${weight}`,
    inexact: !display.exact,
    // 提示里的单位跟着规格走：这一行可能是箱，也可能是盒 / 包
    title: display.exact
      ? '按规格换算，仅供核对，不参与金额计算'
      : `除不尽：可能是换算录错了，也可能是厂家允许不足一整${display.baseUnit}`,
  }
}

// 按行 id 预先算好；模板里一行要取好几次，逐次解析太浪费
const conversionByRecord = computed(() => {
  const map = new Map<number, ReturnType<typeof toConversionHint>>()
  for (const record of props.records) {
    map.set(record.id, toConversionHint(props.describeConversion({
      spec: record.spec, unit: record.unit, qty: record.qty, specId: record.goodsSpecId,
    })))
  }
  return map
})

function recordConversion(id: number) {
  return conversionByRecord.value.get(id) ?? null
}

const detailRecord = ref<PurchaseRecord | null>(null)
const showColumnSettings = ref(false)
const openActionMenuId = ref<number | null>(null)

type OptionalColumn = 'spec' | 'colorCode' | 'unit' | 'price' | 'address' | 'remark'
const OPTIONAL_COLUMNS_STORAGE_KEY = 'purchase.optionalColumns'

function loadSavedOptionalColumns(): Record<OptionalColumn, boolean> {
  const defaults: Record<OptionalColumn, boolean> = {
    spec: false,
    // 色号是分辨批次的依据，默认就显示（其余可选列默认都是关的）
    colorCode: true,
    unit: false,
    price: false,
    address: false,
    remark: false,
  }
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage?.getItem(OPTIONAL_COLUMNS_STORAGE_KEY) : null
    if (raw) {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object') {
        return {
          spec: Boolean(parsed.spec),
          // 旧版本存的偏好里没有这一项，缺省要回到 true，不能被 Boolean(undefined) 吹成关
          colorCode: parsed.colorCode ?? true,
          unit: Boolean(parsed.unit),
          price: Boolean(parsed.price),
          address: Boolean(parsed.address),
          remark: Boolean(parsed.remark),
        }
      }
    }
  } catch {
    // ignore
  }
  return defaults
}

const optionalColumns = reactive<Record<OptionalColumn, boolean>>(loadSavedOptionalColumns())

watch(optionalColumns, (val) => {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage?.setItem(OPTIONAL_COLUMNS_STORAGE_KEY, JSON.stringify(val))
    }
  } catch {
    // ignore
  }
}, { deep: true })
const optionalColumnLabels: Record<OptionalColumn, string> = {
  spec: '规格型号',
  colorCode: '色号 (批次)',
  unit: '单位',
  price: '进货单价',
  address: '地址',
  remark: '备注说明',
}

/**
 * 入库审核流的状态呈现。0草稿 1待审核 2已入库 3已驳回 9历史冻结。
 *
 * 9 是进销存上线前的存量记录：不进审核流、不产生库存流水，
 * 状态仍按老规矩手工流转（它们的 stockStatus 本来就是人工点出来的）。
 */
const SUBMIT_LABEL: Record<number, string> = {
  0: '草稿', 1: '待审核', 2: '已入库', 3: '已驳回', 9: '历史',
}
const SUBMIT_TONE: Record<number, string> = {
  0: 'pending', 1: 'processing', 2: 'complete', 3: 'danger', 9: 'pending',
}
const SUBMIT_HINT: Record<number, string> = {
  0: '尚未提交入库申请',
  1: '等待持「审核采购入库」权限的其他账号审核',
  2: '已过账，库存已增加',
  3: '已被驳回，修改后可重新提交',
  9: '进销存上线前的历史记录',
}

const emit = defineEmits<{
  'update:selected': [value: PurchaseRecord[]]
  rowContextmenu: [row: PurchaseRecord, event: MouseEvent]
  cycleStock: [row: PurchaseRecord]
  /** 事件对象要一路传上去：登记付款是个锚在这个胶囊上的浮层，不带锚点就没法定位 */
  cyclePay: [row: PurchaseRecord, event: MouseEvent]
  edit: [row: PurchaseRecord]
  remove: [row: PurchaseRecord]
  page: [value: number]
  pageSize: [value: number]
  filterStock: [value: StockStatus | null]
  filterPay: [value: 0 | 1 | null]
  submitInbound: [rows: PurchaseRecord[]]
  withdrawInbound: [rows: PurchaseRecord[]]
  filterQtyDirection: [value: QtyDirection | null]
  copySelected: []
  refresh: []
}>()

const isAllSelected = computed(() => {
  return props.records.length > 0 && props.selected.length === props.records.length
})

/**
 * 可提交入库的已选行：草稿(0) 或被驳回(3)，且数量为正。
 *
 * 退货行（qty < 0）走采购退货单不走入库；历史冻结(9) 不进审核流；
 * 待审核(1) 和已入库(2) 都不能再提交。
 */
const submittableSelected = computed(
  () => props.selected.filter(r => (r.submitStatus === 0 || r.submitStatus === 3) && r.qty > 0),
)

/** 可撤回的：已提交但还没被审核。已入库的动了库存，只能走采购退货 */
const withdrawableSelected = computed(
  () => props.selected.filter(r => r.submitStatus === 1 || r.submitStatus === 3),
)

/** 按实际挡住的原因给提示，而不是一句笼统的「不能提交」 */
const blockedSubmitHint = computed(() => {
  const reasons: string[] = []
  if (props.selected.some(r => r.submitStatus === 9)) {
    reasons.push('「历史」= 进销存上线前的存量记录，不进入库流程（它们的入库状态是人工标记的，没有实收量与色号，回填库存会造成账实不符）')
  }
  if (props.selected.some(r => r.submitStatus === 2)) reasons.push('「已入库」的记录已经过账，如需更正请走采购退货单')
  if (props.selected.some(r => r.qty <= 0)) reasons.push('退货行（数量为负）走采购退货单，不走入库')
  return reasons.length > 0
    ? reasons.join('；')
    : '只有「草稿」和「已驳回」且数量为正的记录可以提交入库'
})

function toggleSelectAll(e: Event) {
  const target = e.target as HTMLInputElement
  if (target.checked) {
    emit('update:selected', [...props.records])
  } else {
    emit('update:selected', [])
  }
}

function toggleRowSelect(row: PurchaseRecord) {
  const exists = props.selected.some(r => r.id === row.id)
  if (exists) {
    emit('update:selected', props.selected.filter(r => r.id !== row.id))
  } else {
    emit('update:selected', [...props.selected, row])
  }
}

function isRowSelected(row: PurchaseRecord) {
  return props.selected.some(r => r.id === row.id)
}

function openDetails(row: PurchaseRecord) {
  showColumnSettings.value = false
  openActionMenuId.value = null
  detailRecord.value = row
}

function closeDetails() {
  detailRecord.value = null
}

const tableColumnCount = computed(() => 9 + Object.values(optionalColumns).filter(Boolean).length)

function toggleActionMenu(row: PurchaseRecord) {
  showColumnSettings.value = false
  openActionMenuId.value = openActionMenuId.value === row.id ? null : row.id
}

function editRow(row: PurchaseRecord) {
  openActionMenuId.value = null
  emit('edit', row)
}

function removeRow(row: PurchaseRecord) {
  openActionMenuId.value = null
  emit('remove', row)
}

function handleDocumentClick() {
  showColumnSettings.value = false
  openActionMenuId.value = null
}

onMounted(() => document.addEventListener('click', handleDocumentClick))
onBeforeUnmount(() => document.removeEventListener('click', handleDocumentClick))

const inStockCount = computed(() => props.records.filter(r => r.stockStatus === 1).length)
const unstockedCount = computed(() => props.records.filter(r => r.stockStatus === 0).length)
const invoicedCount = computed(() => props.records.filter(r => r.stockStatus === 2).length)

const paidCount = computed(() => props.records.filter(r => r.payStatus === 1).length)
const unpaidCount = computed(() => props.records.filter(r => r.payStatus === 0).length)

const purchaseCount = computed(() => props.records.filter(r => r.qty > 0).length)
const returnCount = computed(() => props.records.filter(r => r.qty < 0).length)

function getStockLabel(r: PurchaseRecord) {
  return formatPurchaseStockStatus(r.stockStatus, r.qty)
}

function getPayLabel(r: PurchaseRecord) {
  return formatPurchasePayStatus(r.payStatus, r.qty)
}

function escapeHtml(text: unknown): string {
  if (text == null) return ''
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')
}

function ttRow(label: string, value: string, tnum = false) {
  return `<div class="tt-row"><span class="tt-label">${escapeHtml(label)}</span><span class="tt-val${tnum ? ' tnum' : ''}">${escapeHtml(value)}</span></div>`
}

function richTooltip(body: string, maxWidth?: number) {
  return {
    value: `<div class="tt-card"${maxWidth ? ` style="max-width:${maxWidth}px"` : ''}>${body}</div>`,
    escape: false,
    class: 'rich-tooltip',
    showDelay: 120,
  }
}

function getPaymentTooltipConfig(r: PurchaseRecord) {
  const isReturn = r.qty < 0
  const isPaid = r.payStatus === 1
  const amountVal = r.payAmount != null ? r.payAmount : r.subtotal
  const formattedAmount = '¥' + Number(amountVal || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

  if (isPaid) {
    const body = [
      `<div class="tt-title">${isReturn ? '已退款' : '已付款'}</div>`,
      ttRow(isReturn ? '退款金额' : '付款金额', formattedAmount, true),
      ttRow(isReturn ? '退款方式' : '付款方式', r.payMethod || '未记录'),
      ttRow(isReturn ? '退款时间' : '付款时间', r.payDate || r.date || '未记录', true),
      `<div class="tt-hint">${isReturn ? '点击状态徽标可撤销退款' : '点击状态徽标可撤销付款'}</div>`,
    ].join('')
    return richTooltip(body)
  }

  const body = [
    `<div class="tt-title">${isReturn ? '待退款' : '待付款'}</div>`,
    ttRow(isReturn ? '应退金额' : '应付金额', formattedAmount, true),
    `<div class="tt-hint">${isReturn ? '点击登记退款信息' : '点击登记付款信息'}</div>`,
  ].join('')
  return richTooltip(body)
}

function getSupplierTooltipConfig(r: PurchaseRecord) {
  if (!r.supplierName) return undefined
  const body = [
    `<div class="tt-title">供货商信息</div>`,
    ttRow('供货商', r.supplierName),
    r.supplierType ? ttRow('类型', supplierTypeLabel(r.supplierType)) : '',
    `<div class="tt-hint">点击复制按钮可复制供货商名称</div>`,
  ].join('')
  return richTooltip(body)
}

function getCodeTooltipConfig(r: PurchaseRecord) {
  if (!r.code) return undefined
  const spec = props.formatSpecDisplay(r.spec, r.specUnit)
  const body = [
    `<div class="tt-title">商品编号</div>`,
    ttRow('编号', r.code, true),
    spec ? ttRow('规格', spec) : '',
    r.colorCode ? ttRow('色号 (批次)', r.colorCode, true) : '',
    r.unit ? ttRow('单位', r.unit) : '',
    `<div class="tt-hint">点击复制按钮可复制商品编号</div>`,
  ].join('')
  return richTooltip(body)
}

function getAddressTooltipConfig(r: PurchaseRecord) {
  if (!r.address) return undefined
  return richTooltip(`<div class="tt-title">送货地址</div><div class="tt-text">${escapeHtml(r.address)}</div>`)
}

function getRemarkTooltipConfig(r: PurchaseRecord) {
  if (!r.remark) return undefined
  return richTooltip(`<div class="tt-title">备注说明</div><div class="tt-text">${escapeHtml(r.remark)}</div>`)
}
</script>

<template>
  <div class="fb-grid-container">
    <!-- Toolbar with Quick Segment Filters -->
    <div class="fb-grid-toolbar">
      <div class="fb-grid-toolbar-left">

        <!-- ① 业务类型分段快选块 (移至第一位) -->
        <div class="fb-segment-group fb-segment-group--type" title="快速筛选进货/退货类型">
          <button
            type="button"
            class="fb-segment-btn"
            :class="{ active: filters?.qtyDirection == null }"
            @click="emit('filterQtyDirection', null)"
          >
            <span>全部</span>
            <span class="fb-segment-badge">{{ records.length }}</span>
          </button>
          <button
            type="button"
            class="fb-segment-btn"
            :class="{ active: filters?.qtyDirection === 'in' }"
            @click="emit('filterQtyDirection', 'in')"
          >
            <span style="width: 5px; height: 5px; border-radius: 50%; background: var(--fui-status-success-fg, #0E700E)"></span>
            <span>进货</span>
            <span class="fb-segment-badge">{{ purchaseCount }}</span>
          </button>
          <button
            type="button"
            class="fb-segment-btn"
            :class="{ active: filters?.qtyDirection === 'out' }"
            @click="emit('filterQtyDirection', 'out')"
          >
            <span style="width: 5px; height: 5px; border-radius: 50%; background: var(--fui-status-danger-fg, #BC1010)"></span>
            <span>退货</span>
            <span class="fb-segment-badge">{{ returnCount }}</span>
          </button>
        </div>

        <div class="fb-toolbar-divider"></div>

        <!-- ② 入库状态分段快选块 -->
        <div class="fb-segment-group fb-segment-group--stock" title="快速筛选入库状态">
          <button
            type="button"
            class="fb-segment-btn"
            :class="{ active: filters?.stockStatus == null }"
            @click="emit('filterStock', null)"
          >
            <span>全部</span>
            <span class="fb-segment-badge">{{ records.length }}</span>
          </button>
          <button
            type="button"
            class="fb-segment-btn"
            :class="{ active: filters?.stockStatus === 1 }"
            @click="emit('filterStock', 1)"
          >
            <span style="width: 5px; height: 5px; border-radius: 50%; background: var(--fui-status-success-fg, #0E700E)"></span>
            <span>已入库</span>
            <span class="fb-segment-badge">{{ inStockCount }}</span>
          </button>

          <!-- 退货状态下仅展示：已入库、已退单 -->
          <template v-if="filters?.qtyDirection === 'out'">
            <button
              type="button"
              class="fb-segment-btn"
              :class="{ active: filters?.stockStatus === 2 }"
              @click="emit('filterStock', 2)"
            >
              <span style="width: 5px; height: 5px; border-radius: 50%; background: var(--fui-brand, #0F6CBD)"></span>
              <span>已退单</span>
              <span class="fb-segment-badge">{{ invoicedCount }}</span>
            </button>
          </template>

          <!-- 进货或全部状态下展示：未入库、已打单 -->
          <template v-else>
            <button
              type="button"
              class="fb-segment-btn"
              :class="{ active: filters?.stockStatus === 0 }"
              @click="emit('filterStock', 0)"
            >
              <span class="stock-dot stock-dot--amber"></span>
              <span class="stock-dot stock-dot--green"></span>
              <span>未入库</span>
              <span class="fb-segment-badge">{{ unstockedCount }}</span>
            </button>
            <button
              type="button"
              class="fb-segment-btn"
              :class="{ active: filters?.stockStatus === 2 }"
              @click="emit('filterStock', 2)"
            >
              <span style="width: 5px; height: 5px; border-radius: 50%; background: var(--fui-brand, #0F6CBD)"></span>
              <span>已打单</span>
              <span class="fb-segment-badge">{{ invoicedCount }}</span>
            </button>
          </template>
        </div>

        <div class="fb-toolbar-divider"></div>

        <!-- ③ 付款/退款状态分段快选块 -->
        <div class="fb-segment-group fb-segment-group--pay" :title="filters?.qtyDirection === 'out' ? '快速筛选退款状态' : '快速筛选付款状态'">
          <button
            type="button"
            class="fb-segment-btn"
            :class="{ active: filters?.payStatus == null }"
            @click="emit('filterPay', null)"
          >
            <span>全部</span>
            <span class="fb-segment-badge">{{ records.length }}</span>
          </button>

          <!-- 退货状态下展示：待退款、已退款 -->
          <template v-if="filters?.qtyDirection === 'out'">
            <button
              type="button"
              class="fb-segment-btn"
              :class="{ active: filters?.payStatus === 0 }"
              @click="emit('filterPay', 0)"
            >
              <span style="width: 5px; height: 5px; border-radius: 50%; background: var(--fui-status-warning-fg, #835B00)"></span>
              <span>待退款</span>
              <span class="fb-segment-badge">{{ unpaidCount }}</span>
            </button>
            <button
              type="button"
              class="fb-segment-btn"
              :class="{ active: filters?.payStatus === 1 }"
              @click="emit('filterPay', 1)"
            >
              <span style="width: 5px; height: 5px; border-radius: 50%; background: var(--fui-status-success-fg, #0E700E)"></span>
              <span>已退款</span>
              <span class="fb-segment-badge">{{ paidCount }}</span>
            </button>
          </template>

          <!-- 进货或全部状态下展示：已付款、待付款 -->
          <template v-else>
            <button
              type="button"
              class="fb-segment-btn"
              :class="{ active: filters?.payStatus === 1 }"
              @click="emit('filterPay', 1)"
            >
              <span style="width: 5px; height: 5px; border-radius: 50%; background: var(--fui-status-success-fg, #0E700E)"></span>
              <span>已付款</span>
              <span class="fb-segment-badge">{{ paidCount }}</span>
            </button>
            <button
              type="button"
              class="fb-segment-btn"
              :class="{ active: filters?.payStatus === 0 }"
              @click="emit('filterPay', 0)"
            >
              <span style="width: 5px; height: 5px; border-radius: 50%; background: var(--fui-status-warning-fg, #835B00)"></span>
              <span>待付款</span>
              <span class="fb-segment-badge">{{ unpaidCount }}</span>
            </button>
          </template>
        </div>

        <span style="color: var(--fui-text-3, #616161); font-size: 12px">共 {{ total }} 笔</span>
        <span v-if="selected.length > 0" class="fb-chip" style="color: var(--fui-brand, #0F6CBD)">
          已选 {{ selected.length }} 项
        </span>
      </div>

      <div class="fb-grid-toolbar-right">
        <span v-if="loading && records.length > 0" class="fb-table-refreshing" role="status" aria-live="polite">
          <FluentIcon name="sync" :size="14" class="spin" aria-hidden="true" />
          正在刷新
        </span>
        <div class="purchase-column-settings" @click.stop>
          <button
            type="button"
            class="fb-btn sm"
            title="设置列表字段"
            aria-haspopup="menu"
            :aria-expanded="showColumnSettings"
            aria-label="设置列表字段"
            @click="showColumnSettings = !showColumnSettings; openActionMenuId = null"
          >
            <FluentIcon name="layout-grid" :size="14" aria-hidden="true" />
            字段
          </button>
          <div v-if="showColumnSettings" class="purchase-column-menu" role="menu" aria-label="列表字段设置">
            <span class="purchase-column-menu-title">显示字段</span>
            <label v-for="column in (['spec', 'unit', 'price', 'address', 'remark'] as OptionalColumn[])" :key="column" class="purchase-column-option">
              <input v-model="optionalColumns[column]" type="checkbox" />
              <span>{{ optionalColumnLabels[column] }}</span>
            </label>
          </div>
        </div>
        <!-- 入库审核流：提交 / 撤回。只对本页已选中、且状态允许的行生效 -->
        <button
          v-if="submittableSelected.length > 0"
          type="button"
          class="fb-btn sm primary"
          title="提交入库申请，交由持「审核采购入库」权限的其他账号核对实收量后过账"
          @click="emit('submitInbound', submittableSelected)"
        >
          <FluentIcon name="arrow-upload" :size="14" /> 提交入库 ({{ submittableSelected.length }})
        </button>
        <!-- 选了行但一条都提交不了时必须说明白。
             静默不显示按钮，用户只会以为功能坏了——这正是冻结上线后最容易踩的坑：
             存量记录全是「历史」，勾多少条都提交不了。 -->
        <span
          v-else-if="selected.length > 0 && withdrawableSelected.length === 0"
          class="fb-chip inbound-blocked"
          :title="blockedSubmitHint"
        >
          <FluentIcon name="info" :size="13" /> 已选记录无法提交入库
        </span>
        <button
          v-if="withdrawableSelected.length > 0"
          type="button"
          class="fb-btn sm"
          title="撤回尚未审核的入库申请"
          @click="emit('withdrawInbound', withdrawableSelected)"
        >
          <FluentIcon name="arrow-undo" :size="14" /> 撤回 ({{ withdrawableSelected.length }})
        </button>
        <button
          v-if="selected.length > 0"
          type="button"
          class="fb-btn sm"
          title="复制已选记录 (F3)"
          @click="emit('copySelected')"
        >
          <FluentIcon name="copy" :size="14" /> 复制已选
        </button>
        <button
          type="button"
          class="fb-btn sm"
          title="刷新最新数据"
          @click="emit('refresh')"
        >
          <FluentIcon name="refresh" :size="14" /> 刷新
        </button>
      </div>
    </div>

    <!-- Table Container -->
    <div class="fb-table-wrap" tabindex="0" role="region" aria-label="进货明细记录表格">
      <table class="fb-table" aria-label="进货明细记录">
        <thead>
          <tr>
            <th scope="col" aria-sort="none" style="width: 40px; text-align: center">
              <input
                type="checkbox"
                :checked="isAllSelected"
                aria-label="选择本页全部进货记录"
                @change="toggleSelectAll"
              />
            </th>
            <th scope="col" aria-sort="none" style="width: 110px">调货日期</th>
            <th scope="col" aria-sort="none" style="width: 150px">商品编号</th>
            <th scope="col" aria-sort="none" style="min-width: 160px; max-width: 220px">供货商信息</th>
            <th v-if="optionalColumns.spec" scope="col" aria-sort="none" style="min-width: 140px; max-width: 180px">规格</th>
            <th v-if="optionalColumns.colorCode" scope="col" aria-sort="none" style="width: 92px" title="色号（批次号）：同一编号色号不同会有色差">色号</th>
            <th v-if="optionalColumns.unit" scope="col" aria-sort="none" style="width: 54px; text-align: center">单位</th>
            <th scope="col" aria-sort="none" style="width: 108px; text-align: right">进货数量</th>
            <th v-if="optionalColumns.price" scope="col" aria-sort="none" style="width: 100px; text-align: right">进货单价</th>
            <th scope="col" aria-sort="none" style="width: 128px; text-align: right">小计金额</th>
            <th scope="col" aria-sort="none" style="width: 96px; text-align: center">入库状态</th>
            <th scope="col" aria-sort="none" style="width: 100px; text-align: center">付款状态</th>
            <th v-if="optionalColumns.address" scope="col" aria-sort="none" style="min-width: 120px; max-width: 180px">地址</th>
            <th v-if="optionalColumns.remark" scope="col" aria-sort="none" style="min-width: 140px; max-width: 180px">备注说明</th>
            <th scope="col" aria-sort="none" style="width: 112px; text-align: center">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="loading && records.length === 0">
            <td :colspan="tableColumnCount" style="text-align: center; padding: 48px 16px; color: var(--fui-text-disabled)">
              <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px">
                <FluentIcon name="sync" :size="24" class="spin" style="color: var(--fui-brand)" />
                <span>正在加载记录...</span>
              </div>
            </td>
          </tr>
          <tr v-else-if="records.length === 0">
            <td :colspan="tableColumnCount" style="text-align: center; padding: 48px 16px; color: var(--fui-text-disabled)">
              <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px">
                <FluentIcon name="box" :size="28" style="opacity: 0.5" />
                <span style="font-size: 14px; color: var(--fui-text-3)">暂无匹配进货明细记录</span>
                <span style="font-size: 12px; color: var(--fui-text-disabled)">尝试切换筛选条件或录入新进货单</span>
              </div>
            </td>
          </tr>
          <tr
            v-for="r in records"
            :key="r.id"
            :class="{ selected: isRowSelected(r), 'is-return-row': r.qty < 0 }"
            @contextmenu.prevent="emit('rowContextmenu', r, $event)"
          >
            <!-- Checkbox -->
            <td style="text-align: center">
              <input
                type="checkbox"
                :checked="isRowSelected(r)"
                :aria-label="`选择 ${r.code} 的进货记录`"
                @change="toggleRowSelect(r)"
              />
            </td>

            <!-- Date -->
            <td class="tnum" style="color: var(--fui-text-3)">{{ r.date }}</td>

            <!-- Code (Primary Key Column) -->
            <td class="cell-code" v-tooltip.top="getCodeTooltipConfig(r)">
              <div class="copyable-cell">
                <div style="display: flex; align-items: center; gap: 6px; min-width: 0; flex: 0 1 auto; overflow: hidden">
                  <strong class="cell-truncate-text tnum" style="font-weight: 600; color: var(--fui-text-1)">{{ r.code }}</strong>
                </div>
                <button
                  type="button"
                  class="cell-copy-btn"
                  title="复制编号"
                  :aria-label="`复制商品编号 ${r.code}`"
                  @click.stop="copyPurchaseCell(r.code, '商品编号')"
                >
                  <FluentIcon name="copy" :size="12" />
                </button>
              </div>
            </td>

            <!-- Supplier -->
            <td class="cell-supplier" v-tooltip.top="getSupplierTooltipConfig(r)">
              <div class="copyable-cell">
                <span class="pv-supplier-cell">
                  <span
                    v-if="r.supplierType"
                    class="supplier-kind"
                    :class="supplierTypeClass(r.supplierType)"
                  >
                    {{ supplierTypeLabel(r.supplierType) }}
                  </span>
                  <span class="supplier-name" style="color: var(--fui-text-1)">{{ r.supplierName }}</span>
                </span>
                <button
                  type="button"
                  class="cell-copy-btn"
                  title="复制供货商"
                  :aria-label="`复制供货商 ${r.supplierName}`"
                  @click.stop="copyPurchaseCell(r.supplierName, '供货商')"
                >
                  <FluentIcon name="copy" :size="12" />
                </button>
              </div>
            </td>

            <!-- Optional detail fields -->
            <td v-if="optionalColumns.spec" class="cell-spec" :title="formatSpecDisplay(r.spec, r.specUnit) || ''">
              <div class="copyable-cell">
                <span class="goods-spec" style="color: var(--fui-text-3)">{{ formatSpecDisplay(r.spec, r.specUnit) || '—' }}</span>
                <button
                  v-if="r.spec"
                  type="button"
                  class="cell-copy-btn"
                  title="复制规格"
                  :aria-label="`复制 ${r.code} 的规格`"
                  @click.stop="copyPurchaseCell(formatSpecDisplay(r.spec, r.specUnit), '规格')"
                >
                  <FluentIcon name="copy" :size="12" />
                </button>
              </div>
            </td>
            <!-- 色号（批次号）：没录的显示占位符，不留空白——空着分不清「没色号」和「漏录了」 -->
            <td v-if="optionalColumns.colorCode" class="cell-color" :title="r.colorCode || ''">
              <div class="copyable-cell">
                <span
                  class="cell-truncate-text tnum"
                  :style="{ color: r.colorCode ? 'var(--fui-text-1)' : 'var(--fui-text-disabled)' }"
                >{{ r.colorCode || '—' }}</span>
                <button
                  v-if="r.colorCode"
                  type="button"
                  class="cell-copy-btn"
                  title="复制色号"
                  :aria-label="`复制 ${r.code} 的色号`"
                  @click.stop="copyPurchaseCell(r.colorCode ?? '', '色号')"
                >
                  <FluentIcon name="copy" :size="12" />
                </button>
              </div>
            </td>
            <td v-if="optionalColumns.unit" style="text-align: center; color: var(--fui-text-3)">{{ r.unit || '—' }}</td>

            <!-- Qty -->
            <td
              class="num-cell"
              :style="{ fontWeight: 500, color: r.qty < 0 ? 'var(--fui-status-danger-fg)' : 'var(--fui-text-1)' }"
            >
              <div class="copyable-cell" style="justify-content: flex-end; width: 100%">
                <span>{{ formatSignedNumber(r.qty) }}</span>
                <button
                  type="button"
                  class="cell-copy-btn"
                  title="复制数量"
                  :aria-label="`复制 ${r.code} 的进货数量`"
                  @click.stop="copyPurchaseCell(r.qty, '进货数量')"
                >
                  <FluentIcon name="copy" :size="12" />
                </button>
              </div>
              <span
                v-if="recordConversion(r.id)"
                class="spec-conversion"
                :class="{ 'is-inexact': recordConversion(r.id)!.inexact }"
                :title="recordConversion(r.id)!.title"
              >{{ recordConversion(r.id)!.text }}</span>
            </td>

            <td v-if="optionalColumns.price" class="num-cell" style="color: var(--fui-text-2)">
              <div class="copyable-cell" style="justify-content: flex-end; width: 100%">
                <span>¥{{ Number(r.price).toFixed(2) }}</span>
                <button
                  type="button"
                  class="cell-copy-btn"
                  title="复制单价"
                  :aria-label="`复制 ${r.code} 的进货单价`"
                  @click.stop="copyPurchaseCell(r.price, '进货单价')"
                >
                  <FluentIcon name="copy" :size="12" />
                </button>
              </div>
            </td>

            <!-- Subtotal -->
            <td
              class="num-cell"
              :style="{ fontWeight: 600, color: r.qty < 0 ? 'var(--fui-status-danger-fg)' : 'var(--fui-text-1)' }"
            >
              <div class="copyable-cell" style="justify-content: flex-end; width: 100%">
                <span>{{ formatSignedCurrency(r.subtotal) }}</span>
                <button
                  type="button"
                  class="cell-copy-btn"
                  title="复制小计"
                  :aria-label="`复制 ${r.code} 的小计金额`"
                  @click.stop="copyPurchaseCell(r.subtotal, '小计金额')"
                >
                  <FluentIcon name="copy" :size="12" />
                </button>
              </div>
            </td>

            <!-- 入库状态。
                 进销存上线后**不再允许手工点击流转**：入库是审核过账的结果，
                 手点一下就把状态改了，库存却没动，账实立刻分家。
                 历史冻结记录（submitStatus = 9）保留原来的手工流转，
                 它们不进审核流、也不产生库存流水。 -->
            <td style="text-align: center">
              <button
                v-if="r.submitStatus === 9"
                type="button"
                class="fb-status-pill status-action"
                :class="[
                  r.qty < 0
                    ? (r.stockStatus === 1 ? 'complete' : 'processing')
                    : (r.stockStatus === 1 ? 'complete' : (r.stockStatus === 2 ? 'processing' : 'pending dual-dot'))
                ]"
                title="进销存上线前的历史记录，状态仍可手工流转"
                @click.stop="emit('cycleStock', r)"
              >
                <template v-if="r.qty >= 0 && r.stockStatus === 0">
                  <span class="stock-dot stock-dot--amber"></span>
                  <span class="stock-dot stock-dot--green"></span>
                </template>
                <span>{{ getStockLabel(r) }}</span>
              </button>
              <span
                v-else
                class="fb-status-pill"
                :class="SUBMIT_TONE[r.submitStatus] ?? 'pending'"
                :title="SUBMIT_HINT[r.submitStatus] ?? ''"
              >{{ SUBMIT_LABEL[r.submitStatus] ?? '草稿' }}</span>
            </td>

            <!-- Payment Status (Soft Badge) -->
            <td style="text-align: center">
              <button
                type="button"
                class="fb-status-pill status-action"
                :class="r.payStatus === 1 ? 'complete' : 'pending'"
                v-tooltip.top="getPaymentTooltipConfig(r)"
                @click.stop="emit('cyclePay', r, $event)"
              >
                <span>{{ getPayLabel(r) }}</span>
              </button>
            </td>

            <td v-if="optionalColumns.address" class="cell-address" v-tooltip.top="getAddressTooltipConfig(r)">
              <div class="copyable-cell">
                <span class="address-text">{{ r.address || '—' }}</span>
                <button
                  v-if="r.address"
                  type="button"
                  class="cell-copy-btn"
                  title="复制地址"
                  :aria-label="`复制 ${r.code} 的送货地址`"
                  @click.stop="copyPurchaseCell(r.address, '送货地址')"
                >
                  <FluentIcon name="copy" :size="12" />
                </button>
              </div>
            </td>
            <td v-if="optionalColumns.remark" class="cell-remark" v-tooltip.top="getRemarkTooltipConfig(r)">
              <div class="copyable-cell">
                <span class="remark-text">{{ r.remark || '—' }}</span>
                <button
                  v-if="r.remark"
                  type="button"
                  class="cell-copy-btn"
                  title="复制备注"
                  :aria-label="`复制 ${r.code} 的备注信息`"
                  @click.stop="copyPurchaseCell(r.remark, '备注信息')"
                >
                  <FluentIcon name="copy" :size="12" />
                </button>
              </div>
            </td>

            <!-- Actions -->
            <td style="text-align: center">
              <div class="purchase-action-wrap">
                <button
                  type="button"
                  class="fb-btn sm"
                  title="查看详情"
                  :aria-label="`查看 ${r.code} 的进货详情`"
                  @click.stop="openDetails(r)"
                >
                  <FluentIcon name="eye" :size="14" />
                </button>
                <button
                  type="button"
                  class="fb-btn sm"
                  title="更多操作"
                  aria-haspopup="menu"
                  :aria-expanded="openActionMenuId === r.id"
                  :aria-label="`打开 ${r.code} 的更多操作`"
                  @click.stop="toggleActionMenu(r)"
                >
                  <FluentIcon name="more-horizontal" :size="14" />
                </button>
                <div v-if="openActionMenuId === r.id" class="purchase-action-menu" role="menu" :aria-label="`${r.code} 的操作`" @click.stop>
                  <button
                    v-if="isRecordEditable(r)"
                    type="button"
                    role="menuitem"
                    @click="editRow(r)"
                  >
                    <FluentIcon name="edit" :size="14" aria-hidden="true" />
                    编辑
                  </button>
                  <button
                    v-else
                    type="button"
                    role="menuitem"
                    disabled
                    :title="`${recordLockReason(r)}状态下不可直接编辑`"
                  >
                    <FluentIcon name="lock" :size="14" aria-hidden="true" />
                    {{ recordLockReason(r) }}不可编辑
                  </button>
                  <button type="button" role="menuitem" class="danger" @click="removeRow(r)">
                    <FluentIcon name="delete" :size="14" aria-hidden="true" />
                    删除
                  </button>
                </div>
              </div>
            </td>
          </tr>
        </tbody>

      </table>
    </div>

    <!-- Fluent 2 Purchase Record Detail Drawer -->
    <PurchaseDetailDrawer
      :visible="detailRecord !== null"
      :record="detailRecord"
      :format-spec-display="formatSpecDisplay"
      :describe-conversion="describeConversion"
      :format-signed-number="formatSignedNumber"
      :copy-purchase-cell="copyPurchaseCell"
      @update:visible="value => { if (!value) closeDetails() }"
      @close="closeDetails"
      @edit="r => { emit('edit', r); closeDetails() }"
      @cycle-pay="(r, event) => { emit('cyclePay', r, event) }"
      @cycle-stock="r => { emit('cycleStock', r) }"
      @remove="r => { emit('remove', r); closeDetails() }"
    />

    <!-- Unified Bottom Bar: Summary on Left + Pagination on Right -->
    <Pagination
      :total="total"
      :page="page"
      :page-size="pageSize"
      @change="emit('page', $event)"
      @update:page-size="emit('pageSize', $event)"
    >
      <template #left>
        <div class="fb-table-summary">
          <span class="summary-title"><FluentIcon name="calculator" :size="14" /> 本页合计</span>
          <span class="summary-divider">/</span>
          <span>进货数量 <strong class="summary-val">{{ formatSignedNumber(totalQty) }}</strong></span>
          <span class="summary-divider">·</span>
          <span>小计金额 <strong class="summary-val" style="color: var(--fui-text-1)">{{ formatSignedCurrency(totalSub) }}</strong></span>
        </div>
      </template>
    </Pagination>
  </div>
</template>

