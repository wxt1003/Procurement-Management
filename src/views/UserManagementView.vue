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
import type { User } from '../../backend/models'

const users = ref<User[]>([])
const loading = ref(false)
const currentUser = computed(() => getAuthUser())
const appToast = useAppToast()
const { confirmDanger } = useConfirmDialog()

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
    <header class="fui-user-header">
      <div class="fui-header-info">
        <h1 class="fui-header-title">用户管理</h1>
        <p class="fui-header-subtitle">创建、编辑、重置密码及启用/禁用系统用户账号</p>
      </div>

      <div class="fui-header-actions">
        <Button class="fui-btn-primary" @click="openCreateModal">
          <FluentIcon name="add" :size="14" />
          <span>新建用户</span>
        </Button>
      </div>
    </header>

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
              <th class="col-org">所属组织</th>
              <th class="col-role center">身份角色</th>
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
              <td class="col-org">{{ user.organizationName || '默认组织' }}</td>
              <td class="col-role center">
                <span class="role-pill" :class="{ admin: user.isSystemAdmin }">
                  <FluentIcon v-if="user.isSystemAdmin" name="shield" :size="12" />
                  <span>{{ user.isSystemAdmin ? '系统管理员' : '普通用户' }}</span>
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
</template>

<style scoped>
/* ═══════════════════════════════════════════════════════════════
   Microsoft Fluent 2 Design System — Clean Lightweight Workspace
   ═══════════════════════════════════════════════════════════════ */

.fui-user-workspace {
  --fui-brand: #0F6CBD;
  --fui-brand-hover: #115EA3;
  --fui-brand-pressed: #0C3B5E;
  --fui-brand-subtle: #EBF3FC;
  --fui-brand-border: #B4D6FA;

  --fui-neutral-bg-1: #FFFFFF;
  --fui-neutral-bg-2: #FAFAFA;
  --fui-neutral-bg-3: #F5F5F5;
  --fui-neutral-bg-4: #F0F0F0;
  --fui-neutral-bg-5: #EBEBEB;
  --fui-neutral-hover: rgba(0, 0, 0, .035);
  --fui-neutral-pressed: rgba(0, 0, 0, .06);

  --fui-text-1: #242424;
  --fui-text-2: #424242;
  --fui-text-3: #616161;
  --fui-text-disabled: #A6A6A6;

  --fui-stroke-1: #D1D1D1;
  --fui-stroke-2: #E5E5E5;
  --fui-stroke-subtle: #F0F0F0;

  --fui-success-bg: #DFF6DD;
  --fui-success-fg: #0E700E;
  --fui-success-stroke: #B1E5AF;

  --fui-warning-bg: #FFF4CE;
  --fui-warning-fg: #835B00;
  --fui-warning-stroke: #FFE17B;

  --fui-danger-bg: #FDF3F4;
  --fui-danger-fg: #BC1010;
  --fui-danger-stroke: #F8B6BC;

  --fui-info-bg: #EFF6FC;
  --fui-info-fg: #0F6CBD;
  --fui-info-stroke: #B8D9F8;

  /* Clean feather-light elevation */
  --fui-shadow-subtle: 0 1px 3px rgba(0, 0, 0, 0.04), 0 0 1px rgba(0, 0, 0, 0.04);

  --fui-radius-sm: 4px;
  --fui-radius-md: 6px;
  --fui-radius-lg: 8px;
  --fui-radius-circular: 9999px;

  --fui-font-base: var(--font-ui, "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
  --fui-font-number: var(--font-ui, "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif);

  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 20px 24px 32px;
  overflow-y: auto;
  background: var(--fui-neutral-bg-3);
  color: var(--fui-text-2);
  font-family: var(--fui-font-base);
  -webkit-font-smoothing: antialiased;
}

:global(.dark) .fui-user-workspace,
:global([data-theme="dark"]) .fui-user-workspace {
  --fui-brand: #479EF5;
  --fui-brand-hover: #62ABF5;
  --fui-brand-pressed: #2886DE;
  --fui-brand-subtle: #0E2942;
  --fui-brand-border: #1E4976;

  --fui-neutral-bg-1: #242424;
  --fui-neutral-bg-2: #1F1F1F;
  --fui-neutral-bg-3: #141414;
  --fui-neutral-bg-4: #0C0C0C;
  --fui-neutral-bg-5: #2E2E2E;
  --fui-neutral-hover: rgba(255, 255, 255, .05);
  --fui-neutral-pressed: rgba(255, 255, 255, .08);

  --fui-text-1: #FFFFFF;
  --fui-text-2: #D6D6D6;
  --fui-text-3: #ADADAD;
  --fui-text-disabled: #5C5C5C;

  --fui-stroke-1: #525252;
  --fui-stroke-2: #383838;
  --fui-stroke-subtle: #292929;

  --fui-success-bg: #0B2912;
  --fui-success-fg: #54B054;
  --fui-success-stroke: #1B5E28;

  --fui-warning-bg: #2B2004;
  --fui-warning-fg: #FCE183;
  --fui-warning-stroke: #6B531D;

  --fui-danger-bg: #381316;
  --fui-danger-fg: #F8727E;
  --fui-danger-stroke: #782229;

  --fui-info-bg: #0A243D;
  --fui-info-fg: #6EB3F7;
  --fui-info-stroke: #164877;
}

/* ── 1. Page Header ── */
.fui-user-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-shrink: 0;
}

.fui-header-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.fui-header-title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: var(--fui-text-1);
  line-height: 1.3;
}

.fui-header-subtitle {
  margin: 0;
  font-size: 12px;
  color: var(--fui-text-3);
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
  font-size: 12px;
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
  font-size: 13px;
  text-align: center;
}

.fui-table-state.empty strong {
  color: var(--fui-text-1);
  font-size: 14px;
  margin-top: 4px;
}

.fui-table-state.empty small {
  color: var(--fui-text-3);
  font-size: 12px;
}

/* ── 3. Data Table ── */
.fui-user-table {
  width: 100%;
  border-collapse: collapse;
  text-align: left;
  font-size: 13px;
  min-width: 860px;
}

.fui-user-table th {
  height: 38px;
  padding: 0 14px;
  background-color: var(--fui-neutral-bg-2);
  color: var(--fui-text-2);
  font-weight: 600;
  font-size: 12px;
  border-bottom: 1px solid var(--fui-stroke-2);
  white-space: nowrap;
}

.fui-user-table td {
  padding: 11px 14px;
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
.col-status { width: 100px; }
.col-time { width: 160px; }
.col-actions { width: 220px; }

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
  font-size: 12px;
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
  font-size: 11px;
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
  font-size: 11px;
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
  font-size: 12px;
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
  font-size: 12px !important;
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
</style>
