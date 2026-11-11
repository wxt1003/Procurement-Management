<script setup lang="ts">
/**
 * 针式打印四联（241 × 93 mm）的版式：按排版（src/domain/dotMatrixLayout.ts）和单据画出每一页。
 * 原型 prototypes/print-dotmatrix.html（demo v2）。
 *
 * · 全部用内联样式、mm 单位，不引任何样式表和颜色值——打印 / 导出 JPG 时取 outerHTML 交给
 *   Electron 的隐藏窗口，那边是一份独立的页面（见 dotMatrixDocumentHtml），墨色默认黑、纸默认白。
 * · mode = print：输出用，按分页画所有页，带打印偏移。
 *   mode = design：排版页用，只画一页（最后一页的样子，明细全部放进来），不带偏移，字段可点选拖动。
 * · 续页抬头「简化」：「末页」字段只在最后一页打，续页只打一行续页抬头 + 表格 + 页码 + 联次；
 *   「完整」：每页都打全部字段（含页尾）。
 */
import { computed, nextTick, onMounted, onUpdated, ref, type CSSProperties } from 'vue'
import {
  DOT_MATRIX_CONT_HEADER,
  dotMatrixElementOnPage,
  dotMatrixElementLabel,
  dotMatrixFontCss,
  dotMatrixHasContHeader,
  dotMatrixPageGeometry,
  paginateDotMatrix,
  type DotMatrixElement,
  type DotMatrixFieldId,
  type DotMatrixKind,
  type DotMatrixLayout,
  type DotMatrixPage,
} from '../../domain/dotMatrixLayout'
import { paymentLabel } from '../../domain/salesPresentation'
import { useColorLabel } from '../../composables/useColorLabel'
import { formatMoney, rmbUpper } from '../../utils/money'
import type { QuoteCompanyInfo, SalesOrderItem } from '../../types'
import type { SalesPrintData } from '../../domain/salesPrintData'

const props = withDefaults(defineProps<{
  layout: DotMatrixLayout
  kind: DotMatrixKind
  order: SalesPrintData
  company: QuoteCompanyInfo
  mode?: 'print' | 'design'
  /** Manual printing must not load colour names from stock settings. */
  manual?: boolean
  /** design：选中的字段 */
  selected?: DotMatrixFieldId | ''
}>(), { mode: 'print', selected: '' })

const emit = defineEmits<{
  pick: [id: DotMatrixFieldId, event: PointerEvent]
  /** design：哪些字段的内容超出了自己的框（会被截掉）；明细表是有单元格放不下 */
  overflow: [ids: DotMatrixFieldId[]]
}>()

const colorLabel = props.manual ? (code: string) => code : useColorLabel().colorLabel
const root = ref<HTMLElement | null>(null)

const items = computed<SalesOrderItem[]>(() => props.order.items ?? [])
/**
 * 明细表的行：商品在前，单据费用（运费、优惠、定金抵扣……）接在后面各占一行，
 * 名称印在编号列（编号列隐藏了就印规格列）、金额印在金额列，明细金额加起来正好是「金额合计」
 */
type SheetRow = { key: string; item: SalesOrderItem | null; feeName: string; feeCents: number }
const rows = computed<SheetRow[]>(() => [
  ...items.value.map(item => ({ key: `item-${item.id}`, item, feeName: '', feeCents: 0 })),
  ...(props.order.fees ?? []).map((fee, i) => ({ key: `fee-${i}`, item: null, feeName: fee.name, feeCents: fee.amountCents })),
])
/** 定金抵扣金额（正数，分）：单据上 depositId 非空的那几行负数费用 */
const depositCents = computed(() => -(props.order.fees ?? [])
  .filter(fee => fee.depositId)
  .reduce((sum, fee) => sum + fee.amountCents, 0))
const isReturn = computed(() => props.kind === 'return')
const title = computed(() => (isReturn.value ? '销售退货单' : '销售出库单'))
const customer = computed(() => (props.order.isWalkIn
  ? `散客${props.order.recipient ? ` ${props.order.recipient}` : ''}`
  : props.order.customerName))

