<script setup lang="ts">
/**
 * 某个「编号 × 色号 × 仓库」的出入库流水。
 *
 * 宪法 §V：查阅单据全貌用 Drawer（580px 全高），保持左侧台账列表上下文可见。
 *
 * 底部有一行自校验：流水合计必须等于当前结存。结存只是流水的汇总冗余，
 * 冗余就会漂——把校验摆在用户眼前，比等对账脚本半夜报警要早得多。
 */
import { computed, ref, watch } from 'vue'
import Drawer from 'primevue/drawer'
import Button from 'primevue/button'
import { getStockMovements } from '../../services/stockService'
import { usePermissions } from '../../composables/usePermissions'
import type { StockBalance, StockMovement, StockMovementType } from '../../types'

const props = defineProps<{
  visible: boolean
  target: StockBalance | null
}>()

const emit = defineEmits<{ close: [] }>()

const { canViewCost } = usePermissions()
const movements = ref<StockMovement[]>([])
const loading = ref(false)

const MOVEMENT_LABELS: Record<StockMovementType, string> = {
  OPENING: '期初建账',
  PURCHASE_IN: '采购入库',
  SALES_OUT: '销售出库',
  SALES_RETURN_IN: '销售退货',
  PURCHASE_RETURN_OUT: '采购退货',
  COUNT_ADJUST: '盘点调整',
  MANUAL_ADJUST: '手工调整',
}

const MOVEMENT_TONE: Record<StockMovementType, string> = {
  OPENING: 'draft',
  PURCHASE_IN: 'done',
  SALES_OUT: 'info',
  SALES_RETURN_IN: 'done',
  PURCHASE_RETURN_OUT: 'info',
  COUNT_ADJUST: 'pending',
  MANUAL_ADJUST: 'pending',
}

/** 流水按时间倒序展示，但结存要从最早一笔往后累加，所以先正序算再倒过来 */
const rowsWithRunning = computed(() => {
  const ascending = [...movements.value].reverse()
  let running = 0
  const withRunning = ascending.map(row => {
    running = Math.round((running + row.qty) * 10000) / 10000
    return { ...row, running }
  })
  return withRunning.reverse()
})

const movementTotal = computed(
  () => Math.round(movements.value.reduce((sum, row) => sum + row.qty, 0) * 10000) / 10000,
)

const isConsistent = computed(() => movementTotal.value === (props.target?.qty ?? 0))

async function load() {
  if (!props.target) return
  loading.value = true
  try {
    movements.value = await getStockMovements({
      goodsId: props.target.goodsId,
      colorCode: props.target.colorCode,
      warehouseId: props.target.warehouseId,
    })
  } finally {
    loading.value = false
  }
}

watch(() => [props.visible, props.target?.goodsId, props.target?.colorCode], ([open]) => {
  if (open) void load()
  else movements.value = []
})

function onUpdateVisible(v: boolean) {
  if (!v) emit('close')
}
</script>

<template>
  <Drawer
    :visible="visible"
    @update:visible="onUpdateVisible"
    position="right"
    :style="{ width: '580px' }"
    :dismissable="true"
  >
    <template #header>
      <div class="smd-head" v-if="target">
        <h3>{{ target.code }} <span class="smd-sub">· {{ target.brand || '未标品牌' }} · {{ target.spec }}</span></h3>
        <div class="smd-meta">
          色号
          <span class="batch" :class="{ 'batch--df': target.colorCode === 'DF' }">{{ target.colorCode }}</span>
          · {{ target.warehouseName }}
        </div>
      </div>
    </template>

    <div v-if="target" class="smd-body">
      <!-- 当前结存 -->
      <section class="smd-section">
        <h4>当前结存</h4>
        <div class="smd-kv">
          <div>
            <span class="k">结存</span>
            <span class="v tnum strong" :class="{ 'is-danger': target.qty < 0 }">
              {{ target.qty.toLocaleString() }} {{ target.unit }}
            </span>
          </div>
          <div v-if="canViewCost">
            <span class="k">最近进价</span>
            <span class="v tnum">
              {{ target.lastCostCents == null ? '—' : `¥${(target.lastCostCents / 100).toFixed(2)}` }}
            </span>
          </div>
          <div>
            <span class="k">最后变动</span>
            <span class="v tnum">{{ target.updatedAt || '—' }}</span>
          </div>
          <div>
            <span class="k">流水条数</span>
            <span class="v tnum">{{ movements.length }}</span>
          </div>
        </div>
      </section>

      <!-- 流水 -->
      <section class="smd-section">
        <h4>出入库流水</h4>

        <div v-if="loading" class="smd-state">
          <FluentIcon name="sync" :size="18" class="spin" />
          <span>加载中...</span>
        </div>

        <div v-else-if="movements.length === 0" class="smd-state">
          <span>该批次没有流水记录</span>
        </div>

        <table v-else class="smd-table">
          <thead>
            <tr>
              <th style="width: 92px">日期</th>
              <th style="width: 82px">类型</th>
              <th class="num" style="width: 76px">数量</th>
              <th class="num" style="width: 76px">结存</th>
              <th>来源 / 操作人</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rowsWithRunning" :key="row.id">
              <td class="tnum muted">{{ row.date }}</td>
              <td>
                <span class="pill" :class="`pill--${MOVEMENT_TONE[row.type]}`">
                  {{ MOVEMENT_LABELS[row.type] ?? row.type }}
                </span>
              </td>
              <td class="num" :class="row.qty > 0 ? 'is-in' : 'is-out'">
                {{ row.qty > 0 ? `+${row.qty}` : row.qty }}
              </td>
              <td class="num" :class="{ 'is-danger': row.running < 0 }">{{ row.running }}</td>
              <td class="muted smd-source">
                <span v-if="row.sourceType">{{ row.sourceType }}#{{ row.sourceLineId }}</span>
                <span v-else>手工</span>
                <span v-if="row.operatorName"> · {{ row.operatorName }}</span>
                <span v-if="row.remark" class="smd-remark"> · {{ row.remark }}</span>
              </td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <td colspan="2" class="strong">流水合计</td>
              <td class="num strong">{{ movementTotal }}</td>
              <td class="num strong" :class="isConsistent ? 'is-in' : 'is-danger'">
                {{ isConsistent ? '✓ 一致' : '✗ 不一致' }}
              </td>
              <td class="muted smd-check">
                {{ isConsistent ? '= 当前结存' : `结存为 ${target.qty}，请运行库存对账` }}
              </td>
            </tr>
          </tfoot>
        </table>
      </section>
    </div>

    <template #footer>
      <div class="smd-footer">
        <Button label="关闭" severity="secondary" outlined size="small" @click="emit('close')" />
      </div>
    </template>
  </Drawer>
