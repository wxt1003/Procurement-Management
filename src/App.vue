<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, watch, onMounted, onBeforeUnmount } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppSidebar from './components/layout/AppSidebar.vue'
import AppTopBar from './components/layout/AppTopBar.vue'
import Toast from 'primevue/toast'
import { useToast } from 'primevue/usetoast'
import AppConfirmDialog from './components/common/AppConfirmDialog.vue'
import SalesConfirmDialog from './components/sales/SalesConfirmDialog.vue'
import { FbCommandPalette } from './components/frappe'
import LegacyWindowPill from './components/legacy/LegacyWindowPill.vue'
import ClientUpdateNotice from './components/layout/ClientUpdateNotice.vue'
import MemoDrawer from './components/layout/MemoDrawer.vue'
import LockScreenOverlay from './components/layout/LockScreenOverlay.vue'
import { useCommandPalette } from './composables/useCommandPalette'
import { registerMemoToast, startMemoMonitor, stopMemoMonitor, toggleMemoDrawer } from './composables/useMemoDrawer'
import { useCurrentWarehouse } from './composables/useCurrentWarehouse'
import { prefetchRouteComponents } from './router'
import { isPrintOnlyMode, setPrintOnlyMode } from './services/printOnlyMode'
import { clearAuthSession, isSystemAdmin } from './services/authSession'
import { stopDataSync } from './services/dataSync'
import { closeLegacyWindow, onLegacyOpenSalesOrder } from './services/legacyWindow'
import { acknowledgeUpgradeReport, getUpgradeReconcileOverview } from './services/settingsService'
import {
  isScreenLocked,
  resetScreenLockState,
  screenLockReason,
  startAutoLockMonitor,
  startSecondaryActivityReporter,
  stopAutoLockMonitor,
  stopSecondaryActivityReporter,
  unlockScreen,
} from './services/screenLock'

const PrintOnlyView = defineAsyncComponent(() => import('./views/PrintOnlyView.vue'))
const router = useRouter()
watch(isPrintOnlyMode, active => {
  document.title = active ? '单据打印助手' : 'AIO DataCenter'
  if (!active) return
  clearAuthSession()
  stopDataSync()
  void closeLegacyWindow()
}, { immediate: true, flush: 'sync' })

const { paletteOpen: isPaletteOpen } = useCommandPalette()
const appToast = useToast()
registerMemoToast(appToast)

let upgradeReportCheckedForSession = false
async function checkUpgradeReconcileOnEnter() {
  if (upgradeReportCheckedForSession || !isSystemAdmin()) return
  upgradeReportCheckedForSession = true
  try {
    const data = await getUpgradeReconcileOverview()
    const report = data.latestAutoReport
    if (!report || report.acknowledgedAt) return
    if (report.status === 'DIFF') {
      appToast.add({
        severity: 'warn',
        summary: `升级后账目核对发现 ${report.diffCount} 项差异`,
        detail: `v${report.baselineAppVersion} → v${report.currentAppVersion}，请打开「参数设置 → 升级数据核对」查看明细`,
        life: 10_000,
      })
    } else {
      appToast.add({
        severity: 'success',
        summary: '升级后核心账目核对一致',
        detail: `v${report.baselineAppVersion} → v${report.currentAppVersion}（共 ${report.totalChecked} 项零差异）`,
        life: 5000,
      })
      void acknowledgeUpgradeReport(report.id).catch(() => {})
    }
  } catch {
    upgradeReportCheckedForSession = false
  }
}
/** 当前门店没有启用的仓库：页面只会显示空表，所以在顶栏下统一说清楚 */
const { noWarehouse } = useCurrentWarehouse(!isPrintOnlyMode.value)
const route = useRoute()
const isAuthView = computed(() => Boolean(route.meta?.public || route.path === '/login' || route.path === '/setup'))
/** 不带侧边栏和顶栏的独立窗口（老系统单据浮窗） */
const isBareView = computed(() => Boolean(route.meta?.bare))
// 进了主界面（已登录）才预取各页面代码，登录页阶段不抢带宽；浮窗只用一个页面，不预取
watch([isAuthView, isBareView], ([auth, bare]) => { if (!auth && !bare) prefetchRouteComponents() }, { immediate: true })
// 进主界面启动备忘录实时监听、到点提醒与 20 分钟无操作自动锁屏；退出登录或进入打单模式时自动停止
watch(
  [isPrintOnlyMode, isAuthView, isBareView],
  ([printOnly, auth, bare]) => {
    if (!printOnly && !auth && !bare) {
      startMemoMonitor()
      stopSecondaryActivityReporter()
      startAutoLockMonitor()
      void checkUpgradeReconcileOnEnter()
    } else if (!printOnly && !auth && bare) {
      stopMemoMonitor()
      stopAutoLockMonitor()
      resetScreenLockState()
      startSecondaryActivityReporter()
    } else {
      upgradeReportCheckedForSession = false
      stopMemoMonitor()
      stopAutoLockMonitor()
      stopSecondaryActivityReporter()
      resetScreenLockState()
    }
  },
  { immediate: true },
)

