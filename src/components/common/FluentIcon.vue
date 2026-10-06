<script setup lang="ts">
/** Fluent 2 图标。名字表见 ./icons.ts，name 只接受表里的名字（IconName）。 */
import { computed } from 'vue'
import { ICONS, type IconName } from './icons'

const props = withDefaults(defineProps<{
  name: IconName
  filled?: boolean
  size?: number | string
  class?: any
}>(), {
  filled: false,
  size: 20,
})

const iconComponent = computed(() => {
  const pair = ICONS[props.name]
  if (!pair) return null
  return props.filled ? pair.filled : pair.regular
})

const computedStyle = computed(() => {
  const s = props.size
  if (!s) return undefined
  const sizeVal = typeof s === 'number' ? `${s}px` : s
  return {
    width: sizeVal,
    height: sizeVal,
    fontSize: sizeVal,
  }
})
</script>

<template>
  <component
    :is="iconComponent"
    v-if="iconComponent"
    class="fui-icon"
    :class="props.class"
    :style="computedStyle"
    aria-hidden="true"
  />
</template>

<style scoped>
.fui-icon {
  display: inline-block;
  vertical-align: middle;
  flex-shrink: 0;
  line-height: 1;
  fill: currentColor;
  color: inherit;
}
</style>
