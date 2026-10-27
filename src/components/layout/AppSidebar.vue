<script setup lang="ts">
/**
 * 左侧导航栏（样式与交互见 specs/002-inventory/prototypes/Sidebar-v2.html）。
 * 分组可折叠、可收成 64px 窄栏（Ctrl+B）、顶部快速过滤菜单；选中项左侧蓝条在菜单间滑动。
 * 窄栏与分组折叠状态记在 localStorage，重启后保持。
 * Ctrl+K 归标题栏的命令面板，这里的过滤框不抢这个快捷键。
 */
import { ref, reactive, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { getApiHealthStatus, type ApiHealthStatus } from '../../services/api'
import { getAuthUser, isSystemAdmin as checkIsAdmin } from '../../services/authSession'
import { logout } from '../../services/authService'
import { getTodoTasks } from '../../services/todoService'
import LockScreenOverlay from './LockScreenOverlay.vue'
import ProfileDialog from '../user/ProfileDialog.vue'
import { SETTINGS_NAV, visibleNavSections, type NavSection } from '../../config/navigation'
import { getLegacyStatus } from '../../services/legacyService'
import { usePermissions } from '../../composables/usePermissions'
// 和窗口图标、安装包图标同一个源文件（electron/main.ts 与 electron-builder.json5
// 都指向它），换图标只需替换 build/icon.ico 一处
import appIconUrl from '../../../build/icon.ico'

const COLLAPSED_KEY = 'sidebar.collapsed'
const FOLDED_KEY = 'sidebar.foldedSections'

const router = useRouter()
const route = useRoute()
const apiOnline = ref<boolean | null>(null)
const apiChecking = ref(false)
const apiHealth = ref<ApiHealthStatus | null>(null)
let apiHealthTimer: number | null = null
let todoTimer: number | null = null
const appVersion = __APP_VERSION__

const currentUser = ref(getAuthUser())
const isAdmin = computed(() => checkIsAdmin())

function handleUserUpdate() {
  currentUser.value = getAuthUser()
}

const showUserMenu = ref(false)
/** 状态行点开的「在线用户」名单 */
const showOnlineUsers = ref(false)
const isLocked = ref(false)
/** 「个人信息」弹窗：改自己的显示名称、头像、密码 */
const showProfile = ref(false)

// 分组与页面定义在 config/navigation.ts，标题栏路径也用同一份
// 「历史数据 → 老系统单据」只在本门店有 lk361 历史库时显示（渝北店）
const hasLegacy = ref(false)
getLegacyStatus().then(status => { hasLegacy.value = status.available }).catch(() => {})
// 进货管理等页面按业务权限显示
const { permissions } = usePermissions()
const sections = computed<NavSection[]>(() => visibleNavSections(isAdmin.value, hasLegacy.value, permissions.value))
const settingsLabel = SETTINGS_NAV.items[0].label

function matches(itemPath: string) {
  return route.path === itemPath || route.path.startsWith(itemPath + '/')
}

// ── 窄栏 ──
const collapsed = ref(localStorage.getItem(COLLAPSED_KEY) === '1')

function toggleCollapsed() {
  collapsed.value = !collapsed.value
  localStorage.setItem(COLLAPSED_KEY, collapsed.value ? '1' : '0')
  tooltip.visible = false
  showUserMenu.value = false
  // 等宽度过渡走完再量蓝条位置
  window.setTimeout(updateIndicator, 270)
}

// ── 分组折叠 ──
function readFolded(): Set<string> {
  try {
    const saved = JSON.parse(localStorage.getItem(FOLDED_KEY) || '[]')
    return new Set(Array.isArray(saved) ? saved : [])
  } catch {
    return new Set()
  }
}
const folded = ref<Set<string>>(readFolded())

// 过滤时、窄栏时都全部展开，不然搜到的项会藏在折叠的分组里
function isFolded(title: string) {
  return !searchQuery.value.trim() && !collapsed.value && folded.value.has(title)
}

function hasActive(section: NavSection) {
  return section.items.some(item => matches(item.path))
}

function toggleSection(title: string) {
  const next = new Set(folded.value)
  if (next.has(title)) next.delete(title)
  else next.add(title)
  folded.value = next
  localStorage.setItem(FOLDED_KEY, JSON.stringify([...next]))
  window.setTimeout(updateIndicator, 250)
}

// ── 快速过滤 ──
const searchQuery = ref('')
const searchInputRef = ref<HTMLInputElement | null>(null)

const filteredSections = computed<NavSection[]>(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return sections.value
  return sections.value
    .map(section => ({
      ...section,
      items: section.items.filter(item => item.label.toLowerCase().includes(q) || item.path.toLowerCase().includes(q)),
    }))
    .filter(section => section.items.length > 0)
})

