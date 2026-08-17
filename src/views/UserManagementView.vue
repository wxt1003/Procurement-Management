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
  <div class="user-management-view">
    <div class="header-bar">
      <div class="title-group">
        <h2>用户管理</h2>
        <span class="subtitle">创建、编辑、重置密码及启用/禁用系统用户账号</span>
      </div>
      <Button icon="ti ti-plus" label="新建用户" @click="openCreateModal" />
    </div>

    <div class="content-card">
      <div v-if="loading" class="loading-state">
        <span class="spinner"></span>
        <span>加载用户列表中...</span>
      </div>

      <div v-else-if="users.length === 0" class="empty-state">
        <span>暂无用户数据</span>
      </div>

      <table v-else class="user-table">
        <thead>
          <tr>
            <th>ID</th>
            <th>用户名</th>
            <th>显示名称</th>
            <th>所属组织</th>
            <th>身份角色</th>
            <th>账号状态</th>
            <th>最后登录时间</th>
            <th class="actions-col">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="user in users" :key="user.id">
            <td>{{ user.id }}</td>
            <td>
              <div class="user-name-cell">
                <div class="table-user-avatar">
                  <img v-if="user.avatar" :src="user.avatar" class="table-avatar-img" alt="头像" />
                  <i v-else class="ti ti-user"></i>
                </div>
                <span class="font-semibold">{{ user.username }}</span>
              </div>
            </td>
            <td>{{ user.displayName }}</td>
            <td>{{ user.organizationName || '默认组织' }}</td>
            <td>
              <span class="role-tag" :class="{ admin: user.isSystemAdmin }">
                {{ user.isSystemAdmin ? '系统管理员' : '普通用户' }}
              </span>
            </td>
            <td>
              <span class="status-tag" :class="{ active: user.isActive, disabled: !user.isActive }">
                {{ user.isActive ? '已启用' : '已禁用' }}
              </span>
            </td>
            <td class="time-col">{{ user.lastLoginAt || '从未登录' }}</td>
            <td class="actions-col">
              <Button text size="small" icon="ti ti-edit" label="编辑"
                class="action-btn-blue" @click="openEditModal(user)" />
              <Button text size="small" icon="ti ti-key" label="重置密码"
                class="action-btn-amber" @click="openResetPasswordModal(user)" />
              <Button text size="small"
                :icon="user.isActive ? 'ti ti-user-x' : 'ti ti-user-check'"
                :label="user.isActive ? '禁用' : '启用'"
                :class="user.isActive ? 'action-btn-red' : 'action-btn-green'"
                :disabled="currentUser?.id === user.id"
                @click="toggleUserStatus(user)"
              />
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>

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
.user-management-view {
  padding: 24px;
  display: flex;
  flex-direction: column;
  gap: 20px;
  background: var(--color-canvas, #f8f6f0);
  min-height: 100%;
}

.header-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.title-group h2 {
  margin: 0 0 4px;
  font-size: 20px;
  font-weight: 600;
  color: var(--color-ink, #201515);
}

.subtitle {
  font-size: 12px;
  color: var(--color-body-mid, #525252);
}

.content-card {
  background: #fff;
  border-radius: var(--radius-lg, 10px);
  border: 1px solid var(--color-mute, #d8d3c5);
  box-shadow: var(--shadow-card, 0 1px 3px rgba(32, 21, 21, .06));
  overflow: hidden;
}

.loading-state, .empty-state {
  padding: 40px;
  text-align: center;
  color: var(--color-body-mid, #525252);
  font-size: 13px;
}

.user-table {
  width: 100%;
  border-collapse: collapse;
  text-align: left;
  font-size: 13px;
}

.user-table th, .user-table td {
  padding: 12px 14px;
  border-bottom: 1px solid var(--color-border-subtle, #eae5d9);
}

.user-table th {
  background-color: var(--color-canvas-soft, #f4efe9);
  color: var(--color-body-mid, #525252);
  font-weight: 600;
  font-size: 12px;
  border-bottom: 1px solid var(--color-mute, #d8d3c5);
}

.user-table tbody tr:last-child td {
  border-bottom: none;
}

.font-semibold { font-weight: 600; color: var(--color-ink, #201515); }

.user-name-cell {
  display: flex;
  align-items: center;
  gap: 8px;
}

.table-user-avatar {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: var(--color-primary-soft, #fff3ec);
  color: var(--color-primary, #ff4f00);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  flex-shrink: 0;
  overflow: hidden;
}

.table-avatar-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  border-radius: 50%;
}

.role-tag {
  display: inline-block;
  padding: 2px 8px;
  border-radius: var(--radius-pill, 9999px);
  font-size: 12px;
  background-color: var(--color-canvas-soft, #f4efe9);
  color: var(--color-body-mid, #525252);
  font-weight: 600;
}

.role-tag.admin {
  background-color: var(--color-primary-soft, #fff3ec);
  color: var(--color-primary, #ff4f00);
}

.status-tag {
  display: inline-block;
  padding: 2px 8px;
  border-radius: var(--radius-pill, 9999px);
  font-size: 12px;
  font-weight: 600;
}

.status-tag.active { background-color: var(--status-success-bg); color: var(--status-success-text); }
.status-tag.disabled { background-color: var(--status-danger-bg); color: var(--status-danger-text); }

.time-col { color: var(--color-body-mid, #525252); font-size: 12px; font-family: var(--font-mono); font-variant-numeric: tabular-nums; }

.actions-col { text-align: right; white-space: nowrap; }

/* Colour tinting for PrimeVue text buttons */
.action-btn-blue :deep(.p-button-label) { color: var(--status-info-solid, #2563eb); }
.action-btn-blue :deep(.p-button-icon)  { color: var(--status-info-solid, #2563eb); }
.action-btn-blue:hover { background: var(--status-info-bg) !important; }

.action-btn-amber :deep(.p-button-label) { color: var(--status-warning-solid, #d97706); }
.action-btn-amber :deep(.p-button-icon)  { color: var(--status-warning-solid, #d97706); }
.action-btn-amber:hover { background: var(--status-warning-bg) !important; }

.action-btn-red :deep(.p-button-label) { color: var(--status-danger-solid, #dc2626); }
.action-btn-red :deep(.p-button-icon)  { color: var(--status-danger-solid, #dc2626); }
.action-btn-red:hover { background: var(--status-danger-bg) !important; }

.action-btn-green :deep(.p-button-label) { color: var(--status-success-solid, #16a34a); }
.action-btn-green :deep(.p-button-icon)  { color: var(--status-success-solid, #16a34a); }
.action-btn-green:hover { background: var(--status-success-bg) !important; }

.spinner {
  display: inline-block;
  width: 16px; height: 16px;
  border: 2px solid rgba(0,0,0,.15);
  border-top-color: var(--color-primary, #ff4f00);
  border-radius: 50%;
  animation: spin .8s linear infinite;
  vertical-align: middle;
  margin-right: 6px;
}

@keyframes spin { to { transform: rotate(360deg); } }
</style>
