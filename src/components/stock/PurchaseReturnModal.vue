<script setup lang="ts">
/**
 * 采购退货录入：把已经入库的货退回给供应商。
 *
 * 和销售退货对称，但方向相反——**这是扣库存**，所以多一件事要盯：
 * 每行都把**当前结存**摆出来。退货量可以超过结存（那批货可能已经卖掉一部分
 * 又要退给供应商），但超了就会把账打负，界面得先说清楚，而不是让人过账后
 * 才发现库存是负的。
 *
 * 和入库单一样**没有草稿态**：建单即过账，由权限约束谁能做。
 */
import { computed, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import Button from 'primevue/button'
import { createPurchaseReturn, preparePurchaseReturn } from '../../services/stockInboundService'
import { useAppToast } from '../../composables/useAppToast'
import { formatMoney } from '../../utils/money'
import type { InboundReturnablePrepared, PurchaseReturnResult, StockInboundOrder } from '../../types'
import { useColorLabel } from '../../composables/useColorLabel'

const { colorLabel } = useColorLabel()

const props = defineProps<{
  visible: boolean
  sourceOrder: StockInboundOrder | null
}>()

const emit = defineEmits<{ saved: [result: PurchaseReturnResult]; close: [] }>()

const appToast = useAppToast()

const REASONS = ['发错货', '质量问题', '多发', '规格不符', '供应商召回']

const prepared = ref<InboundReturnablePrepared | null>(null)
const loading = ref(false)
const saving = ref(false)
const date = ref('')
const reason = ref('')
const remark = ref('')
const qtyMap = ref<Record<number, string>>({})

const lines = computed(() => prepared.value?.lines ?? [])
const nothingReturnable = computed(
  () => prepared.value !== null && prepared.value.totalReturnableQty <= 0,
)

function qtyOf(lineId: number): number {
  const raw = qtyMap.value[lineId]
  if (!raw || !raw.trim()) return 0
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? n : 0
}

/** 退货量超过入库可退量——后端会拒 */
const overLines = computed(() => lines.value.filter(line => qtyOf(line.id) > line.returnableQty))

/** 退货量超过当前结存——不拒，但会把库存打负，得显著提示 */
const negativeLines = computed(
  () => lines.value.filter(line => qtyOf(line.id) > 0 && qtyOf(line.id) > line.balanceQty),
)

const totals = computed(() => {
  let qty = 0
  let amount = 0
  for (const line of lines.value) {
    const q = qtyOf(line.id)
    qty += q
    amount += line.price * q
  }
  return { qty: Math.round(qty * 10000) / 10000, amount: Math.round(amount * 100) / 100 }
})

const canSave = computed(
  () => Boolean(reason.value) && totals.value.qty > 0 && overLines.value.length === 0 && !saving.value,
)

watch(() => props.visible, async (open) => {
  if (!open) return
  prepared.value = null
  qtyMap.value = {}
  reason.value = ''
  remark.value = ''
  date.value = new Date().toISOString().slice(0, 10)
  if (!props.sourceOrder) return

  loading.value = true
  try {
    prepared.value = await preparePurchaseReturn(props.sourceOrder.id)
  } catch (err) {
    appToast.error('无法打开退货单', err)
    emit('close')
  } finally {
    loading.value = false
  }
})

function fillLine(lineId: number, returnableQty: number) {
  qtyMap.value = { ...qtyMap.value, [lineId]: String(returnableQty) }
}

function fillAll() {
  const next: Record<number, string> = {}
  for (const line of lines.value) {
    if (line.returnableQty > 0) next[line.id] = String(line.returnableQty)
  }
  qtyMap.value = next
}

async function save() {
  if (!canSave.value || !props.sourceOrder) return
  saving.value = true
  try {
    const result = await createPurchaseReturn({
      sourceOrderId: props.sourceOrder.id,
      date: date.value,
      reason: reason.value,
      remark: remark.value.trim(),
      lines: lines.value
        .filter(line => qtyOf(line.id) > 0)
        .map(line => ({ sourceItemId: line.id, qty: qtyOf(line.id) })),
    })
    if (result.negativeLines.length > 0) {
      appToast.warn(
        `已退货 ${result.order.orderNo}，但库存转负`,
        result.negativeLines
          .map(line => `${line.code}/${colorLabel(line.colorCode)} 结存 ${line.balanceQty}`)
          .join('；'),
        7000,
      )
    } else {
      appToast.success('采购退货已过账', `${result.order.orderNo} · 共退 ${totals.value.qty}`, 4000)
    }
    emit('saved', result)
  } catch (err) {
    appToast.error('退货失败', err)
  } finally {
    saving.value = false
  }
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
    :style="{ width: '900px' }"
    :draggable="false"
    :dismissable-mask="false"
  >
    <template #header>
      <div class="pr-head">
        <span class="pr-head-icon"><FluentIcon name="arrow-undo" :size="20" /></span>
        <div>
          <div class="pr-head-title">
            采购退货
            <span class="pr-head-no">引用原入库单 {{ sourceOrder?.orderNo }}</span>
          </div>
          <div class="pr-head-sub">
            退回给供应商 · 色号与进价随原单 · <strong>保存即过账，直接扣减库存</strong>
          </div>
        </div>
      </div>
    </template>

    <div v-if="loading" class="pr-loading">
      <FluentIcon name="sync" :size="20" class="spin" />
      <span>正在读取原单可退明细...</span>
    </div>

    <div v-else-if="prepared" class="pr-body">
      <div class="pr-grid">
        <div class="pr-field">
          <label>退货日期 <span class="req">*</span></label>
          <input v-model="date" type="date" class="pr-inp" />
        </div>
        <div class="pr-field pr-span2">
          <label>供应商（随原单，不可改）</label>
          <input class="pr-inp" disabled :value="prepared.order.supplierName" />
        </div>
      </div>

      <div class="pr-field">
        <label>退货原因 <span class="req">*</span></label>
        <div class="pr-reasons">
          <button
            v-for="item in REASONS" :key="item"
            type="button" class="pr-reason"
            :class="{ active: reason === item }"
            @click="reason = item"
          >{{ item }}</button>
        </div>
      </div>

      <div v-if="nothingReturnable" class="pr-empty">
        <FluentIcon name="checkmark" :size="24" />
        <strong>这张入库单已经全部退完了</strong>
        <span>{{ prepared.order.orderNo }} 的每一行可退量都是 0</span>
      </div>

      <template v-else>
        <div class="pr-items">
          <div class="pr-items-head">
            <span><strong>可退明细</strong> · {{ lines.length }} 行</span>
            <div class="pr-items-right">
              <button type="button" class="pr-link" @click="fillAll">全部退完</button>
              <span class="pr-items-sum">
                退货量 <strong class="tnum">{{ totals.qty }}</strong>
                <span class="pr-sep">·</span>
                冲减金额 <strong class="tnum pr-amount">−¥{{ formatMoney(totals.amount) }}</strong>
              </span>
            </div>
          </div>

          <table class="pr-table">
            <thead>
              <tr>
                <th style="width: 104px">编号</th>
                <th style="width: 88px">规格</th>
                <th class="ctr" style="width: 70px">色号</th>
                <th class="num" style="width: 76px">入库量</th>
                <th class="num" style="width: 64px">已退</th>
                <th class="num" style="width: 88px">当前结存</th>
                <th class="num" style="width: 104px">本次退 <span class="req">*</span></th>
                <th class="num" style="width: 72px">进价</th>
                <th class="num" style="width: 88px">冲减</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="line in lines"
                :key="line.id"
                :class="{
                  'is-over': qtyOf(line.id) > line.returnableQty,
                  'is-negative': qtyOf(line.id) > 0 && qtyOf(line.id) > line.balanceQty
                    && qtyOf(line.id) <= line.returnableQty,
                  'is-done': line.returnableQty <= 0,
                }"
              >
                <td class="strong tnum">{{ line.code }}</td>
                <td class="muted">{{ line.spec }}</td>
                <td class="ctr">
                  <span class="batch" :class="{ 'batch--df': line.colorCode === 'DF' }">
                    {{ colorLabel(line.colorCode) }}
                  </span>
                </td>
                <td class="num muted">{{ line.receivedQty }}</td>
                <td class="num muted">{{ line.returnedQty || '—' }}</td>
                <td class="num" :class="{ 'is-low': line.balanceQty < line.returnableQty }">
                  {{ line.balanceQty }}
                </td>
                <td class="num">
                  <div class="pr-qty-cell">
                    <input
                      v-model="qtyMap[line.id]"
                      class="pr-inp pr-inp--sm tnum"
                      inputmode="decimal"
                      :disabled="line.returnableQty <= 0"
                      :placeholder="line.returnableQty <= 0 ? '已退完' : '0'"
                    />
                    <button
                      v-if="line.returnableQty > 0"
                      type="button" class="pr-fill" title="填满可退量"
                      @click="fillLine(line.id, line.returnableQty)"
                    >满</button>
                  </div>
                </td>
                <td class="num muted">{{ formatMoney(line.price) }}</td>
                <td class="num strong">
                  {{ qtyOf(line.id) > 0 ? `−${formatMoney(line.price * qtyOf(line.id))}` : '—' }}
                </td>
              </tr>
            </tbody>
          </table>

          <div v-if="overLines.length > 0" class="pr-items-warn is-danger">
            <FluentIcon name="warning" :size="13" />
            <span>
              {{ overLines.length }} 行的退货量超过了可退量（入库量 − 已退量），保存会被拒绝。
            </span>
          </div>
          <div v-else-if="negativeLines.length > 0" class="pr-items-warn">
            <FluentIcon name="warning" :size="13" />
            <span>
              {{ negativeLines.length }} 行的退货量超过了当前结存——这批货有一部分已经卖出去了。
              过账后库存会变成负数；负库存策略为「严格禁止」时这次退货会被拒绝。
            </span>
          </div>
          <div v-else class="pr-items-note">
            色号与进价随原单锁定：退回去的货就是当初进来的那批。
          </div>
        </div>

        <div class="pr-field">
          <label>备注</label>
          <input v-model="remark" class="pr-inp" placeholder="选填" />
        </div>
      </template>
    </div>

    <template #footer>
      <div class="pr-footer">
        <span class="pr-footer-hint">
          保存即过账，不留草稿。如果这张入库单本身就审错了，该用的是「红冲」
        </span>
        <Button label="关闭" severity="secondary" outlined size="small" @click="emit('close')" />
        <Button v-if="!nothingReturnable" size="small" :disabled="!canSave" @click="save">
          <FluentIcon :name="saving ? 'sync' : 'checkmark'" :size="14" :class="{ spin: saving }" />
          <span>确认退货并过账</span>
        </Button>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
.pr-head { display: flex; align-items: center; gap: 12px; }
.pr-head-icon {
  display: inline-flex; align-items: center; justify-content: center;
  width: 36px; height: 36px; flex-shrink: 0;
  border-radius: var(--fui-radius-lg); background: var(--fui-warning-fg, #BC4B09); color: var(--fui-on-brand);
}
.pr-head-title { font-size: var(--fui-fs-lg); font-weight: 600; color: var(--fui-text-1); line-height: 24px; }
.pr-head-no {
  margin-left: 8px; font-family: var(--fui-font-number);
  font-size: var(--fui-fs-sm); font-weight: 500; color: var(--fui-text-3);
}
.pr-head-sub { font-size: var(--fui-fs-sm); color: var(--fui-text-3); line-height: 18px; }

.pr-loading {
  display: flex; align-items: center; justify-content: center; gap: 8px;
  min-height: 180px; color: var(--fui-text-3); font-size: var(--fui-fs-base);
}
.pr-body { display: flex; flex-direction: column; gap: 12px; }

.pr-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px 12px; }
.pr-span2 { grid-column: span 2; }
.pr-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.pr-field > label { font-size: var(--fui-fs-sm); color: var(--fui-text-3); font-weight: 500; }
.req { color: var(--fui-danger-fg); }

.pr-inp {
  height: 32px; padding: 0 10px; width: 100%;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-1);
  font-family: inherit; font-size: var(--fui-fs-base); outline: none;
  transition: border-color 0.12s ease;
}
.pr-inp:focus { border-color: var(--fui-stroke-focus-1); }
.pr-inp:disabled { background: var(--fui-neutral-bg-2); color: var(--fui-text-3); }
.pr-inp--sm { height: 26px; font-size: var(--fui-fs-sm); padding: 0 8px; }
.pr-inp.tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; text-align: right; }