function clearSearch() {
  searchQuery.value = ''
  searchInputRef.value?.blur()
}

// ── 选中项滑动蓝条 ──
const navRef = ref<HTMLElement | null>(null)
const indicator = reactive({ top: 0, visible: false, moving: false, instant: false })
let indicatorTimer: number | null = null

function updateIndicator() {
  const nav = navRef.value
  if (!nav) return
  const btn = nav.querySelector<HTMLElement>('.sb-item.is-active')
  if (!btn || btn.closest('.sb-section.is-folded')) {
    indicator.visible = false
    return
  }
  const navRect = nav.getBoundingClientRect()
  const btnRect = btn.getBoundingClientRect()
  // 从隐藏到出现（首次加载、展开分组）直接落位，不从顶上滑下来
  const appearing = !indicator.visible
  indicator.instant = appearing
  indicator.top = Math.round(btnRect.top - navRect.top + nav.scrollTop + (btnRect.height - 16) / 2)
  indicator.visible = true
  indicator.moving = !appearing
  if (appearing) requestAnimationFrame(() => requestAnimationFrame(() => { indicator.instant = false }))
  if (indicatorTimer) window.clearTimeout(indicatorTimer)
  indicatorTimer = window.setTimeout(() => { indicator.moving = false }, 240)
}

watch(() => route.path, () => nextTick(updateIndicator))
watch(filteredSections, () => nextTick(updateIndicator))

// ── 窄栏悬浮提示 ──
const tooltip = reactive({ text: '', top: 0, visible: false })

function showTooltip(e: MouseEvent, label: string) {
  if (!collapsed.value) return
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
  tooltip.text = label
  tooltip.top = Math.round(rect.top + (rect.height - 28) / 2)
  tooltip.visible = true
}

function hideTooltip() {
  tooltip.visible = false
}

// ── 待办角标：未完成的任务数 ──
const openTodoCount = ref(0)

async function refreshTodoCount() {
  try {
    const tasks = await getTodoTasks()
    openTodoCount.value = tasks.filter(task => task.status !== 'DONE').length
  } catch {
    // 取不到就不显示角标，不打扰
    openTodoCount.value = 0
  }
}

function badgeFor(path: string) {
  if (path !== '/todo' || openTodoCount.value <= 0) return ''
  return openTodoCount.value > 99 ? '99+' : String(openTodoCount.value)
}

// 从待办页切走时任务可能刚改过，顺手刷新
watch(() => route.path, (_path, oldPath) => {
  if (oldPath === '/todo' || oldPath?.startsWith('/todo/')) void refreshTodoCount()
})

// ── 状态栏 ──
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

// 同一账号在几台电脑上登录只算一个；自己排第一
const onlineUsers = computed(() => {
  const list = apiOnline.value === true ? apiHealth.value?.onlineUsers ?? [] : []
  const selfId = currentUser.value?.id
  return [...list].sort((a, b) => {
    if (a.userId === selfId) return -1
    if (b.userId === selfId) return 1
    return a.displayName.localeCompare(b.displayName, 'zh-CN')
  })
})

function toggleOnlineUsers() {
  showOnlineUsers.value = !showOnlineUsers.value
  showUserMenu.value = false
  tooltip.visible = false
  if (showOnlineUsers.value) void refreshApiHealth()
}

async function refreshApiHealth() {
  apiChecking.value = true
  try {
    const health = await getApiHealthStatus()
    apiHealth.value = health
    apiOnline.value = health.status === 'ok'
  } catch {
    apiHealth.value = null
    apiOnline.value = false
  } finally {
    apiChecking.value = false
  }
}

// ── 账户菜单 ──
function toggleUserMenu() {
  showUserMenu.value = !showUserMenu.value
  showOnlineUsers.value = false
}

function handleProfile() {
  showUserMenu.value = false
  showProfile.value = true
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
  showOnlineUsers.value = false
}

function handleKeydown(e: KeyboardEvent) {
  if (isLocked.value) return
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'b') {
    e.preventDefault()
    toggleCollapsed()
  }
}

onMounted(() => {
  refreshApiHealth()
  refreshTodoCount()
  apiHealthTimer = window.setInterval(refreshApiHealth, 15_000)
  todoTimer = window.setInterval(refreshTodoCount, 60_000)
  window.addEventListener('click', closeUserMenu)
  window.addEventListener('keydown', handleKeydown)
  window.addEventListener('auth:user-updated', handleUserUpdate)
  nextTick(updateIndicator)
  // 字体晚到会让行高微调，加载完再对一次蓝条
  document.fonts?.ready.then(updateIndicator)
})

