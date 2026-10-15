<script setup lang="ts">
/**
 * 过滤栏里的「供货商」筛选（2026-10-15）。供货商上百个，放进「添加筛选」的下拉里一条条翻太难用，
 * 单独做成一个常驻按钮 + 可搜索的弹层：
 * · 打开就聚焦搜索框，按名称 / 品牌 / 联系人 / 电话 / 地址 / 类型匹配，不区分大小写；
 * · 搜索框下是类型快筛（厂家、代理商…），先按类型收窄再挑；
 * · 没输入时先列「最近选过」（本机记最近 6 个），再列全部（按拼音排序）；
 * · ↑↓ 移动、回车选中、Esc 关闭；
 * · 选中后按钮变成和其他筛选一样的标签「供货商 名称 ×」，点名称重新打开换一个。
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { supplierTypeLabel } from '../../domain/purchasePresentation'
import type { Supplier } from '../../types'

const props = withDefaults(defineProps<{
  suppliers: Supplier[]
  modelValue: number | null
  /** 本机记「最近选过」用的键，不同页面各记各的 */
  recentKey?: string
}>(), {
  recentKey: 'supplierFilter.recent',
})
const emit = defineEmits<{ 'update:modelValue': [value: number | null] }>()

const RECENT_LIMIT = 6
/** 一次最多画这么多行；再多就提示继续输入，免得几百行一起渲染 */
const RENDER_LIMIT = 120

const open = ref(false)
const query = ref('')
const typeFilter = ref<string | null>(null)
const activeIndex = ref(0)
const rootRef = ref<HTMLElement | null>(null)
const inputRef = ref<HTMLInputElement | null>(null)
const listRef = ref<HTMLElement | null>(null)

const selected = computed(() => props.suppliers.find(sup => sup.id === props.modelValue) ?? null)

function readRecent(): number[] {
  try {
    const parsed = JSON.parse(window.localStorage?.getItem(props.recentKey) ?? '[]')
    return Array.isArray(parsed) ? parsed.map(Number).filter(id => id > 0) : []
  } catch {
    return []
  }
}
const recentIds = ref<number[]>(readRecent())
function rememberRecent(id: number) {
  recentIds.value = [id, ...recentIds.value.filter(item => item !== id)].slice(0, RECENT_LIMIT)
  try {
    window.localStorage?.setItem(props.recentKey, JSON.stringify(recentIds.value))
  } catch {
    // 存不了就只在这次打开里记
  }
}

const collator = new Intl.Collator('zh-Hans-CN')
const sorted = computed(() => [...props.suppliers].sort((a, b) => collator.compare(a.name, b.name)))
const typeLabel = (sup: Supplier) => (sup.type ? supplierTypeLabel(sup.type) : '')
/** 类型快筛：按出现次数排，最多 6 个 */
const types = computed(() => {
  const counts = new Map<string, number>()
  for (const sup of props.suppliers) {
    const label = typeLabel(sup)
    if (label) counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([label, count]) => ({ label, count }))
})

function haystack(sup: Supplier) {
  return [sup.name, typeLabel(sup), sup.contact, sup.phone, sup.address, ...(sup.brands ?? [])].join(' ').toLowerCase()
}
const matches = computed(() => {
  const words = query.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return sorted.value.filter(sup => {
    if (typeFilter.value && typeLabel(sup) !== typeFilter.value) return false
    if (!words.length) return true
    const text = haystack(sup)
    return words.every(word => text.includes(word))
  })
})
const browsing = computed(() => !query.value.trim() && !typeFilter.value)
const recent = computed(() => browsing.value
  ? recentIds.value.map(id => props.suppliers.find(sup => sup.id === id)).filter((sup): sup is Supplier => sup != null)
  : [])
/** 键盘移动的顺序：先最近，再全部（最近选过的在全部里也照常出现，按位置各算一行） */
const visible = computed(() => matches.value.slice(0, RENDER_LIMIT))
const navList = computed(() => [...recent.value, ...visible.value])

