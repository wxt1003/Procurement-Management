<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  formatPurchaseStockStatus,
  formatPurchasePayStatus,
  isPurchaseRecordEditable,
  purchaseRecordLockReason,
  supplierTypeLabel,
  supplierTypeClass,
  formatSignedCurrency,
} from '../../domain/purchasePresentation'
import { copyTextToClipboard } from '../../utils/clipboard'
import type { PurchaseRecord } from '../../types'
import type { ConversionDisplay, ConvertibleRow } from '../../domain/specConversion'
import { useColorLabel } from '../../composables/useColorLabel'

const { colorLabel } = useColorLabel()

const props = defineProps<{
  visible: boolean
  record: PurchaseRecord | null
  formatSpecDisplay: (spec: string, specUnit?: string | null) => string
  /** 阶段 4a：只读换算展示。返回 null 表示这一行算不出来，直接不显示 */
  describeConversion: (row: ConvertibleRow) => ConversionDisplay | null
  formatSignedNumber: (value: number, digits?: number) => string
  copyPurchaseCell?: (value: unknown, label: string) => void | Promise<void>
}>()

/**
 * 换算展示（阶段 4a）：只读，供核对用，不参与任何金额计算。
 * 解析走 goodsSpecId 而不是 spec 文本——那个编号可能单独绑了别的换算规则（备忘录 4.3）。
 */
const conversion = computed(() => {
  const record = props.record
  if (!record) return null
  return props.describeConversion({
    spec: record.spec, unit: record.unit, qty: record.qty, specId: record.goodsSpecId,
  })
})

const emit = defineEmits<{
  'update:visible': [value: boolean]
  close: []
  edit: [record: PurchaseRecord]
  /** 带上事件对象：登记付款的浮层要锚在触发它的按钮上（抽屉里这个也算一个入口） */
  cyclePay: [record: PurchaseRecord, event: MouseEvent]
  cycleStock: [record: PurchaseRecord]
  remove: [record: PurchaseRecord]
}>()

const drawerEl = ref<HTMLElement | null>(null)
let previouslyFocusedEl: HTMLElement | null = null
const copiedCodeToast = ref(false)
const copiedAllToast = ref(false)

const isReturn = computed(() => (props.record?.qty ?? 0) < 0)

const recordTitle = computed(() => {
  if (!props.record) return ''
  return isReturn.value ? '退货出库记录详情' : '进货入库记录详情'
})

const isEditable = computed(() => {
  return props.record ? isPurchaseRecordEditable(props.record) : false
})

const lockReason = computed(() => {
  return props.record ? purchaseRecordLockReason(props.record) : ''
})

function getPayMethodIcon(methodName?: string | null) {
  const name = String(methodName ?? '').toLowerCase()
  if (name.includes('现金') || name.includes('备用金')) return 'cash'
  if (name.includes('银行') || name.includes('转账') || name.includes('对公') || name.includes('公户')) return 'building'
  if (name.includes('挂账') || name.includes('赊账') || name.includes('未付')) return 'receipt'
  if (name.includes('卡') || name.includes('刷卡')) return 'credit-card'
  return 'payment'
}

function close() {
  emit('update:visible', false)
  emit('close')
}

async function copyCode() {
  if (!props.record?.code) return
  if (props.copyPurchaseCell) {
    props.copyPurchaseCell(props.record.code, '商品编号')
  } else {
    await copyTextToClipboard(props.record.code)
  }
  copiedCodeToast.value = true
  setTimeout(() => {
    copiedCodeToast.value = false
  }, 1500)
}