onBeforeUnmount(() => {
  if (apiHealthTimer) window.clearInterval(apiHealthTimer)
  if (todoTimer) window.clearInterval(todoTimer)
  if (indicatorTimer) window.clearTimeout(indicatorTimer)
  apiHealthTimer = null
  todoTimer = null
  window.removeEventListener('click', closeUserMenu)
  window.removeEventListener('keydown', handleKeydown)
  window.removeEventListener('auth:user-updated', handleUserUpdate)
})
</script>

<template>
  <aside class="sidebar" :class="{ 'is-collapsed': collapsed }">
    <!-- Header: Brand + 收起按钮 -->
    <div class="sb-header">
      <div class="sb-brand" title="返回首页" @click="router.push('/analytics')">
        <div class="sb-brand-logo">
          <img :src="appIconUrl" class="sb-brand-logo-img" alt="AIO DataCenter" draggable="false" />
        </div>
        <div class="sb-brand-text">
          <span class="sb-brand-title">AIO DataCenter</span>
          <span class="sb-brand-sub">进销存与数据中心</span>
        </div>
      </div>
      <button
        type="button"
        class="sb-collapse-btn"
        :title="collapsed ? '展开导航栏 (Ctrl+B)' : '收起导航栏 (Ctrl+B)'"
        @click="toggleCollapsed"
      >
        <FluentIcon name="panel-left" :size="16" />
      </button>
    </div>

    <!-- 快速过滤 -->
    <div class="sb-search">
      <div class="sb-search-box">
        <FluentIcon name="search" :size="13" class="sb-search-icon" />
        <input
          ref="searchInputRef"
          v-model="searchQuery"
          type="text"
          class="sb-search-input"
          placeholder="快速查找菜单…"
          autocomplete="off"
          @keydown.esc="clearSearch"
        />
      </div>
    </div>

    <!-- Navigation by Sections -->
    <nav ref="navRef" class="sb-nav" aria-label="侧边栏主导航">
      <div
        class="sb-indicator"
        :class="{ 'is-visible': indicator.visible, 'is-moving': indicator.moving, 'is-instant': indicator.instant }"
        :style="{ transform: `translateY(${indicator.top}px)` }"
      />

      <div
        v-for="section in filteredSections"
        :key="section.title"
        class="sb-section"
        :class="{ 'is-folded': isFolded(section.title), 'has-active': hasActive(section) }"
      >
        <button type="button" class="sb-section-header" @click="toggleSection(section.title)">
          <span class="sb-section-title">{{ section.title }}</span>
          <span class="sb-section-right">
            <span class="sb-section-dot" title="当前页面在此分组内" />
            <FluentIcon name="chevron-down" :size="12" class="sb-section-arrow" />
          </span>
        </button>

        <div class="sb-section-wrap">
          <div class="sb-section-items">
            <button
              v-for="item in section.items"
              :key="item.path"
              type="button"
              class="sb-item"
              :class="{ 'is-active': matches(item.path), 'has-badge': !!badgeFor(item.path) }"
              @click="router.push(item.path)"
              @mouseenter="showTooltip($event, item.label)"
              @mouseleave="hideTooltip"
            >
              <FluentIcon
                :name="item.icon"
                :filled="matches(item.path)"
                :size="17"
                class="sb-item-icon"
              />
              <span class="sb-item-label">{{ item.label }}</span>
              <span v-if="badgeFor(item.path)" class="sb-badge">{{ badgeFor(item.path) }}</span>
            </button>
          </div>
        </div>
      </div>

      <div v-if="!filteredSections.length" class="sb-empty">未找到匹配的菜单</div>
    </nav>

    <!-- Footer -->
    <div class="sb-footer">
      <!-- Settings -->
      <button
        type="button"
        class="sb-item sb-settings"
        :class="{ 'is-active': route.path === '/settings' }"
        @click="router.push('/settings')"
        @mouseenter="showTooltip($event, settingsLabel)"
        @mouseleave="hideTooltip"
      >
        <FluentIcon name="settings" :filled="route.path === '/settings'" :size="17" class="sb-item-icon" />
        <span class="sb-item-label">{{ settingsLabel }}</span>
      </button>

      <!-- User Row -->
      <div v-if="currentUser" class="sb-user-row" title="账户操作" @click.stop="toggleUserMenu">
        <div class="sb-avatar">
          <img v-if="currentUser?.avatar" :src="currentUser.avatar" class="sb-avatar-img" alt="头像" />
          <FluentIcon v-else name="person" filled :size="14" />
        </div>
        <div class="sb-user-info">
          <span class="sb-user-name" :title="currentUser.displayName">{{ currentUser.displayName }}</span>
          <span class="sb-user-role">{{ currentUser.isSystemAdmin ? '管理员' : '操作员' }}</span>
        </div>
        <span class="sb-user-trigger">
          <FluentIcon name="more-horizontal" :size="16" />
        </span>

        <!-- User Popover -->
        <transition name="sb-pop">
          <div v-if="showUserMenu" class="sb-popover" @click.stop>
            <button type="button" class="sb-popover-item" @click="handleProfile">
              <FluentIcon name="person-settings" :size="15" />
              <span>个人信息</span>
            </button>
            <button type="button" class="sb-popover-item" @click="handleLockScreen">
              <FluentIcon name="lock" :size="15" />
              <span>锁定屏幕</span>
            </button>
            <div class="sb-popover-sep" />
            <button type="button" class="sb-popover-item is-danger" @click="handleLogout">
              <FluentIcon name="logout" :size="15" />
              <span>退出登录</span>
            </button>
          </div>
        </transition>
      </div>

      <!-- Status -->
      <div
        class="sb-status"
        :class="{ 'is-open': showOnlineUsers }"
        :title="`${systemStatus.text} · ${lanClientLabel} · v${appVersion}（点击查看在线用户）`"
        @click.stop="toggleOnlineUsers"
      >
        <span class="sb-status-dot" :class="`is-${systemStatus.tone}`" />
        <span class="sb-status-text">{{ systemStatus.text }}</span>
        <span class="sb-status-sep">·</span>
        <span class="sb-status-detail">{{ lanClientLabel }}</span>
        <span class="sb-status-version">v{{ appVersion }}</span>

        <!-- 在线用户名单 -->
        <transition name="sb-pop">
          <div v-if="showOnlineUsers" class="sb-popover sb-online" @click.stop>
            <div class="sb-online-head">
              <span class="sb-online-title">在线用户</span>
              <span class="sb-online-count">{{ onlineUsers.length }}人</span>
            </div>
            <div v-if="onlineUsers.length" class="sb-online-list">
              <div v-for="user in onlineUsers" :key="user.userId" class="sb-online-item">
                <span class="sb-online-avatar">{{ user.displayName.slice(0, 1) }}</span>
                <span class="sb-online-name" :title="`${user.displayName}（${user.username}）`">{{ user.displayName }}</span>
                <span v-if="user.userId === currentUser?.id" class="sb-online-self">我</span>
                <span v-else class="sb-online-username">{{ user.username }}</span>
              </div>
            </div>
            <div v-else class="sb-online-empty">
              {{ apiOnline === false ? '未连接服务器' : '暂无在线用户' }}
            </div>
            <div class="sb-popover-sep" />
            <div class="sb-online-foot">{{ lanClientLabel }} · 30秒内有操作算在线</div>
          </div>
        </transition>
      </div>
    </div>

    <!-- 窄栏悬浮提示 -->
    <div class="sb-tooltip" :class="{ 'is-visible': tooltip.visible }" :style="{ top: `${tooltip.top}px` }">
      {{ tooltip.text }}
    </div>

    <!-- Lock Screen Overlay -->
    <LockScreenOverlay v-if="isLocked" @unlock="isLocked = false" />

    <ProfileDialog :visible="showProfile" @close="showProfile = false" />
  </aside>
