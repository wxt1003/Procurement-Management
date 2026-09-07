<script setup lang="ts">
import { computed, ref, onMounted, onUnmounted } from 'vue'
import { useRoute } from 'vue-router'
import { dataSyncState } from '../../services/dataSync'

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

async function handleSetWindowSize() {
  if (window.desktop?.setWindowSize) {
    try {
      await window.desktop.setWindowSize(1920, 1080)
    } catch {
      // ignore: 非 Electron 环境或窗口不可用时静默失败
    }
  }
}

const ROUTE_META_MAP: Record<string, { module: string; icon: string }> = {
  '/purchase': { module: '进货管理', icon: 'receipt' },
  '/account': { module: '每日流水', icon: 'table' },
  '/todo': { module: '待办事项', icon: 'checklist' },
  '/quote': { module: '客户报价', icon: 'pdf' },
  '/quote/new': { module: '新建报价单', icon: 'add' },
  '/debt/ledger': { module: '地址账本', icon: 'book' },
  '/debt/customer': { module: '客户档案', icon: 'people' },
  '/supplier': { module: '供货商档案', icon: 'building-store' },
  '/goods': { module: '商品资料库', icon: 'package' },
  '/spec-profiles': { module: '规格换算', icon: 'ruler' },
  '/attendance': { module: '考勤打卡', icon: 'calendar-check' },
  '/users': { module: '操作员管理', icon: 'person-settings' },
  '/log': { module: '审计日志', icon: 'document-text' },
  '/settings': { module: '参数设置', icon: 'settings' },
}

const currentPageTitle = computed(() => {
  const currentPath = route.path
  if (ROUTE_META_MAP[currentPath]) return ROUTE_META_MAP[currentPath].module
  if (currentPath.startsWith('/debt')) return '往来财务'
  if (currentPath.startsWith('/quote')) return '客户报价'
  return (route.meta?.title as string) || '工作台'
})

const currentIcon = computed(() => {
  const currentPath = route.path
  return ROUTE_META_MAP[currentPath]?.icon || 'grid'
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
  <header class="topbar">
    <!-- Left: Page Title -->
    <div class="topbar-left">
      <FluentIcon :name="currentIcon" :size="15" class="page-icon" />
      <span class="page-title">{{ currentPageTitle }}</span>
    </div>

    <!-- Right: Utilities & Window Controls -->
    <div class="topbar-right">
      <!-- Date -->
      <div class="topbar-pill" :title="`系统时间: ${currentDateDisplay}`">
        <FluentIcon name="calendar" :size="13" class="pill-icon" />
        <span>{{ currentDateDisplay }}</span>
      </div>

      <span class="topbar-sep" />

      <!-- Sync Status -->
      <div
        v-if="dataSyncState.refreshingCount > 0"
        class="topbar-pill is-syncing"
        title="正在与主服务同步最新数据"
      >
        <FluentIcon name="sync" :size="13" class="spin-icon" />
        <span>同步中</span>
      </div>
      <div
        v-else-if="dataSyncState.started && !dataSyncState.connected"
        class="topbar-pill is-offline"
        title="网络断开，正在自动重连..."
      >
        <FluentIcon name="warning" :size="13" />
        <span>离线</span>
      </div>
      <div
        v-else
        class="topbar-pill is-connected"
        title="局域网与数据库实时同步正常"
      >
        <span class="live-dot" />
        <span>实时同步</span>
      </div>

      <!-- Window Controls -->
      <div class="win-controls" aria-label="窗口控制">
        <button type="button" class="win-btn" title="窗口调整为 1920×1080" aria-label="窗口调整为1920×1080" @click="handleSetWindowSize">
          <FluentIcon name="desktop" :size="13" />
        </button>
        <button type="button" class="win-btn" title="最小化" @click="handleMinimize">
          <FluentIcon name="subtract" :size="12" />
        </button>
        <button
          type="button"
          class="win-btn"
          :title="isMaximized ? '还原' : '最大化'"
          @click="handleToggleMaximize"
        >
          <FluentIcon :name="isMaximized ? 'square-multiple' : 'square'" :size="12" />
        </button>
        <button type="button" class="win-btn win-btn--close" title="关闭" @click="handleClose">
          <FluentIcon name="dismiss" :size="12" />
        </button>
      </div>
    </div>
  </header>
</template>

<style scoped>
.topbar {
  height: 42px;
  background: var(--surface, #FFFFFF);
  border-bottom: 1px solid var(--border, #ECEEF1);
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

/* Interactive elements disable drag */
.topbar-left,
.topbar-right,
.topbar-right button {
  -webkit-app-region: no-drag;
}

/* ── Left: Page Title ── */
.topbar-left {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.page-icon {
  color: var(--text-tertiary, #8B8F96);
  flex-shrink: 0;
}

.page-title {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-primary, #1A1A1A);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* ── Right Utilities ── */
.topbar-right {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 100%;
  flex-shrink: 0;
}

.topbar-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 8px;
  border-radius: 4px;
  font-size: 11.5px;
  font-weight: 400;
  white-space: nowrap;
  color: var(--text-secondary, #5F6368);
}

.pill-icon {
  color: var(--text-tertiary, #9CA0A7);
}

.topbar-pill.is-connected {
  color: var(--text-secondary, #5F6368);
}

.live-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: #34D399;
  box-shadow: 0 0 0 2px rgba(52, 211, 153, 0.18);
}

.topbar-pill.is-syncing {
  color: #2563EB;
}

.spin-icon {
  animation: spin 1s linear infinite;
}

.topbar-pill.is-offline {
  color: #DC2626;
}

.topbar-sep {
  width: 1px;
  height: 14px;
  background: var(--border, #E5E7EB);
}

/* ── Window Controls ── */
.win-controls {
  display: inline-flex;
  align-items: stretch;
  height: 42px;
  margin-left: 4px;
  -webkit-app-region: no-drag;
}

.win-btn {
  width: 44px;
  height: 42px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  background: transparent;
  color: var(--text-secondary, #5F6368);
  cursor: pointer;
  outline: none;
  transition: background 100ms ease, color 100ms ease;
  user-select: none;
}

.win-btn:hover {
  background: var(--surface-hover, #F0F0F0);
  color: var(--text-primary, #1A1A1A);
}

.win-btn:active {
  background: var(--surface-active, #E5E5E5);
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
  .topbar-pill:has(.pill-icon) {
    display: none;
  }
}
</style>
