<script setup lang="ts">
/**
 * 红冲确认。销售出库单、销售退货单与采购入库单共用——确认要素完全一样，
 * 只是库存方向不同，靠 props 区分。
 *
 * **把后果摆出来再让人确认**，而不是点完才发现库存被改了。原型里定的三条
 * 必须写在弹窗里：
 *
 * 1. 会生成哪张反向单、原单会变成什么状态（永久只读）；
 * 2. 每一行的库存变动；采购侧还要给出当前结存与「会不会转负」——
 *    **货已卖出后冲销入库单必然打负，这是最容易被忽略的一种**；
 * 3. 原单若已关联欠款或每日流水，**那边不会自动撤销**，列出来让人工处理。
 *
 * 红冲只能整单冲，所以这里没有选行这回事。
 */
import { computed, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import Button from 'primevue/button'
import { formatMoney } from '../../utils/money'
import { useColorLabel } from '../../composables/useColorLabel'

const { colorLabel } = useColorLabel()

export interface ReversalStockLine {
  code: string
  colorCode: string
  qty: number
  /** 采购侧才有：当前结存 */
  balanceQty?: number
  /** 采购侧才有：冲销后会不会转负 */
  willGoNegative?: boolean
}

export interface ReversalLinkedDebt {
  id: number
  ledgerId: number
  address: string
  amountCents: number
  date: string
}

const props = withDefaults(defineProps<{
  visible: boolean
  /** 'sales' = 销售出库单，库存回补（+）；'salesReturn' = 销售退货单、'inbound' = 采购入库单，库存扣减（−） */
  kind: 'sales' | 'salesReturn' | 'inbound'
  orderNo: string
  /** 客户名 / 供应商名 */
  partyName?: string
  stockLines: ReversalStockLine[]
  linkedDebts?: ReversalLinkedDebt[]
  /** 冲销后会转负的行数。> 0 时整个弹窗转为警告态 */
  negativeLineCount?: number
  busy?: boolean
}>(), {
  partyName: '',
  linkedDebts: () => [],
  negativeLineCount: 0,
  busy: false,
})

const emit = defineEmits<{ confirm: [payload: { reason: string; remark: string }]; close: [] }>()

/** 原型里定的六个原因。自由填会让事后按原因归类变成不可能 */
const SALES_REASONS = ['开错客户', '开错编号或色号', '数量错误', '重复开单', '客户取消', '其他']
const SALES_RETURN_REASONS = ['开错地址', '开错编号或色号', '数量错误', '重复开单', '货没退回来', '其他']
const INBOUND_REASONS = ['审核错误', '开错编号或色号', '数量错误', '重复入库', '供应商取消', '其他']
const DOC_LABEL = { sales: '销售出库单', salesReturn: '销售退货单', inbound: '采购入库单' }

const reason = ref('')
const remark = ref('')

const reasons = computed(() => ({ sales: SALES_REASONS, salesReturn: SALES_RETURN_REASONS, inbound: INBOUND_REASONS }[props.kind]))
const reversalNo = computed(() => `${props.orderNo}-R`)
/** 冲出库单把货加回来；冲退货单、冲采购入库单把货扣回去 */
const sign = computed(() => (props.kind === 'sales' ? 1 : -1))
const totalQty = computed(
  () => Math.round(props.stockLines.reduce((sum, line) => sum + line.qty, 0) * 10000) / 10000,
)
const hasNegative = computed(() => (props.negativeLineCount ?? 0) > 0)
const canConfirm = computed(() => Boolean(reason.value) && !props.busy)

// 每次打开都清空：上一次填的原因不该被下一张单继承
watch(() => props.visible, (open) => {
  if (!open) return
  reason.value = ''
  remark.value = ''
})

function confirm() {
  if (!canConfirm.value) return
  emit('confirm', { reason: reason.value, remark: remark.value.trim() })
}

function onUpdateVisible(v: boolean) {
  if (!v) emit('close')
}
</script>

<template>
  <Dialog
    :visible="visible"
    @update:visible="onUpdateVisible"
    modal
    :style="{ width: '620px' }"
    :draggable="false"
    :dismissable-mask="false"
  >
    <template #header>
      <div class="rv-head">
        <span class="rv-head-icon"><FluentIcon name="arrow-undo" :size="20" /></span>
        <div>
          <div class="rv-head-title">
            红冲{{ DOC_LABEL[kind] }}
            <span class="rv-head-no">{{ orderNo }}</span>
          </div>
          <div class="rv-head-sub">整单反向冲销 · 不能部分冲 · 原单不会被删除</div>
        </div>
      </div>
    </template>

    <div class="rv-body">
      <!-- 后果清单。这是整个弹窗存在的理由 -->
      <div class="rv-warn" :class="{ 'is-danger': hasNegative }">
        <strong>红冲会产生这些后果，确认前请核对：</strong>
        <ul>
          <li>
            生成反向单 <code>{{ reversalNo }}</code>，
            原单 <code>{{ orderNo }}</code> 标记为「已红冲」且<strong>永久只读</strong>。
          </li>
          <li>
            {{ sign > 0 ? '回补' : '扣减' }}库存
            <strong class="tnum">{{ sign > 0 ? '+' : '−' }}{{ totalQty }}</strong>
            （共 {{ stockLines.length }} 行，见下表）。
          </li>
          <li v-if="kind === 'salesReturn'">
            原退货单<strong>不再计入销售统计</strong>，也不再算进这个地址的「已退」——那部分可以重新退。
            如果货退回来后又重新发给了客户，该开的是<strong>出库单</strong>而不是红冲。
          </li>
          <li v-else-if="kind === 'inbound'">
            对应的进货记录<strong>回到待审核</strong>，待审核卡片重新出现：录错了可以到进货管理改数量、编号后重新审核入库，
            但<strong>不能删除</strong>。如果货真的进过库、要退给供应商，该用的是<strong>采购退货</strong>而不是红冲。
          </li>
          <li v-else>
            <strong>不计入销售统计</strong>——原单与冲销单在报表里互相抵消。
            如果货真的出去过又回来了，该用的是<strong>退货</strong>而不是红冲。
          </li>
          <li v-if="linkedDebts.length > 0">
            原单已关联 {{ linkedDebts.length }} 笔欠款流水，
            <strong>那边不会自动撤销</strong>，需要你手工处理（见下方列表）。
          </li>
        </ul>
      </div>

      <!-- 采购侧「货已卖出后冲销」= 必然打负，单独拎出来 -->
      <div v-if="hasNegative" class="rv-negative">
        <FluentIcon name="warning" :size="14" />
        <span>
          有 <strong>{{ negativeLineCount }}</strong> 行冲销后库存会变成负数——
          {{ kind === 'inbound'
            ? '这批货已经卖出去了，再冲销当初的入库单，账面就会出现负库存。'
            : '退回来的货已经又卖出去了，再冲销这张退货单，账面就会出现负库存。' }}
          负库存策略为「严格禁止」时这次红冲会被拒绝。
        </span>
      </div>

      <!-- 库存变动 -->
      <div class="rv-block">
        <div class="rv-block-head">库存变动</div>
        <table class="rv-table">
          <thead>
            <tr>
              <th style="width: 110px">编号</th>
              <th class="ctr" style="width: 76px">色号</th>
              <th class="num" style="width: 90px">变动</th>
              <th v-if="sign < 0" class="num" style="width: 90px">当前结存</th>
              <th v-if="sign < 0" class="num" style="width: 90px">冲销后</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(line, index) in stockLines"
              :key="index"
              :class="{ 'is-negative': line.willGoNegative }"
            >
              <td class="strong tnum">{{ line.code }}</td>
              <td class="ctr">
                <span class="batch" :class="{ 'batch--df': line.colorCode === 'DF' }">{{ colorLabel(line.colorCode) }}</span>
              </td>
              <td class="num strong" :class="sign > 0 ? 'is-in' : 'is-out'">
                {{ sign > 0 ? '+' : '−' }}{{ line.qty }}
              </td>
              <td v-if="sign < 0" class="num muted">{{ line.balanceQty }}</td>
              <td v-if="sign < 0" class="num strong" :class="{ 'is-out': line.willGoNegative }">
                {{ Math.round(((line.balanceQty ?? 0) - line.qty) * 10000) / 10000 }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- 关联欠款。为什么不自动撤销，写在下面 -->
      <div v-if="linkedDebts.length > 0" class="rv-block">
        <div class="rv-block-head">关联的欠款流水 · 需要你手工处理</div>
        <table class="rv-table">
          <thead>
            <tr>
              <th>地址账本</th>
              <th class="tnum" style="width: 100px">日期</th>
              <th class="num" style="width: 110px">金额</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="debt in linkedDebts" :key="debt.id">
              <td>{{ debt.address || `账本 #${debt.ledgerId}` }}</td>
              <td class="tnum muted">{{ debt.date }}</td>
              <td class="num strong">¥{{ formatMoney(debt.amountCents / 100) }}</td>
            </tr>
          </tbody>
        </table>
        <div class="rv-note">
          <strong>为什么不自动撤销</strong>：这笔欠款可能已经被部分收款核销过，
          自动撤销会破坏已完成的收款记录。红冲完请到「地址账本」里自行处理。
        </div>
      </div>

      <!-- 原因必填 -->
      <div class="rv-field">
        <label>红冲原因 <span class="req">*</span></label>
        <div class="rv-reasons">
          <button
            v-for="item in reasons" :key="item"
            type="button" class="rv-reason"
            :class="{ active: reason === item }"
            @click="reason = item"
          >{{ item }}</button>
        </div>
      </div>

      <div class="rv-field">
        <label>补充说明</label>
        <input v-model="remark" class="rv-inp" placeholder="选填，会写进审计日志" />
      </div>
    </div>

    <template #footer>
      <div class="rv-footer">
        <span class="rv-footer-hint">原单不会被删除，两张单互相指向，审计可追溯</span>
        <Button label="取消" severity="secondary" outlined size="small" @click="emit('close')" />
        <Button size="small" severity="danger" :disabled="!canConfirm" @click="confirm">
          <FluentIcon :name="busy ? 'sync' : 'arrow-undo'" :size="14" :class="{ spin: busy }" />
          <span>确认红冲</span>
        </Button>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
.rv-head { display: flex; align-items: center; gap: 12px; }
.rv-head-icon {
  display: inline-flex; align-items: center; justify-content: center;
  width: 36px; height: 36px; flex-shrink: 0;
  border-radius: var(--fui-radius-lg); background: var(--fui-danger-fg, #BC1010); color: var(--fui-on-brand);
}
.rv-head-title { font-size: var(--fui-fs-lg); font-weight: 600; color: var(--fui-text-1); line-height: 24px; }
.rv-head-no {
  margin-left: 8px; font-family: var(--fui-font-number);
  font-size: var(--fui-fs-sm); font-weight: 500; color: var(--fui-text-3);
}
.rv-head-sub { font-size: var(--fui-fs-sm); color: var(--fui-text-3); line-height: 18px; }

.rv-body { display: flex; flex-direction: column; gap: 12px; }

.rv-warn {
  padding: 10px 12px;
  border: 1px solid var(--fui-warning-stroke);
  border-radius: var(--fui-radius-md, 6px);
  background: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
  font-size: var(--fui-fs-sm); line-height: 1.75;
}
.rv-warn.is-danger {
  border-color: var(--fui-danger-stroke);
  background: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
}
.rv-warn ul { margin: 6px 0 0; padding-left: 16px; }
.rv-warn li { margin-bottom: 4px; }
.rv-warn code {
  font-family: var(--fui-font-number); font-size: var(--fui-fs-sm);
  padding: 2px 6px; border-radius: var(--fui-radius-sm);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-1);
}

.rv-negative {
  display: flex; align-items: flex-start; gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--fui-danger-stroke);
  border-radius: var(--fui-radius-md, 6px);
  background: var(--fui-danger-bg); color: var(--fui-danger-fg);
  font-size: var(--fui-fs-sm); line-height: 1.7;
}
.rv-negative :deep(svg) { flex-shrink: 0; margin-top: 2px; }

.rv-block {
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md, 6px);
  overflow: hidden;
}
.rv-block-head {
  padding: 8px 12px; font-size: var(--fui-fs-sm); font-weight: 600; color: var(--fui-text-2);
  background: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-2);
}
.rv-note {
  padding: 8px 12px; font-size: var(--fui-fs-xs); line-height: 1.7; color: var(--fui-text-3);
  background: var(--fui-neutral-bg-2);
  border-top: 1px solid var(--fui-stroke-subtle);
}

