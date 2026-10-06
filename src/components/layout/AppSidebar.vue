<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { getApiHealthStatus, type ApiHealthStatus } from '../../services/api'
import { getAuthUser, isSystemAdmin as checkIsAdmin } from '../../services/authSession'
import { logout } from '../../services/authService'
import LockScreenOverlay from './LockScreenOverlay.vue'
import { SETTINGS_NAV, visibleNavSections, type NavSection } from '../../config/navigation'
// 和窗口图标、安装包图标同一个源文件（electron/main.ts 与 electron-builder.json5
// 都指向它），换图标只需替换 build/icon.ico 一处
import appIconUrl from '../../../build/icon.ico'

const router = useRouter()
const route = useRoute()
const apiOnline = ref<boolean | null>(null)
const apiChecking = ref(false)
const apiHealth = ref<ApiHealthStatus | null>(null)
const lastApiCheckAt = ref<Date | null>(null)
let apiHealthTimer: number | null = null
const appVersion = __APP_VERSION__

const currentUser = ref(getAuthUser())
const isAdmin = computed(() => checkIsAdmin())

function handleUserUpdate() {
  currentUser.value = getAuthUser()
}

const showUserMenu = ref(false)
const isLocked = ref(false)

// 分组与页面定义在 config/navigation.ts，标题栏路径也用同一份
const sections = computed<NavSection[]>(() => visibleNavSections(isAdmin.value))
const settingsLabel = SETTINGS_NAV.items[0].label

function matches(itemPath: string) {
  return route.path === itemPath || route.path.startsWith(itemPath + '/')
}

const systemStatus = computed(() => {
  if (apiChecking.value && apiOnline.value == null) {
    return { text: '检查中', detail: 'Node API', tone: 'checking' }
  }
  if (apiOnline.value === false) {
    return { text: '未连接', detail: 'API异常', tone: 'error' }
  }
  return { text: '系统正常', detail: 'API就绪', tone: 'ready' }
})

const lanClientLabel = computed(() => {
  if (apiOnline.value !== true || !apiHealth.value) return '局域网未连接'
  const count = apiHealth.value.lanClientCount ?? 0
  return count > 0 ? `局域网: ${count}台` : '客户端: 本机'
})

async function refreshApiHealth() {
  apiChecking.value = true
  try {
    const health = await getApiHealthStatus()
    apiHealth.value = health
    apiOnline.value = health.status === 'ok'
    lastApiCheckAt.value = new Date()
  } catch {
    apiHealth.value = null
    apiOnline.value = false
  } finally {
    apiChecking.value = false
  }
}

function handleLockScreen() {
  showUserMenu.value = false
  isLocked.value = true
}

async function handleLogout() {
  showUserMenu.value = false
  try {
    await logout()
  } catch (err) {
    console.error('退出登录异常:', err)
  } finally {
    router.push('/login')
  }
}

function closeUserMenu() {
  showUserMenu.value = false
}

onMounted(() => {
  refreshApiHealth()
  apiHealthTimer = window.setInterval(refreshApiHealth, 15_000)
  window.addEventListener('click', closeUserMenu)
  window.addEventListener('auth:user-updated', handleUserUpdate)
})

onBeforeUnmount(() => {
  if (apiHealthTimer) {
    window.clearInterval(apiHealthTimer)
    apiHealthTimer = null
  }
  window.removeEventListener('click', closeUserMenu)
  window.removeEventListener('auth:user-updated', handleUserUpdate)
})
</script>

