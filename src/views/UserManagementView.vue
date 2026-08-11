<template>
  <div class="user-management-view">
    <div class="header-bar">
      <div class="title-group">
        <h2>用户管理</h2>
        <span class="subtitle">创建、编辑、重置密码及启用/禁用系统用户账号</span>
      </div>
      <button class="primary-btn" @click="openCreateModal">
        <i class="ti ti-plus"></i>
        <span>新建用户</span>
      </button>
    </div>

    <!-- 用户列表卡片 -->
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
            <td class="font-semibold">{{ user.username }}</td>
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
              <button class="action-btn text-blue" title="编辑" @click="openEditModal(user)">
                <i class="ti ti-edit"></i>
                <span>编辑</span>
              </button>
              <button class="action-btn text-amber" title="重置密码" @click="openResetPasswordModal(user)">
                <i class="ti ti-key"></i>
                <span>重置密码</span>
              </button>
              <button
                class="action-btn"
                :class="user.isActive ? 'text-red' : 'text-green'"
                :title="user.isActive ? '禁用账号' : '启用账号'"
                :disabled="currentUser?.id === user.id"
                @click="toggleUserStatus(user)"
              >
                <i :class="user.isActive ? 'ti ti-user-x' : 'ti ti-user-check'"></i>
                <span>{{ user.isActive ? '禁用' : '启用' }}</span>
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- 新建 / 编辑用户 Dialog -->
    <div v-if="showUserModal" class="modal-backdrop">
      <div class="modal-box">
        <div class="modal-header">
          <h3>{{ editingUserId ? '编辑用户' : '新建用户' }}</h3>
          <button class="close-btn" @click="closeUserModal">×</button>
        </div>
        <form @submit.prevent="saveUser" class="modal-body">
          <div class="form-group">
            <label for="modal-username">用户名</label>
            <input
              id="modal-username"
              v-model="userForm.username"
              type="text"
              placeholder="请输入登录用户名"
              required
              :disabled="Boolean(editingUserId)"
              class="input-field"
            />
          </div>

          <div class="form-group">
            <label for="modal-displayName">显示名称</label>
            <input
              id="modal-displayName"
              v-model="userForm.displayName"
              type="text"
              placeholder="例如：张三"
              required
              class="input-field"
            />
          </div>

          <div v-if="!editingUserId" class="form-group">
            <label for="modal-password">初始密码</label>
            <input
              id="modal-password"
              v-model="userForm.password"
              type="password"
              placeholder="至少 8 位密码"
              required
              class="input-field"
            />
          </div>

          <div class="form-group">
            <label class="checkbox-label">
              <input v-model="userForm.isSystemAdmin" type="checkbox" />
              <span>授予系统管理员权限</span>
            </label>
          </div>

          <div v-if="modalError" class="error-banner">
            <span>{{ modalError }}</span>
          </div>

          <div class="modal-footer">
            <button type="button" class="cancel-btn" @click="closeUserModal">取消</button>
            <button type="submit" class="submit-btn" :disabled="saving">
              <span>{{ saving ? '保存中...' : '保存' }}</span>
            </button>
          </div>
        </form>
      </div>
    </div>

    <!-- 重置密码 Dialog -->
    <div v-if="showResetPasswordModal" class="modal-backdrop">
      <div class="modal-box">
        <div class="modal-header">
          <h3>重置用户密码</h3>
          <button class="close-btn" @click="closeResetPasswordModal">×</button>
        </div>
        <form @submit.prevent="saveResetPassword" class="modal-body">
          <p class="target-user-info">
            正在重置用户 <strong>{{ targetUser?.displayName }} ({{ targetUser?.username }})</strong> 的密码
          </p>

          <div class="form-group">
            <label for="reset-new-password">新密码 (至少 8 位)</label>
            <input
              id="reset-new-password"
              v-model="resetPasswordForm.newPassword"
              type="password"
              placeholder="请输入新密码"
              required
              class="input-field"
            />
          </div>

          <div class="form-group">
            <label for="reset-confirm-password">确认新密码</label>
            <input
              id="reset-confirm-password"
              v-model="resetPasswordForm.confirmPassword"
              type="password"
              placeholder="请再次输入新密码"
              required
              class="input-field"
            />
          </div>

          <div v-if="resetError" class="error-banner">
            <span>{{ resetError }}</span>
          </div>

          <div class="modal-footer">
            <button type="button" class="cancel-btn" @click="closeResetPasswordModal">取消</button>
            <button type="submit" class="submit-btn" :disabled="saving">
              <span>{{ saving ? '提交中...' : '重置密码' }}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, onMounted, computed } from 'vue'
