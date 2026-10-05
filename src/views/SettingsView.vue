<script setup lang="ts">
import { ref, reactive, computed, onMounted } from 'vue'
import { useToast } from 'primevue/usetoast'
import InputText from 'primevue/inputtext'
import InputNumber from 'primevue/inputnumber'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import ToggleSwitch from 'primevue/toggleswitch'
import {
  getPaymentMethods, addPaymentMethod, deletePaymentMethod, getPaymentMethodUsage,
  reorderPaymentMethods,
  getStorageLocations, addStorageLocation, deleteStorageLocation, reorderStorageLocations,
  getStorageLocationUsage, type StorageLocationUsage,
  getSalesFeeNames, addSalesFeeName, deleteSalesFeeName, reorderSalesFeeNames,
  getSalesFeeNameUsage, type SalesFeeNameUsage,
  getDatabaseRebuildStatus, setDatabaseRebuildPassword, rebuildDatabase,
  backupDatabase, getDatabaseBackupConfig, saveDatabaseBackupConfig,
  type DatabaseBackupConfig, type PaymentMethodUsage,
} from '../services/settingsService'
import draggable from 'vuedraggable'
import InventorySettingsPanel from '../components/stock/InventorySettingsPanel.vue'
import DocPrintSettingsPanel from '../components/print/DocPrintSettingsPanel.vue'
import { useConfirmDialog } from '../composables/useConfirmDialog'
import {
  isDesktopRuntime, getRemoteConfig, saveRemoteConfig, relaunchApp,
  composeApiBaseUrl, splitApiBaseUrl, testConnection,
  canPickBackupDir, pickBackupDir, revealBackupDir,
  DEFAULT_API_PORT,
} from '../services/remoteConfigService'
import {
  getAttendanceSalaryAccessStatus,
  setAttendanceSalaryPassword,
  changeAttendanceSalaryPassword,
} from '../services/attendanceService'
import type { ConnectionTestResult, RemoteConfigState } from '../services/remoteConfigService'
import { errMsg } from '../utils/errors'
import { isSystemAdmin } from '../services/authSession'

const toast = useToast()
const { confirmDanger } = useConfirmDialog()

const activeTab = ref<'general' | 'fields' | 'database'>('general')
/* 系统安全码、数据库备份 / 重建只给系统管理员（后端同样拦截）。
   远程连接是每台电脑自己的设置，字典是日常维护，所有人都能用 */
const isAdmin = isSystemAdmin()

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

/**
 * 付款方式被哪些业务记录引用着。null 表示还没读到（接口失败或尚未返回），
 * 这种情况下不显示「可删除」的假象，交给服务端拦截。
 */
const methodUsage = ref<Record<string, PaymentMethodUsage> | null>(null)

function usageOf(name: string) {
  return methodUsage.value?.[name] ?? null
}

/** 有任何往来记录或期初余额就锁住，不允许删除 */
function isMethodLocked(name: string) {
  return usageOf(name)?.inUse === true
}

function methodTitle(name: string) {
  const usage = usageOf(name)
  if (!usage) return `${name}（使用情况读取中…）`
  if (usage.inUse) return `${name}：已有 ${usage.summary}，不能删除`
  return `${name}：暂无往来记录，可以删除`
}

async function loadPaymentMethods() {
  paymentMethods.value = await getPaymentMethods()
  await loadPaymentMethodUsage()
}

async function loadPaymentMethodUsage() {
  methodUsage.value = await getPaymentMethodUsage()
}

const orderSaving = ref(false)

/**
 * 拖动结束后落库。draggable 已经就地改好了 paymentMethods，这里只负责持久化；
 * 存失败就把服务端的真实顺序拉回来，免得界面显示一个并没有生效的排法。
 */
async function persistMethodOrder() {
  orderSaving.value = true
  try {
    paymentMethods.value = await reorderPaymentMethods([...paymentMethods.value])
    toast.add({ severity: 'success', summary: '已保存付款方式顺序', life: 1800 })
  } catch (error) {
    toast.add({ severity: 'error', summary: '保存顺序失败', detail: errMsg(error), life: 4000 })
    paymentMethods.value = await getPaymentMethods()
  } finally {
    orderSaving.value = false
  }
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
    await loadPaymentMethodUsage()
    toast.add({ severity: 'success', summary: '已添加付款方式', detail: saved, life: 2000 })
  } catch (error) {
    methodErr.value = errMsg(error, '添加失败')
  }
}

function askDeleteMethod(name: string) {
  const usage = usageOf(name)
  if (usage?.inUse) {
    toast.add({
      severity: 'warn',
      summary: '该付款方式不能删除',
      detail: `「${name}」已有 ${usage.summary}`,
      life: 4000,
    })
    return
  }
  confirmDanger({
    header: '删除付款方式',
    message: `确定删除「${name}」吗？删除后新记录不能再选择它。`,
    onAccept: () => doDeleteMethod(name),
  })
}

async function doDeleteMethod(name: string) {
  try {
    await deletePaymentMethod(name)
    paymentMethods.value = paymentMethods.value.filter(m => m !== name)
    toast.add({ severity: 'info', summary: '已删除付款方式', detail: name, life: 2000 })
  } catch (error) {
    toast.add({ severity: 'error', summary: '删除失败', detail: errMsg(error), life: 5000 })
  } finally {
    // 删成功要去掉这条记录；删失败多半是刚被别处用上了，也得把最新情况拉回来。
    await loadPaymentMethodUsage()
  }
}

// ─── 库位 ──────────────────────────────────────────────────────────────────
// 入库审核时给每行选的库位。结构和付款方式一样：拖动排序、被入库单或批次用过的锁住
const storageLocations = ref<string[]>([])
const locationUsage = ref<Record<string, StorageLocationUsage> | null>(null)
const newLocation = ref('')
const addingLocation = ref(false)
const locationErr = ref('')
const locationOrderSaving = ref(false)

function isLocationLocked(name: string) {
  return locationUsage.value?.[name]?.inUse === true
}

function locationTitle(name: string) {
  const usage = locationUsage.value?.[name]
  if (!usage) return `${name}（使用情况读取中…）`
  if (usage.inUse) return `${name}：已有 ${usage.summary}，不能删除`
  return `${name}：还没用过，可以删除`
}

async function loadStorageLocations() {
  storageLocations.value = await getStorageLocations()
  locationUsage.value = await getStorageLocationUsage()
}

async function persistLocationOrder() {
  locationOrderSaving.value = true
  try {
    storageLocations.value = await reorderStorageLocations([...storageLocations.value])
    toast.add({ severity: 'success', summary: '已保存库位顺序', life: 1800 })
  } catch (error) {
    toast.add({ severity: 'error', summary: '保存顺序失败', detail: errMsg(error), life: 4000 })
    storageLocations.value = await getStorageLocations()
  } finally {
    locationOrderSaving.value = false
  }
}