watch(isScreenLocked, (locked) => {
  if (locked) isPaletteOpen.value = false
})

const cachedViews = [
  'AnalyticsView',
  'PurchaseView',
  'StockInboundView',
  'StockView',
  'SalesOrderView',
  'AccountView',
  'SupplierView',
  'GoodsView',
  'QuoteView',
  'CustomerView',
]

function toastIconName(severity?: string) {
  if (severity === 'success') return 'checkmark-circle'
  if (severity === 'warn') return 'warning'
  if (severity === 'error') return 'dismiss-circle'
  return 'info'
}

const FOCUS_GUARD_CSS = [
  'html[data-pointer="true"] :focus, html[data-pointer="true"] *:focus, html[data-pointer="true"] :focus-visible { outline: none !important; box-shadow: none !important; }',
  // PrimeVue ToggleSwitch 的环画在内部 slider 上（隐藏 checkbox 的 :focus-visible 触发）
  'html[data-pointer="true"] .p-toggleswitch-slider, html[data-pointer="true"] [class*="-slider"] { outline: none !important; box-shadow: none !important; }',
].join('\n')
let focusGuardStyle: HTMLStyleElement | null = null
let lastPointerPatchEls: HTMLElement[] = []
let stopLegacyOpenSalesOrder: (() => void) | null = null

function clearPointerPatch() {
  for (const el of lastPointerPatchEls) {
    el.style.removeProperty('outline')
    el.style.removeProperty('box-shadow')
  }
  lastPointerPatchEls = []
}

function handleGlobalKeydown(e: KeyboardEvent) {
  if (isScreenLocked.value) {
    if (e.key === 'Escape') {
      e.preventDefault()
    }
    if (e.key === 'Tab' || e.key.startsWith('Arrow')) {
      clearPointerPatch()
      document.documentElement.dataset.pointer = 'false'
    }
    return
  }
  if (e.key === 'F5' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
    e.preventDefault()
    e.stopImmediatePropagation()
    // F5 enters this mode once; pressing it again must not reload or discard the current document.
    if (!e.repeat && !isPrintOnlyMode.value) {
      isPaletteOpen.value = false
      setPrintOnlyMode(true)
      // Dispose normal pages and their leave/save guards before navigating, as with the command menu.
      void nextTick().then(() => router.replace('/print-only'))
    }
    return
  }
  if (isPrintOnlyMode.value && e.ctrlKey && e.key.toLowerCase() === 'k') {
    e.preventDefault()
    e.stopImmediatePropagation()
    if (e.altKey && !e.shiftKey && !e.repeat) {
      clearAuthSession()
      stopDataSync()
      isPaletteOpen.value = false
      setPrintOnlyMode(false)
      void router.replace('/login')
    }
    return
  }
  if (
    !isPrintOnlyMode.value &&
    !isAuthView.value &&
    !isBareView.value &&
    e.altKey &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.shiftKey &&
    e.key.toLowerCase() === 'm' &&
    !e.repeat
  ) {
    e.preventDefault()
    toggleMemoDrawer()
    return
  }
  // Ctrl+K 由 FbCommandPalette 自己处理（它同时负责打开后聚焦输入框）。
  // 这里曾经也监听过一次，两个 window 监听器叠加导致：子组件先把 visible
  // 置 true，父组件紧接着 !isPaletteOpen 又翻回 false，面板开了立刻关。
  // 键盘导航(Tab/方向键)→ 移除内联抑制，焦点环恢复显示
  if (e.key === 'Tab' || e.key.startsWith('Arrow')) {
    clearPointerPatch()
    document.documentElement.dataset.pointer = 'false'
  }
}

