<script setup lang="ts">
import { reactive, watch, ref } from 'vue'
import Dialog from 'primevue/dialog'
import Password from 'primevue/password'
import Button from 'primevue/button'
import type { User } from '../../../backend/models'

const props = defineProps<{
  visible: boolean
  targetUser: User | null
}>()

const emit = defineEmits<{
  save: [newPassword: string]
  close: []
}>()

const form = reactive({ newPassword: '', confirmPassword: '' })
const confirmErr = ref('')

watch(() => props.visible, (v) => {
  if (!v) return
  form.newPassword = ''
  form.confirmPassword = ''
  confirmErr.value = ''
})

function doSave() {
  if (!form.newPassword || form.newPassword.length < 8) {
    confirmErr.value = '新密码至少为 8 位'
    return
  }
  if (form.newPassword !== form.confirmPassword) {
    confirmErr.value = '两次输入的密码不一致'
    return
  }
  emit('save', form.newPassword)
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
    :style="{ width: '440px' }"
    :draggable="false"
    :dismissable-mask="true"
    :pt="{
      root: { class: 'entity-dialog' },
      header: { style: 'padding: 16px 20px; border-bottom: 1px solid var(--fui-stroke-2);' },
      content: { style: 'padding: 0; background: #f8fafc;' },
      footer: { style: 'padding: 12px 20px; border-top: 1px solid var(--fui-stroke-2); background: var(--fui-neutral-bg-1);' },
    }"
  >
    <template #header>
      <div class="entity-dialog-hd">
        <span class="entity-dialog-hd-icon">
          <FluentIcon name="key" :size="20" />
        </span>
        <div class="entity-dialog-hd-text">
          <span class="entity-dialog-hd-title">重置用户密码</span>
          <span class="entity-dialog-hd-sub" v-if="targetUser">
            正在为 <strong>{{ targetUser.displayName }}</strong>（{{ targetUser.username }}）设置新密码
          </span>
        </div>
      </div>
    </template>

    <div class="entity-body">
      <section class="entity-section">
        <div class="sf-grid">
          <label class="sf-label">新密码 <span class="sf-req">*</span></label>
          <Password
            class="sf-full"
            input-class="sf-full"
            v-model="form.newPassword"
            placeholder="至少 8 位密码"
            :feedback="false"
            toggle-mask
            @input="confirmErr = ''"
            autofocus
          />

          <label class="sf-label">确认密码 <span class="sf-req">*</span></label>
          <div>
            <Password
              class="sf-full"
              input-class="sf-full"
              :class="{ 'p-invalid': !!confirmErr }"
              v-model="form.confirmPassword"
              placeholder="请再次输入新密码"
              :feedback="false"
              toggle-mask
              @input="confirmErr = ''"
            />
            <small v-if="confirmErr" class="sf-err-msg">{{ confirmErr }}</small>
          </div>
        </div>
      </section>
    </div>

    <template #footer>
      <div class="entity-footer">
        <Button label="取消" severity="secondary" outlined size="small" class="sf-foot-btn" @click="emit('close')" />
        <Button size="small" class="sf-foot-btn" @click="doSave">
          <FluentIcon name="key" :size="14" />
          <span>重置密码</span>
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
  border-radius: var(--fui-radius-lg);
  background: var(--fui-warning-fg);
  color: var(--fui-on-brand); font-size: var(--fui-fs-xl);
  flex-shrink: 0;
}
.entity-dialog-hd-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.entity-dialog-hd-title { font-size: var(--fui-fs-lg); font-weight: 600; color: var(--fui-text-1); line-height: 24px; }
.entity-dialog-hd-sub { font-size: var(--fui-fs-sm); color: var(--fui-text-2); line-height: 18px; }
.entity-body { display: flex; flex-direction: column; padding: 16px 20px; gap: 12px; }
.entity-section {
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  border-radius: 8px;
  padding: 12px 12px;
}
.sf-grid { display: grid; grid-template-columns: 80px 1fr; gap: 10px; align-items: center; }
.sf-label { font-size: var(--fui-fs-sm); font-weight: 500; color: var(--fui-text-2); text-align: right; white-space: nowrap; }
.sf-req { color: var(--fui-danger-fg); }
.sf-full { width: 100%; }

:deep(.p-inputtext) {
  height: 32px;
  padding: 0 10px;
  border-radius: var(--fui-radius-md);
  font-size: var(--fui-fs-base);
}

.sf-err-msg { display: block; margin-top: 2px; color: var(--fui-danger-fg); font-size: var(--fui-fs-sm); }
.entity-footer { display: flex; justify-content: flex-end; gap: 8px; width: 100%; }

.sf-foot-btn {
  height: 32px;
  padding: 0 12px;
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  border-radius: var(--fui-radius-md);
}
</style>
