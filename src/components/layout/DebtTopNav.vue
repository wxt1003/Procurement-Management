<script setup lang="ts">
import { useRoute, useRouter } from 'vue-router'
import ThemeSwitcher from './ThemeSwitcher.vue'
import type { IconName } from '../common/icons'

const route = useRoute()
const router = useRouter()

const links: Array<{ path: string; label: string; icon: IconName; navKey: string }> = [
  { path: '/purchase', label: '进货记录', icon: 'receipt', navKey: 'purchase' },
  { path: '/debt/ledger', label: '地址账本', icon: 'book', navKey: 'debt-ledger' },
  { path: '/debt/customer', label: '客户档案', icon: 'people', navKey: 'debt-customer' },
  { path: '/settings', label: '系统设置', icon: 'settings', navKey: 'settings' },
]
</script>

<template>
  <header class="debt-top-nav">
    <div class="debt-nav-brand">
      <span class="debt-brand-icon"><FluentIcon name="money" :size="16" /></span>
      <strong>往来账务</strong>
    </div>

    <nav class="debt-nav-links" aria-label="往来账务导航">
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

    <div class="debt-nav-actions">
      <button type="button" class="nav-icon-btn" v-tooltip.bottom="'帮助'"><FluentIcon name="help" :size="16" /></button>
      <span class="nav-divider"></span>
      <ThemeSwitcher />
    </div>
  </header>
</template>

<style scoped>
.debt-top-nav {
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
.debt-nav-brand { display: flex; align-items: center; gap: 9px; white-space: nowrap; }
.debt-brand-icon { width: 30px; height: 30px; display: flex; align-items: center; justify-content: center; border-radius: 8px; background: var(--color-primary, #ff4f00); color: #fff; box-shadow: 0 2px 8px rgba(255, 79, 0, .25); }
.debt-brand-icon i { font-size: var(--fui-fs-lg); }
.debt-nav-brand strong { color: var(--text-primary, #272835); font-size: var(--fui-fs-md); font-weight: 600; }
.debt-nav-links { min-width: 0; height: 100%; display: flex; align-items: stretch; gap: 2px; overflow-x: auto; }
.debt-nav-links::-webkit-scrollbar { display: none; }
.debt-nav-links button {
  position: relative;
  min-width: 92px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  flex: 0 0 auto;
  padding: 0 12px;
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
.debt-nav-links button::after { content: ""; position: absolute; right: 13px; bottom: 0; left: 13px; height: 2px; border-radius: 2px 2px 0 0; background: transparent; transition: background .16s ease; }
.debt-nav-links button:hover { color: var(--text-primary, #272835); background: var(--color-canvas-soft, #f4efe9); }
.debt-nav-links button.active { color: var(--color-primary, #ff4f00); background: var(--color-primary-soft, #fff3ec); font-weight: 600; }
.debt-nav-links button.active::after { background: var(--color-primary, #ff4f00); }
.debt-nav-links i { font-size: var(--fui-fs-lg); }
.debt-nav-actions { margin-left: auto; display: flex; align-items: center; gap: 5px; }
.nav-icon-btn { width: 30px; height: 30px; display: flex; align-items: center; justify-content: center; border: 0; border-radius: 8px; background: transparent; color: var(--color-body-mid, #525252); font-family: inherit; font-size: var(--fui-fs-lg); cursor: pointer; transition: all .15s ease; }
.nav-icon-btn:hover { color: var(--color-primary, #ff4f00); background: var(--color-primary-soft, #fff3ec); }
.nav-divider { width: 1px; height: 24px; margin: 0 4px; background: var(--color-mute, #d8d3c5); }

@media (max-width: 720px) {
  .debt-top-nav { gap: 8px; padding: 0 8px; }
  .debt-nav-brand strong { display: none; }
  .debt-nav-links { flex: 1; }
  .debt-nav-links button { min-width: auto; padding: 0 9px; }
}
</style>
