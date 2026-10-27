<script setup lang="ts">
/**
 * 采购入库单据详情页面（替代原有的抽屉展示）
 *
 * 覆盖三种采购单据类型：
 * 1. 采购入库单（IN）—— 审核验收入库后生成，已实际扣减/增加库存
 * 2. 采购退货单（RETURN）—— 从原入库单发起，退回给供应商
 * 3. 红冲冲销单（REVERSAL）—— 整单冲销作废原入库单
 *
 * 遵循 ERPNext 工业级纸张凭单设计：
 * · 全幅通透单据纸张，7px 状态指示圆点
 * · 自动呈现关联单据（原单跳转、红冲冲销关系）
 * · 支持原单一键发起退货或红冲
 * · 「打印」出纸质单据（M5，版式见 InboundPrintSheet），给存档和供应商对账用
 */
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Button from 'primevue/button'
import PurchaseReturnModal from '../components/stock/PurchaseReturnModal.vue'
import ReversalConfirmModal, { type ReversalStockLine } from '../components/common/ReversalConfirmModal.vue'
import InboundPrintSheet from '../components/print/InboundPrintSheet.vue'
import { useDocPrint } from '../composables/useDocPrint'
import {
  getInboundOrder,
  previewInboundReversal,
  reverseInboundOrder,
} from '../services/stockInboundService'
import { usePermissions } from '../composables/usePermissions'
import { useAppToast } from '../composables/useAppToast'
import { useCurrentWarehouse } from '../composables/useCurrentWarehouse'
import { formatMoney, rmbUpper } from '../utils/money'
import type {
  InboundDocType,
  InboundReversalPreview,
  StockInboundItem,
  StockInboundOrder,
} from '../types'
import { useColorLabel } from '../composables/useColorLabel'
import type { IconName } from '../components/common/icons'

const { colorLabel } = useColorLabel()

const route = useRoute()
const router = useRouter()
const appToast = useAppToast()
const { canCreateOutbound, canViewCost, has } = usePermissions()

const canReverse = computed(() => has('stock.reverse'))
/** 所有作业只针对顶栏的当前仓库：别的仓库的入库单不能在这里退货 / 红冲（都会扣那个仓库的库存） */
const { currentWarehouseId, ensureCurrentWarehouse } = useCurrentWarehouse()
const warehouseMismatch = computed(() =>
  Boolean(order.value?.warehouseId) && order.value!.warehouseId !== currentWarehouseId.value)
const mismatchTitle = computed(() => `这张单属于「${order.value?.warehouseName ?? ''}」，先在顶栏把当前仓库切换过去`)

const order = ref<StockInboundOrder | null>(null)
const loading = ref(false)

const returnVisible = ref(false)
const reversalVisible = ref(false)
const reversalPreview = ref<InboundReversalPreview | null>(null)
const reversalBusy = ref(false)

const orderId = computed(() => Number(route.params.id) || 0)

/* ── 打印 ── */
const { printDocument } = useDocPrint()
const PRINT_LABEL = { IN: '采购入库单', RETURN: '采购退货单', REVERSAL: '入库红冲单' } as const
async function printOrder() {
  const target = order.value
  if (!target) return
  await printDocument(`${PRINT_LABEL[target.docType] ?? '采购入库单'}-${target.orderNo}`, () => nextTick())
}

const DOC_CONFIG: Record<InboundDocType, { label: string; icon: IconName }> = {
  IN: { label: '采购入库单', icon: 'box' },
  RETURN: { label: '采购退货单', icon: 'arrow-undo' },
  REVERSAL: { label: '采购红冲单', icon: 'dismiss-circle' },
}

const docMeta = computed<{ label: string; icon: IconName }>(() => {
  if (!order.value) return { label: '单据详情', icon: 'receipt' }
  return DOC_CONFIG[order.value.docType] || { label: '单据详情', icon: 'receipt' }
})

async function fetchOrder() {
  if (!orderId.value) return
  loading.value = true
  try {
    order.value = await getInboundOrder(orderId.value)
  } catch (err) {
    appToast.error('获取单据详情失败', err)
    goBack()
  } finally {
    loading.value = false
  }
}

function goBack() {
  void router.push({ path: '/stock-inbound', query: { tab: 'orders' } })
}

