<script lang="ts">
import type { ConfirmationOptions } from 'primevue/confirmationoptions'

/** 只接这个 group 的 confirm.require，和全局默认的确认框分开 */
export const INBOUND_APPROVE_CONFIRM_GROUP = 'inbound-approve'

export interface InboundApproveConfirmRow {
  /** 编号 */
  code: string
  /** 品牌，与规格合并为一列展示 */
  brand: string
  spec: string
  colorCode: string
  /** 退货分批扣减明细（≥ 2 批时）：主行色号列显示「分 N 批」，下方通栏子行横向平铺 */
  batchSplits?: Array<{ colorCode: string; qty: string; price?: string | null }>
  /** 本次实际采用的库位（单库位时展示） */
  location: string
  /** 分放多库位明细（≥ 2 处时）：主行库位列显示「分放 N 处」，下方通栏子行横向平铺 */
  locationSplits?: Array<{ location: string; qty: string }>
  /** 数量（已格式化） */
  qty: string
  unit: string
  /** 实收和应收不一样时的应收量；没变为 null */
  qtyFrom: string | null
  /** 差异原因（破损、少发…），显示在数量下方 */
  qtyReason: string
  /** 单价（元）；null = 算不出，显示「—」 */
  price: string | null
  /** 单价和默认（进价 + 上车费）不一样时的默认单价；没变为 null */
  priceFrom: string | null
  /** 单价为什么变了：费用分摊 / 手动调整 */
  priceNote: string
}

export interface InboundApproveConfirmPayload {
  header: string
  supplier: string
  date: string
  rows: InboundApproveConfirmRow[]
  /** 是否显示单价列（能看成本时） */
  showPrice: boolean
  totalQty: string
  /** 金额合计；null 不显示 */
  totalCost: string | null
  /** 变动汇总（几行数量变了、几行单价变了），有才显示 */
  changes: { text: string; tone: 'warn' | 'info' } | null
  /** 底栏左侧一行灰字：过账后的影响 */
  footnote: string
  acceptLabel: string
}

/** ConfirmationOptions 没有扩展字段，内容挂在这个键上交给弹窗 */
export type InboundApproveConfirmation = ConfirmationOptions & { inbound: InboundApproveConfirmPayload }
</script>

<script setup lang="ts">
/**
 * 审核入库前的二次确认（2026-10-29：用户经常误点「审核入库」）。挂在 StockInboundView 里，调用见那里的 approve()。
 *
 * 紧凑核对版式：720px 宽，通体白底 + 细线分层，顶部浓缩「供货商 + 到货日期 + 明细行数」，
 * 变动行通过左侧细指示条、描边微标与原值对比突出核对重点，避免大面积深色/彩色底块。
 */
import ConfirmDialog from 'primevue/confirmdialog'
import Button from 'primevue/button'
import { useColorLabel } from '../../composables/useColorLabel'

const { colorLabel } = useColorLabel()

function payloadOf(message: unknown): InboundApproveConfirmPayload | undefined {
  return (message as InboundApproveConfirmation | undefined)?.inbound
}

function rowChanged(row: InboundApproveConfirmRow): 'warn' | 'brand' | null {
  if (row.qtyFrom != null) return 'warn'
  if (row.priceFrom != null) return 'brand'
  return null
}

function rowBadges(row: InboundApproveConfirmRow): Array<{ text: string; tone: 'warn' | 'brand' }> {
  const list: Array<{ text: string; tone: 'warn' | 'brand' }> = []
  if (row.qtyFrom != null) list.push({ text: '改量', tone: 'warn' })
  if (row.priceFrom != null) list.push({ text: row.priceNote === '费用分摊' ? '分摊' : '调价', tone: 'brand' })
  return list
}

function changedCountOf(rows: InboundApproveConfirmRow[]): number {
  return rows.filter(row => row.qtyFrom != null || row.priceFrom != null).length
}

function specTextOf(row: InboundApproveConfirmRow): string {
  return [row.brand, row.spec].filter(Boolean).join(' · ')
}

