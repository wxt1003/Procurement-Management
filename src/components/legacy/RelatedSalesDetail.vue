<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { getSalesOrder } from '../../services/salesService'
import type { SalesOrder } from '../../types'
import { formatMoney } from '../../utils/money'
import { errMsg } from '../../utils/errors'

const props = defineProps<{ orderId: number }>()
const emit = defineEmits<{ close: [] }>()
const order = ref<SalesOrder | null>(null)
const error = ref('')

watch(() => props.orderId, async id => {
  order.value = null
  error.value = ''
  try {
    const value = await getSalesOrder(id)
    if (id === props.orderId) order.value = value
  } catch (e) {
    if (id === props.orderId) error.value = errMsg(e, '读取单据失败')
  }
}, { immediate: true })

const yuan = (cents: number) => `¥${formatMoney(cents / 100)}`

const itemsSubtotalCents = computed(() =>
  (order.value?.items ?? []).reduce((sum, item) => sum + item.amountCents, 0),
)

const docTypeMeta = computed(() => {
  const o = order.value
  if (!o || o.docType === 'REVERSAL') return null
  return o.docType === 'RETURN'
    ? { label: '销售退货', tone: 'ret' }
    : { label: '销售出库', tone: 'out' }
})

const statusMeta = computed(() => {
  const o = order.value
  if (!o) return null
  if (o.docType === 'REVERSAL') return { label: '红冲单', tone: 'danger' }
  if (o.reversedById) return { label: '已红冲', tone: 'danger' }
  if (o.status === 'DRAFT') return { label: '草稿', tone: 'neutral' }
  if (o.status === 'VOID') return { label: '已作废', tone: 'danger' }
  return { label: '已过账', tone: 'success' }
})
</script>