<template>
  <aside class="sidebar">
    <!-- Brand -->
    <div class="sidebar-brand" @click="router.push('/purchase')">
      <div class="brand-logo">
        <img :src="appIconUrl" class="brand-logo-img" alt="AIO DataCenter" draggable="false" />
      </div>
      <span class="brand-title">AIO DataCenter</span>
    </div>

    <!-- Navigation by Sections -->
    <nav class="sidebar-nav" aria-label="侧边栏主导航">
      <div v-for="section in sections" :key="section.title" class="nav-section">
        <div class="section-title">{{ section.title }}</div>

        <button
          v-for="item in section.items"
          :key="item.path"
          type="button"
          class="nav-item"
          :class="{ active: matches(item.path) }"
          @click="router.push(item.path)"
        >
          <FluentIcon
            :name="item.icon"
            :filled="matches(item.path)"
            :size="17"
            class="nav-icon"
          />
          <span class="nav-label">{{ item.label }}</span>
        </button>
      </div>
    </nav>

    <!-- Footer -->
    <div class="sidebar-footer">
      <!-- Settings -->
      <button
        type="button"
        class="nav-item"
        :class="{ active: route.path === '/settings' }"
        @click="router.push('/settings')"
      >
        <FluentIcon name="settings" :filled="route.path === '/settings'" :size="17" class="nav-icon" />
        <span class="nav-label">{{ settingsLabel }}</span>
      </button>

      <!-- User Row -->
      <div v-if="currentUser" class="user-row" @click.stop>
        <div class="user-avatar">
          <img v-if="currentUser?.avatar" :src="currentUser.avatar" class="avatar-img" alt="头像" />
          <FluentIcon v-else name="person" :size="14" />
        </div>
        <div class="user-info">
          <span class="user-name" :title="currentUser.displayName">{{ currentUser.displayName }}</span>
          <span class="user-role">{{ currentUser.isSystemAdmin ? '管理员' : '操作员' }}</span>
        </div>
        <button
          type="button"
          class="user-menu-trigger"
          title="账户操作"
          @click.stop="showUserMenu = !showUserMenu"
        >
          <FluentIcon name="more-horizontal" :size="16" />
        </button>

        <!-- User Popover -->
        <transition name="fade-up">
          <div v-if="showUserMenu" class="user-popover">
            <button type="button" class="popover-item" @click="handleLockScreen">
              <FluentIcon name="lock" :size="15" />
              <span>锁定屏幕</span>
            </button>
            <div class="popover-sep" />
            <button type="button" class="popover-item is-danger" @click="handleLogout">
              <FluentIcon name="logout" :size="15" />
              <span>退出登录</span>
            </button>
          </div>
        </transition>
      </div>

      <!-- Status -->
      <div class="status-row">
        <span class="status-dot" :class="`is-${systemStatus.tone}`" />
        <span class="status-text">{{ systemStatus.text }}</span>
        <span class="status-sep">·</span>
        <span class="status-detail">{{ lanClientLabel }}</span>
        <span class="status-version">v{{ appVersion }}</span>
      </div>
    </div>

    <!-- Lock Screen Overlay -->
    <LockScreenOverlay v-if="isLocked" @unlock="isLocked = false" />
  </aside>
</template>

<style scoped>
/*
 * 侧边栏配色集中成组件内变量：浅色取值与原来逐项一致，
 * 暗色在下面的 .dark .sidebar 里整体覆盖（写成普通后代选择器：:global(.dark) 会被编译成只剩 .dark），底色与标题栏（--surface）对齐。
 */
