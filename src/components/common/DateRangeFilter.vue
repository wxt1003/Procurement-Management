<script setup lang="ts">
/**
 * 筛选栏里的日期范围：快捷范围一点即用，也可以自定义起止日期。
 *
 * 没选时是虚线按钮；选了之后变成和筛选标签一样的「日期 本月 ×」，点文字重新打开，点 × 清除。
 * 快捷范围不单独存状态，按起止日期反推——自定义出来的范围恰好等于「本月」，也显示「本月」。
 * 日期一律是本地日期的 YYYY-MM-DD，和单据日期同一口径。
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { dateToIso } from '../../utils/date'

const props = withDefaults(defineProps<{
  from?: string
  to?: string
  label?: string
  /** 选了日期后标签前面的短名，默认「日期」；待办看的是截止日期，写「截止」 */
  tagLabel?: string
  /**
   * 显示哪几个快捷范围（按 key），不传 = 今天 / 近 7 天 / 本月 / 上月 / 近 30 天。
   * 往后看的（待办截止日期用）：next-7d 未来 7 天、week 本周内
   */
  presets?: string[]
}>(), {
  from: undefined,
  to: undefined,
  label: '单据日期',
  tagLabel: '日期',
  presets: () => ['today', '7d', 'month', 'last-month', '30d'],
})
const emit = defineEmits<{ change: [range: { from?: string; to?: string }] }>()

interface Preset { key: string; label: string; range: () => { from: string; to: string } }

const shift = (days: number) => {
  const date = new Date()
  date.setDate(date.getDate() + days)
  return dateToIso(date)
}
const ALL_PRESETS: Preset[] = [
  { key: 'today', label: '今天', range: () => ({ from: shift(0), to: shift(0) }) },
  { key: 'yesterday', label: '昨天', range: () => ({ from: shift(-1), to: shift(-1) }) },
  { key: 'day-before-yesterday', label: '前天', range: () => ({ from: shift(-2), to: shift(-2) }) },
  { key: '3d', label: '近 3 天', range: () => ({ from: shift(-2), to: shift(0) }) },
  { key: '7d', label: '近 7 天', range: () => ({ from: shift(-6), to: shift(0) }) },
  {
    key: 'month', label: '本月',
    range: () => { const now = new Date(); return { from: dateToIso(new Date(now.getFullYear(), now.getMonth(), 1)), to: shift(0) } },
  },
  {
    key: 'last-month', label: '上月',
    range: () => {
      const now = new Date()
      return { from: dateToIso(new Date(now.getFullYear(), now.getMonth() - 1, 1)), to: dateToIso(new Date(now.getFullYear(), now.getMonth(), 0)) }
    },
  },
  { key: '30d', label: '近 30 天', range: () => ({ from: shift(-29), to: shift(0) }) },
  { key: 'next-7d', label: '未来 7 天', range: () => ({ from: shift(0), to: shift(6) }) },
  {
    // 今天到本周日（周一算一周的第一天）
    key: 'week', label: '本周内',
    range: () => ({ from: shift(0), to: shift((7 - new Date().getDay()) % 7) }),
  },
  // 往前看得远的（老系统单据用）
  { key: '90d', label: '近 3 个月', range: () => ({ from: shift(-89), to: shift(0) }) },
  { key: '180d', label: '近 6 个月', range: () => ({ from: shift(-179), to: shift(0) }) },
  { key: 'year', label: '今年', range: () => ({ from: `${new Date().getFullYear()}-01-01`, to: shift(0) }) },
  {
    key: 'last-year', label: '去年',
    range: () => { const year = new Date().getFullYear() - 1; return { from: `${year}-01-01`, to: `${year}-12-31` } },
  },
]
const PRESETS = computed(() => props.presets
  .map(key => ALL_PRESETS.find(preset => preset.key === key))
  .filter((preset): preset is Preset => preset != null))

const hasRange = computed(() => Boolean(props.from || props.to))
const activePreset = computed(() => PRESETS.value.find(preset => {
  const range = preset.range()
  return range.from === props.from && range.to === props.to
}) ?? null)
/** 同一年省掉年份，短一点；只填了一头的写「起」「止」 */
const shortDate = (iso: string) => (iso.slice(0, 4) === String(new Date().getFullYear()) ? iso.slice(5) : iso)
const summary = computed(() => {
  if (activePreset.value) return activePreset.value.label
  if (props.from && props.to) return props.from === props.to ? shortDate(props.from) : `${shortDate(props.from)} ~ ${shortDate(props.to)}`
  if (props.from) return `${shortDate(props.from)} 起`
  if (props.to) return `${shortDate(props.to)} 止`
  return ''
})

const open = ref(false)
const draftFrom = ref('')
const draftTo = ref('')
const rootRef = ref<HTMLElement | null>(null)

function toggle() {
  open.value = !open.value
  draftFrom.value = props.from ?? ''
  draftTo.value = props.to ?? ''
}
function close() {
  open.value = false
}
function apply(from?: string, to?: string) {
  // 起止填反了就对调，不让人再改一遍
  const [a, b] = from && to && from > to ? [to, from] : [from, to]
  emit('change', { from: a || undefined, to: b || undefined })
  close()
}
const applyCustom = () => apply(draftFrom.value, draftTo.value)
const customReady = computed(() => Boolean(draftFrom.value || draftTo.value))

