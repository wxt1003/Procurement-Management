<script setup lang="ts">
import ThemeSwitcher from './ThemeSwitcher.vue'

defineProps<{ title: string }>()
</script>

<template>
  <div class="win-bar">
    <div class="win-icon"><FluentIcon name="star" :size="16" /></div>
    <div class="win-icon"><FluentIcon name="help" :size="16" /></div>
    <div class="win-title">{{ title }}</div>
    <ThemeSwitcher />
  </div>
</template>