</template>

<style scoped>
/*
 * 颜色全部取 --fui-* token，暗色由 token 自己切换，这里不再单写一套暗色。
 * 类名统一 sb- 前缀：style.css / app-layout.css 里有全局的 .nav-item、.section-title 等旧规则，
 * 同名会漏进来。.sidebar 本身同样有全局规则，下面逐项覆盖。
 */
.sidebar {
  width: 216px;
  min-width: 216px;
  height: 100vh;
  padding: 0;
  background: var(--fui-neutral-bg-1);
  border-right: 1px solid var(--fui-stroke-2);
  display: flex;
  flex-direction: column;
  user-select: none;
  flex-shrink: 0;
  position: relative;
  /* 窄栏时账户菜单和悬浮提示要伸出侧栏，不能裁切；滚动交给 .sb-nav。
     不设 z-index：设了会形成层叠上下文，里面的锁屏层就盖不住右侧页面了 */
  overflow: visible;
  transition: width 260ms cubic-bezier(0.22, 1, 0.36, 1), min-width 260ms cubic-bezier(0.22, 1, 0.36, 1);
}

.sidebar.is-collapsed {
  width: 64px;
  min-width: 64px;
}

/* ── Header ── */
.sb-header {
  padding: 12px 10px 8px 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.sb-brand {
  display: flex;
  align-items: center;
  gap: 10px;
  cursor: pointer;
  min-width: 0;
  flex: 1;
  padding: 2px;
  border-radius: var(--fui-radius-lg);
}
.sb-brand:hover .sb-brand-title {
  color: var(--fui-brand);
}
.sb-brand:hover .sb-brand-logo-img {
  transform: scale(1.07) rotate(-2deg);
}
.sb-brand:active .sb-brand-logo-img {
  transform: scale(0.96);
}

/* 图标自带配色，不垫底色；圆角裁切留着，方形图也能收边 */
.sb-brand-logo {
  width: 30px;
  height: 30px;
  border-radius: var(--fui-radius-lg);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  overflow: hidden;
}

.sb-brand-logo-img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  -webkit-user-drag: none;
  transition: transform 220ms cubic-bezier(0.34, 1.56, 0.64, 1);
}

