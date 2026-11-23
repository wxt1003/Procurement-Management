<script setup lang="ts">
/**
 * 库位快速选择器（方案一：输入框即搜索 + 智能置顶 + 紧凑多列网格弹层）。
 *
 * 解决库位有几十个时原生 <select> 单列滚动慢、打断键盘流的问题：
 * · 键盘党：聚焦直接打字过滤（忽略大小写 / 横线 / 前导零，支持中文拼音首字母），
 *   ↑↓←→ 二维移动，Enter 选中（在入库卡片里顺延跳下一行），Esc 取消；
 * · 鼠标党：不打字时以 3~4 列紧凑网格一屏展开，顶上置顶推荐（同款 / 本车 / 最近常用），
 *   库位多且带前缀规律时自动按前缀分组，扫一眼即可点击；
 * · 支持两种形态：mode="input"（行内输入框）与 mode="action"（按钮触发，如「全部放到…」）。
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import {
  buildPinnedLocations,
  filterLocations,
  gridColumnsFor,
  groupLocations,
  highlightLocationParts,
  moveNavIndex,
  resolveExactLocation,
  type LocationHint,
  type NavSection,
} from '../../domain/locationPicker'
import { useRecentLocations } from '../../composables/useRecentLocations'

const props = withDefaults(defineProps<{
  /** 当前已选库位（空串 = 沿用 / 不指定）；action 模式下忽略 */
  modelValue?: string
  /** 可选库位字典（按设置页 sort_order） */
  locations: string[]
  /** input = 行内输入框即搜索框；action = 按钮触发，搜索框在弹层顶部 */
  mode?: 'input' | 'action'
  /** input 空值占位文案（如「沿用 A-01」「不指定」「选库位」）；action 模式下为按钮文案 */
  placeholder?: string
  /** 是否在弹层顶上给出空值动作行（恢复沿用 / 不指定 / 清空） */
  allowEmpty?: boolean
  /** 空值动作行文案 */
  emptyActionLabel?: string
  /** 空值动作行右侧标签（例如沿用的库位名 A-01） */
  emptyActionBadge?: string
  /** 弹层标题 */
  popTitle?: string
  /** 上下文推荐库位（同款其他批次、本车已选等）；组件会自动拼接最近常用库位 */
  hints?: LocationHint[]
  /** 已被同组其他项占用的库位（分放多库位时标「已选」防重复） */
  usedLocations?: string[]
  /** 空值时占位符标红（分放子行必选未填） */
  dangerWhenEmpty?: boolean
  /** 触发控件外观变体 */
  variant?: 'fld' | 'piece' | 'compact'
  disabled?: boolean
  title?: string
  ariaLabel?: string
  /** 透传给内部 <input> 的 data-* 属性，衔接卡片的 Enter 跳下一行 / 分放跳转 */
  inputAttrs?: Record<string, string | number | undefined>
}>(), {
  modelValue: '',
  mode: 'input',
  placeholder: '不指定',
  allowEmpty: true,
  emptyActionLabel: '不指定库位',
  emptyActionBadge: '',
  popTitle: '选择库位',
  hints: () => [],
  usedLocations: () => [],
  dangerWhenEmpty: false,
  variant: 'fld',
  disabled: false,
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
  /** 明确点选或按 Enter 选中某项（含空串）时触发 */
  select: [value: string]
  /** 弹层关闭 */
  close: []
}>()

const { recentLocations, recordRecentLocation } = useRecentLocations()

const POP_WIDTH = 420
const POP_LIST_MAX = 340
const POP_CHROME = 84
const POP_MIN_LIST = 160

const open = ref(false)
const query = ref('')
const dirty = ref(false)
const hl = ref(0)

const inputRef = ref<HTMLInputElement | null>(null)
const actionBtnRef = ref<HTMLButtonElement | null>(null)
const searchInputRef = ref<HTMLInputElement | null>(null)
const popRef = ref<HTMLElement | null>(null)

const popPos = ref<{ top?: number; bottom?: number; left: number; listMax: number }>({
  top: 0,
  left: 0,
  listMax: POP_LIST_MAX,
})

