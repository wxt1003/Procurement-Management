<script setup lang="ts">
/**
 * 调货记录列表（还原原型列顺序、默认显示列、柔和状态胶囊、首字供货商头像与卡片头工具条）。
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import Button from 'primevue/button'
import Pagination from '../layout/Pagination.vue'
import PurchasePaymentStatus from './PurchasePaymentStatus.vue'
import { formatPurchaseDiffReason } from '../../domain/accountExpense'
import {
  formatPurchaseInboundStatus,
  formatPurchasePayStatus,
  isPurchaseRecordReceived,
  isPurchaseRecordDeletable as isRecordDeletable,
  isPurchaseRecordEditable as isRecordEditable,
  purchaseRecordLockReason as recordLockReason,
  supplierTypeLabel,
  formatSignedCurrency,
} from '../../domain/purchasePresentation'
import type { PurchaseRecord } from '../../types'
import { DF_CODE, useColorLabel } from '../../composables/useColorLabel'

const { colorLabel, dfLabel } = useColorLabel()

const props = defineProps<{
  records: PurchaseRecord[]
  selected: PurchaseRecord[]
  loading: boolean
  total: number
  page: number
  pageSize: number
  totalQty: number
  totalSub: number
  editingId?: number | null
  flashId?: number | null
  exporting?: boolean
  exportTitle?: string
  formatSpecDisplay: (spec: string, specUnit?: string | null) => string
  formatSignedNumber: (value: number, digits?: number) => string
  copyPurchaseCell: (value: unknown, label: string) => void | Promise<void>
  /** 只有「查看进货管理」权限：付款状态只显示不能点，不显示编辑 / 删除操作列 */
  readonly?: boolean
  /** 付款状态独立授权，不影响普通编辑、删除。 */
  paymentReadonly?: boolean
}>()

const showColumnSettings = ref(false)

type OptionalColumn = 'spec' | 'colorCode' | 'unit' | 'price' | 'address' | 'remark'
// v2 键名启用原型新默认列（色号、进货单价、收货地址默认开启）
const OPTIONAL_COLUMNS_STORAGE_KEY = 'purchase.optionalColumns.v2'