const pages = computed<DotMatrixPage[]>(() => {
  if (props.mode === 'design') {
    const geometry = dotMatrixPageGeometry(props.layout, 0, true)
    // 填了每页行数：画布只放这么多行（不够的补空行，见 padCount），一眼看出表格画到哪、压没压住下面
    const end = props.layout.rowsPerPage > 0 ? Math.min(rows.value.length, geometry.capacity) : rows.value.length
    return [{ ...geometry, start: 0, end, last: true }]
  }
  return paginateDotMatrix(props.layout, rows.value.length)
})

const money = (cents: number) => formatMoney(cents / 100)
const qtyText = (qty: number) => String(Math.round(qty * 10000) / 10000)

const totalQty = computed(() => {
  const qty = qtyText(items.value.reduce((sum, item) => sum + item.qty, 0))
  const units = new Set(items.value.map(item => item.unit).filter(Boolean))
  return units.size === 1 ? `${qty} ${[...units][0]}` : qty
})
const payText = computed(() => {
  const methods = props.order.paymentMethods?.length ? props.order.paymentMethods : [props.order.paymentMethod]
  if (!props.order.paymentMethod) return isReturn.value ? '未退款' : '未付款'
  return `${isReturn.value ? '已退款' : '已付款'} · ${paymentLabel(methods)}`
})

function fieldValue(element: DotMatrixElement, pageIndex: number): string {
  const order = props.order
  switch (element.id) {
    case 'company': return props.company.name
    case 'contact': return [props.company.address, props.company.contact].filter(Boolean).join('　')
    case 'title': return title.value
    case 'no': return order.orderNo
    case 'date': return order.date
    case 'customer': return customer.value
    case 'recipient': return order.recipient
    case 'phone': return order.recipientPhone
    case 'address': return order.address
    case 'reason': return order.reason
    case 'sources': return (order.returnSourceNos ?? []).join('、')
    case 'totalQty': return totalQty.value
    // 金额合计不扣定金抵扣（2026-10-27 用户定）：这单实际卖了多少；扣过定金的应收看「货款合计」
    case 'total': return `¥${money(order.totalCents + depositCents.value)}`
    // 费用印进了明细表，货款合计跟着算上费用（含定金抵扣），等于明细金额之和
    case 'goodsTotal': return `¥${money(order.totalCents)}`
    case 'upper': return rmbUpper(order.totalCents)
    case 'pay': return payText.value
    // 只印用户填的单据备注；费用在明细表里
    case 'remark': return order.remark
    case 'notes': case 'copies': return element.text
    // 口号默认是空的：排版画布上给个提示，不然框是空的找不到；打印时空着就不打
    case 'slogan': return element.text || (props.mode === 'design' ? '（口号，在右侧「文字」里填写）' : '')
    case 'maker': return order.createdByName
    case 'page': {
      const page = pages.value[pageIndex]
      return `第 ${pageIndex + 1} / ${pages.value.length} 页${page.last ? '' : ' · 下页续'}`
    }
    default: return ''
  }
}

/** 签字栏：后面拉一条下划线给人手写 */
const UNDERLINED: DotMatrixFieldId[] = ['driver', 'sign']

/** 费用行的名称印在哪一列：编号列，编号列隐藏了就印规格列 */
const feeNameKey = computed(() => (columns.value.some(column => column.key === 'code') ? 'code' : 'spec'))

function cellText(key: string, row: SheetRow, index: number) {
  const item = row.item
  if (!item) {
    if (key === 'idx') return String(index + 1)
    if (key === feeNameKey.value) return row.feeName
    if (key === 'amount') return money(row.feeCents)
    return ''
  }
  switch (key) {
    case 'idx': return String(index + 1)
    case 'code': return item.code
    case 'spec': return item.spec
    case 'color': return colorLabel(item.colorCode)
    // 过账后打实际配货位置（可能分几处），草稿打选的库位
    case 'location': return item.pickedLocation || item.location
    case 'unit': return item.unit
    case 'qty': return qtyText(item.qty)
    case 'price': return money(item.priceCents)
    case 'amount': return money(item.amountCents)
    case 'remark': return item.remark
    default: return ''
  }
}
const ALIGN: Record<string, CSSProperties['textAlign']> = { idx: 'center', color: 'center', location: 'center', unit: 'center', qty: 'right', price: 'right', amount: 'right' }