function hasBatchSplits(row: InboundApproveConfirmRow): boolean {
  return (row.batchSplits?.length ?? 0) > 1
}

function hasLocationSplits(row: InboundApproveConfirmRow): boolean {
  return (row.locationSplits?.length ?? 0) > 1
}

function hasSplits(row: InboundApproveConfirmRow): boolean {
  return hasBatchSplits(row) || hasLocationSplits(row)
}
</script>

<template>
  <ConfirmDialog :group="INBOUND_APPROVE_CONFIRM_GROUP" class="inbound-confirm" :draggable="false">
    <template #container="{ message, acceptCallback, rejectCallback }">
      <template v-if="payloadOf(message)">
        <header class="ic-header">
          <div class="ic-title-group">
            <span class="ic-title-icon" aria-hidden="true">
              <FluentIcon name="checkmark-circle" :size="18" />
            </span>
            <h3>{{ payloadOf(message)!.header }}</h3>
          </div>
          <button type="button" class="ic-close" aria-label="关闭" @click="rejectCallback">
            <FluentIcon name="dismiss" :size="14" />
          </button>
        </header>

        <div class="ic-body">
          <!-- 顶部核对抬头：供货商（主） + 到货日期 / 明细行数（次） -->
          <div class="ic-context">
            <div class="ic-context-main">
              <span class="ic-context-label">供货商</span>
              <strong class="ic-supplier-name">{{ payloadOf(message)!.supplier }}</strong>
            </div>
            <div class="ic-context-meta">
              <div class="ic-meta-item">
                <span class="ic-context-label">到货日期</span>
                <span class="ic-meta-value tnum">{{ payloadOf(message)!.date }}</span>
              </div>
              <span class="ic-meta-sep" aria-hidden="true"></span>
              <div class="ic-meta-item">
                <span class="ic-context-label">明细</span>
                <span class="ic-meta-value tnum">{{ payloadOf(message)!.rows.length }} 行</span>
              </div>
            </div>
          </div>

          <!-- 差异/调价醒目提示条 -->
          <div
            v-if="payloadOf(message)!.changes"
            class="ic-changes"
            :class="`is-${payloadOf(message)!.changes!.tone}`"
            role="status"
          >
            <FluentIcon
              :name="payloadOf(message)!.changes!.tone === 'warn' ? 'warning' : 'info'"
              :size="14"
              class="ic-changes-icon"
            />
            <span>{{ payloadOf(message)!.changes!.text }}</span>
          </div>

          <!-- 一体化明细框体：表头 + 明细行 + 底部合计栏 -->
          <div class="ic-sheet">
            <div class="ic-table-wrap" tabindex="0" role="region" aria-label="待审核商品明细">
              <table class="ic-table" aria-label="待审核商品明细">
                <colgroup>
                  <col class="c-no">
                  <col class="c-goods">
                  <col class="c-color">
                  <col class="c-location">
                  <col class="c-qty">
                  <col v-if="payloadOf(message)!.showPrice" class="c-price">
                </colgroup>
                <thead>
                  <tr>
                    <th scope="col" class="is-no">#</th>
                    <th scope="col">商品 / 规格</th>
                    <th scope="col">色号</th>
                    <th scope="col">库位</th>
                    <th scope="col" class="is-num">数量</th>
                    <th v-if="payloadOf(message)!.showPrice" scope="col" class="is-num">成本单价</th>
                  </tr>
                </thead>
                <tbody>
                  <template v-for="(row, index) in payloadOf(message)!.rows" :key="index">
                    <tr
                      class="ic-row-main"
                      :class="[
                        rowChanged(row) ? `is-changed is-changed-${rowChanged(row)}` : '',
                        { 'has-splits': hasSplits(row) },
                      ]"
                    >
                      <td class="is-no tnum">{{ index + 1 }}</td>
                      <td class="ic-goods">
                        <div class="ic-goods-head">
                          <b :title="row.code">{{ row.code }}</b>
                          <span
                            v-for="(badge, bi) in rowBadges(row)"
                            :key="bi"
                            class="ic-row-badge"
                            :class="`is-${badge.tone}`"
                          >
                            {{ badge.text }}
                          </span>
                        </div>
                        <div
                          v-if="specTextOf(row)"
                          class="ic-goods-spec"
                          :title="specTextOf(row)"
                        >
                          {{ specTextOf(row) }}
                        </div>
                      </td>
                      <td class="ic-color" data-label="色号">
                        <span v-if="hasBatchSplits(row)" class="ic-loc-multi">
                          分 {{ row.batchSplits!.length }} 批
                        </span>
                        <span v-else-if="row.colorCode" class="ic-color-tag tnum">{{ colorLabel(row.colorCode) }}</span>
                        <span v-else class="ic-empty">—</span>
                      </td>
                      <td class="ic-location" data-label="库位">
                        <span v-if="hasLocationSplits(row)" class="ic-loc-multi">
                          分放 {{ row.locationSplits!.length }} 处
                        </span>
                        <span v-else class="ic-loc-line">{{ row.location || '—' }}</span>
                      </td>
                      <td
                        class="is-num tnum ic-measure"
                        data-label="数量"
                        :title="row.qtyFrom != null ? `应收 ${row.qtyFrom}${row.unit} → 实收 ${row.qty}${row.unit}${row.qtyReason ? `（${row.qtyReason}）` : ''}` : ''"
                      >
                        <div class="ic-value" :class="{ 'is-warn': row.qtyFrom != null }">
                          {{ row.qty }}<small>{{ row.unit }}</small>
                        </div>
                        <div v-if="row.qtyFrom != null" class="ic-diff-line">
                          <s>{{ row.qtyFrom }}</s>
                          <span v-if="row.qtyReason" class="ic-diff-reason">{{ row.qtyReason }}</span>
                        </div>
                      </td>
                      <td
                        v-if="payloadOf(message)!.showPrice"
                        class="is-num tnum ic-measure"
                        data-label="成本单价"
                        :title="row.priceFrom != null ? `默认 ${row.priceFrom} → ${row.price}（${row.priceNote}）` : ''"
                      >
                        <div class="ic-value" :class="{ 'is-brand': row.priceFrom != null }">
                          {{ row.price == null ? '—' : `¥${row.price}` }}
                        </div>
                        <div v-if="row.priceFrom != null" class="ic-diff-line">
                          <s>¥{{ row.priceFrom }}</s>
                          <span v-if="row.priceNote" class="ic-diff-note">{{ row.priceNote }}</span>
                        </div>
                      </td>
                    </tr>
                    <tr
                      v-if="hasSplits(row)"
                      class="ic-row-splits"
                      :class="[rowChanged(row) ? `is-changed is-changed-${rowChanged(row)}` : '']"
                    >
                      <td class="is-no ic-split-no" aria-hidden="true" />
                      <td :colspan="payloadOf(message)!.showPrice ? 5 : 4" class="ic-split-cell">
                        <div v-if="hasBatchSplits(row)" class="ic-split-bar">
                          <span class="ic-split-label">扣减批次</span>
                          <div class="ic-split-items">
                            <span
                              v-for="(piece, pi) in row.batchSplits"
                              :key="pi"
                              class="ic-split-item"
                            >
                              <span v-if="pi > 0" class="ic-split-sep" aria-hidden="true">·</span>
                              <span class="ic-split-loc tnum">{{ colorLabel(piece.colorCode) }}</span>
                              <span class="ic-split-qty tnum">{{ piece.qty }}<small>{{ row.unit }}</small></span>
                              <span v-if="payloadOf(message)!.showPrice && piece.price" class="ic-split-price tnum">¥{{ piece.price }}</span>
                            </span>
                          </div>
                        </div>
                        <div v-else class="ic-split-bar">
                          <span class="ic-split-label">分放明细</span>
                          <div class="ic-split-items">
                            <span
                              v-for="(piece, pi) in row.locationSplits"
                              :key="pi"
                              class="ic-split-item"
                            >
                              <span v-if="pi > 0" class="ic-split-sep" aria-hidden="true">·</span>
                              <span class="ic-split-loc">{{ piece.location }}</span>
                              <span class="ic-split-qty tnum">{{ piece.qty }}<small>{{ row.unit }}</small></span>
                            </span>
                          </div>
                        </div>
                      </td>
                    </tr>
                  </template>
                </tbody>
              </table>
            </div>

            <div class="ic-summary">
              <div class="ic-summary-meta">
                <span>共 <b class="tnum">{{ payloadOf(message)!.rows.length }}</b> 行明细</span>
                <span v-if="changedCountOf(payloadOf(message)!.rows) > 0" class="ic-summary-diff">
                  · 含 <b class="tnum">{{ changedCountOf(payloadOf(message)!.rows) }}</b> 行变动
                </span>
              </div>
              <dl class="ic-summary-totals">
                <div class="ic-total-item">
                  <dt>数量合计</dt>
                  <dd class="tnum">{{ payloadOf(message)!.totalQty }}</dd>
                </div>
                <div
                  v-if="payloadOf(message)!.showPrice && payloadOf(message)!.totalCost != null"
                  class="ic-total-item is-primary"
                >
                  <dt>成本合计</dt>
                  <dd class="tnum">¥{{ payloadOf(message)!.totalCost }}</dd>
                </div>
              </dl>
            </div>
          </div>
        </div>

        <footer class="ic-footer">
          <div class="ic-footnote">
            <FluentIcon name="info" :size="13" class="ic-footnote-icon" />
            <span>{{ payloadOf(message)!.footnote }}</span>
          </div>
          <div class="ic-actions">
            <Button class="ic-action" size="small" severity="secondary" outlined @click="rejectCallback">取消</Button>
            <Button class="ic-action" size="small" autofocus @click="acceptCallback">
              {{ payloadOf(message)!.acceptLabel }}
            </Button>
          </div>
        </footer>
      </template>
    </template>
  </ConfirmDialog>
