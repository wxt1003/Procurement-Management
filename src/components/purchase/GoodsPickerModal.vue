<script setup lang="ts">
import { ref, watch, computed } from 'vue'
import Dialog from 'primevue/dialog'
import Button from 'primevue/button'
import Select from 'primevue/select'
import type { Goods } from '../../types'

const props = defineProps<{
  visible: boolean
  code: string
  goods: Goods[]
}>()

const emit = defineEmits<{
  select: [goods: Goods]
  close: []
}>()

const selectedIndex = ref(-1)
const supplierFilter = ref<string | null>(null)
const specFilter = ref<string | null>(null)

// Reset state on every open
watch(() => props.visible, v => {
  if (v) {
    selectedIndex.value = -1
    supplierFilter.value = null
    specFilter.value = null
  }
})

// Derive available filter options from the current candidate set, taking the
// other filter into account so the two dropdowns prune each other naturally.
const supplierOptions = computed(() => {
  const pool = specFilter.value
    ? props.goods.filter(g => g.spec === specFilter.value)
    : props.goods
  const names = new Set<string>()
  pool.forEach(g => { if (g.supplierName) names.add(g.supplierName) })
  return [
    { label: '全部供货商', value: null },
    ...Array.from(names).sort().map(n => ({ label: n, value: n })),
  ]
})

const specOptions = computed(() => {
  const pool = supplierFilter.value
    ? props.goods.filter(g => g.supplierName === supplierFilter.value)
    : props.goods
  const specs = new Set<string>()
  pool.forEach(g => { if (g.spec) specs.add(g.spec) })
  return [
    { label: '全部规格', value: null },
    ...Array.from(specs).sort().map(s => ({ label: s, value: s })),
  ]
})

const filteredGoods = computed(() => {
  return props.goods.filter(g => {
    if (supplierFilter.value && g.supplierName !== supplierFilter.value) return false
    if (specFilter.value && g.spec !== specFilter.value) return false
    return true
  })
})

// Whenever the filtered list changes, reset selection (the previously selected
// row may no longer be visible). If exactly one row remains, preselect it.
watch(filteredGoods, (rows) => {
  if (rows.length === 1) {
    selectedIndex.value = 0
  } else {
    selectedIndex.value = -1
  }
})

function pick(i: number) { selectedIndex.value = i }

function confirmSelection() {
  if (selectedIndex.value < 0) return
  const item = filteredGoods.value[selectedIndex.value]
  if (item) emit('select', item)
}

function onUpdateVisible(v: boolean) {
  if (!v) emit('close')
}

function clearFilters() {
  supplierFilter.value = null
  specFilter.value = null
}

const hasFilters = computed(() => supplierFilter.value !== null || specFilter.value !== null)
</script>

<template>
  <Dialog
    :visible="visible"
    @update:visible="onUpdateVisible"
    modal
    header="发现相同编号商品"
    :style="{ width: '560px' }"
    :draggable="false"
    :dismissable-mask="true"
  >
    <p class="picker-sub">
      编号 <strong>{{ code }}</strong> 对应 <strong>{{ goods.length }}</strong> 条记录，请用下方筛选缩小范围后选择：
    </p>

    <!-- Secondary filters -->
    <div class="picker-filters">
      <div class="picker-filter">
        <label>供货商</label>
        <Select
          v-model="supplierFilter"
          :options="supplierOptions"
          option-label="label"
          option-value="value"
          placeholder="全部供货商"
          :filter="supplierOptions.length > 8"
          filter-placeholder="搜索…"
          size="small"
          class="picker-select"
        />
      </div>
      <div class="picker-filter">
        <label>规格</label>
        <Select
          v-model="specFilter"
          :options="specOptions"
          option-label="label"
          option-value="value"
          placeholder="全部规格"
          :filter="specOptions.length > 8"
          filter-placeholder="搜索…"
          size="small"
          class="picker-select"
        />
      </div>
      <button
        v-if="hasFilters"
        type="button"
        class="picker-clear"
        v-tooltip.top="'清除筛选'"
        @click="clearFilters"
      >
        <i class="ti ti-x"></i>
      </button>
    </div>

    <!-- Result count -->
    <div class="picker-count">
      <span>匹配 <strong>{{ filteredGoods.length }}</strong> / {{ goods.length }} 条</span>
    </div>

    <!-- Result list -->
    <ul v-if="filteredGoods.length > 0" class="picker-list">
      <li
        v-for="(item, i) in filteredGoods"
        :key="item.id"
        class="picker-opt"
        :class="{ sel: selectedIndex === i }"
        @click="pick(i)"
        @dblclick="confirmSelection"
      >
        <i class="ti ti-package picker-icon"></i>
        <div class="picker-text">
          <div class="picker-title">{{ item.code }} · {{ item.spec }}</div>
          <div class="picker-sub-text">
            {{ item.supplierName || '— 无供应商 —' }} · ¥{{ item.price }} / {{ item.unit }}
          </div>
        </div>
        <i v-if="selectedIndex === i" class="ti ti-check picker-check"></i>
      </li>
    </ul>
    <div v-else class="picker-empty">
      <i class="ti ti-mood-empty"></i>
      <span>当前筛选条件下没有匹配的商品</span>
    </div>

    <template #footer>
      <Button label="取消" severity="secondary" outlined @click="emit('close')" />
      <Button
        label="确认选择"
        icon="ti ti-check"
        :disabled="selectedIndex < 0"
        @click="confirmSelection"
      />
    </template>
  </Dialog>
