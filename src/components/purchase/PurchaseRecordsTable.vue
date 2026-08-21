<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import Pagination from '../layout/Pagination.vue'
import FbDrawer from '../frappe/FbDrawer.vue'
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
  formatSignedNumber: (value: number, digits?: number) => string
  purchaseQuantityCopyText: (row: PurchaseRecord) => string
  purchaseNoteCopyText: (row: PurchaseRecord) => string
  copyPurchaseCell: (value: unknown, label: string) => void | Promise<void>
}>()

const detailRecord = ref<PurchaseRecord | null>(null)
const showColumnSettings = ref(false)
const openActionMenuId = ref<number | null>(null)

type OptionalColumn = 'spec' | 'unit' | 'price' | 'address' | 'remark'
const OPTIONAL_COLUMNS_STORAGE_KEY = 'purchase.optionalColumns'

function loadSavedOptionalColumns(): Record<OptionalColumn, boolean> {
  const defaults: Record<OptionalColumn, boolean> = {
    spec: false,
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
  unit: '单位',
  price: '进货单价',
  address: '地址',
  remark: '备注说明',
}

const emit = defineEmits<{
  'update:selected': [value: PurchaseRecord[]]
  rowContextmenu: [row: PurchaseRecord, event: MouseEvent]
  cycleStock: [row: PurchaseRecord]
  cyclePay: [row: PurchaseRecord]
  edit: [row: PurchaseRecord]
  remove: [row: PurchaseRecord]
  page: [value: number]
  pageSize: [value: number]
  filterStock: [value: StockStatus | null]
  filterPay: [value: 0 | 1 | null]
  filterQtyDirection: [value: QtyDirection | null]
  copySelected: []
  refresh: []
}>()

const isAllSelected = computed(() => {
  return props.records.length > 0 && props.selected.length === props.records.length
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

function getPaymentTooltip(r: PurchaseRecord): string {
  const isReturn = r.qty < 0
  if (r.payStatus !== 1) {
    return isReturn ? '待退款 (点击登记退款)' : '待付款 (点击登记付款)'
  }
  const method = r.payMethod ? `${isReturn ? '退款' : '付款'}方式: ${r.payMethod}` : `${isReturn ? '退款' : '付款'}方式: 未记录`
  const amountVal = r.payAmount != null ? r.payAmount : r.subtotal
  const amount = `${isReturn ? '退款' : '付款'}金额: ¥${Number(amountVal).toFixed(2)}`
  const time = `${isReturn ? '退款' : '付款'}时间: ${r.payDate || r.date || '未记录'}`
  return `${method}\n${amount}\n${time}\n(点击可撤销${isReturn ? '退款' : '付款'})`
}
</script>

<template>
  <div class="fb-grid-container">
    <!-- Toolbar with Quick Segment Filters -->
    <div class="fb-grid-toolbar">
      <div class="fb-grid-toolbar-left">
        <strong class="fb-grid-title">进货明细记录</strong>

        <!-- ① 业务类型分段快选块 (移至第一位) -->
        <div class="fb-segment-group" title="快速筛选进货/退货类型">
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
            :class="{ active: filters?.qtyDirection === 'in', 'tone-complete': filters?.qtyDirection === 'in' }"
            @click="emit('filterQtyDirection', 'in')"
          >
            <span style="width: 5px; height: 5px; border-radius: 50%; background: var(--fui-status-success-fg, #0E700E)"></span>
            <span>进货</span>
            <span class="fb-segment-badge">{{ purchaseCount }}</span>
          </button>
          <button
            type="button"
            class="fb-segment-btn"
            :class="{ active: filters?.qtyDirection === 'out', 'tone-danger': filters?.qtyDirection === 'out' }"
            @click="emit('filterQtyDirection', 'out')"
          >
            <span style="width: 5px; height: 5px; border-radius: 50%; background: var(--fui-status-danger-fg, #BC1010)"></span>
            <span>退货</span>
            <span class="fb-segment-badge">{{ returnCount }}</span>
          </button>
        </div>

        <div class="fb-toolbar-divider"></div>

        <!-- ② 入库状态分段快选块 -->
        <div class="fb-segment-group" title="快速筛选入库状态">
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
            :class="{ active: filters?.stockStatus === 1, 'tone-complete': filters?.stockStatus === 1 }"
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
              :class="{ active: filters?.stockStatus === 2, 'tone-processing': filters?.stockStatus === 2 }"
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
              :class="{ active: filters?.stockStatus === 0, 'tone-pending': filters?.stockStatus === 0 }"
              @click="emit('filterStock', 0)"
            >
              <span style="width: 5px; height: 5px; border-radius: 50%; background: var(--fui-text-3, #616161)"></span>
              <span>未入库</span>
              <span class="fb-segment-badge">{{ unstockedCount }}</span>
            </button>
            <button
              type="button"
              class="fb-segment-btn"
              :class="{ active: filters?.stockStatus === 2, 'tone-processing': filters?.stockStatus === 2 }"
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
        <div class="fb-segment-group" :title="filters?.qtyDirection === 'out' ? '快速筛选退款状态' : '快速筛选付款状态'">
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
              :class="{ active: filters?.payStatus === 0, 'tone-attention': filters?.payStatus === 0 }"
              @click="emit('filterPay', 0)"
            >
              <span style="width: 5px; height: 5px; border-radius: 50%; background: var(--fui-status-warning-fg, #835B00)"></span>
              <span>待退款</span>
              <span class="fb-segment-badge">{{ unpaidCount }}</span>
            </button>
            <button
              type="button"
              class="fb-segment-btn"
              :class="{ active: filters?.payStatus === 1, 'tone-complete': filters?.payStatus === 1 }"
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
              :class="{ active: filters?.payStatus === 1, 'tone-complete': filters?.payStatus === 1 }"
              @click="emit('filterPay', 1)"
            >
              <span style="width: 5px; height: 5px; border-radius: 50%; background: var(--fui-status-success-fg, #0E700E)"></span>
              <span>已付款</span>
              <span class="fb-segment-badge">{{ paidCount }}</span>
            </button>
            <button
              type="button"
              class="fb-segment-btn"
              :class="{ active: filters?.payStatus === 0, 'tone-attention': filters?.payStatus === 0 }"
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
          <i class="ti ti-loader animate-spin" aria-hidden="true"></i>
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
            <i class="ti ti-columns-3" aria-hidden="true"></i>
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
        <button
          v-if="selected.length > 0"
          type="button"
          class="fb-btn sm"
          title="复制已选记录 (F3)"
          @click="emit('copySelected')"
        >
          <i class="ti ti-copy"></i> 复制已选
        </button>
        <button
          type="button"
          class="fb-btn sm"
          title="刷新最新数据"
          @click="emit('refresh')"
        >
          <i class="ti ti-refresh"></i> 刷新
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
            <th scope="col" aria-sort="none" style="width: 110px">进货日期</th>
            <th scope="col" aria-sort="none" style="width: 150px">商品编号</th>
            <th scope="col" aria-sort="none" style="min-width: 160px">供货商名称</th>
            <th v-if="optionalColumns.spec" scope="col" aria-sort="none" style="min-width: 140px">规格型号</th>
            <th v-if="optionalColumns.unit" scope="col" aria-sort="none" style="width: 54px; text-align: center">单位</th>
            <th scope="col" aria-sort="none" style="width: 108px; text-align: right">进货数量</th>
            <th v-if="optionalColumns.price" scope="col" aria-sort="none" style="width: 100px; text-align: right">进货单价</th>
            <th scope="col" aria-sort="none" style="width: 128px; text-align: right">小计金额</th>
            <th scope="col" aria-sort="none" style="width: 96px; text-align: center">入库状态</th>
            <th scope="col" aria-sort="none" style="width: 100px; text-align: center">付款状态</th>
            <th v-if="optionalColumns.address" scope="col" aria-sort="none" style="min-width: 120px">地址</th>
            <th v-if="optionalColumns.remark" scope="col" aria-sort="none" style="min-width: 140px">备注说明</th>
            <th scope="col" aria-sort="none" style="width: 112px; text-align: center">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="loading && records.length === 0">
            <td :colspan="tableColumnCount" style="text-align: center; padding: 48px 16px; color: var(--fui-text-disabled)">
              <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px">
                <i class="ti ti-loader animate-spin" style="font-size: 24px; color: var(--fui-brand)"></i>
                <span>正在加载记录...</span>
              </div>
            </td>
          </tr>
          <tr v-else-if="records.length === 0">
            <td :colspan="tableColumnCount" style="text-align: center; padding: 48px 16px; color: var(--fui-text-disabled)">
              <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px">
                <i class="ti ti-inbox" style="font-size: 28px; opacity: 0.5"></i>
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
            <td>
              <div class="copyable-cell">
                <div style="display: flex; align-items: center; gap: 6px; min-width: 0">
                  <strong class="tnum" style="font-weight: 600; color: var(--fui-text-1)">{{ r.code }}</strong>
                </div>
                <button
                  type="button"
                  class="cell-copy-btn"
                  title="复制编号"
                  :aria-label="`复制商品编号 ${r.code}`"
                  @click.stop="copyPurchaseCell(r.code, '商品编号')"
                >
                  <i class="ti ti-copy"></i>
                </button>
              </div>
            </td>

            <!-- Supplier -->
            <td>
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
                  <i class="ti ti-copy"></i>
                </button>
              </div>
            </td>

            <!-- Optional detail fields -->
            <td v-if="optionalColumns.spec">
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
                  <i class="ti ti-copy"></i>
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
                  <i class="ti ti-copy"></i>
                </button>
              </div>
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
                  <i class="ti ti-copy"></i>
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
                  <i class="ti ti-copy"></i>
                </button>
              </div>
            </td>

            <!-- Stock Status (Soft Badge) -->
            <td style="text-align: center">
              <button
                type="button"
                class="fb-status-pill status-action"
                :class="r.qty < 0 ? (r.stockStatus === 1 ? 'complete' : 'processing') : (r.stockStatus === 1 ? 'complete' : (r.stockStatus === 2 ? 'processing' : 'pending'))"
                title="点击直接流转入库状态"
                :aria-label="`${r.code} 当前${getStockLabel(r)}，点击切换入库状态`"
                @click="emit('cycleStock', r)"
              >
                <span class="dot"></span>
                {{ getStockLabel(r) }}
              </button>
            </td>

            <!-- Payment Status (Soft Badge: 1=已付款/已退款 complete, 0=待付款/待退款 attention) -->
            <td style="text-align: center">
              <button
                type="button"
                class="fb-status-pill status-action"
                :class="r.payStatus === 1 ? 'complete' : 'attention'"
                v-tooltip.top="getPaymentTooltip(r)"
                :aria-label="`${r.code} 当前${getPayLabel(r)}，点击${r.payStatus === 1 ? (r.qty < 0 ? '撤销退款' : '撤销付款') : (r.qty < 0 ? '登记退款' : '登记付款')}`"
                @click="emit('cyclePay', r)"
              >
                <span class="dot"></span>
                {{ getPayLabel(r) }}
              </button>
            </td>

            <td v-if="optionalColumns.address" style="color: var(--fui-text-3); max-width: 140px; overflow: hidden; text-overflow: ellipsis" :title="r.address || ''">
              {{ r.address || '—' }}
            </td>
            <td v-if="optionalColumns.remark" style="color: var(--fui-text-disabled); max-width: 140px; overflow: hidden; text-overflow: ellipsis" :title="r.remark || ''">
              {{ r.remark || '—' }}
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
                  <i class="ti ti-eye"></i>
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
                  <i class="ti ti-dots"></i>
                </button>
                <div v-if="openActionMenuId === r.id" class="purchase-action-menu" role="menu" :aria-label="`${r.code} 的操作`" @click.stop>
                  <button
                    v-if="isRecordEditable(r)"
                    type="button"
                    role="menuitem"
                    @click="editRow(r)"
                  >
                    <i class="ti ti-pencil" aria-hidden="true"></i>
                    编辑
                  </button>
                  <button
                    v-else
                    type="button"
                    role="menuitem"
                    disabled
                    :title="`${recordLockReason(r)}状态下不可直接编辑`"
                  >
                    <i class="ti ti-lock" aria-hidden="true"></i>
                    {{ recordLockReason(r) }}不可编辑
                  </button>
                  <button type="button" role="menuitem" class="danger" @click="removeRow(r)">
                    <i class="ti ti-trash" aria-hidden="true"></i>
                    删除
                  </button>
                </div>
              </div>
            </td>
          </tr>
        </tbody>

      </table>
    </div>

    <FbDrawer
      :visible="detailRecord !== null"
      :title="detailRecord ? '进货记录详情' : ''"
      :subtitle="detailRecord?.code || ''"
      width="560px"
      @update:visible="value => { if (!value) closeDetails() }"
    >
      <template v-if="detailRecord">
        <section class="purchase-detail-section" aria-labelledby="purchase-detail-basic">
          <h4 id="purchase-detail-basic">基本信息</h4>
          <dl class="purchase-detail-grid">
            <div><dt>进货日期</dt><dd class="tnum">{{ detailRecord.date || '—' }}</dd></div>
            <div><dt>商品编号</dt><dd class="tnum">{{ detailRecord.code || '—' }}</dd></div>
            <div><dt>供货商</dt><dd>{{ detailRecord.supplierName || '—' }}</dd></div>
            <div><dt>规格型号</dt><dd>{{ formatSpecDisplay(detailRecord.spec, detailRecord.specUnit) || '—' }}</dd></div>
            <div><dt>单位</dt><dd>{{ detailRecord.unit || '—' }}</dd></div>
            <div><dt>地址</dt><dd>{{ detailRecord.address || '—' }}</dd></div>
          </dl>
        </section>

        <section class="purchase-detail-section" aria-labelledby="purchase-detail-amount">
          <h4 id="purchase-detail-amount">金额与状态</h4>
          <dl class="purchase-detail-grid">
            <div><dt>进货数量</dt><dd class="tnum">{{ formatSignedNumber(detailRecord.qty) }}</dd></div>
            <div><dt>进货单价</dt><dd class="tnum">¥{{ Number(detailRecord.price).toFixed(2) }}</dd></div>
            <div><dt>小计金额</dt><dd class="tnum purchase-detail-amount">{{ formatSignedCurrency(detailRecord.subtotal) }}</dd></div>
            <div><dt>入库状态</dt><dd>{{ getStockLabel(detailRecord) }}</dd></div>
            <div><dt>{{ detailRecord.qty < 0 ? '退款状态' : '付款状态' }}</dt><dd>{{ getPayLabel(detailRecord) }}</dd></div>
            <div><dt>{{ detailRecord.qty < 0 ? '退款金额' : '付款金额' }}</dt><dd class="tnum">{{ detailRecord.payAmount == null ? '—' : formatSignedCurrency(detailRecord.payAmount) }}</dd></div>
            <div><dt>{{ detailRecord.qty < 0 ? '退款方式' : '付款方式' }}</dt><dd>{{ detailRecord.payMethod || '—' }}</dd></div>
            <div><dt>{{ detailRecord.qty < 0 ? '退款日期' : '付款日期' }}</dt><dd class="tnum">{{ detailRecord.payDate || '—' }}</dd></div>
          </dl>
        </section>

        <section class="purchase-detail-section" aria-labelledby="purchase-detail-note">
          <h4 id="purchase-detail-note">备注说明</h4>
          <p class="purchase-detail-note">{{ detailRecord.remark || '—' }}</p>
        </section>
      </template>

      <template #footer>
        <button type="button" class="fb-btn" @click="closeDetails">关闭</button>
        <button
          v-if="detailRecord && isRecordEditable(detailRecord)"
          type="button"
          class="fb-btn primary"
          @click="emit('edit', detailRecord); closeDetails()"
        >
          <i class="ti ti-pencil" aria-hidden="true"></i>
          编辑记录
        </button>
      </template>
    </FbDrawer>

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
          <span class="summary-title"><i class="ti ti-calculator"></i> 本页合计</span>
          <span class="summary-divider">/</span>
          <span>进货数量 <strong class="summary-val">{{ formatSignedNumber(totalQty) }}</strong></span>
          <span class="summary-divider">·</span>
          <span>小计金额 <strong class="summary-val" style="color: var(--fui-text-1)">{{ formatSignedCurrency(totalSub) }}</strong></span>
        </div>
      </template>
    </Pagination>
  </div>
</template>