</template>

<!-- 弹窗挂到 body 下，scoped 样式够不着，用 inbound-confirm / ic- 前缀的全局样式 -->
<style>
.inbound-confirm.p-dialog {
  width: 720px;
  max-width: calc(100vw - 32px);
  max-height: calc(100dvh - 32px);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-dialog);
  overflow: hidden;
}

/* ── 顶栏：通体白底 + 细底线，克制留白 ── */
.inbound-confirm .ic-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 20px 12px;
  flex-shrink: 0;
  background: transparent;
  border-bottom: 1px solid var(--fui-stroke-subtle);
}

.inbound-confirm .ic-title-group {
  display: flex;
  align-items: center;
  gap: 8px;
}

.inbound-confirm .ic-title-icon {
  color: var(--fui-brand);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.inbound-confirm .ic-header h3 {
  margin: 0;
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-text-1);
}

.inbound-confirm .ic-close {
  width: 28px;
  height: 28px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-3);
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}

.inbound-confirm .ic-close:hover {
  background: var(--fui-neutral-hover);
  color: var(--fui-text-1);
}

.inbound-confirm .ic-close:focus-visible,
.inbound-confirm .ic-table-wrap:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: -2px;
}

/* ── 内容区：纯白画布，用留白与细线建立层级 ── */
.inbound-confirm .ic-body {
  min-height: 0;
  padding: 16px 20px 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  overflow-y: auto;
}