function copyOrderNo() {
  if (!order.value?.orderNo) return
  navigator.clipboard.writeText(order.value.orderNo).then(() => {
    appToast.success('已复制单号', order.value?.orderNo, 2000)
  })
}

/* ── 快捷退货 ── */
function openReturn() {
  if (!order.value || warehouseMismatch.value) return
  returnVisible.value = true
}

async function onReturnSaved() {
  returnVisible.value = false
  appToast.success('退货已完成', '已生成采购退货单并扣减库存')
  await fetchOrder()
}

/* ── 快捷红冲 ── */
async function openReversal() {
  if (!order.value || warehouseMismatch.value) return
  try {
    reversalPreview.value = await previewInboundReversal(order.value.id)
    reversalVisible.value = true
  } catch (err) {
    appToast.error('该单据暂不可红冲', err)
  }
}

async function doReverse(payload: { reason: string; remark: string }) {
  const preview = reversalPreview.value
  if (!preview) return
  reversalBusy.value = true
  try {
    const result = await reverseInboundOrder(preview.order.id, payload)
    reversalVisible.value = false
    if (result.negativeLines.length > 0) {
      appToast.warn(
        `已红冲 ${result.reversal.orderNo}，但库存转负`,
        result.negativeLines.map(l => `${l.code}/${colorLabel(l.colorCode)} 结存 ${l.balanceQty}`).join('；'),
        8000,
      )
    } else {
      appToast.success('已红冲', `${preview.order.orderNo} → ${result.reversal.orderNo}`, 4000)
    }
    await fetchOrder()
  } catch (err) {
    appToast.error('红冲失败', err)
  } finally {
    reversalBusy.value = false
  }
}

const reversalStockLines = computed<ReversalStockLine[]>(() => {
  return reversalPreview.value?.stockLines ?? []
})

watch(orderId, () => { void fetchOrder() })
onMounted(() => { void ensureCurrentWarehouse(); void fetchOrder() })

/** 分放的库位明细 tooltip（全局 rich-tooltip 版式，styles/stat-tooltip.css）。库位名是用户录的，拼进 HTML 前要转义 */
const escapeHtml = (text: string) => text.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[ch]!))
function locationTooltip(item: StockInboundItem) {
  const rows = (item.locationSplits ?? []).map(piece =>
    `<div class="tt-row"><span class="tt-label">${escapeHtml(piece.location)}</span>`
    + `<span class="tt-val tnum">${piece.qty} ${escapeHtml(item.unit)}</span></div>`).join('')
  return {
    value: `<div class="tt-card"><div class="tt-title">分放 ${item.locationSplits!.length} 处</div>${rows}</div>`,
    escape: false,
    class: 'rich-tooltip',
    showDelay: 120,
  }
}
</script>

