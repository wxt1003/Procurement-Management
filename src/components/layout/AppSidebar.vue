<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { useRouter, useRoute } from 'vue-router'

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

const navEntries: NavEntry[] = [
  { kind: 'leaf', item: { path: '/purchase', label: '进货记录', icon: 'ti-clipboard-list' } },
  { kind: 'leaf', item: { path: '/account', label: '每日流水', icon: 'ti-table' } },
  { kind: 'group', group: {
      label: '欠款管理', icon: 'ti-receipt',
      children: [
        { path: '/debt/ledger',   label: '地址账本', icon: 'ti-book' },
        { path: '/debt/customer', label: '客户档案', icon: 'ti-users' },
      ],
  }},
  { kind: 'group', group: {
      label: '基础数据', icon: 'ti-database',
      children: [
        { path: '/supplier', label: '供货商管理', icon: 'ti-building-store' },
        { path: '/goods',    label: '商品管理',   icon: 'ti-box' },
      ],
  }},
  { kind: 'leaf', item: { path: '/log', label: '操作日志', icon: 'ti-file-description' } },
]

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

// Auto-open the active group on route change
watch(() => route.path, () => {
  for (const e of navEntries) {
    if (e.kind === 'group' && isGroupActive(e.group)) {
      openGroups.value[e.group.label] = true
    }
  }
}, { immediate: true })
</script>

<template>
  <div class="sidebar">
    <!-- Logo -->
    <div class="sidebar-logo">
      <div class="logo-icon"><i class="ti ti-package"></i></div>
      <span class="logo-text">OneSystem v1.0</span>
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
            :class="{ 'nav-group-active': isGroupActive(entry.group) }"
            @click="toggleGroup(entry.group.label)"
          >
            <div class="nav-icon"><i :class="['ti', entry.group.icon]"></i></div>
            <span class="nav-label">{{ entry.group.label }}</span>
            <i
              class="ti ti-chevron-down nav-caret"
              :class="{ 'is-open': isOpen(entry.group) }"
            ></i>
          </div>
          <Transition name="slide">
            <div v-show="isOpen(entry.group)" class="nav-children">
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
          </Transition>
        </template>
      </template>
    </nav>

    <!-- Bottom -->
    <div class="sidebar-bottom">
      <div class="nav-item" :class="{ active: route.path === '/settings' }" @click="router.push('/settings')">
        <div class="nav-icon"><i class="ti ti-settings"></i></div>
        <span class="nav-label">系统设置</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.sidebar {
  width: 220px;
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  overflow: hidden;
  background: linear-gradient(180deg, #0f1b2d 0%, #162544 100%);
  border-right: 1px solid rgba(255,255,255,.06);
  padding: 0;
}

/* ── Logo ─────────────────────────────────────────────────── */
.sidebar-logo {
  padding: 20px 18px 16px;
  display: flex;
  align-items: center;
  gap: 12px;
}
.logo-icon {
  width: 36px; height: 36px;
  background: linear-gradient(135deg, #3b82f6 0%, #1d4ed8 100%);
  border-radius: 10px;
  display: flex; align-items: center; justify-content: center;
  color: #fff; font-size: 18px; flex-shrink: 0;
  box-shadow: 0 2px 8px rgba(59,130,246,.35);
}
.logo-text {
  font-size: 16px; font-weight: 700; color: #fff;
  letter-spacing: .02em;
}

/* ── Nav container ────────────────────────────────────────── */
.sidebar-nav {
  flex: 1;
  overflow-y: auto;
  padding: 8px 10px;
}
.sidebar-nav::-webkit-scrollbar { width: 4px; }
.sidebar-nav::-webkit-scrollbar-thumb { background: rgba(255,255,255,.12); border-radius: 2px; }

/* ── Section headers ──────────────────────────────────────── */
.nav-section {
  padding: 18px 10px 6px;
  font-size: 10px;
  color: #8a9bb8;
  text-transform: uppercase;
  letter-spacing: .1em;
  font-weight: 600;
}

/* ── Nav items ────────────────────────────────────────────── */
.nav-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 12px;
  margin: 2px 0;
  cursor: pointer;
  border-radius: 8px;
  transition: all .15s ease;
  position: relative;
}
.nav-item:hover {
  background: rgba(255,255,255,.07);
}
.nav-item.active {
  background: rgba(59,130,246,.18);
}
.nav-item.active::before {
  content: '';
  position: absolute;
  left: 0;
  top: 50%;
  transform: translateY(-50%);
  width: 3px;
  height: 18px;
  background: #3b82f6;
  border-radius: 0 3px 3px 0;
}

.nav-icon {
  width: 28px; height: 28px;
  display: flex; align-items: center; justify-content: center;
  border-radius: 6px;
  flex-shrink: 0;
  transition: background .15s ease;
}
.nav-item:hover .nav-icon {
  background: rgba(255,255,255,.06);
}
.nav-item.active .nav-icon {
  background: rgba(59,130,246,.2);
}
.nav-icon i {
  font-size: 16px;
  color: rgba(180,195,220,.8);
  transition: color .15s ease;
}
.nav-item:hover .nav-icon i {
  color: rgba(220,230,245,.95);
}
.nav-item.active .nav-icon i {
  color: #60a5fa;
}

.nav-label {
  font-size: 13px;
  color: #c8d4e8;
  font-weight: 500;
  transition: color .15s ease;
  white-space: nowrap;
}
.nav-item:hover .nav-label {
  color: #ffffff;
}
.nav-item.active .nav-label {
  color: #ffffff;
  font-weight: 600;
}

/* ── Group head ───────────────────────────────────────────── */
.nav-group-head { user-select: none; }
.nav-group-head.nav-group-active .nav-label { color: rgba(220,230,245,.95); }
.nav-caret {
  font-size: 12px;
  color: rgba(148,163,194,.5);
  margin-left: auto;
  transition: transform .2s ease, color .15s ease;
}
.nav-caret.is-open { transform: rotate(180deg); }
.nav-group-head:hover .nav-caret { color: rgba(200,210,230,.8); }

/* ── Children ─────────────────────────────────────────────── */
.nav-children {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding-left: 12px;
  margin-bottom: 4px;
  overflow: hidden;
}
.nav-child {
  padding: 7px 12px;
}
.nav-child .nav-icon {
  width: 24px; height: 24px;
}
.nav-child .nav-icon i {
  font-size: 14px;
}
.nav-child .nav-label {
  font-size: 12px;
}

/* ── Slide transition ─────────────────────────────────────── */
.slide-enter-active,
.slide-leave-active {
  transition: all .2s ease;
  max-height: 200px;
}
.slide-enter-from,
.slide-leave-to {
  opacity: 0;
  max-height: 0;
}

/* ── Bottom section ───────────────────────────────────────── */
.sidebar-bottom {
  padding: 8px 10px 14px;
  border-top: 1px solid rgba(255,255,255,.06);
}
</style>