.sb-brand-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.sb-brand-title {
  font-size: var(--fui-fs-md);
  font-weight: 600;
  line-height: 18px;
  color: var(--fui-text-1);
  letter-spacing: -0.3px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: color 180ms ease;
}

.sb-brand-sub {
  font-size: var(--fui-fs-xs);
  line-height: 14px;
  color: var(--fui-text-3);
  white-space: nowrap;
}

.sb-collapse-btn {
  width: 26px;
  height: 26px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-3);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition: background 150ms ease, color 150ms ease, transform 220ms cubic-bezier(0.22, 1, 0.36, 1);
}
.sb-collapse-btn:hover {
  background: var(--fui-neutral-bg-3);
  color: var(--fui-text-1);
}

.sidebar.is-collapsed .sb-header {
  justify-content: center;
  padding: 12px 6px 8px;
}
.sidebar.is-collapsed .sb-brand {
  display: none;
}
.sidebar.is-collapsed .sb-collapse-btn {
  transform: rotate(180deg);
}

/* ── 快速过滤 ── */
.sb-search {
  padding: 0 10px 6px;
}
.sidebar.is-collapsed .sb-search {
  display: none;
}

.sb-search-box {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 8px;
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-3);
  border: 1px solid transparent;
  transition: background 160ms ease, border-color 160ms ease, box-shadow 160ms ease;
}
.sb-search-box:focus-within {
  background: var(--fui-neutral-bg-1);
  border-color: var(--fui-brand);
  box-shadow: 0 0 0 2px var(--fui-brand-subtle);
}

.sb-search-icon {
  color: var(--fui-text-3);
}

/* 撑满整个框高：不定高时行盒按 11px 字算，而全局 input::placeholder 是 13px，会被上下裁掉 */
.sb-search-input {
  width: 100%;
  min-width: 0;
  height: 100%;
  padding: 0;
  border: none;
  background: transparent;
  outline: none;
  font-family: inherit;
  font-size: var(--fui-fs-xs);
  line-height: 26px;
  color: var(--fui-text-1);
}
.sb-search-input::placeholder {
  font-size: inherit;
  color: var(--fui-text-3);
}

/* ── Nav Area ── */
.sb-nav {
  position: relative;
  flex: 1;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 2px 8px 12px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  scroll-behavior: smooth;
}

.sb-nav::-webkit-scrollbar {
  width: 3px;
}
.sb-nav::-webkit-scrollbar-thumb {
  background: transparent;
  border-radius: var(--fui-radius-sm);
}
.sb-nav:hover::-webkit-scrollbar-thumb {
  background: var(--fui-stroke-1);
}

/* 选中项左侧蓝条：一根，跟着选中项滑动，移动途中略拉长 */
.sb-indicator {
  position: absolute;
  left: 8px;
  top: 0;
  width: 3px;
  height: 16px;
  background: var(--fui-brand);
  border-radius: 0 var(--fui-radius-sm) var(--fui-radius-sm) 0;
  pointer-events: none;
  z-index: 2;
  opacity: 0;
  transition: transform 280ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease, height 200ms ease;
}
.sb-indicator.is-visible {
  opacity: 1;
}
.sb-indicator.is-moving {
  height: 22px;
}
.sb-indicator.is-instant {
  transition: opacity 180ms ease;
}

/* ── Section ── */
.sb-section {
  display: flex;
  flex-direction: column;
}