/** 当前值若因字典变更已不在列表中，仍保留在候选里免得看不见 */
const allOptions = computed(() => {
  const current = props.modelValue.trim()
  if (current && !props.locations.includes(current)) return [current, ...props.locations]
  return props.locations
})

const usedSet = computed(() => new Set(props.usedLocations.filter(Boolean)))
const cols = computed(() => gridColumnsFor(allOptions.value))

interface RenderTile {
  name: string
  tag?: string
  navIndex: number
  current: boolean
  used: boolean
}

interface RenderSection {
  key: string
  title: string
  count: number
  tiles: RenderTile[]
}

const popModel = computed(() => {
  const filter = props.mode === 'action' ? query.value.trim() : (dirty.value ? query.value.trim() : '')
  const current = props.mode === 'input' ? props.modelValue.trim() : ''
  const navValues: string[] = []
  const navSections: NavSection[] = []
  let topAction: { navIndex: number; label: string; badge: string; current: boolean } | null = null
  const sections: RenderSection[] = []

  if (filter) {
    const matched = filterLocations(allOptions.value, filter)
    const tiles: RenderTile[] = matched.map(name => {
      const navIndex = navValues.length
      navValues.push(name)
      return {
        name,
        navIndex,
        current: name === current,
        used: usedSet.value.has(name),
      }
    })
    if (tiles.length) {
      sections.push({ key: '__match__', title: '', count: tiles.length, tiles })
      navSections.push({ kind: 'grid', count: tiles.length })
    }
    return { filter, topAction, sections, navValues, navSections, matchedCount: matched.length }
  }

  if (props.allowEmpty) {
    topAction = {
      navIndex: navValues.length,
      label: props.emptyActionLabel,
      badge: props.emptyActionBadge,
      current: props.mode === 'input' && current === '',
    }
    navValues.push('')
    navSections.push({ kind: 'row', count: 1 })
  }

  const combinedHints: LocationHint[] = [
    ...props.hints,
    ...recentLocations.value.map(name => ({ name, tag: '最近' })),
  ]
  const pinned = buildPinnedLocations(allOptions.value, combinedHints, {
    exclude: props.emptyActionBadge ? [props.emptyActionBadge] : [],
    limit: cols.value * 2,
  })
  if (pinned.length) {
    const tiles: RenderTile[] = pinned.map(item => {
      const navIndex = navValues.length
      navValues.push(item.name)
      return {
        name: item.name,
        tag: item.tag,
        navIndex,
        current: item.name === current,
        used: usedSet.value.has(item.name),
      }
    })
    sections.push({ key: '__pinned__', title: '常用 / 推荐', count: tiles.length, tiles })
    navSections.push({ kind: 'grid', count: tiles.length })
  }

  const groups = groupLocations(allOptions.value)
  for (const group of groups) {
    const title = group.title || (pinned.length ? '全部库位' : '')
    const tiles: RenderTile[] = group.items.map(name => {
      const navIndex = navValues.length
      navValues.push(name)
      return {
        name,
        navIndex,
        current: name === current,
        used: usedSet.value.has(name),
      }
    })
    sections.push({ key: group.title || '__all__', title, count: tiles.length, tiles })
    navSections.push({ kind: 'grid', count: tiles.length })
  }

  return { filter, topAction, sections, navValues, navSections, matchedCount: allOptions.value.length }
})

const displayValue = computed(() => {
  if (open.value && dirty.value) return query.value
  return props.modelValue
})

const popStyle = computed(() => {
  const pos = popPos.value
  return pos.bottom != null
    ? { bottom: `${pos.bottom}px`, left: `${pos.left}px` }
    : { top: `${pos.top ?? 0}px`, left: `${pos.left}px` }
})

function anchorEl(): HTMLElement | null {
  return props.mode === 'action' ? actionBtnRef.value : inputRef.value
}

