<script setup lang="ts">
import { ref, onMounted, computed } from 'vue'
import Button from 'primevue/button'
import {
  getUsers,
  createUser,
  updateUser,
  setUserStatus,
  resetUserPassword,
} from '../services/authService'
import { getAuthUser, setAuthUser } from '../services/authSession'
import { useAppToast } from '../composables/useAppToast'
import { useConfirmDialog } from '../composables/useConfirmDialog'
import UserFormModal from '../components/user/UserFormModal.vue'
import ResetPasswordModal from '../components/user/ResetPasswordModal.vue'
import UserPermissionsModal from '../components/user/UserPermissionsModal.vue'
import WarehouseManageModal from '../components/user/WarehouseManageModal.vue'
import { getPermissionDefinitions, getUserPermissions } from '../services/stockService'
import type { PermissionDefinition, PermissionKey } from '../types'
import type { User } from '../../backend/models'

const users = ref<User[]>([])
const loading = ref(false)
const currentUser = computed(() => getAuthUser())
const appToast = useAppToast()
const { confirmDanger } = useConfirmDialog()
/** 仓库管理：顶栏当前门店的仓库（每个门店一个库，2026-10-05） */
const showWarehouseModal = ref(false)

// ── 进销存业务权限 ──────────────────────────────────────────────────────
const permissionDefs = ref<PermissionDefinition[]>([])
const permissionsByUser = ref<Record<number, PermissionKey[]>>({})
const showPermissionsModal = ref(false)
const permissionsTarget = ref<User | null>(null)

const permissionLabels = computed(() => {
  const map: Record<string, string> = {}
  for (const def of permissionDefs.value) map[def.key] = def.label
  return map
})

/**
 * 持「审核采购入库」权限的启用账号数（含管理员）。
 *
 * 2026-09-23 去掉了「提交人不得审核自己」的职责分离，一个人就能走完入库流程，
 * 所以只在一个都没有时才需要提示。
 */
const approverCount = computed(
  () => permissionDefs.value.find(def => def.key === 'stock.inbound.approve')?.holderCount ?? 0,
)

async function fetchPermissions() {
  permissionDefs.value = await getPermissionDefinitions()
  // 账号数是个位数，逐个拉比加一个聚合接口更省事；用户上百了再说
  const entries = await Promise.all(
    users.value
      .filter(user => !user.isSystemAdmin)
      .map(async user => [user.id, await getUserPermissions(user.id)] as const),
  )
  permissionsByUser.value = Object.fromEntries(entries)
}

function openPermissionsModal(user: User) {
  permissionsTarget.value = user
  showPermissionsModal.value = true
}

const showUserModal = ref(false)
const editingUser = ref<User | null>(null)

const isSoleAdminUser = computed(() => {
  if (!editingUser.value || !editingUser.value.isSystemAdmin) return false
  const adminCount = users.value.filter(u => u.isSystemAdmin).length
  return adminCount <= 1
})

const showResetPasswordModal = ref(false)
const targetUser = ref<User | null>(null)

async function fetchUsers() {
  loading.value = true
  try {
    users.value = await getUsers()
    await fetchPermissions()
  } catch (err) {
    appToast.error('获取用户列表失败', err)
  } finally {
    loading.value = false
  }
}

function openCreateModal() {
  editingUser.value = null
  showUserModal.value = true
}

function openEditModal(user: User) {
  editingUser.value = user
  showUserModal.value = true
}

async function saveUser(data: { username: string; displayName: string; avatar: string; organizationId: number; password: string; isSystemAdmin: boolean }) {
  if (editingUser.value && isSoleAdminUser.value && !data.isSystemAdmin) {
    appToast.warn('无法操作', '当前账号为系统唯一管理员，不可取消管理员权限')
    return
  }
  try {
    let savedUser: User
    if (editingUser.value) {
      savedUser = await updateUser(editingUser.value.id, {
        displayName: data.displayName,
        avatar: data.avatar,
        organizationId: data.organizationId,
        isSystemAdmin: data.isSystemAdmin,
      })
      appToast.success('已更新', data.displayName)
    } else {
      savedUser = await createUser({
        username: data.username,
        displayName: data.displayName,
        avatar: data.avatar,
        organizationId: data.organizationId,
        password: data.password,
        isSystemAdmin: data.isSystemAdmin,
      })
      appToast.success('已新建用户', data.displayName)
    }
    if (currentUser.value?.id === savedUser.id) {
      setAuthUser(savedUser)
    }
    showUserModal.value = false
    await fetchUsers()
  } catch (err) {
    appToast.error('保存失败', err)
  }
}