<template>
  <div class="rsd">
    <div class="rsd-top">
      <button type="button" class="rsd-back" data-back @click="emit('close')">
        <FluentIcon name="arrow-left" :size="14" />
        <span>返回列表</span>
      </button>
      <div class="rsd-title-wrap">
        <h2 class="tnum">{{ order?.orderNo || (order?.status === 'DRAFT' ? '草稿单据' : '单据详情') }}</h2>
        <template v-if="order">
          <span v-if="docTypeMeta" class="rsd-doc-type" :class="`is-${docTypeMeta.tone}`">{{ docTypeMeta.label }}</span>
          <span v-if="statusMeta" class="rsd-status" :class="`is-${statusMeta.tone}`">{{ statusMeta.label }}</span>
        </template>
      </div>
    </div>

    <div v-if="error" class="rsd-empty is-error" role="alert">{{ error }}</div>
    <div v-else-if="!order" class="rsd-empty">正在读取…</div>

    <template v-else>
      <dl class="rsd-info">
        <div>
          <dt>单据日期</dt>
          <dd class="tnum">{{ order.date }}</dd>
        </div>
        <div>
          <dt>客户</dt>
          <dd>{{ order.isWalkIn ? '散客' : order.customerName }}</dd>
        </div>
        <div>
          <dt>仓库</dt>
          <dd>{{ order.warehouseName || '—' }}</dd>
        </div>
        <div>
          <dt>收货人</dt>
          <dd :class="{ 'is-empty': !order.recipient }">{{ order.recipient || '—' }}</dd>
        </div>
        <div>
          <dt>收货电话</dt>
          <dd class="tnum" :class="{ 'is-empty': !order.recipientPhone }">{{ order.recipientPhone || '—' }}</dd>
        </div>
        <div v-if="order.paymentMethod">
          <dt>结算方式</dt>
          <dd>{{ order.paymentMethod }}</dd>
        </div>
        <div class="wide">
          <dt>送货地址</dt>
          <dd :class="{ 'is-empty': !order.address }">{{ order.address || '—' }}</dd>
        </div>
        <div v-if="order.sourceOrderNo">
          <dt>来源单号</dt>
          <dd class="tnum">{{ order.sourceOrderNo }}</dd>
        </div>
        <div v-if="order.reversedByNo">
          <dt>红冲单号</dt>
          <dd class="tnum">{{ order.reversedByNo }}</dd>
        </div>
        <div v-if="order.reason" class="wide">
          <dt>{{ order.docType === 'REVERSAL' ? '红冲原因' : '退货原因' }}</dt>
          <dd>{{ order.reason }}</dd>
        </div>
        <div v-if="order.remark" class="wide">
          <dt>备注</dt>
          <dd>{{ order.remark }}</dd>
        </div>
      </dl>

      <section class="rsd-section">
        <div class="rsd-sec-head">
          <h3>商品明细</h3>
          <span class="rsd-sec-meta tnum">{{ order.items?.length ?? 0 }} 项 · 数量 {{ order.totalQty }}</span>
        </div>
        <div class="rsd-scroll">
          <table class="rsd-table">
            <thead>
              <tr>
                <th scope="col">编号 / 规格</th>
                <th scope="col">色号</th>
                <th scope="col" class="num">数量</th>
                <th scope="col" class="num">单价</th>
                <th scope="col" class="num">金额</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in order.items" :key="item.id">
                <td>
                  <div class="rsd-item-code tnum">{{ item.code }}</div>
                  <div v-if="item.spec" class="rsd-item-spec">{{ item.spec }}</div>
                  <div v-if="item.remark" class="rsd-item-note">备注：{{ item.remark }}</div>
                </td>
                <td :class="{ 'is-empty': !item.colorCode }">{{ item.colorCode || '—' }}</td>
                <td class="num">{{ item.qty }} <span class="rsd-unit">{{ item.unit }}</span></td>
                <td class="num">{{ yuan(item.priceCents) }}</td>
                <td class="num rsd-amount" :class="{ 'is-neg': item.amountCents < 0 }">{{ yuan(item.amountCents) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <div class="rsd-totals">
        <dl class="rsd-totals-list">
          <template v-if="order.fees?.length">
            <div class="rsd-total-row">
              <dt>货款小计</dt>
              <dd class="num">{{ yuan(itemsSubtotalCents) }}</dd>
            </div>
            <div v-for="(fee, index) in order.fees" :key="index" class="rsd-total-row">
              <dt>{{ fee.name }}</dt>
              <dd class="num" :class="{ 'is-neg': fee.amountCents < 0 }">{{ yuan(fee.amountCents) }}</dd>
            </div>
          </template>
          <div class="rsd-total-row is-grand" :class="{ 'has-border': Boolean(order.fees?.length) }">
            <dt>合计</dt>
            <dd class="num" :class="{ 'is-neg': order.totalCents < 0 }">{{ yuan(order.totalCents) }}</dd>
          </div>
        </dl>
      </div>
    </template>
  </div>
</template>

<style scoped>
.rsd {
  padding: 16px;
  color: var(--fui-text-1);
  font-family: var(--fui-font-base);
}

.tnum {
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
}

/* ── 顶部返回与单号标题 ── */
.rsd-top {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
}

.rsd-back {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 10px 0 8px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-2);
  font: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease;
}
.rsd-back:hover {
  background: var(--fui-neutral-hover);
  color: var(--fui-text-1);
  border-color: var(--fui-stroke-1);
}

.rsd-title-wrap {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  width: 100%;
}

.rsd-title-wrap h2 {
  margin: 0;
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-text-1);
  line-height: 1.3;
  overflow-wrap: anywhere;
}

/* 单据类型 & 状态 chip：柔和淡底无边框胶囊，与老系统单据详情（.lg-type / .lg-red）统一 */
.rsd-doc-type {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 20px;
  padding: 0 8px;
  border: none;
  border-radius: var(--fui-radius-full);
  background: var(--fui-neutral-bg-3);
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  line-height: 1;
  color: var(--fui-text-2);
  white-space: nowrap;
}
.rsd-doc-type::before {
  content: '';
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  opacity: 0.85;
  flex-shrink: 0;
}
.rsd-doc-type.is-out { background: var(--fui-info-bg); color: var(--fui-info-fg); }
.rsd-doc-type.is-ret { background: var(--fui-warning-bg); color: var(--fui-warning-fg); }

