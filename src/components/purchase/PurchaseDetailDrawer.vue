<script setup lang="ts">
/**
 * 调货记录详情抽屉（精简原型风格 + 原生 <dialog> 顶层模态）。
 * 保留「复制单据明细」与「复制编号」，支持在未锁定且有编辑权限时「载入录入区编辑」。
 */
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import Button from 'primevue/button'
import PurchasePaymentStatus from './PurchasePaymentStatus.vue'
import { formatPurchaseDiffReason } from '../../domain/accountExpense'
import {
  formatPurchaseInboundStatus,
  formatPurchasePayStatus,
  isPurchaseRecordReceived,
  isPurchaseRecordEditable,
  purchaseRecordLockReason,
  supplierTypeLabel,
  formatSignedCurrency,
} from '../../domain/purchasePresentation'
import { copyTextToClipboard } from '../../utils/clipboard'
import type { PurchaseRecord } from '../../types'
import type { ConversionDisplay, ConvertibleRow } from '../../domain/specConversion'
import { DF_CODE, useColorLabel } from '../../composables/useColorLabel'

const { colorLabel, dfLabel } = useColorLabel()
const titleId = useId()

const props = defineProps<{
  visible: boolean
  record: PurchaseRecord | null
  readonly?: boolean
  formatSpecDisplay: (spec: string, specUnit?: string | null) => string
  describeConversion: (row: ConvertibleRow) => ConversionDisplay | null
  formatSignedNumber: (value: number, digits?: number) => string
  copyPurchaseCell?: (value: unknown, label: string) => void | Promise<void>
}>()

const emit = defineEmits<{
  'update:visible': [value: boolean]
  close: []
  edit: [record: PurchaseRecord]
}>()

const dialogRef = ref<HTMLDialogElement | null>(null)
const copiedCodeToast = ref(false)
const copiedAllToast = ref(false)
let codeToastTimer: ReturnType<typeof setTimeout> | undefined
let allToastTimer: ReturnType<typeof setTimeout> | undefined

const isReturn = computed(() => (props.record?.qty ?? 0) < 0)
const payDiffReasonText = computed(() => formatPurchaseDiffReason(props.record?.payDiffReason, props.record?.payDiffNote))
const isEditable = computed(() => (props.record ? isPurchaseRecordEditable(props.record) : false))
const lockReason = computed(() => (props.record ? purchaseRecordLockReason(props.record) : ''))
const canLoadIntoEntry = computed(() => !props.readonly && props.record !== null)

const conversion = computed(() => {
  const record = props.record
  if (!record) return null
  return props.describeConversion({
    spec: record.spec,
    unit: record.unit,
    qty: record.qty,
    specId: record.goodsSpecId,
  })
})

function isDfBatch(colorCode?: string | null) {
  return !colorCode || colorCode === DF_CODE
}

function displayBatch(colorCode?: string | null) {
  return colorLabel(colorCode) || dfLabel.value
}

function syncDialogState(open: boolean) {
  const el = dialogRef.value
  if (!el) return
  if (open) {
    if (!el.open) el.showModal()
  } else if (el.open) {
    el.close()
  }
}

function requestClose() {
  const el = dialogRef.value
  if (el?.open) {
    el.close()
  } else {
    emit('update:visible', false)
    emit('close')
  }
}

function onNativeClose() {
  if (dialogRef.value) dialogRef.value.returnValue = ''
  if (props.visible) {
    emit('update:visible', false)
    emit('close')
  }
}

function onEditClick() {
  if (!props.record) return
  const target = props.record
  requestClose()
  emit('edit', target)
}

async function copyCode() {
  if (!props.record?.code) return
  if (props.copyPurchaseCell) {
    await props.copyPurchaseCell(props.record.code, '商品编号')
  } else {
    await copyTextToClipboard(props.record.code)
  }
  copiedCodeToast.value = true
  clearTimeout(codeToastTimer)
  codeToastTimer = setTimeout(() => {
    copiedCodeToast.value = false
  }, 1500)
}