function openResetPasswordModal(user: User) {
  targetUser.value = user
  showResetPasswordModal.value = true
}

async function saveResetPassword(newPassword: string) {
  if (!targetUser.value) return
  try {
    await resetUserPassword(targetUser.value.id, newPassword)
    appToast.success('密码已重置', targetUser.value.displayName)
    showResetPasswordModal.value = false
  } catch (err) {
    appToast.error('重置密码失败', err)
  }
}

function toggleUserStatus(user: User) {
  const action = user.isActive ? '禁用' : '启用'
  confirmDanger({
    header: `${action}账号`,
    message: `确定要${action}用户「${user.displayName}」吗？`,
    acceptLabel: action,
    onAccept: async () => {
      try {
        await setUserStatus(user.id, !user.isActive)
        appToast.success(`已${action}`, user.displayName)
        await fetchUsers()
      } catch (err) {
        appToast.error(`${action}失败`, err)
      }
    },
  })
}

onMounted(() => fetchUsers())
</script>

<template>
  <main class="fui-user-workspace" aria-label="用户管理工作台">
    <!-- ── 1. Page Header ── -->
    <header class="page-bar">
      <div class="page-heading">
        <h1>用户管理</h1>
        <p class="heading-desc">创建、编辑、重置密码及启用/禁用系统用户账号</p>
      </div>

      <div class="stat-chips">
        <div class="stat-chip" title="系统中的用户账号总数">
          <span class="stat-label">用户总数</span>
          <span class="stat-value tnum">{{ users.length }}</span>
          <span class="stat-label">个</span>
        </div>
        <div
          class="stat-chip"
          title="持有「审核采购入库」权限的启用账号数（含管理员）"
        >
          <span class="stat-label">可审核入库</span>
          <span class="stat-value tnum" :class="{ 'is-danger': approverCount === 0 }">{{ approverCount }}</span>
          <span class="stat-label">人</span>
        </div>
      </div>

      <div class="fui-header-actions">
        <Button severity="secondary" outlined title="当前门店的仓库：一个门店对应一个仓库，可以改名" @click="showWarehouseModal = true">
          <FluentIcon name="box" :size="14" />
          <span>仓库管理</span>
        </Button>
        <Button class="fui-btn-primary" @click="openCreateModal">
          <FluentIcon name="add" :size="14" />
          <span>新建用户</span>
        </Button>
      </div>
    </header>

    <!-- 一个审核人都没有时，待入库队列里的货永远入不了库 -->
    <div v-if="!loading && approverCount === 0" class="fui-approver-warning" role="status">
      <FluentIcon name="warning" :size="14" />
      <span>
        当前没有任何启用账号持有「审核采购入库」权限，进货记录会一直停在待入库审核里、无法入库。
        请至少给 1 人授予该权限。
      </span>
    </div>

    <!-- ── 2. Content Card & Data Table ── -->
    <section class="fui-content-card" aria-label="用户列表">
      <div v-if="loading" class="fui-table-state">
        <FluentIcon name="sync" :size="24" class="spin" />
        <span>加载用户列表中...</span>
      </div>

      <div v-else-if="users.length === 0" class="fui-table-state empty">
        <FluentIcon name="person" :size="32" />
        <strong>暂无用户数据</strong>
        <small>点击上方“新建用户”添加第一位账号</small>
      </div>

      <div v-else class="fui-table-wrap">
        <table class="fui-user-table">
          <thead>
            <tr>
              <th class="col-id">ID</th>
              <th class="col-username">用户名</th>
              <th class="col-displayname">显示名称</th>
              <th class="col-org">所属门店</th>
              <th class="col-role center">身份角色</th>
              <th class="col-perms">进销存权限</th>
              <th class="col-status center">账号状态</th>
              <th class="col-time">最后登录时间</th>
              <th class="col-actions right">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="user in users" :key="user.id" class="fui-user-row">
              <td class="col-id tnum">{{ user.id }}</td>
              <td class="col-username">
                <div class="user-name-cell">
                  <div class="user-avatar">
                    <img v-if="user.avatar" :src="user.avatar" class="avatar-img" alt="头像" />
                    <FluentIcon v-else name="person" :size="15" />
                  </div>
                  <span class="user-username-text">{{ user.username }}</span>
                </div>
              </td>
              <td class="col-displayname font-medium">{{ user.displayName }}</td>
              <td class="col-org">{{ user.organizationName || '—' }}</td>
              <td class="col-role center">
                <span class="role-pill" :class="{ admin: user.isSystemAdmin }">
                  <FluentIcon v-if="user.isSystemAdmin" name="shield" :size="12" />
                  <span>{{ user.isSystemAdmin ? '系统管理员' : '普通用户' }}</span>
                </span>
              </td>
              <td class="col-perms">
                <span v-if="user.isSystemAdmin" class="perm-all">全部（管理员）</span>
                <span v-else-if="(permissionsByUser[user.id]?.length ?? 0) === 0" class="perm-none">未授予</span>
                <span v-else class="perm-pills">
                  <span
                    v-for="key in permissionsByUser[user.id]"
                    :key="key"
                    class="perm-pill"
                  >{{ permissionLabels[key] ?? key }}</span>
                </span>
              </td>
              <td class="col-status center">
                <span class="status-pill" :class="{ active: user.isActive, disabled: !user.isActive }">
                  <span class="status-dot"></span>
                  <span>{{ user.isActive ? '已启用' : '已禁用' }}</span>
                </span>
              </td>
              <td class="col-time time-text tnum">{{ user.lastLoginAt || '从未登录' }}</td>
              <td class="col-actions right">
                <div class="fui-row-actions">
                  <Button
                    text
                    size="small"
                    class="fui-action-btn edit"
                    title="编辑用户"
                    @click="openEditModal(user)"
                  >
                    <FluentIcon name="edit" :size="13" />
                    <span>编辑</span>
                  </Button>
                  <Button
                    text
                    size="small"
                    class="fui-action-btn perms"
                    :disabled="user.isSystemAdmin"
                    :title="user.isSystemAdmin ? '管理员天然拥有全部业务权限' : '编辑进销存权限'"
                    @click="openPermissionsModal(user)"
                  >
                    <FluentIcon name="shield" :size="13" />
                    <span>权限</span>
                  </Button>
                  <Button
                    text
                    size="small"
                    class="fui-action-btn reset"
                    title="重置密码"
                    @click="openResetPasswordModal(user)"
                  >
                    <FluentIcon name="key" :size="13" />
                    <span>重置密码</span>
                  </Button>
                  <Button
                    text
                    size="small"
                    class="fui-action-btn toggle"
                    :class="user.isActive ? 'disable' : 'enable'"
                    :disabled="currentUser?.id === user.id"
                    :title="user.isActive ? '禁用账号' : '启用账号'"
                    @click="toggleUserStatus(user)"
                  >
                    <FluentIcon :name="user.isActive ? 'person-delete' : 'person-available'" :size="13" />
                    <span>{{ user.isActive ? '禁用' : '启用' }}</span>
                  </Button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </main>

  <UserFormModal
    :visible="showUserModal"
    :editing="editingUser"
    :is-sole-admin="isSoleAdminUser"
    @save="saveUser"
    @close="showUserModal = false"
  />

  <ResetPasswordModal
    :visible="showResetPasswordModal"
    :target-user="targetUser"
    @save="saveResetPassword"
    @close="showResetPasswordModal = false"
  />

  <UserPermissionsModal
    :visible="showPermissionsModal"
    :target-user="permissionsTarget"
    @saved="fetchUsers"
    @close="showPermissionsModal = false"
  />

  <WarehouseManageModal :visible="showWarehouseModal" @close="showWarehouseModal = false" />
