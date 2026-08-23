<script setup lang="ts">
import { reactive, watch, ref, computed } from 'vue'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import Password from 'primevue/password'
import Checkbox from 'primevue/checkbox'
import Button from 'primevue/button'
import { getOrganizations, createOrganization } from '../../services/authService'
import type { User, Organization } from '../../../backend/models'

const props = defineProps<{
  visible: boolean
  editing: User | null
  isSoleAdmin?: boolean
}>()

const emit = defineEmits<{
  save: [data: { username: string; displayName: string; avatar: string; organizationId: number; password: string; isSystemAdmin: boolean }]
  close: []
}>()

const isEditing = computed(() => !!props.editing)
const isSoleAdmin = computed(() => Boolean(props.editing && props.editing.isSystemAdmin && props.isSoleAdmin))

const form = reactive({
  username: '',
  displayName: '',
  avatar: '',
  organizationId: 0,
  password: '',
  isSystemAdmin: false,
})

const usernameErr = ref(false)
const displayNameErr = ref(false)
const passwordErr = ref('')
const fileInputRef = ref<HTMLInputElement | null>(null)

const organizations = ref<Organization[]>([])
const loadingOrgs = ref(false)
const showAddOrgInput = ref(false)
const newOrgName = ref('')
const addingOrg = ref(false)