async function copyAllDetails() {
  if (!props.record) return
  const r = props.record
  const formattedSpec = props.formatSpecDisplay(r.spec, r.specUnit) || '—'
  const summaryText = [
    `【${isReturn.value ? '退货记录' : '调货记录'}】#${r.id}`,
    `日期：${r.date || '—'}`,
    `供货商：${r.supplierName || '—'}`,
    `商品编号：${r.code || '—'}`,
    `规格型号：${formattedSpec}`,
    `色号：${displayBatch(r.colorCode)}`,
    `单位：${r.unit || '—'}`,
    `数量：${props.formatSignedNumber(r.qty)}`,
    `单价：¥${Number(r.price).toFixed(2)}`,
    `小计：${formatSignedCurrency(r.subtotal)}`,
    `入库状态：${formatPurchaseInboundStatus(r)}`,
    `结算状态：${formatPurchasePayStatus(r.payStatus, r.qty)} (金额: ${r.payAmount != null ? formatSignedCurrency(r.payAmount) : '—'}, 方式: ${r.payMethod || '—'}, 日期: ${r.payDate || '—'}${payDiffReasonText.value ? `, 差异原因: ${payDiffReasonText.value}` : ''})`,
    `收货地址：${r.address || '—'}`,
    `备注说明：${r.remark || '—'}`,
  ].join('\n')

  await copyTextToClipboard(summaryText)
  copiedAllToast.value = true
  clearTimeout(allToastTimer)
  allToastTimer = setTimeout(() => {
    copiedAllToast.value = false
  }, 1800)
}

/* closedby="any" 在旧版 Chromium / Safari 缺失时的渐进增强：校验按下和抬起均落在抽屉矩形外 */
let pressedOutside = false
const needsClosedbyFallback = typeof HTMLDialogElement !== 'undefined' && !('closedBy' in HTMLDialogElement.prototype)

function isOutsideDialog(e: PointerEvent, dialog: HTMLDialogElement) {
  const r = dialog.getBoundingClientRect()
  return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom
}

function onPointerDown(e: PointerEvent) {
  if (!needsClosedbyFallback || !dialogRef.value) return
  pressedOutside = isOutsideDialog(e, dialogRef.value)
}

function onPointerUp(e: PointerEvent) {
  if (!needsClosedbyFallback || !dialogRef.value) return
  if (pressedOutside && isOutsideDialog(e, dialogRef.value)) {
    dialogRef.value.close()
  }
  pressedOutside = false
}

watch(() => props.visible, open => syncDialogState(open))

onMounted(() => {
  if (props.visible) syncDialogState(true)
})

onBeforeUnmount(() => {
  clearTimeout(codeToastTimer)
  clearTimeout(allToastTimer)
})
</script>

