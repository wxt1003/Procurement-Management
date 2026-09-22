<script setup lang="ts">
/**
 * 销售退货录入。形态沿用销售出库单，关键差别是**必须从原单引用**，
 * 不允许凭空开退货单。
 *
 * 三条约束在界面上就体现出来，不等后端拒：
 * 1. 客户、地址、色号、单价全部随原单带出且不可改——
 *    **色号必须退回原批次**，退回来的货就是当初发出去的那批，
 *    借机换批次会让批次账乱掉；单价换了退款额就对不上。
 * 2. 每行的「本次退」上限 = 原单量 − 已退量，超了当场标红。
 * 3. 退货原因必填。
 *
 * 保存出来的是草稿，还要再过账才会真正回补库存——和出库单同一套节奏。
 */
import { computed, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import Button from 'primevue/button'
import { createSalesReturn, prepareSalesReturn } from '../../services/salesService'
import { useAppToast } from '../../composables/useAppToast'
import { formatMoney } from '../../utils/money'
import type { ReturnablePrepared, SalesOrder } from '../../types'

const props = defineProps<{
  visible: boolean
  /** 要退货的原销售出库单 */
  sourceOrder: SalesOrder | null
}>()

const emit = defineEmits<{ saved: [order: SalesOrder]; close: [] }>()

const appToast = useAppToast()

/** 原型里定的五个原因。自由填会让事后按原因归类变成不可能 */
const REASONS = ['色差', '破损', '多发', '客户取消', '规格不符']

const prepared = ref<ReturnablePrepared | null>(null)
const loading = ref(false)
const saving = ref(false)
const date = ref('')
const reason = ref('')
const remark = ref('')
/** 逐行的本次退货量，key = 原单明细行 id */
const qtyMap = ref<Record<number, string>>({})

const lines = computed(() => prepared.value?.lines ?? [])

/** 全退完了就没什么可做的，界面要直说而不是给一张全是 0 的表 */
const nothingReturnable = computed(
  () => prepared.value !== null && prepared.value.totalReturnableQty <= 0,
)

function qtyOf(lineId: number): number {
  const raw = qtyMap.value[lineId]
  if (!raw || !raw.trim()) return 0
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? n : 0
}

/** 超额的行。后端也会拒，这里先标红省一次往返 */
const overLines = computed(
  () => lines.value.filter(line => qtyOf(line.id) > line.returnableQty),
)

const totals = computed(() => {
  let qty = 0
  let cents = 0
  for (const line of lines.value) {
    const q = qtyOf(line.id)
    qty += q
    cents += Math.round(line.priceCents * q)
  }
  return { qty: Math.round(qty * 10000) / 10000, cents }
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
    prepared.value = await prepareSalesReturn(props.sourceOrder.id)
  } catch (err) {
    appToast.error('无法打开退货单', err)
    emit('close')
  } finally {
    loading.value = false
  }
})

