<script setup lang="ts">
/**
 * 「＋ 添加筛选」弹层，分两步在同一块弹层里完成：
 * 1. 先选字段（状态 / 欠款）；
 * 2. 弹层原地换成这个字段的可选值，顶部「‹ 字段名」可退回上一步；选中即关闭。
 *
 * 不做向右弹出的二级菜单——那样看起来像导航菜单，不像筛选。
 * 已选的值打勾，字段那一行后面带出当前值；选同一字段的另一个值就是替换。
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'

export interface FilterMenuOption {
  label: string
  value: string
}

export interface FilterMenuField {
  key: string
  label: string
  options: FilterMenuOption[]
  /** 当前选中的值；没选为 undefined */
  value?: string
}

const props = withDefaults(defineProps<{ fields: FilterMenuField[]; label?: string }>(), { label: '添加筛选' })
const emit = defineEmits<{ pick: [key: string, value: string] }>()

const open = ref(false)
/** null = 第一步（选字段）；否则是第二步正在选值的字段 */
const fieldKey = ref<string | null>(null)
const rootRef = ref<HTMLElement | null>(null)
const field = computed(() => props.fields.find(item => item.key === fieldKey.value) ?? null)

function toggle() {
  open.value = !open.value
  fieldKey.value = null
}
function close() {
  open.value = false
  fieldKey.value = null
}
function pick(option: FilterMenuOption) {
  if (!field.value) return
  emit('pick', field.value.key, option.value)
  close()
}
const currentLabel = (item: FilterMenuField) => item.options.find(option => option.value === item.value)?.label

function onDocumentPointer(event: PointerEvent) {
  if (rootRef.value && !rootRef.value.contains(event.target as Node)) close()
}
function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  // 第二步按 Esc 先退回字段列表，再按一次才关
  if (fieldKey.value) fieldKey.value = null
  else close()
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
  <div ref="rootRef" class="fm-root">
    <button type="button" class="fm-trigger" :class="{ 'is-open': open }" aria-haspopup="dialog" :aria-expanded="open" @click="toggle">
      <FluentIcon name="add" :size="13" />
      <span>{{ label }}</span>
    </button>

    <div v-if="open" class="fm-panel" role="dialog" :aria-label="field ? `按${field.label}筛选` : '选择筛选字段'">
      <!-- 第一步：选字段 -->
      <template v-if="!field">
        <div class="fm-head">按什么筛选</div>
        <button v-for="item in fields" :key="item.key" type="button" class="fm-item" @click="fieldKey = item.key">
          <span class="fm-label">{{ item.label }}</span>
          <span v-if="currentLabel(item)" class="fm-current" :title="currentLabel(item)">{{ currentLabel(item) }}</span>
          <FluentIcon name="chevron-right" :size="12" class="fm-arrow" />
        </button>
      </template>

      <!-- 第二步：同一块弹层里换成这个字段的可选值 -->
      <template v-else>
        <button type="button" class="fm-back" title="返回上一步" @click="fieldKey = null">
          <FluentIcon name="chevron-left" :size="12" />
          <span>{{ field.label }}</span>
        </button>
        <!-- 选项多（供应商、单号）时在弹层里滚动 -->
        <div class="fm-options">
          <button
            v-for="option in field.options" :key="option.value" type="button" class="fm-item"
            :class="{ 'is-selected': field.value === option.value }" role="radio" :aria-checked="field.value === option.value"
            :title="option.label" @click="pick(option)"
          >
            <span class="fm-label">{{ option.label }}</span>
            <FluentIcon v-if="field.value === option.value" name="checkmark" :size="13" class="fm-check" />
          </button>
          <div v-if="!field.options.length" class="fm-head">没有可选的值</div>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.fm-root { position: relative; display: inline-flex; }

.fm-trigger {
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
.fm-trigger:hover,
.fm-trigger.is-open { border-style: solid; border-color: var(--fui-brand); color: var(--fui-brand); }

/* 两步共用同一块弹层，宽度固定，切换时不跳 */
.fm-panel {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  z-index: 30;
  width: 220px;
  padding: 4px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-flyout);
}

.fm-head { padding: 6px 10px 4px; font-size: var(--fui-fs-sm); color: var(--fui-text-3); }

.fm-back {
  width: 100%;
  height: 30px;
  margin-bottom: 2px;
  padding: 0 8px;
  display: flex;
  align-items: center;
  gap: 4px;
  border: none;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  border-radius: var(--fui-radius-md) var(--fui-radius-md) 0 0;
  background: transparent;
  color: var(--fui-text-3);
  font: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  text-align: left;
  cursor: pointer;
}
.fm-back:hover { color: var(--fui-brand); }

.fm-item {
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
.fm-item:hover { background: var(--fui-neutral-hover); }
.fm-item.is-selected { color: var(--fui-brand); font-weight: 600; }
.fm-options { max-height: 320px; overflow-y: auto; }
.fm-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fm-current { max-width: 140px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--fui-fs-sm); color: var(--fui-brand); }
.fm-check { color: var(--fui-brand); }
.fm-arrow { color: var(--fui-text-3); }
</style>
