<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import AppSidebar from './components/layout/AppSidebar.vue'
import DebtTopNav from './components/layout/DebtTopNav.vue'
import ProcurementTopNav from './components/layout/ProcurementTopNav.vue'
import Toast from 'primevue/toast'
import ConfirmDialog from 'primevue/confirmdialog'

const route = useRoute()
const showDebtTopNav = computed(() => ['debt-ledger', 'debt-customer', 'settings'].includes(route.meta.navKey as string))
const showProcurementTopNav = computed(() => ['purchase', 'account', 'todo', 'supplier', 'goods'].includes(route.meta.navKey as string))
const cachedViews = ['PurchaseView', 'AccountView', 'SupplierView', 'GoodsView']

function toastIconClass(severity?: string) {
  if (severity === 'success') return 'pi pi-check-circle'
  if (severity === 'warn') return 'pi pi-exclamation-triangle'
  if (severity === 'error') return 'pi pi-times-circle'
  return 'pi pi-info-circle'
}
</script>

<template>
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
</template>
<style scoped>
.app-toast {
  --toast-accent: #2563eb;
  position: relative;
  width: min(420px, calc(100vw - 32px));
  overflow: hidden;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  background: rgba(255, 255, 255, .96);
  box-shadow: 0 12px 28px rgba(15, 23, 42, .16);
}

.app-toast-success { --toast-accent: #047857; }
.app-toast-warn { --toast-accent: #b45309; }
.app-toast-error { --toast-accent: #dc2626; }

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
  flex-shrink: 0;
}

.app-toast-text {
  flex: 1;
  min-width: 0;
}

.app-toast-summary {
  color: #0f172a;
  font-size: 13px;
  font-weight: 800;
  line-height: 1.35;
}

.app-toast-detail {
  margin-top: 3px;
  color: #64748b;
  font-size: 12px;
  line-height: 1.4;
  word-break: break-word;
}

.app-toast-close {
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #94a3b8;
  cursor: pointer;
}

.app-toast-close:hover {
  background: #f1f5f9;
  color: #334155;
}

.app-toast-close i {
  font-size: 12px;
}

.app-toast-progress {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 3px;
  background: var(--toast-accent);
  transform-origin: left center;
  animation: app-toast-countdown var(--toast-life) linear forwards;
}

@keyframes app-toast-countdown {
  from { transform: scaleX(1); }
  to { transform: scaleX(0); }
}
</style>