<template>
  <div class="inbound-order-detail-page">
    <div class="detail-container">
      <!-- 页面顶部导航栏 -->
      <nav class="detail-nav-bar">
        <button type="button" class="back-btn" @click="goBack">
          <FluentIcon name="arrow-left" :size="14" />
          <span>返回采购入库台账</span>
        </button>
        <span class="nav-divider">/</span>
        <div class="crumb-text">
          <span>进销存</span><span>/</span>
          <span>采购入库</span><span>/</span>
          <span>{{ docMeta.label }}</span>
        </div>
      </nav>

      <div v-if="loading" class="detail-loading">
        <FluentIcon name="sync" :size="24" class="spin" />
        <span>正在载入单据数据...</span>
      </div>

      <div v-else-if="order" class="detail-canvas">
        <!-- 凭单实体纸张卡片 -->
        <article class="doc-sheet">
          <!-- 凭单页眉 -->
          <header class="sheet-header">
            <div class="header-main">
              <div class="type-tag">
                <FluentIcon :name="docMeta.icon" :size="13" />
                <span>{{ docMeta.label }}</span>
              </div>
              <div class="title-row">
                <h1 class="order-no tnum">{{ order.orderNo }}</h1>
                <!-- 状态指示圆点 -->
                <div class="status-wrap">
                  <span v-if="order.reversedById > 0" class="status-dot is-danger" title="此单已被冲销作废">
                    <i class="dot" /> 已红冲
                  </span>
                  <span v-else-if="order.docType === 'REVERSAL'" class="status-dot is-danger">
                    <i class="dot" /> 冲销单 (有效)
                  </span>
                  <span v-else-if="order.docType === 'RETURN'" class="status-dot is-warn">
                    <i class="dot" /> 采购退货已出库
                  </span>
                  <span v-else class="status-dot is-done">
                    <i class="dot" /> 已审核入库
                  </span>
                </div>
              </div>
            </div>

            <!-- 操作按钮组 -->
            <div class="header-actions">
              <Button size="small" severity="secondary" outlined @click="copyOrderNo">
                <FluentIcon name="copy" :size="13" />
                <span>复制单号</span>
              </Button>
              <Button size="small" severity="secondary" outlined title="打印这张单据" @click="printOrder">
                <FluentIcon name="print" :size="13" />
                <span>打印</span>
              </Button>
              <template v-if="order.docType === 'IN' && !order.reversedById">
                <Button
                  size="small" severity="secondary" outlined
                  :disabled="!canCreateOutbound || warehouseMismatch"
                  :title="warehouseMismatch ? mismatchTitle : canCreateOutbound ? '把货退回给供应商' : '需要「创建出库单」权限'"
                  @click="openReturn"
                >
                  <FluentIcon name="arrow-undo" :size="13" />
                  <span>开采购退货</span>
                </Button>
                <Button
                  size="small" severity="danger" outlined
                  :disabled="!canReverse || warehouseMismatch"
                  :title="warehouseMismatch ? mismatchTitle : canReverse ? '整单作废冲销这张入库单' : '需要「红冲单据」权限'"
                  @click="openReversal"
                >
                  <FluentIcon name="dismiss-circle" :size="13" />
                  <span>整单红冲</span>
                </Button>
              </template>
            </div>
          </header>

          <!-- 血缘关系轻量横幅 (Connections Callout) -->
          <div v-if="order.sourceOrderNo || order.reversedById > 0" class="connections-banner">
            <div v-if="order.sourceOrderNo" class="banner-item">
              <FluentIcon name="link" :size="13" class="banner-icon" />
              <span>引用原入库单：</span>
              <router-link :to="`/stock-inbound/orders/${order.sourceOrderId}`" class="link-no tnum">
                {{ order.sourceOrderNo }}
              </router-link>
              <span v-if="order.reason" class="reason-chip">原因：{{ order.reason }}</span>
            </div>
            <div v-if="order.reversedById > 0" class="banner-item is-reversal">
              <FluentIcon name="arrow-undo" :size="13" class="banner-icon is-danger" />
              <span>已被冲销单红冲：</span>
              <router-link :to="`/stock-inbound/orders/${order.reversedById}`" class="link-no tnum">
                {{ order.reversedByNo }}
              </router-link>
              <span class="reversal-tip">（原单已冻结，对应库存已全量扣减冲回）</span>
            </div>
          </div>

          <!-- 单头元数据三栏布局 (Grid) -->
          <section class="doc-meta-section">
            <div class="meta-grid">
              <div class="meta-col">
                <div class="meta-field">
                  <span class="field-lbl">供应商名称</span>
                  <span class="field-val strong">{{ order.supplierName || '—' }}</span>
                </div>
                <div class="meta-field">
                  <span class="field-lbl">业务日期</span>
                  <span class="field-val tnum">{{ order.date }}</span>
                </div>
              </div>

              <div class="meta-col">
                <div class="meta-field">
                  <span class="field-lbl">入库仓库</span>
                  <span class="field-val">{{ order.warehouseName || '默认仓库' }}</span>
                </div>
                <div class="meta-field">
                  <span class="field-lbl">审核确权时间</span>
                  <span class="field-val tnum muted">{{ order.approvedAt || '—' }}</span>
                </div>
              </div>

              <div class="meta-col">
                <div class="meta-field">
                  <span class="field-lbl">审核人</span>
                  <span class="field-val">{{ order.approvedByName || '系统管理员' }}</span>
                </div>
                <div class="meta-field">
                  <span class="field-lbl" title="入库的货来自哪张采购单；调货记录没有单号">来源单号</span>
                  <span class="field-val source-nos">
                    <router-link
                      v-for="po in order.purchaseOrders" :key="po.id"
                      :to="`/purchase/orders/${po.id}`" class="link-no tnum" title="打开这张采购单"
                    >{{ po.orderNo }}</router-link>
                    <span v-if="order.hasDirectRecords" class="muted">调货记录</span>
                    <span v-if="!order.purchaseOrders.length && !order.hasDirectRecords" class="muted">—</span>
                  </span>
                </div>
              </div>
            </div>

            <!-- 备注可能很长，单独占一整行 -->
            <div class="meta-field meta-remark">
              <span class="field-lbl">单据备注</span>
              <span class="field-val muted">{{ order.remark || '无备注' }}</span>
            </div>
          </section>

          <!-- 物料明细子表 (Child Table) -->
          <section class="items-table-section">
            <div class="section-title-bar">
              <span class="title">入库物料明细</span>
              <span class="hint">共 {{ order.items?.length ?? 0 }} 行物料记录 · 已过账不可篡改</span>
            </div>

            <div class="table-scroll-wrap">
              <table class="doc-items-table">
                <thead>
                  <tr>
                    <th class="num" style="width: 44px">#</th>
                    <th style="width: 140px">商品编号</th>
                    <th>规格 / 品牌</th>
                    <th style="width: 90px">色号批次</th>
                    <th style="width: 100px">存放库位</th>
                    <th class="num" style="width: 90px">{{ order.docType === 'RETURN' ? (order.sourceOrderId ? '原入库量' : '应退数量') : '应收数量' }}</th>
                    <th class="num" style="width: 90px">{{ order.docType === 'RETURN' ? '退货实发' : '实收数量' }}</th>
                    <th class="num" style="width: 80px">收货差异</th>
                    <th style="width: 130px">差异原因</th>
                    <template v-if="canViewCost">
                      <th class="num" style="width: 110px">入库成本单价</th>
                      <th class="num" style="width: 120px">金额小计</th>
                    </template>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(item, idx) in order.items ?? []" :key="item.id">
                    <td class="num muted">{{ idx + 1 }}</td>
                    <td class="strong tnum">{{ item.code }}</td>
                    <td>{{ item.spec || '—' }}</td>
                    <td>
                      <span class="batch-badge" :class="{ 'is-df': item.colorCode === 'DF' }">
                        {{ colorLabel(item.colorCode) }}
                      </span>
                    </td>
                    <!-- 分放到几处：只写「多处存放」，悬停列出各库位多少 -->
                    <td v-if="(item.locationSplits?.length ?? 0) > 1">
                      <span v-tooltip.top="locationTooltip(item)" class="multi-loc" tabindex="0">多处存放</span>
                    </td>
                    <td v-else :class="{ muted: !item.location }">{{ item.location || '—' }}</td>
                    <td class="num muted tnum">{{ item.orderedQty }} <small>{{ item.unit }}</small></td>
                    <td class="num strong tnum" :class="order.docType === 'RETURN' ? 'is-out' : 'is-in'">
                      {{ order.docType === 'RETURN' ? '−' : '+' }}{{ item.receivedQty }} <small>{{ item.unit }}</small>
                    </td>
                    <td class="num tnum" :class="{ 'is-diff': item.diffQty !== 0, muted: item.diffQty === 0 }">
                      {{ item.diffQty === 0 ? '—' : (item.diffQty > 0 ? `+${item.diffQty}` : item.diffQty) }}
                    </td>
                    <td :class="{ muted: !item.diffReason }">{{ item.diffReason || '—' }}</td>
                    <template v-if="canViewCost">
                      <td class="num tnum">¥{{ formatMoney(item.costPrice) }}</td>
                      <td class="num strong tnum">¥{{ formatMoney(item.costPrice * item.receivedQty) }}</td>
                    </template>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <!-- 凭单尾部合计区 (Totals Ledger) -->
          <footer class="doc-totals-footer">
            <div class="totals-left">
              <div class="summary-line">
                <span>物料种类：</span><strong class="tnum">{{ order.items?.length ?? 0 }}</strong> 种
              </div>
              <div class="summary-line">
                <span>合计实收数量：</span><strong class="tnum">{{ order.totalQty }}</strong> 片
              </div>
              <div v-if="order.diffQty !== 0" class="summary-line" style="color: var(--fui-warning-fg)">
                <span>收货差异累计：</span><strong class="tnum">{{ order.diffQty }}</strong> 片
              </div>
            </div>

            <div v-if="canViewCost && order.totalCost != null" class="totals-right">
              <div class="grand-total-row">
                <span class="label">入库成本合计</span>
                <span class="amount tnum">¥{{ formatMoney(order.totalCost) }}</span>
              </div>
              <div class="in-words-row">
                大写：{{ rmbUpper(order.totalCost * 100) }}
              </div>
            </div>
          </footer>
        </article>
      </div>
    </div>

    <!-- 采购退货录入弹窗 -->
    <PurchaseReturnModal
      :visible="returnVisible"
      :source-order="order"
      @saved="onReturnSaved"
      @close="returnVisible = false"
    />

    <!-- 红冲确认弹窗 -->
    <ReversalConfirmModal
      v-if="order"
      :visible="reversalVisible"
      kind="inbound"
      :order-no="order.orderNo"
      :party-name="order.supplierName"
      :stock-lines="reversalStockLines"
      :negative-line-count="reversalPreview?.negativeLineCount ?? 0"
      :busy="reversalBusy"
      @confirm="doReverse"
      @close="reversalVisible = false"
    />

    <!-- 打印版式：屏幕上不显示，打印时才露出来 -->
    <InboundPrintSheet v-if="order" :order="order" />
  </div>
