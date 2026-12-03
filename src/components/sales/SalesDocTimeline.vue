<script setup lang="ts">
/**
 * 地址时间线：查看态放在合计下面，从新到旧列出这张单所在地址发生过的所有事。
 * 原型 prototypes/lineage.html（demo v2，2026-10-10 用户定）。
 *
 * 事件由后端拼好（backend/db/salesTimeline.ts），这里只负责说成人话：
 * 每个节点第一行「标题 + 时间」（时间紧跟标题，不右对齐），第二行详细描述。单号都能点。
 * 只有这件事本身是本单的才标「本单」；来源里带到本单的不标。先显示最近 12 条。
 * 圆点颜色：绿 出库 · 黄 退货 · 蓝 钱（收款、退款、记欠款、冲减）· 红 红冲、删除、作废 · 灰 现在。
 */
import { computed, ref, watch } from 'vue'
import type { IconName } from '../common/icons'
import type { SalesTimelineEvent } from '../../types'
import { formatMoney } from '../../utils/money'

const props = defineProps<{
  events: SalesTimelineEvent[]
  /** 当前打开的单据，用来标「本单」 */
  orderId: number
}>()

const LIMIT = 12
const showAll = ref(false)
watch(() => props.orderId, () => { showAll.value = false })

const shown = computed(() => (showAll.value ? props.events : props.events.slice(0, LIMIT)))
const hidden = computed(() => props.events.length - shown.value.length)

const yuan = (cents: number) => `${cents < 0 ? '−' : ''}¥${formatMoney(Math.abs(cents) / 100)}`
const signed = (cents: number) => `${cents > 0 ? '+' : ''}${yuan(cents)}`
const DOC_NAME = { OUT: '出库单', RETURN: '退货单', REVERSAL: '红冲单' } as const

type Tone = 'neutral' | 'stock' | 'ret' | 'money' | 'danger'
function styleOf(event: SalesTimelineEvent): { tone: Tone; icon: IconName } {
  switch (event.kind) {
    case 'POST':
      if (event.doc?.docType === 'RETURN') return { tone: 'ret', icon: 'arrow-undo' }
      if (event.doc?.docType === 'REVERSAL') return { tone: 'danger', icon: 'arrow-undo' }
      return { tone: 'stock', icon: 'box' }
    case 'PAID': case 'DEBT': case 'PAYMENT': return { tone: 'money', icon: 'money' }
    case 'WRITE_OFF': return { tone: 'money', icon: 'tag' }
    case 'TX_EDIT': return { tone: 'money', icon: 'edit' }
    case 'TX_DELETE': return { tone: 'danger', icon: 'delete' }
    case 'VOID': return { tone: 'danger', icon: 'dismiss-circle' }
    default: return { tone: 'neutral', icon: 'clock' }
  }
}

/** 流水的叫法：记欠款 / 冲减 / 收款 */
function txName(event: SalesTimelineEvent) {
  if (event.txType === 'PAYMENT') return '收款'
  if (event.txType === 'WRITE_OFF') return '减免'
  return event.amountCents < 0 ? '冲减' : '欠款'
}

function linesText(event: SalesTimelineEvent) {
  const text = event.lines.map(line => `${line.code} ${line.colorCode} ${line.qty}${line.unit ? ` ${line.unit}` : ''}`).join('、')
  return event.lineCount > event.lines.length ? `${text} 等 ${event.lineCount} 行` : text
}

const rows = computed(() => shown.value.map((event, index) => ({
  key: `${event.kind}-${event.at}-${index}`,
  event,
  ...styleOf(event),
  self: event.doc?.id === props.orderId,
})))
</script>