.sb-section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 10px 4px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  cursor: pointer;
  font-family: inherit;
  color: var(--fui-text-3);
  transition: color 150ms ease;
}
.sb-section-header:hover {
  color: var(--fui-text-2);
}

.sb-section-title {
  font-size: var(--fui-fs-xs);
  line-height: 16px;
  font-weight: 600;
  letter-spacing: 0.3px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.sb-section-right {
  display: flex;
  align-items: center;
  gap: 4px;
}

/* 分组收起、且当前页在里面时，标题旁亮一颗蓝点 */
.sb-section-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--fui-brand);
  opacity: 0;
  transform: scale(0.5);
  transition: opacity 180ms ease, transform 180ms cubic-bezier(0.34, 1.56, 0.64, 1);
}
.sb-section.is-folded.has-active .sb-section-dot {
  opacity: 1;
  transform: scale(1);
}

.sb-section-arrow {
  opacity: 0;
  transition: transform 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 150ms ease;
}
.sb-section:hover .sb-section-arrow,
.sb-section.is-folded .sb-section-arrow {
  opacity: 0.75;
}
.sb-section.is-folded .sb-section-arrow {
  transform: rotate(-90deg);
}

/* 用 grid 行高 1fr ↔ 0fr 做折叠过渡，不用量高度 */
.sb-section-wrap {
  display: grid;
  grid-template-rows: 1fr;
  opacity: 1;
  transition: grid-template-rows 240ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms ease;
}
.sb-section.is-folded .sb-section-wrap {
  grid-template-rows: 0fr;
  opacity: 0;
}

.sb-section-items {
  overflow: hidden;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

/* 窄栏：分组标题换成一道短分割线 */
.sidebar.is-collapsed .sb-section-header {
  height: 12px;
  padding: 0;
  pointer-events: none;
  justify-content: center;
}
.sidebar.is-collapsed .sb-section-title,
.sidebar.is-collapsed .sb-section-right {
  display: none;
}
.sidebar.is-collapsed .sb-section + .sb-section .sb-section-header::after {
  content: '';
  width: 20px;
  height: 1px;
  background: var(--fui-stroke-2);
}

/* ── Nav Items ── */
.sb-item {
  position: relative;
  height: 34px;
  padding: 0 10px 0 12px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--fui-text-2);
  cursor: pointer;
  font-family: inherit;
  font-size: var(--fui-fs-base);
  line-height: 20px;
  font-weight: 400;
  margin: 0;
  width: 100%;
  text-align: left;
  transition: background-color 160ms ease, color 160ms ease, transform 120ms ease;
}
.sidebar.is-collapsed .sb-item {
  padding: 0;
  justify-content: center;
}

.sb-item:hover {
  background: var(--fui-neutral-bg-3);
  color: var(--fui-text-1);
}
.sb-item:hover .sb-item-icon {
  color: var(--fui-text-1);
  transform: translateX(1.5px);
}
.sidebar.is-collapsed .sb-item:hover .sb-item-icon {
  transform: scale(1.08);
}

.sb-item:active {
  transform: scale(0.985);
}

.sb-item:focus-visible {
  outline: 1px solid var(--fui-stroke-focus-1);
  outline-offset: -1px;
}

.sb-item.is-active {
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
  font-weight: 600;
}
.sb-item.is-active:hover {
  background: var(--fui-brand-subtle-hover);
}
.sb-item.is-active .sb-item-icon {
  color: var(--fui-brand);
  animation: sb-icon-pop 320ms cubic-bezier(0.34, 1.56, 0.64, 1) forwards;
}

@keyframes sb-icon-pop {
  0% { transform: scale(0.82); }
  60% { transform: scale(1.12); }
  100% { transform: scale(1.04); }
}

/* 悬停时未选中项左侧露出半截淡蓝条，预告点下去的位置 */
.sb-item::before {
  content: '';
  position: absolute;
  left: 0;
  top: 50%;
  transform: translateY(-50%) scaleY(0);
  width: 3px;
  height: 14px;
  background: var(--fui-brand);
  border-radius: 0 var(--fui-radius-sm) var(--fui-radius-sm) 0;
  opacity: 0;
  transition: transform 180ms ease, opacity 180ms ease;
}
.sb-item:not(.is-active):hover::before {
  transform: translateY(-50%) scaleY(0.6);
  opacity: 0.32;
}
/* 底部「参数设置」不在滑动蓝条的范围里，自己画满条 */
.sb-settings.is-active::before {
  transform: translateY(-50%) scaleY(1);
  opacity: 1;
  height: 16px;
}

