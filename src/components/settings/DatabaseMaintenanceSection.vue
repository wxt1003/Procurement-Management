<script setup lang="ts">
/** 数据库维护：首次设置重建密码、输入密码重建。只给系统管理员（父组件控制显示，后端同样拦截） */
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
    // 以前这里顺手刷新付款方式；拆分后各字典区块在切到「系统字段管理」时自己重新加载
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
  <section class="settings-section danger-section">
    <div class="section-header">
      <div class="section-icon danger-icon"><FluentIcon name="database" :size="20" /></div>
      <div class="section-info">
        <h2 class="section-title">数据库维护</h2>
        <p class="section-desc">重建数据库会清空供应商、商品、进货记录、客户账本与操作日志，并恢复默认基础项</p>
      </div>
    </div>

    <div class="danger-panel">
      <div class="danger-copy">
        <div class="danger-title">数据库重建</div>
        <div class="danger-text">
          {{ rebuildPasswordSet ? '执行前必须输入重建密码。' : '首次使用前需要先设置重建密码。' }}
        </div>
      </div>
      <Button severity="danger" outlined @click="openRebuildFlow">
        <FluentIcon name="delete" :size="14" />
        <span>重建数据库</span>
      </Button>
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
      <Button label="取消" severity="secondary" text @click="setupPasswordVisible = false" />
      <Button @click="doSetupPassword">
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
      <Button label="取消" severity="secondary" text :disabled="rebuildBusy" @click="rebuildVisible = false" />
      <Button severity="danger" :loading="rebuildBusy" @click="doRebuildDatabase">
        <FluentIcon :name="rebuildBusy ? 'sync' : 'delete'" :size="14" :class="{ spin: rebuildBusy }" />
        <span>确认重建</span>
      </Button>
    </template>
  </Dialog>
</template>

<style scoped src="./settings-section.css"></style>
<style scoped>
.danger-section {
  border-color: var(--status-danger-border, #fecaca);
}

.danger-section:hover {
  border-color: var(--status-danger-solid, #dc2626);
}

.danger-icon {
  background: var(--status-danger-bg, #fef2f2);
}

.danger-icon i {
  color: var(--status-danger-solid, #dc2626);
}

.danger-panel {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 14px 16px;
  border: 1px solid var(--status-danger-border, #fecaca);
  border-radius: var(--radius-md, 8px);
  background: var(--status-danger-bg, #fff7f7);
}

.danger-copy {
  min-width: 0;
}

.danger-title {
  font-size: var(--fui-fs-md);
  font-weight: 600;
  color: var(--status-danger-text, #991b1b);
}

.danger-text {
  margin-top: 4px;
  font-size: var(--fui-fs-sm);
  color: var(--status-danger-text, #7f1d1d);
}

.rebuild-warning {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--status-danger-border, #fecaca);
  border-radius: var(--radius-md, 8px);
  background: var(--status-danger-bg, #fef2f2);
  color: var(--status-danger-text, #991b1b);
  font-size: var(--fui-fs-base);
  line-height: 1.5;
}

.rebuild-warning i {
  margin-top: 2px;
  font-size: var(--fui-fs-lg);
  flex-shrink: 0;
}
</style>