async function copyAllDetails() {
  if (!props.record) return
  const r = props.record
  const formattedSpec = props.formatSpecDisplay(r.spec, r.specUnit) || '—'
  const summaryText = [
    `【${isReturn.value ? '退货记录' : '进货记录'}】#${r.id}`,
    `日期：${r.date || '—'}`,
    `商品编号：${r.code || '—'}`,
    `供货商：${r.supplierName || '—'}`,
    `规格型号：${formattedSpec}`,
    `色号：${colorLabel(r.colorCode) || '—'}`,
    `单位：${r.unit || '—'}`,
    `数量：${props.formatSignedNumber(r.qty)}`,
    `单价：¥${Number(r.price).toFixed(2)}`,
    `小计：${formatSignedCurrency(r.subtotal)}`,
    `入库状态：${formatPurchaseStockStatus(r.stockStatus, r.qty)}`,
    `结算状态：${formatPurchasePayStatus(r.payStatus, r.qty)} (金额: ${r.payAmount != null ? formatSignedCurrency(r.payAmount) : '—'}, 方式: ${r.payMethod || '—'}, 日期: ${r.payDate || '—'})`,
    `送货/地址：${r.address || '—'}`,
    `备注说明：${r.remark || '—'}`,
  ].join('\n')

  await copyTextToClipboard(summaryText)
  copiedAllToast.value = true
  setTimeout(() => {
    copiedAllToast.value = false
  }, 1800)
}

function handleKeydown(e: KeyboardEvent) {
  if (!props.visible) return

  if (e.key === 'Escape') {
    e.preventDefault()
    close()
    return
  }

  if (e.key !== 'Tab') return
  const focusable = drawerEl.value?.querySelectorAll<HTMLElement>(
    'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
  )
  if (!focusable?.length) {
    e.preventDefault()
    drawerEl.value?.focus()
    return
  }

  const first = focusable[0]
  const last = focusable[focusable.length - 1]
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault()
    last.focus()
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault()
    first.focus()
  }
}

watch(
  () => props.visible,
  async (val) => {
    if (val) {
      previouslyFocusedEl = document.activeElement instanceof HTMLElement ? document.activeElement : null
      document.body.style.overflow = 'hidden'
      await nextTick()
      drawerEl.value?.focus()
    } else {
      document.body.style.overflow = ''
      previouslyFocusedEl?.focus()
      previouslyFocusedEl = null
    }
  },
)

onMounted(() => {
  window.addEventListener('keydown', handleKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown)
  document.body.style.overflow = ''
})
</script>