const columns = computed(() => props.layout.columns.filter(column => column.visible))
const offsetX = computed(() => (props.mode === 'print' ? props.layout.offsetX : 0))
const offsetY = computed(() => (props.mode === 'print' ? props.layout.offsetY : 0))

function pageStyle(): CSSProperties {
  return {
    position: 'relative', width: `${props.layout.pageWidth}mm`, height: `${props.layout.pageHeight}mm`,
    // 字体按排版选的（默认微软雅黑：宋体在针式打印机上细笔画会断）
    overflow: 'hidden', boxSizing: 'border-box', fontFamily: dotMatrixFontCss(props.layout.fontFamily),
    breakAfter: 'page', pageBreakAfter: 'always',
  }
}

function boxStyle(x: number, y: number, w: number, h: number): CSSProperties {
  return { position: 'absolute', left: `${x + offsetX.value}mm`, top: `${y + offsetY.value}mm`, width: `${w}mm`, height: `${h}mm` }
}

function elementStyle(element: DotMatrixElement): CSSProperties {
  const vertical = element.id === 'copies'
  const multi = element.id === 'notes'
  return {
    ...boxStyle(element.x, element.y, element.w, element.h),
    fontSize: `${element.fontSize}pt`,
    fontWeight: element.bold ? '700' : '400',
    display: 'flex',
    alignItems: vertical || multi ? 'flex-start' : 'center',
    justifyContent: element.align === 'center' ? 'center' : element.align === 'right' ? 'flex-end' : 'flex-start',
    whiteSpace: vertical || multi ? 'normal' : 'nowrap',
    writingMode: vertical ? 'vertical-rl' : 'horizontal-tb',
    overflow: 'hidden',
    lineHeight: '1.2',
    cursor: props.mode === 'design' ? 'move' : 'default',
    outline: props.mode === 'design' && props.selected === element.id ? '1px solid var(--fui-brand)' : 'none',
    outlineOffset: '-1px',
  }
}