/* ── 供货商与到货日期条：直接靠留白与下方明细表顶线分层，避免出现双分割线 ── */
.inbound-confirm .ic-context {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  padding: 0;
  flex-shrink: 0;
}

.inbound-confirm .ic-context-main {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.inbound-confirm .ic-context-label {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  line-height: 16px;
}

.inbound-confirm .ic-supplier-name {
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-text-1);
  line-height: 22px;
  overflow-wrap: anywhere;
}

.inbound-confirm .ic-context-meta {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-shrink: 0;
}

.inbound-confirm .ic-meta-item {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
}

.inbound-confirm .ic-meta-value {
  font-size: var(--fui-fs-base);
  font-weight: 600;
  color: var(--fui-text-1);
  line-height: 20px;
  white-space: nowrap;
}

.inbound-confirm .ic-meta-sep {
  width: 1px;
  height: 24px;
  background: var(--fui-stroke-2);
}

/* ── 变动提示：仅保留左侧语义细竖线，不用整块彩色底 ── */
.inbound-confirm .ic-changes {
  margin: 0;
  padding: 2px 0 2px 10px;
  border-left: 2px solid transparent;
  background: transparent;
  display: flex;
  align-items: flex-start;
  gap: 6px;
  flex-shrink: 0;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  line-height: 18px;
}

