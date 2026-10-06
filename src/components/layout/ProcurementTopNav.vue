<script setup lang="ts">
import { useRoute, useRouter } from 'vue-router'
import ThemeSwitcher from './ThemeSwitcher.vue'
import type { IconName } from '../common/icons'

const route = useRoute()
const router = useRouter()

const links: Array<{ path: string; label: string; icon: IconName; navKey: string }> = [
  { path: '/purchase', label: '进货记录', icon: 'receipt', navKey: 'purchase' },
  { path: '/account', label: '每日流水', icon: 'wallet', navKey: 'account' },
  { path: '/todo', label: '待办事项', icon: 'checklist', navKey: 'todo' },
  { path: '/supplier', label: '供货商管理', icon: 'building-shop', navKey: 'supplier' },
  { path: '/goods', label: '商品管理', icon: 'box', navKey: 'goods' },
  { path: '/spec-profiles', label: '规格换算', icon: 'ruler', navKey: 'spec-profiles' },
  { path: '/quote', label: '客户报价', icon: 'document-pdf', navKey: 'quote' },
  { path: '/settings', label: '系统设置', icon: 'settings', navKey: 'settings' },
]
</script>

<template>
  <header class="procurement-top-nav">
    <div class="procurement-nav-brand">
      <span class="procurement-brand-icon"><FluentIcon name="box" :size="16" /></span>
      <strong>采购管理</strong>
    </div>

    <nav class="procurement-nav-links" aria-label="采购管理导航">
      <button
        v-for="link in links"
        :key="link.path"
        type="button"
        :class="{ active: route.meta.navKey === link.navKey }"
        @click="router.push(link.path)"
      >
        <FluentIcon :name="link.icon" :filled="route.meta.navKey === link.navKey" :size="16" />
        {{ link.label }}
      </button>
    </nav>

    <div class="procurement-nav-actions">
      <button type="button" class="nav-icon-btn" v-tooltip.bottom="'帮助'"><FluentIcon name="help" :size="16" /></button>
      <span class="nav-divider"></span>
      <ThemeSwitcher />
    </div>
  </header>
</template>

<style scoped>
.procurement-top-nav {
  height: 52px;
  display: flex;
  align-items: center;
  gap: 20px;
  padding: 0 18px;
  border-bottom: 1px solid var(--color-mute, #d8d3c5);
  background: rgba(255, 255, 255, .98);
  flex-shrink: 0;
  color: var(--color-body, #383838);
}
.procurement-nav-brand { display: flex; align-items: center; gap: 9px; white-space: nowrap; }
.procurement-brand-icon { width: 30px; height: 30px; display: flex; align-items: center; justify-content: center; border-radius: 8px; background: var(--color-primary, #ff4f00); color: #fff; box-shadow: 0 2px 8px rgba(255, 79, 0, .25); }
.procurement-brand-icon i { font-size: var(--fui-fs-lg); }
.procurement-nav-brand strong { color: var(--text-primary, #272835); font-size: var(--fui-fs-md); font-weight: 600; }
.procurement-nav-links { min-width: 0; height: 100%; display: flex; align-items: stretch; gap: 2px; overflow-x: auto; }
.procurement-nav-links::-webkit-scrollbar { display: none; }
.procurement-nav-links button {
  position: relative;
  min-width: 90px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  flex: 0 0 auto;
  padding: 0 13px;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--text-secondary, #525866);
  font-family: inherit;
  font-size: var(--fui-fs-base);
  font-weight: 400;
  cursor: pointer;
  transition: color .16s ease, background .16s ease;
}
.procurement-nav-links button::after { content: ""; position: absolute; right: 13px; bottom: 0; left: 13px; height: 2px; border-radius: 2px 2px 0 0; background: transparent; transition: background .16s ease; }
.procurement-nav-links button:hover { color: var(--text-primary, #272835); background: var(--color-canvas-soft, #f4efe9); }
.procurement-nav-links button.active { color: var(--color-primary, #ff4f00); background: var(--color-primary-soft, #fff3ec); font-weight: 600; }
.procurement-nav-links button.active::after { background: var(--color-primary, #ff4f00); }
.procurement-nav-links i { font-size: var(--fui-fs-lg); }
.procurement-nav-actions { margin-left: auto; display: flex; align-items: center; gap: 5px; }
.nav-icon-btn { width: 30px; height: 30px; display: flex; align-items: center; justify-content: center; border: 0; border-radius: 8px; background: transparent; color: var(--color-body-mid, #525252); font-family: inherit; font-size: var(--fui-fs-lg); cursor: pointer; transition: all .15s ease; }
.nav-icon-btn:hover { color: var(--color-primary, #ff4f00); background: var(--color-primary-soft, #fff3ec); }
.nav-divider { width: 1px; height: 24px; margin: 0 4px; background: var(--color-mute, #d8d3c5); }

@media (max-width: 820px) {
  .procurement-top-nav { gap: 8px; padding: 0 8px; }
  .procurement-nav-brand strong { display: none; }
  .procurement-nav-links { flex: 1; }
  .procurement-nav-links button { min-width: auto; padding: 0 9px; }
}
</style>