function loadSavedOptionalColumns(): Record<OptionalColumn, boolean> {
  const defaults: Record<OptionalColumn, boolean> = {
    spec: false,
    colorCode: true,
    unit: false,
    price: true,
    address: true,
    remark: false,
  }
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage?.getItem(OPTIONAL_COLUMNS_STORAGE_KEY) : null
    if (raw) {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object') {
        return {
          spec: Boolean(parsed.spec),
          colorCode: parsed.colorCode ?? true,
          unit: Boolean(parsed.unit),
          price: parsed.price ?? true,
          address: parsed.address ?? true,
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
  address: '收货地址',
  remark: '备注说明',
}

type DataColumnKey =
  | 'date'
  | 'supplier'
  | 'code'
  | 'spec'
  | 'colorCode'
  | 'unit'
  | 'qty'
  | 'price'
  | 'sub'
  | 'inbound'
  | 'pay'
  | 'address'
  | 'remark'

const FIXED_CHECK_COL_PX = 38
const FIXED_ACTIONS_COL_PX = 74

/**
 * 各数据列的基准权重（同时作为最小可读像素宽）：
 * 所有可见数据列按权重换算为总和 100% 的百分比宽度，保证 1920×1080 与 2K/4K 大屏下
 * 各列比例始终一致，不再由收货地址一列独自吃满剩余空间。
 */
const DATA_COLUMN_WEIGHTS: Record<DataColumnKey, number> = {
  date: 92,
  supplier: 184,
  code: 124,
  spec: 128,
  colorCode: 76,
  unit: 48,
  qty: 72,
  price: 86,
  sub: 104,
  inbound: 80,
  pay: 80,
  address: 220,
  remark: 116,
}

const visibleDataColumnWeightTotal = computed(() => {
  let sum =
    DATA_COLUMN_WEIGHTS.date
    + DATA_COLUMN_WEIGHTS.supplier
    + DATA_COLUMN_WEIGHTS.code
    + DATA_COLUMN_WEIGHTS.qty
    + DATA_COLUMN_WEIGHTS.sub
    + DATA_COLUMN_WEIGHTS.inbound
    + DATA_COLUMN_WEIGHTS.pay
  if (optionalColumns.spec) sum += DATA_COLUMN_WEIGHTS.spec
  if (optionalColumns.colorCode) sum += DATA_COLUMN_WEIGHTS.colorCode
  if (optionalColumns.unit) sum += DATA_COLUMN_WEIGHTS.unit
  if (optionalColumns.price) sum += DATA_COLUMN_WEIGHTS.price
  if (optionalColumns.address) sum += DATA_COLUMN_WEIGHTS.address
  if (optionalColumns.remark) sum += DATA_COLUMN_WEIGHTS.remark
  return sum
})

const dataColumnWidths = computed<Record<DataColumnKey, string>>(() => {
  const total = visibleDataColumnWeightTotal.value || 1
  const widths = {} as Record<DataColumnKey, string>
  for (const key of Object.keys(DATA_COLUMN_WEIGHTS) as DataColumnKey[]) {
    widths[key] = `${((DATA_COLUMN_WEIGHTS[key] / total) * 100).toFixed(4)}%`
  }
  return widths
})

const tableMinWidth = computed(() =>
  FIXED_CHECK_COL_PX + visibleDataColumnWeightTotal.value + (props.readonly ? 0 : FIXED_ACTIONS_COL_PX),
)

function inboundHint(r: PurchaseRecord) {
  if (r.submitStatus === 9) return '进销存上线前的历史记录，仅可修改收货地址和备注说明'
  if (isPurchaseRecordReceived(r)) {
    return r.qty < 0
      ? '已过账，库存已扣减。仅允许修改收货地址和备注说明，其余字段不可修改，也不能删除'
      : '已过账，库存已增加。仅允许修改收货地址和备注说明，其余字段不可修改，也不能删除'
  }
  return r.qty < 0
    ? '在「采购入库 › 待审核」里，审核后从库存扣减、生成采购退货单。不审核的话货退了库存却没减'
    : '在「采购入库 › 待审核」里，等持「审核采购入库」权限的人核对实收量后过账'
}

const emit = defineEmits<{
  'update:selected': [value: PurchaseRecord[]]
  rowContextmenu: [row: PurchaseRecord, event: MouseEvent]
  /** 事件对象要一路传上去：登记付款是个锚在这个胶囊上的浮层，不带锚点就没法定位 */
  cyclePay: [row: PurchaseRecord, event: MouseEvent]
  edit: [row: PurchaseRecord]
  remove: [row: PurchaseRecord]
  page: [value: number]
  pageSize: [value: number]
  copySelected: []
  export: []
  refresh: []
}>()

const pageSelectedCount = computed(() =>
  props.records.filter(r => props.selected.some(sel => sel.id === r.id)).length,
)

const isAllSelected = computed(() =>
  props.records.length > 0 && pageSelectedCount.value === props.records.length,
)

const isIndeterminate = computed(() =>
  pageSelectedCount.value > 0 && pageSelectedCount.value < props.records.length,
)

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

function handleDocumentClick() {
  showColumnSettings.value = false
}

onMounted(() => document.addEventListener('click', handleDocumentClick))
onBeforeUnmount(() => document.removeEventListener('click', handleDocumentClick))

function supplierAvatarIndex(id: number | undefined | null, name?: string | null) {
  if (id && id > 0) return (id - 1) % 5
  const text = (name || '').trim()
  let hash = 0
  for (const ch of text) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0
  return hash % 5
}

function supplierInitial(name?: string | null) {
  return (name || '供').trim().slice(0, 1) || '供'
}

function isDfBatch(colorCode?: string | null) {
  return !colorCode || colorCode === DF_CODE
}

function displayBatch(colorCode?: string | null) {
  return colorLabel(colorCode) || dfLabel.value
}

function getPayLabel(r: PurchaseRecord) {
  return formatPurchasePayStatus(r.payStatus, r.qty)
}

function isLedgerLockedPayment(r: PurchaseRecord) {
  return r.payStatus === 1 && Boolean(r.payLinkedAccountDate)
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
    const diffReasonText = formatPurchaseDiffReason(r.payDiffReason, r.payDiffNote)
    const linkedDate = r.payLinkedAccountDate || null
    const hint = linkedDate
      ? `由每日流水（${linkedDate}）「货款」登记，不可在此手动改回${isReturn ? '待退款' : '未付款'}，请前往每日流水操作`
      : (props.readonly || props.paymentReadonly)
        ? ''
        : (isReturn ? '点击状态徽标可撤销退款' : '点击状态徽标可撤销付款')
    const body = [
      `<div class="tt-title">${isReturn ? '已退款' : '已付款'}</div>`,
      ttRow(isReturn ? '退款金额' : '付款金额', formattedAmount, true),
      ttRow(isReturn ? '退款方式' : '付款方式', r.payMethod || '未记录'),
      ttRow(isReturn ? '退款时间' : '付款时间', r.payDate || r.date || '未记录', true),
      linkedDate ? ttRow(isReturn ? '退款来源' : '付款来源', '每日流水「货款」') : '',
      diffReasonText ? ttRow('差异原因', diffReasonText) : '',
      hint ? `<div class="tt-hint">${hint}</div>` : '',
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
    r.colorCode ? ttRow('色号 (批次)', colorLabel(r.colorCode), true) : '',
    r.unit ? ttRow('单位', r.unit) : '',
    `<div class="tt-hint">点击复制按钮可复制商品编号</div>`,
  ].join('')
  return richTooltip(body)
}

function deleteHint(r: PurchaseRecord) {
  if (isRecordDeletable(r)) return '删除记录'
  if ((r.receivedQty ?? 0) > 0 || r.submitStatus === 2) {
    return '已入库的记录不能删除，库存已经按它记过账了。如需更正请到「采购入库 › 入库单历史」走采购退货或红冲'
  }
  const payAction = r.qty < 0 ? '退款' : '付款'
  if (r.payLinkedAccountDate) {
    return `已通过每日流水（${r.payLinkedAccountDate}）「货款」登记${payAction}，请先在每日流水中撤销后再删除`
  }
  return `已${payAction}的记录不能删除，请先撤销${payAction}后再删除`
}

function getAddressTooltipConfig(r: PurchaseRecord) {
  if (!r.address) return undefined
  return richTooltip(`<div class="tt-title">收货地址</div><div class="tt-text">${escapeHtml(r.address)}</div>`)
}

function getRemarkTooltipConfig(r: PurchaseRecord) {
  if (!r.remark) return undefined
  return richTooltip(`<div class="tt-title">备注说明</div><div class="tt-text">${escapeHtml(r.remark)}</div>`)
}
</script>

<template>
  <section class="sk-card" aria-label="调货记录列表">
    <header class="sk-card-head">
      <h2 class="sk-card-title">
        <span>调货记录</span>
        <span v-if="selected.length > 0" class="pr-selected">已选 {{ selected.length }} 笔</span>
      </h2>

      <div class="pl-head-tools">
        <Button
          v-if="selected.length > 0"
          size="small"
          severity="secondary"
          outlined
          title="复制已选记录"
          @click="emit('copySelected')"
        >
          <FluentIcon name="copy" :size="14" />
          <span>复制已选</span>
        </Button>

        <span class="sk-count pr-count">共 <strong>{{ total }}</strong> 笔</span>

        <div class="pr-menu-anchor" @click.stop>
          <Button
            size="small"
            severity="secondary"
            text
            title="显示列设置"
            aria-haspopup="menu"
            :aria-expanded="showColumnSettings"
            aria-label="设置列表字段"
            @click="showColumnSettings = !showColumnSettings"
          >
            <FluentIcon name="grid" :size="14" aria-hidden="true" />
            <span>字段</span>
          </Button>
          <div v-if="showColumnSettings" class="pr-menu" role="menu" aria-label="显示列设置">
            <span class="pr-menu-title">显示列设置</span>
            <label
              v-for="column in (['spec', 'colorCode', 'unit', 'price', 'address', 'remark'] as OptionalColumn[])"
              :key="column"
              class="pr-menu-item"
            >
              <input v-model="optionalColumns[column]" type="checkbox" />
              <span>{{ optionalColumnLabels[column] }}</span>
            </label>
          </div>
        </div>

        <Button size="small" severity="secondary" text title="刷新最新数据" @click="emit('refresh')">
          <FluentIcon name="sync" :size="14" :class="{ spin: loading }" />
          <span>刷新</span>
        </Button>

        <span class="pl-sep" aria-hidden="true" />

        <Button
          size="small"
          severity="secondary"
          outlined
          :disabled="exporting || total === 0"
          :aria-busy="exporting"
          :title="exportTitle"
          @click="emit('export')"
        >
          <FluentIcon :name="exporting ? 'sync' : 'arrow-download'" :size="14" :class="{ spin: exporting }" />
          <span>导出 Excel</span>
        </Button>
      </div>
    </header>

    <div class="sk-scroll" tabindex="0" role="region" aria-label="调货记录表格">
      <div v-if="loading && records.length === 0" class="sk-empty">
        <div class="pl-empty-ico">
          <FluentIcon name="sync" :size="20" class="spin" />
        </div>
        <span>正在加载记录…</span>
      </div>
      <div v-else-if="records.length === 0" class="sk-empty">
        <div class="pl-empty-ico">
          <FluentIcon name="box" :size="20" />
        </div>
        <strong>暂无匹配的调货记录</strong>
        <span class="pl-empty-sub">调整上方筛选条件，或在录入区新增一条进货记录</span>
      </div>

      <table
        v-else
        class="sk-table pr-table"
        :style="{ minWidth: `${tableMinWidth}px` }"
        aria-label="调货记录"
      >
        <colgroup>
          <col class="pr-col-check" />
          <col :style="{ width: dataColumnWidths.date }" />
          <col :style="{ width: dataColumnWidths.supplier }" />
          <col :style="{ width: dataColumnWidths.code }" />
          <col v-if="optionalColumns.spec" :style="{ width: dataColumnWidths.spec }" />
          <col v-if="optionalColumns.colorCode" :style="{ width: dataColumnWidths.colorCode }" />
          <col v-if="optionalColumns.unit" :style="{ width: dataColumnWidths.unit }" />
          <col :style="{ width: dataColumnWidths.qty }" />
          <col v-if="optionalColumns.price" :style="{ width: dataColumnWidths.price }" />
          <col :style="{ width: dataColumnWidths.sub }" />
          <col :style="{ width: dataColumnWidths.inbound }" />
          <col :style="{ width: dataColumnWidths.pay }" />
          <col v-if="optionalColumns.address" :style="{ width: dataColumnWidths.address }" />
          <col v-if="optionalColumns.remark" :style="{ width: dataColumnWidths.remark }" />
          <col v-if="!readonly" class="pr-col-actions" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col" class="pr-col-check">
              <input
                type="checkbox"
                :checked="isAllSelected"
                :indeterminate="isIndeterminate"
                aria-label="选择本页全部调货记录"
                @change="toggleSelectAll"
              />
            </th>
            <th scope="col">进货时间</th>
            <th scope="col">供货商</th>
            <th scope="col">商品编号</th>
            <th v-if="optionalColumns.spec" scope="col">规格型号</th>
            <th v-if="optionalColumns.colorCode" scope="col" title="色号（批次号）：同一编号色号不同会有色差">色号</th>
            <th v-if="optionalColumns.unit" scope="col" class="ctr">单位</th>
            <th scope="col" class="num">数量</th>
            <th v-if="optionalColumns.price" scope="col" class="num">进货单价</th>
            <th scope="col" class="num">小计金额</th>
            <th scope="col">入库状态</th>
            <th scope="col">付款状态</th>
            <th v-if="optionalColumns.address" scope="col">收货地址</th>
            <th v-if="optionalColumns.remark" scope="col">备注说明</th>
            <th v-if="!readonly" scope="col" class="pr-col-actions">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="r in records"
            :key="r.id"
            :class="{
              'is-selected': isRowSelected(r),
              'is-editing': editingId === r.id,
              'is-flash': flashId === r.id,
            }"
            @contextmenu.prevent="emit('rowContextmenu', r, $event)"
          >
            <td class="pr-col-check">
              <input
                type="checkbox"
                :checked="isRowSelected(r)"
                :aria-label="`选择 ${r.code} 的进货记录`"
                @change="toggleRowSelect(r)"
              />
            </td>

            <td class="tnum muted">{{ r.date }}</td>

            <td v-tooltip.top="getSupplierTooltipConfig(r)">
              <div class="pr-copy">
                <span class="pl-supplier">
                  <span class="pl-sup-ava" :class="`pl-sup-ava--${supplierAvatarIndex(r.supplierId, r.supplierName)}`">
                    {{ supplierInitial(r.supplierName) }}
                  </span>
                  <span class="pl-supplier-name">{{ r.supplierName }}</span>
                  <span v-if="r.supplierType" class="pl-supplier-kind">{{ supplierTypeLabel(r.supplierType) }}</span>
                </span>
                <button
                  type="button"
                  class="pr-copy-btn"
                  title="复制供货商"
                  :aria-label="`复制供货商 ${r.supplierName}`"
                  @click.stop="copyPurchaseCell(r.supplierName, '供货商')"
                >
                  <FluentIcon name="copy" :size="12" />
                </button>
              </div>
            </td>

            <td v-tooltip.top="getCodeTooltipConfig(r)">
              <div class="pr-copy">
                <strong class="pr-text tnum strong">{{ r.code }}</strong>
                <span v-if="r.qty < 0" class="pr-mini-ret" title="退货记录">退</span>
                <button
                  type="button"
                  class="pr-copy-btn"
                  title="复制商品编号"
                  :aria-label="`复制商品编号 ${r.code}`"
                  @click.stop="copyPurchaseCell(r.code, '商品编号')"
                >
                  <FluentIcon name="copy" :size="12" />
                </button>
              </div>
            </td>

            <td v-if="optionalColumns.spec" :title="formatSpecDisplay(r.spec, r.specUnit) || ''">
              <div class="pr-copy">
                <span class="pr-text muted">{{ formatSpecDisplay(r.spec, r.specUnit) || '—' }}</span>
                <button
                  v-if="r.spec"
                  type="button"
                  class="pr-copy-btn"
                  title="复制规格"
                  :aria-label="`复制 ${r.code} 的规格`"
                  @click.stop="copyPurchaseCell(formatSpecDisplay(r.spec, r.specUnit), '规格')"
                >
                  <FluentIcon name="copy" :size="12" />
                </button>
              </div>
            </td>

            <td v-if="optionalColumns.colorCode" :title="displayBatch(r.colorCode)">
              <div class="pr-copy">
                <span class="batch" :class="{ 'batch--df': isDfBatch(r.colorCode) }">
                  {{ displayBatch(r.colorCode) }}
                </span>
                <button
                  v-if="!isDfBatch(r.colorCode)"
                  type="button"
                  class="pr-copy-btn"
                  title="复制色号"
                  :aria-label="`复制 ${r.code} 的色号`"
                  @click.stop="copyPurchaseCell(colorLabel(r.colorCode), '色号')"
                >
                  <FluentIcon name="copy" :size="12" />
                </button>
              </div>
            </td>

            <td v-if="optionalColumns.unit" class="ctr muted">{{ r.unit || '—' }}</td>

            <td class="num strong" :class="{ 'is-danger': r.qty < 0 }">
              <div class="pr-copy is-end">
                <button
                  type="button"
                  class="pr-copy-btn"
                  title="复制数量"
                  :aria-label="`复制 ${r.code} 的数量`"
                  @click.stop="copyPurchaseCell(r.qty, '进货数量')"
                >
                  <FluentIcon name="copy" :size="12" />
                </button>
                <span>{{ formatSignedNumber(r.qty) }}</span>
              </div>
            </td>

            <td v-if="optionalColumns.price" class="num muted">
              <div class="pr-copy is-end">
                <button
                  type="button"
                  class="pr-copy-btn"
                  title="复制单价"
                  :aria-label="`复制 ${r.code} 的进货单价`"
                  @click.stop="copyPurchaseCell(r.price, '进货单价')"
                >
                  <FluentIcon name="copy" :size="12" />
                </button>
                <span>¥{{ Number(r.price).toFixed(2) }}</span>
              </div>
            </td>

            <td class="num strong" :class="{ 'is-danger': r.qty < 0 }">
              <div class="pr-copy is-end">
                <button
                  type="button"
                  class="pr-copy-btn"
                  title="复制小计"
                  :aria-label="`复制 ${r.code} 的小计金额`"
                  @click.stop="copyPurchaseCell(r.subtotal, '小计金额')"
                >
                  <FluentIcon name="copy" :size="12" />
                </button>
                <span>{{ formatSignedCurrency(r.subtotal) }}</span>
              </div>
            </td>

            <td>
              <span
                class="pl-ind"
                :class="isPurchaseRecordReceived(r) ? 'pl-ind--green' : 'pl-ind--blue'"
                :title="inboundHint(r)"
              >
                {{ formatPurchaseInboundStatus(r) }}
              </span>
            </td>

            <td class="pr-col-pay-cell">
              <PurchasePaymentStatus
                :payable="r.subtotal"
                :paid="r.payAmount"
                :recorded="r.payStatus === 1"
                :refund="r.qty < 0"
                :reason="formatPurchaseDiffReason(r.payDiffReason, r.payDiffNote)"
              >
                <span
                  v-if="readonly || paymentReadonly"
                  class="pl-ind"
                  :class="r.payStatus === 1 ? 'pl-ind--green' : 'pl-ind--orange'"
                  v-tooltip.top="getPaymentTooltipConfig(r)"
                >{{ getPayLabel(r) }}</span>
                <button
                  v-else
                  type="button"
                  class="pl-ind"
                  :class="[
                    r.payStatus === 1 ? 'pl-ind--green' : 'pl-ind--orange',
                    { 'is-ledger-locked': isLedgerLockedPayment(r) },
                  ]"
                  :aria-disabled="isLedgerLockedPayment(r) ? 'true' : undefined"
                  v-tooltip.top="getPaymentTooltipConfig(r)"
                  @click.stop="emit('cyclePay', r, $event)"
                >{{ getPayLabel(r) }}</button>
              </PurchasePaymentStatus>
            </td>

            <td v-if="optionalColumns.address" v-tooltip.top="getAddressTooltipConfig(r)">
              <div class="pr-copy">
                <span class="pr-text muted">{{ r.address || '—' }}</span>
                <button
                  v-if="r.address"
                  type="button"
                  class="pr-copy-btn"
                  title="复制地址"
                  :aria-label="`复制 ${r.code} 的收货地址`"
                  @click.stop="copyPurchaseCell(r.address, '收货地址')"
                >
                  <FluentIcon name="copy" :size="12" />
                </button>
              </div>
            </td>

            <td v-if="optionalColumns.remark" v-tooltip.top="getRemarkTooltipConfig(r)">
              <div class="pr-copy">
                <span class="pr-text muted">{{ r.remark || '—' }}</span>
                <button
                  v-if="r.remark"
                  type="button"
                  class="pr-copy-btn"
                  title="复制备注"
                  :aria-label="`复制 ${r.code} 的备注说明`"
                  @click.stop="copyPurchaseCell(r.remark, '备注说明')"
                >
                  <FluentIcon name="copy" :size="12" />
                </button>
              </div>
            </td>

            <td v-if="!readonly" class="pr-col-actions">
              <div class="pr-actions">
                <button
                  type="button"
                  class="pr-icon-btn"
                  :title="isRecordEditable(r) ? '编辑记录' : `${recordLockReason(r)}状态下仅可修改收货地址和备注说明`"
                  :aria-label="isRecordEditable(r) ? `编辑 ${r.code} 的调货记录` : `修改 ${r.code} 的收货地址和备注说明（${recordLockReason(r)}）`"
                  @click.stop="emit('edit', r)"
                >
                  <FluentIcon name="edit" :size="14" />
                </button>
                <button
                  type="button"
                  class="pr-icon-btn is-danger"
                  :disabled="!isRecordDeletable(r)"
                  :title="deleteHint(r)"
                  :aria-label="`删除 ${r.code} 的调货记录`"
                  @click.stop="emit('remove', r)"
                >
                  <FluentIcon name="delete" :size="14" />
                </button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <Pagination
      class="pl-pagination"
      :total="total"
      :page="page"
      :page-size="pageSize"
      @change="emit('page', $event)"
      @update:page-size="emit('pageSize', $event)"
    >
      <div class="pl-summary">
        <span class="pl-sum-label">本页合计</span>
        <span class="pl-sum-item">进货数量 <strong class="tnum">{{ formatSignedNumber(totalQty) }}</strong></span>
        <span class="pl-sum-item">小计金额 <strong class="tnum">{{ formatSignedCurrency(totalSub) }}</strong></span>
      </div>
    </Pagination>
  </section>