function place() {
  const anchor = anchorEl()
  if (!anchor || !open.value) return
  const rect = anchor.getBoundingClientRect()
  const below = window.innerHeight - rect.bottom
  const above = rect.top
  const flip = below - POP_CHROME - 12 < POP_MIN_LIST && above > below
  const room = (flip ? above : below) - POP_CHROME - 12
  const listMax = Math.max(POP_MIN_LIST, Math.min(POP_LIST_MAX, Math.round(room)))
  const width = Math.min(POP_WIDTH, window.innerWidth - 16)
  // action 按钮常靠卡片右上角：优先按右边缘对齐，避免弹层往右撑出屏幕
  const preferredLeft = props.mode === 'action' ? rect.right - width : rect.left
  const left = Math.round(Math.max(8, Math.min(preferredLeft, window.innerWidth - width - 8)))
  if (flip) {
    popPos.value = { bottom: Math.round(window.innerHeight - rect.top + 4), left, listMax }
  } else {
    popPos.value = { top: Math.round(rect.bottom + 4), left, listMax }
  }
}

function onWindowScroll(event: Event) {
  if (event.target instanceof Node && popRef.value?.contains(event.target)) return
  place()
}

function listen(on: boolean) {
  const method = on ? 'addEventListener' : 'removeEventListener'
  window[method]('resize', place)
  window[method]('scroll', onWindowScroll, true)
}

function defaultHighlight(): number {
  const model = popModel.value
  if (model.navValues.length === 0) return -1
  if (props.mode === 'input' && !dirty.value) {
    const current = props.modelValue.trim()
    if (current) {
      // 优先高亮主列表或推荐里第一次出现的当前项
      const hit = model.navValues.findIndex(v => v === current)
      if (hit >= 0) return hit
    } else if (model.topAction) {
      return model.topAction.navIndex
    }
  }
  return 0
}

function scrollHighlightIntoView() {
  void nextTick(() => popRef.value?.querySelector('.is-hl')?.scrollIntoView({ block: 'nearest' }))
}

function openPop() {
  if (props.disabled) return
  query.value = props.mode === 'input' ? props.modelValue : ''
  dirty.value = false
  open.value = true
  listen(true)
  place()
  hl.value = defaultHighlight()
  void nextTick(() => {
    place()
    if (props.mode === 'action') searchInputRef.value?.focus()
    scrollHighlightIntoView()
  })
}

function closePop(emitClose = true) {
  if (!open.value) return
  open.value = false
  dirty.value = false
  query.value = props.mode === 'input' ? props.modelValue : ''
  listen(false)
  if (emitClose) emit('close')
}

function commit(value: string, viaKeyboard: boolean) {
  if (value) recordRecentLocation(value)
  if (props.mode === 'input' && value !== props.modelValue) {
    emit('update:modelValue', value)
  }
  emit('select', value)
  closePop(true)
  if (!viaKeyboard && props.mode === 'input') {
    inputRef.value?.blur()
  }
}

function onInputFocus(event: FocusEvent) {
  const input = event.target as HTMLInputElement
  input.select()
  openPop()
}

function onInputClick() {
  if (!open.value) openPop()
}

function onInputChange(event: Event) {
  query.value = (event.target as HTMLInputElement).value
  dirty.value = true
  if (!open.value) {
    open.value = true
    listen(true)
  }
  place()
  hl.value = popModel.value.navValues.length > 0 ? 0 : -1
  scrollHighlightIntoView()
}

function onActionSearchInput(event: Event) {
  query.value = (event.target as HTMLInputElement).value
  dirty.value = true
  hl.value = popModel.value.navValues.length > 0 ? 0 : -1
  scrollHighlightIntoView()
}

function onInputBlur(event: FocusEvent) {
  if (event.relatedTarget instanceof Node && popRef.value?.contains(event.relatedTarget)) return
  if (props.mode === 'input' && dirty.value) {
    const trimmed = query.value.trim()
    if (trimmed === '' && props.allowEmpty) {
      if (props.modelValue !== '') {
        emit('update:modelValue', '')
        emit('select', '')
      }
    } else {
      const exact = resolveExactLocation(allOptions.value, trimmed)
      if (exact && exact !== props.modelValue) {
        recordRecentLocation(exact)
        emit('update:modelValue', exact)
        emit('select', exact)
      }
    }
  }
  closePop(true)
}