.inbound-confirm .ic-changes.is-warn {
  border-left-color: var(--fui-warning-fg);
  color: var(--fui-warning-fg);
}

.inbound-confirm .ic-changes.is-info {
  border-left-color: var(--fui-brand);
  color: var(--fui-brand);
}

.inbound-confirm .ic-changes-icon {
  flex: none;
  margin-top: 2px;
}

/* ── 一体化明细区（表 + 底部合计）：无左右外框，由表格顶线、合计顶线与底栏顶线单线分层 ── */
.inbound-confirm .ic-sheet {
  display: flex;
  flex-direction: column;
  min-height: 0;
  border-top: 1px solid var(--fui-stroke-2);
  border-bottom: none;
  border-left: none;
  border-right: none;
  border-radius: 0;
  background: var(--fui-neutral-bg-1);
  overflow: hidden;
}

.inbound-confirm .ic-table-wrap {
  max-height: 360px;
  min-height: 0;
  overflow: auto;
}

.inbound-confirm .ic-table {
  width: 100%;
  min-width: 560px;
  border-collapse: separate;
  border-spacing: 0;
  table-layout: fixed;
  font-size: var(--fui-fs-base);
}

/* 720 - 34 = 686px：32 + 226 + 88 + 116 + 108 + 116 */
.inbound-confirm .ic-table .c-no { width: 32px; }
.inbound-confirm .ic-table .c-goods { width: auto; }
.inbound-confirm .ic-table .c-color { width: 88px; }
.inbound-confirm .ic-table .c-location { width: 116px; }
.inbound-confirm .ic-table .c-qty { width: 108px; }
.inbound-confirm .ic-table .c-price { width: 116px; }

.inbound-confirm .ic-table th,
.inbound-confirm .ic-table td {
  padding: 8px 10px;
  color: var(--fui-text-1);
  vertical-align: middle;
  overflow-wrap: anywhere;
}

.inbound-confirm .ic-table th {
  height: 32px;
  padding: 6px 10px;
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--fui-neutral-bg-1);
  border-bottom: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-3);
  font-weight: 500;
  font-size: var(--fui-fs-sm);
  text-align: left;
  white-space: nowrap;
}

.inbound-confirm .ic-table tbody td {
  padding-top: 8px;
  padding-bottom: 8px;
  vertical-align: top;
}

.inbound-confirm .ic-table tbody tr + tr td {
  border-top: 1px solid var(--fui-stroke-subtle);
}

.inbound-confirm .ic-table tbody tr.ic-row-main.has-splits td {
  padding-bottom: 4px;
}

.inbound-confirm .ic-table tbody tr.ic-row-splits td {
  border-top: none;
  padding-top: 0;
  padding-bottom: 8px;
}

.inbound-confirm .ic-table tbody tr:hover td,
.inbound-confirm .ic-table tbody tr.ic-row-main:hover + tr.ic-row-splits td,
.inbound-confirm .ic-table tbody tr.ic-row-main:has(+ tr.ic-row-splits:hover) td {
  background: var(--fui-neutral-hover);
}

/* 变动行强调：仅用左侧 2px 细指示线与描边徽标区分，保持白底清爽 */
.inbound-confirm .ic-table tbody tr.is-changed-warn td:first-child {
  box-shadow: inset 2px 0 0 var(--fui-warning-fg);
}

.inbound-confirm .ic-table tbody tr.is-changed-brand td:first-child {
  box-shadow: inset 2px 0 0 var(--fui-brand);
}

.inbound-confirm .ic-table .is-no {
  text-align: center;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
  padding-left: 6px;
  padding-right: 4px;
}