<template>
  <Teleport to="body">
    <div
      class="fui-drawer-overlay"
      :class="{ 'is-active': visible }"
      :aria-hidden="!visible"
      @click="close"
    >
      <aside
        ref="drawerEl"
        class="fui-drawer-panel"
        role="dialog"
        aria-modal="true"
        :aria-label="recordTitle || '单据详情'"
        tabindex="-1"
        @click.stop
      >
        <!-- ── 1. Fluent 2 Command Header ── -->
        <header class="fui-drawer-header">
          <div class="fui-drawer-header-left">
            <div class="fui-header-badge-icon" :class="{ 'is-return': isReturn }">
              <FluentIcon :name="isReturn ? 'arrow-undo' : 'box'" :size="20" aria-hidden="true" />
            </div>
            <div class="fui-drawer-header-title-block">
              <div class="fui-drawer-header-title-row">
                <h3 class="fui-drawer-title">{{ recordTitle }}</h3>
                <span v-if="record" class="fui-drawer-id-tag">#{{ record.id }}</span>
              </div>
              <div v-if="record" class="fui-drawer-meta-row">
                <span class="fui-meta-item">
                  <FluentIcon name="calendar" :size="14" aria-hidden="true" />
                  {{ record.date || '未记录日期' }}
                </span>
                <span class="fui-meta-divider">/</span>
                <span class="fui-meta-item tnum">
                  <FluentIcon name="barcode" :size="14" aria-hidden="true" />
                  {{ record.code }}
                </span>
              </div>
            </div>
          </div>

          <div class="fui-drawer-header-actions">
            <button
              type="button"
              class="fui-drawer-icon-btn"
              title="关闭 (Esc)"
              aria-label="关闭详情抽屉"
              @click="close"
            >
              <FluentIcon name="dismiss" :size="16" aria-hidden="true" />
            </button>
          </div>
        </header>

        <!-- ── 2. Fluent 2 Layered Surface Body ── -->
        <div v-if="record" class="fui-drawer-body">
          <!-- Card 1: 核心汇总与状态指示 (Hero KPI Card) -->
          <section class="fui-card fui-hero-card" aria-label="核心指标与业务状态">
            <!-- 状态胶囊组 -->
            <div class="fui-hero-pills-row">
              <!-- 业务性质 -->
              <span
                class="fui-status-pill"
                :class="isReturn ? 'fui-status-pill--danger' : 'fui-status-pill--brand'"
              >
                <FluentIcon :name="isReturn ? 'arrow-undo' : 'chevron-down'" :size="14" aria-hidden="true" />
                {{ isReturn ? '退货出库单' : '进货入库单' }}
              </span>

              <!-- 入库状态 -->
              <span
                class="fui-status-pill"
                :class="{
                  'fui-status-pill--success': record.stockStatus === 1,
                  'fui-status-pill--warning': record.stockStatus === 0,
                  'fui-status-pill--info': record.stockStatus === 2,
                }"
              >
                <FluentIcon
                  :name="record.stockStatus === 1 ? 'circle-check' : (record.stockStatus === 0 ? 'clock' : 'document-text')"
                  :size="14"
                  aria-hidden="true"
                />
                {{ formatPurchaseStockStatus(record.stockStatus, record.qty) }}
              </span>

              <!-- 付款/退款状态 -->
              <span
                class="fui-status-pill"
                :class="{
                  'fui-status-pill--success': record.payStatus === 1,
                  'fui-status-pill--warning': record.payStatus === 0,
                }"
              >
                <FluentIcon
                  :name="record.payStatus === 1 ? 'credit-card-check' : 'wallet'"
                  :size="14"
                  aria-hidden="true"
                />
                {{ formatPurchasePayStatus(record.payStatus, record.qty) }}
              </span>
            </div>

            <!-- 核心三栏数值 -->
            <div class="fui-hero-metrics-grid">
              <div class="fui-metric-col">
                <span class="fui-metric-label">{{ isReturn ? '退货数量' : '进货数量' }}</span>
                <div class="fui-metric-value-row">
                  <span class="fui-metric-val tnum" :class="{ 'is-return-text': isReturn }">
                    {{ formatSignedNumber(record.qty) }}
                  </span>
                  <span v-if="record.unit" class="fui-metric-unit">{{ record.unit }}</span>
                </div>
              </div>

              <div class="fui-metric-divider" aria-hidden="true"></div>

              <div class="fui-metric-col">
                <span class="fui-metric-label">进货单价</span>
                <div class="fui-metric-value-row">
                  <span class="fui-metric-val tnum">
                    ¥{{ Number(record.price).toFixed(2) }}
                  </span>
                </div>
              </div>

              <div class="fui-metric-divider" aria-hidden="true"></div>

              <div class="fui-metric-col fui-metric-col--highlight">
                <span class="fui-metric-label">{{ isReturn ? '应退小计金额' : '小计应付金额' }}</span>
                <div class="fui-metric-value-row">
                  <span class="fui-metric-val fui-metric-val--hero tnum" :class="{ 'is-return-text': isReturn }">
                    {{ formatSignedCurrency(record.subtotal) }}
                  </span>
                </div>
              </div>
            </div>
          </section>

          <!-- Card 2: 商品与规格属性 -->
          <section class="fui-card" aria-labelledby="fui-card-goods-title">
            <div class="fui-card-header">
              <div class="fui-card-title-group">
                <FluentIcon name="box" :size="16" class="fui-card-icon" aria-hidden="true" />
                <h4 id="fui-card-goods-title" class="fui-card-title">商品与规格属性</h4>
              </div>
              <button
                type="button"
                class="fui-btn-link"
                :class="{ 'is-copied': copiedCodeToast }"
                title="复制商品编号"
                @click="copyCode"
              >
                <FluentIcon :name="copiedCodeToast ? 'check' : 'copy'" :size="14" aria-hidden="true" />
                {{ copiedCodeToast ? '已复制编号' : '复制编号' }}
              </button>
            </div>

            <div class="fui-detail-grid">
              <div class="fui-field-item">
                <span class="fui-field-label">商品编号</span>
                <span class="fui-field-value tnum fui-field-value--strong">{{ record.code || '—' }}</span>
              </div>

              <div class="fui-field-item">
                <span class="fui-field-label">供货商</span>
                <div class="fui-supplier-val-wrap">
                  <span class="fui-field-value fui-field-value--strong">{{ record.supplierName || '—' }}</span>
                  <span
                    v-if="record.supplierType"
                    class="fui-supplier-pill"
                    :class="supplierTypeClass(record.supplierType)"
                  >
                    {{ supplierTypeLabel(record.supplierType) }}
                  </span>
                </div>
              </div>

              <div class="fui-field-item">
                <span class="fui-field-label">规格型号</span>
                <span class="fui-field-value">{{ formatSpecDisplay(record.spec, record.specUnit) || '—' }}</span>
              </div>

              <div class="fui-field-item">
                <span class="fui-field-label" title="色号（批次号）：同一编号色号不同会有色差">色号 (批次)</span>
                <span class="fui-field-value">{{ colorLabel(record.colorCode) || '—' }}</span>
              </div>

              <div class="fui-field-item">
                <span class="fui-field-label">计量单位</span>
                <span class="fui-field-value">{{ record.unit || '—' }}</span>
              </div>

              <div v-if="conversion" class="fui-field-item">
                <span class="fui-field-label">按规格换算</span>
                <span class="fui-field-value">
                  {{ conversion.boxText }}
                  <template v-if="conversion.weightText"> · {{ conversion.weightText }}</template>
                  <span
                    v-if="!conversion.exact"
                    class="fui-conv-warn"
                    :title="`除不尽：可能是换算录错了，也可能是厂家允许不足一整${conversion.baseUnit}`"
                  >除不尽</span>
                </span>
              </div>

              <div class="fui-field-item fui-field-item--full">
                <span class="fui-field-label">送货 / 仓储地址</span>
                <span class="fui-field-value fui-address-text">
                  <FluentIcon name="location" :size="14" class="fui-inline-icon" aria-hidden="true" />
                  {{ record.address || '— (未记录地址)' }}
                </span>
              </div>
            </div>
          </section>

          <!-- Card 3: 收付款与资金结算 -->
          <section class="fui-card" aria-labelledby="fui-card-pay-title">
            <div class="fui-card-header">
              <div class="fui-card-title-group">
                <FluentIcon name="credit-card" :size="16" class="fui-card-icon" aria-hidden="true" />
                <h4 id="fui-card-pay-title" class="fui-card-title">资金结算与收付款记录</h4>
              </div>
              <button
                type="button"
                class="fui-btn-link fui-btn-link--primary"
                title="切换或登记付款"
                @click.stop="emit('cyclePay', record, $event)"
              >
                <FluentIcon name="sync" :size="14" aria-hidden="true" />
                {{ record.payStatus === 1 ? '变更结算' : '立即登记结算' }}
              </button>
            </div>

            <div class="fui-detail-grid">
              <div class="fui-field-item">
                <span class="fui-field-label">{{ isReturn ? '退款结算状态' : '付款结算状态' }}</span>
                <div class="fui-pay-status-inline">
                  <span
                    class="fui-status-dot"
                    :class="record.payStatus === 1 ? 'fui-status-dot--success' : 'fui-status-dot--warning'"
                  ></span>
                  <span class="fui-field-value">{{ formatPurchasePayStatus(record.payStatus, record.qty) }}</span>
                </div>
              </div>

              <div class="fui-field-item">
                <span class="fui-field-label">{{ isReturn ? '实退金额' : '实付金额' }}</span>
                <span class="fui-field-value tnum fui-field-value--strong">
                  {{ record.payAmount != null ? formatSignedCurrency(record.payAmount) : (record.payStatus === 1 ? formatSignedCurrency(record.subtotal) : '¥0.00 (未付款)') }}
                </span>
              </div>

              <div class="fui-field-item">
                <span class="fui-field-label">{{ isReturn ? '退款方式' : '结算方式' }}</span>
                <span class="fui-field-value fui-method-badge">
                  <FluentIcon :name="getPayMethodIcon(record.payMethod)" :size="14" aria-hidden="true" />
                  {{ record.payMethod || '—' }}
                </span>
              </div>

              <div class="fui-field-item">
                <span class="fui-field-label">{{ isReturn ? '退款操作日期' : '付款操作日期' }}</span>
                <span class="fui-field-value tnum">{{ record.payDate || '—' }}</span>
              </div>
            </div>

            <!-- 未付款快捷引导栏 -->
            <div v-if="record.payStatus === 0" class="fui-callout fui-callout--warning">
              <FluentIcon name="warning" :size="16" class="fui-callout-icon" aria-hidden="true" />
              <div class="fui-callout-content">
                <span class="fui-callout-text">该单据当前为待结算状态，可点击右上角按钮直接进行出入账登记。</span>
              </div>
            </div>
          </section>

          <!-- Card 4: 单据备注说明 -->
          <section class="fui-card" aria-labelledby="fui-card-remark-title">
            <div class="fui-card-header">
              <div class="fui-card-title-group">
                <FluentIcon name="note" :size="16" class="fui-card-icon" aria-hidden="true" />
                <h4 id="fui-card-remark-title" class="fui-card-title">单据备注说明</h4>
              </div>
            </div>
            <div class="fui-remark-box">
              <p v-if="record.remark" class="fui-remark-text">{{ record.remark }}</p>
              <p v-else class="fui-remark-empty">暂无备注说明</p>
            </div>
          </section>

          <!-- Card 5: 系统审计与权限信息 -->
          <section class="fui-card fui-card--subtle" aria-labelledby="fui-card-system-title">
            <div class="fui-card-header">
              <div class="fui-card-title-group">
                <FluentIcon name="info" :size="16" class="fui-card-icon" aria-hidden="true" />
                <h4 id="fui-card-system-title" class="fui-card-title">系统状态与锁定信息</h4>
              </div>
            </div>
            <div class="fui-system-info-list">
              <div class="fui-system-info-row">
                <span class="fui-sys-label">编辑状态</span>
                <span
                  class="fui-sys-val"
                  :class="isEditable ? 'fui-sys-val--green' : 'fui-sys-val--muted'"
                >
                  <FluentIcon :name="isEditable ? 'edit' : 'lock'" :size="14" aria-hidden="true" />
                  {{ isEditable ? '支持直接编辑' : `单据已锁定 (${lockReason})` }}
                </span>
              </div>
              <div class="fui-system-info-row">
                <span class="fui-sys-label">入库流转</span>
                <button
                  type="button"
                  class="fui-btn-link fui-btn-link--secondary"
                  @click="emit('cycleStock', record)"
                >
                  <FluentIcon name="sync" :size="14" aria-hidden="true" />
                  切换入库状态 ({{ formatPurchaseStockStatus(record.stockStatus, record.qty) }})
                </button>
              </div>
            </div>
          </section>
        </div>

        <!-- ── 3. Fluent 2 Bottom Command Bar ── -->
        <footer class="fui-drawer-footer">
          <div class="fui-footer-left">
            <button
              type="button"
              class="fui-btn fui-btn-subtle"
              :class="{ 'is-active': copiedAllToast }"
              @click="copyAllDetails"
            >
              <FluentIcon :name="copiedAllToast ? 'check' : 'copy'" :size="14" aria-hidden="true" />
              {{ copiedAllToast ? '已复制明细' : '复制单据明细' }}
            </button>
          </div>

          <div class="fui-footer-right">
            <button
              type="button"
              class="fui-btn fui-btn-secondary"
              @click="close"
            >
              关闭
            </button>

            <button
              v-if="record && isEditable"
              type="button"
              class="fui-btn fui-btn-primary"
              @click="emit('edit', record); close()"
            >
              <FluentIcon name="edit" :size="14" aria-hidden="true" />
              编辑记录
            </button>
            <button
              v-else-if="record"
              type="button"
              class="fui-btn fui-btn-primary"
              disabled
              :title="`单据处于${lockReason}状态，不可直接编辑`"
            >
              <FluentIcon name="lock" :size="14" aria-hidden="true" />
              已锁定不可编辑
            </button>
          </div>
        </footer>
      </aside>
    </div>
  </Teleport>