import {
  getUsers,
  createUser,
  updateUser,
  setUserStatus,
  resetUserPassword,
} from '../services/authService'
import { getAuthUser } from '../services/authSession'
import type { User } from '../../backend/models'

const users = ref<User[]>([])
const loading = ref(false)
const saving = ref(false)
const currentUser = computed(() => getAuthUser())

// User Modal State
const showUserModal = ref(false)
const editingUserId = ref<number | null>(null)
const modalError = ref('')
const userForm = reactive({
  username: '',
  displayName: '',
  password: '',
  isSystemAdmin: false,
})

// Reset Password Modal State
const showResetPasswordModal = ref(false)
const targetUser = ref<User | null>(null)
const resetError = ref('')
const resetPasswordForm = reactive({
  newPassword: '',
  confirmPassword: '',
})

async function fetchUsers() {
  loading.value = true
  try {
    users.value = await getUsers()
  } catch (err: any) {
    console.error('获取用户列表失败:', err)
  } finally {
    loading.value = false
  }
}

function openCreateModal() {
  editingUserId.value = null
  userForm.username = ''
  userForm.displayName = ''
  userForm.password = ''
  userForm.isSystemAdmin = false
  modalError.value = ''
  showUserModal.value = true
}

function openEditModal(user: User) {
  editingUserId.value = user.id
  userForm.username = user.username
  userForm.displayName = user.displayName
  userForm.password = ''
  userForm.isSystemAdmin = user.isSystemAdmin
  modalError.value = ''
  showUserModal.value = true
}

function closeUserModal() {
  showUserModal.value = false
}

async function saveUser() {
  if (!userForm.displayName.trim()) {
    modalError.value = '请输入显示名称'
    return
  }
  if (!editingUserId.value && (!userForm.password || userForm.password.length < 8)) {
    modalError.value = '初始密码至少为 8 位'
    return
  }

  saving.value = true
  modalError.value = ''

  try {
    if (editingUserId.value) {
      await updateUser(editingUserId.value, {
        displayName: userForm.displayName.trim(),
        isSystemAdmin: userForm.isSystemAdmin,
      })
    } else {
      await createUser({
        username: userForm.username.trim(),
        displayName: userForm.displayName.trim(),
        password: userForm.password,
        isSystemAdmin: userForm.isSystemAdmin,
      })
    }
    closeUserModal()
    await fetchUsers()
  } catch (err: any) {
    modalError.value = err?.message || '保存失败'
  } finally {
    saving.value = false
  }
}

function openResetPasswordModal(user: User) {
  targetUser.value = user
  resetPasswordForm.newPassword = ''
  resetPasswordForm.confirmPassword = ''
  resetError.value = ''
  showResetPasswordModal.value = true
}

function closeResetPasswordModal() {
  showResetPasswordModal.value = false
}

async function saveResetPassword() {
  if (!targetUser.value) return
  if (!resetPasswordForm.newPassword || resetPasswordForm.newPassword.length < 8) {
    resetError.value = '新密码至少为 8 位'
    return
  }
  if (resetPasswordForm.newPassword !== resetPasswordForm.confirmPassword) {
    resetError.value = '两次输入的密码不一致'
    return
  }

  saving.value = true
  resetError.value = ''

  try {
    await resetUserPassword(targetUser.value.id, resetPasswordForm.newPassword)
    closeResetPasswordModal()
    alert(`已成功重置 ${targetUser.value.displayName} 的密码`)
  } catch (err: any) {
    resetError.value = err?.message || '重置密码失败'
  } finally {
    saving.value = false
  }
}

