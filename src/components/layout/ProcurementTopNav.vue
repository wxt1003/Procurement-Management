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
  { path: '/quote', label: '客户报价', icon: 'ti ti-file-invoice', navKey: 'quote' },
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
  height: 52px;
  display: flex;
  align-items: center;
  gap: 20px;
  padding: 0 18px;
  border-bottom: 1px solid #dfe6ef;
  background: rgba(255,255,255,.96);
  flex-shrink: 0;
  color: #334155;
}
.procurement-nav-brand { display: flex; align-items: center; gap: 9px; white-space: nowrap; }
.procurement-brand-icon { width: 30px; height: 30px; display: flex; align-items: center; justify-content: center; border-radius: 8px; background: var(--pm-color-primary); color: #fff; box-shadow: 0 3px 8px rgba(47,104,178,.16); }
.procurement-brand-icon i { font-size: 16px; }
.procurement-nav-brand strong { color: #243b5a; font-size: 14px; font-weight: 800; }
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
  color: #64748b;
  font-family: inherit;
  font-size: 12px;
  font-weight: 650;
  cursor: pointer;
  transition: color .16s ease,background .16s ease;
}
.procurement-nav-links button::after { content:""; position:absolute; right:13px; bottom:0; left:13px; height:2px; border-radius:2px 2px 0 0; background:transparent; transition:background .16s ease; }
.procurement-nav-links button:hover { color:#294666; background:#f6f8fb; }
.procurement-nav-links button.active { color:var(--pm-color-primary); background:#f8fafc; font-weight:750; }
.procurement-nav-links button.active::after { background:var(--pm-color-primary); }
.procurement-nav-links i { font-size: 15px; }
.procurement-nav-actions { margin-left: auto; display: flex; align-items: center; gap: 5px; }
.nav-icon-btn { width:30px; height:30px; display:flex; align-items:center; justify-content:center; border:0; border-radius:8px; background:transparent; color:#64748b; font-family:inherit; font-size:16px; cursor:pointer; }
.nav-icon-btn:hover { color:var(--pm-color-primary); background:var(--pm-color-primary-soft); }
.nav-divider { width: 1px; height: 24px; margin: 0 4px; background: #dce4ee; }

@media (max-width: 820px) {
  .procurement-top-nav { gap: 8px; padding: 0 8px; }
  .procurement-nav-brand strong { display: none; }
  .procurement-nav-links { flex:1; }
  .procurement-nav-links button { min-width: auto; padding: 0 9px; }
}
</style>