function onActionToggle() {
  if (open.value) closePop(true)
  else openPop()
}

function onActionSearchBlur(event: FocusEvent) {
  if (event.relatedTarget instanceof Node) {
    if (popRef.value?.contains(event.relatedTarget) || event.relatedTarget === actionBtnRef.value) return
  }
  closePop(true)
}

/** 点弹层里的按钮或空白处时不抢走焦点，只有点 action 模式的搜索框才允许获焦 */
function onPopMousedown(event: MouseEvent) {
  if (!(event.target instanceof HTMLInputElement)) event.preventDefault()
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    if (open.value) {
      event.preventDefault()
      event.stopPropagation()
      closePop(true)
      if (props.mode === 'action') actionBtnRef.value?.focus()
    }
    return
  }

  if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    if (!open.value) {
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        openPop()
      }
      return
    }
    // 正在输入框里编辑文字时，左右键留给移动光标，只拦截上下键
    const editingText = dirty.value && query.value.length > 0
    if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && editingText) return
    event.preventDefault()
    const dir = event.key === 'ArrowDown' ? 'down'
      : event.key === 'ArrowUp' ? 'up'
        : event.key === 'ArrowLeft' ? 'left' : 'right'
    hl.value = moveNavIndex(popModel.value.navSections, hl.value, dir, cols.value)
    scrollHighlightIntoView()
    return
  }

  if (event.key !== 'Enter') return

  // Ctrl+Enter / Cmd+Enter 留给外层卡片「审核入库」，只顺手收起弹层
  if (event.ctrlKey || event.metaKey) {
    closePop(false)
    return
  }

  if (!open.value) return

  if (props.mode === 'action') {
    event.preventDefault()
    event.stopPropagation()
  }

  const values = popModel.value.navValues
  if (dirty.value && query.value.trim() === '' && props.allowEmpty) {
    commit('', true)
    return
  }
  if (hl.value >= 0 && hl.value < values.length) {
    commit(values[hl.value], true)
    return
  }
  if (dirty.value) {
    const exact = resolveExactLocation(allOptions.value, query.value)
    if (exact) {
      commit(exact, true)
      return
    }
  }
  closePop(true)
}

watch(() => props.locations, () => {
  if (open.value) {
    hl.value = defaultHighlight()
    void nextTick(place)
  }
})

onBeforeUnmount(() => listen(false))

defineExpose({
  focus: () => inputRef.value?.focus(),
  open: () => openPop(),
})
</script>

