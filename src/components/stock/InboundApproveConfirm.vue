<script lang="ts">
import type { ConfirmationOptions } from 'primevue/confirmationoptions'

/** 只接这个 group 的 confirm.require，和全局默认的确认框分开 */
export const INBOUND_APPROVE_CONFIRM_GROUP = 'inbound-approve'

export interface InboundApproveConfirmRow {
  /** 编号 */
  code: string
  /** 品牌 · 规格 · 色号，空的不显示；跟在编号后面同一行，放不下就省略号 */
  detail: string
  /** 数量（已格式化） */
  qty: string
  unit: string
  /** 实收和应收不一样时的应收量；没变为 null */
  qtyFrom: string | null
  /** 差异原因（破损、少发…），悬停看 */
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
 * 按 ERPNext 的对话框做：标题栏 + 关闭、正文是一张紧凑表格、底栏右边一个主按钮。
 * 每个商品只占一行（28px），编号后面跟灰字的品牌 · 规格 · 色号，放不下省略号（悬停看全）；
 * 表头、合计行固定，超过约 8 行时表格内部滚动，十几行的车弹窗也不会撑高。
 * 数量、单价改过的行：原值划掉放在前面、新值着色（数量黄、单价蓝，同卡片），悬停看原因；表格上方一条变动汇总。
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
            <FluentIcon name="dismiss" :size="14" />
          </button>
        </header>

        <div class="ic-body">
          <dl class="ic-meta">
            <div><dt>供货商</dt><dd>{{ (message as InboundApproveConfirmation).inbound.supplier }}</dd></div>
            <div><dt>到货日期</dt><dd class="tnum">{{ (message as InboundApproveConfirmation).inbound.date }}</dd></div>
            <div><dt>明细</dt><dd class="tnum">{{ (message as InboundApproveConfirmation).inbound.rows.length }} 行</dd></div>
          </dl>

          <p
            v-if="(message as InboundApproveConfirmation).inbound.changes" class="ic-changes"
            :class="`is-${(message as InboundApproveConfirmation).inbound.changes!.tone}`"
          >
            <FluentIcon :name="(message as InboundApproveConfirmation).inbound.changes!.tone === 'warn' ? 'warning' : 'info'" :size="14" />
            <span>{{ (message as InboundApproveConfirmation).inbound.changes!.text }}</span>
          </p>

          <div class="ic-table-wrap">
            <table class="ic-table">
              <colgroup>
                <col class="c-no">
                <col>
                <col class="c-qty">
                <col v-if="(message as InboundApproveConfirmation).inbound.showPrice" class="c-price">
              </colgroup>
              <thead>
                <tr>
                  <th class="is-no">#</th>
                  <th>商品信息</th>
                  <th class="is-num">数量</th>
                  <th v-if="(message as InboundApproveConfirmation).inbound.showPrice" class="is-num">单价</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="(row, index) in (message as InboundApproveConfirmation).inbound.rows" :key="index"
                  :class="{ 'is-changed': row.qtyFrom != null || row.priceFrom != null }"
                >
                  <td class="is-no tnum">{{ index + 1 }}</td>
                  <td class="ic-goods" :title="row.detail ? `${row.code} · ${row.detail}` : row.code">
                    <b>{{ row.code }}</b><span v-if="row.detail">{{ row.detail }}</span>
                  </td>
                  <td
                    class="is-num tnum"
                    :title="row.qtyFrom != null ? `应收 ${row.qtyFrom}${row.unit} → 实收 ${row.qty}${row.unit}${row.qtyReason ? `（${row.qtyReason}）` : ''}` : ''"
                  >
                    <s v-if="row.qtyFrom != null" class="ic-from">{{ row.qtyFrom }}</s>
                    <span :class="{ 'is-warn': row.qtyFrom != null }">{{ row.qty }}</span><small>{{ row.unit }}</small>
                  </td>
                  <td
                    v-if="(message as InboundApproveConfirmation).inbound.showPrice" class="is-num tnum"
                    :title="row.priceFrom != null ? `默认 ${row.priceFrom} → ${row.price}（${row.priceNote}）` : ''"
                  >
                    <s v-if="row.priceFrom != null" class="ic-from">{{ row.priceFrom }}</s>
                    <span :class="{ 'is-brand': row.priceFrom != null }">{{ row.price == null ? '—' : row.price }}</span>
                  </td>
                </tr>
              </tbody>
              <tfoot>
                <tr>
                  <td />
                  <td>合计</td>
                  <td class="is-num tnum">{{ (message as InboundApproveConfirmation).inbound.totalQty }}</td>
                  <td v-if="(message as InboundApproveConfirmation).inbound.showPrice" class="is-num tnum">
                    {{ (message as InboundApproveConfirmation).inbound.totalCost == null ? '' : `¥${(message as InboundApproveConfirmation).inbound.totalCost}` }}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