async function toggleUserStatus(user: User) {
  const action = user.isActive ? '禁用' : '启用'
  if (!confirm(`确定要${action}用户 "${user.displayName}" 吗？`)) return

  try {
    await setUserStatus(user.id, !user.isActive)
    await fetchUsers()
  } catch (err: any) {
    alert(err?.message || `${action}失败`)
  }
}

onMounted(() => {
  fetchUsers()
})
</script>

<style scoped>
.user-management-view {
  padding: 24px;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.header-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.title-group h2 {
  margin: 0 0 4px;
  font-size: 22px;
  color: #0f172a;
}

.subtitle {
  font-size: 13px;
  color: #64748b;
}

.primary-btn {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 9px 16px;
  background: #2563eb;
  color: #ffffff;
  border: none;
  border-radius: 8px;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.2s ease;
}

.primary-btn:hover {
  background: #1d4ed8;
}

.content-card {
  background: #ffffff;
  border-radius: 12px;
  border: 1px solid #e2e8f0;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.05);
  overflow: hidden;
}

.loading-state, .empty-state {
  padding: 40px;
  text-align: center;
  color: #64748b;
}

.user-table {
  width: 100%;
  border-collapse: collapse;
  text-align: left;
  font-size: 14px;
}

.user-table th, .user-table td {
  padding: 14px 16px;
  border-bottom: 1px solid #f1f5f9;
}

.user-table th {
  background-color: #f8fafc;
  color: #475569;
  font-weight: 600;
}

.font-semibold {
  font-weight: 600;
}

.role-tag {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 12px;
  background-color: #f1f5f9;
  color: #475569;
}

.role-tag.admin {
  background-color: #dbeafe;
  color: #1e40af;
  font-weight: 600;
}

.status-tag {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 12px;
}

.status-tag.active {
  background-color: #dcfce7;
  color: #15803d;
}

.status-tag.disabled {
  background-color: #fee2e2;
  color: #b91c1c;
}

.time-col {
  color: #64748b;
  font-size: 13px;
}

.actions-col {
  text-align: right;
}

.action-btn {
  background: transparent;
  border: none;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: 8px;
  padding: 4px 6px;
  border-radius: 4px;
  transition: background 0.15s ease;
}

.action-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.text-blue { color: #2563eb; }
.text-blue:hover { background: #eff6ff; }
.text-amber { color: #d97706; }
.text-amber:hover { background: #fffbe6; }
.text-red { color: #dc2626; }
.text-red:hover { background: #fef2f2; }
.text-green { color: #16a34a; }
.text-green:hover { background: #f0fdf4; }

/* Modal styles */
.modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(15, 23, 42, 0.4);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
}

.modal-box {
  background: #ffffff;
  border-radius: 12px;
  width: 100%;
  max-width: 440px;
  box-shadow: 0 20px 25px -5px rgba(0, 0, 0, 0.1);
  overflow: hidden;
}

.modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 20px;
  border-bottom: 1px solid #e2e8f0;
}

.modal-header h3 {
  margin: 0;
  font-size: 18px;
  color: #0f172a;
}

.close-btn {
  background: transparent;
  border: none;
  font-size: 20px;
  color: #64748b;
  cursor: pointer;
}

.modal-body {
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.form-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.form-group label {
  font-size: 13px;
  font-weight: 600;
  color: #334155;
}

.checkbox-label {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
}

.input-field {
  padding: 10px 12px;
  border: 1px solid #cbd5e1;
  border-radius: 6px;
  font-size: 14px;
}

.target-user-info {
  margin: 0;
  font-size: 14px;
  color: #475569;
}

.error-banner {
  padding: 8px 12px;
  background-color: #fef2f2;
  border: 1px solid #fecaca;
  border-radius: 6px;
  color: #991b1b;
  font-size: 13px;
}

.modal-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
  margin-top: 8px;
}

.cancel-btn {
  padding: 8px 14px;
  background: #f1f5f9;
  color: #475569;
  border: none;
  border-radius: 6px;
  cursor: pointer;
}

.submit-btn {
  padding: 8px 16px;
  background: #2563eb;
  color: #ffffff;
  border: none;
  border-radius: 6px;
  cursor: pointer;
}
</style>
