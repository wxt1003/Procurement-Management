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
  badge?: string
}

interface NavGroup {
  label: string
  icon: string
  children: NavLeaf[]
}

interface NavSection {
  sectionTitle: string
  items: (
    | { kind: 'leaf'; item: NavLeaf }
    | { kind: 'group'; group: NavGroup }
  )[]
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
      sectionTitle: '核心业务',
      items: [
        { kind: 'leaf', item: { path: '/purchase', label: '进货记录', icon: 'receipt' } },
        { kind: 'leaf', item: { path: '/account', label: '每日流水', icon: 'table' } },
        { kind: 'leaf', item: { path: '/todo', label: '待办事项', icon: 'checklist' } },
        { kind: 'leaf', item: { path: '/quote', label: '客户报价', icon: 'pdf' } },
      ],
    },
    {
      sectionTitle: '财务往来',
      items: [
        {
          kind: 'group',
          group: {
            label: '欠款管理',
            icon: 'book',
            children: [
              { path: '/debt/ledger', label: '地址账本', icon: 'book' },
              { path: '/debt/customer', label: '客户档案', icon: 'people' },
            ],
          },
        },
      ],
    },
    {
      sectionTitle: '基础档案',
      items: [
        {
          kind: 'group',
          group: {
            label: '主数据管理',
            icon: 'database',
            children: [
              { path: '/supplier', label: '供货商档案', icon: 'building-store' },
              { path: '/goods', label: '商品资料库', icon: 'package' },
              { path: '/attendance', label: '考勤管理', icon: 'calendar-check' },
            ],
          },
        },
      ],
    },
    {
      sectionTitle: '系统监控',
      items: [
        { kind: 'leaf', item: { path: '/log', label: '操作日志', icon: 'document-text' } },
      ],
    },
  ]

  if (isAdmin.value) {
    const sysSection = list.find(s => s.sectionTitle === '系统监控')
    if (sysSection) {
      sysSection.items.push({
        kind: 'leaf',
        item: { path: '/users', label: '用户权限管理', icon: 'person-settings' },
      })
    }
  }

  return list
})

// Track open state per group label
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

