<script setup lang="ts">
/**
 * 调货记录列表（列表页模板 .sk-card / .sk-table，2026-10-15）。
 * 进货 / 退货、入库状态、付款状态的快选挪进了过滤栏的「添加筛选」，这里只管表格本身：
 * 勾选、悬停复制、可选列、行尾「查看 / ···」、付款胶囊（点开登记付款浮层）。
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import Button from 'primevue/button'
import Pagination from '../layout/Pagination.vue'
import PurchaseDetailDrawer from './PurchaseDetailDrawer.vue'
import PurchasePaymentStatus from './PurchasePaymentStatus.vue'
import {
  formatPurchaseInboundStatus,
  formatPurchasePayStatus,
  isPurchaseRecordReceived,
  isPurchaseRecordDeletable as isRecordDeletable,
  isPurchaseRecordEditable as isRecordEditable,
  purchaseRecordLockReason as recordLockReason,
  supplierTypeLabel,
  supplierTypeClass,
  formatSignedCurrency,
} from '../../domain/purchasePresentation'
import type { PurchaseRecord } from '../../types'
import type { ConversionDisplay, ConvertibleRow } from '../../domain/specConversion'
import { useColorLabel } from '../../composables/useColorLabel'

const { colorLabel } = useColorLabel()

const props = defineProps<{
  records: PurchaseRecord[]
  selected: PurchaseRecord[]
  loading: boolean
  total: number
  page: number
  pageSize: number
  totalQty: number
  totalSub: number
  formatSpecDisplay: (spec: string, specUnit?: string | null) => string
  /** 阶段 4a：只读换算展示。返回 null 表示这一行算不出来，直接不显示 */
  describeConversion: (row: ConvertibleRow) => ConversionDisplay | null
  formatSignedNumber: (value: number, digits?: number) => string
  copyPurchaseCell: (value: unknown, label: string) => void | Promise<void>
  /** 只有「查看进货管理」权限：付款状态只显示不能点，没有编辑 / 删除菜单 */
  readonly?: boolean
  /** 付款状态独立授权，不影响普通编辑、删除。 */
  paymentReadonly?: boolean
}>()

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
 * 入库状态只有两个（2026-10-14 用户定）：**待审核 / 已入库**（退货行说「已退货」），按审核状态判断，
 * 见 formatPurchaseInboundStatus。进销存上线前的历史记录（9）算已入库，原来的「未入库 / 已打单」不再区分；
 * 也不能再手工点着切换——入库只有审核过账一条路。
 */