</template>

<style scoped>
/* ═══════════════════════════════════════════════════════════════
   Microsoft Fluent 2 Design System — Clean Lightweight Workspace
   ═══════════════════════════════════════════════════════════════ */

.fui-user-workspace {








  /* Clean feather-light elevation */

  --fui-radius-sm: 4px;
  --fui-radius-md: 6px;


  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 16px;
  /* 画布左右留白 20px：全局惯例，决定了卡片左边缘与首列文字的起点 */
  padding: 0 20px 32px;
  overflow-y: auto;
  background: var(--bg-app, #F8F8F8);
  color: var(--fui-text-2);
  font-family: var(--fui-font-base);
  -webkit-font-smoothing: antialiased;
}


/* ── 1. 顶部通栏标题栏与极简统计条 (对齐其余工作台页面) ── */
/* 通栏：抵消 workspace 的左右内边距，横贯整个右侧内容区，不做成卡片。
   本页内容区自身滚动，故标题栏吸顶。 */
.page-bar {
  min-height: 52px;
  position: sticky;
  top: 0;
  z-index: 5;
  margin: 0 -20px;
  padding: 0 20px;
  background: var(--fui-neutral-bg-1);
  border-bottom: 1px solid var(--fui-stroke-2);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex: 0 0 auto;
}

.page-heading {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
  min-width: 0;
}

.page-heading h1 {
  margin: 0;
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-text-1);
  line-height: 1.25;
  letter-spacing: -0.2px;
  white-space: nowrap;
}