</template>

<style scoped src="../stock/stock-page.css"></style>
<style scoped src="./purchase-list.css"></style>
<style scoped>
.pr-selected {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 8px;
  border-radius: var(--fui-radius-full);
  background-color: var(--fui-brand);
  color: var(--fui-on-brand);
  font-size: var(--fui-fs-xs);
  font-weight: 500;
}

.pr-count {
  margin-right: 4px;
}

/* 各数据列通过 colgroup 按可见列权重动态分配百分比宽度，min-width 随显示列动态计算 */
.pr-table {
  table-layout: fixed;
  width: 100%;
}

.pr-table thead th,
.pr-table tbody td {
  padding: 0 8px;
}

.pr-table thead th:first-child,
.pr-table tbody td:first-child {
  padding-left: 16px;
  padding-right: 4px;
}

.pr-table thead th:last-child,
.pr-table tbody td:last-child {
  padding-left: 6px;
  padding-right: 12px;
}

.pr-table tbody td {
  white-space: nowrap;
}

.pr-table input[type='checkbox'] {
  width: 14px;
  height: 14px;
  margin: 0;
  vertical-align: middle;
  accent-color: var(--fui-brand);
  cursor: pointer;
}

.pr-col-check {
  width: 38px;
  overflow: visible;
}

.pr-col-actions {
  width: 74px;
  text-align: right;
  overflow: visible;
}