function handleGlobalPointerDown() {
  document.documentElement.dataset.pointer = 'true'
  clearPointerPatch()
  // 焦点在 click 之后才真正落下，所以在下一帧对“真实焦点元素 + 其内部 slider/环载体”打内联抑制
  requestAnimationFrame(() => {
    const targets: HTMLElement[] = []
    const active = document.activeElement as HTMLElement | null
    if (active && active !== document.body) {
      targets.push(active)
      active.querySelectorAll<HTMLElement>('.p-toggleswitch-slider, [class*="-slider"], [class*="focus"]').forEach((el) => targets.push(el))
    }
    for (const el of targets) {
      el.style.setProperty('outline', 'none', 'important')
      el.style.setProperty('box-shadow', 'none', 'important')
    }
    lastPointerPatchEls = targets
  })
  // 并把守卫样式移到 <head> 末尾（覆盖后注入的 SFC 规则）
  if (focusGuardStyle) {
    document.head.appendChild(focusGuardStyle)
  }
}

onMounted(() => {
  focusGuardStyle = document.createElement('style')
  focusGuardStyle.textContent = FOCUS_GUARD_CSS
  document.head.appendChild(focusGuardStyle)
  window.addEventListener('keydown', handleGlobalKeydown, true)
  window.addEventListener('pointerdown', handleGlobalPointerDown, true)
  stopLegacyOpenSalesOrder = onLegacyOpenSalesOrder((orderId) => {
    if (isPrintOnlyMode.value || isAuthView.value || isBareView.value || isScreenLocked.value) return
    isPaletteOpen.value = false
    void router.push(`/sales-orders/${orderId}`)
  })
})

onBeforeUnmount(() => {
  stopLegacyOpenSalesOrder?.()
  stopLegacyOpenSalesOrder = null
  stopMemoMonitor()
  stopAutoLockMonitor()
  stopSecondaryActivityReporter()
  clearPointerPatch()
  focusGuardStyle?.remove()
  focusGuardStyle = null
  window.removeEventListener('keydown', handleGlobalKeydown, true)
  window.removeEventListener('pointerdown', handleGlobalPointerDown, true)
})
</script>

<template>
  <PrintOnlyView v-if="isPrintOnlyMode" />
  <template v-else-if="isAuthView || isBareView">
    <router-view v-if="route.path !== '/print-only'" />
  </template>

  <template v-else>
    <div class="shell">
      <AppSidebar />
      <div class="main">
        <AppTopBar />
        <div v-if="noWarehouse" class="app-no-warehouse" role="alert">
          <FluentIcon name="warning" :size="14" />
          <span>当前门店没有可用的仓库，库存、进货、销售的数据都看不到也不能操作。请联系管理员。</span>
        </div>
        <div class="main-viewport">
          <router-view v-slot="{ Component }">
            <KeepAlive :include="cachedViews">
              <component :is="Component" />
            </KeepAlive>
          </router-view>
        </div>
      </div>
    </div>
  </template>

  <!-- 鼠标停在提示上时暂停自动消失：PrimeVue 只有绑了 mouse-enter / mouse-leave 才暂停 / 续上倒计时 -->
  <Toast position="bottom-right" :auto-z-index="true" :base-z-index="10000" @mouse-enter="() => {}" @mouse-leave="() => {}">
    <template #container="{ message, closeCallback }">
      <div
        class="fb-toast"
        :class="`fb-toast-${message.severity || 'info'}`"
      >
        <FluentIcon class="fb-toast-icon" :name="toastIconName(message.severity)" :size="16" />
        <div class="fb-toast-text">
          <span class="fb-toast-summary">{{ message.summary }}</span>
          <span v-if="message.detail" class="fb-toast-detail">· {{ message.detail }}</span>
        </div>
        <button v-if="message.closable !== false" type="button" class="fb-toast-close" aria-label="关闭提示" @click="closeCallback">
          <FluentIcon name="dismiss" :size="14" />
        </button>
      </div>
    </template>
  </Toast>
  <!-- 全站通用确认框（MessageBox），固定宽度 + 自动换行规范见组件 -->
  <AppConfirmDialog v-if="!isPrintOnlyMode" />
  <!-- 销售业务的确认框（group = sales），样式与内容结构见组件 -->
  <SalesConfirmDialog v-if="!isPrintOnlyMode" />
  <FbCommandPalette v-if="!isPrintOnlyMode" v-model:visible="isPaletteOpen" />
  <!-- 全局随手备忘录右侧抽屉（Alt+M 或顶栏按钮） -->
  <MemoDrawer v-if="!isPrintOnlyMode && !isAuthView && !isBareView" />
  <!-- 老系统单据浮窗收起后，主窗口右下角的小条 -->
  <LegacyWindowPill v-if="!isPrintOnlyMode && !isAuthView && !isBareView" />
  <!-- 客户端自动升级：登录页上也要显示（版本不一致时登录不进去） -->
  <ClientUpdateNotice v-if="!isPrintOnlyMode && !isBareView" />
  <!-- 全局锁屏顶层模态：支持侧栏手动锁屏与 20 分钟无操作自动锁屏 -->
  <LockScreenOverlay
    v-if="isScreenLocked && !isPrintOnlyMode && !isAuthView && !isBareView"
    :reason="screenLockReason ?? 'manual'"
    @unlock="unlockScreen"
    @logout="resetScreenLockState"
  />