function cancelAddLocation() {
  addingLocation.value = false
  newLocation.value = ''
  locationErr.value = ''
}

async function doAddLocation() {
  const clean = newLocation.value.trim()
  if (!clean) { locationErr.value = '库位不能为空'; return }
  if (storageLocations.value.includes(clean)) { locationErr.value = '该库位已存在'; return }
  try {
    const saved = await addStorageLocation(clean)
    storageLocations.value.push(saved)
    // 连续录入：加完一个输入框留着，接着录下一个
    newLocation.value = ''
    locationErr.value = ''
    locationUsage.value = await getStorageLocationUsage()
    toast.add({ severity: 'success', summary: '已添加库位', detail: saved, life: 2000 })
  } catch (error) {
    locationErr.value = errMsg(error, '添加失败')
  }
}

function askDeleteLocation(name: string) {
  const usage = locationUsage.value?.[name]
  if (usage?.inUse) {
    toast.add({ severity: 'warn', summary: '该库位不能删除', detail: `「${name}」已有 ${usage.summary}`, life: 4000 })
    return
  }
  confirmDanger({
    header: '删除库位',
    message: `确定删除「${name}」吗？删除后入库时不能再选择它。`,
    onAccept: () => doDeleteLocation(name),
  })
}

async function doDeleteLocation(name: string) {
  try {
    await deleteStorageLocation(name)
    storageLocations.value = storageLocations.value.filter(item => item !== name)
    toast.add({ severity: 'info', summary: '已删除库位', detail: name, life: 2000 })
  } catch (error) {
    toast.add({ severity: 'error', summary: '删除失败', detail: errMsg(error), life: 5000 })
  } finally {
    locationUsage.value = await getStorageLocationUsage()
  }
}

// ─── 单据费用名称 ──────────────────────────────────────────────────────────
// 销售出库单 / 退货单上「单据费用」的名称。结构同库位：拖动排序、被单据用过的锁住
const feeNames = ref<string[]>([])
const feeNameUsage = ref<Record<string, SalesFeeNameUsage> | null>(null)
const newFeeName = ref('')
const addingFeeName = ref(false)
const feeNameErr = ref('')
const feeNameOrderSaving = ref(false)

function isFeeNameLocked(name: string) {
  return feeNameUsage.value?.[name]?.inUse === true
}

function feeNameTitle(name: string) {
  const usage = feeNameUsage.value?.[name]
  if (!usage) return `${name}（使用情况读取中…）`
  if (usage.inUse) return `${name}：已有 ${usage.summary}，不能删除`
  return `${name}：还没用过，可以删除`
}

async function loadFeeNames() {
  feeNames.value = await getSalesFeeNames()
  feeNameUsage.value = await getSalesFeeNameUsage()
}

async function persistFeeNameOrder() {
  feeNameOrderSaving.value = true
  try {
    feeNames.value = await reorderSalesFeeNames([...feeNames.value])
    toast.add({ severity: 'success', summary: '已保存费用名称顺序', life: 1800 })
  } catch (error) {
    toast.add({ severity: 'error', summary: '保存顺序失败', detail: errMsg(error), life: 4000 })
    feeNames.value = await getSalesFeeNames()
  } finally {
    feeNameOrderSaving.value = false
  }
}

function cancelAddFeeName() {
  addingFeeName.value = false
  newFeeName.value = ''
  feeNameErr.value = ''
}

async function doAddFeeName() {
  const clean = newFeeName.value.trim()
  if (!clean) { feeNameErr.value = '费用名称不能为空'; return }
  if (feeNames.value.includes(clean)) { feeNameErr.value = '该费用名称已存在'; return }
  try {
    const saved = await addSalesFeeName(clean)
    feeNames.value.push(saved)
    newFeeName.value = ''
    feeNameErr.value = ''
    feeNameUsage.value = await getSalesFeeNameUsage()
    toast.add({ severity: 'success', summary: '已添加费用名称', detail: saved, life: 2000 })
  } catch (error) {
    feeNameErr.value = errMsg(error, '添加失败')
  }
}

function askDeleteFeeName(name: string) {
  const usage = feeNameUsage.value?.[name]
  if (usage?.inUse) {
    toast.add({ severity: 'warn', summary: '该费用名称不能删除', detail: `「${name}」已有 ${usage.summary}`, life: 4000 })
    return
  }
  confirmDanger({
    header: '删除费用名称',
    message: `确定删除「${name}」吗？删除后开单时不能再选择它。`,
    onAccept: () => doDeleteFeeName(name),
  })
}

