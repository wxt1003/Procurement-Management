<script setup lang="ts">
/**
 * 采购单据页「提货记录」页签：一次提交（一车）一组，按 batchKey 分组。
 * 可以撤销单条，也可以撤销整批；撤销后已提量不能低于已入库量（后端同样拦），对应按钮置灰并说明原因。
 */
import { computed } from 'vue'
import { useSalesConversion } from '../../composables/useSalesConversion'
import type { PurchaseOrderItem, PurchasePickup } from '../../types'

const props = defineProps<{
  items: PurchaseOrderItem[]
  pickups: PurchasePickup[]
  busy: boolean
}>()

const emit = defineEmits<{
  undo: [pickup: PurchasePickup]
  undoBatch: [batchKey: string, count: number]
}>()

const { totalWeightView } = useSalesConversion()

const itemById = computed(() => new Map(props.items.map(item => [item.id, item])))

/** 后端按日期、id 倒序给，分组保持这个顺序：最近的一车在最上面 */
const groups = computed(() => {
  const list: Array<{ key: string; date: string; remark: string; createdAt: string; pickups: PurchasePickup[] }> = []
  const byKey = new Map<string, (typeof list)[number]>()
  for (const pickup of props.pickups) {
    let group = byKey.get(pickup.batchKey)
    if (!group) {
      group = { key: pickup.batchKey, date: pickup.date, remark: pickup.remark, createdAt: pickup.createdAt, pickups: [] }
      byKey.set(pickup.batchKey, group)
      list.push(group)
    }
    group.pickups.push(pickup)
  }
  return list
})

/** 撤销这一条后已提量会不会低于已入库量 */
function blockedReason(pickup: PurchasePickup) {
  const item = itemById.value.get(pickup.recordId)
  if (!item) return ''
  const after = Math.round((item.pickedQty - pickup.qty) * 10000) / 10000
  return after < item.receivedQty
    ? `编号 ${item.code} 已入库 ${item.receivedQty}，撤销后已提量只剩 ${after}；已入库的货只能走采购退货或红冲`
    : ''
}

function groupQty(group: (typeof groups.value)[number]) {
  return Math.round(group.pickups.reduce((sum, pickup) => sum + pickup.qty, 0) * 10000) / 10000
}

function groupWeight(group: (typeof groups.value)[number]) {
  return totalWeightView(group.pickups.flatMap(pickup => {
    const item = itemById.value.get(pickup.recordId)
    return item ? [{ spec: item.spec, unit: item.unit, qty: pickup.qty, specId: item.goodsSpecId ?? 0 }] : []
  }))
}

/** 整批撤销：同一编号在一批里只有一条，逐条判断就够 */
const groupBlocked = (group: (typeof groups.value)[number]) => group.pickups.some(pickup => blockedReason(pickup))
</script>

<template>
  <section>
    <div class="sd-sec-head">
      <span>提货记录</span>
      <span class="sd-hint">一次提交（一车）一组；提到手的货才进「待入库审核」</span>
    </div>
    <div v-if="!groups.length" class="pr-empty">还没有提货记录</div>
    <div v-else class="sd-table-scroll"><table class="sd-table">
      <colgroup>
        <col style="width: 150px"><col><col style="width: 96px"><col style="width: 120px"><col style="width: 150px"><col style="width: 96px">
      </colgroup>
      <thead>
        <tr><th>编号</th><th>规格</th><th>色号</th><th class="num">提货量</th><th class="num">该编号已提 / 已入库</th><th /></tr>
      </thead>
      <tbody>
        <template v-for="group in groups" :key="group.key">
          <tr class="pr-group">
            <td colspan="6">
              <div class="pr-group-row">
                <strong class="tnum">{{ group.date }}</strong>
                <span>{{ group.remark || '—' }}</span>
                <span class="muted tnum" title="登记时间">{{ group.createdAt.slice(5, 16) }}</span>
                <span class="pr-sp" />
                <span class="tnum" :title="groupWeight(group).title || undefined">
                  {{ group.pickups.length }} 个编号 · {{ groupQty(group) }} · {{ groupWeight(group).text }}
                </span>
                <button
                  v-if="group.pickups.length > 1" type="button" class="pr-undo"
                  :disabled="busy || groupBlocked(group)"
                  :title="groupBlocked(group) ? '其中有编号已入库，只能逐条撤销没入库的部分' : '撤销这一车的全部提货'"
                  @click="emit('undoBatch', group.key, group.pickups.length)"
                >撤销整批</button>
              </div>
            </td>
          </tr>
          <tr v-for="pickup in group.pickups" :key="pickup.id">
            <td class="strong tnum">{{ itemById.get(pickup.recordId)?.code ?? '—' }}</td>
            <td class="ellipsis muted">{{ itemById.get(pickup.recordId)?.spec ?? '' }}</td>
            <td>
              <span class="sd-batch" :class="{ 'is-df': !itemById.get(pickup.recordId)?.colorCode }">
                {{ itemById.get(pickup.recordId)?.colorCode || '默认' }}
              </span>
            </td>
            <td class="num strong">{{ pickup.qty }} <span class="muted">{{ itemById.get(pickup.recordId)?.unit }}</span></td>
            <td class="num muted">{{ itemById.get(pickup.recordId)?.pickedQty ?? 0 }} / {{ itemById.get(pickup.recordId)?.receivedQty ?? 0 }}</td>
            <td class="ctr">
              <button
                type="button" class="pr-undo" :disabled="busy || !!blockedReason(pickup)"
                :title="blockedReason(pickup) || '撤销这条提货，货回到「未提」'"
                @click="emit('undo', pickup)"
              >撤销</button>
            </td>
          </tr>
        </template>
      </tbody>
    </table></div>
  </section>
</template>

<style scoped src="../sales/sales-doc.css"></style>
<style scoped>
.pr-empty { padding: 32px 24px; text-align: center; font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.sd-table tr.pr-group td { height: 36px; background: var(--fui-neutral-bg-2); font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.sd-table tr.pr-group:hover td { background: var(--fui-neutral-bg-2); }
.pr-group-row { display: flex; align-items: center; gap: 12px; }
.pr-group-row strong { font-weight: 600; color: var(--fui-text-1); }
.pr-sp { flex: 1; }
.pr-undo {
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-2);
  font: inherit;
  font-size: var(--fui-fs-sm);
  cursor: pointer;
}
.pr-undo:hover:not(:disabled) { border-color: var(--fui-danger-stroke); color: var(--fui-danger-fg); }
.pr-undo:disabled { color: var(--fui-text-disabled); cursor: not-allowed; }
</style>