<template>
  <button
    v-if="mode === 'action'"
    ref="actionBtnRef"
    type="button"
    class="loc-action"
    :class="{ 'is-open': open }"
    :disabled="disabled"
    :title="title"
    :aria-label="ariaLabel || placeholder"
    :aria-expanded="open"
    @mousedown="open && $event.preventDefault()"
    @click="onActionToggle"
  >
    <span class="loc-action__text">{{ placeholder }}</span>
    <FluentIcon name="chevron-down" :size="12" class="loc-action__chev" />
  </button>

  <span
    v-else
    class="loc-field"
    :class="[
      `is-${variant}`,
      { 'is-empty': !modelValue, 'is-danger': dangerWhenEmpty && !modelValue, 'is-open': open },
    ]"
  >
    <input
      ref="inputRef"
      v-bind="inputAttrs"
      class="loc-field__input"
      :value="displayValue"
      :placeholder="placeholder"
      :disabled="disabled"
      :title="title || modelValue || placeholder"
      :aria-label="ariaLabel || '库位'"
      autocomplete="off"
      @focus="onInputFocus"
      @click="onInputClick"
      @input="onInputChange"
      @blur="onInputBlur"
      @keydown="handleKeydown"
    >
    <FluentIcon name="chevron-down" :size="11" class="loc-field__chev" />
  </span>

  <Teleport to="body">
    <div
      v-if="open"
      ref="popRef"
      class="loc-pop"
      :style="popStyle"
      @mousedown="onPopMousedown"
    >
      <div v-if="mode === 'action'" class="loc-pop__search">
        <FluentIcon name="search" :size="13" class="loc-pop__search-ico" />
        <input
          ref="searchInputRef"
          :value="query"
          class="loc-pop__search-input"
          placeholder="输入库位筛选（支持缩写 / 拼音），回车选中…"
          autocomplete="off"
          @input="onActionSearchInput"
          @blur="onActionSearchBlur"
          @keydown="handleKeydown"
        >
        <span class="loc-pop__count">{{ popModel.filter ? `${popModel.matchedCount} / ${allOptions.length}` : `共 ${allOptions.length}` }}</span>
      </div>
      <div v-else class="loc-pop__head">
        <b>{{ popTitle }}</b>
        <span>· 共 {{ allOptions.length }} 个</span>
        <span v-if="popModel.filter" class="loc-pop__filter">筛选「{{ popModel.filter }}」· 命中 {{ popModel.matchedCount }}</span>
      </div>

      <div class="loc-pop__scroll" :style="{ maxHeight: `${popPos.listMax}px` }">
        <template v-if="popModel.topAction">
          <button
            type="button"
            class="loc-pop__act"
            :class="{ 'is-hl': hl === popModel.topAction.navIndex, 'is-cur': popModel.topAction.current }"
            @mouseenter="hl = popModel.topAction.navIndex"
            @click="commit('', false)"
          >
            <span class="loc-pop__act-ico">{{ popModel.topAction.badge ? '↺' : '○' }}</span>
            <span>{{ popModel.topAction.label }}</span>
            <span v-if="popModel.topAction.badge" class="loc-pop__act-badge">{{ popModel.topAction.badge }}</span>
            <span v-if="popModel.topAction.current" class="loc-pop__act-cur">当前</span>
          </button>
          <div class="loc-pop__sep" />
        </template>

        <div v-if="popModel.sections.length === 0" class="loc-pop__empty">
          <template v-if="popModel.filter">
            没有匹配「<b>{{ popModel.filter }}</b>」的库位
          </template>
          <template v-else>
            还没有可选库位，请先在「设置 → 系统字段管理」里添加
          </template>
        </div>

        <template v-for="section in popModel.sections" :key="section.key">
          <div v-if="section.title" class="loc-pop__grp">
            {{ section.title }}<span>{{ section.count }}</span>
          </div>
          <div class="loc-pop__grid" :style="{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }">
            <button
              v-for="tile in section.tiles"
              :key="`${section.key}:${tile.name}`"
              type="button"
              class="loc-tile"
              :class="{
                'is-hl': hl === tile.navIndex,
                'is-cur': tile.current,
                'is-used': tile.used && !tile.current,
              }"
              :title="tile.used && !tile.current ? `${tile.name}（同分放已选）` : tile.name"
              @mouseenter="hl = tile.navIndex"
              @click="commit(tile.name, false)"
            >
              <span class="loc-tile__name">
                <template v-if="popModel.filter">
                  {{ highlightLocationParts(tile.name, popModel.filter).before }}<mark>{{ highlightLocationParts(tile.name, popModel.filter).hit }}</mark>{{ highlightLocationParts(tile.name, popModel.filter).after }}
                </template>
                <template v-else>{{ tile.name }}</template>
              </span>
              <span v-if="tile.used && !tile.current" class="loc-tile__tag">已选</span>
              <span v-else-if="tile.tag" class="loc-tile__tag">{{ tile.tag }}</span>
            </button>
          </div>
        </template>
      </div>

      <div class="loc-pop__foot">
        <span>↑↓←→ 选择</span>
        <span>Enter 确定</span>
        <span>Esc 关闭</span>
        <span class="sp">支持缩写 / 拼音搜</span>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