</template>

<style scoped>
.picker-sub {
  font-size: 12px;
  color: var(--color-body-mid, #939084);
  margin-bottom: 12px;
}
.picker-sub strong {
  color: var(--color-ink, #201515);
}
.picker-filters {
  display: flex;
  gap: 10px;
  align-items: flex-end;
  padding: 10px 12px;
  margin-bottom: 8px;
  background: var(--color-canvas-soft, #f4efe9);
  border: 1px dashed var(--color-mute, #d8d3c5);
  border-radius: var(--radius-md, 6px);
}
.picker-filter {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.picker-filter label {
  font-size: 11px;
  color: var(--color-body, #605d52);
  font-weight: 600;
}
.picker-select {
  width: 100%;
}
:deep(.picker-select) {
  width: 100%;
}
.picker-clear {
  width: 28px;
  height: 28px;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-md, 6px);
  background: #fff;
  color: var(--color-body, #605d52);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
  flex-shrink: 0;
  transition: all .15s;
}
.picker-clear:hover {
  background: var(--status-danger-bg, #fef2f2);
  border-color: var(--status-danger-border, #fca5a5);
  color: var(--status-danger-solid, #dc2626);
}
.picker-count {
  font-size: 11px;
  color: var(--color-body-mid, #939084);
  margin-bottom: 8px;
  display: flex;
  align-items: center;
  gap: 6px;
}
.picker-count strong {
  color: var(--color-primary, #ff4f00);
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
.picker-list {
  list-style: none;
  margin: 0;
  padding: 0;
  max-height: 320px;
  overflow-y: auto;
}
.picker-opt {
  display: flex;
  gap: 10px;
  align-items: center;
  padding: 8px 12px;
  border: 1px solid var(--color-border-subtle, #eae5d9);
  border-radius: var(--radius-md, 6px);
  cursor: pointer;
  margin-bottom: 6px;
  transition: background .12s, border-color .12s;
}
.picker-opt:hover {
  background: var(--color-canvas-soft, #f4efe9);
  border-color: var(--color-mute, #d8d3c5);
}
.picker-opt.sel {
  background: var(--color-primary-soft, #fff3ec);
  border-color: var(--color-primary, #ff4f00);
}
.picker-opt.sel .picker-icon {
  color: var(--color-primary, #ff4f00);
}
.picker-icon {
  font-size: 20px;
  color: var(--color-ink-faint, #b8b4a8);
  flex-shrink: 0;
}
.picker-text {
  flex: 1;
  min-width: 0;
}
.picker-title {
  font-size: 13px;
  font-weight: 700;
  color: var(--color-ink, #201515);
}
.picker-sub-text {
  font-size: 11px;
  color: var(--color-body-mid, #939084);
  margin-top: 2px;
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
.picker-check {
  font-size: 16px;
  color: var(--color-primary, #ff4f00);
  flex-shrink: 0;
}
.picker-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 30px 12px;
  color: var(--color-body-mid, #939084);
}
.picker-empty i {
  font-size: 28px;
  color: var(--color-ink-faint, #b8b4a8);
}
.picker-empty span {
  font-size: 12px;
}
</style>