</template>

<style scoped>
.app-no-warehouse {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 16px;
  border-bottom: 1px solid var(--fui-warning-stroke);
  background: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
  font-size: var(--fui-fs-sm);
  font-weight: 500;
}
/* ─── PrimeVue Toast Wrapper Global Resets ─── */
:global(.p-toast.p-toast-bottom-right) {
  width: auto;
  max-width: 440px;
  right: 20px;
  bottom: 20px;
  z-index: var(--fui-z-overlay) !important;
}

:global(.p-toast-message) {
  background: transparent !important;
  border: none !important;
  box-shadow: none !important;
  padding: 0 !important;
  margin: 0 0 8px 0 !important;
  border-radius: 0 !important;
}

:global(.p-toast-message-content) {
  padding: 0 !important;
  border: none !important;
  background: transparent !important;
  box-shadow: none !important;
}

/* ─── Compact Frappe Books Toast (Single Clean Layer) ─── */
.fb-toast {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  background: var(--fui-toast-bg);
  color: var(--fui-toast-fg);
  border-radius: var(--fui-radius-md);
  font-size: var(--fui-fs-sm);
  box-shadow: var(--fui-toast-shadow);
  border: 1px solid var(--fui-toast-stroke);
  min-width: 200px;
  max-width: 420px;
  animation: fbToastFadeIn 150ms ease;
  user-select: none;
}

.fb-toast-success .fb-toast-icon { color: var(--fui-toast-success); }
.fb-toast-warn { background: var(--fui-toast-warn-bg); color: var(--fui-toast-warn-fg); border-color: var(--fui-toast-warn-stroke); }
.fb-toast-warn .fb-toast-icon { color: var(--fui-toast-warn-icon); }
.fb-toast-error { background: var(--fui-toast-error-bg); color: var(--fui-toast-error-fg); border-color: var(--fui-toast-error-stroke); }
.fb-toast-error .fb-toast-icon { color: var(--fui-toast-error-stroke); }
.fb-toast-info .fb-toast-icon { color: var(--fui-toast-info); }

/* 长提示自动换行，图标和关闭按钮贴在第一行 */
.fb-toast-icon {
  font-size: var(--fui-fs-lg);
  flex-shrink: 0;
  align-self: flex-start;
  margin-top: 2px;
}

.fb-toast-text {
  flex: 1;
  min-width: 0;
  line-height: 20px;
  white-space: normal;
  overflow-wrap: anywhere;
}

.fb-toast-summary {
  font-weight: 600;
  font-size: var(--fui-fs-sm);
  margin-right: 6px;
}

.fb-toast-detail {
  font-size: var(--fui-fs-sm);
  color: var(--fui-toast-fg-2);
}

.fb-toast-close {
  padding: 2px;
  border: 0;
  background: transparent;
  color: var(--fui-toast-fg-3);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 4px;
  transition: color 100ms ease;
  margin-left: 4px;
  align-self: flex-start;
}

.fb-toast-close:hover {
  color: var(--fui-toast-fg);
}

@keyframes fbToastFadeIn {
  from {
    opacity: 0;
    transform: translateY(6px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
</style>
