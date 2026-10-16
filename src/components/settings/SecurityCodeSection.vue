<script setup lang="ts">
/** 系统安全码：清空日志、查看工资、规格改名共用的口令。设置 / 修改只给系统管理员（父组件控制显示，后端同样拦截） */
import { onMounted, reactive, ref } from 'vue'
import { useToast } from 'primevue/usetoast'
import InputText from 'primevue/inputtext'
import Button from 'primevue/button'
import {
  getAttendanceSalaryAccessStatus,
  setAttendanceSalaryPassword,
  changeAttendanceSalaryPassword,
} from '../../services/attendanceService'
import { errMsg } from '../../utils/errors'
import { useSectionCollapse } from './useSectionCollapse'

const { sectionOpen, toggleSection } = useSectionCollapse()
const toast = useToast()

const logPwdStatus = ref({ passwordSet: false })
const logPwdForm = reactive({
  oldPassword: '',
  newPassword: '',
  confirmPassword: '',
})
const logPwdBusy = ref(false)
const logPwdErr = ref('')

async function checkLogPwdStatus() {
  try {
    logPwdStatus.value = await getAttendanceSalaryAccessStatus()
  } catch {
    logPwdStatus.value = { passwordSet: false }
  }
}

async function doChangeLogPassword() {
  if (logPwdStatus.value.passwordSet && !logPwdForm.oldPassword) {
    logPwdErr.value = '请输入原密码'
    return
  }
  if (!logPwdForm.newPassword || logPwdForm.newPassword.length < 6) {
    logPwdErr.value = '新密码长度至少为 6 位'
    return
  }
  if (logPwdForm.newPassword !== logPwdForm.confirmPassword) {
    logPwdErr.value = '两次输入的新密码不一致'
    return
  }

  logPwdBusy.value = true
  logPwdErr.value = ''

  try {
    if (logPwdStatus.value.passwordSet) {
      await changeAttendanceSalaryPassword(logPwdForm.oldPassword, logPwdForm.newPassword)
      toast.add({ severity: 'success', summary: '修改成功', detail: '已成功修改系统安全码', life: 3000 })
    } else {
      await setAttendanceSalaryPassword(logPwdForm.newPassword)
      toast.add({ severity: 'success', summary: '设置成功', detail: '已成功设置系统安全码', life: 3000 })
      logPwdStatus.value.passwordSet = true
    }
    logPwdForm.oldPassword = ''
    logPwdForm.newPassword = ''
    logPwdForm.confirmPassword = ''
  } catch (err: any) {
    logPwdErr.value = errMsg(err, '操作失败')
  } finally {
    logPwdBusy.value = false
  }
}

onMounted(checkLogPwdStatus)
</script>

<template>
  <section class="settings-section" :class="{ 'is-collapsed': !sectionOpen }">
    <div class="section-header section-header--toggle" role="button" tabindex="0" :aria-expanded="sectionOpen" @click="toggleSection" @keydown.enter.prevent="toggleSection" @keydown.space.prevent="toggleSection">
      <div class="section-icon"><FluentIcon name="shield" :size="20" /></div>
      <div class="section-info">
        <h2 class="section-title">系统安全码管理</h2>
        <p class="section-desc">修改操作日志清空及考勤工资查看验证的管理密码</p>
      </div>
      <FluentIcon :name="sectionOpen ? 'chevron-down' : 'chevron-right'" :size="16" class="section-chevron" />
    </div>
    <!-- display: contents：展开时版面和没有这层一样；收起时 v-show 整块藏掉 -->
    <div v-show="sectionOpen" class="section-body">

      <form @submit.prevent="doChangeLogPassword" class="settings-body">
        <div v-if="!logPwdStatus.passwordSet" class="password-unset-hint">
          <FluentIcon name="info" :size="14" />
          <span>当前系统尚未设置管理密码，可在此直接设置初始密码。</span>
        </div>

        <div v-if="logPwdStatus.passwordSet" class="field">
          <label class="field-label">原管理密码 <span class="req">*</span></label>
          <InputText v-model="logPwdForm.oldPassword" type="password" size="small" class="full" required />
        </div>
        <div class="field">
          <label class="field-label">{{ logPwdStatus.passwordSet ? '新管理密码 (至少 6 位)' : '设置管理密码 (至少 6 位)' }} <span class="req">*</span></label>
          <InputText v-model="logPwdForm.newPassword" type="password" size="small" class="full" required />
        </div>
        <div class="field">
          <label class="field-label">确认新密码 <span class="req">*</span></label>
          <InputText v-model="logPwdForm.confirmPassword" type="password" size="small" class="full" required />
        </div>
        <small v-if="logPwdErr" class="form-err">{{ logPwdErr }}</small>
        <div class="pwd-actions">
          <Button type="submit" size="small" :loading="logPwdBusy">
            <FluentIcon :name="logPwdBusy ? 'sync' : 'checkmark'" :size="14" :class="{ spin: logPwdBusy }" />
            <span>{{ logPwdStatus.passwordSet ? '修改密码' : '设置密码' }}</span>
          </Button>
        </div>
      </form>
    </div>
  </section>
</template>

<style scoped src="./settings-section.css"></style>
<style scoped>
.password-unset-hint {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-radius: var(--fui-radius-lg);
  background: var(--fui-brand-subtle, #EBF3FC);
  border: 1px solid var(--fui-brand-border, #B4D6FA);
  color: var(--fui-brand, #0F6CBD);
  font-size: var(--fui-fs-sm);
  line-height: 1.5;
  margin-bottom: 4px;
}

.pwd-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  margin-top: auto;
  padding-top: 10px;
  border-top: 1px solid var(--fui-stroke-2);
}
</style>