<template>
  <dialog
    ref="dialogRef"
    class="pd-dialog"
    closedby="any"
    :aria-labelledby="titleId"
    @close="onNativeClose"
    @pointerdown="onPointerDown"
    @pointerup="onPointerUp"
  >
    <header class="pd-head">
      <h1 :id="titleId" class="pd-title">
        <span>{{ isReturn ? '退货记录' : '调货记录' }}</span>
        <span v-if="record" class="pd-id tnum">#{{ record.id }}</span>
      </h1>
      <button
        type="button"
        class="pd-close-btn"
        title="关闭 (Esc)"
        aria-label="关闭详情抽屉"
        @click="requestClose"
      >
        <FluentIcon name="dismiss" :size="14" />
      </button>
    </header>

    <div v-if="record" class="pd-body">
      <section class="pd-hero" aria-label="金额与单据状态">
        <div class="pd-hero-l">
          <span class="pd-hero-k">{{ isReturn ? '应退小计' : '小计金额' }}</span>
          <span class="pd-hero-v tnum" :class="{ 'is-return': isReturn }">
            {{ formatSignedCurrency(record.subtotal) }}
          </span>
        </div>
        <div class="pd-hero-r">
          <span class="pl-ind" :class="isPurchaseRecordReceived(record) ? 'pl-ind--green' : 'pl-ind--blue'">
            {{ formatPurchaseInboundStatus(record) }}
          </span>
          <PurchasePaymentStatus
            :payable="record.subtotal"
            :paid="record.payAmount"
            :recorded="record.payStatus === 1"
            :refund="record.qty < 0"
            :reason="payDiffReasonText"
          >
            <span class="pl-ind" :class="record.payStatus === 1 ? 'pl-ind--green' : 'pl-ind--orange'">
              {{ formatPurchasePayStatus(record.payStatus, record.qty) }}
            </span>
          </PurchasePaymentStatus>
        </div>
      </section>

      <dl class="pd-kv">
        <dt class="pd-k">进货日期</dt>
        <dd class="pd-v tnum">{{ record.date || '—' }}</dd>

        <dt class="pd-k">供货商</dt>
        <dd class="pd-v">
          <span>{{ record.supplierName || '—' }}</span>
          <span v-if="record.supplierType" class="pd-sub">（{{ supplierTypeLabel(record.supplierType) }}）</span>
        </dd>

        <dt class="pd-k">商品编号</dt>
        <dd class="pd-v pd-v-inline tnum">
          <span>{{ record.code || '—' }}</span>
          <button
            v-if="record.code"
            type="button"
            class="pd-inline-copy"
            :title="copiedCodeToast ? '已复制' : '复制商品编号'"
            @click="copyCode"
          >
            <FluentIcon :name="copiedCodeToast ? 'checkmark' : 'copy'" :size="12" />
            <span>{{ copiedCodeToast ? '已复制' : '复制' }}</span>
          </button>
        </dd>

        <dt class="pd-k">规格型号</dt>
        <dd class="pd-v">{{ formatSpecDisplay(record.spec, record.specUnit) || '—' }}</dd>

        <dt class="pd-k">色号 (批次)</dt>
        <dd class="pd-v">
          <span class="batch" :class="{ 'batch--df': isDfBatch(record.colorCode) }">
            {{ displayBatch(record.colorCode) }}
          </span>
        </dd>

        <dt class="pd-k">数量与换算</dt>
        <dd class="pd-v tnum" :class="{ 'is-return': isReturn }">
          <span>{{ formatSignedNumber(record.qty) }} {{ record.unit || '' }}</span>
          <span v-if="conversion" class="pd-sub">
            （{{ conversion.boxText }}<template v-if="conversion.weightText"> · {{ conversion.weightText }}</template>）
          </span>
          <span
            v-if="conversion && !conversion.exact"
            class="pd-conv-warn"
            :title="`除不尽：可能是换算录错了，也可能是厂家允许不足一整${conversion.baseUnit}`"
          >除不尽</span>
        </dd>

        <dt class="pd-k">进货单价</dt>
        <dd class="pd-v tnum">¥{{ Number(record.price).toFixed(2) }}</dd>

        <template v-if="record.payStatus === 1 || record.payAmount != null">
          <dt class="pd-k">{{ isReturn ? '实退金额' : '实付金额' }}</dt>
          <dd class="pd-v tnum">
            {{ record.payAmount != null ? formatSignedCurrency(record.payAmount) : formatSignedCurrency(record.subtotal) }}
          </dd>
        </template>

        <template v-if="payDiffReasonText">
          <dt class="pd-k">差异原因</dt>
          <dd class="pd-v">{{ payDiffReasonText }}</dd>
        </template>

        <dt class="pd-k">{{ isReturn ? '退款方式' : '付款方式' }}</dt>
        <dd class="pd-v">
          <template v-if="record.payStatus === 1">
            <span>{{ record.payMethod || '未记录' }}</span>
            <span v-if="record.payDate" class="pd-sub tnum"> · {{ record.payDate }}</span>
          </template>
          <span v-else>—</span>
        </dd>

        <dt class="pd-k">收货地址</dt>
        <dd class="pd-v">{{ record.address || '—' }}</dd>

        <dt class="pd-k">备注说明</dt>
        <dd class="pd-v">{{ record.remark || '—' }}</dd>

        <template v-if="!isEditable">
          <dt class="pd-k">编辑状态</dt>
          <dd class="pd-v pd-locked">
            <FluentIcon name="lock" :size="13" />
            <span>部分锁定（{{ lockReason }}，仅可修改收货地址和备注说明）</span>
          </dd>
        </template>
      </dl>
    </div>

    <footer class="pd-foot">
      <Button
        size="small"
        severity="secondary"
        text
        class="pd-foot-copy"
        @click="copyAllDetails"
      >
        <FluentIcon :name="copiedAllToast ? 'checkmark' : 'copy'" :size="14" />
        <span>{{ copiedAllToast ? '已复制明细' : '复制单据明细' }}</span>
      </Button>

      <div class="pd-foot-right">
        <Button size="small" severity="secondary" outlined @click="requestClose">
          <span>关闭</span>
        </Button>
        <Button v-if="canLoadIntoEntry" size="small" @click="onEditClick">
          <FluentIcon name="edit" :size="14" />
          <span>{{ isEditable ? '载入录入区编辑' : '修改地址/备注' }}</span>
        </Button>
      </div>
    </footer>
  </dialog>