.sb-item-icon {
  color: var(--fui-text-3);
  flex-shrink: 0;
  transition: color 180ms ease, transform 200ms cubic-bezier(0.22, 1, 0.36, 1);
}
/* 齿轮悬停轻转 */
.sb-settings:hover .sb-item-icon {
  transform: rotate(60deg);
}

.sb-item-label {
  flex: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.sidebar.is-collapsed .sb-item-label,
.sidebar.is-collapsed .sb-badge {
  display: none;
}

/* 待办数角标 */
.sb-badge {
  height: 17px;
  min-width: 17px;
  padding: 0 6px;
  border-radius: var(--fui-radius-full);
  background: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 1;
  transition: transform 180ms ease;
}
.sb-item:hover .sb-badge {
  transform: scale(1.06);
}
/* 窄栏时角标收成右上角小红点 */
.sidebar.is-collapsed .sb-item.has-badge::after {
  content: '';
  position: absolute;
  top: 6px;
  right: 14px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--fui-danger-fg);
  box-shadow: 0 0 0 1.5px var(--fui-neutral-bg-1);
}

.sb-empty {
  padding: 20px 12px;
  text-align: center;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
}

/* ── Footer ── */
.sb-footer {
  padding: 6px 8px 8px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  position: relative;
}
.sb-footer::before {
  content: '';
  height: 1px;
  background: var(--fui-stroke-2);
  margin: 0 2px 6px;
  flex-shrink: 0;
}

/* ── User Row ── */
.sb-user-row {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 8px;
  border-radius: var(--fui-radius-md);
  cursor: pointer;
  transition: background 120ms ease;
}
.sb-user-row:hover {
  background: var(--fui-neutral-bg-3);
}
.sidebar.is-collapsed .sb-user-row {
  justify-content: center;
  padding: 4px 0;
}

.sb-avatar {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  overflow: hidden;
}

.sb-avatar-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.sb-user-info {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
}

.sb-user-name {
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  color: var(--fui-text-1);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.sb-user-role {
  font-size: var(--fui-fs-xs);
  line-height: 16px;
  font-weight: 500;
  color: var(--fui-brand);
  background: var(--fui-brand-subtle);
  padding: 0 6px;
  border-radius: var(--fui-radius-md);
  white-space: nowrap;
  flex-shrink: 0;
}

.sb-user-trigger {
  width: 22px;
  height: 22px;
  color: var(--fui-text-3);
  border-radius: var(--fui-radius-md);
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 120ms ease, color 120ms ease;
}
.sb-user-trigger:hover {
  background: var(--fui-neutral-bg-4);
  color: var(--fui-text-1);
}
.sidebar.is-collapsed .sb-user-info,
.sidebar.is-collapsed .sb-user-trigger {
  display: none;
}

/* ── Popover ── */
.sb-popover {
  position: absolute;
  bottom: calc(100% + 6px);
  left: 0;
  right: 0;
  min-width: 148px;
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  box-shadow: var(--fui-shadow-flyout);
  padding: 4px;
  z-index: var(--fui-z-popover);
  display: flex;
  flex-direction: column;
  gap: 2px;
  transform-origin: bottom center;
  cursor: default;
}
.sidebar.is-collapsed .sb-popover {
  left: 56px;
  right: auto;
  bottom: 0;
  width: 148px;
  transform-origin: bottom left;
}

.sb-popover-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border: none;
  background: transparent;
  color: var(--fui-text-1);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  border-radius: var(--fui-radius-md);
  cursor: pointer;
  width: 100%;
  text-align: left;
  transition: background 100ms ease, padding-left 120ms ease;
}
.sb-popover-item:hover {
  background: var(--fui-neutral-bg-3);
  padding-left: 10px;
}
.sb-popover-item.is-danger {
  color: var(--fui-danger-fg);
}
.sb-popover-item.is-danger:hover {
  background: var(--fui-danger-bg);
}

.sb-popover-sep {
  height: 1px;
  background: var(--fui-stroke-subtle);
  margin: 4px 0;
}

/* ── Status Row（点开看在线用户） ── */
.sb-status {
  position: relative;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: var(--fui-radius-md);
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  cursor: pointer;
  transition: background 120ms ease, color 120ms ease;
}
.sb-status:hover,
.sb-status.is-open {
  background: var(--fui-neutral-bg-3);
  color: var(--fui-text-2);
}
.sidebar.is-collapsed .sb-status {
  justify-content: center;
  padding: 4px 0;
}
.sidebar.is-collapsed .sb-status-text,
.sidebar.is-collapsed .sb-status-sep,
.sidebar.is-collapsed .sb-status-detail,
.sidebar.is-collapsed .sb-status-version {
  display: none;
}