function tableBoxStyle(page: DotMatrixPage, element: DotMatrixElement): CSSProperties {
  return {
    ...boxStyle(element.x, page.top, element.w, page.bottom - page.top),
    cursor: props.mode === 'design' ? 'move' : 'default',
    outline: props.mode === 'design' && props.selected === 'table' ? '1px solid var(--fui-brand)' : 'none',
  }
}
const tableStyle = (element: DotMatrixElement): CSSProperties => ({ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', fontSize: `${element.fontSize}pt` })
const cellStyle = (align: CSSProperties['textAlign'], head = false): CSSProperties => ({
  height: `${props.layout.rowHeight}mm`, padding: '0 0.6mm', border: '0.2mm solid', overflow: 'hidden',
  whiteSpace: 'nowrap', lineHeight: '1', textAlign: head ? 'center' : align, fontWeight: head ? '700' : '400',
})

const visibleElements = (pageIndex: number) => props.layout.elements.filter(element =>
  element.id !== 'table' && dotMatrixElementOnPage(props.layout, element, pageIndex, pages.value[pageIndex]))
const tableElement = (pageIndex: number) => {
  const table = props.layout.elements.find(element => element.id === 'table')!
  return dotMatrixElementOnPage(props.layout, table, pageIndex, pages.value[pageIndex]) ? table : null
}
const pageRows = (page: DotMatrixPage) => rows.value.slice(page.start, page.end).map((row, i) => ({ row, index: page.start + i }))
const padCount = (page: DotMatrixPage) => {
  const rows = page.end - page.start
  if (props.mode === 'design' && props.layout.rowsPerPage > 0) return Math.max(0, page.capacity - rows)
  return page.last ? Math.max(0, Math.min(props.layout.padRows, page.capacity) - rows) : 0
}
const contHeader = computed(() => `${title.value}（续）　${props.order.orderNo}　${customer.value}　${props.order.address}`)

function onPointerDown(id: DotMatrixFieldId, event: PointerEvent) {
  if (props.mode === 'design') emit('pick', id, event)
}

/** 每一页的 outerHTML（导出 JPG 一页一张） */
function pageHtmls(): string[] {
  return [...(root.value?.querySelectorAll<HTMLElement>('[data-dm-page]') ?? [])].map(page => page.outerHTML)
}

/*
 * 排版页里量一下哪些字段放不下：框太窄 / 太矮、字号太大，内容就会被截掉，画布上很难看出来
 * （比如单据备注只拉到 10 mm，只印得出「备注：」）。每次画完都量，有变化才报。
 */
let lastOverflow = ''
function measureOverflow() {
  if (props.mode !== 'design' || !root.value) return
  const ids: DotMatrixFieldId[] = []
  for (const node of root.value.querySelectorAll<HTMLElement>('[data-dm-el]')) {
    const id = node.dataset.dmEl as DotMatrixFieldId
    // 字段框是弹性布局，内容那段放不下时会被压窄（外框不溢出），所以内容段也要量
    const boxes = id === 'table'
      ? [...node.querySelectorAll<HTMLElement>('th, td')]
      : [node, ...node.querySelectorAll<HTMLElement>('[data-dm-val]')]
    if (boxes.some(box => box.scrollWidth > box.clientWidth + 1 || box.scrollHeight > box.clientHeight + 1)) ids.push(id)
  }
  const key = ids.join(',')
  if (key !== lastOverflow) {
    lastOverflow = key
    emit('overflow', ids)
  }
}
onMounted(() => { void nextTick(measureOverflow) })
onUpdated(() => { void nextTick(measureOverflow) })

defineExpose({ pageHtmls, pageCount: computed(() => pages.value.length) })
</script>

<template>
  <div ref="root" class="dm-sheet">
    <div v-for="(page, pageIndex) in pages" :key="pageIndex" data-dm-page :style="pageStyle()">
      <!-- 简化续页：一行续页抬头 -->
      <div
        v-if="mode === 'print' && dotMatrixHasContHeader(layout, pageIndex)"
        :style="{ ...boxStyle(DOT_MATRIX_CONT_HEADER.x, DOT_MATRIX_CONT_HEADER.y, DOT_MATRIX_CONT_HEADER.w, DOT_MATRIX_CONT_HEADER.h), fontSize: `${DOT_MATRIX_CONT_HEADER.fontSize}pt`, fontWeight: '700', whiteSpace: 'nowrap', overflow: 'hidden', display: 'flex', alignItems: 'center' }"
      >{{ contHeader }}</div>

      <div
        v-for="element in visibleElements(pageIndex)" :key="element.id" :data-dm-el="element.id"
        :style="elementStyle(element)" @pointerdown="onPointerDown(element.id, $event)"
      >
        <span v-if="element.label" style="flex: none">{{ dotMatrixElementLabel(element, kind) }}：</span>
        <span v-if="!UNDERLINED.includes(element.id)" data-dm-val :style="{ overflow: 'hidden' }">{{ fieldValue(element, pageIndex) }}</span>
        <span v-else style="flex: 1; align-self: flex-end; margin-bottom: 0.8mm; border-bottom: 0.2mm solid" />
      </div>

      <div
        v-if="tableElement(pageIndex)" data-dm-el="table"
        :style="tableBoxStyle(page, tableElement(pageIndex)!)" @pointerdown="onPointerDown('table', $event)"
      >
        <table :style="tableStyle(tableElement(pageIndex)!)">
          <colgroup><col v-for="column in columns" :key="column.key" :style="{ width: `${column.width}mm` }"></colgroup>
          <thead>
            <tr><th v-for="column in columns" :key="column.key" :style="cellStyle('center', true)">{{ column.label }}</th></tr>
          </thead>
          <tbody>
            <tr v-for="entry in pageRows(page)" :key="entry.row.key">
              <td v-for="column in columns" :key="column.key" :style="cellStyle(ALIGN[column.key] ?? 'left')">{{ cellText(column.key, entry.row, entry.index) }}</td>
            </tr>
            <tr v-for="n in padCount(page)" :key="`pad-${n}`">
              <td v-for="column in columns" :key="column.key" :style="cellStyle('left')" />
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>