</template>

<style scoped>
/* 换算只读展示（阶段 4a），不参与金额计算 */
.fui-conv-warn {
  margin-left: 6px;
  padding: 0 6px;
  border-radius: 999px;
  font-size: var(--fui-fs-xs);
  background: var(--fui-status-warning-bg, #fffbeb);
  color: var(--fui-status-warning-fg, #b45309);
}

/* ==========================================================================
   FLUENT 2 DRAWER DESIGN SPECIFICATION STYLES
   ========================================================================== */

.fui-drawer-overlay {
  position: fixed;
  inset: 0;
  background-color: var(--fui-dialog-overlay, rgba(0, 0, 0, 0.32));
  backdrop-filter: blur(2px);
  z-index: var(--fui-z-drawer);
  display: flex;
  justify-content: flex-end;
  opacity: 0;
  pointer-events: none;
  transition: opacity 160ms cubic-bezier(0.33, 1, 0.68, 1);
}

.fui-drawer-overlay.is-active {
  opacity: 1;
  pointer-events: auto;
}

.fui-drawer-panel {
  width: 580px;
  max-width: 94vw;
  height: 100%;
  background-color: var(--fui-neutral-bg-3);
  box-shadow: var(--fui-shadow-dialog);
  border-left: 1px solid var(--fui-stroke-2);
  display: flex;
  flex-direction: column;
  transform: translateX(100%);
  transition: transform 200ms cubic-bezier(0.1, 0.9, 0.2, 1);
  outline: none;
  font-family: var(--fui-font-base);
  color: var(--fui-text-1);
}

.fui-drawer-overlay.is-active .fui-drawer-panel {
  transform: translateX(0);
}

/* ── Header ── */
.fui-drawer-header {
  padding: 16px 20px 14px;
  background-color: var(--fui-neutral-bg-1);
  border-bottom: 1px solid var(--fui-stroke-2);
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-shrink: 0;
  gap: 12px;
}

.fui-drawer-header-left {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.fui-header-badge-icon {
  width: 38px;
  height: 38px;
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-brand-subtle);
  color: var(--fui-brand-foreground);
  border: 1px solid var(--fui-brand-border);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 20px;
  flex-shrink: 0;
}

.fui-header-badge-icon.is-return {
  background-color: var(--fui-status-danger-bg);
  color: var(--fui-status-danger-fg);
  border-color: var(--fui-status-danger-stroke);
}

.fui-drawer-header-title-block {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.fui-drawer-header-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.fui-drawer-title {
  margin: 0;
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-text-1);
  letter-spacing: -0.2px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.fui-drawer-id-tag {
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  padding: 1px 6px;
  border-radius: var(--fui-radius-full);
  background-color: var(--fui-neutral-bg-4);
  color: var(--fui-text-3);
  font-family: var(--fui-font-number);
}

.fui-drawer-meta-row {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}

.fui-meta-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.fui-meta-divider {
  color: var(--fui-stroke-1);
  font-size: var(--fui-fs-xs);
}

.fui-drawer-header-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.fui-drawer-icon-btn {
  width: 32px;
  height: 32px;
  border: 1px solid transparent;
  background: transparent;
  border-radius: var(--fui-radius-md);
  color: var(--fui-text-3);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: var(--fui-fs-xl);
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease;
}

.fui-drawer-icon-btn:hover {
  background-color: var(--fui-neutral-hover);
  color: var(--fui-text-1);
}

.fui-drawer-icon-btn:focus-visible {
  outline: 1px solid var(--fui-stroke-focus-1);
  outline-offset: 2px;
}

/* ── Body ── */
.fui-drawer-body {
  flex: 1;
  padding: 16px 20px 24px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* ── Fluent 2 Cards ── */
.fui-card {
  background-color: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  box-shadow: var(--fui-shadow-card);
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  box-sizing: border-box;
}

.fui-card--subtle {
  background-color: var(--fui-neutral-bg-2);
  border-color: var(--fui-stroke-subtle);
}

.fui-card-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.fui-card-title-group {
  display: flex;
  align-items: center;
  gap: 6px;
}

.fui-card-icon {
  font-size: var(--fui-fs-lg);
  color: var(--fui-brand-foreground);
}

.fui-card-title {
  margin: 0;
  font-size: var(--fui-fs-base);
  font-weight: 600;
  color: var(--fui-text-1);
}

/* ── Hero Card ── */
.fui-hero-card {
  background: var(--fui-neutral-bg-1);
  padding: 16px;
  gap: 14px;
  border-left: 3px solid var(--fui-brand);
}

.fui-hero-card:has(.is-return-text) {
  border-left-color: var(--fui-status-danger-fg);
}

.fui-hero-pills-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.fui-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding: 0 9px;
  border-radius: var(--fui-radius-full);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  line-height: 1;
}

.fui-status-pill--brand {
  background-color: var(--fui-brand-subtle);
  color: var(--fui-brand-foreground);
  border: 1px solid var(--fui-brand-border);
}

.fui-status-pill--success {
  background-color: var(--fui-status-success-bg);
  color: var(--fui-status-success-fg);
  border: 1px solid var(--fui-status-success-stroke);
}

.fui-status-pill--warning {
  background-color: var(--fui-status-warning-bg);
  color: var(--fui-status-warning-fg);
  border: 1px solid var(--fui-status-warning-stroke);
}

.fui-status-pill--danger {
  background-color: var(--fui-status-danger-bg);
  color: var(--fui-status-danger-fg);
  border: 1px solid var(--fui-status-danger-stroke);
}

.fui-status-pill--info {
  background-color: var(--fui-status-info-bg);
  color: var(--fui-status-info-fg);
  border: 1px solid var(--fui-status-info-stroke);
}

.fui-hero-metrics-grid {
  display: flex;
  align-items: stretch;
  background-color: var(--fui-neutral-bg-2);
  border: 1px solid var(--fui-stroke-subtle);
  border-radius: var(--fui-radius-md);
  padding: 10px 14px;
  gap: 12px;
}

.fui-metric-col {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
}

.fui-metric-col--highlight {
  flex: 1.3;
}

.fui-metric-divider {
  width: 1px;
  background-color: var(--fui-stroke-2);
  align-self: stretch;
}

.fui-metric-label {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  font-weight: 500;
}

.fui-metric-value-row {
  display: flex;
  align-items: baseline;
  gap: 4px;
}

.fui-metric-val {
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-text-1);
  letter-spacing: -0.2px;
}

.fui-metric-val--hero {
  font-size: var(--fui-fs-xl);
  color: var(--fui-brand);
  font-weight: 700;
}

.fui-metric-unit {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}

.is-return-text {
  color: var(--fui-status-danger-fg) !important;
}

/* ── Property Grids ── */
.fui-detail-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px 16px;
}

.fui-field-item {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.fui-field-item--full {
  grid-column: 1 / -1;
}

.fui-field-label {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  font-weight: 500;
}

.fui-field-value {
  font-size: var(--fui-fs-base);
  color: var(--fui-text-1);
  font-weight: 500;
  word-break: break-all;
}

.fui-field-value--strong {
  font-weight: 600;
}

.fui-supplier-val-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.fui-supplier-pill {
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  padding: 1px 6px;
  border-radius: var(--fui-radius-sm);
  line-height: 16px;
}

.fui-address-text {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--fui-text-2);
}

.fui-inline-icon {
  color: var(--fui-text-3);
  font-size: var(--fui-fs-md);
  flex-shrink: 0;
}

/* ── Payment & Methods ── */
.fui-pay-status-inline {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.fui-status-dot {
  width: 7px;
  height: 7px;
  border-radius: var(--fui-radius-full);
}

.fui-status-dot--success {
  background-color: var(--fui-status-success-fg);
}

.fui-status-dot--warning {
  background-color: var(--fui-status-warning-fg);
}

.fui-method-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--fui-text-1);
}