.rv-table { width: 100%; border-collapse: collapse; font-size: var(--fui-fs-sm); }
.rv-table thead th {
  padding: 6px 10px; background: var(--fui-neutral-bg-1);
  border-bottom: 1px solid var(--fui-stroke-subtle);
  color: var(--fui-text-3); font-size: var(--fui-fs-xs); font-weight: 600;
  text-align: left; white-space: nowrap;
}
.rv-table tbody td { padding: 6px 10px; border-bottom: 1px solid var(--fui-stroke-subtle); }
.rv-table tbody tr:last-child td { border-bottom: none; }
.rv-table tbody tr.is-negative { background: var(--fui-danger-bg); }
.rv-table .num, .rv-table th.num {
  text-align: right; font-family: var(--fui-font-number); font-variant-numeric: tabular-nums;
}
.rv-table .ctr, .rv-table th.ctr { text-align: center; }
.rv-table .muted { color: var(--fui-text-3); }
.rv-table .strong { font-weight: 600; color: var(--fui-text-1); }
.rv-table .is-in { color: var(--fui-success-fg); }
.rv-table .is-out { color: var(--fui-danger-fg); }

.rv-field { display: flex; flex-direction: column; gap: 6px; }
.rv-field > label { font-size: var(--fui-fs-sm); color: var(--fui-text-3); font-weight: 500; }
.req { color: var(--fui-danger-fg); }