// Auto-open active group
watch(() => route.path, () => {
  for (const s of sections.value) {
    for (const e of s.items) {
      if (e.kind === 'group' && isGroupActive(e.group)) {
        openGroups.value[e.group.label] = true
      }
    }
  }
}, { immediate: true })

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
  <aside class="fb-sidebar">
    <!-- Seamless Integrated Brand Header (No divider line, unified with menu) -->
    <div class="fb-sidebar-brand" @click="router.push('/purchase')">
      <div class="fb-brand-badge">
        <FluentIcon name="layers-intersect" :size="18" :filled="true" />
      </div>
      <div class="fb-brand-info">
        <div class="fb-brand-title-row">
          <span class="fb-brand-title">AIO DataCenter</span>
          <span class="fb-version-badge">v{{ appVersion }}</span>
        </div>
        <span class="fb-brand-sub">全流程数字管理平台</span>
      </div>
    </div>

    <!-- Structured Nav by Sections -->
    <nav class="fb-sidebar-nav" aria-label="侧边栏主导航">
      <div v-for="(section, sIdx) in sections" :key="sIdx" class="fb-nav-section">
        <div class="fb-section-header">
          <span>{{ section.sectionTitle }}</span>
        </div>

        <div class="fb-section-items">
          <template v-for="(entry, eIdx) in section.items" :key="eIdx">
            <!-- Single Leaf Item -->
            <button
              v-if="entry.kind === 'leaf'"
              type="button"
              class="fb-nav-item"
              :class="{ active: matches(entry.item.path) }"
              @click="router.push(entry.item.path)"
            >
              <span class="fb-icon-box">
                <FluentIcon :name="entry.item.icon" :filled="matches(entry.item.path)" :size="18" />
              </span>
              <span class="fb-nav-label">{{ entry.item.label }}</span>
            </button>

            <!-- Collapsible Group -->
            <template v-else>
              <button
                type="button"
                class="fb-nav-item fb-group-head"
                :class="{
                  'group-active': isGroupActive(entry.group),
                  'is-open': isOpen(entry.group),
                }"
                @click="toggleGroup(entry.group.label)"
              >
                <span class="fb-icon-box">
                  <FluentIcon :name="entry.group.icon" :filled="isGroupActive(entry.group)" :size="18" />
                </span>
                <span class="fb-nav-label">{{ entry.group.label }}</span>
                <FluentIcon
                  name="chevron-down"
                  :size="14"
                  class="fb-group-caret"
                  :class="{ 'is-open': isOpen(entry.group) }"
                />
              </button>

              <div
                class="fb-group-children-shell"
                :class="{ 'is-open': isOpen(entry.group) }"
              >
                <div class="fb-group-children">
                  <button
                    v-for="child in entry.group.children"
                    :key="child.path"
                    type="button"
                    class="fb-nav-item fb-nav-child"
                    :class="{ active: matches(child.path) }"
                    @click="router.push(child.path)"
                  >
                    <span class="fb-icon-box sm">
                      <FluentIcon :name="child.icon" :filled="matches(child.path)" :size="16" />
                    </span>
                    <span class="fb-nav-label">{{ child.label }}</span>
                  </button>
                </div>
              </div>
            </template>
          </template>
        </div>
      </div>
    </nav>

    <!-- Bottom Account & Status Card -->
    <div class="fb-sidebar-footer">
      <!-- Settings Direct Action -->
      <button
        type="button"
        class="fb-nav-item fb-settings-btn"
        :class="{ active: route.path === '/settings' }"
        @click="router.push('/settings')"
      >
        <span class="fb-icon-box">
          <FluentIcon name="settings" :filled="route.path === '/settings'" :size="18" />
        </span>
        <span class="fb-nav-label">系统全局设置</span>
      </button>

      <div class="fb-footer-divider"></div>

      <!-- User Profile Card -->
      <div v-if="currentUser" class="fb-user-card" @click.stop>
        <div class="fb-user-avatar">
          <img v-if="currentUser?.avatar" :src="currentUser.avatar" class="avatar-img" alt="头像" />
          <FluentIcon v-else name="person" :size="16" />
        </div>

        <div class="fb-user-info">
          <span class="fb-user-name" :title="currentUser.displayName">{{ currentUser.displayName }}</span>
          <span class="fb-user-role">
            {{ currentUser.isSystemAdmin ? '系统管理员' : '业务操作员' }}
          </span>
        </div>

        <button
          type="button"
          class="fb-user-menu-trigger"
          title="账户设置与操作"
          @click.stop="showUserMenu = !showUserMenu"
        >
          <FluentIcon name="more-vertical" :size="16" />
        </button>

        <!-- User Popover -->
        <transition name="fb-fade">
          <div v-if="showUserMenu" class="fb-user-popover">
            <button type="button" class="fb-popover-item" @click="handleLockScreen">
              <FluentIcon name="lock" :size="16" />
              <span>锁定屏幕</span>
            </button>
            <div class="fb-popover-divider"></div>
            <button type="button" class="fb-popover-item is-danger" @click="handleLogout">
              <FluentIcon name="logout" :size="16" />
              <span>退出登录</span>
            </button>
          </div>
        </transition>
      </div>

      <!-- System Connectivity Line -->
      <div class="fb-sidebar-status">
        <span class="status-dot" :class="`is-${systemStatus.tone}`"></span>
        <span class="status-text">{{ systemStatus.text }}</span>
        <span class="status-detail">· {{ lanClientLabel }}</span>
      </div>
    </div>

    <!-- Lock Screen Overlay -->
    <LockScreenOverlay v-if="isLocked" @unlock="isLocked = false" />
  </aside>
</template>

<style scoped>
.fb-sidebar {
  width: 220px;
  min-width: 220px;
  height: 100vh;
  background-color: #FAFAFA;
  border-right: 1px solid #E5E7EB;
  display: flex;
  flex-direction: column;
  user-select: none;
  flex-shrink: 0;
  overflow: hidden;
}

/* ── Integrated Seamless Brand Header ── */
.fb-sidebar-brand {
  padding: 16px 12px 12px;
  display: flex;
  align-items: center;
  gap: 10px;
  cursor: pointer;
  background: transparent;
  border-bottom: none;
  transition: opacity 120ms ease;
  user-select: none;
}
.fb-sidebar-brand:hover {
  opacity: 0.88;
}

.fb-brand-badge {
  width: 36px;
  height: 36px;
  border-radius: 8px;
  background: linear-gradient(145deg, #262626 0%, #111111 100%);
  color: #FFFFFF;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 18px;
  flex-shrink: 0;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.15);
}

.fb-brand-info {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1;
  gap: 2px;
}

.fb-brand-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
}

.fb-brand-title {
  font-size: 14px;
  font-weight: 600;
  color: #111827;
  letter-spacing: -0.2px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  line-height: 1.2;
}

.fb-version-badge {
  font-size: 9.5px;
  color: #6B7280;
  background: #E5E7EB;
  padding: 1px 4px;
  border-radius: 4px;
  font-family: var(--font-mono, monospace);
  font-weight: 600;
  flex-shrink: 0;
}

.fb-brand-sub {
  font-size: 12px;
  color: #6B7280;
  font-weight: 400;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  line-height: 1.3;
}

