<script setup lang="ts">
import { ref, computed } from 'vue'

export type FluentInputAppearance = 'outline' | 'underline' | 'filled-lighter' | 'filled-darker'
export type FluentInputSize = 'small' | 'medium' | 'large'

const props = withDefaults(defineProps<{
  modelValue?: string | number | null
  type?: string
  appearance?: FluentInputAppearance
  size?: FluentInputSize
  placeholder?: string
  disabled?: boolean
  readonly?: boolean
  invalid?: boolean
  error?: boolean
  tabular?: boolean
  clearable?: boolean
  id?: string
  name?: string
  step?: string | number
  min?: string | number
  max?: string | number
  autofocus?: boolean
  ariaLabel?: string
  ariaDescribedby?: string
  autocomplete?: string
}>(), {
  modelValue: '',
  type: 'text',
  appearance: 'outline',
  size: 'medium',
  placeholder: '',
  disabled: false,
  readonly: false,
  invalid: false,
  error: false,
  tabular: false,
  clearable: false,
  id: undefined,
  name: undefined,
  step: undefined,
  min: undefined,
  max: undefined,
  autofocus: false,
  ariaLabel: undefined,
  ariaDescribedby: undefined,
  autocomplete: undefined,
})

const emit = defineEmits<{
  (e: 'update:modelValue', value: any): void
  (e: 'input', event: Event): void
  (e: 'change', event: Event): void
  (e: 'focus', event: FocusEvent): void
  (e: 'blur', event: FocusEvent): void
  (e: 'keydown', event: KeyboardEvent): void
  (e: 'enter', event: KeyboardEvent): void
  (e: 'clear'): void
}>()

const inputRef = ref<HTMLInputElement | null>(null)
const rootRef = ref<HTMLDivElement | null>(null)
const isFocused = ref(false)

const isInvalid = computed(() => Boolean(props.invalid || props.error))
const hasValue = computed(() => props.modelValue !== '' && props.modelValue !== null && props.modelValue !== undefined)
const showClearButton = computed(() => props.clearable && !props.disabled && !props.readonly && hasValue.value)

function onInput(event: Event) {
  const target = event.target as HTMLInputElement
  const val = props.type === 'number' ? (target.value === '' ? null : Number(target.value)) : target.value
  emit('update:modelValue', val)
  emit('input', event)
}

function onChange(event: Event) {
  emit('change', event)
}

function onFocus(event: FocusEvent) {
  isFocused.value = true
  emit('focus', event)
}

function onBlur(event: FocusEvent) {
  isFocused.value = false
  emit('blur', event)
}

function onKeydown(event: KeyboardEvent) {
  emit('keydown', event)
  if (event.key === 'Enter') {
    emit('enter', event)
  }
}

function onClear() {
  emit('update:modelValue', props.type === 'number' ? null : '')
  emit('clear')
  inputRef.value?.focus()
}

function focus() {
  inputRef.value?.focus()
}

function select() {
  inputRef.value?.select()
}

function blur() {
  inputRef.value?.blur()
}

defineExpose({
  focus,
  select,
  blur,
  inputRef,
  element: rootRef,
})
</script>

<template>
  <div
    ref="rootRef"
    class="fui-input"
    :class="[
      `fui-input--${appearance}`,
      `fui-input--${size}`,
      {
        'is-focused': isFocused,
        'is-invalid': isInvalid,
        'is-disabled': disabled,
        'is-readonly': readonly,
        'has-before': Boolean($slots.before || $slots.contentBefore),
        'has-after': Boolean($slots.after || $slots.contentAfter || showClearButton),
        'is-tabular': tabular,
        'is-date': type === 'date',
      }
    ]"
    @click="focus"
  >
    <!-- Prefix / Before Slot -->
    <div
      v-if="$slots.before || $slots.contentBefore"
      class="fui-input__before"
      @click.stop
    >
      <slot name="before">
        <slot name="contentBefore"></slot>
      </slot>
    </div>

    <!-- Native Input -->
    <input
      ref="inputRef"
      :id="id"
      :name="name"
      :type="type"
      :value="modelValue"
      :placeholder="placeholder"
      :disabled="disabled"
      :readonly="readonly"
      :step="step"
      :min="min"
      :max="max"
      :autofocus="autofocus"
      :aria-label="ariaLabel"
      :aria-invalid="isInvalid"
      :aria-describedby="ariaDescribedby"
      :autocomplete="autocomplete"
      class="fui-input__native"
      :class="{ 'tnum': tabular }"
      @input="onInput"
      @change="onChange"
      @focus="onFocus"
      @blur="onBlur"
      @keydown="onKeydown"
    />

    <!-- Clear Button -->
    <button
      v-if="showClearButton"
      type="button"
      class="fui-input__clear-btn"
      tabindex="-1"
      aria-label="清除内容"
      title="清除内容"
      @click.stop="onClear"
    >
      <FluentIcon name="dismiss" :size="12" />
    </button>

    <!-- Suffix / After Slot -->
    <div
      v-if="$slots.after || $slots.contentAfter"
      class="fui-input__after"
      @click.stop
    >
      <slot name="after">
        <slot name="contentAfter"></slot>
      </slot>
    </div>
  </div>