/** 名称以外命中的字段带出来，告诉人为什么搜到它 */
function subtext(sup: Supplier) {
  const parts = [typeLabel(sup)]
  const word = query.value.trim().toLowerCase()
  const brands = (sup.brands ?? []).join('、')
  if (word && !sup.name.toLowerCase().includes(word)) {
    if (brands.toLowerCase().includes(word)) parts.push(`品牌 ${brands}`)
    else if (sup.contact?.toLowerCase().includes(word)) parts.push(`联系人 ${sup.contact}`)
    else if (sup.phone?.includes(word)) parts.push(sup.phone)
    else if (sup.address?.toLowerCase().includes(word)) parts.push(sup.address)
  } else if (brands) {
    parts.push(brands)
  }
  return parts.filter(Boolean).join(' · ')
}

function toggle() {
  if (open.value) {
    close()
    return
  }
  open.value = true
  query.value = ''
  typeFilter.value = null
  recentIds.value = readRecent()
  const current = navList.value.findIndex(sup => sup.id === props.modelValue)
  activeIndex.value = Math.max(0, current)
  void nextTick(() => {
    inputRef.value?.focus()
    scrollActiveIntoView()
  })
}
function close() {
  open.value = false
}
function pick(sup: Supplier) {
  rememberRecent(sup.id)
  emit('update:modelValue', sup.id)
  close()
}
function clear() {
  emit('update:modelValue', null)
  close()
}
function setType(label: string | null) {
  typeFilter.value = typeFilter.value === label ? null : label
  inputRef.value?.focus()
}

watch([query, typeFilter], () => { activeIndex.value = 0 })