.sb-status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
}
.sb-status-dot.is-ready {
  background: var(--fui-success-fg);
  animation: sb-status-pulse 2.4s infinite;
}
.sb-status-dot.is-checking { background: var(--fui-warning-fg); }
.sb-status-dot.is-error { background: var(--fui-danger-fg); }

@keyframes sb-status-pulse {
  0% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--fui-success-fg) 50%, transparent); }
  70% { box-shadow: 0 0 0 5px color-mix(in srgb, var(--fui-success-fg) 0%, transparent); }
  100% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--fui-success-fg) 0%, transparent); }
}

.sb-status-sep {
  color: var(--fui-stroke-1);
}

.sb-status-detail {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  flex: 1;
  min-width: 0;
}

.sb-status-version {
  font-family: var(--fui-font-number);
  color: var(--fui-text-disabled);
  margin-left: auto;
  flex-shrink: 0;
}

/* ── 在线用户名单 ── */
.sb-online {
  gap: 0;
  padding: 4px 4px 6px;
}
.sidebar.is-collapsed .sb-online {
  width: 200px;
}

.sb-online-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 8px 6px;
}
.sb-online-title {
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  color: var(--fui-text-1);
}
.sb-online-count {
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.sb-online-list {
  max-height: 240px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.sb-online-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 8px;
  border-radius: var(--fui-radius-md);
}
.sb-online-item:hover {
  background: var(--fui-neutral-bg-3);
}

/* 头像角上一颗绿点表示在线 */
.sb-online-avatar {
  position: relative;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.sb-online-avatar::after {
  content: '';
  position: absolute;
  right: -1px;
  bottom: -1px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--fui-success-fg);
  box-shadow: 0 0 0 1.5px var(--fui-neutral-bg-1);
}

.sb-online-name {
  flex: 1;
  min-width: 0;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-1);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.sb-online-username {
  max-width: 72px;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  flex-shrink: 0;
}

.sb-online-self {
  font-size: var(--fui-fs-xs);
  line-height: 16px;
  font-weight: 500;
  color: var(--fui-brand);
  background: var(--fui-brand-subtle);
  padding: 0 6px;
  border-radius: var(--fui-radius-md);
  flex-shrink: 0;
}

.sb-online-empty {
  padding: 12px 8px;
  text-align: center;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}

.sb-online-foot {
  padding: 2px 8px 0;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

/* ── 窄栏悬浮提示（深底浅字，取文字色 / 底色对调） ── */
.sb-tooltip {
  position: fixed;
  left: 72px;
  top: 0;
  padding: 6px 10px;
  background: var(--fui-text-1);
  color: var(--fui-neutral-bg-1);
  font-size: var(--fui-fs-xs);
  line-height: 16px;
  font-weight: 500;
  border-radius: var(--fui-radius-md);
  box-shadow: var(--fui-shadow-flyout);
  pointer-events: none;
  white-space: nowrap;
  z-index: var(--fui-z-popover);
  opacity: 0;
  visibility: hidden;
  transform: translateX(-4px);
  transition: opacity 140ms ease, transform 140ms ease, visibility 0s linear 140ms;
}
.sb-tooltip.is-visible {
  opacity: 1;
  visibility: visible;
  transform: translateX(0);
  transition: opacity 140ms ease, transform 140ms ease;
}

/* ── Transitions ── */
.sb-pop-enter-active,
.sb-pop-leave-active {
  transition: opacity 150ms ease, transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
}
.sb-pop-enter-from,
.sb-pop-leave-to {
  opacity: 0;
  transform: translateY(6px) scale(0.96);
}

/* 系统开了「减少动态效果」就只保留颜色变化 */
@media (prefers-reduced-motion: reduce) {
  .sidebar,
  .sb-indicator,
  .sb-section-wrap,
  .sb-section-arrow,
  .sb-section-dot,
  .sb-item,
  .sb-item::before,
  .sb-item-icon,
  .sb-brand-logo-img,
  .sb-collapse-btn,
  .sb-pop-enter-active,
  .sb-pop-leave-active {
    transition: none;
  }
  .sb-item.is-active .sb-item-icon,
  .sb-status-dot.is-ready {
    animation: none;
  }
  .sb-item:hover .sb-item-icon,
  .sb-settings:hover .sb-item-icon,
  .sb-brand:hover .sb-brand-logo-img,
  .sb-brand:active .sb-brand-logo-img,
  .sb-item:active {
    transform: none;
  }
}
</style>
