<script setup lang="ts">
/** 数据库维护（Scheme 1 直展设置行）：首次设置重建密码、输入密码重建。只给系统管理员 */
import { onMounted, ref } from 'vue'
import { useToast } from 'primevue/usetoast'
import InputText from 'primevue/inputtext'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import { getDatabaseRebuildStatus, setDatabaseRebuildPassword, rebuildDatabase } from '../../services/settingsService'
import { errMsg } from '../../utils/errors'

const toast = useToast()

const rebuildPasswordSet = ref(false)
const setupPasswordVisible = ref(false)
const rebuildVisible = ref(false)
const setupPassword = ref('')
const setupPasswordConfirm = ref('')
const rebuildPassword = ref('')
const rebuildErr = ref('')
const setupErr = ref('')
const rebuildBusy = ref(false)

async function loadRebuildStatus() {
  const status = await getDatabaseRebuildStatus()
  rebuildPasswordSet.value = status.passwordSet
}

async function openRebuildFlow() {
  rebuildErr.value = ''
  setupErr.value = ''
  setupPassword.value = ''
  setupPasswordConfirm.value = ''
  rebuildPassword.value = ''
  await loadRebuildStatus()
  if (rebuildPasswordSet.value) rebuildVisible.value = true
  else setupPasswordVisible.value = true
}

async function doSetupPassword() {
  setupErr.value = ''
  if (setupPassword.value.length < 6) {
    setupErr.value = '密码至少需要 6 位'
    return
  }
  if (setupPassword.value !== setupPasswordConfirm.value) {
    setupErr.value = '两次输入的密码不一致'
    return
  }
  try {
    await setDatabaseRebuildPassword(setupPassword.value)
    rebuildPasswordSet.value = true
    setupPasswordVisible.value = false
    rebuildPassword.value = ''
    rebuildVisible.value = true
    toast.add({ severity: 'success', summary: '已设置重建密码', life: 2000 })
  } catch (error) {
    setupErr.value = errMsg(error)
  }
}

async function doRebuildDatabase() {
  rebuildErr.value = ''
  if (!rebuildPassword.value) {
    rebuildErr.value = '请输入数据库重建密码'
    return
  }
  rebuildBusy.value = true
  try {
    await rebuildDatabase(rebuildPassword.value)
    rebuildVisible.value = false
    rebuildPassword.value = ''
    toast.add({ severity: 'success', summary: '数据库已重建', detail: '业务数据已清空并恢复默认基础项', life: 3500 })
  } catch (error) {
    rebuildErr.value = errMsg(error)
  } finally {
    rebuildBusy.value = false
  }
}

onMounted(loadRebuildStatus)
</script>

<template>
  <section class="erp-panel-box danger-box">
    <div class="erp-panel-box-head danger-head">
      <h2 class="erp-panel-box-title">
        <span>高危维护操作</span>
        <span class="erp-panel-box-sub">清空业务数据并重置为基础初始状态，执行前需验证独立重建密码</span>
      </h2>
      <span class="status-dot-badge neutral">
        {{ rebuildPasswordSet ? '已配置重建密码' : '首次使用需设置密码' }}
      </span>
    </div>

    <div class="setting-row">
      <div class="setting-row-info">
        <div class="setting-row-title danger-title">重建数据库（清空业务数据）</div>
        <div class="setting-row-desc">
          将清空供应商、商品、进货记录、销售与库存流水、客户账本及操作日志，仅恢复默认基础字典项，操作不可撤销
        </div>
      </div>

      <div class="setting-row-control">
        <Button size="small" severity="danger" outlined @click="openRebuildFlow">
          <FluentIcon name="delete" :size="14" />
          <span>重建数据库</span>
        </Button>
      </div>
    </div>
  </section>

  <Dialog v-model:visible="setupPasswordVisible" modal :draggable="false" :dismissable-mask="true"
          header="设置数据库重建密码" :style="{ width: '420px' }">
    <div class="password-form">
      <p class="dialog-desc">这是首次使用数据库重建功能。请先设置密码，后续重建数据库时必须输入该密码。</p>
      <div class="field">
        <label class="field-label">新密码</label>
        <InputText v-model="setupPassword" type="password" class="full" autofocus @keyup.enter="doSetupPassword" />
      </div>
      <div class="field">
        <label class="field-label">确认密码</label>
        <InputText v-model="setupPasswordConfirm" type="password" class="full" @keyup.enter="doSetupPassword" />
      </div>
      <small v-if="setupErr" class="form-err">{{ setupErr }}</small>
    </div>
    <template #footer>
      <Button size="small" label="取消" severity="secondary" text @click="setupPasswordVisible = false" />
      <Button size="small" @click="doSetupPassword">
        <FluentIcon name="lock" :size="14" />
        <span>设置密码</span>
      </Button>
    </template>
  </Dialog>

  <Dialog v-model:visible="rebuildVisible" modal :draggable="false" :dismissable-mask="true"
          header="确认重建数据库" :style="{ width: '460px' }">
    <div class="password-form">
      <div class="rebuild-warning">
        <FluentIcon name="warning" :size="16" />
        <span>此操作会清空全部业务数据，且不能撤销。请输入密码确认重建。</span>
      </div>
      <div class="field">
        <label class="field-label">重建密码</label>
        <InputText v-model="rebuildPassword" type="password" class="full" autofocus @keyup.enter="doRebuildDatabase" />
      </div>
      <small v-if="rebuildErr" class="form-err">{{ rebuildErr }}</small>
    </div>
    <template #footer>
      <Button size="small" label="取消" severity="secondary" text :disabled="rebuildBusy" @click="rebuildVisible = false" />
      <Button size="small" severity="danger" :loading="rebuildBusy" @click="doRebuildDatabase">
        <FluentIcon :name="rebuildBusy ? 'sync' : 'delete'" :size="14" :class="{ spin: rebuildBusy }" />
        <span>确认重建</span>
      </Button>
    </template>
  </Dialog>
</template>

<style scoped src="./settings-section.css"></style>
<style scoped>
.danger-box {
  border-color: var(--fui-danger-stroke);
}

.danger-head {
  background: var(--fui-danger-bg);
  border-bottom-color: var(--fui-danger-stroke);
}

.danger-title {
  color: var(--fui-danger-fg);
}

.rebuild-warning {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--fui-danger-stroke);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
  font-size: var(--fui-fs-base);
  line-height: 1.5;
}
</style>
