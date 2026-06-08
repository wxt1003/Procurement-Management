<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import AppSidebar from './components/layout/AppSidebar.vue'
import WinBar from './components/layout/WinBar.vue'
import DebtTopNav from './components/layout/DebtTopNav.vue'
import ProcurementTopNav from './components/layout/ProcurementTopNav.vue'
import Toast from 'primevue/toast'
import ConfirmDialog from 'primevue/confirmdialog'

const route = useRoute()
const showDebtTopNav = computed(() => ['debt-ledger', 'debt-customer', 'settings'].includes(route.meta.navKey as string))
const showProcurementTopNav = computed(() => ['purchase', 'account', 'supplier', 'goods'].includes(route.meta.navKey as string))
const showWinBar = computed(() => route.meta.navKey !== 'log')
</script>

<template>
  <div class="shell">
    <AppSidebar />
    <div class="main">
      <DebtTopNav v-if="showDebtTopNav" />
      <ProcurementTopNav v-else-if="showProcurementTopNav" />
      <WinBar v-else-if="showWinBar" :title="(route.meta.title as string) ?? ''" />
      <router-view />
    </div>
  </div>
  <Toast position="top-center" />
  <ConfirmDialog />
</template>
