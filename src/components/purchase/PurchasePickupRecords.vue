<script setup lang="ts">
/**
 * 采购单据页「提货记录」页签：按提货日期分组，同一天提交的几车记在一组。
 * 日期栏可点开 / 收起（默认全部展开）。只能逐条撤销；撤销后已提量不能低于已入库量（后端同样拦），对应按钮置灰并说明原因。
 */
import { computed, ref } from 'vue'
import { useSalesConversion } from '../../composables/useSalesConversion'
import type { PurchaseOrderItem, PurchasePickup } from '../../types'

const props = defineProps<{
  items: PurchaseOrderItem[]
  pickups: PurchasePickup[]
  busy: boolean
  /** 作废的单：只看，不能撤销 */
  readonly?: boolean
}>()

const emit = defineEmits<{
  undo: [pickup: PurchasePickup]
}>()

const { totalWeightView } = useSalesConversion()

const itemById = computed(() => new Map(props.items.map(item => [item.id, item])))

/** 后端按日期、id 倒序给，分组保持这个顺序：最近的一天在最上面，组里最新登记的在前 */
const groups = computed(() => {
  const list: Array<{ date: string; remarks: string[]; createdAt: string; batchKeys: string[]; pickups: PurchasePickup[] }> = []
  const byDate = new Map<string, (typeof list)[number]>()
  for (const pickup of props.pickups) {
    let group = byDate.get(pickup.date)
    if (!group) {
      group = { date: pickup.date, remarks: [], createdAt: pickup.createdAt, batchKeys: [], pickups: [] }
      byDate.set(pickup.date, group)
      list.push(group)
    }
    if (pickup.remark && !group.remarks.includes(pickup.remark)) group.remarks.push(pickup.remark)
    if (!group.batchKeys.includes(pickup.batchKey)) group.batchKeys.push(pickup.batchKey)
    group.pickups.push(pickup)
  }
  return list
})

function specText(pickup: PurchasePickup) {
  const item = itemById.value.get(pickup.recordId)
  return item?.spec ? `${item.spec}${item.specUnit ?? ''}` : ''
}

/** 收起的日期；新提的日期默认展开 */
const collapsed = ref(new Set<string>())
function toggle(date: string) {
  const next = new Set(collapsed.value)
  if (!next.delete(date)) next.add(date)
  collapsed.value = next
}
const allCollapsed = computed(() => groups.value.length > 0 && groups.value.every(group => collapsed.value.has(group.date)))
function toggleAll() {
  collapsed.value = allCollapsed.value ? new Set() : new Set(groups.value.map(group => group.date))
}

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

</script>

<template>
  <section>
    <div class="sd-sec-head">
      <span>提货记录</span>
      <span class="sd-hint">同一天的提货记在一组；提到手的货才进「待入库审核」</span>
      <button v-if="groups.length > 1" type="button" class="sd-link-btn pr-toggle-all" @click="toggleAll">{{ allCollapsed ? '全部展开' : '全部收起' }}</button>
    </div>
    <div v-if="!groups.length" class="pr-empty">还没有提货记录</div>
    <div v-else class="sd-table-scroll"><table class="sd-table">
      <colgroup>
        <col style="width: 130px"><col><col style="width: 90px"><col style="width: 96px"><col style="width: 104px">
        <col style="width: 96px"><col style="width: 120px"><col style="width: 48px">
      </colgroup>
      <thead>
        <tr><th>编号</th><th>规格</th><th>色号</th><th class="num">开单数量</th><th class="num">本次提货</th><th class="num" title="该编号现在还没提的数量">未提数量</th><th class="num">已提 / 已入库</th><th /></tr>
      </thead>
      <tbody>
        <template v-for="group in groups" :key="group.date">
          <tr class="pr-group">
            <td colspan="8">
              <button
                type="button" class="pr-group-row" :aria-expanded="!collapsed.has(group.date)"
                :title="collapsed.has(group.date) ? '展开这一天的提货' : '收起'" @click="toggle(group.date)"
              >
                <FluentIcon :name="collapsed.has(group.date) ? 'chevron-right' : 'chevron-down'" :size="12" />
                <strong class="tnum">{{ group.date }}</strong>
                <span>{{ group.remarks.join('、') || '—' }}</span>
                <span class="muted tnum" title="最近一次登记时间">{{ group.createdAt.slice(5, 16) }}</span>
                <span v-if="group.batchKeys.length > 1" class="muted">登记了 {{ group.batchKeys.length }} 次</span>
                <span class="pr-sp" />
                <span class="tnum" :title="groupWeight(group).title || undefined">
                  {{ group.pickups.length }} 个编号 · {{ groupQty(group) }} · {{ groupWeight(group).text }}
                </span>
              </button>
            </td>
          </tr>
          <template v-if="!collapsed.has(group.date)">
            <tr v-for="pickup in group.pickups" :key="pickup.id">
              <td class="strong tnum">{{ itemById.get(pickup.recordId)?.code ?? '—' }}</td>
              <td class="ellipsis muted" :title="specText(pickup)">{{ specText(pickup) || '—' }}</td>
              <td>
                <span class="sd-batch" :class="{ 'is-df': !itemById.get(pickup.recordId)?.colorCode }">
                  {{ itemById.get(pickup.recordId)?.colorCode || '默认' }}
                </span>
              </td>
              <td class="num muted">{{ itemById.get(pickup.recordId)?.qty ?? 0 }}</td>
              <td class="num strong">{{ pickup.qty }} <span class="muted">{{ itemById.get(pickup.recordId)?.unit }}</span></td>
              <td class="num" :class="{ 'is-warn-text': (itemById.get(pickup.recordId)?.remainingQty ?? 0) > 0 }">{{ itemById.get(pickup.recordId)?.remainingQty ?? 0 }}</td>
              <td class="num muted">{{ itemById.get(pickup.recordId)?.pickedQty ?? 0 }} / {{ itemById.get(pickup.recordId)?.receivedQty ?? 0 }}</td>
              <td class="ctr">
                <button
                  v-if="!readonly"
                  type="button" class="pr-undo" :disabled="busy || !!blockedReason(pickup)"
                  :title="blockedReason(pickup) || '撤销这条提货，货回到「未提」'"
                  :aria-label="`撤销 ${itemById.get(pickup.recordId)?.code ?? ''} 这条提货`"
                  @click="emit('undo', pickup)"
                >
                  <FluentIcon name="arrow-undo" :size="13" />
                </button>
              </td>
            </tr>
          </template>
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
.sd-table .sd-batch { border: none; }
.pr-group-row {
  width: 100%;
  height: 36px;
  padding: 0;
  display: flex;
  align-items: center;
  gap: 12px;
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.pr-group-row:focus-visible { outline: 2px solid var(--fui-brand); outline-offset: -2px; }
.pr-toggle-all { margin-left: auto; }
.pr-group-row strong { font-weight: 600; color: var(--fui-text-1); }
.pr-sp { flex: 1; }
.pr-undo {
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-2);
  cursor: pointer;
}
.pr-undo:hover:not(:disabled) { border-color: var(--fui-danger-stroke); background: var(--fui-danger-bg); color: var(--fui-danger-fg); }
.pr-undo:disabled { color: var(--fui-text-disabled); cursor: not-allowed; }
</style>