.rv-reasons { display: flex; flex-wrap: wrap; gap: 6px; }
.rv-reason {
  height: 28px; padding: 0 12px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-2);
  font-family: inherit; font-size: var(--fui-fs-sm); cursor: pointer;
  transition: all 0.12s ease;
}
.rv-reason:hover { background: var(--fui-neutral-hover); }
.rv-reason.active {
  background: var(--fui-danger-bg);
  border-color: var(--fui-danger-stroke);
  color: var(--fui-danger-fg); font-weight: 600;
}

.rv-inp {
  height: 32px; padding: 0 10px; width: 100%;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-1);
  font-family: inherit; font-size: var(--fui-fs-base); outline: none;
}
.rv-inp:focus { border-color: var(--fui-stroke-focus-1); }

.tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
.batch {
  display: inline-flex; align-items: center; height: 18px; padding: 0 6px; white-space: nowrap;
  border-radius: var(--fui-radius-md, 4px);
  font-family: var(--fui-font-number); font-size: var(--fui-fs-xs); font-weight: 600;
  border: 1px solid var(--fui-brand-border);
  background: var(--fui-brand-subtle); color: var(--fui-brand);
}
.batch--df { border-color: var(--fui-stroke-2); background: var(--fui-neutral-bg-3); color: var(--fui-text-3); }

.rv-footer { display: flex; align-items: center; justify-content: flex-end; gap: 8px; width: 100%; }
.rv-footer-hint { flex: 1; text-align: left; font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
</style>
