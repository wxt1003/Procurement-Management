<script setup lang="ts">
import { computed, ref, onMounted, onUnmounted } from 'vue'
import { useRoute } from 'vue-router'
import { dataSyncState } from '../../services/dataSync'
import ThemeSwitcher from './ThemeSwitcher.vue'

const emit = defineEmits<{
  openPalette: []
}>()

const route = useRoute()
const isMaximized = ref(false)
let unsubscribeMaximize: (() => void) | undefined

onMounted(async () => {
  if (window.desktop?.isWindowMaximized) {
    try {
      isMaximized.value = await window.desktop.isWindowMaximized()
    } catch {
      // In non-electron environments
    }
  }
  if (window.desktop?.onWindowMaximizeChange) {
    unsubscribeMaximize = window.desktop.onWindowMaximizeChange((maximized: boolean) => {
      isMaximized.value = maximized
    })
  }
})

onUnmounted(() => {
  if (unsubscribeMaximize) {
    unsubscribeMaximize()
  }
})

function handleMinimize() {
  window.desktop?.minimizeWindow?.()
}

async function handleToggleMaximize() {
  if (window.desktop?.toggleMaximizeWindow) {
    const res = await window.desktop.toggleMaximizeWindow()
    isMaximized.value = res
  }
}

function handleClose() {
  window.desktop?.closeWindow?.()
}

const ROUTE_META_MAP: Record<string, { category: string; module: string; icon: string }> = {
  '/purchase': { category: '采购中心', module: '进货管理', icon: 'receipt' },
  '/account': { category: '资金中心', module: '每日流水', icon: 'table' },
  '/todo': { category: '协同办公', module: '待办事项', icon: 'checklist' },
  '/quote': { category: '销售中心', module: '客户报价', icon: 'pdf' },
  '/quote/new': { category: '销售中心', module: '新建报价单', icon: 'add' },
  '/debt/ledger': { category: '往来财务', module: '地址账本', icon: 'book' },
  '/debt/customer': { category: '往来财务', module: '客户档案', icon: 'people' },
  '/supplier': { category: '基础档案', module: '供货商档案', icon: 'building-store' },
  '/goods': { category: '基础档案', module: '商品资料库', icon: 'package' },
  '/attendance': { category: '人事协同', module: '考勤打卡', icon: 'calendar-check' },
  '/users': { category: '系统安全', module: '操作员管理', icon: 'person-settings' },
  '/log': { category: '系统监控', module: '审计日志', icon: 'document-text' },
  '/settings': { category: '系统配置', module: '参数设置', icon: 'settings' },
}

const currentCategory = computed(() => {
  const currentPath = route.path
  if (ROUTE_META_MAP[currentPath]) return ROUTE_META_MAP[currentPath].category
  if (currentPath.startsWith('/debt')) return '往来财务'
  if (currentPath.startsWith('/quote')) return '销售中心'
  return '业务系统'
})

const currentModule = computed(() => {
  const currentPath = route.path
  if (ROUTE_META_MAP[currentPath]) return ROUTE_META_MAP[currentPath].module
  return (route.meta?.title as string) || '工作台'
})

const currentPageTitle = computed(() => {
  return (route.meta?.title as string) || '当前页面'
})

const currentIcon = computed(() => {
  const currentPath = route.path
  return ROUTE_META_MAP[currentPath]?.icon || 'ti-layout-grid'
})

// Real-time formatted date string: e.g. "2026-08-16 星期日"
const currentDateDisplay = computed(() => {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  const days = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']
  return `${y}-${m}-${d} ${days[now.getDay()]}`
})
</script>