function scrollActiveIntoView() {
  listRef.value?.querySelector<HTMLElement>(`[data-nav="${activeIndex.value}"]`)?.scrollIntoView({ block: 'nearest' })
}
function onInputKeydown(event: KeyboardEvent) {
  const count = navList.value.length
  if (event.key === 'ArrowDown' && count) {
    event.preventDefault()
    activeIndex.value = (activeIndex.value + 1) % count
    void nextTick(scrollActiveIntoView)
  } else if (event.key === 'ArrowUp' && count) {
    event.preventDefault()
    activeIndex.value = (activeIndex.value - 1 + count) % count
    void nextTick(scrollActiveIntoView)
  } else if (event.key === 'Enter') {
    event.preventDefault()
    const sup = navList.value[activeIndex.value]
    if (sup) pick(sup)
  }
}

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
  <div ref="rootRef" class="sf-root">
    <!-- 选了供货商：和筛选标签同一个样子，点名称重新打开 -->
    <span v-if="modelValue != null" class="sf-tag" :class="{ 'is-open': open }">
      <button type="button" class="sf-tag-body" aria-haspopup="dialog" :aria-expanded="open" @click="toggle">
        <span class="sf-fn">供货商</span><b>{{ selected?.name ?? '已选' }}</b>
      </button>
      <button type="button" class="sf-x" title="清除「供货商」" @click="clear">×</button>
    </span>
    <button v-else type="button" class="sf-trigger" :class="{ 'is-open': open }" aria-haspopup="dialog" :aria-expanded="open" @click="toggle">
      <FluentIcon name="building-shop" :size="13" />
      <span>供货商</span>
    </button>

    <div v-if="open" class="sf-panel" role="dialog" aria-label="按供货商筛选">
      <div class="sf-search">
        <FluentIcon name="search" :size="14" class="sf-search-icon" />
        <input
          ref="inputRef" v-model="query" type="text" class="sf-input"
          placeholder="名称 / 品牌 / 联系人 / 电话" aria-label="搜索供货商"
          role="combobox" aria-autocomplete="list" :aria-expanded="true"
          @keydown="onInputKeydown"
        >
        <button v-if="query" type="button" class="sf-input-clear" title="清空" @click="query = ''; inputRef?.focus()">×</button>
      </div>

      <div v-if="types.length > 1" class="sf-types" role="group" aria-label="按类型收窄">
        <button
          v-for="item in types" :key="item.label" type="button" class="sf-type"
          :class="{ 'is-on': typeFilter === item.label }" :aria-pressed="typeFilter === item.label"
          @click="setType(item.label)"
        >{{ item.label }} <span class="sf-type-count">{{ item.count }}</span></button>
      </div>

      <div ref="listRef" class="sf-list" role="listbox" aria-label="供货商">
        <template v-if="recent.length">
          <div class="sf-group">最近选过</div>
          <button
            v-for="(sup, index) in recent" :key="`r-${sup.id}`" type="button" role="option"
            class="sf-item" :class="{ 'is-active': activeIndex === index, 'is-selected': sup.id === modelValue }"
            :data-nav="index" :aria-selected="sup.id === modelValue"
            @mouseenter="activeIndex = index" @click="pick(sup)"
          >
            <span class="sf-name">{{ sup.name }}</span>
            <span class="sf-sub">{{ subtext(sup) }}</span>
            <FluentIcon v-if="sup.id === modelValue" name="checkmark" :size="13" class="sf-check" />
          </button>
        </template>

        <div class="sf-group">
          <template v-if="browsing">全部供货商 · {{ suppliers.length }} 家</template>
          <template v-else>找到 {{ matches.length }} 家</template>
        </div>
        <button
          v-for="(sup, index) in visible" :key="sup.id" type="button" role="option"
          class="sf-item" :class="{ 'is-active': activeIndex === recent.length + index, 'is-selected': sup.id === modelValue }"
          :data-nav="recent.length + index" :aria-selected="sup.id === modelValue"
          @mouseenter="activeIndex = recent.length + index" @click="pick(sup)"
        >
          <span class="sf-name">{{ sup.name }}</span>
          <span class="sf-sub">{{ subtext(sup) }}</span>
          <FluentIcon v-if="sup.id === modelValue" name="checkmark" :size="13" class="sf-check" />
        </button>
        <div v-if="matches.length > visible.length" class="sf-more">还有 {{ matches.length - visible.length }} 家，继续输入缩小范围</div>
        <div v-if="!matches.length" class="sf-empty">没有匹配的供货商</div>
      </div>

      <div class="sf-foot">
        <span><kbd class="fb-kbd">↑</kbd><kbd class="fb-kbd">↓</kbd> 选择　<kbd class="fb-kbd">Enter</kbd> 确定</span>
        <button v-if="modelValue != null" type="button" class="sf-foot-clear" @click="clear">不限供货商</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.sf-root { position: relative; display: inline-flex; }

/* 触发按钮 / 已选标签：与 DateRangeFilter、FilterTag 同一个样子 */
.sf-trigger {
  height: 28px; padding: 0 10px;
  display: inline-flex; align-items: center; gap: 4px;
  border: 1px dashed var(--fui-stroke-2); border-radius: var(--fui-radius-md);
  background: transparent; color: var(--fui-text-2);
  font: inherit; font-size: var(--fui-fs-sm); cursor: pointer;
}
.sf-trigger:hover,
.sf-trigger.is-open { border-style: solid; border-color: var(--fui-brand); color: var(--fui-brand); }
.sf-tag {
  height: 28px; padding: 0 4px 0 0;
  display: inline-flex; align-items: center;
  border: 1px solid var(--fui-brand-border); border-radius: var(--fui-radius-md);
  background: var(--fui-brand-subtle); color: var(--fui-text-1); font-size: var(--fui-fs-sm);
}
.sf-tag-body {
  height: 100%; max-width: 240px; padding: 0 6px 0 10px;
  display: inline-flex; align-items: center; gap: 6px;
  border: none; background: transparent; color: inherit; font: inherit; cursor: pointer;
}
.sf-tag-body b { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sf-fn { color: var(--fui-text-3); flex-shrink: 0; }
.sf-x {
  width: 18px; height: 18px;
  display: inline-flex; align-items: center; justify-content: center;
  border: none; border-radius: var(--fui-radius-sm); background: transparent;
  color: var(--fui-text-3); font-size: var(--fui-fs-base); cursor: pointer;
}
.sf-x:hover { background: var(--fui-danger-bg); color: var(--fui-danger-fg); }

.sf-panel {
  position: absolute; top: calc(100% + 6px); left: 0; z-index: 30;
  width: 340px;
  display: flex; flex-direction: column;
  border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1); box-shadow: var(--fui-shadow-flyout);
}