.rsd-status {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 8px;
  border: none;
  border-radius: var(--fui-radius-full);
  background: var(--fui-neutral-bg-3);
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  line-height: 1;
  color: var(--fui-text-3);
  white-space: nowrap;
}
.rsd-status.is-success { background: var(--fui-success-bg); color: var(--fui-success-fg); }
.rsd-status.is-danger { background: var(--fui-danger-bg); color: var(--fui-danger-fg); }

/* ── 单据抬头信息（ERPNext 网格 + 上下细分割线） ── */
.rsd-info {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px 16px;
  padding: 12px 0;
  margin: 12px 0 16px;
  border-top: 1px solid var(--fui-stroke-2);
  border-bottom: 1px solid var(--fui-stroke-2);
}
.rsd-info > div { min-width: 0; }
.rsd-info dt {
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  color: var(--fui-text-3);
  line-height: 1.3;
}
.rsd-info dd {
  margin: 2px 0 0;
  font-size: var(--fui-fs-base);
  font-weight: 500;
  color: var(--fui-text-1);
  line-height: 1.45;
  overflow-wrap: anywhere;
}
.rsd-info dd.is-empty { color: var(--fui-text-disabled); font-weight: 400; }
.wide { grid-column: 1 / -1; }

/* ── 商品明细表（纯白表头 + 细线分割） ── */
.rsd-sec-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}
.rsd-sec-head h3 {
  margin: 0;
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  color: var(--fui-text-1);
}
.rsd-sec-meta {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.rsd-scroll { overflow-x: auto; }
.rsd-table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--fui-fs-sm);
}
.rsd-table th {
  height: 32px;
  padding: 6px 8px;
  background: var(--fui-neutral-bg-1);
  border-top: 1px solid var(--fui-stroke-2);
  border-bottom: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  text-align: left;
  white-space: nowrap;
}
.rsd-table th.num { text-align: right; }
.rsd-table td {
  padding: 10px 8px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  vertical-align: top;
  color: var(--fui-text-2);
}
.rsd-table th:first-child,
.rsd-table td:first-child { padding-left: 4px; }
.rsd-table th:last-child,
.rsd-table td:last-child { padding-right: 4px; }
.rsd-table tbody tr:hover td { background: var(--fui-neutral-hover); }
.rsd-table td.is-empty { color: var(--fui-text-disabled); }

.rsd-item-code {
  font-size: var(--fui-fs-base);
  font-weight: 500;
  color: var(--fui-text-1);
  line-height: 1.4;
}
.rsd-item-spec {
  margin-top: 2px;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  line-height: 1.4;
}
.rsd-item-note {
  margin-top: 2px;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-2);
  line-height: 1.4;
}

.num {
  text-align: right;
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.rsd-unit { color: var(--fui-text-3); font-size: var(--fui-fs-xs); }
.rsd-amount { font-weight: 500; color: var(--fui-text-1); }
.is-neg { color: var(--fui-danger-fg); }

/* ── 右对齐合计区 ── */
.rsd-totals {
  display: flex;
  justify-content: flex-end;
  margin-top: 12px;
}
.rsd-totals-list {
  width: 100%;
  max-width: 240px;
  margin: 0;
}
.rsd-total-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
  padding: 4px;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}
.rsd-total-row dt { font-weight: 400; }
.rsd-total-row dd { margin: 0; color: var(--fui-text-2); }
.rsd-total-row.is-grand {
  padding: 8px 4px 0;
  color: var(--fui-text-1);
  font-size: var(--fui-fs-base);
  font-weight: 600;
}
.rsd-total-row.is-grand.has-border {
  margin-top: 6px;
  border-top: 1px solid var(--fui-stroke-2);
}
.rsd-total-row.is-grand dt { font-weight: 600; }
.rsd-total-row.is-grand dd {
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-text-1);
}
.rsd-total-row.is-grand dd.is-neg { color: var(--fui-danger-fg); }

.rsd-empty {
  padding: 32px 12px;
  text-align: center;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}
.rsd-empty.is-error { color: var(--fui-danger-fg); }

.rsd-back:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: 2px;
}

@media (max-width: 540px) {
  .rsd-info { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
