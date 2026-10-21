<script setup lang="ts">
/**
 * 老系统单据浮窗收起后，主窗口右下角的小条：「老系统 · 夏女士 ▴」，点一下再把浮窗显示出来。
 * 浮窗显示或关掉时小条消失。只在桌面版有（浏览器里的小窗没有收起）。
 */
import { onBeforeUnmount, ref } from 'vue'
import { onLegacyWindowVisibility, showLegacyWindow } from '../../services/legacyWindow'

const hidden = ref(false)
const label = ref('')

const stop = onLegacyWindowVisibility((state, nextLabel) => {
  hidden.value = state === 'hidden'
  label.value = nextLabel
})
onBeforeUnmount(stop)
</script>

<template>
  <button v-if="hidden" type="button" class="lwp" title="展开老系统单据窗口" @click="showLegacyWindow()">
    <FluentIcon name="history" :size="14" />
    <span>老系统单据<template v-if="label"> · {{ label }}</template></span>
    <FluentIcon name="chevron-up" :size="12" />
  </button>
</template>

<style scoped>
.lwp {
  position: fixed; right: 20px; bottom: 20px; z-index: var(--fui-z-popover);
  display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 12px;
  border: 1px solid var(--fui-brand-border); border-radius: var(--fui-radius-full);
  background: var(--fui-neutral-bg-1); color: var(--fui-brand); box-shadow: var(--fui-shadow-flyout);
  font: inherit; font-size: var(--fui-fs-sm); cursor: pointer;
}
.lwp:hover { background: var(--fui-brand-subtle); }
</style>
