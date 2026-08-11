<script setup lang="ts">
import { reactive, watch, ref, computed } from 'vue'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import Password from 'primevue/password'
import Checkbox from 'primevue/checkbox'
import Button from 'primevue/button'
import type { User } from '../../../backend/models'

const props = defineProps<{
  visible: boolean
  editing: User | null
}>()

const emit = defineEmits<{
  save: [data: { username: string; displayName: string; password: string; isSystemAdmin: boolean }]
  close: []
}>()

const isEditing = computed(() => !!props.editing)

const form = reactive({
  username: '',
  displayName: '',
  password: '',
  isSystemAdmin: false,
})

const usernameErr = ref(false)
const displayNameErr = ref(false)
const passwordErr = ref('')

watch(() => props.visible, (v) => {
  if (!v) return
  if (props.editing) {
    form.username = props.editing.username
    form.displayName = props.editing.displayName
    form.password = ''
    form.isSystemAdmin = props.editing.isSystemAdmin
  } else {
    form.username = ''
    form.displayName = ''
    form.password = ''
    form.isSystemAdmin = false
  }
  usernameErr.value = false
  displayNameErr.value = false
  passwordErr.value = ''
})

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
    password: form.password,
    isSystemAdmin: form.isSystemAdmin,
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
    :style="{ width: '480px' }"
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
          <i :class="isEditing ? 'ti ti-user-edit' : 'ti ti-user-plus'"></i>
        </span>
        <div class="entity-dialog-hd-text">
          <span class="entity-dialog-hd-title">{{ isEditing ? '编辑用户' : '新建用户' }}</span>
          <span class="entity-dialog-hd-sub">维护登录账号、显示名称与管理员权限</span>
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

      <section class="entity-section">
        <header class="entity-section-hd">
          <span class="entity-section-title">权限设置</span>
        </header>
        <label class="admin-toggle">
          <Checkbox v-model="form.isSystemAdmin" binary />
          <div class="admin-toggle-text">
            <span class="admin-toggle-title">授予系统管理员权限</span>
            <span class="admin-toggle-sub">管理员可管理用户账号及全部系统设置</span>
          </div>
        </label>
      </section>
    </div>

    <template #footer>
      <div class="entity-footer">
        <Button label="取消" severity="secondary" outlined @click="emit('close')" />
        <Button label="保存" icon="ti ti-device-floppy" @click="doSave" />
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
.entity-dialog-hd-title { font-size: 15px; font-weight: 700; color: #0f172a; line-height: 1.2; }
.entity-dialog-hd-sub { font-size: 12px; color: #6b7280; line-height: 1.2; }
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
.sf-grid { display: grid; grid-template-columns: 90px 1fr; gap: 12px 10px; align-items: start; }
.sf-label { font-size: 13px; color: #555; text-align: right; white-space: nowrap; padding-top: 10px; }
.sf-req { color: #d93025; }
.sf-full { width: 100%; }
.sf-err-msg { display: block; margin-top: 2px; color: #d93025; font-size: 11px; }
.admin-toggle { display: flex; align-items: flex-start; gap: 10px; cursor: pointer; }
.admin-toggle-text { display: flex; flex-direction: column; gap: 2px; }
.admin-toggle-title { font-size: 13px; font-weight: 600; color: #334155; }
.admin-toggle-sub { font-size: 11px; color: #94a3b8; }
.entity-footer { display: flex; justify-content: flex-end; gap: 8px; width: 100%; }
</style>
