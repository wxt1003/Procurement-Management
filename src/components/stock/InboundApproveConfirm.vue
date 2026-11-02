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
  /** 本次实际采用的库位；分放时每行一个库位及对应数量 */
  location: string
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
 * 供货商与日期独立展示，编号、品牌 / 规格、色号、库位分列，留足逐行核对的空间。
 * 长列表在表格内部滚动，表头吸附，汇总与确认按钮保持可见。
 * 数量、单价改过的行显示原值和原因，表格上方给出变动汇总。
 */
import ConfirmDialog from 'primevue/confirmdialog'
import Button from 'primevue/button'
</script>

<template>
  <ConfirmDialog :group="INBOUND_APPROVE_CONFIRM_GROUP" class="inbound-confirm" :draggable="false">
    <template #container="{ message, acceptCallback, rejectCallback }">
      <template v-if="(message as InboundApproveConfirmation).inbound">
        <header class="ic-header">
          <h3>{{ (message as InboundApproveConfirmation).inbound.header }}</h3>
          <button type="button" class="ic-close" aria-label="关闭" @click="rejectCallback">
            <FluentIcon name="dismiss" :size="16" />
          </button>
        </header>

        <div class="ic-body">
          <div class="ic-context">
            <dl class="ic-supplier">
              <dt>供货商</dt>
              <dd>{{ (message as InboundApproveConfirmation).inbound.supplier }}</dd>
            </dl>
            <dl class="ic-date">
              <dt>到货日期</dt>
              <dd class="tnum">{{ (message as InboundApproveConfirmation).inbound.date }}</dd>
            </dl>
          </div>

          <p
            v-if="(message as InboundApproveConfirmation).inbound.changes" class="ic-changes"
            :class="`is-${(message as InboundApproveConfirmation).inbound.changes!.tone}`"
          >
            <FluentIcon :name="(message as InboundApproveConfirmation).inbound.changes!.tone === 'warn' ? 'warning' : 'info'" :size="14" />
            <span>{{ (message as InboundApproveConfirmation).inbound.changes!.text }}</span>
          </p>

          <div class="ic-detail-head">
            <h4>商品明细</h4>
            <span>共 <b class="tnum">{{ (message as InboundApproveConfirmation).inbound.rows.length }}</b> 行</span>
          </div>
          <div class="ic-table-wrap" tabindex="0" role="region" aria-label="待审核商品明细">
            <table class="ic-table" aria-label="待审核商品明细">
              <colgroup>
                <col class="c-no">
                <col class="c-goods">
                <col>
                <col class="c-color">
                <col class="c-location">
                <col class="c-qty">
                <col v-if="(message as InboundApproveConfirmation).inbound.showPrice" class="c-price">
              </colgroup>
              <thead>
                <tr>
                  <th scope="col" class="is-no">#</th>
                  <th scope="col">商品编号</th>
                  <th scope="col">品牌 / 规格</th>
                  <th scope="col">色号</th>
                  <th scope="col">库位</th>
                  <th scope="col" class="is-num">数量</th>
                  <th v-if="(message as InboundApproveConfirmation).inbound.showPrice" scope="col" class="is-num">成本单价</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="(row, index) in (message as InboundApproveConfirmation).inbound.rows" :key="index"
                  :class="{ 'is-changed': row.qtyFrom != null || row.priceFrom != null }"
                >
                  <td class="is-no tnum">{{ index + 1 }}</td>
                  <td class="ic-goods" :title="row.code">
                    <b>{{ row.code }}</b>
                  </td>
                  <td class="ic-spec" :title="[row.brand, row.spec].filter(Boolean).join(' · ')">
                    {{ [row.brand, row.spec].filter(Boolean).join(' · ') || '—' }}
                  </td>
                  <td class="ic-color">{{ row.colorCode || '—' }}</td>
                  <td class="ic-location">{{ row.location }}</td>
                  <td
                    class="is-num tnum ic-measure" data-label="数量"
                    :title="row.qtyFrom != null ? `应收 ${row.qtyFrom}${row.unit} → 实收 ${row.qty}${row.unit}${row.qtyReason ? `（${row.qtyReason}）` : ''}` : ''"
                  >
                    <div class="ic-value" :class="{ 'is-warn': row.qtyFrom != null }">{{ row.qty }}<small>{{ row.unit }}</small></div>
                    <div v-if="row.qtyFrom != null" class="ic-original">原 <s>{{ row.qtyFrom }}</s></div>
                    <div v-if="row.qtyFrom != null && row.qtyReason" class="ic-row-note">{{ row.qtyReason }}</div>
                  </td>
                  <td
                    v-if="(message as InboundApproveConfirmation).inbound.showPrice" class="is-num tnum ic-measure" data-label="成本单价"
                    :title="row.priceFrom != null ? `默认 ${row.priceFrom} → ${row.price}（${row.priceNote}）` : ''"
                  >
                    <div class="ic-value" :class="{ 'is-brand': row.priceFrom != null }">{{ row.price == null ? '—' : `¥${row.price}` }}</div>
                    <div v-if="row.priceFrom != null" class="ic-original">原 <s>¥{{ row.priceFrom }}</s></div>
                    <div v-if="row.priceFrom != null && row.priceNote" class="ic-row-note">{{ row.priceNote }}</div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <dl class="ic-summary">
            <div><dt>数量合计</dt><dd class="tnum">{{ (message as InboundApproveConfirmation).inbound.totalQty }}</dd></div>
            <div v-if="(message as InboundApproveConfirmation).inbound.showPrice && (message as InboundApproveConfirmation).inbound.totalCost != null">
              <dt>成本合计</dt><dd class="tnum">¥{{ (message as InboundApproveConfirmation).inbound.totalCost }}</dd>
            </div>
          </dl>
        </div>

        <footer class="ic-footer">
          <span class="ic-footnote">{{ (message as InboundApproveConfirmation).inbound.footnote }}</span>
          <Button class="ic-action" size="small" severity="secondary" outlined @click="rejectCallback">取消</Button>
          <Button class="ic-action" size="small" autofocus @click="acceptCallback">
            {{ (message as InboundApproveConfirmation).inbound.acceptLabel }}
          </Button>
        </footer>
      </template>
    </template>
  </ConfirmDialog>
