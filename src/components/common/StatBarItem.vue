<script setup lang="ts">
/**
 * 顶部统计通栏中的单个指标项（配合 PageStatBar 使用）。
 * 支持纯展示、可点击快筛（柔和圆角悬停 + 蓝色激活态）、语义着色、自定义值插槽及悬停详情浮层（#popover）。
 */
import { useId, useSlots } from 'vue'

export type StatValueTone = 'default' | 'brand' | 'success' | 'warn' | 'danger'
export type StatSubTone = 'default' | 'good' | 'bad' | 'warn'

const props = withDefaults(defineProps<{
  label: string
  value?: string | number
  unit?: string
  sub?: string
  tone?: StatValueTone
  subTone?: StatSubTone
  textValue?: boolean
  clickable?: boolean
  active?: boolean
  disabled?: boolean
  hoverable?: boolean
  title?: string
}>(), {
  value: undefined,
  unit: undefined,
  sub: undefined,
  tone: 'default',
  subTone: 'default',
  textValue: false,
  clickable: false,
  active: false,
  disabled: false,
  hoverable: false,
  title: undefined,
})

const emit = defineEmits<{
  click: [event: MouseEvent]
}>()

const slots = useSlots()
const popoverId = useId()

function onClick(event: MouseEvent) {
  if (!props.clickable || props.disabled) return
  emit('click', event)
}
</script>

<template>
  <component
    :is="clickable ? 'button' : 'div'"
    :type="clickable ? 'button' : undefined"
    :disabled="clickable ? disabled : undefined"
    :aria-pressed="clickable ? active : undefined"
    :tabindex="!clickable && slots.popover ? 0 : undefined"
    :aria-describedby="slots.popover ? popoverId : undefined"
    :title="title"
    class="psb-item"
    :class="{
      'is-btn': clickable,
      'is-active': active,
      'is-disabled': disabled && !active,
      'is-hoverable': hoverable && !clickable && !slots.popover,
      'has-pop': Boolean(slots.popover),
    }"
    @click="onClick"
  >
    <span class="psb-label">{{ label }}</span>

    <span
      class="psb-value"
      :class="[
        tone !== 'default' ? `is-${tone}` : '',
        { 'is-text': textValue, 'is-muted': disabled && !active },
      ]"
    >
      <slot name="value">{{ value }}</slot><small v-if="unit" class="psb-unit">{{ unit }}</small>
    </span>

    <span
      v-if="sub || slots.sub"
      class="psb-sub"
      :class="subTone !== 'default' ? `is-${subTone}` : ''"
    >
      <slot name="sub">{{ sub }}</slot>
    </span>

    <div v-if="slots.popover" :id="popoverId" class="psb-pop" role="tooltip">
      <slot name="popover" />
    </div>
  </component>
</template>

<style scoped>
.psb-item {
  position: relative;
  display: inline-flex;
  align-items: baseline;
  height: 32px;
  gap: 6px;
  padding: 4px 8px;
  border: 1px solid transparent;
  border-radius: var(--fui-radius-md);
  background: transparent;
  font: inherit;
  text-align: left;
  white-space: nowrap;
}

.psb-label {
  font-size: var(--fui-fs-sm);
  line-height: 16px;
  color: var(--fui-text-3);
}

.psb-value {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
  font-size: var(--fui-fs-lg);
  line-height: 22px;
  font-weight: 600;
  letter-spacing: -0.2px;
  color: var(--fui-text-1);
}

.psb-value.is-brand {
  color: var(--fui-brand);
}

.psb-value.is-success {
  color: var(--fui-success-fg);
}

.psb-value.is-warn {
  color: var(--fui-warning-fg);
}

.psb-value.is-danger {
  color: var(--fui-danger-fg);
}

.psb-value.is-muted {
  color: var(--fui-text-3);
}

.psb-value.is-text {
  display: inline-block;
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  font-family: var(--fui-font-base);
  font-size: var(--fui-fs-base);
  font-weight: 600;
  letter-spacing: 0;
}

.psb-unit {
  margin-left: 2px;
  font-family: var(--fui-font-base);
  font-size: var(--fui-fs-xs);
  line-height: 14px;
  font-weight: 500;
  letter-spacing: 0;
  color: var(--fui-text-3);
}

.psb-sub {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
  font-size: var(--fui-fs-xs);
  line-height: 16px;
  color: var(--fui-text-3);
}

.psb-sub.is-good {
  color: var(--fui-success-fg);
  font-weight: 500;
}

.psb-sub.is-bad {
  color: var(--fui-danger-fg);
  font-weight: 500;
}

.psb-sub.is-warn {
  color: var(--fui-warning-fg);
  font-weight: 500;
}

/* 可点击快筛按钮态 */
.psb-item.is-btn:not(:disabled) {
  cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease;
}

.psb-item.is-btn:not(:disabled):hover {
  background-color: var(--fui-neutral-bg-3);
}

.psb-item.is-btn:not(:disabled):hover .psb-label {
  color: var(--fui-text-1);
}

.psb-item.is-btn:focus-visible,
.psb-item.has-pop:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: 1px;
}

.psb-item.is-btn.is-active {
  background-color: var(--fui-brand-subtle);
  border-color: var(--fui-brand-border);
}

.psb-item.is-btn.is-active .psb-label {
  color: var(--fui-brand);
  font-weight: 600;
}

.psb-item.is-btn:disabled {
  cursor: default;
}

/* 带悬停明细 tooltip 的只读指标 */
.psb-item.is-hoverable {
  cursor: help;
}

.psb-item.is-hoverable .psb-label {
  text-decoration: underline dotted var(--fui-stroke-1);
  text-underline-offset: 4px;
}

.psb-item.is-hoverable:hover .psb-label {
  color: var(--fui-brand);
  text-decoration-color: var(--fui-brand);
}

/* 带结构化悬停浮层（如 Top 3 排行） */
.psb-item.has-pop {
  cursor: default;
}

.psb-pop {
  position: absolute;
  top: calc(100% + 8px);
  left: 0;
  z-index: var(--fui-z-popover);
  width: 312px;
  padding: 10px 12px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background-color: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-flyout);
  opacity: 0;
  visibility: hidden;
  transform: translateY(-4px);
  pointer-events: none;
  transition: opacity 140ms ease, transform 140ms ease, visibility 140ms ease;
}

.psb-item.has-pop:hover .psb-pop,
.psb-item.has-pop:focus-within .psb-pop {
  opacity: 1;
  visibility: visible;
  transform: none;
  pointer-events: auto;
}

@media (prefers-reduced-motion: reduce) {
  .psb-pop,
  .psb-item.is-btn:not(:disabled) {
    transition: none;
  }
}
</style>
