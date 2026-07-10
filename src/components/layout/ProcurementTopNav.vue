<script setup lang="ts">
import { useRoute, useRouter } from 'vue-router'
import ThemeSwitcher from './ThemeSwitcher.vue'

const route = useRoute()
const router = useRouter()

const links = [
  { path: '/purchase', label: '进货记录', icon: 'ti ti-clipboard-list', navKey: 'purchase' },
  { path: '/account', label: '每日流水', icon: 'ti ti-table', navKey: 'account' },
  { path: '/todo', label: '待办事项', icon: 'ti ti-list-check', navKey: 'todo' },
  { path: '/supplier', label: '供货商管理', icon: 'ti ti-building-store', navKey: 'supplier' },
  { path: '/goods', label: '商品管理', icon: 'ti ti-box', navKey: 'goods' },
  { path: '/settings', label: '系统设置', icon: 'ti ti-settings', navKey: 'settings' },
]
</script>

<template>
  <header class="procurement-top-nav">
    <div class="procurement-nav-brand">
      <span class="procurement-brand-icon"><i class="ti ti-package-import"></i></span>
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
        <i :class="link.icon"></i>
        {{ link.label }}
      </button>
    </nav>

    <div class="procurement-nav-actions">
      <button type="button" class="nav-icon-btn" v-tooltip.bottom="'帮助'"><i class="ti ti-help"></i></button>
      <span class="nav-divider"></span>
      <ThemeSwitcher />
    </div>
  </header>
</template>

<style scoped>
.procurement-top-nav {
  height: 48px;
  display: flex;
  align-items: center;
  gap: 22px;
  padding: 0 18px;
  border-bottom: 1px solid #e2e8f0;
  background: #f8fafc;
  flex-shrink: 0;
  color: #334155;
}
.procurement-nav-brand { display: flex; align-items: center; gap: 9px; white-space: nowrap; }
.procurement-brand-icon { width: 28px; height: 28px; display: flex; align-items: center; justify-content: center; border-radius: 7px; background: #00236f; color: #fff; }
.procurement-brand-icon i { font-size: 16px; }
.procurement-nav-brand strong { color: #00236f; font-size: 14px; font-weight: 750; }
.procurement-nav-links { height: 100%; display: flex; align-items: stretch; gap: 2px; }
.procurement-nav-links button {
  position: relative;
  min-width: 90px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 0 13px;
  border: 0;
  background: transparent;
  color: #64748b;
  font-family: inherit;
  font-size: 12px;
  font-weight: 650;
  cursor: pointer;
  transition: color .16s ease, background .16s ease;
}
.procurement-nav-links button::after { content: ""; position: absolute; right: 12px; bottom: 0; left: 12px; height: 2px; border-radius: 2px 2px 0 0; background: transparent; }
.procurement-nav-links button:hover { color: #334155; background: #f1f5f9; }
.procurement-nav-links button.active { color: #00236f; background: #eef2f8; }
.procurement-nav-links button.active::after { background: #00236f; }
.procurement-nav-links i { font-size: 15px; }
.procurement-nav-actions { margin-left: auto; display: flex; align-items: center; gap: 5px; }
.nav-icon-btn { width: 30px; height: 30px; display: flex; align-items: center; justify-content: center; border: 0; border-radius: 50%; background: transparent; color: #64748b; font-family: inherit; font-size: 16px; cursor: pointer; }
.nav-icon-btn:hover { color: #00236f; background: #e9eef5; }
.nav-divider { width: 1px; height: 24px; margin: 0 5px; background: #e2e8f0; }

@media (max-width: 820px) {
  .procurement-top-nav { gap: 8px; padding: 0 8px; }
  .procurement-nav-brand strong { display: none; }
  .procurement-nav-links { overflow-x: auto; }
  .procurement-nav-links button { min-width: auto; padding: 0 9px; }
}
</style>