.fui-callout {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px 12px;
  border-radius: var(--fui-radius-md);
  font-size: var(--fui-fs-sm);
  line-height: 1.5;
}

.fui-callout--warning {
  background-color: var(--fui-status-warning-bg);
  border: 1px solid var(--fui-status-warning-stroke);
  color: var(--fui-status-warning-fg);
}

.fui-callout-icon {
  font-size: var(--fui-fs-lg);
  margin-top: 1px;
  flex-shrink: 0;
}

/* ── Remarks & System Info ── */
.fui-remark-box {
  background-color: var(--fui-neutral-bg-2);
  border: 1px solid var(--fui-stroke-subtle);
  border-radius: var(--fui-radius-md);
  padding: 10px 12px;
  min-height: 48px;
}

.fui-remark-text {
  margin: 0;
  font-size: var(--fui-fs-base);
  color: var(--fui-text-1);
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-all;
}

.fui-remark-empty {
  margin: 0;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-disabled);
  font-style: italic;
}

.fui-system-info-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.fui-system-info-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: var(--fui-fs-sm);
}

.fui-sys-label {
  color: var(--fui-text-3);
}

.fui-sys-val {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-weight: 500;
}

.fui-sys-val--green {
  color: var(--fui-status-success-fg);
}

.fui-sys-val--muted {
  color: var(--fui-text-3);
}

