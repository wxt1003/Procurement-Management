<script setup lang="ts">
import { computed } from 'vue'

export type FluentFieldValidationState = 'error' | 'warning' | 'success' | 'none'
export type FluentFieldSize = 'small' | 'medium' | 'large'

const props = withDefaults(defineProps<{
  label?: string
  required?: boolean
  hint?: string
  validationMessage?: string
  validationState?: FluentFieldValidationState
  htmlFor?: string
  size?: FluentFieldSize
}>(), {
  label: undefined,
  required: false,
  hint: undefined,
  validationMessage: undefined,
  validationState: 'none',
  htmlFor: undefined,
  size: 'medium',
})

const stateClass = computed(() => {
  if (props.validationState && props.validationState !== 'none') {
    return `fui-field--${props.validationState}`
  }
  if (props.validationMessage) {
    return 'fui-field--error'
  }
  return ''
})
</script>

<template>
  <div class="fui-field" :class="[`fui-field--${size}`, stateClass]">
    <!-- Label -->
    <div v-if="label || $slots.label" class="fui-field__label-wrap">
      <label :for="htmlFor" class="fui-field__label">
        <slot name="label">{{ label }}</slot>
        <span v-if="required" class="fui-field__required" aria-hidden="true">*</span>
      </label>
    </div>

    <!-- Main Input Slot -->
    <div class="fui-field__control">
      <slot></slot>
    </div>

    <!-- Validation Message -->
    <div
      v-if="validationMessage || $slots.validation"
      class="fui-field__validation"
      role="alert"
    >
      <FluentIcon
        v-if="validationState === 'error' || (!validationState && validationMessage)"
        name="dismiss-circle"
        :size="14"
        class="fui-field__validation-icon"
      />
      <FluentIcon
        v-else-if="validationState === 'warning'"
        name="warning"
        :size="14"
        class="fui-field__validation-icon"
      />
      <FluentIcon
        v-else-if="validationState === 'success'"
        name="checkmark-circle"
        :size="14"
        class="fui-field__validation-icon"
      />
      <span class="fui-field__validation-text">
        <slot name="validation">{{ validationMessage }}</slot>
      </span>
    </div>

    <!-- Hint / Description -->
    <div v-else-if="hint || $slots.hint" class="fui-field__hint">
      <slot name="hint">{{ hint }}</slot>
    </div>
  </div>
</template>

<style scoped>
/* ─── Fluent 2 Field Layout ─── */
.fui-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 100%;
  box-sizing: border-box;
  font-family: var(--font-ui, "PingFang SC", "Microsoft YaHei UI", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
}

/* ── Sizes ── */
.fui-field--small .fui-field__label {
  font-size: var(--fui-fontSizeBase200, 12px);
  line-height: var(--fui-lineHeightBase200, 16px);
}

.fui-field--medium .fui-field__label {
  font-size: var(--fui-fontSizeBase300, 13px);
  line-height: var(--fui-lineHeightBase300, 20px);
}

.fui-field--large .fui-field__label {
  font-size: var(--fui-fontSizeBase400, 14px);
  line-height: var(--fui-lineHeightBase400, 22px);
}

/* ── Label ── */
.fui-field__label-wrap {
  display: flex;
  align-items: center;
  gap: 4px;
}

.fui-field__label {
  font-weight: var(--fui-fontWeightSemibold, 600);
  color: var(--fui-colorNeutralForeground1, #242424);
  cursor: pointer;
  user-select: none;
}

.fui-field__required {
  color: var(--fui-colorPaletteRedForeground1, #C50F1F);
  font-weight: bold;
  margin-left: 2px;
}

/* ── Control Slot ── */
.fui-field__control {
  width: 100%;
}

/* ── Hint / Description ── */
.fui-field__hint {
  font-size: var(--fui-fontSizeBase200, 12px);
  line-height: var(--fui-lineHeightBase200, 16px);
  color: var(--fui-colorNeutralForeground3, #616161);
}

/* ── Validation Message ── */
.fui-field__validation {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: var(--fui-fontSizeBase200, 12px);
  line-height: var(--fui-lineHeightBase200, 16px);
  margin-top: 2px;
}

.fui-field--error .fui-field__validation {
  color: var(--fui-colorPaletteRedForeground1, #C50F1F);
}

.fui-field--warning .fui-field__validation {
  color: var(--fui-colorPaletteDarkOrangeForeground1, #BC4B09);
}

.fui-field--success .fui-field__validation {
  color: var(--fui-colorPaletteGreenForeground1, #107C10);
}

.fui-field__validation-icon {
  font-size: 13px;
  flex-shrink: 0;
}
</style>