</template>

<style scoped src="../stock/stock-page.css"></style>
<style scoped src="./purchase-list.css"></style>
<style scoped>
.pd-dialog {
  width: 420px;
  max-width: 92vw;
  height: 100dvh;
  max-height: 100dvh;
  margin: 0 0 0 auto;
  padding: 0;
  border: none;
  border-left: 1px solid var(--fui-stroke-2);
  background-color: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  box-shadow: var(--fui-shadow-dialog);
  font-family: var(--fui-font-base);
}

.pd-dialog[open] {
  display: flex;
  flex-direction: column;
  animation: pdDrawerIn 180ms cubic-bezier(0.22, 1, 0.36, 1);
}

.pd-dialog:modal {
  overscroll-behavior: contain;
}

.pd-dialog::backdrop {
  background-color: var(--fui-dialog-overlay);
  overflow: hidden;
  overscroll-behavior: contain;
}

@keyframes pdDrawerIn {
  from {
    transform: translateX(24px);
    opacity: 0;
  }
  to {
    transform: none;
    opacity: 1;
  }
}

.pd-head {
  padding: 12px 20px;
  border-bottom: 1px solid var(--fui-stroke-2);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-shrink: 0;
}

.pd-title {
  margin: 0;
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-text-1);
}

.pd-id {
  font-size: var(--fui-fs-md);
  color: var(--fui-brand);
}

.pd-close-btn {
  width: 28px;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-3);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background-color 120ms ease, color 120ms ease;
}

.pd-close-btn:hover {
  background-color: var(--fui-neutral-bg-3);
  color: var(--fui-text-1);
}

.pd-close-btn:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: 1px;
}

.pd-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.pd-hero {
  padding: 12px 16px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background-color: var(--fui-neutral-bg-2);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.pd-hero-l {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.pd-hero-k {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.pd-hero-v {
  font-size: var(--fui-fs-display);
  font-weight: 600;
  letter-spacing: -0.3px;
  color: var(--fui-text-1);
}

.pd-hero-v.is-return,
.pd-v.is-return {
  color: var(--fui-danger-fg);
}

.pd-hero-r {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
}

.pd-kv {
  margin: 0;
  display: grid;
  grid-template-columns: 92px minmax(0, 1fr);
  font-size: var(--fui-fs-base);
}

.pd-k,
.pd-v {
  margin: 0;
  padding: 10px 0;
  border-bottom: 1px solid var(--fui-stroke-subtle);
}

.pd-k {
  color: var(--fui-text-3);
  font-weight: 400;
}

.pd-v {
  color: var(--fui-text-1);
  font-weight: 500;
  word-break: break-word;
}

.pd-kv .batch {
  border: none;
}

.pd-v-inline {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.pd-sub {
  color: var(--fui-text-3);
  font-weight: 400;
}

.pd-inline-copy {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding: 0 6px;
  border: none;
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-neutral-bg-3);
  color: var(--fui-brand);
  font: inherit;
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  cursor: pointer;
}

.pd-inline-copy:hover {
  background-color: var(--fui-brand-subtle);
}

.pd-conv-warn {
  margin-left: 6px;
  padding: 0 6px;
  border-radius: var(--fui-radius-full);
  background-color: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
  font-size: var(--fui-fs-xs);
  font-weight: 500;
}

.pd-locked {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--fui-text-3);
  font-weight: 400;
}

.pd-foot {
  padding: 12px 20px;
  border-top: 1px solid var(--fui-stroke-2);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-shrink: 0;
}

.pd-foot-right {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

@media (prefers-reduced-motion: reduce) {
  .pd-dialog[open] {
    animation: none;
  }
}
</style>