const PRESET_AVATARS = [
  { name: '蓝色商务', svg: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><rect width="100" height="100" rx="50" fill="%232563eb"/><circle cx="50" cy="38" r="18" fill="%23ffffff"/><path d="M22 82c0-15.5 12.5-28 28-28s28 12.5 28 28" fill="%23ffffff"/></svg>' },
  { name: '翡翠绿', svg: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><rect width="100" height="100" rx="50" fill="%23059669"/><circle cx="50" cy="38" r="18" fill="%23ffffff"/><path d="M22 82c0-15.5 12.5-28 28-28s28 12.5 28 28" fill="%23ffffff"/></svg>' },
  { name: '琥珀金', svg: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><rect width="100" height="100" rx="50" fill="%23d97706"/><circle cx="50" cy="38" r="18" fill="%23ffffff"/><path d="M22 82c0-15.5 12.5-28 28-28s28 12.5 28 28" fill="%23ffffff"/></svg>' },
  { name: '紫罗兰', svg: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><rect width="100" height="100" rx="50" fill="%237c3aed"/><circle cx="50" cy="38" r="18" fill="%23ffffff"/><path d="M22 82c0-15.5 12.5-28 28-28s28 12.5 28 28" fill="%23ffffff"/></svg>' },
  { name: '珊瑚红', svg: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><rect width="100" height="100" rx="50" fill="%23dc2626"/><circle cx="50" cy="38" r="18" fill="%23ffffff"/><path d="M22 82c0-15.5 12.5-28 28-28s28 12.5 28 28" fill="%23ffffff"/></svg>' },
  { name: '深邃灰', svg: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><rect width="100" height="100" rx="50" fill="%23475569"/><circle cx="50" cy="38" r="18" fill="%23ffffff"/><path d="M22 82c0-15.5 12.5-28 28-28s28 12.5 28 28" fill="%23ffffff"/></svg>' },
]

async function fetchOrganizations() {
  loadingOrgs.value = true
  try {
    organizations.value = await getOrganizations()
  } catch (err) {
    console.error('获取组织列表失败', err)
  } finally {
    loadingOrgs.value = false
  }
}

async function handleAddOrganization() {
  const name = newOrgName.value.trim()
  if (!name) return
  addingOrg.value = true
  try {
    const created = await createOrganization({ name })
    await fetchOrganizations()
    form.organizationId = created.id
    newOrgName.value = ''
    showAddOrgInput.value = false
  } catch (err) {
    console.error('新建组织失败', err)
  } finally {
    addingOrg.value = false
  }
}

watch(() => props.visible, async (v) => {
  if (!v) return
  showAddOrgInput.value = false
  newOrgName.value = ''
  await fetchOrganizations()
  if (props.editing) {
    form.username = props.editing.username
    form.displayName = props.editing.displayName
    form.avatar = props.editing.avatar || ''
    form.organizationId = props.editing.organizationId || (organizations.value[0]?.id ?? 0)
    form.password = ''
    form.isSystemAdmin = props.editing.isSystemAdmin
  } else {
    form.username = ''
    form.displayName = ''
    form.avatar = ''
    form.organizationId = organizations.value[0]?.id ?? 0
    form.password = ''
    form.isSystemAdmin = false
  }
  usernameErr.value = false
  displayNameErr.value = false
  passwordErr.value = ''
})

function triggerFileInput() {
  fileInputRef.value?.click()
}

function handleFileUpload(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return

  const reader = new FileReader()
  reader.onload = (e) => {
    const img = new Image()
    img.onload = () => {
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')
      const maxDim = 160
      let w = img.width
      let h = img.height
      if (w > h) {
        if (w > maxDim) {
          h = Math.round((h * maxDim) / w)
          w = maxDim
        }
      } else {
        if (h > maxDim) {
          w = Math.round((w * maxDim) / h)
          h = maxDim
        }
      }
      canvas.width = w
      canvas.height = h
      ctx?.drawImage(img, 0, 0, w, h)
      form.avatar = canvas.toDataURL('image/jpeg', 0.85)
    }
    img.src = String(e.target?.result || '')
  }
  reader.readAsDataURL(file)
  input.value = ''
}

function doSave() {
  if (!isEditing.value && !form.username.trim()) { usernameErr.value = true; return }
  if (!form.displayName.trim()) { displayNameErr.value = true; return }
  if (!isEditing.value && (!form.password || form.password.length < 8)) {
    passwordErr.value = '初始密码至少为 8 位'
    return
  }
  emit('save', {
    username: form.username.trim(),
    displayName: form.displayName.trim(),
    avatar: form.avatar,
    organizationId: Number(form.organizationId) || 0,
    password: form.password,
    isSystemAdmin: isSoleAdmin.value ? true : form.isSystemAdmin,
  })
}

function onUpdateVisible(v: boolean) {
  if (!v) emit('close')
}
</script>

<template>
  <Dialog
    :visible="visible"
    @update:visible="onUpdateVisible"
    modal
    :style="{ width: '520px' }"
    :draggable="false"
    :dismissable-mask="true"
    :pt="{
      root: { class: 'entity-dialog' },
      header: { style: 'padding: 16px 20px; border-bottom: 1px solid #e5e7eb;' },
      content: { style: 'padding: 0; background: #f8fafc;' },
      footer: { style: 'padding: 12px 20px; border-top: 1px solid #e5e7eb; background: #fff;' },
    }"
  >
    <template #header>
      <div class="entity-dialog-hd">
        <span class="entity-dialog-hd-icon">
          <FluentIcon :name="isEditing ? 'edit' : 'person-add'" :size="20" />
        </span>
        <div class="entity-dialog-hd-text">
          <span class="entity-dialog-hd-title">{{ isEditing ? '编辑用户' : '新建用户' }}</span>
          <span class="entity-dialog-hd-sub">维护登录账号、头像、所属组织与管理员权限</span>
        </div>
      </div>
    </template>

    <div class="entity-body">
      <section class="entity-section">
        <header class="entity-section-hd">
          <span class="entity-section-title">账号信息</span>
          <span class="entity-section-aside"><span class="sf-req">*</span> 为必填项</span>
        </header>
        <div class="sf-grid">
          <label class="sf-label">用户名 <span class="sf-req">*</span></label>
          <div>
            <InputText
              class="sf-full"
              :class="{ 'p-invalid': usernameErr }"
              v-model="form.username"
              placeholder="请输入登录用户名"
              :disabled="isEditing"
              @input="usernameErr = false"
              autofocus
            />
            <small v-if="usernameErr" class="sf-err-msg">用户名不能为空</small>
          </div>

          <label class="sf-label">显示名称 <span class="sf-req">*</span></label>
          <div>
            <InputText
              class="sf-full"
              :class="{ 'p-invalid': displayNameErr }"
              v-model="form.displayName"
              placeholder="例如：张三"
              @input="displayNameErr = false"
            />
            <small v-if="displayNameErr" class="sf-err-msg">显示名称不能为空</small>
          </div>

          <label class="sf-label">所属组织 <span class="sf-req">*</span></label>
          <div class="org-select-row">
            <template v-if="!showAddOrgInput">
              <select v-model="form.organizationId" class="sf-full org-select-input">
                <option v-for="org in organizations" :key="org.id" :value="org.id">
                  {{ org.name }}
                </option>
              </select>
              <button type="button" class="add-org-btn" title="新增组织" @click="showAddOrgInput = true">
                <FluentIcon name="add" :size="12" /> 新增
              </button>
            </template>
            <template v-else>
              <div class="add-org-inline">
                <InputText
                  v-model="newOrgName"
                  placeholder="输入新组织名称"
                  class="sf-full"
                  @keyup.enter="handleAddOrganization"
                  autofocus
                />
                <button
                  type="button"
                  class="add-org-submit-btn"
                  :disabled="!newOrgName.trim() || addingOrg"
                  @click="handleAddOrganization"
                >
                  确定
                </button>
                <button type="button" class="add-org-cancel-btn" @click="showAddOrgInput = false">
                  取消
                </button>
              </div>
            </template>
          </div>

          <template v-if="!isEditing">
            <label class="sf-label">初始密码 <span class="sf-req">*</span></label>
            <div>
              <Password
                class="sf-full"
                input-class="sf-full"
                :class="{ 'p-invalid': !!passwordErr }"
                v-model="form.password"
                placeholder="至少 8 位密码"
                :feedback="false"
                toggle-mask
                @input="passwordErr = ''"
              />
              <small v-if="passwordErr" class="sf-err-msg">{{ passwordErr }}</small>
            </div>
          </template>
        </div>
      </section>

      <!-- Avatar Management Section -->
      <section class="entity-section">
        <header class="entity-section-hd">
          <span class="entity-section-title">用户头像</span>
          <span class="entity-section-aside">设置本地图片或预设风格</span>
        </header>
        <div class="avatar-manager-wrap">
          <div class="avatar-preview-box">
            <img v-if="form.avatar" :src="form.avatar" class="avatar-preview-img" alt="头像预览" />
            <div v-else class="avatar-preview-placeholder">
              <FluentIcon name="person" :size="28" />
            </div>
          </div>

          <div class="avatar-controls">
            <div class="avatar-btn-row">
              <button type="button" class="avatar-action-btn avatar-upload-btn" @click="triggerFileInput">
                <FluentIcon name="arrow-upload" :size="14" /> 上传头像
              </button>
              <button v-if="form.avatar" type="button" class="avatar-action-btn avatar-clear-btn" @click="form.avatar = ''">
                <FluentIcon name="delete" :size="14" /> 移除
              </button>
              <input ref="fileInputRef" type="file" accept="image/*" style="display:none" @change="handleFileUpload" />
            </div>
            <div class="avatar-presets-label">选择预设头像风格：</div>
            <div class="avatar-presets-grid">
              <button
                v-for="(preset, pIdx) in PRESET_AVATARS"
                :key="pIdx"
                type="button"
                class="preset-avatar-btn"
                :class="{ active: form.avatar === preset.svg }"
                :title="preset.name"
                @click="form.avatar = preset.svg"
              >
                <img :src="preset.svg" :alt="preset.name" />
              </button>
            </div>
          </div>
        </div>
      </section>

      <section class="entity-section">
        <header class="entity-section-hd">
          <span class="entity-section-title">权限设置</span>
        </header>
        <label class="admin-toggle" :class="{ disabled: isSoleAdmin }">
          <Checkbox v-model="form.isSystemAdmin" binary :disabled="isSoleAdmin" />
          <div class="admin-toggle-text">
            <span class="admin-toggle-title">授予系统管理员权限</span>
            <span class="admin-toggle-sub">
              <template v-if="isSoleAdmin">
                <span class="sole-admin-warning"><FluentIcon name="warning" :size="14" /> 当前为系统唯一管理员，不可取消管理员权限</span>
              </template>
              <template v-else>
                管理员可管理用户账号及全部系统设置
              </template>
            </span>
          </div>
        </label>
      </section>
    </div>

    <template #footer>
      <div class="entity-footer">
        <Button label="取消" severity="secondary" outlined size="small" class="sf-foot-btn" @click="emit('close')" />
        <Button size="small" class="sf-foot-btn" @click="doSave">
          <FluentIcon name="save" :size="14" />
          <span>保存</span>
        </Button>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
.entity-dialog-hd { display: flex; align-items: center; gap: 12px; }
.entity-dialog-hd-icon {
  display: inline-flex; align-items: center; justify-content: center;
  width: 36px; height: 36px;
  border-radius: 10px;
  background: linear-gradient(135deg, #3b5998 0%, #2b5797 100%);
  color: #fff; font-size: 20px;
  flex-shrink: 0;
}
.entity-dialog-hd-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.entity-dialog-hd-title { font-size: 16px; font-weight: 600; color: var(--text-primary, #272835); line-height: 24px; }
.entity-dialog-hd-sub { font-size: 12px; color: var(--text-secondary, #525866); line-height: 18px; }
.entity-body { display: flex; flex-direction: column; padding: 16px 20px; gap: 14px; }
.entity-section {
  background: #fff;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  padding: 12px 14px;
  display: flex; flex-direction: column; gap: 10px;
}
.entity-section-hd {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  font-size: 12px;
}
.entity-section-title { font-weight: 600; color: #334155; letter-spacing: .04em; }
.entity-section-aside { font-size: 12px; color: #64748b; }
.sf-grid { display: grid; grid-template-columns: 80px 1fr; gap: 10px; align-items: center; }
.sf-label { font-size: 13px; color: #475569; text-align: right; white-space: nowrap; }
.sf-req { color: #d93025; }
.sf-full { width: 100%; }

:deep(.p-inputtext) {
  height: 32px;
  padding: 0 10px;
  border-radius: 6px;
  font-size: 13px;
}

.sf-err-msg { display: block; margin-top: 2px; color: #d93025; font-size: 12px; }

/* Organization Selector Styles */
.org-select-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.org-select-input {
  height: 32px;
  padding: 0 10px;
  border-radius: 6px;
  border: 1px solid #cbd5e1;
  background: #ffffff;
  font-size: 13px;
  color: #1e293b;
  outline: none;
  transition: border-color 0.15s ease;
}
.org-select-input:focus {
  border-color: #2563eb;
  box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.15);
}
.add-org-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 32px;
  padding: 0 10px;
  border-radius: 6px;
  border: 1px solid #cbd5e1;
  background: #f8fafc;
  color: #2563eb;
  font-size: 12px;
  font-weight: 400;
  cursor: pointer;
  white-space: nowrap;
  transition: all 0.15s ease;
}
.add-org-btn:hover {
  background: #eff6ff;
  border-color: #93c5fd;
}
.add-org-inline {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
}
.add-org-submit-btn {
  height: 32px;
  padding: 0 10px;
  border-radius: 6px;
  border: none;
  background: #2563eb;
  color: #ffffff;
  font-size: 12px;
  font-weight: 400;
  cursor: pointer;
  white-space: nowrap;
}
.add-org-submit-btn:disabled {
  background: #94a3b8;
  cursor: not-allowed;
}
.add-org-cancel-btn {
  height: 32px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid #cbd5e1;
  background: #ffffff;
  color: #64748b;
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}

/* Avatar Manager Styles */
.avatar-manager-wrap {
  display: flex;
  align-items: center;
  gap: 16px;
}
.avatar-preview-box {
  width: 56px;
  height: 56px;
  border-radius: 50%;
  border: 2px solid #e2e8f0;
  overflow: hidden;
  background: #f1f5f9;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.avatar-preview-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.avatar-preview-placeholder {
  font-size: 24px;
  color: #94a3b8;
}
.avatar-controls {
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex: 1;
  min-width: 0;
}
.avatar-btn-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.avatar-action-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 10px;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 400;
  cursor: pointer;
  border: 1px solid #cbd5e1;
  background: #ffffff;
  color: #334155;
  transition: all 0.15s ease;
}
.avatar-action-btn:hover {
  background: #f8fafc;
  border-color: #94a3b8;
}
.avatar-clear-btn {
  color: #dc2626;
  border-color: #fca5a5;
}
.avatar-clear-btn:hover {
  background: #fef2f2;
  border-color: #f87171;
}
.avatar-presets-label {
  font-size: 12px;
  color: #64748b;
  margin-top: 2px;
}
.avatar-presets-grid {
  display: flex;
  align-items: center;
  gap: 8px;
}
.preset-avatar-btn {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  border: 2px solid transparent;
  padding: 0;
  background: none;
  cursor: pointer;
  transition: transform 0.15s ease, border-color 0.15s ease;
}
.preset-avatar-btn img {
  width: 100%;
  height: 100%;
  border-radius: 50%;
  display: block;
}
.preset-avatar-btn:hover {
  transform: scale(1.1);
}
.preset-avatar-btn.active {
  border-color: #2563eb;
  box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.2);
}

.admin-toggle { display: flex; align-items: flex-start; gap: 10px; cursor: pointer; }
.admin-toggle.disabled { cursor: not-allowed; opacity: 0.85; }
.admin-toggle-text { display: flex; flex-direction: column; gap: 2px; }
.admin-toggle-title { font-size: 13px; font-weight: 600; color: #334155; }
.admin-toggle-sub { font-size: 12px; color: #94a3b8; }
.sole-admin-warning { color: #d97706; font-weight: 600; display: inline-flex; align-items: center; gap: 4px; }
.entity-footer { display: flex; justify-content: flex-end; gap: 8px; width: 100%; }

.sf-foot-btn {
  height: 32px !important;
  padding: 0 14px !important;
  font-size: 12px !important;
  font-weight: 600 !important;
  border-radius: 6px !important;
}
</style>