</template>

<style scoped>
.inbound-order-detail-page {
  flex: 1; min-height: 0;
  overflow-y: auto;
  background-color: var(--fui-page-bg);
  font-family: var(--fui-font-base);
  color: var(--fui-text-2);
  padding: 16px 20px 48px;
  -webkit-font-smoothing: antialiased;
}

.detail-container {
  max-width: 1140px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* ── 顶部导航栏 ── */
.detail-nav-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  padding: 2px 4px;
}
.back-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: none;
  background: transparent;
  color: var(--fui-brand);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  cursor: pointer;
  padding: 4px 8px;
  border-radius: var(--fui-radius-md, 4px);
  transition: background-color 0.12s ease;
}
.back-btn:hover {
  background-color: var(--fui-brand-subtle);
}
.nav-divider { color: var(--fui-stroke-1); }
.crumb-text { display: flex; align-items: center; gap: 6px; }

.detail-loading {
  min-height: 320px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-base);
}

/* ── 单据纸张主体（Paper Canvas） ── */
.doc-sheet {
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg, 8px);
  overflow: hidden;
}

/* 凭单页眉 */
.sheet-header {
  padding: 20px 32px 16px;
  border-bottom: 1px solid var(--fui-stroke-2);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.header-main {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.type-tag {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  color: var(--fui-text-3);
}
.title-row {
  display: flex;
  align-items: center;
  gap: 12px;
}
.order-no {
  margin: 0;
  font-size: var(--fui-fs-xl);
  font-weight: 600;
  letter-spacing: -0.015em;
  color: var(--fui-text-1);
  line-height: 1.2;
}

/* ERPNext 7px 状态指示原点 */
.status-wrap { display: inline-flex; align-items: center; }
.status-dot {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  white-space: nowrap;
}
.status-dot .dot {
  width: 7px; height: 7px; border-radius: 50%; display: inline-block;
}
.status-dot.is-done { color: var(--fui-success-fg); }
.status-dot.is-done .dot { background: var(--fui-success-fg); }
.status-dot.is-warn { color: var(--fui-warning-fg); }
.status-dot.is-warn .dot { background: var(--fui-warning-fg); }
.status-dot.is-danger { color: var(--fui-danger-fg); }
.status-dot.is-danger .dot { background: var(--fui-danger-fg); }

.header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

/* 关联关系横幅 */
.connections-banner {
  padding: 10px 32px;
  background: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-2);
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: var(--fui-fs-sm);
}
.banner-item {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--fui-text-2);
}
.banner-icon { color: var(--fui-brand); }
.banner-icon.is-danger { color: var(--fui-danger-fg); }
.link-no {
  color: var(--fui-brand);
  font-weight: 600;
  text-decoration: underline;
  cursor: pointer;
}
.reason-chip {
  padding: 2px 8px;
  border-radius: var(--fui-radius-sm, 3px);
  background: var(--fui-neutral-bg-3);
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
}
.reversal-tip { color: var(--fui-danger-fg); font-size: var(--fui-fs-sm); }