<template>
  <header class="app-topbar">
    <!-- Left: Refined Breadcrumb Navigation -->
    <div class="topbar-left">
      <div class="topbar-breadcrumbs">
        <div class="topbar-domain">
          <FluentIcon name="building" :size="14" class="domain-icon" />
          <span>{{ currentCategory }}</span>
        </div>
        <FluentIcon name="chevron-right" :size="12" class="breadcrumb-arrow" />
        <div class="topbar-module">
          <FluentIcon :name="currentIcon" :size="14" class="module-icon" />
          <span>{{ currentModule }}</span>
        </div>
        <FluentIcon name="chevron-right" :size="12" class="breadcrumb-arrow" />
        <span class="topbar-current">{{ currentPageTitle }}</span>
      </div>
    </div>

    <!-- Center: Modern Command Bar Quick Search -->
    <div class="topbar-center">
      <button
        type="button"
        class="topbar-search-bar"
        title="按 Ctrl+K 唤起全系统快搜"
        @click="emit('openPalette')"
      >
        <FluentIcon name="search" :size="14" class="search-icon" />
        <span class="search-text">搜索单据编号、物料、供货商或按快捷键...</span>
        <kbd class="fb-kbd">Ctrl K</kbd>
      </button>
    </div>

    <!-- Right: Workspace Utilities, Status & Window Controls -->
    <div class="topbar-right">
      <!-- Date Display Pill -->
      <div class="topbar-date-pill" :title="`系统时间: ${currentDateDisplay}`">
        <FluentIcon name="calendar" :size="14" />
        <span>{{ currentDateDisplay }}</span>
      </div>

      <span class="topbar-divider"></span>

      <!-- Sync Status Pill -->
      <div
        v-if="dataSyncState.refreshingCount > 0"
        class="topbar-sync-pill is-syncing"
        title="正在与主服务同步最新数据"
      >
        <FluentIcon name="sync" :size="14" class="spin-icon" />
        <span>数据同步中</span>
      </div>
      <div
        v-else-if="dataSyncState.started && !dataSyncState.connected"
        class="topbar-sync-pill is-offline"
        title="网络断开，正在自动重连..."
      >
        <FluentIcon name="warning" :size="14" />
        <span>离线重连中</span>
      </div>
      <div
        v-else
        class="topbar-sync-pill is-connected"
        title="局域网与数据库实时同步正常"
      >
        <span class="live-dot"></span>
        <span>实时同步</span>
      </div>

      <span class="topbar-divider"></span>

      <!-- Theme Switcher -->
      <ThemeSwitcher />

      <!-- Custom Window Controls (Minimize / Maximize / Close) -->
      <div class="topbar-window-controls" aria-label="窗口控制">
        <button
          type="button"
          class="win-btn win-btn--min"
          title="最小化"
          @click="handleMinimize"
        >
          <FluentIcon name="subtract" :size="12" />
        </button>
        <button
          type="button"
          class="win-btn win-btn--max"
          :title="isMaximized ? '还原' : '最大化'"
          @click="handleToggleMaximize"
        >
          <FluentIcon :name="isMaximized ? 'square-multiple' : 'square'" :size="12" />
        </button>
        <button
          type="button"
          class="win-btn win-btn--close"
          title="关闭"
          @click="handleClose"
        >
          <FluentIcon name="dismiss" :size="12" />
        </button>
      </div>
    </div>
  </header>
</template>

<style scoped>
.app-topbar {
  height: 46px;
  background: #F4F5F7;
  border-bottom: 1px solid #E5E7EB;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 0 0 18px;
  position: sticky;
  top: 0;
  z-index: 40;
  flex-shrink: 0;
  user-select: none;
  -webkit-app-region: drag;
}

/* ── Interactive elements disable drag ── */
.topbar-breadcrumbs,
.topbar-search-bar,
.topbar-right,
.topbar-left button,
.topbar-right button {
  -webkit-app-region: no-drag;
}

/* ── Breadcrumb Navigation ── */
.topbar-left {
  display: flex;
  align-items: center;
  min-width: 0;
}

.topbar-breadcrumbs {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  line-height: 18px;
}

.topbar-domain {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--text-secondary, #525866);
  font-weight: 400;
  white-space: nowrap;
}
.domain-icon {
  font-size: 13px;
  color: #9CA3AF;
}

.breadcrumb-arrow {
  font-size: 12px;
  color: #CBD5E1;
  flex-shrink: 0;
}

