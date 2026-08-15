<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { getApiHealthStatus, type ApiHealthStatus } from '../../services/api'
import { getAuthUser, isSystemAdmin as checkIsAdmin } from '../../services/authSession'
import { logout } from '../../services/authService'
import LockScreenOverlay from './LockScreenOverlay.vue'

interface NavLeaf {
  path: string
  label: string
  icon: string
}
interface NavGroup {
  label: string
  icon: string
  children: NavLeaf[]
}
type NavEntry =
  | { kind: 'leaf'; item: NavLeaf }
  | { kind: 'group'; group: NavGroup }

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

const navEntries = computed<NavEntry[]>(() => {
  const entries: NavEntry[] = [
    { kind: 'leaf', item: { path: '/purchase', label: '进货记录', icon: 'ti-clipboard-list' } },
    { kind: 'leaf', item: { path: '/account', label: '流水&定金', icon: 'ti-table' } },
    { kind: 'leaf', item: { path: '/todo', label: 'To-Do List', icon: 'ti-list-check' } },
    { kind: 'leaf', item: { path: '/quote', label: '报价管理', icon: 'ti-file-invoice' } },
    { kind: 'group', group: {
        label: '欠款管理', icon: 'ti-receipt',
        children: [
          { path: '/debt/ledger',   label: '地址账本', icon: 'ti-book' },
          { path: '/debt/customer', label: '客户档案', icon: 'ti-users' },
        ],
    }},
    { kind: 'group', group: {
        label: '数据管理', icon: 'ti-database',
        children: [
          { path: '/supplier', label: '供货商管理', icon: 'ti-building-store' },
          { path: '/goods',    label: '商品管理',   icon: 'ti-box' },
          { path: '/attendance', label: '考勤管理', icon: 'ti-calendar-check' },
        ],
    }},
    { kind: 'leaf', item: { path: '/log', label: '操作日志', icon: 'ti-file-description' } },
  ]

  if (isAdmin.value) {
    entries.push({
      kind: 'leaf',
      item: { path: '/users', label: '用户管理', icon: 'ti-user-cog' },
    })
  }

  return entries
})

// Track open state per group label, default open if active route is inside it
const openGroups = ref<Record<string, boolean>>({})
function matches(itemPath: string) {
  return route.path === itemPath || route.path.startsWith(itemPath + '/')
}
function isGroupActive(g: NavGroup) {
  return g.children.some(c => matches(c.path))
}
function toggleGroup(label: string) {
  openGroups.value[label] = !openGroups.value[label]
}
const isOpen = computed(() => (g: NavGroup) =>
  openGroups.value[g.label] ?? isGroupActive(g)
)

const systemStatus = computed(() => {
  if (apiChecking.value && apiOnline.value == null) {
    return { text: '检查中', detail: 'Node API', tone: 'checking', icon: 'ti ti-loader-2' }
  }
  if (apiOnline.value === false) {
    return { text: '连接异常', detail: 'Node API状态：未连接', tone: 'error', icon: 'ti ti-alert-triangle' }
  }
  return { text: '系统就绪', detail: 'Node API状态：正常', tone: 'ready', icon: 'ti ti-plug-connected' }
})

const lanClientLabel = computed(() => {
  if (apiOnline.value !== true || !apiHealth.value) return '局域网未连接'
  const count = apiHealth.value.lanClientCount ?? 0
  return count > 0 ? `局域网已连接：${count} 台` : '在线客户端：仅本机'
})

const onlineUsersLabel = computed(() => {
  if (apiOnline.value !== true || !apiHealth.value) return '在线用户：--'
  const count = apiHealth.value.onlineUserCount ?? 0
  return `在线用户：${count} 人`
})

const onlineUsersTooltip = computed(() => {
  if (apiOnline.value !== true || !apiHealth.value || !apiHealth.value.onlineUsers?.length) {
    return ''
  }
  return apiHealth.value.onlineUsers.map(u => u.displayName).join('、')
})