/* ── Buttons ── */
.fui-btn-link {
  border: none;
  background: transparent;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  color: var(--fui-text-3);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 6px;
  border-radius: var(--fui-radius-sm);
  transition: color 120ms ease, background-color 120ms ease;
}

.fui-btn-link:hover {
  color: var(--fui-brand-foreground);
  background-color: var(--fui-neutral-hover);
}

.fui-btn-link.is-copied {
  color: var(--fui-status-success-fg);
}

.fui-btn-link--primary {
  color: var(--fui-brand-foreground);
  font-weight: 600;
}

.fui-btn-link--secondary {
  color: var(--fui-text-2);
}

/* ── Footer Action Bar ── */
.fui-drawer-footer {
  padding: 12px 20px;
  border-top: 1px solid var(--fui-stroke-2);
  background-color: var(--fui-neutral-bg-1);
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-shrink: 0;
  gap: 12px;
}

.fui-footer-left,
.fui-footer-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.fui-btn {
  height: 32px;
  padding: 0 14px;
  border-radius: var(--fui-radius-md);
  font-size: var(--fui-fs-base);
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  cursor: pointer;
  outline: none;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease, box-shadow 120ms ease;
  white-space: nowrap;
}

.fui-btn-primary {
  background-color: var(--fui-brand);
  border: 1px solid var(--fui-brand);
  color: var(--fui-on-brand);
}