function onDocumentPointer(event: PointerEvent) {
  if (rootRef.value && !rootRef.value.contains(event.target as Node)) close()
}
function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') close()
}
watch(open, value => {
  if (value) {
    document.addEventListener('pointerdown', onDocumentPointer)
    document.addEventListener('keydown', onKeydown)
  } else {
    document.removeEventListener('pointerdown', onDocumentPointer)
    document.removeEventListener('keydown', onKeydown)
  }
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocumentPointer)
  document.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <div ref="rootRef" class="dr-root">
    <!-- 选了日期：和筛选标签同一个样子 -->
    <span v-if="hasRange" class="dr-tag" :class="{ 'is-open': open }">
      <button type="button" class="dr-tag-body" aria-haspopup="dialog" :aria-expanded="open" @click="toggle">
        <span class="dr-fn">{{ tagLabel }}</span><b>{{ summary }}</b>
      </button>
      <button type="button" class="dr-x" title="清除日期" @click="apply(undefined, undefined)">×</button>
    </span>
    <button v-else type="button" class="dr-trigger" :class="{ 'is-open': open }" aria-haspopup="dialog" :aria-expanded="open" @click="toggle">
      <FluentIcon name="calendar" :size="13" />
      <span>{{ label }}</span>
    </button>

    <div v-if="open" class="dr-panel" role="dialog" :aria-label="label">
      <div class="dr-head">{{ label }}</div>
      <button
        type="button" class="dr-item" :class="{ 'is-selected': !hasRange }" @click="apply(undefined, undefined)"
      >
        <span class="dr-label">全部日期</span>
        <FluentIcon v-if="!hasRange" name="checkmark" :size="13" class="dr-check" />
      </button>
      <button
        v-for="preset in PRESETS" :key="preset.key" type="button" class="dr-item"
        :class="{ 'is-selected': activePreset?.key === preset.key }"
        @click="apply(preset.range().from, preset.range().to)"
      >
        <span class="dr-label">{{ preset.label }}</span>
        <FluentIcon v-if="activePreset?.key === preset.key" name="checkmark" :size="13" class="dr-check" />
      </button>

      <!-- 自定义：起止都可以只填一头。不设 min / max：填反了浏览器会静默拦下提交，交给 apply 对调 -->
      <form class="dr-custom" @submit.prevent="applyCustom">
        <div class="dr-custom-head">自定义</div>
        <div class="dr-custom-row">
          <input v-model="draftFrom" type="date" class="dr-input" aria-label="开始日期">
          <span class="dr-sep">~</span>
          <input v-model="draftTo" type="date" class="dr-input" aria-label="结束日期">
        </div>
        <button type="submit" class="dr-apply" :disabled="!customReady">确定</button>
      </form>
    </div>
  </div>
</template>

<style scoped>
.dr-root { position: relative; display: inline-flex; }

.dr-trigger {
  height: 28px;
  padding: 0 10px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px dashed var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-2);
  font: inherit;
  font-size: var(--fui-fs-sm);
  cursor: pointer;
}
.dr-trigger:hover,
.dr-trigger.is-open { border-style: solid; border-color: var(--fui-brand); color: var(--fui-brand); }

/* 与 FilterTag 同一个样子（这里多一个可点的文字区，点它重新打开弹层） */
.dr-tag {
  height: 28px;
  padding: 0 4px 0 0;
  display: inline-flex;
  align-items: center;
  border: 1px solid var(--fui-brand-border);
  border-radius: var(--fui-radius-md);
  background: var(--fui-brand-subtle);
  color: var(--fui-text-1);
  font-size: var(--fui-fs-sm);
}
.dr-tag-body {
  height: 100%;
  padding: 0 6px 0 10px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.dr-tag-body b { font-weight: 600; font-family: var(--fui-font-number); }
.dr-fn { color: var(--fui-text-3); }
.dr-x {
  width: 18px;
  height: 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: var(--fui-radius-sm);
  background: transparent;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-base);
  cursor: pointer;
}
.dr-x:hover { background: var(--fui-danger-bg); color: var(--fui-danger-fg); }

.dr-panel {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  z-index: 30;
  width: 264px;
  padding: 4px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-flyout);
}
.dr-head { padding: 6px 10px 4px; font-size: var(--fui-fs-sm); color: var(--fui-text-3); }

.dr-item {
  width: 100%;
  height: 32px;
  padding: 0 10px;
  display: flex;
  align-items: center;
  gap: 8px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-1);
  font: inherit;
  font-size: var(--fui-fs-base);
  text-align: left;
  cursor: pointer;
}
.dr-item:hover { background: var(--fui-neutral-hover); }
.dr-item.is-selected { color: var(--fui-brand); font-weight: 600; }
.dr-label { flex: 1; white-space: nowrap; }
.dr-check { color: var(--fui-brand); }

.dr-custom {
  margin-top: 4px;
  padding: 8px 10px 8px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  border-top: 1px solid var(--fui-stroke-subtle);
}
.dr-custom-head { font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.dr-custom-row { display: flex; align-items: center; gap: 6px; }
.dr-input {
  min-width: 0;
  flex: 1;
  height: 28px;
  padding: 0 6px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  font: inherit;
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-sm);
  outline: none;
}
.dr-input:focus { border-color: var(--fui-stroke-focus-1); }
.dr-sep { color: var(--fui-text-3); }
.dr-apply {
  align-self: flex-end;
  height: 26px;
  padding: 0 12px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: var(--fui-brand);
  color: var(--fui-on-brand);
  font: inherit;
  font-size: var(--fui-fs-sm);
  cursor: pointer;
}
.dr-apply:disabled { background: var(--fui-neutral-bg-3); color: var(--fui-text-disabled); cursor: not-allowed; }
</style>