<template>
  <section class="sdt" aria-label="地址时间线">
    <header class="sdt-head">
      <h3>全生命周期审计</h3>
    </header>
    <ol class="sdt-list">
      <li v-for="row in rows" :key="row.key" class="sdt-item">
        <span class="sdt-dot" :class="`is-${row.tone}`"><FluentIcon :name="row.icon" :size="12" /></span>
        <div class="sdt-main">
          <!-- 第一行：标题 + 时间 -->
          <div class="sdt-line">
            <span class="sdt-title">
              <template v-if="row.event.kind === 'POST' && row.event.doc">
                {{ DOC_NAME[row.event.doc.docType] }}
                <router-link :to="`/sales-orders/${row.event.doc.id}`" class="sdt-link">{{ row.event.doc.orderNo }}</router-link>
                过账
              </template>
              <template v-else-if="row.event.kind === 'PAID' && row.event.doc">
                {{ row.event.doc.docType === 'RETURN' ? '补登退款' : '补登收款' }}
                <router-link :to="`/sales-orders/${row.event.doc.id}`" class="sdt-link">{{ row.event.doc.orderNo }}</router-link>
              </template>
              <template v-else-if="row.event.kind === 'VOID' && row.event.doc">
                作废
                <router-link :to="`/sales-orders/${row.event.doc.id}`" class="sdt-link">{{ row.event.doc.orderNo }}</router-link>
              </template>
              <template v-else-if="row.event.kind === 'DEBT'">
                {{ row.event.amountCents < 0 ? '冲减欠款' : '记入欠款' }} {{ signed(row.event.amountCents) }}
              </template>
              <template v-else-if="row.event.kind === 'PAYMENT'">收款 {{ yuan(row.event.amountCents) }}</template>
              <template v-else-if="row.event.kind === 'WRITE_OFF'">减免 {{ yuan(row.event.amountCents) }}</template>
              <template v-else-if="row.event.kind === 'TX_EDIT'">修改{{ txName(row.event) }}流水</template>
              <template v-else-if="row.event.kind === 'TX_DELETE'">
                删除{{ txName(row.event) }}流水 <s class="sdt-struck">{{ row.event.txType === 'DEBT' ? signed(row.event.amountCents) : yuan(row.event.amountCents) }}</s>
              </template>
              <template v-else-if="row.event.kind === 'LEDGER'">
                现在 ·
                <template v-if="row.event.amountCents === 0">地址账本已结清</template>
                <template v-else-if="row.event.amountCents > 0">地址账本还欠 {{ yuan(row.event.amountCents) }}</template>
                <template v-else>地址账本客户结余 {{ yuan(row.event.amountCents) }}</template>
              </template>
            </span>
            <span v-if="row.self" class="sdt-self">本单</span>
            <span v-if="row.event.at" class="sdt-time" :title="row.event.at">{{ row.event.at.slice(0, 16) }}</span>
          </div>

          <!-- 第二行：详细描述 -->
          <div class="sdt-desc">
            <template v-if="row.event.kind === 'LEDGER'">账本余额含这个地址所有单据和收款，旧系统迁来的也算在内</template>
            <template v-else>
              <span v-if="row.event.operatorName">{{ row.event.operatorName }}</span>
              <span v-else-if="row.event.fromAccount" class="sdt-muted">来自每日流水</span>
              <span v-else class="sdt-muted" title="这个操作发生在系统开始记录操作人之前">未记录操作人</span>

              <template v-if="row.event.kind === 'POST' && row.event.doc">
                <template v-if="row.event.doc.docType === 'REVERSAL'">
                  · 冲销
                  <router-link v-for="source in row.event.sources" :key="source.id" :to="`/sales-orders/${source.id}`" class="sdt-link">{{ source.orderNo }}</router-link>
                  <template v-if="row.event.reason"> · 原因「{{ row.event.reason }}」</template>
                </template>
                <template v-else>
                  <template v-if="row.event.doc.docType === 'RETURN' && row.event.reason"> · {{ row.event.reason }}</template>
                  · {{ linesText(row.event) }}
                  · <template v-if="row.event.doc.docType === 'RETURN'">退款 </template><span class="sdt-amt">{{ yuan(row.event.amountCents) }}</span>
                  <template v-if="row.event.paidAtPost"> · {{ row.event.doc.docType === 'RETURN' ? '已退款' : '已付款' }}（{{ row.event.methods.join(' + ') }}）</template>
                  <template v-else> · {{ row.event.doc.docType === 'RETURN' ? '未退款' : '未付款' }}</template>
                  <template v-if="row.event.sources.length">
                    · 来源
                    <template v-for="(source, i) in row.event.sources" :key="source.id">
                      <template v-if="i > 0">、</template>
                      <router-link :to="`/sales-orders/${source.id}`" class="sdt-link">{{ source.orderNo }}</router-link>
                    </template>
                  </template>
                </template>
              </template>

              <template v-else-if="row.event.kind === 'PAID'">
                · {{ row.event.methods.join(' + ') }} <span class="sdt-amt">{{ yuan(row.event.amountCents) }}</span>
                <template v-if="row.event.roundOffCents > 0"> · 抹零 {{ yuan(row.event.roundOffCents) }}</template>
                <template v-else-if="row.event.roundOffCents < 0"> · 向上抹零 {{ yuan(-row.event.roundOffCents) }}</template>
                <template v-if="row.event.paidDate"> · {{ row.event.doc?.docType === 'RETURN' ? '退款' : '付款' }}日期 {{ row.event.paidDate }}</template>
                <template v-if="row.event.daysAfterPost"> · 过账后 {{ row.event.daysAfterPost }} 天</template>
              </template>

              <template v-else-if="row.event.kind === 'VOID'"> · 草稿作废，没有动库存</template>

              <!-- 账本流水：挂的单据 / 旧系统单号、收款方式、过账后几天、已删除 -->
              <template v-else>
                <template v-if="row.event.kind === 'TX_EDIT'"> · 改后 <span class="sdt-amt">{{ row.event.txType === 'DEBT' ? signed(row.event.amountCents) : yuan(row.event.amountCents) }}</span></template>
                <template v-if="row.event.doc">
                  · 挂 <router-link :to="`/sales-orders/${row.event.doc.id}`" class="sdt-link">{{ row.event.doc.orderNo }}</router-link>
                </template>
                <template v-else-if="row.event.refNo"> · 挂单号 {{ row.event.refNo }}<span class="sdt-muted">（旧系统单号）</span></template>
                <template v-if="row.event.kind === 'WRITE_OFF' && row.event.method"> · {{ row.event.method }}</template>
                <template v-if="row.event.kind === 'PAYMENT' && (row.event.method || row.event.deposit)">
                  · {{ [row.event.method, row.event.deposit ? '定金抵扣' : ''].filter(Boolean).join(' · ') }}
                </template>
                <template v-if="(row.event.kind === 'DEBT' || row.event.kind === 'PAYMENT' || row.event.kind === 'WRITE_OFF') && row.event.daysAfterPost"> · 过账后 {{ row.event.daysAfterPost }} 天</template>
                <template v-if="(row.event.kind === 'DEBT' || row.event.kind === 'PAYMENT' || row.event.kind === 'WRITE_OFF') && row.event.deletedAt"> · {{ row.event.deletedAt.slice(5, 16) }} 已删除</template>
              </template>
            </template>
          </div>
        </div>
      </li>
    </ol>
    <button v-if="hidden > 0" type="button" class="sdt-more" @click="showAll = true">显示更早的 {{ hidden }} 条</button>
  </section>
