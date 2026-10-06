<script setup lang="ts">
import { computed, ref, onMounted, onUnmounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { dataSyncState } from '../../services/dataSync'
import { resolveNavLocation } from '../../config/navigation'
import { useCommandPalette } from '../../composables/useCommandPalette'
import WarehouseSwitcher from './WarehouseSwitcher.vue'
import StoreSwitcher from './StoreSwitcher.vue'

const route = useRoute()
const router = useRouter()
const { openPalette } = useCommandPalette()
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

// 标题栏以「分组 > 页面」路径显示，分组与页面名取自侧边栏同一份导航配置
const navLocation = computed(() => resolveNavLocation(route.path, route.meta?.title as string | undefined))

// 快捷键提示按平台显示：Mac 上是 ⌘K
const paletteShortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl+K'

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
    <!-- Left: Breadcrumb -->
    <nav class="topbar-left" aria-label="当前位置">
      <FluentIcon :name="navLocation.icon" :size="15" class="page-icon" />
      <ol class="breadcrumb">
        <li
          v-for="(crumb, index) in navLocation.crumbs"
          :key="`${index}-${crumb.label}`"
          class="crumb"
          :class="{ 'is-current': index === navLocation.crumbs.length - 1 }"
        >
          <FluentIcon v-if="index > 0" name="chevron-right" :size="11" class="crumb-sep" />
          <button
            v-if="crumb.path"
            type="button"
            class="crumb-link"
            @click="router.push(crumb.path)"
          >{{ crumb.label }}</button>
          <span
            v-else
            class="crumb-text"
            :aria-current="index === navLocation.crumbs.length - 1 ? 'page' : undefined"
          >{{ crumb.label }}</span>
        </li>
      </ol>
    </nav>

    <!-- Center: Ctrl+K 搜索入口 -->
    <div class="topbar-center">
      <button
        type="button"
        class="topbar-search"
        :title="`搜索功能或页面（${paletteShortcut}）`"
        aria-label="打开搜索"
        aria-keyshortcuts="Control+K Meta+K"
        @click="openPalette"
      >
        <FluentIcon name="search" :size="14" class="search-icon" />
        <span class="search-placeholder">搜索功能、页面…</span>
        <kbd class="search-kbd">{{ paletteShortcut }}</kbd>
      </button>
    </div>

    <!-- Right: Utilities & Window Controls -->
    <div class="topbar-right">
      <!-- 当前门店（各店独立核算）+ 门店里的当前仓库：所有数据都按它们走 -->
      <StoreSwitcher />
      <WarehouseSwitcher />

      <span class="topbar-sep" />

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

/* ── Left: Breadcrumb ── */
.topbar-left {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  flex: 1 1 0;
}

.page-icon {
  color: var(--text-tertiary, #8B8F96);
  flex-shrink: 0;
}

.breadcrumb {
  display: flex;
  align-items: center;
  min-width: 0;
  margin: 0;
  padding: 0;
  list-style: none;
}

.crumb {
  display: inline-flex;
  align-items: center;
  min-width: 0;
  font-size: var(--fui-fs-base);
  white-space: nowrap;
}

/* 空间不够时先压缩前面的分组，当前页名尽量完整 */
.crumb:not(.is-current) { flex-shrink: 1; }
.crumb.is-current { flex-shrink: 0; }

.crumb-sep {
  margin: 0 5px;
  color: var(--text-tertiary, #B0B4BA);
  flex-shrink: 0;
}

.crumb-text,
.crumb-link {
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--text-secondary, #5F6368);
  font-weight: 400;
}

.crumb-link {
  padding: 2px 4px;
  margin: 0 -4px;
  border: none;
  border-radius: 4px;
  background: transparent;
  font: inherit;
  cursor: pointer;
  transition: background 100ms ease, color 100ms ease;
}

.crumb-link:hover {
  background: var(--surface-hover, #F0F0F0);
  color: var(--text-primary, #1A1A1A);
}

.crumb.is-current .crumb-text {
  color: var(--text-primary, #1A1A1A);
  font-weight: 500;
}

/* ── Center: Search ── */
.topbar-center {
  flex: 0 1 360px;
  min-width: 0;
  margin: 0 16px;
  -webkit-app-region: no-drag;
}

.topbar-search {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  height: 28px;
  padding: 0 6px 0 10px;
  border: 1px solid var(--border, #E5E7EB);
  border-radius: 6px;
  background: var(--surface-subtle, #F7F7F8);
  color: var(--text-tertiary, #8B8F96);
  font: inherit;
  font-size: var(--fui-fs-sm);
  text-align: left;
  cursor: pointer;
  transition: border-color 100ms ease, background 100ms ease;
}

.topbar-search:hover {
  border-color: var(--border-strong, #D0D3D8);
  background: var(--surface, #FFFFFF);
}

.search-icon {
  flex-shrink: 0;
}

.search-placeholder {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.search-kbd {
  flex-shrink: 0;
  padding: 1px 5px;
  border: 1px solid var(--border, #E5E7EB);
  border-radius: 4px;
  background: var(--surface, #FFFFFF);
  color: var(--text-secondary, #5F6368);
  font-family: inherit;
  font-size: var(--fui-fs-xs);
  line-height: 16px;
}

/* ── Right Utilities ── */
/* 左右两侧等分剩余空间，中间的搜索框才能落在标题栏正中 */
.topbar-right {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  height: 100%;
  flex: 1 0 0;
}

.topbar-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 8px;
  border-radius: 4px;
  font-size: var(--fui-fs-sm);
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
  .search-placeholder {
    display: none;
  }
  .topbar-center {
    flex: 0 0 auto;
  }
}
</style>