/* 单头元数据区 */
.doc-meta-section {
  padding: 24px 32px;
  border-bottom: 1px solid var(--fui-stroke-2);
}
.meta-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 16px 32px;
}
.meta-col {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.meta-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.field-lbl {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}
.field-val {
  font-size: var(--fui-fs-base);
  color: var(--fui-text-1);
}
.field-val.strong { font-weight: 600; }
.field-val.muted { color: var(--fui-text-3); }
.field-val .muted { color: var(--fui-text-3); }
.source-nos { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; }
.meta-remark { margin-top: 16px; }
/* 备注保留换行，长文本折行 */
.meta-remark .field-val { white-space: pre-wrap; word-break: break-word; }

/* 物料明细子表 */
.items-table-section {
  border-bottom: 1px solid var(--fui-stroke-2);
}
.section-title-bar {
  padding: 12px 32px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-bottom: 1px solid var(--fui-stroke-subtle);
}
.section-title-bar .title {
  font-size: var(--fui-fs-base);
  font-weight: 600;
  color: var(--fui-text-1);
}
.section-title-bar .hint {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}

.table-scroll-wrap {
  width: 100%;
  overflow-x: auto;
}
.doc-items-table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--fui-fs-base);
}
.doc-items-table th {
  height: 34px;
  padding: 0 12px;
  background: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-2);
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  color: var(--fui-text-3);
  text-align: left;
  white-space: nowrap;
}
.doc-items-table th:first-child, .doc-items-table td:first-child { padding-left: 32px; }
.doc-items-table th:last-child, .doc-items-table td:last-child { padding-right: 32px; }