function inboundHint(r: PurchaseRecord) {
  if (r.submitStatus === 9) return '进销存上线前的历史记录'
  if (isPurchaseRecordReceived(r)) {
    return r.qty < 0
      ? '已过账，库存已扣减。数量、编号、色号、供应商不能再改，也不能删除'
      : '已过账，库存已增加。数量、编号、色号、供应商不能再改，也不能删除'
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
    r.colorCode ? ttRow('色号 (批次)', colorLabel(r.colorCode), true) : '',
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
  <section class="sk-card" aria-label="调货记录列表">
    <header class="sk-card-head">
      <div>
        <h2 class="sk-card-title">
          调货记录
          <span v-if="selected.length > 0" class="pr-selected">已选 {{ selected.length }} 项</span>
        </h2>
        <p class="sk-card-sub">悬停单元格可复制数据<span v-if="!readonly && !paymentReadonly"> · 点付款状态登记付款</span> · 选中某行右键可以导出数据</p>
      </div>
      <div class="pl-head-tools">
        <span v-if="loading && records.length > 0" class="sk-count" role="status" aria-live="polite">
          <FluentIcon name="sync" :size="13" class="spin" aria-hidden="true" /> 正在刷新
        </span>
        <span class="sk-count">共 <strong>{{ total }}</strong> 笔</span>
        <Button v-if="selected.length > 0" size="small" severity="secondary" text title="复制已选记录 (F3)" @click="emit('copySelected')">
          <FluentIcon name="copy" :size="14" />
          <span>复制已选</span>
        </Button>
        <div class="pr-menu-anchor" @click.stop>
          <Button
            size="small" severity="secondary" text title="设置列表字段"
            aria-haspopup="menu" :aria-expanded="showColumnSettings" aria-label="设置列表字段"
            @click="showColumnSettings = !showColumnSettings; openActionMenuId = null"
          >
            <FluentIcon name="grid" :size="14" aria-hidden="true" />
            <span>字段</span>
          </Button>
          <div v-if="showColumnSettings" class="pr-menu" role="menu" aria-label="列表字段设置">
            <span class="pr-menu-title">显示字段</span>
            <label v-for="column in (['spec', 'unit', 'price', 'address', 'remark'] as OptionalColumn[])" :key="column" class="pr-menu-item">
              <input v-model="optionalColumns[column]" type="checkbox" />
              <span>{{ optionalColumnLabels[column] }}</span>
            </label>
          </div>
        </div>
        <Button size="small" severity="secondary" text title="刷新最新数据" @click="emit('refresh')">
          <FluentIcon name="sync" :size="14" />
          <span>刷新</span>
        </Button>
      </div>
    </header>

    <div class="sk-scroll" tabindex="0" role="region" aria-label="进货明细记录表格">
      <div v-if="loading && records.length === 0" class="sk-empty">
        <FluentIcon name="sync" :size="24" class="spin" />
        <span>正在加载记录…</span>
      </div>
      <div v-else-if="records.length === 0" class="sk-empty">
        <FluentIcon name="box" :size="32" />
        <strong>暂无匹配的调货记录</strong>
        <span>换个筛选条件，或在上面录入一条新的进货</span>
      </div>

      <table v-else class="sk-table pr-table" aria-label="进货明细记录">
        <thead>
          <tr>
            <th scope="col" class="ctr pr-col-check">
              <input
                type="checkbox"
                :checked="isAllSelected"
                aria-label="选择本页全部进货记录"
                @change="toggleSelectAll"
              />
            </th>
            <th scope="col" class="pr-col-date">调货日期</th>
            <th scope="col" class="pr-col-code">商品编号</th>
            <th scope="col" class="pr-col-supplier">供货商</th>
            <th v-if="optionalColumns.spec" scope="col" class="pr-col-wide">规格</th>
            <th v-if="optionalColumns.colorCode" scope="col" class="pr-col-color" title="色号（批次号）：同一编号色号不同会有色差">色号</th>
            <th v-if="optionalColumns.unit" scope="col" class="ctr pr-col-unit">单位</th>
            <th scope="col" class="num pr-col-qty">进货数量</th>
            <th v-if="optionalColumns.price" scope="col" class="num pr-col-price">进货单价</th>
            <th scope="col" class="num pr-col-sub">小计金额</th>
            <th scope="col" class="ctr pr-col-status">入库状态</th>
            <th scope="col" class="ctr pr-col-status">付款状态</th>
            <th v-if="optionalColumns.address" scope="col" class="pr-col-wide">地址</th>
            <th v-if="optionalColumns.remark" scope="col" class="pr-col-wide">备注说明</th>
            <th scope="col" class="ctr pr-col-actions">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="r in records"
            :key="r.id"
            :class="{ 'is-selected': isRowSelected(r), 'is-return': r.qty < 0 }"
            @contextmenu.prevent="emit('rowContextmenu', r, $event)"
          >
            <td class="ctr">
              <input
                type="checkbox"
                :checked="isRowSelected(r)"
                :aria-label="`选择 ${r.code} 的进货记录`"
                @change="toggleRowSelect(r)"
              />
            </td>

            <td class="tnum muted">{{ r.date }}</td>

            <td v-tooltip.top="getCodeTooltipConfig(r)">
              <div class="pr-copy">
                <strong class="pr-text tnum strong">{{ r.code }}</strong>
                <button type="button" class="pr-copy-btn" title="复制编号" :aria-label="`复制商品编号 ${r.code}`" @click.stop="copyPurchaseCell(r.code, '商品编号')">
                  <FluentIcon name="copy" :size="12" />
                </button>
              </div>
            </td>

            <td v-tooltip.top="getSupplierTooltipConfig(r)">
              <div class="pr-copy">
                <span class="pl-supplier">
                  <span v-if="r.supplierType" class="supplier-kind" :class="supplierTypeClass(r.supplierType)">
                    {{ supplierTypeLabel(r.supplierType) }}
                  </span>
                  <span class="pl-supplier-name">{{ r.supplierName }}</span>
                </span>
                <button type="button" class="pr-copy-btn" title="复制供货商" :aria-label="`复制供货商 ${r.supplierName}`" @click.stop="copyPurchaseCell(r.supplierName, '供货商')">
                  <FluentIcon name="copy" :size="12" />
                </button>
              </div>
            </td>

            <td v-if="optionalColumns.spec" :title="formatSpecDisplay(r.spec, r.specUnit) || ''">
              <div class="pr-copy">
                <span class="pr-text muted">{{ formatSpecDisplay(r.spec, r.specUnit) || '—' }}</span>
                <button
                  v-if="r.spec" type="button" class="pr-copy-btn" title="复制规格" :aria-label="`复制 ${r.code} 的规格`"
                  @click.stop="copyPurchaseCell(formatSpecDisplay(r.spec, r.specUnit), '规格')"
                >
                  <FluentIcon name="copy" :size="12" />
                </button>
              </div>
            </td>
            <!-- 色号（批次号）：没录的显示占位符，不留空白——空着分不清「没色号」和「漏录了」 -->
            <td v-if="optionalColumns.colorCode" :title="colorLabel(r.colorCode)">
              <div class="pr-copy">
                <span class="pr-text tnum" :class="{ 'pr-placeholder': !r.colorCode }">{{ colorLabel(r.colorCode) || '—' }}</span>
                <button
                  v-if="r.colorCode" type="button" class="pr-copy-btn" title="复制色号" :aria-label="`复制 ${r.code} 的色号`"
                  @click.stop="copyPurchaseCell(colorLabel(r.colorCode), '色号')"
                >
                  <FluentIcon name="copy" :size="12" />
                </button>
              </div>
            </td>
            <td v-if="optionalColumns.unit" class="ctr muted">{{ r.unit || '—' }}</td>

            <td class="num pr-qty" :class="{ 'is-danger': r.qty < 0 }">
              <div class="pr-copy is-end">
                <span>{{ formatSignedNumber(r.qty) }}</span>
                <button type="button" class="pr-copy-btn" title="复制数量" :aria-label="`复制 ${r.code} 的进货数量`" @click.stop="copyPurchaseCell(r.qty, '进货数量')">
                  <FluentIcon name="copy" :size="12" />
                </button>
              </div>
            </td>

            <td v-if="optionalColumns.price" class="num">
              <div class="pr-copy is-end">
                <span>¥{{ Number(r.price).toFixed(2) }}</span>
                <button type="button" class="pr-copy-btn" title="复制单价" :aria-label="`复制 ${r.code} 的进货单价`" @click.stop="copyPurchaseCell(r.price, '进货单价')">
                  <FluentIcon name="copy" :size="12" />
                </button>
              </div>
            </td>

            <td class="num strong" :class="{ 'is-danger': r.qty < 0 }">
              <div class="pr-copy is-end">
                <span>{{ formatSignedCurrency(r.subtotal) }}</span>
                <button type="button" class="pr-copy-btn" title="复制小计" :aria-label="`复制 ${r.code} 的小计金额`" @click.stop="copyPurchaseCell(r.subtotal, '小计金额')">
                  <FluentIcon name="copy" :size="12" />
                </button>
              </div>
            </td>

            <!-- 入库状态：只有待审核 / 已入库（退货叫已退货），只看不点——入库只有审核过账一条路 -->
            <td class="ctr">
              <span class="pill" :class="isPurchaseRecordReceived(r) ? 'pill--done' : 'pill--info'" :title="inboundHint(r)">
                {{ formatPurchaseInboundStatus(r) }}
              </span>
            </td>

            <!-- 付款状态：点开登记付款浮层；已付款的点了是撤销确认 -->
            <td class="ctr">
              <PurchasePaymentStatus :payable="r.subtotal" :paid="r.payAmount" :recorded="r.payStatus === 1" :refund="r.qty < 0">
                <span
                  v-if="readonly || paymentReadonly" class="pill" :class="r.payStatus === 1 ? 'pill--done' : 'pill--pending'"
                  v-tooltip.top="getPaymentTooltipConfig(r)"
                >{{ getPayLabel(r) }}</span>
                <button
                  v-else
                  type="button"
                  class="pill pr-pay-btn"
                  :class="r.payStatus === 1 ? 'pill--done' : 'pill--pending'"
                  v-tooltip.top="getPaymentTooltipConfig(r)"
                  @click.stop="emit('cyclePay', r, $event)"
                >{{ getPayLabel(r) }}</button>
              </PurchasePaymentStatus>
            </td>

            <td v-if="optionalColumns.address" v-tooltip.top="getAddressTooltipConfig(r)">
              <div class="pr-copy">
                <span class="pr-text muted">{{ r.address || '—' }}</span>
                <button
                  v-if="r.address" type="button" class="pr-copy-btn" title="复制地址" :aria-label="`复制 ${r.code} 的送货地址`"
                  @click.stop="copyPurchaseCell(r.address, '送货地址')"
                >
                  <FluentIcon name="copy" :size="12" />
                </button>
              </div>
            </td>
            <td v-if="optionalColumns.remark" v-tooltip.top="getRemarkTooltipConfig(r)">
              <div class="pr-copy">
                <span class="pr-text muted">{{ r.remark || '—' }}</span>
                <button
                  v-if="r.remark" type="button" class="pr-copy-btn" title="复制备注" :aria-label="`复制 ${r.code} 的备注信息`"
                  @click.stop="copyPurchaseCell(r.remark, '备注信息')"
                >
                  <FluentIcon name="copy" :size="12" />
                </button>
              </div>
            </td>

            <td class="ctr">
              <div class="pr-menu-anchor pr-actions">
                <button type="button" class="pr-icon-btn" title="查看详情" :aria-label="`查看 ${r.code} 的进货详情`" @click.stop="openDetails(r)">
                  <FluentIcon name="eye" :size="14" />
                </button>
                <button
                  v-if="!readonly"
                  type="button" class="pr-icon-btn" title="更多操作"
                  aria-haspopup="menu" :aria-expanded="openActionMenuId === r.id" :aria-label="`打开 ${r.code} 的更多操作`"
                  @click.stop="toggleActionMenu(r)"
                >
                  <FluentIcon name="more-horizontal" :size="14" />
                </button>
                <div v-if="openActionMenuId === r.id" class="pr-menu" role="menu" :aria-label="`${r.code} 的操作`" @click.stop>
                  <button v-if="isRecordEditable(r)" type="button" role="menuitem" class="pr-menu-item" @click="editRow(r)">
                    <FluentIcon name="edit" :size="14" aria-hidden="true" />
                    编辑
                  </button>
                  <button
                    v-else type="button" role="menuitem" class="pr-menu-item" disabled
                    :title="`${recordLockReason(r)}状态下不可直接编辑`"
                  >
                    <FluentIcon name="lock" :size="14" aria-hidden="true" />
                    {{ recordLockReason(r) }}不可编辑
                  </button>
                  <button v-if="isRecordDeletable(r)" type="button" role="menuitem" class="pr-menu-item is-danger" @click="removeRow(r)">
                    <FluentIcon name="delete" :size="14" aria-hidden="true" />
                    删除
                  </button>
                  <!-- 已入库的不能删：库存已经按它记过账了。留一个禁用项说明原因，
                       而不是让「删除」凭空消失——那样用户只会以为菜单坏了 -->
                  <button
                    v-else type="button" role="menuitem" class="pr-menu-item" disabled
                    title="已入库的记录不能删除，库存已经按它记过账了。如需更正请到「采购入库 › 已入库」走采购退货或红冲"
                  >
                    <FluentIcon name="lock" :size="14" aria-hidden="true" />
                    已入库不可删除
                  </button>
                </div>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <PurchaseDetailDrawer
      :visible="detailRecord !== null"
      :record="detailRecord"
      :format-spec-display="formatSpecDisplay"
      :describe-conversion="describeConversion"
      :format-signed-number="formatSignedNumber"
      :copy-purchase-cell="copyPurchaseCell"
      @update:visible="value => { if (!value) closeDetails() }"
      @close="closeDetails"
    />

    <Pagination
      :total="total"
      :page="page"
      :page-size="pageSize"
      @change="emit('page', $event)"
      @update:page-size="emit('pageSize', $event)"
    >
      <span class="pl-summary">
        <FluentIcon name="calculator" :size="14" /> 本页合计
        · 进货数量 <strong class="tnum">{{ formatSignedNumber(totalQty) }}</strong>
        · 小计金额 <strong class="tnum">{{ formatSignedCurrency(totalSub) }}</strong>
      </span>
    </Pagination>
  </section>
</template>

<style scoped src="../stock/stock-page.css"></style>
<style scoped src="./purchase-list.css"></style>
<style scoped>
.pr-selected {
  padding: 0 8px; border-radius: var(--fui-radius-full);
  background: var(--fui-brand-subtle); color: var(--fui-brand);
  font-size: var(--fui-fs-xs); font-weight: 600; line-height: 20px;
}

.pr-table { min-width: 1080px; }
/* 28px 操作按钮 + 上下各 8px 留白 + 边框，与采购单统一行高 */
.pr-table tbody td { height: 45px; white-space: nowrap; }
.pr-table input[type="checkbox"] { width: 14px; height: 14px; margin: 0; accent-color: var(--fui-brand); cursor: pointer; }
.pr-col-check { width: 40px; }
.pr-col-date { width: 108px; }
.pr-col-code { width: 150px; }
.pr-col-supplier { min-width: 160px; }
.pr-col-color { width: 92px; }
.pr-col-unit { width: 56px; }
.pr-col-qty { width: 112px; }
.pr-col-price { width: 100px; }
.pr-col-sub { width: 128px; }
.pr-col-status { width: 96px; }
.pr-col-wide { min-width: 140px; }
.pr-col-actions { width: 96px; }

.pr-table tbody tr.is-return td { background-color: var(--fui-danger-bg); }
.pr-table tbody tr.is-selected td { background-color: var(--fui-brand-subtle); }

/* 单元格内容 + 悬停才出现的复制按钮 */
.pr-copy { display: inline-flex; align-items: center; gap: 4px; max-width: 100%; min-width: 0; vertical-align: middle; }
.pr-copy.is-end { display: flex; justify-content: flex-end; width: 100%; }
.pr-text { min-width: 0; max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pr-placeholder { color: var(--fui-text-disabled); }
.pr-copy-btn {
  flex-shrink: 0; width: 20px; height: 20px; padding: 0;
  display: inline-flex; align-items: center; justify-content: center;
  border: 1px solid var(--fui-stroke-1); border-radius: var(--fui-radius-sm);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-3); cursor: pointer;
  opacity: 0; visibility: hidden;
  transition: opacity 100ms ease, background-color 100ms ease, color 100ms ease;
}
.pr-table td:hover .pr-copy-btn,
.pr-copy-btn:focus-visible { opacity: 1; visibility: visible; }
.pr-copy-btn:hover { background: var(--fui-neutral-hover); border-color: var(--fui-text-3); color: var(--fui-text-1); }
.pr-copy-btn:focus-visible { outline: 1px solid var(--fui-stroke-focus-1); outline-offset: -1px; }

.pr-qty { font-weight: 500; }
/* 数量下面一行「≈ N 箱」：只读换算，除不尽标警告色 */

.pr-pay-btn { cursor: pointer; font-family: inherit; }
.pr-pay-btn:hover { border-color: currentColor; }
.pr-pay-btn:focus-visible { outline: 1px solid var(--fui-stroke-focus-1); outline-offset: 1px; }

/* 行尾「查看 / ···」：平时不带边框，悬停、聚焦、菜单展开时才露出品牌色边框 */
.pr-actions { justify-content: center; gap: 4px; }
.pr-icon-btn {
  width: 28px; height: 28px; padding: 0;
  display: inline-flex; align-items: center; justify-content: center;
  border: 1px solid transparent; border-radius: var(--fui-radius-md);
  background: transparent; color: var(--fui-text-2); cursor: pointer;
}
.pr-icon-btn:hover,
.pr-icon-btn:focus-visible,
.pr-icon-btn[aria-expanded='true'] { border-color: var(--fui-brand); color: var(--fui-brand); outline: none; }

/* 字段设置 / 行操作的下拉菜单 */
.pr-menu-anchor { position: relative; display: inline-flex; align-items: center; }
.pr-menu {
  position: absolute; top: calc(100% + 4px); right: 0; z-index: 40;
  min-width: 140px; padding: 4px;
  border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1); box-shadow: var(--fui-shadow-flyout);
  text-align: left;
}
.pr-menu-title { display: block; padding: 4px 8px; font-size: var(--fui-fs-xs); font-weight: 600; color: var(--fui-text-3); }
.pr-menu-item {
  width: 100%; min-height: 28px; padding: 4px 8px;
  display: flex; align-items: center; gap: 6px;
  border: 0; border-radius: var(--fui-radius-md); background: transparent;
  color: var(--fui-text-1); font: inherit; font-size: var(--fui-fs-sm); text-align: left; cursor: pointer;
}
.pr-menu-item:hover:not(:disabled) { background: var(--fui-neutral-hover); }
.pr-menu-item:focus-visible { outline: 1px solid var(--fui-stroke-focus-1); outline-offset: -1px; }
.pr-menu-item.is-danger { color: var(--fui-danger-fg); }
.pr-menu-item:disabled { color: var(--fui-text-disabled); cursor: not-allowed; }
</style>