</template>

<style scoped>
.sdt { border-top: 1px solid var(--fui-stroke-2); }
.sdt-head { display: flex; align-items: baseline; gap: 8px; padding: 12px 24px; }
.sdt-head h3 { margin: 0; font-size: var(--fui-fs-md); font-weight: 600; color: var(--fui-text-1); }

.sdt-list { margin: 0; padding: 4px 24px 20px; list-style: none; }
.sdt-item { position: relative; display: grid; grid-template-columns: 24px 1fr; gap: 10px; padding-bottom: 16px; }
.sdt-item:last-child { padding-bottom: 0; }
/* 竖线：从本条圆点下方连到下一条，最后一条不画 */
.sdt-item:not(:last-child)::before {
  content: '';
  position: absolute;
  left: 12px;
  top: 24px;
  bottom: 0;
  width: 1px;
  background: var(--fui-stroke-2);
}
.sdt-dot {
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-full);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-3);
}
.sdt-dot.is-stock { border-color: var(--fui-success-stroke); background: var(--fui-success-bg); color: var(--fui-success-fg); }
.sdt-dot.is-ret { border-color: var(--fui-warning-stroke); background: var(--fui-warning-bg); color: var(--fui-warning-fg); }
.sdt-dot.is-money { border-color: var(--fui-brand-border); background: var(--fui-brand-subtle); color: var(--fui-brand); }
.sdt-dot.is-danger { border-color: var(--fui-danger-stroke); background: var(--fui-danger-bg); color: var(--fui-danger-fg); }

.sdt-main { min-width: 0; padding-top: 2px; }
/* 时间紧跟在标题后面，不右对齐（10-10 用户定） */
.sdt-line { display: flex; align-items: baseline; flex-wrap: wrap; gap: 0 10px; }
.sdt-title { font-size: var(--fui-fs-base); font-weight: 500; line-height: 1.6; color: var(--fui-text-1); }
.sdt-self { padding: 0 6px; border-radius: var(--fui-radius-sm); background: var(--fui-brand-subtle); color: var(--fui-brand); font-size: var(--fui-fs-xs); font-weight: 500; }
.sdt-time { font-family: var(--fui-font-number); font-size: var(--fui-fs-sm); color: var(--fui-text-3); white-space: nowrap; }
.sdt-struck { font-weight: 400; color: var(--fui-text-3); }
.sdt-desc { margin-top: 2px; font-size: var(--fui-fs-sm); line-height: 1.6; color: var(--fui-text-2); }
.sdt-muted { color: var(--fui-text-3); }
.sdt-amt { font-family: var(--fui-font-number); color: var(--fui-text-1); }
.sdt-link { font-family: var(--fui-font-number); color: var(--fui-brand); text-decoration: none; }
.sdt-link:hover { text-decoration: underline; }
.sdt-more {
  display: block;
  /* 和节点文字左对齐：列表内边距 24 + 圆点 24 + 间隔 10 */
  margin: 0 24px 16px 48px;
  padding: 0 0 0 10px;
  border: 0;
  background: transparent;
  color: var(--fui-brand);
  font: inherit;
  font-size: var(--fui-fs-sm);
  cursor: pointer;
}
</style>
