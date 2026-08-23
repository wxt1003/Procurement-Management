<script setup lang="ts">
import { computed } from 'vue'
import { depositStatusIcon, depositStatusLabel, depositStatusPillStyle } from '../../domain/accountPresentation'

const props = withDefaults(defineProps<{
  status?: unknown
  label?: string
  option?: boolean
}>(), {
  option: false,
})

const text = computed(() => props.label || depositStatusLabel(props.status))
const icon = computed(() => depositStatusIcon(props.status))
const style = computed(() => depositStatusPillStyle(props.status))
</script>

<template>
  <span
    class="payment-method-pill deposit-status-pill"
    :class="{ 'payment-method-pill-option': props.option }"
    :style="style"
  >
    <FluentIcon :name="icon" :size="12" />
    <span>{{ text }}</span>
  </span>
</template>