async function doDeleteFeeName(name: string) {
  try {
    await deleteSalesFeeName(name)
    feeNames.value = feeNames.value.filter(item => item !== name)
    toast.add({ severity: 'info', summary: '已删除费用名称', detail: name, life: 2000 })
  } catch (error) {
    toast.add({ severity: 'error', summary: '删除失败', detail: errMsg(error), life: 5000 })
  } finally {
    feeNameUsage.value = await getSalesFeeNameUsage()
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

// ─── 备份保留策略与目录 ───────────────────────────────────────────────────
const backupConfig = ref<DatabaseBackupConfig | null>(null)
const backupKeepInput = ref(10)
const backupConfigBusy = ref(false)
const backupDirPickable = canPickBackupDir()
// 保留份数和目录配一次就不用再动，默认收起来；当前值折在标题行里，不展开也看得到
const backupSettingsOpen = ref(false)

const backupDirIsCustom = computed(() => !!backupConfig.value?.customDir)

const backupKeepDirty = computed(() =>
  !!backupConfig.value && Number(backupKeepInput.value) !== backupConfig.value.keep,
)

function formatBytes(size: number) {
  if (!Number.isFinite(size) || size <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  let value = size
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value.toFixed(value >= 10 || unit === 0 ? 0 : 1)} ${units[unit]}`
}

const backupUsageText = computed(() => {
  const config = backupConfig.value
  if (!config) return '正在读取备份信息…'
  if (config.fileCount === 0) return '该目录下还没有备份文件'
  const latest = config.latest?.createdAt ? `，最近一次 ${config.latest.createdAt}` : ''
  return `已有 ${config.fileCount} 个备份，占用 ${formatBytes(config.totalSize)}${latest}`
})

/** 折叠状态下的一行摘要：保留份数 + 当前占用 */
const backupSettingsSummary = computed(() => {
  const config = backupConfig.value
  if (!config) return '读取中…'
  const usage = config.fileCount > 0
    ? `${config.fileCount} 个备份 / ${formatBytes(config.totalSize)}`
    : '暂无备份'
  return `保留 ${config.keep} 份 · ${usage}${config.customDir ? ' · 自定义目录' : ''}`
})

async function loadBackupConfig() {
  try {
    const config = await getDatabaseBackupConfig()
    backupConfig.value = config
    backupKeepInput.value = config.keep
  } catch (error) {
    toast.add({ severity: 'error', summary: '读取备份配置失败', detail: errMsg(error), life: 3500 })
  }
}

async function applyBackupConfig(input: { dir?: string; keep?: number }) {
  backupConfigBusy.value = true
  try {
    const config = await saveDatabaseBackupConfig(input)
    backupConfig.value = config
    backupKeepInput.value = config.keep
    toast.add({ severity: 'success', summary: '备份设置已保存', life: 2000 })
  } catch (error) {
    toast.add({ severity: 'error', summary: '保存备份设置失败', detail: errMsg(error), life: 4000 })
    // 保存失败时把输入框退回服务端的真实值，避免界面上显示一个并未生效的数字
    if (backupConfig.value) backupKeepInput.value = backupConfig.value.keep
  } finally {
    backupConfigBusy.value = false
  }
}

async function doPickBackupDir() {
  const picked = await pickBackupDir(backupConfig.value?.dir ?? '')
  if (!picked) return
  await applyBackupConfig({ dir: picked })
}

async function doResetBackupDir() {
  await applyBackupConfig({ dir: '' })
}

function doOpenBackupDir() {
  void revealBackupDir(backupConfig.value?.dir ?? '')
}

async function doBackupDatabase() {
  backupBusy.value = true
  try {
    const result = await backupDatabase()
    lastBackupPath.value = result.path
    toast.add({
      severity: 'success',
      summary: '数据库已备份',
      detail: result.removed > 0
        ? `${result.fileName}（已清理 ${result.removed} 个旧备份）`
        : result.fileName,
      life: 3500,
    })
    await loadBackupConfig()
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
  return path || backupConfig.value?.dir || '备份文件会保存到数据库同级的 backups 文件夹'
}

// ─── Remote Connection ─────────────────────────────────────────────────────
const remoteSupported = isDesktopRuntime()
const remoteConfig = ref<RemoteConfigState | null>(null)
const remoteEnabled = ref(false)
const remoteHost = ref('')
const remotePort = ref(String(DEFAULT_API_PORT))
const remoteErr = ref('')
const remoteTesting = ref(false)
const remoteSaving = ref(false)
const remoteTest = ref<ConnectionTestResult | null>(null)
const restartVisible = ref(false)

// Address the form currently describes; '' means local mode.
const targetApiBaseUrl = computed(() =>
  remoteEnabled.value ? composeApiBaseUrl(remoteHost.value, remotePort.value) : '',
)

const remoteDirty = computed(() => targetApiBaseUrl.value !== (remoteConfig.value?.apiBaseUrl ?? ''))

// True once the saved value differs from what this process actually booted with.
const remoteRestartRequired = computed(() => remoteConfig.value?.restartRequired ?? false)

const activeModeText = computed(() => {
  const state = remoteConfig.value
  if (!state) return '未知'
  return state.activeMode === 'remote' ? `远程连接 · ${state.activeApiBaseUrl}` : `本地模式 · ${state.activeApiBaseUrl}`
})

const remoteSourceText = computed(() => {
  const state = remoteConfig.value
  if (!state) return ''
  if (state.source === 'legacy') return `读取自安装目录的旧配置文件：${state.legacyConfigPath}`
  if (state.source === 'user') return `配置文件：${state.configPath}`
  return `尚未配置，保存后写入：${state.configPath}`
})

function applyRemoteState(state: RemoteConfigState) {
  remoteConfig.value = state
  remoteEnabled.value = !!state.apiBaseUrl
  const { host, port } = splitApiBaseUrl(state.apiBaseUrl)
  if (state.apiBaseUrl) {
    remoteHost.value = host
    remotePort.value = port
  }
}

async function loadRemoteConfig() {
  if (!remoteSupported) return
  try {
    const state = await getRemoteConfig()
    if (state) applyRemoteState(state)
  } catch (error) {
    remoteErr.value = errMsg(error, '读取远程连接配置失败')
  }
}

async function doTestConnection() {
  remoteErr.value = ''
  remoteTest.value = null
  const target = targetApiBaseUrl.value
  if (!target) {
    remoteErr.value = '请先填写服务器 IP 和端口'
    return
  }
  remoteTesting.value = true
  try {
    remoteTest.value = await testConnection(target)
  } finally {
    remoteTesting.value = false
  }
}

async function doSaveRemoteConfig() {
  remoteErr.value = ''
  if (remoteEnabled.value && !targetApiBaseUrl.value) {
    remoteErr.value = '服务器地址无效，请检查 IP 和端口'
    return
  }
  remoteSaving.value = true
  try {
    applyRemoteState(await saveRemoteConfig(targetApiBaseUrl.value))
    toast.add({
      severity: 'success',
      summary: '已保存远程连接配置',
      detail: '重启软件后生效',
      life: 3000,
    })
    restartVisible.value = true
  } catch (error) {
    remoteErr.value = errMsg(error, '保存失败')
  } finally {
    remoteSaving.value = false
  }
}

async function doRestartApp() {
  try {
    await relaunchApp()
  } catch (error) {
    restartVisible.value = false
    remoteErr.value = errMsg(error, '重启失败，请手动关闭并重新打开软件')
  }
}

onMounted(() => {
  loadPaymentMethods()
  loadStorageLocations()
  loadFeeNames()
  loadRebuildStatus()
  loadRemoteConfig()
  if (isAdmin) loadBackupConfig()
  checkLogPwdStatus()
})
</script>

<template>
  <div class="settings-page">
    <!-- Tabs Header -->
    <div class="settings-tabs-bar">
      <button
        type="button"
        class="tab-btn"
        :class="{ active: activeTab === 'general' }"
        @click="activeTab = 'general'"
      >
        <FluentIcon name="settings" :size="16" />
        <span>系统配置</span>
      </button>

      <button
        type="button"
        class="tab-btn"
        :class="{ active: activeTab === 'fields' }"
        @click="activeTab = 'fields'"
      >
        <FluentIcon name="checklist" :size="16" />
        <span>系统字段管理</span>
      </button>

      <button
        v-if="isAdmin"
        type="button"
        class="tab-btn"
        :class="{ active: activeTab === 'database' }"
        @click="activeTab = 'database'"
      >
        <FluentIcon name="database" :size="16" />
        <span>数据库管理</span>
      </button>
    </div>

    <!-- Tab 1: 系统设置 -->
    <div v-if="activeTab === 'general'" class="settings-content">
      <!-- 远程连接 Section -->
      <section class="settings-section">
        <div class="section-header">
          <div class="section-icon remote-icon"><FluentIcon name="desktop" :size="20" /></div>
          <div class="section-info">
            <h2 class="section-title">远程连接</h2>
            <p class="section-desc">开启后本机不再启动数据服务，直接连接局域网内的服务端；修改后需重启软件生效</p>
          </div>
        </div>

        <div v-if="!remoteSupported" class="remote-unsupported">
          <FluentIcon name="info" :size="16" />
          <span>当前运行环境不支持修改远程连接配置（仅桌面客户端可用）。</span>
        </div>

        <div v-else class="remote-panel">
          <div class="remote-status">
            <div class="remote-status-row">
              <span class="remote-status-label">当前运行模式</span>
              <span class="remote-status-value">{{ activeModeText }}</span>
            </div>
            <div class="remote-status-hint">{{ remoteSourceText }}</div>
          </div>

          <div v-if="remoteEnabled" class="remote-form">
            <div class="field remote-field-host">
              <label class="field-label">服务器 IP</label>
              <InputText
                v-model="remoteHost"
                placeholder="例如 192.168.31.117"
                size="small"
                class="full"
                @keyup.enter="doTestConnection"
              />
            </div>
            <div class="field remote-field-port">
              <label class="field-label">端口</label>
              <InputText
                v-model="remotePort"
                :placeholder="String(DEFAULT_API_PORT)"
                size="small"
                class="full"
                @keyup.enter="doTestConnection"
              />
            </div>
          </div>

          <div v-if="remoteEnabled && targetApiBaseUrl" class="remote-preview">
            将连接：<code>{{ targetApiBaseUrl }}</code>
          </div>

          <div
            v-if="remoteTest"
            class="remote-test-result"
            :class="remoteTest.ok && remoteTest.versionMatches ? 'is-ok' : remoteTest.ok ? 'is-warn' : 'is-error'"
          >
            <FluentIcon
              :name="remoteTest.ok && remoteTest.versionMatches
                ? 'checkmark-circle'
                : remoteTest.ok ? 'warning' : 'dismiss-circle'"
              :size="16"
            />
            <span>{{ remoteTest.message }}</span>
          </div>

          <small v-if="remoteErr" class="form-err">{{ remoteErr }}</small>

          <div v-if="remoteRestartRequired" class="remote-restart-banner">
            <FluentIcon name="warning" :size="16" />
            <span>配置已保存但尚未生效，重启软件后开始使用新的连接方式。</span>
            <Button size="small" @click="doRestartApp">
              <FluentIcon name="arrow-clockwise" :size="14" />
              <span>立即重启</span>
            </Button>
          </div>

          <!-- Bottom Footer Bar (Switch on Left, Buttons on Right) -->
          <div class="remote-bottom-bar">
            <div class="remote-toggle-row">
              <ToggleSwitch v-model="remoteEnabled" input-id="remote-enabled" />
              <label for="remote-enabled" class="remote-toggle-label">
                <span>连接远程服务端</span>
                <small>关闭则使用本机数据库</small>
              </label>
            </div>

            <div class="remote-actions">
              <Button
                severity="secondary"
                outlined
                size="small"
                :loading="remoteTesting"
                :disabled="remoteTesting || !remoteEnabled"
                @click="doTestConnection"
              >
                <FluentIcon :name="remoteTesting ? 'sync' : 'flash'" :size="14" :class="{ spin: remoteTesting }" />
                <span>测试连接</span>
              </Button>
              <Button
                size="small"
                :loading="remoteSaving"
                :disabled="remoteSaving || !remoteDirty"
                @click="doSaveRemoteConfig"
              >
                <FluentIcon :name="remoteSaving ? 'sync' : 'save'" :size="14" :class="{ spin: remoteSaving }" />
                <span>保存配置</span>
              </Button>
            </div>
          </div>
        </div>
      </section>

      <!-- 修改清空日志密码 Section -->
      <section v-if="isAdmin" class="settings-section">
        <div class="section-header">
          <div class="section-icon"><FluentIcon name="shield" :size="20" /></div>
          <div class="section-info">
            <h2 class="section-title">系统安全码管理</h2>
            <p class="section-desc">修改操作日志清空及考勤工资查看验证的管理密码</p>
          </div>
        </div>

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
      </section>
    </div>

    <!-- Tab 2: 系统字段管理 -->
    <div v-else-if="activeTab === 'fields'" class="settings-content">
      <!-- 付款方式管理 Section -->
      <section class="settings-section narrow-card">
        <div class="section-header">
          <div class="section-icon"><FluentIcon name="payment" :size="20" /></div>
          <div class="section-info">
            <h2 class="section-title">付款方式管理</h2>
            <p class="section-desc">全系统共用的付款方式；拖动可调整各处显示顺序，已产生往来记录或期初余额的不能删除</p>
          </div>
        </div>

        <draggable
          v-model="paymentMethods"
          :item-key="(method: string) => method"
          class="method-list"
          handle=".method-drag"
          ghost-class="method-ghost"
          drag-class="method-dragging"
          :animation="150"
          :disabled="orderSaving"
          @end="persistMethodOrder"
        >
          <template #item="{ element: method }">
            <div
              class="method-item"
              :class="{ 'is-locked': isMethodLocked(method) }"
              :title="methodTitle(method)"
            >
              <button
                type="button"
                class="method-drag"
                title="拖动调整顺序"
                :aria-label="`拖动调整「${method}」的顺序`"
              >
                <FluentIcon name="arrow-sort" :size="14" />
              </button>
              <span class="method-name">{{ method }}</span>
              <span v-if="isMethodLocked(method)" class="method-lock">
                <FluentIcon name="lock" :size="12" />
              </span>
              <button
                v-else
                type="button"
                class="method-remove"
                title="删除"
                @click="askDeleteMethod(method)"
              >
                <FluentIcon name="dismiss" :size="12" />
              </button>
            </div>
          </template>

          <!-- Add new：放在 footer 里跟着胶囊排版走；vuedraggable 只把 item 插槽渲染的元素标成可拖动，footer 天然不参与排序 -->
          <template #footer>
            <div v-if="!adding" class="method-add" @click="adding = true">
              <FluentIcon name="add" :size="14" class="method-icon" />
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
                text rounded size="small"
                severity="secondary"
                @click="adding = false; newMethod = ''; methodErr = ''"
              >
                <FluentIcon name="dismiss" :size="14" />
              </Button>
            </div>
            <small v-if="methodErr" class="method-err">{{ methodErr }}</small>
          </template>
        </draggable>

        <div class="method-hint">
          <FluentIcon name="info" :size="14" />
          <span>
            这里的先后顺序会同步到每日流水、进货记录和地址账本里的付款方式选项，排在第一位的是新记录的默认付款方式。
          </span>
        </div>
        <div class="method-hint">
          <FluentIcon name="info" :size="14" />
          <span>
            带锁的付款方式已被每日流水、定金、欠款流水或进货付款引用（或已记过期初余额），
            删除会让这些记录失去对应账户，因此不允许删除。
          </span>
        </div>
      </section>

      <!-- 库位：入库审核时给每行选 -->
      <section class="settings-section narrow-card">
        <div class="section-header">
          <div class="section-icon"><FluentIcon name="box" :size="20" /></div>
          <div class="section-info">
            <h2 class="section-title">库位管理</h2>
            <p class="section-desc">入库审核时选择货放在哪个库位；拖动可调整下拉里的顺序，已被入库单或批次用过的不能删除</p>
          </div>
        </div>

        <draggable
          v-model="storageLocations"
          :item-key="(name: string) => name"
          class="method-list"
          handle=".method-drag"
          ghost-class="method-ghost"
          drag-class="method-dragging"
          :animation="150"
          :disabled="locationOrderSaving"
          @end="persistLocationOrder"
        >
          <template #item="{ element: name }">
            <div
              class="method-item"
              :class="{ 'is-locked': isLocationLocked(name) }"
              :title="locationTitle(name)"
            >
              <button
                type="button"
                class="method-drag"
                title="拖动调整顺序"
                :aria-label="`拖动调整「${name}」的顺序`"
              >
                <FluentIcon name="arrow-sort" :size="14" />
              </button>
              <span class="method-name">{{ name }}</span>
              <span v-if="isLocationLocked(name)" class="method-lock">
                <FluentIcon name="lock" :size="12" />
              </span>
              <button
                v-else
                type="button"
                class="method-remove"
                title="删除"
                @click="askDeleteLocation(name)"
              >
                <FluentIcon name="dismiss" :size="12" />
              </button>
            </div>
          </template>

          <template #footer>
            <div v-if="!addingLocation" class="method-add" @click="addingLocation = true">
              <FluentIcon name="add" :size="14" class="method-icon" />
              <span class="method-name">添加库位</span>
            </div>
            <div v-else class="method-add-row">
              <InputText
                v-model="newLocation"
                placeholder="如 A-01、二楼东"
                size="small"
                class="method-add-input"
                :class="{ 'p-invalid': !!locationErr }"
                autofocus
                @keyup.enter="doAddLocation"
                @keyup.esc="cancelAddLocation"
              />
              <Button label="添加" size="small" @click="doAddLocation" />
              <Button text rounded size="small" severity="secondary" @click="cancelAddLocation">
                <FluentIcon name="dismiss" :size="14" />
              </Button>
            </div>
            <small v-if="locationErr" class="method-err">{{ locationErr }}</small>
          </template>
        </draggable>

        <div class="method-hint">
          <FluentIcon name="info" :size="14" />
          <span>
            入库时库位选填；不选则沿用这批货现在的库位。入库后库存台账会显示每个批次放在哪。
          </span>
        </div>
      </section>

      <!-- 单据费用名称：销售出库单 / 退货单的「单据费用」从这里选 -->
      <section class="settings-section narrow-card">
        <div class="section-header">
          <div class="section-icon"><FluentIcon name="money" :size="20" /></div>
          <div class="section-info">
            <h2 class="section-title">单据费用名称</h2>
            <p class="section-desc">销售出库单、退货单上可添加的费用（运费、搬运费等）；拖动可调整下拉里的顺序，已被单据用过的不能删除</p>
          </div>
        </div>

        <draggable
          v-model="feeNames"
          :item-key="(name: string) => name"
          class="method-list"
          handle=".method-drag"
          ghost-class="method-ghost"
          drag-class="method-dragging"
          :animation="150"
          :disabled="feeNameOrderSaving"
          @end="persistFeeNameOrder"
        >
          <template #item="{ element: name }">
            <div
              class="method-item"
              :class="{ 'is-locked': isFeeNameLocked(name) }"
              :title="feeNameTitle(name)"
            >
              <button
                type="button"
                class="method-drag"
                title="拖动调整顺序"
                :aria-label="`拖动调整「${name}」的顺序`"
              >
                <FluentIcon name="arrow-sort" :size="14" />
              </button>
              <span class="method-name">{{ name }}</span>
              <span v-if="isFeeNameLocked(name)" class="method-lock">
                <FluentIcon name="lock" :size="12" />
              </span>
              <button
                v-else
                type="button"
                class="method-remove"
                title="删除"
                @click="askDeleteFeeName(name)"
              >
                <FluentIcon name="dismiss" :size="12" />
              </button>
            </div>
          </template>

          <template #footer>
            <div v-if="!addingFeeName" class="method-add" @click="addingFeeName = true">
              <FluentIcon name="add" :size="14" class="method-icon" />
              <span class="method-name">添加费用名称</span>
            </div>
            <div v-else class="method-add-row">
              <InputText
                v-model="newFeeName"
                placeholder="如 运费、搬运费、上楼费"
                size="small"
                class="method-add-input"
                :class="{ 'p-invalid': !!feeNameErr }"
                autofocus
                @keyup.enter="doAddFeeName"
                @keyup.esc="cancelAddFeeName"
              />
              <Button label="添加" size="small" @click="doAddFeeName" />
              <Button text rounded size="small" severity="secondary" @click="cancelAddFeeName">
                <FluentIcon name="dismiss" :size="14" />
              </Button>
            </div>
            <small v-if="feeNameErr" class="method-err">{{ feeNameErr }}</small>
          </template>
        </draggable>

        <div class="method-hint">
          <FluentIcon name="info" :size="14" />
          <span>
            费用金额可正可负，按单据方向计入金额合计：出库单上正数是向客户多收、负数是优惠；
            退货单上正数是多退给客户、负数是从退款里扣。
          </span>
        </div>
      </section>

      <!-- 进销存参数：销售价位（负库存策略在 库存管理 › 库存预警 › 预警规则） -->
      <InventorySettingsPanel />

      <!-- 单据打印：抬头（与报价单共用）、纸张、联数等 -->
      <DocPrintSettingsPanel />
    </div>

    <!-- Tab 3: 数据库管理 -->
    <div v-else-if="activeTab === 'database' && isAdmin" class="settings-content settings-content--natural-height">
      <!-- 数据库备份 Section -->
      <section class="settings-section">
        <div class="section-header">
          <div class="section-icon backup-icon"><FluentIcon name="database" :size="20" /></div>
          <div class="section-info">
            <h2 class="section-title">数据库备份</h2>
            <p class="section-desc">备份为压缩包（.db.gz）；关闭软件时自动备份一次，当天数据没变动则跳过</p>
          </div>
        </div>

        <div class="backup-panel">
          <div class="backup-copy">
            <div class="backup-title">最近备份</div>
            <div class="backup-text">{{ formatBackupPath(lastBackupPath) }}</div>
          </div>
          <Button
            :loading="backupBusy"
            :disabled="backupBusy"
            @click="doBackupDatabase"
          >
            <FluentIcon :name="backupBusy ? 'sync' : 'save'" :size="14" :class="{ spin: backupBusy }" />
            <span>立即备份</span>
          </Button>
        </div>

        <button
          type="button"
          class="backup-settings-toggle"
          :aria-expanded="backupSettingsOpen"
          @click="backupSettingsOpen = !backupSettingsOpen"
        >
          <FluentIcon :name="backupSettingsOpen ? 'chevron-down' : 'chevron-right'" :size="12" />
          <span class="backup-settings-toggle-label">备份设置</span>
          <span class="backup-settings-toggle-summary">{{ backupSettingsSummary }}</span>
        </button>

        <div v-if="backupSettingsOpen" class="backup-settings">
          <!-- 保留份数 -->
          <div class="backup-setting-row">
            <div class="backup-setting-copy">
              <div class="backup-setting-title">保留份数</div>
              <div class="backup-setting-desc">自动与手动各保留最近这么多份，多出来的在备份完成后自动删除</div>
            </div>
            <div class="backup-setting-control">
              <InputNumber
                v-model="backupKeepInput"
                :min="1"
                :max="100"
                :use-grouping="false"
                size="small"
                class="backup-keep-input"
                :input-class="'backup-keep-field'"
                :disabled="backupConfigBusy"
              />
              <Button
                size="small"
                :disabled="backupConfigBusy || !backupKeepDirty"
                @click="applyBackupConfig({ keep: Number(backupKeepInput) })"
              >
                <FluentIcon name="checkmark" :size="14" />
                <span>保存</span>
              </Button>
            </div>
          </div>

          <!-- 备份目录 -->
          <div class="backup-setting-row">
            <div class="backup-setting-copy">
              <div class="backup-setting-title">
                备份目录
                <span v-if="backupDirIsCustom" class="backup-dir-tag">已自定义</span>
              </div>
              <div class="backup-setting-desc backup-dir-path">{{ backupConfig?.dir || '读取中…' }}</div>
              <div class="backup-setting-desc">{{ backupUsageText }}</div>
            </div>
            <div class="backup-setting-control">
              <Button
                v-if="backupDirPickable"
                severity="secondary"
                outlined
                size="small"
                :disabled="backupConfigBusy"
                @click="doPickBackupDir"
              >
                <FluentIcon name="folder" :size="14" />
                <span>更改目录</span>
              </Button>
              <Button
                v-if="backupDirPickable"
                severity="secondary"
                text
                size="small"
                title="在资源管理器中打开"
                :disabled="backupConfigBusy"
                @click="doOpenBackupDir"
              >
                <FluentIcon name="open" :size="14" />
              </Button>
              <Button
                v-if="backupDirIsCustom"
                severity="secondary"
                text
                size="small"
                :disabled="backupConfigBusy"
                @click="doResetBackupDir"
              >
                <span>恢复默认</span>
              </Button>
            </div>
          </div>

          <div v-if="!backupDirPickable" class="backup-hint">
            <FluentIcon name="info" :size="14" />
            <span>当前运行环境无法选择目录（仅桌面客户端可用），备份仍写入上面显示的路径。</span>
          </div>

          <div class="backup-hint">
            <FluentIcon name="info" :size="14" />
            <span>恢复数据时，先把 .db.gz 解压成 .db，再替换数据库文件。</span>
          </div>
        </div>
      </section>

      <!-- 数据库维护 Section -->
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

    <Dialog v-model:visible="restartVisible" modal :draggable="false" header="重启软件以生效"
            :style="{ width: '440px' }">
      <div class="password-form">
        <p class="dialog-desc">
          远程连接配置已保存，需要重启软件才会生效。
        </p>
        <div class="restart-target">
          <span class="restart-target-label">重启后连接</span>
          <code>{{ remoteConfig?.apiBaseUrl || '本机数据库（本地模式）' }}</code>
        </div>
      </div>
      <template #footer>
        <Button label="稍后重启" severity="secondary" text @click="restartVisible = false" />
        <Button @click="doRestartApp">
          <FluentIcon name="arrow-clockwise" :size="14" />
          <span>立即重启</span>
        </Button>
      </template>
    </Dialog>
  </div>
</template>

<style scoped>
.settings-page {
  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--color-canvas, #f8f6f0);
  overflow-y: auto;
  font-family: var(--font-sans);
}

/* Tabs Bar */
.settings-tabs-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 24px;
  background: var(--color-canvas-card, #ffffff);
  border-bottom: 1px solid var(--color-mute, #d8d3c5);
  flex-shrink: 0;
}

.tab-btn {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 13px 18px;
  border: none;
  background: transparent;
  border-bottom: 2px solid transparent;
  font-family: var(--font-sans);
  font-size: 14px;
  font-weight: 600;
  color: var(--color-body-mid, #525252);
  cursor: pointer;
  transition: all 0.18s ease;
  margin-bottom: -1px;
}

.tab-btn i {
  font-size: 16px;
  color: var(--color-ink-faint, #64748B);
  transition: color 0.18s ease;
}

.tab-btn:hover {
  color: var(--color-ink, #201515);
}

.tab-btn:hover i {
  color: var(--color-body, #383838);
}

.tab-btn.active {
  color: var(--color-primary, #ff4f00);
  border-bottom-color: var(--color-primary, #ff4f00);
  font-weight: 600;
}

.tab-btn.active i {
  color: var(--color-primary, #ff4f00);
}

.settings-content {
  padding: 24px;
  max-width: 1200px;
  width: 100%;
  box-sizing: border-box;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(440px, 1fr));
  gap: 20px;
  align-items: stretch;
}

/*
 * 默认让同一行的卡片等高：系统配置那一屏的两张卡片靠 margin-top:auto 把底部操作条
 * 对齐，等高是前提。数据库这一屏没有底部操作条，两张卡片内容量又差很多，
 * 等高只会让「数据库维护」下半截空着，所以这一屏让卡片各按自身高度排。
 */
.settings-content--natural-height {
  align-items: start;
}

/* Section */
.settings-section {
  background: var(--color-canvas-card, #fff);
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-lg, 12px);
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  box-shadow: var(--shadow-card, 0 1px 3px rgba(32, 21, 21, .06));
  transition: box-shadow 0.2s ease, border-color 0.2s ease;
}

.settings-section:hover {
  box-shadow: 0 4px 14px rgba(32, 21, 21, 0.08);
  border-color: var(--color-primary, #ff4f00);
}

.settings-section.narrow-card {
  max-width: 580px;
}

.danger-section {
  border-color: var(--status-danger-border, #fecaca);
}

.danger-section:hover {
  border-color: var(--status-danger-solid, #dc2626);
}

.section-header {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--color-border-subtle, #eae5d9);
}
.section-icon {
  width: 34px;
  height: 34px;
  background: var(--color-primary-soft, #fff3ec);
  border-radius: var(--radius-md, 8px);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.section-icon i {
  font-size: 17px;
  color: var(--color-primary, #ff4f00);
}
.danger-icon {
  background: var(--status-danger-bg, #fef2f2);
}
.danger-icon i {
  color: var(--status-danger-solid, #dc2626);
}
.backup-icon {
  background: var(--status-success-bg, #f0fdf4);
}
.backup-icon i {
  color: var(--status-success-solid, #16a34a);
}
.section-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.section-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--color-ink, #201515);
  margin: 0;
}
.section-desc {
  font-size: 12px;
  color: var(--color-body-mid, #525252);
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
  padding: 0 6px 0 4px;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-md, 8px);
  background: var(--color-canvas-card, #fff);
  font-size: 13px;
  color: var(--color-ink, #201515);
  transition: all .15s;
}
.method-item:hover {
  border-color: var(--color-primary, #ff4f00);
  background: var(--color-primary-soft, #fff3ec);
}

/* 拖动手柄：默认淡一点，hover 到胶囊上才明显，避免一排胶囊显得很吵 */
.method-drag {
  width: 20px;
  height: 22px;
  border: none;
  border-radius: var(--radius-sm, 4px);
  background: transparent;
  color: var(--color-ink-faint, #64748B);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: grab;
  opacity: .55;
  transition: opacity .12s, color .12s;
  flex-shrink: 0;
}
.method-item:hover .method-drag { opacity: 1; color: var(--color-primary, #ff4f00); }
.method-drag:active { cursor: grabbing; }
.method-drag i { font-size: 14px; }

/* 拖动中：原位留一个淡色占位，跟随鼠标的那个略微抬起 */
.method-ghost {
  opacity: .4;
  border-style: dashed;
  border-color: var(--color-primary, #ff4f00);
  background: var(--color-primary-soft, #fff3ec);
}
.method-dragging {
  box-shadow: 0 6px 16px rgba(32, 21, 21, .16);
}

.method-icon {
  font-size: 15px;
  color: var(--color-primary, #ff4f00);
  flex-shrink: 0;
}

.method-name {
  font-weight: 600;
  white-space: nowrap;
}

.method-remove {
  width: 22px;
  height: 22px;
  border: none;
  border-radius: var(--radius-sm, 4px);
  background: transparent;
  color: var(--color-body-mid, #525252);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  opacity: 0;
  transition: all .12s;
  flex-shrink: 0;
}
.method-item:hover .method-remove { opacity: 1; }
.method-remove:hover { background: var(--status-danger-bg, #fef2f2); color: var(--status-danger-solid, #dc2626); }
.method-remove i { font-size: 12px; }

/* 已被往来记录引用：不再有删除入口，样式上也要一眼看出来是锁定的 */
.method-item.is-locked {
  background: var(--color-canvas-soft, #f4efe9);
  border-style: dashed;
  color: var(--color-body-mid, #525252);
  cursor: not-allowed;
}
.method-item.is-locked:hover {
  border-color: var(--color-mute, #d8d3c5);
  background: var(--color-canvas-soft, #f4efe9);
}
.method-item.is-locked .method-icon {
  color: var(--color-body-mid, #525252);
}

.method-lock {
  width: 22px;
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--color-ink-faint, #64748B);
  flex-shrink: 0;
}
.method-lock i { font-size: 12px; }

.method-hint {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--color-border-subtle, #eae5d9);
  font-size: 12px;
  line-height: 1.6;
  color: var(--color-body-mid, #525252);
}
.method-hint i {
  margin-top: 2px;
  flex-shrink: 0;
}

/* 「添加付款方式」在 draggable 的 footer 里，不再复用 .method-item，胶囊底样式自己带 */
.method-add {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 14px;
  border: 1px dashed var(--color-mute, #d8d3c5);
  border-radius: var(--radius-md, 8px);
  background: var(--color-canvas-card, #fff);
  font-size: 13px;
  color: var(--color-primary, #ff4f00);
  cursor: pointer;
  transition: all .15s;
}
.method-add:hover {
  border-color: var(--color-primary, #ff4f00);
  background: var(--color-primary-soft, #fff3ec);
}
.method-add .method-icon { color: var(--color-primary, #ff4f00); }
.method-add .method-name { color: var(--color-primary, #ff4f00); font-weight: 600; }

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
  color: var(--status-danger-solid, #dc2626);
  font-size: 12px;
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
  font-size: 14px;
  font-weight: 600;
  color: var(--status-danger-text, #991b1b);
}
.danger-text {
  margin-top: 4px;
  font-size: 12px;
  color: var(--status-danger-text, #7f1d1d);
}
.backup-panel {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 14px 16px;
  border: 1px solid var(--status-success-border, #bbf7d0);
  border-radius: var(--radius-md, 8px);
  background: var(--status-success-bg, #f0fdf4);
}
.backup-copy {
  min-width: 0;
}
.backup-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--status-success-text, #166534);
}
.backup-text {
  margin-top: 4px;
  font-size: 12px;
  color: var(--status-success-text, #166534);
  word-break: break-all;
}

/* 备份保留策略与目录 */
.backup-settings-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  margin-top: 12px;
  padding: 6px 8px;
  border: none;
  border-radius: var(--radius-md, 8px);
  background: transparent;
  color: var(--color-body-mid, #525252);
  font-family: var(--font-sans);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  transition: background-color .12s ease;
}

.backup-settings-toggle:hover {
  background: var(--color-canvas-soft, #f4efe9);
}

.backup-settings-toggle-label {
  font-size: 13px;
  font-weight: 600;
  color: var(--color-ink, #201515);
  flex-shrink: 0;
}

/* 折叠时也要能一眼看到当前保留份数和占用，不然还得展开一次才知道 */
.backup-settings-toggle-summary {
  margin-left: auto;
  text-align: right;
  color: var(--color-body-mid, #525252);
}

.backup-settings {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 4px;
}

.backup-setting-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 14px;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-md, 8px);
  background: var(--color-canvas-soft, #f8f6f0);
}

.backup-setting-copy {
  min-width: 0;
}

.backup-setting-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  color: var(--color-ink, #201515);
}

.backup-setting-desc {
  margin-top: 3px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--color-body-mid, #525252);
}

.backup-dir-path {
  word-break: break-all;
  font-family: var(--font-mono);
  color: var(--color-ink, #201515);
}

.backup-dir-tag {
  padding: 1px 6px;
  border-radius: var(--radius-sm, 4px);
  background: var(--fui-brand-subtle, #EBF3FC);
  color: var(--fui-brand, #0F6CBD);
  font-size: 11px;
  font-weight: 600;
}

.backup-setting-control {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.backup-keep-input {
  width: 84px;
}

.backup-keep-input :deep(.backup-keep-field) {
  width: 100%;
}

.backup-hint {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--color-body-mid, #525252);
}
.password-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.dialog-desc {
  margin: 0;
  font-size: 13px;
  color: var(--color-body-mid, #525252);
  line-height: 1.6;
}
.settings-body {
  display: flex;
  flex-direction: column;
  flex: 1;
  gap: 10px;
  margin-top: 2px;
}
.field-row {
  display: flex;
  gap: 12px;
}
.field-row .field {
  flex: 1;
  min-width: 0;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.field-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--color-body, #383838);
}
.full {
  width: 100%;
}
.form-err {
  color: var(--status-danger-solid, #dc2626);
  font-size: 12px;
}
.password-unset-hint {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-radius: var(--radius-md, 6px);
  background: var(--fui-brand-subtle, #EBF3FC);
  border: 1px solid var(--fui-brand-border, #B4D6FA);
  color: var(--fui-brand, #0F6CBD);
  font-size: 12px;
  line-height: 1.5;
  margin-bottom: 4px;
}
.req {
  color: var(--status-danger-solid, #dc2626);
  font-weight: 700;
}
.pwd-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  margin-top: auto;
  padding-top: 10px;
  border-top: 1px solid var(--color-border-subtle, #eae5d9);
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
  font-size: 13px;
  line-height: 1.5;
}
.rebuild-warning i {
  margin-top: 2px;
  font-size: 16px;
  flex-shrink: 0;
}
.remote-icon {
  background: var(--color-primary-soft, #fff3ec);
}
.remote-icon i {
  color: var(--color-primary, #ff4f00);
}
.remote-unsupported {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 14px;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-md, 8px);
  background: var(--color-canvas-soft, #f4efe9);
  color: var(--color-body-mid, #525252);
  font-size: 13px;
}
.remote-panel {
  display: flex;
  flex-direction: column;
  flex: 1;
  gap: 10px;
}
.remote-status {
  padding: 8px 12px;
  border: 1px solid var(--status-info-border, #bfdbfe);
  border-radius: var(--radius-md, 8px);
  background: var(--status-info-bg, #f0f7ff);
}
.remote-status-row {
  display: flex;
  align-items: baseline;
  gap: 10px;
}
.remote-status-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--color-body, #383838);
  flex-shrink: 0;
}
.remote-status-value {
  font-size: 13px;
  font-weight: 600;
  color: var(--status-info-text, #1d4ed8);
  word-break: break-all;
  font-family: var(--font-mono);
}
.remote-status-hint {
  margin-top: 6px;
  font-size: 12px;
  color: var(--color-body-mid, #525252);
  word-break: break-all;
}
.remote-toggle-row {
  display: flex;
  align-items: center;
  gap: 10px;
}
.remote-toggle-label {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 13px;
  font-weight: 600;
  color: var(--color-ink, #201515);
  cursor: pointer;
}
.remote-toggle-label small {
  font-weight: 400;
  font-size: 12px;
  color: var(--color-body-mid, #525252);
}
.remote-form {
  display: flex;
  gap: 12px;
  align-items: flex-end;
}
.remote-field-host {
  flex: 1;
  min-width: 0;
}
.remote-field-port {
  width: 120px;
  flex-shrink: 0;
}
.remote-preview {
  font-size: 12px;
  color: var(--color-body-mid, #525252);
}
.remote-preview code {
  padding: 2px 6px;
  border-radius: var(--radius-sm, 4px);
  background: var(--color-canvas-soft, #f4efe9);
  color: var(--color-ink, #201515);
  font-size: 12px;
  font-family: var(--font-mono);
}
.remote-test-result {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--radius-md, 8px);
  border: 1px solid;
  font-size: 13px;
  line-height: 1.5;
}
.remote-test-result i {
  margin-top: 2px;
  font-size: 15px;
  flex-shrink: 0;
}
.remote-test-result.is-ok {
  border-color: var(--status-success-border, #bbf7d0);
  background: var(--status-success-bg, #f0fdf4);
  color: var(--status-success-text, #15803d);
}
.remote-test-result.is-warn {
  border-color: var(--status-warning-border, #fde68a);
  background: var(--status-warning-bg, #fffbeb);
  color: var(--status-warning-text, #b45309);
}
.remote-test-result.is-error {
  border-color: var(--status-danger-border, #fecaca);
  background: var(--status-danger-bg, #fef2f2);
  color: var(--status-danger-text, #b91c1c);
}
.remote-restart-banner {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--status-warning-border, #fde68a);
  border-radius: var(--radius-md, 8px);
  background: var(--status-warning-bg, #fffbeb);
  color: var(--status-warning-text, #b45309);
  font-size: 13px;
}
.remote-restart-banner i {
  font-size: 16px;
  flex-shrink: 0;
}
.remote-restart-banner span {
  flex: 1;
}
.remote-bottom-bar {
  margin-top: auto;
  padding-top: 10px;
  border-top: 1px solid var(--color-border-subtle, #eae5d9);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.remote-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}
.restart-target {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-md, 8px);
  background: var(--color-canvas-soft, #f4efe9);
}
.restart-target-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--color-body, #383838);
  flex-shrink: 0;
}
.restart-target code {
  font-size: 12px;
  color: var(--color-ink, #201515);
  word-break: break-all;
  font-family: var(--font-mono);
}

/* ═══════════════════════════════════════════════════
   DARK THEME
   这一屏的配色全部走 variables.css 的 --color-* / --status-* 兼容层，表面色和
   文字色在 .dark 下已有暗色取值（上面几处写死的 #fff 已换成 --color-canvas-card），
   剩下两类得单独收拾。都只在暗色下覆盖，浅色外观一行不动。

   .password-form 一起列出来：三个 Dialog 被 teleport 到 body，跑到 .settings-page
   外面去了，只挂在 .settings-page 上的变量够不着它们。
═══════════════════════════════════════════════════ */
.dark .settings-page,
.dark .password-form {
  /* 1) --color-primary 在暗色下被映射成近白（--primary-bg: #EDEDED，那是全局暗色
        主按钮底色）。标签页下划线、区块图标、卡片与胶囊的 hover 描边都用它，
        在深色面板上会刷出一道道白线。换成站内暗色品牌蓝，取值对齐 fluent-tokens。 */
  --color-primary: var(--fui-brand, #479EF5);
  --color-primary-hover: var(--fui-brand-hover, #62ABF5);
  --color-primary-soft: var(--fui-brand-subtle, #0E2942);

  /* 2) --status-*-text 在 variables.css 的 .dark 里没有重定义，仍是浅色模式的深色
        文字（如 --red-600 #C72525）；而 --status-*-bg 靠 --red-50 等已经被调暗，
        深红字压在深红底上基本看不清（数据库维护卡片、连接测试结果、重建警告）。 */
  --status-danger-text: var(--fui-danger-fg, #F8727E);
  --status-success-text: var(--fui-success-fg, #54B054);
  --status-warning-text: var(--fui-warning-fg, #FCE183);
  --status-info-text: var(--fui-info-fg, #6EB3F7);
}

/* 卡片 hover 的投影是按浅色底调的（rgba(32,21,21,.08)），暗底上等于没有；
   描边变亮已经给了反馈，这里把投影补深一档，保持"浮起来"的手感。 */
.dark .settings-section:hover {
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.45);
}
</style>