/* ── 行内输入框形态 ── */
.loc-field {
  position: relative;
  display: inline-flex;
  align-items: center;
  width: 100%;
  min-width: 0;
}
.loc-field__input {
  width: 100%;
  min-width: 0;
  border: 1px solid transparent;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-1);
  font-family: inherit;
  outline: none;
  text-overflow: ellipsis;
  transition: border-color .1s ease, background-color .1s ease;
}
.loc-field__input::placeholder {
  color: var(--fui-text-3);
  font-weight: 400;
}
.loc-field.is-danger .loc-field__input::placeholder {
  color: var(--fui-danger-fg);
}
.loc-field__chev {
  position: absolute;
  right: 4px;
  pointer-events: none;
  color: var(--fui-text-3);
  opacity: 0;
  transition: opacity .1s ease, transform .12s ease;
}
.loc-field:hover .loc-field__chev,
.loc-field.is-open .loc-field__chev {
  opacity: 1;
}
.loc-field.is-open .loc-field__chev {
  transform: rotate(180deg);
}

/* 变体 1：入库卡片主行 .fld */
.loc-field.is-fld .loc-field__input {
  height: 28px;
  padding: 0 20px 0 6px;
  font-size: var(--fui-fs-base);
}
.loc-field.is-fld .loc-field__input:hover,
.loc-field.is-fld.is-open .loc-field__input {
  border-color: var(--fui-stroke-1);
  background: var(--fui-neutral-bg-1);
}
.loc-field.is-fld .loc-field__input:focus {
  border-color: var(--fui-stroke-focus-1);
  background: var(--fui-neutral-bg-1);
}

/* 变体 2：分放子行 .piece */
.loc-field.is-piece {
  width: 88px;
  flex-shrink: 0;
}
.loc-field.is-piece .loc-field__input {
  height: 22px;
  padding: 0 16px 0 4px;
  border-radius: var(--fui-radius-sm);
  font-size: var(--fui-fs-sm);
}
.loc-field.is-piece .loc-field__input:hover,
.loc-field.is-piece.is-open .loc-field__input {
  border-color: var(--fui-stroke-1);
  background: var(--fui-neutral-bg-1);
}
.loc-field.is-piece .loc-field__input:focus {
  border-color: var(--fui-stroke-focus-1);
  background: var(--fui-neutral-bg-1);
}

/* 变体 3：台账 / 退货表格行内紧凑输入框 */
.loc-field.is-compact .loc-field__input {
  height: 24px;
  padding: 0 20px 0 6px;
  border-color: var(--fui-stroke-1);
  background: var(--fui-neutral-bg-1);
  font-size: var(--fui-fs-sm);
}
.loc-field.is-compact .loc-field__chev {
  opacity: 1;
}
.loc-field.is-compact .loc-field__input:focus {
  border-color: var(--fui-stroke-focus-1);
}

/* ── 按钮触发形态（卡片头「全部放到…」） ── */
.loc-action {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 104px;
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-2);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  cursor: pointer;
  outline: none;
  white-space: nowrap;
}
.loc-action:hover {
  border-color: var(--fui-brand-border);
  color: var(--fui-text-1);
}
.loc-action.is-open,
.loc-action:focus-visible {
  border-color: var(--fui-stroke-focus-1);
  color: var(--fui-text-1);
}
.loc-action__chev {
  flex-shrink: 0;
  color: var(--fui-text-3);
  transition: transform .12s ease;
}
.loc-action.is-open .loc-action__chev {
  transform: rotate(180deg);
}
</style>

<!-- 弹层 Teleport 到 body，scoped 够不着，单独一段 -->
<style>
.loc-pop {
  position: fixed;
  z-index: var(--fui-z-overlay);
  width: 420px;
  max-width: calc(100vw - 16px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  box-shadow: var(--fui-shadow-flyout);
  font-size: var(--fui-fs-base);
  color: var(--fui-text-2);
}

.loc-pop__head {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  white-space: nowrap;
}
.loc-pop__head b {
  font-weight: 600;
  color: var(--fui-text-1);
}
.loc-pop__filter {
  margin-left: auto;
  color: var(--fui-brand);
}

.loc-pop__search {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  background: var(--fui-neutral-bg-2);
}
.loc-pop__search-ico {
  flex-shrink: 0;
  color: var(--fui-text-3);
}
.loc-pop__search-input {
  flex: 1;
  min-width: 0;
  height: 24px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--fui-text-1);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  outline: none;
}
.loc-pop__search-input::placeholder {
  color: var(--fui-text-3);
}
.loc-pop__count {
  flex-shrink: 0;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  white-space: nowrap;
}