.topbar-module {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--text-secondary, #525866);
  font-weight: 400;
  white-space: nowrap;
}
.module-icon {
  font-size: 13px;
  color: #6B7280;
}

.topbar-current {
  color: var(--text-primary, #272835);
  font-weight: 600;
  font-size: 12px;
  line-height: 18px;
  white-space: nowrap;
  padding: 2px 8px;
  background: #FFFFFF;
  border: 1px solid #E5E7EB;
  border-radius: 4px;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
}

/* ── Center Command Search Bar ── */
.topbar-center {
  flex: 1;
  max-width: 420px;
  margin: 0 16px;
  display: flex;
  justify-content: center;
}

.topbar-search-bar {
  width: 100%;
  height: 30px;
  background: #FFFFFF;
  border: 1px solid #E5E7EB;
  border-radius: 6px;
  padding: 0 8px 0 10px;
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  color: #6B7280;
  transition: all 120ms ease;
  font-family: inherit;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
}

.topbar-search-bar:hover {
  background: #FFFFFF;
  border-color: #9CA3AF;
  color: #111827;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.06);
}

.search-icon {
  font-size: 13px;
  color: #9CA3AF;
  flex-shrink: 0;
}
.topbar-search-bar:hover .search-icon {
  color: #111827;
}

.search-text {
  flex: 1;
  font-size: 12px;
  color: #9CA3AF;
  text-align: left;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.topbar-search-bar:hover .search-text {
  color: #374151;
}

.fb-kbd {
  font-family: var(--font-mono, monospace);
  font-size: 12px;
  font-weight: 600;
  padding: 1px 5px;
  background: #F3F4F6;
  border: 1px solid #D1D5DB;
  border-radius: 4px;
  color: #6B7280;
}

/* ── Right Workspace Utilities ── */
.topbar-right {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 100%;
  flex-shrink: 0;
}

.topbar-date-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 8px;
  border-radius: 4px;
  background: #FFFFFF;
  border: 1px solid #E5E7EB;
  color: #4B5563;
  font-size: 12px;
  font-weight: 400;
  white-space: nowrap;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
}
.topbar-date-pill i {
  font-size: 12px;
  color: #6B7280;
}

.topbar-sync-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 8px;
  border-radius: 4px;
  font-size: 12px;
  font-weight: 400;
  white-space: nowrap;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
}

.topbar-sync-pill.is-connected {
  background: #FFFFFF;
  border: 1px solid #E5E7EB;
  color: #374151;
}

.live-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #10B981;
  box-shadow: 0 0 0 2px rgba(16, 185, 129, 0.2);
}

.topbar-sync-pill.is-syncing {
  background: #EFF6FF;
  border: 1px solid #BFDBFE;
  color: #1D4ED8;
}

.spin-icon {
  animation: spin 1s linear infinite;
}

.topbar-sync-pill.is-offline {
  background: #FEF2F2;
  border: 1px solid #FECACA;
  color: #DC2626;
}

.topbar-divider {
  width: 1px;
  height: 16px;
  background: #D1D5DB;
}

/* ── Window Control Buttons ── */
.topbar-window-controls {
  display: inline-flex;
  align-items: stretch;
  height: 46px;
  margin-left: 6px;
  -webkit-app-region: no-drag;
}

.win-btn {
  width: 46px;
  height: 46px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  background: transparent;
  color: #4B5563;
  font-size: 13px;
  cursor: pointer;
  outline: none;
  transition: background 0.12s ease, color 0.12s ease;
  user-select: none;
}

.win-btn:hover {
  background: #E5E7EB;
  color: #111827;
}

.win-btn:active {
  background: #D1D5DB;
}

.win-btn--close:hover {
  background: #E81123 !important;
  color: #FFFFFF !important;
}

.win-btn--close:active {
  background: #C4101F !important;
  color: #FFFFFF !important;
}

@keyframes spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

@media (max-width: 900px) {
  .topbar-date-pill {
    display: none;
  }
}

@media (max-width: 720px) {
  .topbar-center {
    display: none;
  }
}
</style>