const lastApiCheckLabel = computed(() => {
  if (!lastApiCheckAt.value) return '未检查'
  return lastApiCheckAt.value.toLocaleTimeString('zh-CN', { hour12: false })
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

// Auto-open the active group on route change
watch(() => route.path, () => {
  for (const e of navEntries.value) {
    if (e.kind === 'group' && isGroupActive(e.group)) {
      openGroups.value[e.group.label] = true
    }
  }
}, { immediate: true })

onMounted(() => {
  refreshApiHealth()
  apiHealthTimer = window.setInterval(refreshApiHealth, 10_000)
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
  <div class="sidebar">
    <!-- Logo -->
    <div class="sidebar-logo">
      <div class="logo-icon">
        <i class="ti ti-package"></i>
        <div class="logo-glow"></div>
      </div>
      <div class="logo-info">
        <div class="logo-title">数据管理<span class="logo-title-accent">平台</span></div>
        <div class="logo-subtitle">AIO DataCenter v{{ appVersion }}</div>
      </div>
    </div>

    <!-- Navigation -->
    <nav class="sidebar-nav">
      <template v-for="(entry, i) in navEntries" :key="i">
        <!-- Leaf item -->
        <div
          v-if="entry.kind === 'leaf'"
          class="nav-item"
          :class="{ active: matches(entry.item.path) }"
          @click="router.push(entry.item.path)"
        >
          <div class="nav-icon"><i :class="['ti', entry.item.icon]"></i></div>
          <span class="nav-label">{{ entry.item.label }}</span>
        </div>

        <!-- Collapsible group -->
        <template v-else>
          <div
            class="nav-item nav-group-head"
            :class="{ 'nav-group-active': isGroupActive(entry.group), 'is-open': isOpen(entry.group) }"
            @click="toggleGroup(entry.group.label)"
          >
            <div class="nav-icon"><i :class="['ti', entry.group.icon]"></i></div>
            <span class="nav-label">{{ entry.group.label }}</span>
            <i
              class="ti ti-chevron-down nav-caret"
              :class="{ 'is-open': isOpen(entry.group) }"
            ></i>
          </div>
          <div
            class="nav-children-shell"
            :class="{ 'is-open': isOpen(entry.group) }"
            :aria-hidden="!isOpen(entry.group)"
          >
            <div class="nav-children-clip">
              <div class="nav-children">
                <div
                  v-for="child in entry.group.children"
                  :key="child.path"
                  class="nav-item nav-child"
                  :class="{ active: matches(child.path) }"
                  @click="router.push(child.path)"
                >
                  <div class="nav-icon"><i :class="['ti', child.icon]"></i></div>
                  <span class="nav-label">{{ child.label }}</span>
                </div>
              </div>
            </div>
          </div>
        </template>
      </template>
    </nav>

    <!-- Bottom -->
    <div class="sidebar-bottom">
      <!-- User Profile Card -->
      <div v-if="currentUser" class="user-card" :class="{ 'is-admin-card': currentUser.isSystemAdmin }" @click.stop>
        <div class="user-avatar">
          <img v-if="currentUser?.avatar" :src="currentUser.avatar" class="avatar-img" alt="头像" />
          <i v-else class="ti ti-user"></i>
        </div>
        <div class="user-details">
          <div class="user-name">
            <span class="name-text" :title="currentUser.displayName">{{ currentUser.displayName }}</span>
          </div>
          <div class="user-org" :title="currentUser.organizationName || '默认组织'">
            <i class="ti ti-building-store"></i>
            <span>{{ currentUser.organizationName || '默认组织' }}</span>
          </div>
        </div>
        <button class="user-menu-btn" title="更多操作" @click.stop="showUserMenu = !showUserMenu">
          <i class="ti ti-dots-vertical"></i>
        </button>

        <!-- Popover Sub-menu -->
        <transition name="popover-fade">
          <div v-if="showUserMenu" class="user-menu-popover">
            <button class="popover-item" @click="handleLockScreen">
              <i class="ti ti-lock"></i>
              <span>锁定屏幕</span>
            </button>

            <div class="popover-divider"></div>

            <button class="popover-item text-red" @click="handleLogout">
              <i class="ti ti-logout"></i>
              <span>退出登录</span>
            </button>
          </div>
        </transition>
      </div>

      <div class="sidebar-status" :class="`is-${systemStatus.tone}`" role="status" aria-live="polite">
        <div class="sidebar-status-main">
          <span class="sidebar-status-dot"></span>
          <i :class="systemStatus.icon"></i>
          <span>{{ systemStatus.text }}</span>
        </div>
        <div class="sidebar-status-meta">
          <span><i class="ti ti-server"></i>{{ systemStatus.detail }}</span>
          <span><i class="ti ti-router"></i>{{ lanClientLabel }}</span>
          <span :title="onlineUsersTooltip"><i class="ti ti-users"></i>{{ onlineUsersLabel }}</span>
          <span><i class="ti ti-clock"></i>刷新: {{ lastApiCheckLabel }}</span>
        </div>
      </div>

      <div class="nav-item settings-item" :class="{ active: route.path === '/settings' }" @click="router.push('/settings')">
        <div class="nav-icon"><i class="ti ti-settings"></i></div>
        <span class="nav-label">系统设置</span>
      </div>
    </div>

    <!-- Lock Screen Overlay -->
    <LockScreenOverlay v-if="isLocked" @unlock="isLocked = false" />
  </div>
</template>

<style scoped>
.sidebar {
  width: 228px;
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  overflow: hidden;
  position: relative;
  background:
    linear-gradient(180deg, #ffffff 0%, #f3f6fb 100%),
    radial-gradient(circle at 10% 10%, rgba(59, 130, 246, 0.08), transparent 45%),
    radial-gradient(circle at 90% 90%, rgba(99, 102, 241, 0.05), transparent 45%);
  border-right: 1px solid rgba(226, 232, 240, 0.8);
  box-shadow: 2px 0 10px rgba(15, 23, 42, 0.015);
}

.sidebar::after {
  content: '';
  position: absolute;
  z-index: 0;
  top: 0;
  right: -18px;
  bottom: 0;
  width: 18px;
  pointer-events: none;
  background: linear-gradient(90deg, rgba(31, 55, 86, .02), transparent);
}

.sidebar-logo,
.sidebar-nav,
.sidebar-bottom {
  position: relative;
  z-index: 1;
}

/* ── Logo ─────────────────────────────────────────────────── */
.sidebar-logo {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 0 14px;
  padding: 22px 6px 18px;
  border-bottom: 1px solid rgba(226, 232, 240, 0.85);
}

.logo-icon {
  width: 36px;
  height: 36px;
  border-radius: 10px;
  background: linear-gradient(135deg, #ff7536 0%, #ff4f00 100%);
  display: flex;
  align-items: center;
  justify-content: center;
  color: #fff;
  font-size: 18px;
  flex-shrink: 0;
  position: relative;
  box-shadow:
    0 4px 14px rgba(255, 79, 0, 0.28),
    inset 0 1px rgba(255, 255, 255, 0.3);
  transition: transform 0.3s cubic-bezier(0.175, 0.885, 0.32, 1.275);
}

.sidebar-logo:hover .logo-icon {
  transform: rotate(8deg) scale(1.03);
}

.logo-glow {
  position: absolute;
  inset: -1px;
  border-radius: 10px;
  background: linear-gradient(135deg, #ffa071, #ff4f00);
  opacity: 0;
  z-index: -1;
  filter: blur(6px);
  transition: opacity 0.3s ease;
}

.sidebar-logo:hover .logo-glow {
  opacity: 0.5;
}

.logo-info {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.logo-title {
  font-size: 13.5px;
  font-weight: 800;
  color: #0f172a;
  letter-spacing: 0.02em;
}

.logo-title-accent {
  color: var(--color-primary, #ff4f00);
  margin-left: 1px;
}

.logo-subtitle {
  font-size: 10px;
  color: #64748b;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

/* ── Nav container ────────────────────────────────────────── */
.sidebar-nav {
  flex: 1;
  overflow-y: auto;
  padding: 12px 10px;
}

.sidebar-nav::-webkit-scrollbar {
  width: 4px;
}

.sidebar-nav::-webkit-scrollbar-thumb {
  background: rgba(148, 163, 184, 0.2);
  border-radius: 4px;
}

/* ── Nav items ────────────────────────────────────────────── */
.nav-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  margin: 4px 0;
  cursor: pointer;
  border-radius: 10px;
  position: relative;
  border: 1px solid transparent;
  transition: background-color 0.14s ease, border-color 0.14s ease;
}

.nav-item:hover {
  background: rgba(255, 255, 255, 0.85);
  border-color: rgba(226, 232, 240, 0.7);
}

.nav-item.active {
  background: linear-gradient(90deg, rgba(255, 79, 0, 0.08) 0%, rgba(255, 79, 0, 0.01) 100%);
  border-color: rgba(255, 79, 0, 0.15);
  box-shadow: 0 2px 8px rgba(255, 79, 0, 0.06);
}

.nav-item.active::before {
  content: '';
  position: absolute;
  left: 0;
  top: 25%;
  bottom: 25%;
  width: 3.5px;
  background: linear-gradient(180deg, #ff7536 0%, #ff4f00 100%);
  border-radius: 0 4px 4px 0;
  box-shadow: 0 0 8px rgba(255, 79, 0, 0.5);
}

.nav-icon {
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
  transition: background-color 0.14s ease;
  background: transparent;
  flex-shrink: 0;
}

.nav-icon i {
  font-size: 16px;
  color: #64748b;
  transition: color 0.14s ease;
}

.nav-item:hover .nav-icon {
  background: #f1f5f9;
}

.nav-item:hover .nav-icon i {
  color: #1e293b;
}

.nav-item.active .nav-icon {
  background: rgba(255, 79, 0, 0.1);
  box-shadow: inset 0 0 0 1px rgba(255, 79, 0, 0.08);
}

.nav-item.active .nav-icon i {
  color: var(--color-primary, #ff4f00);
}

.nav-label {
  font-size: 13px;
  font-weight: 600;
  color: #475569;
  transition: color 0.14s ease;
  white-space: nowrap;
}

.nav-item:hover .nav-label {
  color: #0f172a;
}

.nav-item.active .nav-label {
  color: var(--color-primary, #ff4f00);
  font-weight: 700;
}

/* ── Group head ───────────────────────────────────────────── */
.nav-group-head {
  user-select: none;
}

.nav-group-head.is-open {
  background: rgba(255, 255, 255, 0.45);
  border-color: rgba(226, 232, 240, 0.65);
}

.nav-group-head.nav-group-active .nav-label {
  color: var(--color-primary, #ff4f00);
  font-weight: 700;
}

.nav-group-head.nav-group-active .nav-icon {
  background: rgba(255, 79, 0, 0.08);
}

.nav-group-head.nav-group-active .nav-icon i {
  color: var(--color-primary, #ff4f00);
}

.nav-caret {
  font-size: 12px;
  color: #94a3b8;
  margin-left: auto;
  transform-origin: center;
  transition: transform 0.18s cubic-bezier(0.2, 0.8, 0.2, 1), color 0.14s ease;
}

.nav-caret.is-open {
  transform: rotate(180deg);
}

.nav-group-head:hover .nav-caret,
.nav-group-head.is-open .nav-caret {
  color: #475569;
}

/* ── Children ─────────────────────────────────────────────── */
.nav-children-shell {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transform: translateY(-4px);
  pointer-events: none;
  transition: grid-template-rows 0.18s cubic-bezier(0.2, 0.8, 0.2, 1),
              opacity 0.12s ease,
              transform 0.18s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.nav-children-shell.is-open {
  grid-template-rows: 1fr;
  opacity: 1;
  transform: translateY(0);
  pointer-events: auto;
}

.nav-children-clip {
  min-height: 0;
  overflow: hidden;
}

.nav-children {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 2px 6px 8px 24px;
  padding: 4px 0 4px 12px;
  position: relative;
}

.nav-children::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 1px;
  background: linear-gradient(180deg, rgba(255, 79, 0, 0.3) 0%, rgba(255, 79, 0, 0.03) 100%);
}

.nav-child {
  min-height: 34px;
  padding: 6px 10px;
  border-radius: 8px;
  position: relative;
  transition: background-color 0.14s ease, border-color 0.14s ease;
}

.nav-child .nav-icon {
  width: 22px;
  height: 22px;
  background: transparent !important;
  box-shadow: none !important;
}

.nav-child .nav-icon i {
  font-size: 13px;
  color: #64748b;
}

.nav-child .nav-label {
  font-size: 12px;
  font-weight: 550;
  color: #475569;
}

.nav-child:hover {
  background: rgba(255, 255, 255, 0.65);
}

.nav-child:hover .nav-label {
  color: #0f172a;
}

.nav-child.active {
  background: linear-gradient(90deg, rgba(255, 79, 0, 0.08) 0%, rgba(255, 79, 0, 0.01) 100%);
  border-color: rgba(255, 79, 0, 0.12);
}

.nav-child.active .nav-label {
  color: var(--color-primary, #ff4f00);
  font-weight: 700;
}

.nav-child.active .nav-icon i {
  color: var(--color-primary, #ff4f00);
}

.nav-child.active::before {
  content: '';
  position: absolute;
  left: -13px;
  top: 50%;
  transform: translateY(-50%);
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--color-primary, #ff4f00);
  box-shadow: 0 0 6px rgba(255, 79, 0, 0.6);
  z-index: 2;
}

/* ── User Card ────────────────────────────────────────────── */
.user-card {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 12px;
  background: #f8fafc;
  border: 1px solid rgba(226, 232, 240, 0.9);
  box-shadow: none;
  transition: background-color 0.2s ease, border-color 0.2s ease;
}

.user-card.is-admin-card {
  background: var(--color-primary-soft, #fff3ec);
  border-color: rgba(255, 79, 0, 0.2);
}

.user-avatar {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  background: #ffffff;
  color: var(--color-primary, #ff4f00);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 15px;
  flex-shrink: 0;
  overflow: hidden;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.05);
}

.avatar-img {
  width: 100%;
  height: 100%;
  border-radius: 50%;
  object-fit: cover;
}

.user-details {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.user-name {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 12.5px;
  font-weight: 700;
  color: #0f172a;
  min-width: 0;
}

.name-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.user-org {
  display: flex;
  align-items: center;
  gap: 3px;
  font-size: 10.5px;
  color: #64748b;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.user-org i {
  font-size: 11px;
  flex-shrink: 0;
}

.user-org span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.user-menu-btn {
  background: transparent;
  border: none;
  color: #64748b;
  font-size: 16px;
  padding: 4px;
  border-radius: 6px;
  cursor: pointer;
  transition: all 0.15s ease;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.user-menu-btn:hover {
  background: #f1f5f9;
  color: #0f172a;
}

/* ── Popover Sub-menu ────────────────────────────────────────── */
.user-menu-popover {
  position: absolute;
  bottom: calc(100% + 8px);
  right: 0;
  width: 140px;
  background: #ffffff;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  box-shadow: 0 10px 25px -5px rgba(15, 23, 42, 0.15), 0 8px 10px -6px rgba(15, 23, 42, 0.05);
  padding: 5px;
  z-index: 100;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.popover-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 8px 10px;
  border: none;
  background: transparent;
  border-radius: 6px;
  font-size: 12.5px;
  font-weight: 550;
  color: #334155;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}

.popover-item i {
  font-size: 15px;
}

.popover-item:hover {
  background: #f8fafc;
  color: #0f172a;
}

.popover-item.text-red {
  color: #dc2626;
}

.popover-item.text-red:hover {
  background: #fef2f2;
  color: #b91c1c;
}

.popover-divider {
  height: 1px;
  background-color: #f1f5f9;
  margin: 3px 0;
}

.popover-fade-enter-active,
.popover-fade-leave-active {
  transition: opacity 0.15s ease, transform 0.15s ease;
}

.popover-fade-enter-from,
.popover-fade-leave-to {
  opacity: 0;
  transform: translateY(6px);
}

/* ── Bottom section ───────────────────────────────────────── */
.sidebar-bottom {
  padding: 12px 14px 18px;
  border-top: 1px solid rgba(226, 232, 240, 0.85);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sidebar-status {
  padding: 10px 12px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.82);
  border: 1px solid rgba(148, 163, 184, 0.15);
  color: #334155;
  transition: background-color 0.2s ease, border-color 0.2s ease;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.6);
}

.sidebar-status.is-error {
  border-color: rgba(239, 68, 68, 0.2);
  background: rgba(254, 242, 242, 0.65);
}

.sidebar-status.is-checking {
  border-color: rgba(245, 158, 11, 0.2);
  background: rgba(254, 243, 199, 0.65);
}

.sidebar-status-main {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  font-weight: 700;
  color: #1e293b;
}

.sidebar-status-main i {
  font-size: 14px;
  color: var(--color-primary, #ff4f00);
}

.sidebar-status.is-error .sidebar-status-main i {
  color: #ef4444;
}

.sidebar-status.is-checking .sidebar-status-main i {
  color: #d97706;
  animation: sidebar-status-spin 1.5s linear infinite;
  will-change: transform;
}

.sidebar-status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #10b981;
  position: relative;
  flex-shrink: 0;
}

.sidebar-status-dot::after {
  content: '';
  position: absolute;
  inset: -3px;
  border-radius: 50%;
  border: 1.5px solid #10b981;
  opacity: 0;
  animation: status-ping 2s cubic-bezier(0, 0, 0.2, 1) infinite;
  will-change: transform, opacity;
}

.sidebar-status.is-error .sidebar-status-dot {
  background: #ef4444;
}

.sidebar-status.is-error .sidebar-status-dot::after {
  border-color: #ef4444;
}

.sidebar-status.is-checking .sidebar-status-dot {
  background: #f59e0b;
}

.sidebar-status.is-checking .sidebar-status-dot::after {
  border-color: #f59e0b;
}

@keyframes status-ping {
  0% { transform: scale(1); opacity: 0.8; }
  100% { transform: scale(2.2); opacity: 0; }
}

.sidebar-status-meta {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 8px;
  font-size: 10.5px;
  line-height: 1.4;
  color: #64748b;
  font-weight: 550;
}

.sidebar-status-meta span {
  display: flex;
  align-items: center;
  gap: 5px;
}

.sidebar-status-meta span i {
  font-size: 12px;
  color: #94a3b8;
}

.settings-item {
  margin: 0;
}

@keyframes sidebar-status-spin {
  to { transform: rotate(360deg); }
}

@media (prefers-reduced-motion: reduce) {
  .nav-item,
  .nav-icon,
  .nav-icon i,
  .nav-label,
  .nav-caret,
  .nav-children-shell {
    transition: none;
  }

  .sidebar-status-main i,
  .sidebar-status-dot::after {
    animation: none;
  }
}
</style>
