<script setup lang="ts">
import { reactive, watch, ref, computed } from 'vue'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import Password from 'primevue/password'
import Select from 'primevue/select'
import Checkbox from 'primevue/checkbox'
import OrganizationModal from './OrganizationModal.vue'
import { getOrganizations } from '../../services/authService'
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
const showOrgModal = ref(false)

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

function onOrganizationsUpdated(newOrgs: Organization[], newlyCreatedId?: number) {
  organizations.value = newOrgs
  if (newlyCreatedId) {
    form.organizationId = newlyCreatedId
  } else if (!newOrgs.some(o => o.id === form.organizationId)) {
    form.organizationId = newOrgs[0]?.id ?? 0
  }
}

watch(() => props.visible, async (v) => {
  if (!v) return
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
  <!-- ── Fluent 2 User Form Modal (480px Standard Cardless Flat Layout) ── -->
  <Dialog
    :visible="visible"
    modal
    class="fui-user-dialog"
    :style="{ width: '480px', maxWidth: 'calc(100vw - 32px)' }"
    :draggable="false"
    :dismissable-mask="true"
    @update:visible="onUpdateVisible"
  >
    <!-- ── Header ── -->
    <template #header>
      <div class="f-header">
        <div class="f-header-badge" :class="{ 'is-edit': isEditing }">
          <FluentIcon :name="isEditing ? 'edit' : 'person-add'" :size="18" />
        </div>
        <div class="f-header-text">
          <div class="f-title">{{ isEditing ? '编辑用户' : '新建用户' }}</div>
          <p class="f-desc">维护登录账号、头像、所属组织与管理员权限</p>
        </div>
      </div>
    </template>

    <!-- ── Body ── -->
    <div class="f-body">
      <!-- 贯穿分割线 1: 标题与账号信息之间 -->
      <div class="f-divider" role="separator"></div>

      <!-- ── Section 1: 账号与组织信息 ── -->
      <div class="f-section">
        <!-- 用户名 & 显示名称 (双列严格 1fr 1fr 栅格) -->
        <div class="f-row-2col">
          <div class="f-field">
            <label class="f-label" for="uf-username">
              <span>用户名 <span class="f-req">*</span></span>
            </label>
            <InputText
              id="uf-username"
              v-model="form.username"
              class="f-input"
              :class="{ 'is-invalid': usernameErr }"
              :disabled="isEditing"
              autofocus
              @input="usernameErr = false"
            />
            <small v-if="usernameErr" class="f-err-text">用户名不能为空</small>
          </div>

          <div class="f-field">
            <label class="f-label" for="uf-display-name">
              <span>显示名称 <span class="f-req">*</span></span>
            </label>
            <InputText
              id="uf-display-name"
              v-model="form.displayName"
              class="f-input"
              :class="{ 'is-invalid': displayNameErr }"
              @input="displayNameErr = false"
            />
            <small v-if="displayNameErr" class="f-err-text">显示名称不能为空</small>
          </div>
        </div>

        <!-- 所属组织 -->
        <div class="f-field">
          <div class="f-field-header">
            <label class="f-label" for="uf-org">
              <span>所属组织 <span class="f-req">*</span></span>
            </label>
            <button
              type="button"
              class="f-action-link"
              @click="showOrgModal = true"
            >
              <FluentIcon name="add" :size="12" />
              <span>管理组织</span>
            </button>
          </div>

          <!-- 组织下拉选择器 -->
          <Select
            id="uf-org"
            v-model="form.organizationId"
            :options="organizations"
            option-label="name"
            option-value="id"
            class="f-select"
          />
        </div>

        <!-- 初始密码 (仅新增模式) -->
        <div v-if="!isEditing" class="f-field">
          <label class="f-label" for="uf-password">
            <span>初始密码 <span class="f-req">*</span></span>
          </label>
          <Password
            id="uf-password"
            v-model="form.password"
            class="f-password"
            input-class="f-input"
            :class="{ 'is-invalid': !!passwordErr }"
            :feedback="false"
            toggle-mask
            @input="passwordErr = ''"
          />
          <small v-if="passwordErr" class="f-err-text">{{ passwordErr }}</small>
        </div>
      </div>

      <!-- 贯穿分割线 2: 账号信息与头像之间 -->
      <div class="f-divider" role="separator"></div>

      <!-- ── Section 2: 用户头像 ── -->
      <div class="f-section">
        <div class="f-field">
          <label class="f-label">用户头像</label>
          <div class="f-avatar-wrap">
            <div class="f-avatar-preview">
              <img v-if="form.avatar" :src="form.avatar" class="f-avatar-img" alt="头像预览" />
              <FluentIcon v-else name="person" :size="24" class="f-avatar-empty-icon" />
            </div>

            <div class="f-avatar-actions-area">
              <div class="f-avatar-btn-row">
                <button type="button" class="f-avatar-btn" @click="triggerFileInput">
                  <FluentIcon name="arrow-upload" :size="13" />
                  <span>上传图片</span>
                </button>
                <button v-if="form.avatar" type="button" class="f-avatar-btn remove" @click="form.avatar = ''">
                  <FluentIcon name="dismiss" :size="13" />
                  <span>移除</span>
                </button>
                <input ref="fileInputRef" type="file" accept="image/*" style="display:none" @change="handleFileUpload" />
              </div>

              <!-- 预设头像色彩 -->
              <div class="f-presets-row">
                <span class="f-presets-label">预设风格：</span>
                <div class="f-presets-grid">
                  <button
                    v-for="(preset, pIdx) in PRESET_AVATARS"
                    :key="pIdx"
                    type="button"
                    class="f-preset-btn"
                    :class="{ active: form.avatar === preset.svg }"
                    :title="preset.name"
                    @click="form.avatar = preset.svg"
                  >
                    <img :src="preset.svg" :alt="preset.name" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 贯穿分割线 3: 头像与权限设置之间 -->
      <div class="f-divider" role="separator"></div>

      <!-- ── Section 3: 权限设置 ── -->
      <div class="f-section">
        <label class="f-admin-toggle" :class="{ disabled: isSoleAdmin }">
          <Checkbox v-model="form.isSystemAdmin" binary :disabled="isSoleAdmin" />
          <div class="f-admin-meta">
            <span class="f-admin-title">授予系统管理员权限</span>
            <span class="f-admin-desc">
              <template v-if="isSoleAdmin">
                <span class="f-sole-admin-warn"><FluentIcon name="warning" :size="13" />当前为系统唯一管理员，不可取消管理员权限</span>
              </template>
              <template v-else>
                管理员可管理所有用户账号、角色权限及全部系统核心设置
              </template>
            </span>
          </div>
        </label>
      </div>
    </div>

    <!-- ── Footer ── -->
    <template #footer>
      <div class="f-footer-layout">
        <div class="f-footer-hint">
        </div>

        <div class="f-footer-actions">
          <button
            type="button"
            class="f-btn f-btn-sec"
            @click="emit('close')"
          >
            取消
          </button>
          <button
            type="button"
            class="f-btn f-btn-pri"
            @click="doSave"
          >
            <FluentIcon name="checkmark-circle" :size="14" />
            <span>保存</span>
          </button>
        </div>
      </div>
    </template>
  </Dialog>

  <!-- ── 独立组织管理弹窗 ── -->
  <OrganizationModal
    :visible="showOrgModal"
    @close="showOrgModal = false"
    @updated="onOrganizationsUpdated"
  />
</template>

<style scoped>
/* ═══════════════════════════════════════════════════════════════════════════
   Fluent 2 — User Form Modal (Cardless Flat + Edge-to-Edge Dividers)
   ═══════════════════════════════════════════════════════════════════════════ */

/* ── Dialog Shell Overrides ── */
:deep(.p-dialog.fui-user-dialog),
:global(.fui-user-dialog.p-dialog) {
  border-radius: var(--fui-radius-lg, 8px) !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  box-shadow: var(--fui-shadow-dialog, 0 8px 32px rgba(0, 0, 0, 0.16)) !important;
  border: 1px solid var(--fui-stroke-2, #E0E0E0) !important;
  overflow: hidden !important;
}

:deep(.fui-user-dialog .p-dialog-header),
:global(.fui-user-dialog .p-dialog-header) {
  padding: 14px 20px 12px 20px !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  border-bottom: none !important;
}

:deep(.fui-user-dialog .p-dialog-content),
:global(.fui-user-dialog .p-dialog-content) {
  padding: 0 20px 14px 20px !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  overflow-x: hidden !important;
}

:deep(.fui-user-dialog .p-dialog-footer),
:global(.fui-user-dialog .p-dialog-footer) {
  padding: 12px 20px !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  border-top: 1px solid var(--fui-stroke-2, #E0E0E0) !important;
}

/* ── 1. Header ── */
.f-header {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  width: 100%;
}

.f-header-badge {
  width: 36px;
  height: 36px;
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-brand-subtle, #EBF3FC);
  color: var(--fui-brand, #0F6CBD);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.f-header-badge.is-edit {
  background: #F0F4F8;
  color: #2B579A;
}

.f-header-text {
  flex: 1;
  min-width: 0;
}

.f-title {
  font-size: 15px;
  font-weight: 650;
  color: var(--fui-text-1, #242424);
  line-height: 22px;
}

.f-desc {
  font-size: 12px;
  color: var(--fui-text-3, #616161);
  margin: 2px 0 0;
  line-height: 17px;
}

/* ── 2. Body & Sections ── */
.f-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 0;
}

/* ── 贯穿分割线 (Edge-to-Edge) ── */
.f-divider {
  height: 1px;
  background-color: var(--fui-stroke-2, #E0E0E0);
  margin: 2px -20px;
  width: calc(100% + 40px);
  border: none;
  flex-shrink: 0;
}

.f-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.f-row-2col {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  align-items: start;
}

.f-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.f-field-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.f-action-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  background: transparent;
  border: none;
  color: var(--fui-brand, #0F6CBD);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  padding: 0;
  transition: opacity 80ms ease;
}
.f-action-link:hover {
  opacity: 0.8;
  text-decoration: underline;
}

.f-label {
  display: flex;
  align-items: center;
  gap: 3px;
  color: var(--fui-text-2, #424242);
  font-size: 12px;
  font-weight: 600;
  line-height: 16px;
}

.f-req {
  color: var(--fui-status-danger-fg, #BC1010);
  font-weight: 700;
  margin-left: 1px;
}

/* ── 3. Filled Subtle Input Controls & Select ── */
:deep(.fui-user-dialog .f-input.p-inputtext),
:global(.fui-user-dialog .f-input.p-inputtext) {
  height: 32px !important;
  background: var(--fui-neutral-bg-2, #FAFAFA) !important;
  border: 1px solid var(--fui-stroke-2, #E0E0E0) !important;
  border-radius: var(--fui-radius-md, 4px) !important;
  color: var(--fui-text-1, #242424) !important;
  font-size: 13px !important;
  font-weight: 500 !important;
  padding: 0 10px !important;
  transition: all 80ms ease !important;
  box-shadow: none !important;
  outline: none !important;
  width: 100% !important;
}

:deep(.fui-user-dialog .f-input.p-inputtext.is-invalid),
:global(.fui-user-dialog .f-input.p-inputtext.is-invalid) {
  border-color: var(--fui-status-danger-fg, #BC1010) !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
}

:deep(.fui-user-dialog .f-select.p-select),
:global(.fui-user-dialog .f-select.p-select) {
  height: 32px !important;
  background: var(--fui-neutral-bg-2, #FAFAFA) !important;
  border: 1px solid var(--fui-stroke-2, #E0E0E0) !important;
  border-radius: var(--fui-radius-md, 4px) !important;
  transition: all 80ms ease !important;
  box-shadow: none !important;
  outline: none !important;
  width: 100% !important;
}

:deep(.fui-user-dialog .f-select .p-select-label),
:global(.fui-user-dialog .f-select .p-select-label) {
  font-size: 13px !important;
  font-weight: 500 !important;
  color: var(--fui-text-1, #242424) !important;
  padding: 0 10px !important;
  line-height: 30px !important;
}

:deep(.fui-user-dialog .f-password.p-password),
:global(.fui-user-dialog .f-password.p-password) {
  width: 100% !important;
  display: block !important;
}

/* Hover States */
:deep(.fui-user-dialog .f-input.p-inputtext:hover),
:deep(.fui-user-dialog .f-select.p-select:hover),
:global(.fui-user-dialog .f-input.p-inputtext:hover),
:global(.fui-user-dialog .f-select.p-select:hover) {
  background: var(--fui-neutral-bg-3, #F5F5F5) !important;
  border-color: var(--fui-stroke-1, #D1D1D1) !important;
}

/* Focus States */
:deep(.fui-user-dialog .f-input.p-inputtext:focus),
:deep(.fui-user-dialog .f-select.p-select:focus-within),
:global(.fui-user-dialog .f-input.p-inputtext:focus),
:global(.fui-user-dialog .f-select.p-select:focus-within) {
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  border-color: var(--fui-brand, #0F6CBD) !important;
  outline: none !important;
  box-shadow: none !important;
}

.f-err-text {
  display: block;
  color: var(--fui-status-danger-fg, #BC1010);
  font-size: 11.5px;
}

/* ── 4. Avatar Section ── */
.f-avatar-wrap {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 10px 12px;
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-2, #FAFAFA);
}

.f-avatar-preview {
  width: 48px;
  height: 48px;
  border-radius: 50%;
  border: 1.5px solid var(--fui-stroke-1, #D1D1D1);
  overflow: hidden;
  background: var(--fui-neutral-bg-1, #FFFFFF);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.f-avatar-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.f-avatar-empty-icon {
  color: var(--fui-text-3, #616161);
}

.f-avatar-actions-area {
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex: 1;
  min-width: 0;
}

.f-avatar-btn-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.f-avatar-btn {
  height: 26px;
  padding: 0 8px;
  border-radius: var(--fui-radius-sm, 3px);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  border: 1px solid var(--fui-stroke-1, #D1D1D1);
  background: var(--fui-neutral-bg-1, #FFFFFF);
  color: var(--fui-text-1, #242424);
  display: inline-flex;
  align-items: center;
  gap: 4px;
  transition: all 80ms ease;
}
.f-avatar-btn:hover {
  background: var(--fui-neutral-hover, rgba(0, 0, 0, 0.04));
  border-color: var(--fui-text-3, #616161);
}
.f-avatar-btn.remove {
  color: var(--fui-status-danger-fg, #BC1010);
  border-color: #FECACA;
}
.f-avatar-btn.remove:hover {
  background: #FEF2F2;
  border-color: var(--fui-status-danger-fg, #BC1010);
}

.f-presets-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.f-presets-label {
  font-size: 11.5px;
  color: var(--fui-text-3, #616161);
}

.f-presets-grid {
  display: flex;
  align-items: center;
  gap: 6px;
}

.f-preset-btn {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  border: 2px solid transparent;
  padding: 0;
  background: none;
  cursor: pointer;
  transition: transform 80ms ease, border-color 80ms ease;
  display: flex;
  align-items: center;
  justify-content: center;
}
.f-preset-btn img {
  width: 100%;
  height: 100%;
  border-radius: 50%;
  display: block;
}
.f-preset-btn:hover {
  transform: scale(1.15);
}
.f-preset-btn.active {
  border-color: var(--fui-brand, #0F6CBD);
  box-shadow: 0 0 0 2px var(--fui-brand-subtle, #EBF3FC);
}

/* ── 5. Admin Permissions Toggle ── */
.f-admin-toggle {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  cursor: pointer;
  user-select: none;
  padding: 6px 0;
}
.f-admin-toggle.disabled {
  cursor: not-allowed;
  opacity: 0.8;
}

.f-admin-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.f-admin-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--fui-text-1, #242424);
}

.f-admin-desc {
  font-size: 11.5px;
  color: var(--fui-text-3, #616161);
}

.f-sole-admin-warn {
  color: #D97706;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

/* ── 6. Footer 布局 ── */
.f-footer-layout {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
}

.f-footer-hint {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--fui-text-3, #616161);
  font-size: 12px;
  font-weight: 500;
}

.f-footer-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

/* ── 7. Buttons ── */
.f-btn {
  height: 32px;
  padding: 0 16px;
  border-radius: var(--fui-radius-md, 4px);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  transition: all 80ms ease;
  user-select: none;
  box-sizing: border-box;
}

.f-btn-sec {
  border: 1px solid var(--fui-stroke-1, #D1D1D1);
  background: var(--fui-neutral-bg-1, #FFFFFF);
  color: var(--fui-text-2, #424242);
}
.f-btn-sec:hover:not(:disabled) {
  background: var(--fui-neutral-hover, rgba(0, 0, 0, 0.04));
  border-color: var(--fui-text-3, #616161);
}

.f-btn-pri {
  border: 1px solid transparent;
  background: var(--fui-brand, #0F6CBD);
  color: var(--fui-on-brand, #FFFFFF);
}
.f-btn-pri:hover:not(:disabled) {
  background: var(--fui-brand-hover, #115EA3);
}

.f-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
