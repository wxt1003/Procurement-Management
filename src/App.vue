<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import AppSidebar from './components/layout/AppSidebar.vue'
import DebtTopNav from './components/layout/DebtTopNav.vue'
import ProcurementTopNav from './components/layout/ProcurementTopNav.vue'
import Toast from 'primevue/toast'
import ConfirmDialog from 'primevue/confirmdialog'
import { dataSyncState } from './services/dataSync'

const route = useRoute()
const isAuthView = computed(() => Boolean(route.meta?.public || route.path === '/login' || route.path === '/setup'))
const showDebtTopNav = computed(() => !isAuthView.value && ['debt-ledger', 'debt-customer', 'settings'].includes(route.meta.navKey as string))
const showProcurementTopNav = computed(() => !isAuthView.value && ['purchase', 'account', 'todo', 'supplier', 'goods', 'quote'].includes(route.meta.navKey as string))
const cachedViews = [
  'PurchaseView',
  'AccountView',
  'SupplierView',
  'GoodsView',
  'QuoteView',
  'CustomerView',
]

function toastIconClass(severity?: string) {
  if (severity === 'success') return 'pi pi-check-circle'
  if (severity === 'warn') return 'pi pi-exclamation-triangle'
  if (severity === 'error') return 'pi pi-times-circle'
  return 'pi pi-info-circle'
}
</script>

<template>
  <template v-if="isAuthView">
    <router-view />
  </template>

  <template v-else>
    <div class="shell">
      <AppSidebar />
      <div class="main">
        <DebtTopNav v-if="showDebtTopNav" />
        <ProcurementTopNav v-else-if="showProcurementTopNav" />
        <router-view v-slot="{ Component }">
          <KeepAlive :include="cachedViews">
            <component :is="Component" />
          </KeepAlive>
        </router-view>
      </div>
    </div>
  </template>

  <Toast position="top-center">
    <template #container="{ message, closeCallback }">
      <div
        class="app-toast"
        :class="`app-toast-${message.severity || 'info'}`"
        :style="{ '--toast-life': `${message.life || 3000}ms` }"
      >
        <div class="app-toast-content">
          <i class="app-toast-icon" :class="toastIconClass(message.severity)"></i>
          <div class="app-toast-text">
            <div class="app-toast-summary">{{ message.summary }}</div>
            <div v-if="message.detail" class="app-toast-detail">{{ message.detail }}</div>
          </div>
          <button v-if="message.closable !== false" type="button" class="app-toast-close" aria-label="关闭提示" @click="closeCallback">
            <i class="pi pi-times"></i>
          </button>
        </div>
        <div class="app-toast-progress"></div>
      </div>
    </template>
  </Toast>
  <ConfirmDialog />
  <div v-if="!isAuthView && dataSyncState.refreshingCount > 0" class="data-sync-status">
    <i class="ti ti-refresh"></i>正在同步最新数据
  </div>
  <div v-else-if="!isAuthView && dataSyncState.started && !dataSyncState.connected" class="data-sync-status data-sync-status--offline">
    <i class="ti ti-cloud-off"></i>正在重新连接服务器
  </div>
</template>

<style scoped>
.data-sync-status {
  position: fixed;
  z-index: 1200;
  right: 18px;
  bottom: 18px;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 7px 12px;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-pill, 9999px);
  color: var(--color-body, #605d52);
  background: rgba(255, 255, 255, .96);
  box-shadow: var(--shadow-card, 0 1px 3px rgba(32, 21, 21, .06));
  font-size: 11px;
  font-weight: 500;
  pointer-events: none;
}
.data-sync-status i { animation: data-sync-spin .9s linear infinite; color: var(--color-primary, #ff4f00); }
.data-sync-status--offline { color: var(--status-warning-text, #b06000); border-color: var(--status-warning-border, #f9e2af); background: var(--status-warning-bg, #fef8eb); }
.data-sync-status--offline i { animation: none; color: var(--status-warning-solid, #d97706); }
@keyframes data-sync-spin { to { transform: rotate(360deg); } }
.app-toast {
  --toast-accent: var(--color-primary, #ff4f00);
  position: relative;
  width: min(420px, calc(100vw - 32px));
  overflow: hidden;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-lg, 10px);
  background: rgba(255, 255, 255, .98);
  box-shadow: var(--shadow-popover, 0 12px 28px rgba(32, 21, 21, .14));
}

.app-toast-success { --toast-accent: var(--status-success-solid, #16a34a); }
.app-toast-warn { --toast-accent: var(--status-warning-solid, #d97706); }
.app-toast-error { --toast-accent: var(--status-danger-solid, #dc2626); }

.app-toast-content {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 12px 14px 13px;
}

.app-toast-icon {
  margin-top: 2px;
  color: var(--toast-accent);
  font-size: 18px;
}

.app-toast-text {
  flex: 1;
  min-width: 0;
}

.app-toast-summary {
  font-size: 13px;
  font-weight: 700;
  color: var(--color-ink, #201515);
}

.app-toast-detail {
  margin-top: 3px;
  font-size: 12px;
  color: var(--color-body, #605d52);
  line-height: 1.45;
}

.app-toast-close {
  padding: 4px;
  border: none;
  background: transparent;
  color: var(--color-body-mid, #939084);
  cursor: pointer;
  border-radius: 4px;
  transition: color 0.15s ease;
}

.app-toast-close:hover {
  color: var(--color-ink, #201515);
}

.app-toast-progress {
  height: 3px;
  background: var(--toast-accent);
  animation: toast-progress var(--toast-life) linear forwards;
}

@keyframes toast-progress {
  from { width: 100%; }
  to { width: 0%; }
}
</style>