.fui-btn-primary:hover:not(:disabled) {
  background-color: var(--fui-brand-hover);
  border-color: var(--fui-brand-hover);
}

.fui-btn-primary:active:not(:disabled) {
  background-color: var(--fui-brand-pressed);
  border-color: var(--fui-brand-pressed);
}

.fui-btn-secondary {
  background-color: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-1);
  color: var(--fui-text-1);
}

.fui-btn-secondary:hover:not(:disabled) {
  background-color: var(--fui-neutral-hover);
  border-color: var(--fui-text-3);
}

.fui-btn-secondary:active:not(:disabled) {
  background-color: var(--fui-neutral-pressed);
}

.fui-btn-subtle {
  background-color: transparent;
  border: 1px solid transparent;
  color: var(--fui-text-2);
}

.fui-btn-subtle:hover {
  background-color: var(--fui-neutral-hover);
  color: var(--fui-text-1);
}

.fui-btn-subtle.is-active {
  color: var(--fui-status-success-fg);
}

.fui-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
  background-color: var(--fui-neutral-bg-4);
  border-color: var(--fui-stroke-2);
  color: var(--fui-text-disabled);
}

.fui-btn:focus-visible,
.fui-btn-link:focus-visible {
  outline: 1px solid var(--fui-stroke-focus-1);
  outline-offset: 2px;
}

.tnum {
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
}

/* ── Reduced Motion ── */
@media (prefers-reduced-motion: reduce) {
  .fui-drawer-overlay,
  .fui-drawer-panel,
  .fui-btn,
  .fui-btn-link,
  .fui-drawer-icon-btn {
    transition-duration: 0.01ms !important;
  }
}
</style>
