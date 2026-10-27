<script setup lang="ts">
/**
 * 入库单明细抽屉：入库单 / 退货单 / 红冲单共用。
 * 入库单一经过账就不可修改，这里只读展示，没有可编辑的东西。
 */
import { ref, watch } from 'vue'
import { getInboundOrder } from '../../services/stockInboundService'
import { useAppToast } from '../../composables/useAppToast'
import type { StockInboundOrder } from '../../types'
import { useColorLabel } from '../../composables/useColorLabel'
import { inboundLocationText } from '../../domain/inboundReview'

const { colorLabel } = useColorLabel()

const props = defineProps<{
  /** 要看的单据 id；null = 关闭 */
  orderId: number | null
}>()

const emit = defineEmits<{ close: [] }>()

const appToast = useAppToast()
const order = ref<StockInboundOrder | null>(null)

watch(() => props.orderId, async id => {
  order.value = null
  if (!id) return
  try {
    const loaded = await getInboundOrder(id)
    // 加载期间又点了别的单，丢弃过期结果
    if (props.orderId === id) order.value = loaded
  } catch (err) {
    appToast.error('打不开这张单', err)
    emit('close')
  }
}, { immediate: true })
</script>

<template>
  <Teleport to="body">
    <div v-if="orderId && order" class="fui-drawer-mask" @click.self="emit('close')">
      <aside class="fui-drawer">
        <header class="fui-drawer-head">
          <div>
            <div class="fui-drawer-title">{{ order.orderNo }}</div>
            <div class="fui-drawer-sub">
              {{ order.date }} · {{ order.supplierName }} · {{ order.warehouseName }}
            </div>
          </div>
          <button type="button" class="fui-drawer-close" @click="emit('close')">
            <FluentIcon name="dismiss" :size="16" />
          </button>
        </header>

        <div v-if="order.sourceOrderNo || order.reversedByNo" class="fui-drawer-links">
          <span v-if="order.sourceOrderNo" class="link-chip">
            <FluentIcon name="link" :size="11" /> 原单 {{ order.sourceOrderNo }}
          </span>
          <span v-if="order.reversedByNo" class="link-chip is-danger">
            <FluentIcon name="arrow-undo" :size="11" /> 已被 {{ order.reversedByNo }} 红冲
          </span>
          <span v-if="order.reason" class="link-chip">{{ order.reason }}</span>
        </div>

        <div class="fui-drawer-body">
          <table class="detail-table">
            <thead>
              <tr>
                <th style="width: 104px">编号</th>
                <th style="width: 88px">规格</th>
                <th class="ctr" style="width: 70px">色号</th>
                <th style="width: 120px">库位</th>
                <th class="num" style="width: 76px">开单量</th>
                <th class="num" style="width: 76px">实收</th>
                <th class="num" style="width: 70px">差异</th>
                <th>差异原因</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in order.items ?? []" :key="item.id">
                <td class="strong tnum">{{ item.code }}</td>
                <td class="muted">{{ item.spec }}</td>
                <td class="ctr">
                  <span class="batch" :class="{ 'batch--df': item.colorCode === 'DF' }">{{ colorLabel(item.colorCode) }}</span>
                </td>
                <td :class="{ muted: !item.location }">{{ inboundLocationText(item) || '—' }}</td>
                <td class="num muted">{{ item.orderedQty }}</td>
                <td class="num strong">{{ item.receivedQty }}</td>
                <td class="num" :class="{ 'is-out': item.diffQty < 0, 'is-in': item.diffQty > 0, muted: item.diffQty === 0 }">
                  {{ item.diffQty === 0 ? '—' : item.diffQty }}
                </td>
                <td class="muted">{{ item.diffReason || '—' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </aside>
    </div>
  </Teleport>
</template>

<style scoped>
.fui-drawer-mask {
  position: fixed; inset: 0; z-index: var(--fui-z-overlay);
  background: var(--fui-dialog-overlay);
  display: flex; justify-content: flex-end;
  font-family: var(--fui-font-base);
  -webkit-font-smoothing: antialiased;
}
.fui-drawer {
  width: 760px; max-width: 94vw; height: 100%;
  display: flex; flex-direction: column;
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-dialog);
  color: var(--fui-text-2);
}
.fui-drawer-head {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 12px 16px; border-bottom: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-2); flex-shrink: 0;
}
.fui-drawer-title {
  font-family: var(--fui-font-number); font-size: var(--fui-fs-lg); font-weight: 600; color: var(--fui-text-1);
}
.fui-drawer-sub { margin-top: 2px; font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.fui-drawer-close {
  width: 30px; height: 30px; flex-shrink: 0;
  display: inline-flex; align-items: center; justify-content: center;
  border: none; border-radius: var(--fui-radius-md, 4px);
  background: transparent; color: var(--fui-text-3); cursor: pointer;
}
.fui-drawer-close:hover { background: var(--fui-neutral-hover); color: var(--fui-text-1); }
.fui-drawer-links {
  display: flex; flex-wrap: wrap; gap: 6px;
  padding: 10px 16px; border-bottom: 1px solid var(--fui-stroke-subtle);
  flex-shrink: 0;
}
.link-chip {
  display: inline-flex; align-items: center; gap: 4px;
  height: 20px; padding: 0 8px;
  border-radius: var(--fui-radius-circular, 9999px);
  background: var(--fui-neutral-bg-2);
  border: 1px solid var(--fui-stroke-2);
  font-size: var(--fui-fs-xs); color: var(--fui-text-2); white-space: nowrap;
}
.link-chip.is-danger {
  background: var(--fui-danger-bg); border-color: var(--fui-danger-stroke); color: var(--fui-danger-fg);
  font-weight: 600;
}
.fui-drawer-body { flex: 1; min-height: 0; overflow: auto; }

.detail-table { width: 100%; border-collapse: collapse; font-size: var(--fui-fs-base); table-layout: fixed; }
.detail-table thead th {
  position: sticky; top: 0; z-index: 2; padding: 8px 12px;
  background-color: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-3); font-size: var(--fui-fs-xs); font-weight: 600;
  text-align: left; white-space: nowrap;
}
.detail-table tbody td { padding: 6px 12px; border-bottom: 1px solid var(--fui-stroke-subtle); }
.detail-table .num, .detail-table th.num {
  text-align: right; font-family: var(--fui-font-number); font-variant-numeric: tabular-nums;
}
.detail-table .ctr, .detail-table th.ctr { text-align: center; }
.detail-table .muted { color: var(--fui-text-3); }
.detail-table .strong { font-weight: 600; color: var(--fui-text-1); }
.detail-table .is-in { color: var(--fui-success-fg); }
.detail-table .is-out { color: var(--fui-danger-fg); }

.tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
.batch {
  display: inline-flex; align-items: center; height: 18px; padding: 0 6px; white-space: nowrap;
  border-radius: var(--fui-radius-md, 4px);
  font-family: var(--fui-font-number); font-size: var(--fui-fs-xs); font-weight: 600;
  border: 1px solid var(--fui-brand-border);
  background: var(--fui-brand-subtle); color: var(--fui-brand);
}
.batch--df { border-color: var(--fui-stroke-2); background: var(--fui-neutral-bg-3); color: var(--fui-text-3); }
</style>
