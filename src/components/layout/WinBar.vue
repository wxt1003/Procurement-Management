<script setup lang="ts">
import ThemeSwitcher from './ThemeSwitcher.vue'

defineProps<{ title: string }>()
</script>

<template>
  <div class="win-bar">
    <div class="win-icon"><i class="ti ti-star"></i></div>
    <div class="win-icon"><i class="ti ti-help"></i></div>
    <div class="win-title">{{ title }}</div>
    <ThemeSwitcher />
  </div>
</template>