.inbound-confirm .ic-table .is-num {
  text-align: right;
}

/* 商品 / 规格双层主次排布 */
.inbound-confirm .ic-goods-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.inbound-confirm .ic-goods-head b {
  font-size: var(--fui-fs-md);
  font-weight: 600;
  line-height: 20px;
  color: var(--fui-text-1);
}

.inbound-confirm .ic-row-badge {
  padding: 0 6px;
  border-radius: var(--fui-radius-sm);
  background: transparent;
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  line-height: 16px;
}

.inbound-confirm .ic-row-badge.is-warn {
  border: 1px solid var(--fui-warning-stroke);
  color: var(--fui-warning-fg);
}

.inbound-confirm .ic-row-badge.is-brand {
  border: 1px solid var(--fui-brand-border);
  color: var(--fui-brand);
}

.inbound-confirm .ic-goods-spec {
  margin-top: 2px;
  font-size: var(--fui-fs-sm);
  line-height: 18px;
  color: var(--fui-text-3);
}

/* 色号纯文本克制展示，不堆胶囊底色 */
.inbound-confirm .ic-color-tag {
  display: inline-block;
  color: var(--fui-text-2);
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  line-height: 18px;
}

.inbound-confirm .ic-empty {
  color: var(--fui-text-disabled);
}

/* 库位与分放横向子行 */
.inbound-confirm .ic-loc-line {
  display: inline-block;
  font-size: var(--fui-fs-sm);
  line-height: 18px;
  color: var(--fui-text-2);
}

.inbound-confirm .ic-loc-multi {
  display: inline-block;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  line-height: 18px;
  color: var(--fui-brand);
  white-space: nowrap;
}

.inbound-confirm .ic-split-bar {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 4px 8px;
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-2);
  font-size: var(--fui-fs-sm);
  line-height: 18px;
}

.inbound-confirm .ic-split-label {
  flex-shrink: 0;
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  color: var(--fui-text-3);
}

.inbound-confirm .ic-split-items {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 2px 8px;
  min-width: 0;
}

.inbound-confirm .ic-split-item {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  white-space: nowrap;
}

.inbound-confirm .ic-split-sep {
  margin-right: 4px;
  color: var(--fui-text-disabled);
}

.inbound-confirm .ic-split-loc {
  font-weight: 500;
  color: var(--fui-text-1);
}

.inbound-confirm .ic-split-qty {
  font-weight: 600;
  color: var(--fui-text-2);
}

.inbound-confirm .ic-split-price {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

/* 数量与单价 */
.inbound-confirm .ic-table td small {
  margin-left: 2px;
  font-size: var(--fui-fs-xs);
  font-weight: 400;
  color: var(--fui-text-3);
}

.inbound-confirm .ic-value {
  font-size: var(--fui-fs-md);
  font-weight: 600;
  line-height: 20px;
  color: var(--fui-text-1);
}

.inbound-confirm .ic-table .is-warn {
  color: var(--fui-warning-fg);
}

.inbound-confirm .ic-table .is-brand {
  color: var(--fui-brand);
}

.inbound-confirm .ic-diff-line {
  margin-top: 2px;
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 4px;
  font-size: var(--fui-fs-xs);
  line-height: 16px;
  color: var(--fui-text-3);
}

.inbound-confirm .ic-diff-reason {
  color: var(--fui-warning-fg);
  font-weight: 500;
}

.inbound-confirm .ic-diff-note {
  color: var(--fui-brand);
}

.inbound-confirm .tnum {
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
}

/* ── 贴合表底的合计栏：白底 + 细分隔线，靠字重与字号突显 ── */
.inbound-confirm .ic-summary {
  padding: 12px 4px 0;
  border-top: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-1);
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  flex-shrink: 0;
}

.inbound-confirm .ic-summary-meta {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}

.inbound-confirm .ic-summary-meta b {
  font-weight: 600;
  color: var(--fui-text-1);
}

.inbound-confirm .ic-summary-diff b {
  color: var(--fui-warning-fg);
}