.loc-pop__scroll {
  overflow-y: auto;
  padding: 6px 8px 8px;
}

.loc-pop__act {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  height: 30px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: var(--fui-radius-md);
  background: transparent;
  font: inherit;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-2);
  text-align: left;
  cursor: pointer;
  white-space: nowrap;
}
.loc-pop__act:hover,
.loc-pop__act.is-hl {
  background: var(--fui-neutral-hover);
}
.loc-pop__act.is-hl {
  border-color: var(--fui-stroke-focus-1);
}
.loc-pop__act.is-cur {
  background: var(--fui-brand-subtle);
  border-color: var(--fui-brand-border);
  color: var(--fui-brand);
  font-weight: 600;
}
.loc-pop__act.is-cur.is-hl {
  border-color: var(--fui-stroke-focus-1);
}
.loc-pop__act-ico {
  width: 14px;
  text-align: center;
  color: var(--fui-text-3);
}
.loc-pop__act.is-cur .loc-pop__act-ico {
  color: var(--fui-brand);
}
.loc-pop__act-badge {
  padding: 0 6px;
  border-radius: var(--fui-radius-sm);
  background: var(--fui-neutral-bg-3);
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  color: var(--fui-text-1);
}
.loc-pop__act.is-cur .loc-pop__act-badge {
  background: var(--fui-neutral-bg-1);
  color: var(--fui-brand);
}
.loc-pop__act-cur {
  margin-left: auto;
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  color: var(--fui-brand);
}
.loc-pop__sep {
  height: 1px;
  margin: 6px 2px 4px;
  background: var(--fui-stroke-subtle);
}

.loc-pop__grp {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 2px 4px;
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  color: var(--fui-text-3);
}
.loc-pop__scroll > .loc-pop__grp:first-child {
  padding-top: 2px;
}
.loc-pop__grp span {
  font-weight: 400;
}

.loc-pop__grid {
  display: grid;
  gap: 6px;
}

.loc-tile {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  min-width: 0;
  height: 30px;
  padding: 0 8px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  color: var(--fui-text-1);
  text-align: left;
  cursor: pointer;
  transition: border-color .08s ease, background-color .08s ease;
}
.loc-tile:hover {
  border-color: var(--fui-stroke-1);
  background: var(--fui-neutral-hover);
}
.loc-tile.is-hl {
  border-color: var(--fui-stroke-focus-1);
  background: var(--fui-neutral-hover);
}
.loc-tile.is-cur {
  border-color: var(--fui-brand-border);
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
  font-weight: 600;
}
.loc-tile.is-cur.is-hl {
  border-color: var(--fui-stroke-focus-1);
}
.loc-tile.is-used {
  border-style: dashed;
  background: var(--fui-neutral-bg-2);
  color: var(--fui-text-3);
  font-weight: 400;
}
.loc-tile__name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.loc-tile__name mark {
  background: none;
  color: var(--fui-brand);
  font-weight: 600;
}
.loc-tile__tag {
  flex-shrink: 0;
  font-size: var(--fui-fs-xs);
  font-weight: 400;
  color: var(--fui-text-3);
}
.loc-tile.is-cur .loc-tile__tag {
  color: var(--fui-brand);
}

.loc-pop__empty {
  padding: 16px 8px;
  text-align: center;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}
.loc-pop__empty b {
  color: var(--fui-text-1);
  font-weight: 600;
}

.loc-pop__foot {
  display: flex;
  gap: 12px;
  padding: 6px 12px;
  border-top: 1px solid var(--fui-stroke-subtle);
  background: var(--fui-neutral-bg-2);
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  white-space: nowrap;
}
.loc-pop__foot .sp {
  margin-left: auto;
}
</style>