.heading-desc {
  margin: 0;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  line-height: 1.2;
  white-space: nowrap;
}

.stat-chips {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  gap: 16px;
  padding-left: 20px;
  margin-left: 4px;
  border-left: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-2);
  font-size: var(--fui-fs-sm);
  overflow: hidden;
  min-width: 0;
}

.stat-chip {
  display: flex;
  align-items: baseline;
  gap: 4px;
  white-space: nowrap;
}

.stat-label {
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  color: var(--fui-text-3);
  white-space: nowrap;
}

.stat-value {
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-base);
  font-weight: 700;
  color: var(--fui-text-1);
  white-space: nowrap;
}

.stat-divider {
  width: 1px;
  height: 14px;
  background: var(--fui-stroke-1);
  flex-shrink: 0;
}

.fui-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.fui-btn-primary {
  height: 32px;
  padding: 0 14px;
  border-radius: var(--fui-radius-sm);
  background: var(--fui-brand) !important;
  border: 1px solid var(--fui-brand) !important;
  color: #ffffff !important;
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  box-shadow: none !important;
  transition: all 0.12s ease;
}

.fui-btn-primary:hover {
  background: var(--fui-brand-hover) !important;
  border-color: var(--fui-brand-hover) !important;
}

.fui-btn-primary:active {
  background: var(--fui-brand-pressed) !important;
  border-color: var(--fui-brand-pressed) !important;
}

/* ── 2. Content Card ── */
.fui-content-card {
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  box-shadow: var(--fui-shadow-subtle);
  overflow: hidden;
}

.fui-table-wrap {
  width: 100%;
  overflow-x: auto;
}

.fui-table-state {
  padding: 48px 24px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-base);
  text-align: center;
}

.fui-table-state.empty strong {
  color: var(--fui-text-1);
  font-size: var(--fui-fs-md);
  margin-top: 4px;
}

.fui-table-state.empty small {
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
}

/* ── 3. Data Table ── */
.fui-user-table {
  width: 100%;
  border-collapse: collapse;
  text-align: left;
  font-size: var(--fui-fs-base);
  min-width: 860px;
}

/* 横向 12px 对齐全局 DataTable 的 headerCell / bodyCell padding（src/primevue.ts），
   本页是手写 table，不走 PrimeVue，所以要显式跟上，否则首列比其余页面多缩 2px。 */
.fui-user-table th {
  height: 38px;
  padding: 0 12px;
  background-color: var(--fui-neutral-bg-2);
  color: var(--fui-text-2);
  font-weight: 600;
  font-size: var(--fui-fs-sm);
  border-bottom: 1px solid var(--fui-stroke-2);
  white-space: nowrap;
}

.fui-user-table td {
  padding: 11px 12px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  color: var(--fui-text-2);
  vertical-align: middle;
}

.fui-user-row {
  transition: background-color 0.12s ease;
}

.fui-user-row:hover {
  background-color: var(--fui-neutral-hover);
}

.fui-user-table tbody tr:last-child td {
  border-bottom: none;
}

.col-id { width: 50px; }
.col-username { width: 170px; }
.col-displayname { width: 130px; }
.col-org { width: 130px; }
.col-role { width: 120px; }
.col-perms { min-width: 180px; }
.col-status { width: 100px; }
.col-time { width: 160px; }
.col-actions { width: 290px; }

/* ── 进销存权限列 ── */
.perm-pills { display: flex; flex-wrap: wrap; gap: 4px; }