.inbound-confirm .ic-summary-totals {
  margin: 0;
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 20px;
}

.inbound-confirm .ic-total-item {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.inbound-confirm .ic-total-item dt {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}

.inbound-confirm .ic-total-item dd {
  margin: 0;
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-text-1);
}

.inbound-confirm .ic-total-item.is-primary dd {
  color: var(--fui-brand);
}

/* ── 底栏：通体白底 + 细分隔线 ── */
.inbound-confirm .ic-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 20px;
  flex-shrink: 0;
  border-top: 1px solid var(--fui-stroke-subtle);
  background: transparent;
}

.inbound-confirm .ic-footnote {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fui-fs-xs);
  line-height: 16px;
  color: var(--fui-text-3);
}

.inbound-confirm .ic-footnote-icon {
  flex-shrink: 0;
}

.inbound-confirm .ic-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.inbound-confirm .ic-action {
  min-width: 88px;
  min-height: 32px;
  justify-content: center;
}

@media (max-width: 600px) {
  .inbound-confirm .ic-header,
  .inbound-confirm .ic-footer {
    padding: 12px 16px;
  }
  .inbound-confirm .ic-body {
    padding: 12px;
  }
  .inbound-confirm .ic-context {
    flex-direction: column;
    align-items: flex-start;
    gap: 10px;
  }
  .inbound-confirm .ic-context-meta {
    width: 100%;
    justify-content: flex-start;
  }
  .inbound-confirm .ic-meta-item {
    align-items: flex-start;
  }
  .inbound-confirm .ic-table {
    min-width: 0;
  }
  .inbound-confirm .ic-table colgroup,
  .inbound-confirm .ic-table thead {
    display: none;
  }
  .inbound-confirm .ic-table,
  .inbound-confirm .ic-table tbody {
    display: block;
  }
  .inbound-confirm .ic-table tbody tr {
    display: grid;
    grid-template-columns: 24px minmax(0, 1fr) minmax(0, 1fr);
    gap: 8px 12px;
    padding: 10px 12px;
  }
  .inbound-confirm .ic-table tbody td {
    height: auto;
    padding: 0;
    border: none;
  }
  .inbound-confirm .ic-table tbody tr + tr {
    border-top: 1px solid var(--fui-stroke-subtle);
  }
  .inbound-confirm .ic-table tbody tr.ic-row-main.has-splits {
    padding-bottom: 6px;
  }
  .inbound-confirm .ic-table tbody tr.ic-row-splits {
    border-top: none;
    padding-top: 0;
    padding-bottom: 10px;
  }
  .inbound-confirm .ic-table tbody tr.ic-row-splits .ic-split-no {
    display: none;
  }
  .inbound-confirm .ic-table tbody tr.ic-row-splits .ic-split-cell {
    grid-column: 2 / -1;
  }
  .inbound-confirm .ic-table .is-no {
    text-align: left;
    padding: 0;
  }
  .inbound-confirm .ic-goods {
    grid-column: 2 / -1;
  }
  .inbound-confirm .ic-color {
    grid-column: 2;
  }
  .inbound-confirm .ic-location {
    grid-column: 3;
  }
  .inbound-confirm .ic-color::before,
  .inbound-confirm .ic-location::before,
  .inbound-confirm .ic-measure::before {
    content: attr(data-label);
    display: block;
    margin-bottom: 4px;
    font-size: var(--fui-fs-xs);
    color: var(--fui-text-3);
  }
  .inbound-confirm .ic-measure {
    grid-column: 2;
  }
  .inbound-confirm .ic-measure + .ic-measure {
    grid-column: 3;
  }
  .inbound-confirm .ic-table .is-num {
    text-align: left;
  }
  .inbound-confirm .ic-diff-line {
    justify-content: flex-start;
  }
  .inbound-confirm .ic-footer {
    flex-direction: column;
    align-items: stretch;
  }
  .inbound-confirm .ic-actions {
    justify-content: flex-end;
  }
}

@media (max-height: 720px) {
  .inbound-confirm .ic-table-wrap {
    max-height: 240px;
  }
}
</style>