.sf-search { position: relative; display: flex; align-items: center; padding: 8px; border-bottom: 1px solid var(--fui-stroke-subtle); }
.sf-search-icon { position: absolute; left: 18px; color: var(--fui-text-3); pointer-events: none; }
.sf-input {
  width: 100%; height: 32px; padding: 0 32px; box-sizing: border-box;
  border: 1px solid var(--fui-stroke-1); border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-1);
  font: inherit; font-size: var(--fui-fs-base); outline: none;
}
.sf-input:focus { border-color: var(--fui-stroke-focus-1); }
.sf-input::placeholder { color: var(--fui-text-3); }
.sf-input-clear {
  position: absolute; right: 14px; width: 20px; height: 20px;
  border: none; border-radius: var(--fui-radius-sm); background: transparent;
  color: var(--fui-text-3); font-size: var(--fui-fs-base); cursor: pointer;
}
.sf-input-clear:hover { background: var(--fui-neutral-hover); color: var(--fui-text-1); }

.sf-types { display: flex; flex-wrap: wrap; gap: 6px; padding: 8px 8px 4px; }
.sf-type {
  height: 24px; padding: 0 8px;
  display: inline-flex; align-items: center; gap: 4px;
  border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-full);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-2);
  font: inherit; font-size: var(--fui-fs-xs); cursor: pointer;
}
.sf-type:hover { border-color: var(--fui-brand-border); color: var(--fui-brand); }
.sf-type.is-on { border-color: var(--fui-brand); background: var(--fui-brand-subtle); color: var(--fui-brand); font-weight: 600; }
.sf-type-count { font-family: var(--fui-font-number); color: var(--fui-text-3); font-weight: 400; }

.sf-list { max-height: 320px; overflow-y: auto; padding: 4px; }
.sf-group { padding: 8px 8px 4px; font-size: var(--fui-fs-xs); font-weight: 600; color: var(--fui-text-3); }
.sf-item {
  width: 100%; min-height: 32px; padding: 4px 8px;
  display: flex; align-items: center; gap: 8px;
  border: none; border-radius: var(--fui-radius-md); background: transparent;
  color: var(--fui-text-1); font: inherit; font-size: var(--fui-fs-base); text-align: left; cursor: pointer;
}
.sf-item.is-active { background: var(--fui-neutral-hover); }
.sf-item.is-selected .sf-name { color: var(--fui-brand); font-weight: 600; }
.sf-name { flex: none; max-width: 60%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sf-sub { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--fui-fs-xs); color: var(--fui-text-3); }
.sf-check { flex: none; color: var(--fui-brand); }
.sf-more,
.sf-empty { padding: 8px; font-size: var(--fui-fs-sm); color: var(--fui-text-3); text-align: center; }

.sf-foot {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 6px 10px; border-top: 1px solid var(--fui-stroke-subtle);
  font-size: var(--fui-fs-xs); color: var(--fui-text-3);
}
.sf-foot kbd + kbd { margin-left: 2px; }
.sf-foot-clear { padding: 0; border: none; background: transparent; color: var(--fui-brand); font: inherit; cursor: pointer; }
.sf-foot-clear:hover { text-decoration: underline; }
</style>