</template>

<!-- 弹窗挂到 body 下，scoped 样式够不着，用 inbound-confirm / ic- 前缀的全局样式 -->
<style>
.inbound-confirm.p-dialog {
  width: 960px;
  max-width: calc(100vw - 32px);
  max-height: calc(100dvh - 32px);
  border: none;
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: none; /* taste-skill-ignore: 显式移除 Dialog 默认阴影，静态规则误报 none */
  overflow: hidden;
}

.inbound-confirm .ic-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 24px;
  flex-shrink: 0;
  background: var(--fui-neutral-bg-2);
}
.inbound-confirm .ic-header h3 { margin: 0; font-size: var(--fui-fs-xl); font-weight: 600; color: var(--fui-text-1); }
.inbound-confirm .ic-close {
  width: 32px;
  height: 32px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-3);
  cursor: pointer;
}
.inbound-confirm .ic-close:hover { background: var(--fui-neutral-hover); color: var(--fui-text-1); }
.inbound-confirm .ic-close:focus-visible,
.inbound-confirm .ic-table-wrap:focus-visible { outline: 2px solid var(--fui-stroke-focus-1); outline-offset: -2px; }

.inbound-confirm .ic-body { min-height: 0; padding: 24px; display: flex; flex-direction: column; gap: 20px; overflow-y: auto; }