.pr-reasons { display: flex; flex-wrap: wrap; gap: 6px; }
.pr-reason {
  height: 28px; padding: 0 12px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-2);
  font-family: inherit; font-size: var(--fui-fs-sm); cursor: pointer;
  transition: all 0.12s ease;
}
.pr-reason:hover { background: var(--fui-neutral-hover); }
.pr-reason.active {
  background: var(--fui-warning-bg);
  border-color: var(--fui-warning-stroke);
  color: var(--fui-warning-fg); font-weight: 600;
}

.pr-empty {
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 8px; padding: 32px; text-align: center;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg, 8px);
  background: var(--fui-neutral-bg-2);
  color: var(--fui-text-3); font-size: var(--fui-fs-sm);
}
.pr-empty strong { color: var(--fui-text-1); font-size: var(--fui-fs-md); }

.pr-items {
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg, 8px);
  overflow: hidden;
}
.pr-items-head {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 10px 12px; background: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-2); font-size: var(--fui-fs-base);
}
.pr-items-right { display: flex; align-items: center; gap: 12px; }
.pr-items-sum { font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.pr-items-sum strong { color: var(--fui-text-1); }
.pr-amount { font-size: var(--fui-fs-base); color: var(--fui-danger-fg) !important; }
.pr-sep { margin: 0 8px; color: var(--fui-stroke-1); }
.pr-link {
  border: none; background: transparent; padding: 0;
  font-family: inherit; font-size: var(--fui-fs-sm); color: var(--fui-brand); cursor: pointer;
}
.pr-link:hover { text-decoration: underline; }

.pr-items-note {
  padding: 8px 12px; font-size: var(--fui-fs-xs); color: var(--fui-text-3);
  background: var(--fui-neutral-bg-2); border-top: 1px solid var(--fui-stroke-subtle);
}
.pr-items-warn {
  display: flex; align-items: flex-start; gap: 6px;
  padding: 8px 12px; font-size: var(--fui-fs-sm); line-height: 1.6;
  color: var(--fui-warning-fg); background: var(--fui-warning-bg);
  border-top: 1px solid var(--fui-warning-stroke);
}
.pr-items-warn.is-danger {
  color: var(--fui-danger-fg); background: var(--fui-danger-bg);
  border-top-color: var(--fui-danger-stroke);
}

.pr-table { width: 100%; border-collapse: collapse; font-size: var(--fui-fs-sm); }
.pr-table thead th {
  padding: 6px 10px; background: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-3); font-size: var(--fui-fs-xs); font-weight: 600;
  text-align: left; white-space: nowrap;
}
.pr-table tbody td { padding: 6px 10px; border-bottom: 1px solid var(--fui-stroke-subtle); }
.pr-table tbody tr.is-over { background: var(--fui-danger-bg); }
.pr-table tbody tr.is-negative { background: var(--fui-warning-bg); }
.pr-table tbody tr.is-done { opacity: 0.55; }
.pr-table .num, .pr-table th.num {
  text-align: right; font-family: var(--fui-font-number); font-variant-numeric: tabular-nums;
}
.pr-table .ctr, .pr-table th.ctr { text-align: center; }
.pr-table .muted { color: var(--fui-text-3); }
.pr-table .strong { font-weight: 600; color: var(--fui-text-1); }
.pr-table .is-low { color: var(--fui-warning-fg); font-weight: 600; }

.pr-qty-cell { display: flex; align-items: center; gap: 4px; }
.pr-fill {
  flex-shrink: 0; width: 22px; height: 26px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-2); color: var(--fui-text-3);
  font-family: inherit; font-size: var(--fui-fs-xs); cursor: pointer;
}
.pr-fill:hover { background: var(--fui-warning-bg); color: var(--fui-warning-fg); border-color: var(--fui-warning-stroke); }

.tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
.batch {
  display: inline-flex; align-items: center; height: 18px; padding: 0 6px;
  border-radius: var(--fui-radius-md, 4px);
  font-family: var(--fui-font-number); font-size: var(--fui-fs-xs); font-weight: 600;
  border: 1px solid var(--fui-brand-border);
  background: var(--fui-brand-subtle); color: var(--fui-brand);
}
.batch--df { border-color: var(--fui-stroke-2); background: var(--fui-neutral-bg-3); color: var(--fui-text-3); }

.pr-footer { display: flex; align-items: center; justify-content: flex-end; gap: 8px; width: 100%; }
.pr-footer-hint { flex: 1; text-align: left; font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
</style>