.perm-pill {
  display: inline-flex;
  align-items: center;
  height: 19px;
  padding: 0 7px;
  border-radius: var(--fui-radius-circular, 9999px);
  background: var(--fui-brand-subtle);
  border: 1px solid var(--fui-brand-border);
  color: var(--fui-brand);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  white-space: nowrap;
}

.perm-all,
.perm-none {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}

/* ── 审核人不足警告 ── */
.fui-approver-warning {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-bottom: 12px;
  padding: 9px 14px;
  border: 1px solid var(--fui-warning-stroke);
  border-radius: var(--fui-radius-lg, 8px);
  background: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
  font-size: var(--fui-fs-sm);
  line-height: 1.6;
  flex-shrink: 0;
}

.fui-approver-warning .fluent-icon { flex-shrink: 0; margin-top: 2px; }

.stat-value.is-danger { color: var(--fui-danger-fg); }

.center { text-align: center; }
.right { text-align: right; }

.tnum {
  font-variant-numeric: tabular-nums;
  font-family: var(--fui-font-number);
}

.font-medium {
  font-weight: 500;
  color: var(--fui-text-1);
}

/* User avatar & cell */
.user-name-cell {
  display: flex;
  align-items: center;
  gap: 9px;
}

.user-avatar {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: var(--fui-fs-sm);
  flex-shrink: 0;
  overflow: hidden;
}

.avatar-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  border-radius: 50%;
}

.user-username-text {
  font-weight: 600;
  color: var(--fui-text-1);
}

/* Role pill */
.role-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 22px;
  padding: 0 8px;
  border-radius: var(--fui-radius-circular);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  white-space: nowrap;
  background-color: var(--fui-neutral-bg-4);
  color: var(--fui-text-3);
  border: 1px solid var(--fui-stroke-2);
}

.role-pill.admin {
  background-color: var(--fui-brand-subtle);
  color: var(--fui-brand);
  border-color: var(--fui-brand-border);
}

/* Status pill */
.status-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 22px;
  padding: 0 8px;
  border-radius: var(--fui-radius-circular);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  white-space: nowrap;
  border: 1px solid transparent;
}

.status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  display: inline-block;
  flex-shrink: 0;
}

.status-pill.active {
  background-color: var(--fui-success-bg);
  color: var(--fui-success-fg);
  border-color: var(--fui-success-stroke);
}
.status-pill.active .status-dot {
  background-color: var(--fui-success-fg);
}

.status-pill.disabled {
  background-color: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
  border-color: var(--fui-danger-stroke);
}
.status-pill.disabled .status-dot {
  background-color: var(--fui-danger-fg);
}

.time-text {
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
}

/* Actions */
.fui-row-actions {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 2px;
}

.fui-action-btn {
  height: 26px !important;
  padding: 0 7px !important;
  border-radius: var(--fui-radius-sm) !important;
  font-size: var(--fui-fs-sm) !important;
  font-weight: 500 !important;
  display: inline-flex !important;
  align-items: center !important;
  gap: 4px !important;
  color: var(--fui-text-2) !important;
  background: transparent !important;
  box-shadow: none !important;
  transition: all 0.1s ease !important;
}

.fui-action-btn:hover {
  background: var(--fui-neutral-hover) !important;
  color: var(--fui-text-1) !important;
}

.fui-action-btn.edit:hover {
  background: var(--fui-info-bg) !important;
  color: var(--fui-brand) !important;
}

.fui-action-btn.reset:hover {
  background: var(--fui-warning-bg) !important;
  color: var(--fui-warning-fg) !important;
}

.fui-action-btn.toggle.disable:hover {
  background: var(--fui-danger-bg) !important;
  color: var(--fui-danger-fg) !important;
}

.fui-action-btn.toggle.enable:hover {
  background: var(--fui-success-bg) !important;
  color: var(--fui-success-fg) !important;
}

.fui-action-btn:disabled {
  opacity: 0.45 !important;
  cursor: not-allowed !important;
  background: transparent !important;
  color: var(--fui-text-disabled) !important;
}

/* ── Responsive ── */
@media (max-width: 900px) {
  .stat-chips {
    display: none;
  }
}

@media (max-width: 700px) {
  .fui-user-workspace {
    padding: 0 12px 20px;
  }
  .page-bar {
    margin: 0 -12px;
    padding: 8px 12px;
    flex-direction: column;
    align-items: stretch;
  }
  .heading-desc {
    white-space: normal;
  }
}
</style>