/* 先核对供货商，再核对商品；长名称完整换行，不截断关键身份信息 */
.inbound-confirm .ic-context {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: start; gap: 24px;
  padding-bottom: 20px; border-bottom: 1px solid var(--fui-stroke-subtle);
  flex-shrink: 0;
}
.inbound-confirm .ic-context dl { margin: 0; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.inbound-confirm .ic-context dt { font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.inbound-confirm .ic-context dd { margin: 0; color: var(--fui-text-1); line-height: 24px; }
.inbound-confirm .ic-supplier dd { font-size: var(--fui-fs-xl); line-height: 28px; font-weight: 600; overflow-wrap: anywhere; }
.inbound-confirm .ic-date dd { font-size: var(--fui-fs-base); white-space: nowrap; }
.inbound-confirm .ic-detail-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-shrink: 0; }
.inbound-confirm .ic-detail-head h4 { margin: 0; font-size: var(--fui-fs-base); font-weight: 600; color: var(--fui-text-1); }
.inbound-confirm .ic-detail-head > span { font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.inbound-confirm .ic-detail-head b { font-weight: 600; color: var(--fui-text-1); }

/* 960 - 48px 正文留白 = 912；40px 序号 + 160px 编号 + 248px 规格 + 80px 色号 + 128px 库位 + 128px 数量 + 128px 成本 */
/* 普通行 60px、上下各 8px 留白；长规格与调整原因自然撑高 */
.inbound-confirm .ic-table-wrap {
  max-height: 440px;
  min-height: 104px;
  flex-shrink: 1;
  overflow: auto;
  border-bottom: 1px solid var(--fui-stroke-2);
}
.inbound-confirm .ic-table { width: 100%; min-width: 640px; border-collapse: separate; border-spacing: 0; table-layout: fixed; font-size: var(--fui-fs-md); }
.inbound-confirm .ic-table .c-no { width: 40px; }
.inbound-confirm .ic-table .c-goods { width: 160px; }
.inbound-confirm .ic-table .c-color { width: 80px; }
.inbound-confirm .ic-table .c-location,
.inbound-confirm .ic-table .c-qty,
.inbound-confirm .ic-table .c-price { width: 128px; }
.inbound-confirm .ic-table th,
.inbound-confirm .ic-table td {
  padding: 12px;
  color: var(--fui-text-1);
  vertical-align: middle;
  overflow-wrap: anywhere;
}
.inbound-confirm .ic-table tbody td { height: 60px; padding-top: 8px; padding-bottom: 8px; }
.inbound-confirm .ic-table th {
  height: 40px;
  padding-top: 10px;
  padding-bottom: 10px;
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--fui-neutral-bg-1);
  border-bottom: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-3);
  font-weight: 400;
  font-size: var(--fui-fs-sm);
  text-align: left;
}
.inbound-confirm .ic-table tbody tr + tr td { border-top: 1px solid var(--fui-stroke-subtle); }
.inbound-confirm .ic-table .is-no { text-align: right; color: var(--fui-text-3); padding-right: 4px; }
.inbound-confirm .ic-table .is-num { text-align: right; }
.inbound-confirm .ic-table td small { margin-left: 4px; font-size: var(--fui-fs-sm); font-weight: 400; color: var(--fui-text-3); }
.inbound-confirm .ic-value { font-weight: 500; line-height: 20px; }
.inbound-confirm .ic-original,
.inbound-confirm .ic-row-note { margin-top: 4px; font-size: var(--fui-fs-sm); color: var(--fui-text-3); line-height: 18px; }
.inbound-confirm .ic-table .is-warn { color: var(--fui-text-1); font-weight: 600; }
.inbound-confirm .ic-table .is-brand { color: var(--fui-brand); font-weight: 600; }
.inbound-confirm .ic-goods b { font-size: var(--fui-fs-md); line-height: 20px; font-weight: 600; }
.inbound-confirm .ic-spec,
.inbound-confirm .ic-color { font-size: var(--fui-fs-base); line-height: 20px; }
.inbound-confirm .ic-spec { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.inbound-confirm .ic-location { font-size: var(--fui-fs-base); line-height: 20px; white-space: pre-line; }
.inbound-confirm .tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
.inbound-confirm .ic-summary { margin: 0; padding: 16px 20px; display: flex; justify-content: space-between; flex-wrap: wrap; gap: 12px 32px; flex-shrink: 0; background: var(--fui-neutral-bg-2); }
.inbound-confirm .ic-summary > div { display: flex; align-items: baseline; gap: 12px; }
.inbound-confirm .ic-summary dt { font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.inbound-confirm .ic-summary dd { margin: 0; font-size: var(--fui-fs-xl); font-weight: 600; color: var(--fui-text-1); overflow-wrap: anywhere; }

.inbound-confirm .ic-changes {
  margin: 0;
  padding: 0;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  flex-shrink: 0;
  font-size: var(--fui-fs-sm);
  line-height: 20px;
  color: var(--fui-text-2);
}
.inbound-confirm .ic-changes.is-info svg { color: var(--fui-brand); }
.inbound-confirm .ic-changes svg { flex: none; margin-top: 2px; }

.inbound-confirm .ic-footer {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 8px;
  padding: 16px 24px;
  flex-shrink: 0;
  border-top: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-2);
}
.inbound-confirm .ic-footnote { min-width: 0; font-size: var(--fui-fs-sm); line-height: 20px; color: var(--fui-text-3); }
.inbound-confirm .ic-action { min-width: 88px; min-height: 32px; justify-content: center; }

@media (min-width: 601px) and (max-width: 900px) {
  .inbound-confirm .ic-table .c-no { width: 32px; }
  .inbound-confirm .ic-table .c-goods { width: 112px; }
  .inbound-confirm .ic-table .c-color { width: 72px; }
  .inbound-confirm .ic-table .c-location,
  .inbound-confirm .ic-table .c-qty,
  .inbound-confirm .ic-table .c-price { width: 96px; }
}

@media (max-width: 600px) {
  .inbound-confirm .ic-header,
  .inbound-confirm .ic-footer { padding: 12px 16px; }
  .inbound-confirm .ic-body { padding: 16px; }
  .inbound-confirm .ic-context { grid-template-columns: minmax(0, 1fr); gap: 12px; }
  .inbound-confirm .ic-context .ic-date { flex-direction: row; align-items: baseline; gap: 12px; }
  .inbound-confirm .ic-close { width: 44px; height: 44px; }
  .inbound-confirm .ic-action { min-height: 44px; }
  .inbound-confirm .ic-table { min-width: 0; }
  .inbound-confirm .ic-table colgroup,
  .inbound-confirm .ic-table thead { display: none; }
  .inbound-confirm .ic-table,
  .inbound-confirm .ic-table tbody { display: block; }
  .inbound-confirm .ic-table tbody tr { display: grid; grid-template-columns: 24px minmax(0, 1fr) minmax(0, 1fr); gap: 8px 12px; padding: 12px 0; }
  .inbound-confirm .ic-table tbody td { height: auto; padding: 0; border: none; }
  .inbound-confirm .ic-table tbody tr + tr { border-top: 1px solid var(--fui-stroke-subtle); }
  .inbound-confirm .ic-table .is-no { text-align: left; padding: 0; font-size: var(--fui-fs-sm); line-height: 20px; }
  .inbound-confirm .ic-goods { grid-column: 2 / -1; }
  .inbound-confirm .ic-spec { grid-column: 2 / -1; }
  .inbound-confirm .ic-color { grid-column: 2; }
  .inbound-confirm .ic-location { grid-column: 3; }
  .inbound-confirm .ic-color::before,
  .inbound-confirm .ic-location::before { display: block; margin-bottom: 4px; font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
  .inbound-confirm .ic-color::before { content: '色号'; }
  .inbound-confirm .ic-location::before { content: '库位'; }
  .inbound-confirm .ic-measure { grid-column: 2; }
  .inbound-confirm .ic-measure + .ic-measure { grid-column: 3; }
  .inbound-confirm .ic-measure::before { content: attr(data-label); display: block; margin-bottom: 6px; font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
  .inbound-confirm .ic-table .is-num { text-align: left; }
  .inbound-confirm .ic-summary { padding: 12px; }
  .inbound-confirm .ic-summary > div { flex: 1; flex-direction: column; gap: 4px; }
  .inbound-confirm .ic-summary > div:last-child { align-items: flex-end; }
  .inbound-confirm .ic-footer { grid-template-columns: minmax(0, 1fr) auto; }
  .inbound-confirm .ic-footnote { grid-column: 1 / -1; }
  .inbound-confirm .ic-action:first-of-type { justify-self: end; }
}

@media (max-height: 720px) {
  .inbound-confirm .ic-table-wrap { max-height: 240px; }
}
</style>
