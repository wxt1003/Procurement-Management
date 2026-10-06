<script setup lang="ts">
import { ref, watch, computed } from 'vue'
import Dialog from 'primevue/dialog'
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
    :style="{ width: '540px', maxWidth: 'calc(100vw - 32px)' }"
    :draggable="false"
    :dismissable-mask="true"
    class="fb-picker-dialog"
  >
    <template #header>
      <div class="fb-dialog-header-text">
        <div class="fb-dialog-title">选择匹配商品</div>
        <div class="fb-dialog-desc">
          编号 <strong style="color: var(--fui-text-1); font-family: var(--fui-font-number)">{{ code }}</strong> 对应 {{ goods.length }} 条档案，请选择具体规格与供货商
        </div>
      </div>
    </template>

    <div class="fb-dialog-body">
      <!-- Secondary filters -->
      <div class="picker-filter-bar">
        <div class="picker-filter-item">
          <label class="picker-filter-label" for="goods-picker-supplier-filter">供货商</label>
          <select
            id="goods-picker-supplier-filter"
            v-model="supplierFilter"
            class="fb-input"
            style="height: 32px; font-size: var(--fui-fs-sm)"
          >
            <option
              v-for="opt in supplierOptions"
              :key="String(opt.value)"
              :value="opt.value"
            >
              {{ opt.label }}
            </option>
          </select>
        </div>

        <div class="picker-filter-item">
          <label class="picker-filter-label" for="goods-picker-spec-filter">规格</label>
          <select
            id="goods-picker-spec-filter"
            v-model="specFilter"
            class="fb-input"
            style="height: 32px; font-size: var(--fui-fs-sm)"
          >
            <option
              v-for="opt in specOptions"
              :key="String(opt.value)"
              :value="opt.value"
            >
              {{ opt.label }}
            </option>
          </select>
        </div>

        <button
          v-if="hasFilters"
          type="button"
          class="fb-btn sm"
          title="清除筛选"
          aria-label="清除所有筛选"
          @click="clearFilters"
        >
          <FluentIcon name="filter-dismiss" :size="14" />
        </button>
      </div>

      <!-- Result count status -->
      <div class="picker-status-line" role="status" aria-live="polite">
        <span>匹配到 <strong class="tnum">{{ filteredGoods.length }}</strong> / {{ goods.length }} 条记录</span>
      </div>

      <!-- Result list -->
      <ul
        v-if="filteredGoods.length > 0"
        class="picker-list"
        role="listbox"
        aria-label="匹配商品列表"
      >
        <li
          v-for="(item, i) in filteredGoods"
          :key="item.id"
          role="option"
          :aria-selected="selectedIndex === i"
          tabindex="0"
          class="picker-opt"
          :class="{ sel: selectedIndex === i }"
          @click="pick(i)"
          @dblclick="confirmSelection"
          @keydown.enter.prevent="pick(i); confirmSelection()"
          @keydown.space.prevent="pick(i)"
        >
          <div class="picker-opt-badge">
            <FluentIcon name="box" :size="16" />
          </div>
          <div class="picker-opt-main">
            <div class="picker-opt-title">
              <span class="tnum" style="font-weight: 600; color: var(--fui-text-1)">{{ item.code }}</span>
              <span style="color: var(--fui-stroke-1)">·</span>
              <span style="font-weight: 500">{{ item.spec }}</span>
            </div>
            <div class="picker-opt-meta">
              <span><FluentIcon name="building-shop" :size="12" /> {{ item.supplierName || '未指定供货商' }}</span>
              <span style="margin-left: auto; font-family: var(--fui-font-number); font-weight: 600; color: var(--fui-text-1)">
                ¥{{ Number(item.price || 0).toFixed(2) }} / {{ item.unit }}
              </span>
            </div>
          </div>
          <div class="picker-opt-check" :class="{ 'is-selected': selectedIndex === i }">
            <FluentIcon name="checkmark" :size="14" />
          </div>
        </li>
      </ul>
      <div v-else class="picker-empty">
        <FluentIcon name="filter-dismiss" :size="24" />
        <span>当前筛选条件下没有匹配的商品</span>
      </div>
    </div>

    <template #footer>
      <div class="fb-dialog-actions">
        <button
          type="button"
          class="fb-btn"
          @click="emit('close')"
        >
          取消
        </button>
        <button
          type="button"
          class="fb-btn primary"
          :disabled="selectedIndex < 0"
          @click="confirmSelection"
        >
          <FluentIcon name="checkmark" :size="14" />
          <span>确认选择</span>
        </button>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
.fb-dialog-header-text {
  display: flex;
  flex-direction: column;
}

.fb-dialog-title {
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  line-height: 24px;
  color: var(--fui-text-1);
}

.fb-dialog-desc {
  font-size: var(--fui-fs-sm);
  font-weight: 400;
  line-height: 18px;
  color: var(--fui-text-3);
  margin-top: 2px;
}

.fb-dialog-body {
  padding-top: 4px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.picker-filter-bar {
  display: flex;
  gap: 10px;
  align-items: flex-end;
  padding: 8px 12px;
  background: var(--fui-neutral-bg-2);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
}

.picker-filter-item {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.picker-filter-label {
  font-size: var(--fui-fs-sm);
  font-weight: 400;
  color: var(--fui-text-2);
}

.picker-filter-item select,
.picker-filter-item option {
  font-weight: 400;
}

.picker-status-line {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}
.picker-status-line strong {
  color: var(--fui-text-1);
}

.picker-list {
  list-style: none;
  margin: 0;
  padding: 0;
  max-height: 300px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.picker-opt {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  cursor: pointer;
  transition: all 100ms ease;
  user-select: none;
}

.picker-opt:hover {
  border-color: var(--fui-stroke-1);
  background: var(--fui-neutral-hover);
}

.picker-opt:focus-visible {
  outline: 1px solid var(--fui-stroke-focus-1, #0F6CBD);
  outline-offset: 2px;
}

.picker-opt.sel {
  border-color: var(--fui-brand);
  background: var(--fui-brand-subtle);
}

.picker-opt-badge {
  width: 28px;
  height: 28px;
  border-radius: var(--fui-radius-sm);
  background: var(--fui-neutral-bg-4);
  color: var(--fui-text-3);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: var(--fui-fs-lg);
  flex-shrink: 0;
}

.picker-opt.sel .picker-opt-badge {
  background: var(--fui-brand);
  color: var(--fui-on-brand, #FFFFFF);
}

.picker-opt-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.picker-opt-title {
  font-size: var(--fui-fs-base);
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--fui-text-1);
}

.picker-opt-meta {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  display: flex;
  align-items: center;
  gap: 6px;
}

.picker-opt-check {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  border: 1px solid var(--fui-stroke-1);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: var(--fui-fs-sm);
  color: transparent;
  flex-shrink: 0;
}

.picker-opt-check.is-selected {
  background: var(--fui-brand);
  border-color: var(--fui-brand);
  color: var(--fui-on-brand, #FFFFFF);
}

.picker-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 30px;
  color: var(--fui-text-3);
}
.picker-empty span { font-size: var(--fui-fs-sm); }

.fb-dialog-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  width: 100%;
}
</style>
