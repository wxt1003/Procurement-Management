<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { getApiHealthStatus, type ApiHealthStatus } from '../../services/api'
import { getAuthUser, isSystemAdmin as checkIsAdmin } from '../../services/authSession'
import { logout } from '../../services/authService'
import LockScreenOverlay from './LockScreenOverlay.vue'

interface NavItem {
  path: string
  label: string
  icon: string
}

interface NavSection {
  title: string
  items: NavItem[]
}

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

const sections = computed<NavSection[]>(() => {
  const list: NavSection[] = [
    {
      title: '核心业务',
      items: [
        { path: '/purchase', label: '进货记录', icon: 'receipt' },
        { path: '/account', label: '每日流水', icon: 'table' },
        { path: '/todo', label: '待办事项', icon: 'checklist' },
        { path: '/quote', label: '客户报价', icon: 'pdf' },
      ],
    },
    {
      title: '财务往来',
      items: [
        { path: '/debt/ledger', label: '地址账本', icon: 'book' },
        { path: '/debt/customer', label: '客户档案', icon: 'people' },
      ],
    },
    {
      title: '基础档案',
      items: [
        { path: '/supplier', label: '供货商档案', icon: 'building-store' },
        { path: '/goods', label: '商品资料库', icon: 'package' },
        { path: '/spec-profiles', label: '规格换算', icon: 'ruler' },
        { path: '/attendance', label: '考勤管理', icon: 'calendar-check' },
      ],
    },
    {
      title: '系统监控',
      items: [
        { path: '/log', label: '操作日志', icon: 'document-text' },
      ],
    },
  ]

  if (isAdmin.value) {
    const sysSection = list.find(s => s.title === '系统监控')
    if (sysSection) {
      sysSection.items.push({
        path: '/users',
        label: '用户权限管理',
        icon: 'person-settings',
      })
    }
  }

  return list
})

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
        <FluentIcon name="layers-intersect" :size="16" :filled="true" />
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
        <span class="nav-label">系统设置</span>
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
.sidebar {
  width: 208px;
  min-width: 208px;
  height: 100vh;
  background: #FFFFFF;
  border-right: 1px solid #ECEEF1;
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
  transition: opacity 140ms ease;
}
.sidebar-brand:hover {
  opacity: 0.8;
}

.brand-logo {
  width: 30px;
  height: 30px;
  border-radius: 8px;
  background: #18181B;
  color: #FFFFFF;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.brand-title {
  font-size: 14px;
  font-weight: 600;
  color: #18181B;
  letter-spacing: -0.3px;
  white-space: nowrap;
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
  background: #E5E7EB;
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
  font-size: 11px;
  line-height: 16px;
  font-weight: 500;
  color: #8E9299;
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
  color: #5F6368;
  cursor: pointer;
  font-size: 13px;
  line-height: 20px;
  font-weight: 400;
  font-family: inherit;
  margin: 0;
  transition: background-color 200ms cubic-bezier(0.4, 0, 0.2, 1), color 200ms cubic-bezier(0.4, 0, 0.2, 1);
  width: 100%;
  text-align: left;
}

.nav-item:hover {
  background: #F3F4F6;
  color: #111827;
}

.nav-item:hover .nav-icon {
  color: #111827;
}

.nav-item.active {
  background: #EAECEF;
  color: #111827;
  font-weight: 550;
}

.nav-item.active .nav-icon {
  color: #111827;
}

/* 黑色语义条 - 平滑伸缩动画 */
.nav-item::before {
  content: '';
  position: absolute;
  left: 0;
  top: 50%;
  transform: translateY(-50%) scaleY(0);
  transform-origin: center;
  width: 3px;
  height: 16px;
  background: #18181B;
  border-radius: 0 3px 3px 0;
  opacity: 0;
  transition: transform 220ms cubic-bezier(0.4, 0, 0.2, 1), opacity 220ms cubic-bezier(0.4, 0, 0.2, 1);
}

.nav-item.active::before {
  transform: translateY(-50%) scaleY(1);
  opacity: 1;
}

.nav-icon {
  color: #8B8F96;
  flex-shrink: 0;
  transition: color 200ms cubic-bezier(0.4, 0, 0.2, 1);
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
  background: #ECEEF1;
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
  background: #F5F5F5;
}

.user-avatar {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: #ECEEF1;
  color: #5F6368;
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
  font-size: 12px;
  font-weight: 500;
  color: #1A1A1A;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.user-role {
  font-size: 11px;
  color: #9CA0A7;
  white-space: nowrap;
  flex-shrink: 0;
}

.user-menu-trigger {
  width: 22px;
  height: 22px;
  border: none;
  background: transparent;
  color: #9CA0A7;
  border-radius: 4px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 80ms ease, color 80ms ease;
}
.user-menu-trigger:hover {
  background: #ECEEF1;
  color: #1A1A1A;
}

/* ── Popover ── */
.user-popover {
  position: absolute;
  bottom: calc(100% + 6px);
  right: 4px;
  width: 136px;
  background: #FFFFFF;
  border: 1px solid #ECEEF1;
  border-radius: 8px;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.10);
  padding: 4px;
  z-index: 100;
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
  color: #3B3B3B;
  font-size: 12px;
  font-family: inherit;
  border-radius: 5px;
  cursor: pointer;
  width: 100%;
  text-align: left;
  transition: background 80ms ease;
}
.popover-item:hover {
  background: #F5F5F5;
}
.popover-item.is-danger {
  color: #DC2626;
}
.popover-item.is-danger:hover {
  background: #FEF2F2;
}

.popover-sep {
  height: 1px;
  background: #F1F2F4;
  margin: 2px 0;
}

/* ── Status Row ── */
.status-row {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  font-size: 11px;
  color: #9CA0A7;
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
  color: #D1D5DB;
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
  font-size: 10px;
  color: #C4C7CC;
  margin-left: auto;
  flex-shrink: 0;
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