</template>

<style scoped>
.smd-head h3 { margin: 0 0 2px; font-size: 14px; font-weight: 600; color: var(--fui-text-1); }
.smd-sub { font-weight: 400; font-size: 12px; color: var(--fui-text-3); }
.smd-meta {
  font-size: 11px; color: var(--fui-text-3);
  display: flex; align-items: center; gap: 5px;
}

.smd-body { display: flex; flex-direction: column; gap: 4px; }

.smd-section { padding: 12px 0; border-bottom: 1px solid var(--fui-stroke-subtle); }
.smd-section:last-child { border-bottom: none; }
.smd-section > h4 {
  margin: 0 0 8px;
  font-size: 11px; font-weight: 600; color: var(--fui-text-3); letter-spacing: 0.3px;
}

.smd-kv { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 7px 16px; }
.smd-kv > div { display: flex; gap: 8px; min-width: 0; font-size: 12px; }
.smd-kv .k { color: var(--fui-text-3); flex: 0 0 62px; }
.smd-kv .v { color: var(--fui-text-1); min-width: 0; }
.smd-kv .strong { font-weight: 600; }

.smd-state {
  display: flex; align-items: center; justify-content: center; gap: 8px;
  padding: 28px 0; color: var(--fui-text-3); font-size: 12.5px;
}

.smd-table { width: 100%; border-collapse: collapse; font-size: 12px; }
.smd-table thead th {
  padding: 6px 8px;
  background-color: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-3); font-size: 11px; font-weight: 600;
  text-align: left; white-space: nowrap;
}
.smd-table tbody td { padding: 6px 8px; border-bottom: 1px solid var(--fui-stroke-subtle); }
.smd-table tfoot td {
  padding: 8px; background-color: var(--fui-neutral-bg-2);
  border-top: 1px solid var(--fui-stroke-2);
}

.smd-table .num, .smd-table th.num {
  text-align: right;
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
}
.smd-table .muted { color: var(--fui-text-3); }
.smd-table .strong { font-weight: 600; color: var(--fui-text-1); }
.smd-table .is-in { color: var(--fui-success-fg); }
.smd-table .is-out { color: var(--fui-danger-fg); }
.smd-table .is-danger { color: var(--fui-danger-fg); }

.smd-source { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 0; }
.smd-remark { font-style: normal; }
.smd-check { font-size: 11px; }

.tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }

.pill {
  display: inline-flex; align-items: center;
  height: 19px; padding: 0 7px;
  border-radius: var(--fui-radius-circular, 9999px);
  font-size: 11px; font-weight: 600; white-space: nowrap;
  border: 1px solid transparent;
}
.pill--draft { background: var(--fui-neutral-bg-3); color: var(--fui-text-3); border-color: var(--fui-stroke-2); }
.pill--done { background: var(--fui-success-bg); color: var(--fui-success-fg); border-color: var(--fui-success-stroke); }
.pill--info { background: var(--fui-info-bg); color: var(--fui-info-fg); border-color: var(--fui-info-stroke); }
.pill--pending { background: var(--fui-warning-bg); color: var(--fui-warning-fg); border-color: var(--fui-warning-stroke); }

.batch {
  display: inline-flex; align-items: center;
  height: 18px; padding: 0 6px;
  border-radius: var(--fui-radius-md, 4px);
  font-family: var(--fui-font-number); font-size: 10.5px; font-weight: 600;
  border: 1px solid var(--fui-brand-border);
  background: var(--fui-brand-subtle); color: var(--fui-brand);
}
.batch--df { border-color: var(--fui-stroke-2); background: var(--fui-neutral-bg-3); color: var(--fui-text-3); }

.smd-footer { display: flex; justify-content: flex-end; width: 100%; }
</style>
