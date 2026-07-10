<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { useToast } from 'primevue/usetoast'
import InputText from 'primevue/inputtext'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import {
  getPaymentMethods, addPaymentMethod, deletePaymentMethod,
  getDatabaseRebuildStatus, setDatabaseRebuildPassword, rebuildDatabase,
  backupDatabase,
} from '../services/settingsService'
import { errMsg } from '../utils/errors'

const toast = useToast()

// ─── Payment Methods ───────────────────────────────────────────────────────
const paymentMethods = ref<string[]>([])
const newMethod = ref('')
const adding = ref(false)
const methodErr = ref('')
const rebuildPasswordSet = ref(false)
const setupPasswordVisible = ref(false)
const rebuildVisible = ref(false)
const setupPassword = ref('')
const setupPasswordConfirm = ref('')
const rebuildPassword = ref('')
const rebuildErr = ref('')
const setupErr = ref('')
const rebuildBusy = ref(false)
const backupBusy = ref(false)
const lastBackupPath = ref('')

async function loadPaymentMethods() {
  paymentMethods.value = await getPaymentMethods()
}

async function doAddMethod() {
  const clean = newMethod.value.trim()
  if (!clean) { methodErr.value = '付款方式不能为空'; return }
  if (paymentMethods.value.includes(clean)) {
    methodErr.value = '该付款方式已存在'
    return
  }
  try {
    const saved = await addPaymentMethod(clean)
    paymentMethods.value.push(saved)
    newMethod.value = ''
    methodErr.value = ''
    adding.value = false
    toast.add({ severity: 'success', summary: '已添加付款方式', detail: saved, life: 2000 })
  } catch (error) {
    methodErr.value = errMsg(error, '添加失败')
  }
}

async function doDeleteMethod(name: string) {
  try {
    await deletePaymentMethod(name)
    paymentMethods.value = paymentMethods.value.filter(m => m !== name)
    toast.add({ severity: 'info', summary: '已删除付款方式', detail: name, life: 2000 })
  } catch (error) {
    toast.add({ severity: 'error', summary: '删除失败', detail: errMsg(error), life: 3000 })
  }
}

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
    await loadPaymentMethods()
    toast.add({ severity: 'success', summary: '数据库已重建', detail: '业务数据已清空并恢复默认基础项', life: 3500 })
  } catch (error) {
    rebuildErr.value = errMsg(error)
  } finally {
    rebuildBusy.value = false
  }
}

async function doBackupDatabase() {
  backupBusy.value = true
  try {
    const result = await backupDatabase()
    lastBackupPath.value = result.path
    toast.add({
      severity: 'success',
      summary: '数据库已备份',
      detail: result.fileName,
      life: 3500,
    })
  } catch (error) {
    toast.add({
      severity: 'error',
      summary: '数据库备份失败',
      detail: errMsg(error),
      life: 4000,
    })
  } finally {
    backupBusy.value = false
  }
}

function formatBackupPath(path: string) {
  return path || '备份文件会保存到数据库同级的 backups 文件夹'
}

onMounted(() => {
  loadPaymentMethods()
  loadRebuildStatus()
})
</script>

<template>
  <div class="settings-page">
    <header class="settings-header">
      <i class="ti ti-settings"></i>
      <h1 class="settings-title">系统设置</h1>
    </header>

    <div class="settings-content">
      <!-- Payment Methods Section -->
      <section class="settings-section">
        <div class="section-header">
          <div class="section-icon"><i class="ti ti-credit-card"></i></div>
          <div class="section-info">
            <h2 class="section-title">付款方式管理</h2>
            <p class="section-desc">管理进货记录中可选的付款方式</p>
          </div>
        </div>

        <div class="method-list">
          <div
            v-for="method in paymentMethods"
            :key="method"
            class="method-item"
          >
            <i class="ti ti-wallet method-icon"></i>
            <span class="method-name">{{ method }}</span>
            <button
              type="button"
              class="method-remove"
              title="删除"
              @click="doDeleteMethod(method)"
            >
              <i class="ti ti-x"></i>
            </button>
          </div>

          <!-- Add new -->
          <div v-if="!adding" class="method-item method-add" @click="adding = true">
            <i class="ti ti-plus method-icon"></i>
            <span class="method-name">添加付款方式</span>
          </div>
          <div v-else class="method-add-row">
            <InputText
              v-model="newMethod"
              placeholder="输入新付款方式"
              size="small"
              class="method-add-input"
              :class="{ 'p-invalid': !!methodErr }"
              autofocus
              @keyup.enter="doAddMethod"
            />
            <Button label="添加" size="small" @click="doAddMethod" />
            <Button
              icon="ti ti-x"
              text rounded size="small"
              severity="secondary"
              @click="adding = false; newMethod = ''; methodErr = ''"
            />
          </div>
          <small v-if="methodErr" class="method-err">{{ methodErr }}</small>
        </div>
      </section>

      <section class="settings-section">
        <div class="section-header">
          <div class="section-icon backup-icon"><i class="ti ti-database-export"></i></div>
          <div class="section-info">
            <h2 class="section-title">数据库备份</h2>
            <p class="section-desc">可手动备份；关闭软件时也会自动备份一次</p>
          </div>
        </div>

        <div class="backup-panel">
          <div class="backup-copy">
            <div class="backup-title">当前数据库</div>
            <div class="backup-text">{{ formatBackupPath(lastBackupPath) }}</div>
          </div>
          <Button
            icon="ti ti-device-floppy"
            label="立即备份"
            :loading="backupBusy"
            :disabled="backupBusy"
            @click="doBackupDatabase"
          />
        </div>
      </section>

      <section class="settings-section danger-section">
        <div class="section-header">
          <div class="section-icon danger-icon"><i class="ti ti-database-x"></i></div>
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
          <Button icon="ti ti-database-x" label="重建数据库" severity="danger" outlined @click="openRebuildFlow" />
        </div>
      </section>
    </div>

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
        <Button label="设置密码" icon="ti ti-lock" @click="doSetupPassword" />
      </template>
    </Dialog>

    <Dialog v-model:visible="rebuildVisible" modal :draggable="false" :dismissable-mask="true"
            header="确认重建数据库" :style="{ width: '460px' }">
      <div class="password-form">
        <div class="rebuild-warning">
          <i class="ti ti-alert-triangle"></i>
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
        <Button label="确认重建" icon="ti ti-database-x" severity="danger" :loading="rebuildBusy" @click="doRebuildDatabase" />
      </template>
    </Dialog>
  </div>