.pr-col-pay-cell {
  overflow: visible;
}

.pr-table .batch {
  max-width: 100%;
  border: none;
  overflow: hidden;
  text-overflow: ellipsis;
}

.pr-table tbody tr.is-selected td {
  background-color: color-mix(in srgb, var(--fui-brand-subtle) 65%, var(--fui-neutral-bg-1));
}

.pr-table tbody tr.is-editing td {
  background-color: var(--fui-brand-subtle);
}

.pr-table tbody tr.is-flash td {
  animation: prRowFlash 1.6s ease;
}

@keyframes prRowFlash {
  0% { background-color: var(--fui-brand-subtle-hover); }
  100% { background-color: transparent; }
}

.pr-mini-ret {
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 4px;
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  line-height: 1;
  flex-shrink: 0;
}

/* 单元格内容 + 悬停柔和复制按钮（绝对定位浮于边缘，平时不占列宽） */
.pr-copy {
  position: relative;
  display: flex;
  align-items: center;
  gap: 4px;
  width: 100%;
  min-width: 0;
}

.pr-copy.is-end {
  justify-content: flex-end;
}

.pr-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pr-copy-btn {
  position: absolute;
  right: 0;
  top: 50%;
  transform: translateY(-50%);
  width: 20px;
  height: 20px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-neutral-bg-2);
  color: var(--fui-text-3);
  cursor: pointer;
  opacity: 0;
  visibility: hidden;
  transition: opacity 100ms ease, background-color 120ms ease, color 120ms ease;
}