/** 一键把某行剩余可退量填满——常见情形是整行全退 */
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
    const saved = await createSalesReturn({
      sourceOrderId: props.sourceOrder.id,
      date: date.value,
      reason: reason.value,
      remark: remark.value.trim(),
      lines: lines.value
        .filter(line => qtyOf(line.id) > 0)
        .map(line => ({ sourceItemId: line.id, qty: qtyOf(line.id) })),
    })
    appToast.success(
      '退货草稿已保存',
      `共退 ${totals.value.qty} · 退款 ¥${formatMoney(totals.value.cents / 100)}，还需过账才会回补库存`,
      4000,
    )
    emit('saved', saved)
  } catch (err) {
    appToast.error('保存失败', err)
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
      <div class="sr-head">
        <span class="sr-head-icon"><FluentIcon name="arrow-undo" :size="20" /></span>
        <div>
          <div class="sr-head-title">
            新建销售退货单
            <span class="sr-head-no">引用原单 {{ sourceOrder?.orderNo }}</span>
          </div>
          <div class="sr-head-sub">
            客户、地址、色号、单价全部随原单，不可改 · 保存后仍是草稿，需再过账才回补库存
          </div>
        </div>
      </div>
    </template>

    <div v-if="loading" class="sr-loading">
      <FluentIcon name="sync" :size="20" class="spin" />
      <span>正在读取原单可退明细...</span>
    </div>

    <div v-else-if="prepared" class="sr-body">
      <!-- 单头 -->
      <div class="sr-grid">
        <div class="sr-field">
          <label>退货日期 <span class="req">*</span></label>
          <input v-model="date" type="date" class="sr-inp" />
        </div>
        <div class="sr-field sr-span2">
          <label>客户 / 地址（随原单，不可改）</label>
          <input class="sr-inp" disabled :value="`${prepared.order.customerName} · ${prepared.order.address}`" />
        </div>
      </div>

      <div class="sr-field">
        <label>退货原因 <span class="req">*</span></label>
        <div class="sr-reasons">
          <button
            v-for="item in REASONS" :key="item"
            type="button" class="sr-reason"
            :class="{ active: reason === item }"
            @click="reason = item"
          >{{ item }}</button>
        </div>
      </div>

      <div v-if="nothingReturnable" class="sr-empty">
        <FluentIcon name="checkmark" :size="24" />
        <strong>这张单已经全部退完了</strong>
        <span>{{ prepared.order.orderNo }} 的每一行可退量都是 0，没有可退的内容</span>
      </div>

      <template v-else>
        <div class="sr-items">
          <div class="sr-items-head">
            <span><strong>可退明细</strong> · {{ lines.length }} 行</span>
            <div class="sr-items-right">
              <button type="button" class="sr-link" @click="fillAll">全部退完</button>
              <span class="sr-items-sum">
                退货量 <strong class="tnum">{{ totals.qty }}</strong>
                <span class="sr-sep">·</span>
                退款额 <strong class="tnum sr-amount">−¥{{ formatMoney(totals.cents / 100) }}</strong>
              </span>
            </div>
          </div>

          <table class="sr-table">
            <thead>
              <tr>
                <th style="width: 104px">编号</th>
                <th style="width: 92px">规格</th>
                <th class="ctr" style="width: 72px">色号</th>
                <th class="num" style="width: 78px">原单量</th>
                <th class="num" style="width: 68px">已退</th>
                <th class="num" style="width: 74px">可退</th>
                <th class="num" style="width: 104px">本次退 <span class="req">*</span></th>
                <th class="num" style="width: 78px">单价</th>
                <th class="num" style="width: 92px">退款额</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="line in lines"
                :key="line.id"
                :class="{
                  'is-over': qtyOf(line.id) > line.returnableQty,
                  'is-done': line.returnableQty <= 0,
                }"
              >
                <td class="strong tnum">{{ line.code }}</td>
                <td class="muted">{{ line.spec }}</td>
                <td class="ctr">
                  <span class="batch" :class="{ 'batch--df': line.colorCode === 'DF' }">
                    {{ line.colorCode }}
                  </span>
                </td>
                <td class="num muted">{{ line.orderedQty }}</td>
                <td class="num muted">{{ line.returnedQty || '—' }}</td>
                <td class="num strong">{{ line.returnableQty }}</td>
                <td class="num">
                  <div class="sr-qty-cell">
                    <input
                      v-model="qtyMap[line.id]"
                      class="sr-inp sr-inp--sm tnum"
                      inputmode="decimal"
                      :disabled="line.returnableQty <= 0"
                      :placeholder="line.returnableQty <= 0 ? '已退完' : '0'"
                    />
                    <button
                      v-if="line.returnableQty > 0"
                      type="button" class="sr-fill" title="填满可退量"
                      @click="fillLine(line.id, line.returnableQty)"
                    >满</button>
                  </div>
                </td>
                <td class="num muted">{{ formatMoney(line.priceCents / 100) }}</td>
                <td class="num strong">
                  {{ qtyOf(line.id) > 0 ? `−${formatMoney(line.priceCents * qtyOf(line.id) / 100)}` : '—' }}
                </td>
              </tr>
            </tbody>
          </table>

          <div v-if="overLines.length > 0" class="sr-items-warn">
            <FluentIcon name="warning" :size="13" />
            <span>
              {{ overLines.length }} 行的退货量超过了可退量（原单量 − 已退量）。
              退多了会让这张单退出去的货比当初发出去的还多。
            </span>
          </div>
          <div v-else class="sr-items-note">
            色号与单价随原单锁定：退回来的货就是当初发出去的那批，换批次会让批次账乱掉。
          </div>
        </div>

        <div class="sr-field">
          <label>备注</label>
          <input v-model="remark" class="sr-inp" placeholder="选填" />
        </div>
      </template>
    </div>

    <template #footer>
      <div class="sr-footer">
        <span class="sr-footer-hint">
          退货计入销售统计（负数）。如果这张单从头到尾就是个错误，该用的是「红冲」
        </span>
        <Button label="关闭" severity="secondary" outlined size="small" @click="emit('close')" />
        <Button v-if="!nothingReturnable" size="small" :disabled="!canSave" @click="save">
          <FluentIcon :name="saving ? 'sync' : 'save'" :size="14" :class="{ spin: saving }" />
          <span>保存草稿</span>
        </Button>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
.sr-head { display: flex; align-items: center; gap: 12px; }
.sr-head-icon {
  display: inline-flex; align-items: center; justify-content: center;
  width: 36px; height: 36px; flex-shrink: 0;
  border-radius: 10px; background: var(--fui-brand, #0F6CBD); color: #fff;
}
.sr-head-title { font-size: 16px; font-weight: 600; color: var(--fui-text-1); line-height: 24px; }
.sr-head-no {
  margin-left: 8px; font-family: var(--fui-font-number);
  font-size: 12px; font-weight: 500; color: var(--fui-text-3);
}
.sr-head-sub { font-size: 12px; color: var(--fui-text-3); line-height: 18px; }

.sr-loading {
  display: flex; align-items: center; justify-content: center; gap: 8px;
  min-height: 180px; color: var(--fui-text-3); font-size: 13px;
}
.sr-body { display: flex; flex-direction: column; gap: 14px; }

.sr-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px 14px; }
.sr-span2 { grid-column: span 2; }
.sr-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.sr-field > label { font-size: 12px; color: var(--fui-text-3); font-weight: 500; }
.req { color: var(--fui-danger-fg); }