        </div>

        <footer class="ic-footer">
          <span class="ic-footnote">{{ (message as InboundApproveConfirmation).inbound.footnote }}</span>
          <Button size="small" severity="secondary" outlined @click="rejectCallback">取消</Button>
          <Button size="small" autofocus @click="acceptCallback">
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
  width: 640px;
  max-width: calc(100vw - 32px);
  border: none;
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-dialog);
  overflow: hidden;
}

.inbound-confirm .ic-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid var(--fui-stroke-2);
}
.inbound-confirm .ic-header h3 { margin: 0; font-size: var(--fui-fs-md); font-weight: 600; color: var(--fui-text-1); }
.inbound-confirm .ic-close {
  width: 24px;
  height: 24px;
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

.inbound-confirm .ic-body { padding: 12px 16px 16px; display: flex; flex-direction: column; gap: 12px; }

/* 单据头：一行三栏的「标签 / 值」，像 ERPNext 表单的只读字段 */
.inbound-confirm .ic-meta { margin: 0; display: flex; gap: 24px; font-size: var(--fui-fs-sm); }
.inbound-confirm .ic-meta > div { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.inbound-confirm .ic-meta dt { color: var(--fui-text-3); }
.inbound-confirm .ic-meta dd { margin: 0; font-weight: 500; color: var(--fui-text-1); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

/* 表格：28px 一行，表头、合计行贴住上下边，中间滚动（约 8 行高） */
.inbound-confirm .ic-table-wrap {
  max-height: 300px;
  overflow-y: auto;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
}
.inbound-confirm .ic-table { width: 100%; border-collapse: separate; border-spacing: 0; table-layout: fixed; font-size: var(--fui-fs-sm); }
.inbound-confirm .ic-table .c-no { width: 32px; }
.inbound-confirm .ic-table .c-qty { width: 128px; }
.inbound-confirm .ic-table .c-price { width: 120px; }
.inbound-confirm .ic-table th,
.inbound-confirm .ic-table td {
  height: 28px;
  padding: 0 8px;
  color: var(--fui-text-1);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.inbound-confirm .ic-table th {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-3);
  font-weight: 500;
  text-align: left;
}
.inbound-confirm .ic-table tbody tr + tr td { border-top: 1px solid var(--fui-stroke-subtle); }
.inbound-confirm .ic-table tbody tr:hover td { background: var(--fui-neutral-hover); }
.inbound-confirm .ic-table tfoot td {
  position: sticky;
  bottom: 0;
  background: var(--fui-neutral-bg-2);
  border-top: 1px solid var(--fui-stroke-2);
  font-weight: 600;
}
.inbound-confirm .ic-table .is-no { text-align: right; color: var(--fui-text-3); padding-right: 4px; }
.inbound-confirm .ic-table .is-num { text-align: right; }
.inbound-confirm .ic-table td small { margin-left: 2px; font-size: var(--fui-fs-xs); color: var(--fui-text-3); }
.inbound-confirm .ic-table tbody tr.is-changed td { background: var(--fui-neutral-bg-2); }
.inbound-confirm .ic-from { margin-right: 6px; font-size: var(--fui-fs-xs); color: var(--fui-text-3); }
.inbound-confirm .ic-table .is-warn { color: var(--fui-warning-fg); font-weight: 600; }
.inbound-confirm .ic-table .is-brand { color: var(--fui-brand); font-weight: 600; }
.inbound-confirm .ic-goods b { font-weight: 600; }
.inbound-confirm .ic-goods span { margin-left: 8px; color: var(--fui-text-3); }
.inbound-confirm .tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }

.inbound-confirm .ic-changes {
  margin: 0;
  padding: 6px 10px;
  display: flex;
  align-items: center;
  gap: 6px;
  border-radius: var(--fui-radius-md);
  font-size: var(--fui-fs-sm);
}
.inbound-confirm .ic-changes.is-warn { background: var(--fui-warning-bg); color: var(--fui-warning-fg); }
.inbound-confirm .ic-changes.is-info { background: var(--fui-brand-subtle); color: var(--fui-brand); }
.inbound-confirm .ic-changes svg { flex: none; }

.inbound-confirm .ic-footer {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 16px;
  border-top: 1px solid var(--fui-stroke-2);
}
.inbound-confirm .ic-footnote { flex: 1; min-width: 0; font-size: var(--fui-fs-xs); color: var(--fui-text-3); }
.inbound-confirm .ic-footer .p-button { min-width: 72px; justify-content: center; }
</style>