.pr-copy.is-end .pr-copy-btn {
  right: auto;
  left: 0;
}

.pr-table tbody tr.is-selected .pr-copy-btn {
  background-color: color-mix(in srgb, var(--fui-brand-subtle) 65%, var(--fui-neutral-bg-1));
}

.pr-table tbody tr.is-editing .pr-copy-btn {
  background-color: var(--fui-brand-subtle);
}

.pr-table tbody tr:hover .pr-copy-btn,
.pr-copy-btn:focus-visible {
  opacity: 1;
  visibility: visible;
}

.pr-copy-btn:hover {
  background-color: var(--fui-neutral-bg-4);
  color: var(--fui-text-1);
}

.pr-copy-btn:focus-visible {
  outline: 1px solid var(--fui-stroke-focus-1);
  outline-offset: -1px;
}

/* 行尾操作按钮：无硬描边，悬停浅灰圆角 */
.pr-actions {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 2px;
}

.pr-icon-btn {
  width: 26px;
  height: 26px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-3);
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}

.pr-icon-btn:hover:not(:disabled),
.pr-icon-btn:focus-visible:not(:disabled) {
  background-color: var(--fui-neutral-bg-3);
  color: var(--fui-brand);
  outline: none;
}

.pr-icon-btn.is-danger:hover:not(:disabled),
.pr-icon-btn.is-danger:focus-visible:not(:disabled) {
  background-color: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
}

.pr-icon-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

/* 字段设置下拉 */
.pr-menu-anchor {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.pr-menu {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  z-index: 40;
  min-width: 160px;
  padding: 4px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background-color: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-flyout);
  text-align: left;
}

.pr-menu-title {
  display: block;
  padding: 6px 8px;
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  color: var(--fui-text-3);
}

.pr-menu-item {
  width: 100%;
  min-height: 28px;
  padding: 6px 8px;
  display: flex;
  align-items: center;
  gap: 8px;
  border: 0;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-1);
  font: inherit;
  font-size: var(--fui-fs-sm);
  text-align: left;
  cursor: pointer;
}

.pr-menu-item:hover {
  background-color: var(--fui-neutral-bg-3);
}

.pr-menu-item input[type='checkbox'] {
  width: 14px;
  height: 14px;
  margin: 0;
  accent-color: var(--fui-brand);
}

@media (prefers-reduced-motion: reduce) {
  .pr-table tbody tr.is-flash td {
    animation: none;
  }
}
</style>