.sr-inp {
  height: 32px; padding: 0 9px; width: 100%;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-1);
  font-family: inherit; font-size: 13px; outline: none;
  transition: border-color 0.12s ease;
}
.sr-inp:focus { border-color: var(--fui-stroke-focus-1); }
.sr-inp:disabled { background: var(--fui-neutral-bg-2); color: var(--fui-text-3); }
.sr-inp--sm { height: 26px; font-size: 12px; padding: 0 7px; }
.sr-inp.tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; text-align: right; }

.sr-reasons { display: flex; flex-wrap: wrap; gap: 6px; }
.sr-reason {
  height: 28px; padding: 0 14px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-2);
  font-family: inherit; font-size: 12px; cursor: pointer;
  transition: all 0.12s ease;
}
.sr-reason:hover { background: var(--fui-neutral-hover); }
.sr-reason.active {
  background: var(--fui-brand-subtle);
  border-color: var(--fui-brand-border);
  color: var(--fui-brand); font-weight: 600;
}

.sr-empty {
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 7px; padding: 34px; text-align: center;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg, 8px);
  background: var(--fui-neutral-bg-2);
  color: var(--fui-text-3); font-size: 12.5px;
}
.sr-empty strong { color: var(--fui-text-1); font-size: 14px; }

.sr-items {
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg, 8px);
  overflow: hidden;
}
.sr-items-head {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 9px 12px; background: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-2); font-size: 13px;
}
.sr-items-right { display: flex; align-items: center; gap: 14px; }
.sr-items-sum { font-size: 12px; color: var(--fui-text-3); }
.sr-items-sum strong { color: var(--fui-text-1); }
.sr-amount { font-size: 13.5px; color: var(--fui-danger-fg) !important; }
.sr-sep { margin: 0 7px; color: var(--fui-stroke-1); }
.sr-link {
  border: none; background: transparent; padding: 0;
  font-family: inherit; font-size: 12px; color: var(--fui-brand); cursor: pointer;
}
.sr-link:hover { text-decoration: underline; }

.sr-items-note {
  padding: 7px 12px; font-size: 11px; color: var(--fui-text-3);
  background: var(--fui-neutral-bg-2); border-top: 1px solid var(--fui-stroke-subtle);
}
.sr-items-warn {
  display: flex; align-items: flex-start; gap: 6px;
  padding: 7px 12px; font-size: 11.5px; line-height: 1.6;
  color: var(--fui-danger-fg); background: var(--fui-danger-bg);
  border-top: 1px solid var(--fui-danger-stroke);
}

.sr-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
.sr-table thead th {
  padding: 6px 9px; background: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-3); font-size: 11px; font-weight: 600;
  text-align: left; white-space: nowrap;
}
.sr-table tbody td { padding: 5px 9px; border-bottom: 1px solid var(--fui-stroke-subtle); }
.sr-table tbody tr.is-over { background: var(--fui-danger-bg); }
.sr-table tbody tr.is-done { opacity: 0.55; }
.sr-table .num, .sr-table th.num {
  text-align: right; font-family: var(--fui-font-number); font-variant-numeric: tabular-nums;
}
.sr-table .ctr, .sr-table th.ctr { text-align: center; }
.sr-table .muted { color: var(--fui-text-3); }
.sr-table .strong { font-weight: 600; color: var(--fui-text-1); }

.sr-qty-cell { display: flex; align-items: center; gap: 3px; }
.sr-fill {
  flex-shrink: 0; width: 22px; height: 26px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-2); color: var(--fui-text-3);
  font-family: inherit; font-size: 11px; cursor: pointer;
}
.sr-fill:hover { background: var(--fui-brand-subtle); color: var(--fui-brand); border-color: var(--fui-brand-border); }

.tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
.batch {
  display: inline-flex; align-items: center; height: 18px; padding: 0 6px;
  border-radius: var(--fui-radius-md, 4px);
  font-family: var(--fui-font-number); font-size: 10.5px; font-weight: 600;
  border: 1px solid var(--fui-brand-border);
  background: var(--fui-brand-subtle); color: var(--fui-brand);
}
.batch--df { border-color: var(--fui-stroke-2); background: var(--fui-neutral-bg-3); color: var(--fui-text-3); }

.sr-footer { display: flex; align-items: center; justify-content: flex-end; gap: 8px; width: 100%; }
.sr-footer-hint { flex: 1; text-align: left; font-size: 11.5px; color: var(--fui-text-3); }
</style>