.doc-items-table td {
  height: 40px;
  padding: 0 12px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  color: var(--fui-text-2);
  vertical-align: middle;
}
.doc-items-table tbody tr:hover td {
  background-color: var(--fui-neutral-hover);
}

.doc-items-table .num {
  text-align: right;
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
}
.doc-items-table .tnum {
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
}
.doc-items-table .strong { font-weight: 600; color: var(--fui-text-1); }
.doc-items-table .muted { color: var(--fui-text-3); }
.doc-items-table .is-in { color: var(--fui-success-fg); }
.doc-items-table .is-out { color: var(--fui-danger-fg); }
.doc-items-table .is-diff { color: var(--fui-warning-fg); font-weight: 600; }

.multi-loc {
  border-bottom: 1px dashed var(--fui-text-3);
  cursor: help;
}

.batch-badge {
  display: inline-flex;
  white-space: nowrap;
  align-items: center;
  height: 19px;
  padding: 0 6px;
  border-radius: var(--fui-radius-sm, 3px);
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
  border: 1px solid var(--fui-brand-border);
}
.batch-badge.is-df {
  color: var(--fui-text-disabled);
  background: transparent;
  border-color: transparent;
}

/* 凭单尾部合计 */
.doc-totals-footer {
  padding: 20px 32px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 32px;
  background: var(--fui-neutral-bg-1);
}
.totals-left {
  display: flex;
  align-items: center;
  gap: 24px;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}
.summary-line strong {
  color: var(--fui-text-1);
  font-size: var(--fui-fs-md);
  font-family: var(--fui-font-number);
}
.totals-right {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
}
.grand-total-row {
  display: flex;
  align-items: baseline;
  gap: 12px;
}
.grand-total-row .label {
  font-size: var(--fui-fs-base);
  color: var(--fui-text-3);
}
.grand-total-row .amount {
  font-size: var(--fui-fs-xl);
  font-weight: 600;
  color: var(--fui-text-1);
  font-family: var(--fui-font-number);
}
.in-words-row {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}

.spin { animation: spin 1s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }

@media (max-width: 900px) {
  .meta-grid { grid-template-columns: 1fr; gap: 12px; }
  .doc-totals-footer { flex-direction: column; align-items: flex-start; }
  .totals-right { align-items: flex-start; }
}
</style>