</template>

<style scoped>
/* ─── Fluent 2 Input Container ─── */
.fui-input {
  position: relative;
  display: inline-flex;
  align-items: center;
  box-sizing: border-box;
  width: 100%;
  font-family: var(--font-ui, "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
  font-size: var(--fui-fontSizeBase300, 13px);
  line-height: var(--fui-lineHeightBase300, 20px);
  color: var(--fui-colorNeutralForeground1, #242424);
  background-color: var(--fui-colorNeutralBackground1, #FFFFFF);
  border: 1px solid var(--fui-colorNeutralStroke1, #D1D1D1);
  border-bottom: 1px solid var(--fui-colorNeutralStrokeAccessible, #616161);
  border-radius: var(--fui-borderRadiusMedium, 4px);
  transition: border-color var(--fui-durationFaster, 100ms) ease,
              background-color var(--fui-durationFaster, 100ms) ease;
  vertical-align: middle;
}

/* ── Sizes ── */
.fui-input--small {
  height: var(--fui-inputHeightSmall, 24px);
  padding: 0 var(--fui-inputPaddingXSmall, 6px);
  font-size: var(--fui-fontSizeBase200, 12px);
  gap: 4px;
}

.fui-input--medium {
  height: var(--fui-inputHeightMedium, 32px);
  padding: 0 var(--fui-inputPaddingXMedium, 8px);
  font-size: var(--fui-fontSizeBase300, 13px);
  gap: 6px;
}

.fui-input--large {
  height: var(--fui-inputHeightLarge, 40px);
  padding: 0 var(--fui-inputPaddingXLarge, 10px);
  font-size: var(--fui-fontSizeBase400, 14px);
  gap: 8px;
}

/* Date input specific horizontal padding */
.fui-input.is-date {
  padding-left: 6px;
  padding-right: 4px;
}

/* ── Hover State (when NOT focused and NOT invalid) ── */
.fui-input:hover:not(.is-disabled):not(.is-readonly):not(.is-invalid):not(.is-focused):not(:focus-within) {
  border-color: var(--fui-colorNeutralStroke1Hover, #999999);
  border-bottom-color: var(--fui-colorNeutralStrokeAccessible, #616161);
}

/* ── Fluent 2 Signature 2px Active Indicator Bar (::after) ── */
.fui-input::after {
  content: '';
  position: absolute;
  left: -1px;
  right: -1px;
  bottom: -1px;
  height: 2px;
  background-color: var(--fui-colorCompoundBrandStroke, #0F6CBD);
  border-bottom-left-radius: var(--fui-borderRadiusMedium, 4px);
  border-bottom-right-radius: var(--fui-borderRadiusMedium, 4px);
  transform: scaleX(0);
  transform-origin: 50% 100%;
  transition: transform var(--fui-durationFast, 150ms) var(--fui-curveAccelerateMid, cubic-bezier(0.33, 0, 0, 1));
  pointer-events: none;
  z-index: 3;
}

/* ── Focus State (Always 2px Brand Blue Bar, both focused and hover-focused) ── */
.fui-input.is-focused:not(.is-disabled):not(.is-readonly),
.fui-input:focus-within:not(.is-disabled):not(.is-readonly) {
  border-color: var(--fui-colorNeutralStroke1, #D1D1D1);
  border-bottom-color: var(--fui-colorCompoundBrandStroke, #0F6CBD);
}

.fui-input.is-focused:not(.is-disabled):not(.is-readonly)::after,
.fui-input:focus-within:not(.is-disabled):not(.is-readonly)::after {
  transform: scaleX(1);
}

.fui-input.is-focused:hover:not(.is-disabled):not(.is-readonly),
.fui-input:focus-within:hover:not(.is-disabled):not(.is-readonly) {
  border-color: var(--fui-colorNeutralStroke1Hover, #999999);
  border-bottom-color: var(--fui-colorCompoundBrandStroke, #0F6CBD);
}

/* ── Appearance: Underline ── */
.fui-input--underline {
  border-top-color: transparent;
  border-left-color: transparent;
  border-right-color: transparent;
  border-bottom: 1px solid var(--fui-colorNeutralStrokeAccessible, #616161);
  border-radius: 0;
  background-color: transparent;
  padding-left: 0;
  padding-right: 0;
}

.fui-input--underline:hover:not(.is-disabled):not(.is-readonly):not(.is-invalid):not(.is-focused):not(:focus-within) {
  border-bottom-color: var(--fui-colorNeutralStroke1Hover, #999999);
}

/* ── Appearance: Filled Lighter & Darker ── */
.fui-input--filled-lighter {
  background-color: var(--fui-colorNeutralBackground2, #FAFAFA);
  border-color: transparent;
  border-bottom: 1px solid var(--fui-colorNeutralStrokeAccessible, #616161);
}

.fui-input--filled-darker {
  background-color: var(--fui-colorNeutralBackground3, #F5F5F5);
  border-color: transparent;
  border-bottom: 1px solid var(--fui-colorNeutralStrokeAccessible, #616161);
}

.fui-input--filled-lighter.is-focused,
.fui-input--filled-lighter:focus-within,
.fui-input--filled-darker.is-focused,
.fui-input--filled-darker:focus-within {
  background-color: var(--fui-colorNeutralBackground1, #FFFFFF);
  border-bottom-color: var(--fui-colorCompoundBrandStroke, #0F6CBD);
}

/* ── Validation / Error State (Fluent 2 Red 2px Indicator) ── */
.fui-input.is-invalid {
  border-color: var(--fui-colorPaletteRedForeground1, #C50F1F);
  border-bottom-color: var(--fui-colorPaletteRedBorderActive, #C50F1F);
}

.fui-input.is-invalid::after {
  background-color: var(--fui-colorPaletteRedBorderActive, #C50F1F);
  transform: scaleX(1);
}

/* ── Disabled State ── */
.fui-input.is-disabled {
  background-color: var(--fui-colorNeutralBackgroundDisabled, #F0F0F0);
  border-color: var(--fui-colorNeutralStrokeDisabled, #E0E0E0);
  cursor: not-allowed;
  opacity: 0.8;
}

.fui-input.is-disabled .fui-input__native {
  color: var(--fui-colorNeutralForegroundDisabled, #BDBDBD);
  cursor: not-allowed;
}

/* ── Readonly State ── */
.fui-input.is-readonly {
  background-color: var(--fui-colorNeutralBackground2, #FAFAFA);
  border-color: var(--fui-colorNeutralStroke2, #E0E0E0);
}

/* ── Native Input Element ── */
.fui-input__native {
  flex: 1;
  min-width: 0;
  width: 100%;
  height: 100%;
  border: none;
  background: transparent;
  outline: none;
  padding: 0;
  font-family: inherit;
  font-size: inherit;
  font-weight: var(--fui-fontWeightRegular, 400);
  line-height: inherit;
  color: var(--fui-colorNeutralForeground1, #242424);
  box-sizing: border-box;
}

.fui-input__native::placeholder {
  color: var(--fui-colorNeutralForeground4, #707070);
  opacity: 1;
  font-weight: 400;
}

.fui-input__native.tnum,
.fui-input.is-tabular .fui-input__native {
  font-family: var(--font-number, "PingFang SC", "Microsoft YaHei UI", sans-serif);
  font-variant-numeric: tabular-nums;
  font-weight: 500;
}

/* ── Date Input Styling (Full Chromium / Electron Compatibility) ── */
.fui-input__native[type="date"] {
  display: inline-flex;
  align-items: center;
  min-width: 0;
  width: 100%;
  height: 100%;
  font-family: var(--font-number, "PingFang SC", "Microsoft YaHei UI", sans-serif);
  font-variant-numeric: tabular-nums;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--fui-colorNeutralForeground1, #242424);
  cursor: pointer;
}

.fui-input__native[type="date"]::-webkit-datetime-edit {
  display: inline-flex;
  align-items: center;
  padding: 0;
  height: 100%;
}

.fui-input__native[type="date"]::-webkit-datetime-edit-fields-wrapper {
  padding: 0;
}

.fui-input__native[type="date"]::-webkit-datetime-edit-text,
.fui-input__native[type="date"]::-webkit-datetime-edit-month-field,
.fui-input__native[type="date"]::-webkit-datetime-edit-day-field,
.fui-input__native[type="date"]::-webkit-datetime-edit-year-field {
  color: var(--fui-colorNeutralForeground1, #242424);
  padding: 0 1px;
}

.fui-input__native[type="date"]::-webkit-calendar-picker-indicator {
  display: inline-block;
  padding: 0;
  margin: 0 1px 0 0;
  cursor: pointer;
  opacity: 0.65;
  font-size: 13px;
}

.fui-input__native[type="date"]::-webkit-calendar-picker-indicator:hover {
  opacity: 1;
}

/* ── Slots: Before & After ── */
.fui-input__before,
.fui-input__after {
  display: inline-flex;
  align-items: center;
  color: var(--fui-colorNeutralForeground3, #616161);
  font-size: 13px;
  flex-shrink: 0;
  user-select: none;
}

/* ── Clear Button ── */
.fui-input__clear-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--fui-colorNeutralForeground3, #616161);
  border-radius: var(--fui-borderRadiusSmall, 2px);
  cursor: pointer;
  font-size: 12px;
  transition: all var(--fui-durationFaster, 100ms) ease;
  flex-shrink: 0;
}

.fui-input__clear-btn:hover {
  background-color: var(--fui-colorNeutralBackground1Hover, #F5F5F5);
  color: var(--fui-colorNeutralForeground1, #242424);
}
</style>