.sidebar {
  --sb-bg: #FFFFFF;
  --sb-border: #ECEEF1;
  --sb-scrollbar: #E5E7EB;
  --sb-section-title: #8E9299;
  --sb-item-text: #5F6368;
  --sb-item-hover-bg: #F3F4F6;
  --sb-item-hover-text: var(--fui-text-1, #242424);
  --sb-icon: #8B8F96;
  --sb-row-hover-bg: #F5F5F5;
  --sb-avatar-bg: #ECEEF1;
  --sb-avatar-text: #5F6368;
  --sb-text-strong: #1A1A1A;
  --sb-text-muted: #9CA0A7;
  --sb-trigger-hover-bg: #ECEEF1;
  --sb-popover-bg: #FFFFFF;
  --sb-popover-border: #ECEEF1;
  --sb-popover-shadow: 0 6px 20px rgba(0, 0, 0, 0.10);
  --sb-popover-text: #3B3B3B;
  --sb-popover-sep: #F1F2F4;
  --sb-danger-text: #DC2626;
  --sb-danger-hover-bg: #FEF2F2;
  --sb-status-sep: #D1D5DB;
  --sb-version: #C4C7CC;

  width: 208px;
  min-width: 208px;
  height: 100vh;
  background: var(--sb-bg);
  border-right: 1px solid var(--sb-border);
  display: flex;
  flex-direction: column;
  user-select: none;
  flex-shrink: 0;
  overflow: hidden;
}

/* ── Brand ── */
.sidebar-brand {
  padding: 14px 14px 10px;
  display: flex;
  align-items: center;
  gap: 9px;
  cursor: pointer;
}
/* hover 不再整块压透明度（图标会一起变灰），改成标题转品牌色 + 图标轻微放大 */
.sidebar-brand:hover .brand-title {
  color: var(--fui-brand, #0F6CBD);
}
.sidebar-brand:hover .brand-logo-img {
  transform: scale(1.06);
}
.sidebar-brand:active .brand-logo-img {
  transform: scale(0.98);
}

/* 图标自带配色，不再垫黑底；圆角裁切留着，方形图也能收边 */
.brand-logo {
  width: 30px;
  height: 30px;
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  overflow: hidden;
}

.brand-logo-img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  -webkit-user-drag: none;
  transition: transform 180ms cubic-bezier(0.4, 0, 0.2, 1);
}

.brand-title {
  font-size: var(--fui-fs-md);
  font-weight: 600;
  color: var(--fui-text-1, #242424);
  letter-spacing: -0.3px;
  white-space: nowrap;
  transition: color 180ms cubic-bezier(0.4, 0, 0.2, 1);
}

/* ── Nav Area ── */
.sidebar-nav {
  flex: 1;
  overflow-y: auto;
  padding: 2px 8px 12px;
  display: flex;
  flex-direction: column;
  gap: 0;
  scroll-behavior: smooth;
}

.sidebar-nav::-webkit-scrollbar {
  width: 3px;
}
.sidebar-nav::-webkit-scrollbar-thumb {
  background: var(--sb-scrollbar);
  border-radius: 3px;
}

/* ── Nav Section & Title (Font Weight: 500, No Blank Gap) ── */
.nav-section {
  display: flex;
  flex-direction: column;
  gap: 1px;
  margin: 0;
  padding: 0;
  text-transform: none;
}

.section-title {
  display: block;
  font-size: var(--fui-fs-xs);
  line-height: 16px;
  font-weight: 500;
  color: var(--sb-section-title);
  letter-spacing: 0.2px;
  padding: 6px 10px 2px;
  user-select: none;
  margin: 0;
  border-bottom: none;
}

/* ── Nav Items (Smooth Transitions) ── */
.nav-item {
  position: relative;
  height: 34px;
  padding: 0 10px 0 12px;
  border: none;
  border-radius: 6px;
  background: transparent;
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--sb-item-text);
  cursor: pointer;
  font-size: var(--fui-fs-base);
  line-height: 20px;
  font-weight: 400;
  font-family: inherit;
  margin: 0;
  transition: background-color 180ms cubic-bezier(0.4, 0, 0.2, 1),
              color 180ms cubic-bezier(0.4, 0, 0.2, 1),
              transform 120ms cubic-bezier(0.4, 0, 0.2, 1);
  width: 100%;
  text-align: left;
}

.nav-item:hover {
  background: var(--sb-item-hover-bg);
  color: var(--sb-item-hover-text);
}

.nav-item:hover .nav-icon {
  color: var(--sb-item-hover-text);
  /* 轻量动效一：hover 时图标往前挪一点，像被"拽"出来。
     只动图标不动文字——文字有 ellipsis，平移会把末字裁掉。 */
  transform: translateX(2px);
}

/* 按下时整行轻微回弹，给一点触感 */
.nav-item:active {
  transform: scale(0.985);
}

.nav-item:focus-visible {
  outline: 1px solid var(--fui-brand, #0F6CBD);
  outline-offset: -1px;
}

.nav-item.active {
  background: var(--fui-brand-subtle, #EBF3FC);
  color: var(--fui-brand, #0F6CBD);
  font-weight: 550;
}

.nav-item.active .nav-icon {
  color: var(--fui-brand, #0F6CBD);
  /* 轻量动效二：选中瞬间图标有个极小的放大 */
  transform: scale(1.06);
}

/* 语义条：从上一版遗留的黑色 #18181B 换成品牌蓝 */
.nav-item::before {
  content: '';
  position: absolute;
  left: 0;
  top: 50%;
  transform: translateY(-50%) scaleY(0);
  transform-origin: center;
  width: 3px;
  height: 16px;
  background: var(--fui-brand, #0F6CBD);
  border-radius: 0 3px 3px 0;
  opacity: 0;
  transition: transform 220ms cubic-bezier(0.4, 0, 0.2, 1), opacity 220ms cubic-bezier(0.4, 0, 0.2, 1);
}

/* 轻量动效三：hover 时语义条先露出半截作为预告，选中后才长满 */
.nav-item:hover::before {
  transform: translateY(-50%) scaleY(0.5);
  opacity: 0.35;
}

.nav-item.active::before,
.nav-item.active:hover::before {
  transform: translateY(-50%) scaleY(1);
  opacity: 1;
}

.nav-icon {
  color: var(--sb-icon);
  flex-shrink: 0;
  transition: color 200ms cubic-bezier(0.4, 0, 0.2, 1), transform 200ms cubic-bezier(0.4, 0, 0.2, 1);
}

.nav-label {
  flex: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* ── Footer (Divided From Nav Above) ── */
.sidebar-footer {
  padding: 6px 8px 8px;
  border-top: none;
  display: flex;
  flex-direction: column;
  gap: 2px;
  position: relative;
}

/* 顶部分割条 - 与上方业务板块分隔 */
.sidebar-footer::before {
  content: '';
  height: 1px;
  background: var(--sb-border);
  margin: 0 0 6px;
  flex-shrink: 0;
}

/* ── User Row ── */
.user-row {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 8px;
  border-radius: 6px;
  transition: background 80ms ease;
}
.user-row:hover {
  background: var(--sb-row-hover-bg);
}

.user-avatar {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--sb-avatar-bg);
  color: var(--sb-avatar-text);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  overflow: hidden;
}

.avatar-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.user-info {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.user-name {
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  color: var(--sb-text-strong);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.user-role {
  font-size: var(--fui-fs-xs);
  color: var(--sb-text-muted);
  white-space: nowrap;
  flex-shrink: 0;
}

.user-menu-trigger {
  width: 22px;
  height: 22px;
  border: none;
  background: transparent;
  color: var(--sb-text-muted);
  border-radius: 4px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 80ms ease, color 80ms ease;
}
.user-menu-trigger:hover {
  background: var(--sb-trigger-hover-bg);
  color: var(--sb-text-strong);
}

/* ── Popover ── */
.user-popover {
  position: absolute;
  bottom: calc(100% + 6px);
  right: 4px;
  width: 136px;
  background: var(--sb-popover-bg);
  border: 1px solid var(--sb-popover-border);
  border-radius: 8px;
  box-shadow: var(--sb-popover-shadow);
  padding: 4px;
  z-index: var(--fui-z-popover);
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.popover-item {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 6px 8px;
  border: none;
  background: transparent;
  color: var(--sb-popover-text);
  font-size: var(--fui-fs-sm);
  font-family: inherit;
  border-radius: 5px;
  cursor: pointer;
  width: 100%;
  text-align: left;
  transition: background 80ms ease;
}
.popover-item:hover {
  background: var(--sb-row-hover-bg);
}
.popover-item.is-danger {
  color: var(--sb-danger-text);
}
.popover-item.is-danger:hover {
  background: var(--sb-danger-hover-bg);
}

.popover-sep {
  height: 1px;
  background: var(--sb-popover-sep);
  margin: 2px 0;
}

/* ── Status Row ── */
.status-row {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  font-size: var(--fui-fs-xs);
  color: var(--sb-text-muted);
}

.status-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  flex-shrink: 0;
}
.status-dot.is-ready { background: #34D399; }
.status-dot.is-checking { background: #FBBF24; }
.status-dot.is-error { background: #F87171; }

.status-text {
  font-weight: 400;
}

.status-sep {
  color: var(--sb-status-sep);
}

.status-detail {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  flex: 1;
  min-width: 0;
}

.status-version {
  font-family: var(--font-mono, monospace);
  font-size: var(--fui-fs-xs);
  color: var(--sb-version);
  margin-left: auto;
  flex-shrink: 0;
}

/* ── 暗色模式：与标题栏/工作区同一套灰阶（--surface / --border / --text-*） ── */
.dark .sidebar {
  --sb-bg: var(--surface, #1C1C1C);
  --sb-border: var(--border, #282828);
  --sb-scrollbar: #383838;
  --sb-section-title: var(--text-tertiary, #8E8E8E);
  --sb-item-text: var(--text-secondary, #BDBDBD);
  --sb-item-hover-bg: var(--surface-hover, #282828);
  --sb-item-hover-text: var(--text-primary, #F3F3F3);
  --sb-icon: var(--text-tertiary, #8E8E8E);
  --sb-row-hover-bg: var(--surface-hover, #282828);
  --sb-avatar-bg: #2E2E2E;
  --sb-avatar-text: var(--text-secondary, #BDBDBD);
  --sb-text-strong: var(--text-primary, #F3F3F3);
  --sb-text-muted: var(--text-tertiary, #8E8E8E);
  --sb-trigger-hover-bg: var(--surface-active, #383838);
  --sb-popover-bg: #242424;
  --sb-popover-border: #383838;
  --sb-popover-shadow: 0 6px 20px rgba(0, 0, 0, 0.5);
  --sb-popover-text: #D6D6D6;
  --sb-popover-sep: #383838;
  --sb-danger-text: #F8727E;
  --sb-danger-hover-bg: #381316;
  --sb-status-sep: #525252;
  --sb-version: #666666;
}

/* 焦点环：品牌蓝在深底上偏暗，改用白色，与全站暗色焦点环一致 */
.dark .sidebar .nav-item:focus-visible {
  outline-color: var(--fui-stroke-focus-1, #FFFFFF);
}

/* 系统开了"减少动态效果"就只保留颜色变化 */
@media (prefers-reduced-motion: reduce) {
  .nav-item,
  .nav-icon,
  .nav-item::before,
  .brand-logo-img,
  .brand-title {
    transition-duration: 1ms !important;
  }
  .nav-item:hover .nav-icon,
  .nav-item.active .nav-icon,
  .sidebar-brand:hover .brand-logo-img,
  .sidebar-brand:active .brand-logo-img,
  .nav-item:active {
    transform: none;
  }
}

/* ── Transitions ── */
.fade-up-enter-active,
.fade-up-leave-active {
  transition: opacity 120ms ease, transform 120ms ease;
}
.fade-up-enter-from,
.fade-up-leave-to {
  opacity: 0;
  transform: translateY(4px);
}
</style>