</template>

<style scoped>
.settings-page {
  display: flex;
  flex-direction: column;
  height: 100%;
  background: #f8f9fc;
  overflow-y: auto;
}

.settings-header {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 20px 24px 16px;
  background: #fff;
  border-bottom: 1px solid #e5e9ef;
  flex-shrink: 0;
}
.settings-header i {
  font-size: 20px;
  color: #3b5998;
}
.settings-title {
  font-size: 18px;
  font-weight: 700;
  color: #1a2745;
  margin: 0;
}

.settings-content {
  padding: 24px;
  max-width: 680px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* Section */
.settings-section {
  background: #fff;
  border: 1px solid #e5e9ef;
  border-radius: 10px;
  padding: 20px 24px;
}

.danger-section {
  border-color: #fecaca;
}

.section-header {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-bottom: 18px;
  padding-bottom: 14px;
  border-bottom: 1px solid #f0f2f5;
}
.section-icon {
  width: 40px; height: 40px;
  background: linear-gradient(135deg, #eff6ff 0%, #dbeafe 100%);
  border-radius: 10px;
  display: flex; align-items: center; justify-content: center;
  flex-shrink: 0;
}
.section-icon i {
  font-size: 20px;
  color: #3b82f6;
}
.danger-icon {
  background: linear-gradient(135deg, #fef2f2 0%, #fee2e2 100%);
}
.danger-icon i {
  color: #dc2626;
}
.backup-icon {
  background: linear-gradient(135deg, #ecfdf5 0%, #d1fae5 100%);
}
.backup-icon i {
  color: #059669;
}
.section-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.section-title {
  font-size: 15px;
  font-weight: 600;
  color: #1a2745;
  margin: 0;
}
.section-desc {
  font-size: 12px;
  color: #8a9bb8;
  margin: 0;
}

/* Method list */
.method-list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.method-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 6px 0 12px;
  border: 1px solid #d1d9e6;
  border-radius: 8px;
  background: #fff;
  font-size: 13px;
  color: #1a2745;
  transition: all .15s;
}
.method-item:hover {
  border-color: #93a5c4;
  background: #f8fafd;
}

.method-icon {
  font-size: 15px;
  color: #6b8bbf;
  flex-shrink: 0;
}

.method-name {
  font-weight: 500;
  white-space: nowrap;
}

.method-remove {
  width: 22px; height: 22px;
  border: none; border-radius: 4px;
  background: transparent;
  color: #9ca3af;
  display: inline-flex; align-items: center; justify-content: center;
  cursor: pointer;
  opacity: 0;
  transition: all .12s;
  flex-shrink: 0;
}
.method-item:hover .method-remove { opacity: 1; }
.method-remove:hover { background: #fef2f2; color: #d93025; }
.method-remove i { font-size: 12px; }

.method-add {
  border-style: dashed;
  border-color: #93a5c4;
  color: #3b82f6;
  cursor: pointer;
  padding: 0 14px;
}
.method-add:hover {
  border-color: #3b82f6;
  background: #eff6ff;
}
.method-add .method-icon { color: #3b82f6; }
.method-add .method-name { color: #3b82f6; font-weight: 600; }

.method-add-row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
}
.method-add-input { flex: 1; min-width: 0; max-width: 200px; }

.method-err {
  display: block;
  width: 100%;
  margin-top: 4px;
  color: #d93025;
  font-size: 11px;
}

.danger-panel {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 14px 16px;
  border: 1px solid #fecaca;
  border-radius: 8px;
  background: #fff7f7;
}
.danger-copy {
  min-width: 0;
}
.danger-title {
  font-size: 14px;
  font-weight: 700;
  color: #991b1b;
}
.danger-text {
  margin-top: 4px;
  font-size: 12px;
  color: #7f1d1d;
}
.backup-panel {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 14px 16px;
  border: 1px solid #bbf7d0;
  border-radius: 8px;
  background: #f0fdf4;
}
.backup-copy {
  min-width: 0;
}
.backup-title {
  font-size: 14px;
  font-weight: 700;
  color: #166534;
}
.backup-text {
  margin-top: 4px;
  font-size: 12px;
  color: #166534;
  word-break: break-all;
}
.password-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.dialog-desc {
  margin: 0;
  font-size: 13px;
  color: #64748b;
  line-height: 1.6;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.field-label {
  font-size: 12px;
  font-weight: 600;
  color: #475569;
}
.full {
  width: 100%;
}
.form-err {
  color: #dc2626;
  font-size: 12px;
}
.rebuild-warning {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid #fecaca;
  border-radius: 8px;
  background: #fef2f2;
  color: #991b1b;
  font-size: 13px;
  line-height: 1.5;
}
.rebuild-warning i {
  margin-top: 2px;
  font-size: 16px;
  flex-shrink: 0;
}
</style>
