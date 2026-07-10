<script setup lang="ts">
import { computed } from 'vue'
import { paymentMethodIcon, paymentMethodPillStyle } from '../../domain/accountPresentation'

const props = withDefaults(defineProps<{
  method?: string | null
  placeholder?: string
  label?: string
  option?: boolean
}>(), {
  placeholder: '未选择',
  option: false,
})

const label = computed(() => props.label || props.method || props.placeholder)
const icon = computed(() => paymentMethodIcon(props.method || ''))
const style = computed(() => paymentMethodPillStyle(label.value))
</script>

<template>
  <span
    class="payment-method-pill payment-method-text"
    :class="{ 'payment-method-pill-option': props.option }"
    :style="style"
  >
    <i :class="icon"></i>
    <span>{{ label }}</span>
  </span>
</template>
