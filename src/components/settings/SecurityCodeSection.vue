<script setup lang="ts">
/** 系统安全码（Scheme 1 直展设置行）：清空日志、查看工资、规格改名共用的口令。设置 / 修改只给系统管理员 */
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
  <form class="erp-panel-box" @submit.prevent="doChangeLogPassword">
    <div class="erp-panel-box-head">
      <h2 class="erp-panel-box-title">
        <span>系统安全码管理</span>
        <span class="erp-panel-box-sub">用于操作日志清空、考勤工资查看及商品规格改名验证的管理口令</span>
      </h2>
      <span class="status-dot-badge" :class="logPwdStatus.passwordSet ? 'brand' : 'neutral'">
        {{ logPwdStatus.passwordSet ? '已设置安全码' : '尚未设置安全码' }}
      </span>
    </div>

    <div class="setting-row">
      <div class="setting-row-info">
        <div class="setting-row-title">
          {{ logPwdStatus.passwordSet ? '修改管理安全码' : '设置初始管理安全码' }}
        </div>
        <div class="setting-row-desc">
          {{ logPwdStatus.passwordSet
            ? '输入原密码与至少 6 位的新密码即可更新安全码'
            : '当前系统尚未设置管理安全码，请直接输入至少 6 位的初始密码' }}
        </div>
        <small v-if="logPwdErr" class="form-err">{{ logPwdErr }}</small>
      </div>

      <div class="setting-row-control">
        <InputText
          v-if="logPwdStatus.passwordSet"
          v-model="logPwdForm.oldPassword"
          type="password"
          size="small"
          class="pwd-input"
          placeholder="原安全码"
          required
        />
        <InputText
          v-model="logPwdForm.newPassword"
          type="password"
          size="small"
          class="pwd-input"
          :placeholder="logPwdStatus.passwordSet ? '新安全码 (≥6位)' : '设置安全码 (≥6位)'"
          required
        />
        <InputText
          v-model="logPwdForm.confirmPassword"
          type="password"
          size="small"
          class="pwd-input"
          placeholder="确认新安全码"
          required
        />
        <Button type="submit" size="small" :loading="logPwdBusy">
          <FluentIcon :name="logPwdBusy ? 'sync' : 'checkmark'" :size="14" :class="{ spin: logPwdBusy }" />
          <span>{{ logPwdStatus.passwordSet ? '修改安全码' : '设置安全码' }}</span>
        </Button>
      </div>
    </div>
  </form>
</template>

<style scoped src="./settings-section.css"></style>
<style scoped>
.pwd-input {
  width: 136px;
}
</style>