/* ── Nav Area ── */
.fb-sidebar-nav {
  flex: 1;
  overflow-y: auto;
  padding: 8px 8px 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.fb-sidebar-nav::-webkit-scrollbar {
  width: 4px;
}
.fb-sidebar-nav::-webkit-scrollbar-thumb {
  background: #E5E7EB;
  border-radius: 4px;
}

.fb-nav-section {
  display: flex;
  flex-direction: column;
}

.fb-section-header {
  font-size: 11px;
  line-height: 16px;
  font-weight: 500;
  color: #868C98;
  letter-spacing: 0;
  text-transform: uppercase;
  padding: 6px 8px 3px;
}

.fb-section-items {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.fb-nav-item {
  position: relative;
  height: 34px;
  padding: 0 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  display: flex;
  align-items: center;
  gap: 8px;
  color: #525866;
  cursor: pointer;
  font-size: 13px;
  line-height: 20px;
  font-weight: 400;
  font-family: inherit;
  transition: all 100ms ease;
  width: 100%;
  text-align: left;
}

.fb-nav-item:hover {
  background-color: #F3F4F6;
  color: #111827;
}

.fb-nav-item.active {
  background-color: #EDEDED;
  color: #111827;
  font-weight: 600;
}

/* Neutral Active Indicator */
.fb-nav-item.active::before {
  content: '';
  position: absolute;
  left: 0;
  top: 5px;
  bottom: 5px;
  width: 3px;
  background-color: #0F172A;
  border-radius: 0 3px 3px 0;
}

.fb-icon-box {
  width: 22px;
  height: 22px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 4px;
  font-size: 14px;
  color: #6B7280;
  flex-shrink: 0;
  transition: color 100ms ease;
}

.fb-icon-box.sm {
  width: 18px;
  height: 18px;
  font-size: 12px;
}

.fb-nav-item:hover .fb-icon-box,
.fb-nav-item.active .fb-icon-box {
  color: #111827;
}

.fb-nav-label {
  flex: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* ── Groups ── */
.fb-group-head {
  user-select: none;
}

.fb-group-caret {
  font-size: 12px;
  color: #9CA3AF;
  margin-left: auto;
  transition: transform 150ms ease;
}
.fb-group-caret.is-open {
  transform: rotate(180deg);
}

.fb-group-children-shell {
  display: grid;
  grid-template-rows: 0fr;
  transition: grid-template-rows 150ms ease;
}
.fb-group-children-shell.is-open {
  grid-template-rows: 1fr;
}

.fb-group-children {
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding-left: 10px;
  margin-left: 11px;
  border-left: 1px solid #E5E7EB;
}

.fb-nav-child {
  height: 30px;
  font-size: 12px;
}

/* ── Footer ── */
.fb-sidebar-footer {
  padding: 8px;
  border-top: 1px solid #E5E7EB;
  background: #FFFFFF;
  display: flex;
  flex-direction: column;
  gap: 6px;
  position: relative;
}

.fb-settings-btn {
  height: 32px;
}

.fb-footer-divider {
  height: 1px;
  background: #E5E7EB;
  margin: 1px 0;
}

.fb-user-card {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 8px;
  border-radius: 6px;
  background: #F9FAFB;
  border: 1px solid #E5E7EB;
}

.fb-user-avatar {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: #E5E7EB;
  color: #4B5563;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  flex-shrink: 0;
  overflow: hidden;
}

.avatar-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.fb-user-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.fb-user-name {
  font-size: 12px;
  font-weight: 600;
  color: #111827;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.fb-user-role {
  font-size: 12px;
  color: #6B7280;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.fb-user-menu-trigger {
  width: 22px;
  height: 22px;
  border: none;
  background: transparent;
  color: #6B7280;
  border-radius: 4px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
}
.fb-user-menu-trigger:hover {
  background: #E5E7EB;
  color: #111827;
}

/* ── Popover ── */
.fb-user-popover {
  position: absolute;
  bottom: calc(100% + 6px);
  right: 8px;
  width: 140px;
  background: #FFFFFF;
  border: 1px solid #E5E7EB;
  border-radius: 6px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);
  padding: 4px;
  z-index: 100;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.fb-popover-item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border: none;
  background: transparent;
  color: #374151;
  font-size: 12px;
  font-family: inherit;
  border-radius: 4px;
  cursor: pointer;
  width: 100%;
  text-align: left;
}
.fb-popover-item:hover {
  background: #F3F4F6;
  color: #111827;
}
.fb-popover-item.is-danger {
  color: #DC2626;
}
.fb-popover-item.is-danger:hover {
  background: #FEF2F2;
  color: #DC2626;
}

.fb-popover-divider {
  height: 1px;
  background: #E5E7EB;
  margin: 2px 0;
}

/* ── Status dot ── */
.fb-sidebar-status {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 2px 4px;
  font-size: 12px;
  color: #6B7280;
}

.status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
}
.status-dot.is-ready { background: #10B981; }
.status-dot.is-checking { background: #F59E0B; }
.status-dot.is-error { background: #EF4444; }

.status-text {
  font-weight: 400;
}
.status-detail {
  color: #9CA3AF;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.fb-fade-enter-active,
.fb-fade-leave-active {
  transition: opacity 120ms ease, transform 120ms ease;
}
.fb-fade-enter-from,
.fb-fade-leave-to {
  opacity: 0;
  transform: translateY(4px);
}
</style>
