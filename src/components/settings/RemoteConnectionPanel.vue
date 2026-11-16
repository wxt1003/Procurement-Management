<script setup lang="ts">
/**
 * 远程连接表单：本机作为客户端连局域网里的服务端。是每台电脑自己的设置（写本机配置文件），所有人可用。
 * 设置页的「远程连接」卡片和登录页的「连接设置」弹窗共用——服务端连不上时进不了设置页，只能在登录页改
 */
import { computed, onMounted, ref } from 'vue'
import { useToast } from 'primevue/usetoast'
import InputText from 'primevue/inputtext'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import ToggleSwitch from 'primevue/toggleswitch'
import {
  isDesktopRuntime, getRemoteConfig, saveRemoteConfig, relaunchApp,
  composeApiBaseUrl, splitApiBaseUrl, testConnection,
  DEFAULT_API_PORT,
} from '../../services/remoteConfigService'
import type { ConnectionTestResult, RemoteConfigState } from '../../services/remoteConfigService'
import { errMsg } from '../../utils/errors'

const props = withDefaults(defineProps<{
  /** 放在登录页里时要传：登录页整页 z-index 9999，弹窗默认层级会被盖在下面 */
  dialogBaseZIndex?: number
}>(), { dialogBaseZIndex: 0 })

const toast = useToast()

const remoteSupported = isDesktopRuntime()
const remoteConfig = ref<RemoteConfigState | null>(null)
const remoteEnabled = ref(false)
const remoteHost = ref('')
const remotePort = ref(String(DEFAULT_API_PORT))
const connectionPassword = ref('')
const hostPassword = ref('')
const savedHostPassword = ref('')
const showHostPassword = ref(false)
const hostSaving = ref(false)
const remoteErr = ref('')
const remoteTesting = ref(false)
const remoteSaving = ref(false)
const remoteTest = ref<ConnectionTestResult | null>(null)
const restartVisible = ref(false)

// Address the form currently describes; '' means local mode.
const targetApiBaseUrl = computed(() =>
  remoteEnabled.value ? composeApiBaseUrl(remoteHost.value, remotePort.value) : '',
)

const remoteDirty = computed(() => targetApiBaseUrl.value !== (remoteConfig.value?.apiBaseUrl ?? '') || !!connectionPassword.value)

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
    if (state?.activeMode === 'local') {
      hostPassword.value = await window.desktop!.getHostConnectionPassword()
      savedHostPassword.value = hostPassword.value
    }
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
    remoteTest.value = await testConnection(target, connectionPassword.value || undefined)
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
    applyRemoteState(await saveRemoteConfig(targetApiBaseUrl.value, connectionPassword.value || undefined))
    connectionPassword.value = ''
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

async function saveHostPassword() {
  if (hostSaving.value) return
  hostSaving.value = true
  remoteErr.value = ''
  try {
    await window.desktop!.saveHostConnectionPassword(hostPassword.value)
    savedHostPassword.value = hostPassword.value
    toast.add({ severity: 'success', summary: '连接密码已更新', detail: '其他客户端需在连接设置中更新密码后重连', life: 4000 })
  } catch (error) { remoteErr.value = errMsg(error, '保存连接密码失败') }
  finally { hostSaving.value = false }
}

async function copyHostPassword() {
  if (hostPassword.value !== savedHostPassword.value) {
    remoteErr.value = '请先保存连接密码，再复制给客户端'
    return
  }
  try {
    await navigator.clipboard.writeText(hostPassword.value)
    toast.add({ severity: 'success', summary: '已复制连接密码', life: 2000 })
  } catch { remoteErr.value = '复制失败，请显示密码后手动复制' }
}

async function doRestartApp() {
  try {
    await relaunchApp()
  } catch (error) {
    restartVisible.value = false
    remoteErr.value = errMsg(error, '重启失败，请手动关闭并重新打开软件')
  }
}

onMounted(loadRemoteConfig)
</script>

<template>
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

    <form v-if="remoteConfig?.activeMode === 'local'" class="host-password-section" method="post" aria-label="服务端连接密码" @submit.prevent="saveHostPassword">
      <div class="field">
        <label for="host-connection-password" class="field-label">服务端连接密码</label>
        <InputText id="host-connection-password" v-model="hostPassword" :type="showHostPassword ? 'text' : 'password'"
          name="host-connection-password" autocomplete="new-password" required minlength="8" maxlength="128" pattern="[!-~]{8,128}"
          :spellcheck="false" :disabled="hostSaving" size="small" class="full"
          aria-describedby="host-connection-help" />
        <small id="host-connection-help">客户端连接此主机时使用，与系统账号密码独立。8–128 位字母、数字或符号，不含空格。</small>
      </div>
      <div class="remote-actions">
        <Button type="button" size="small" severity="secondary" outlined :aria-pressed="showHostPassword" @click="showHostPassword = !showHostPassword">{{ showHostPassword ? '隐藏密码' : '显示密码' }}</Button>
        <Button type="button" size="small" severity="secondary" outlined @click="copyHostPassword">复制密码</Button>
        <Button type="submit" size="small" :loading="hostSaving" :disabled="hostSaving || hostPassword === savedHostPassword">保存连接密码</Button>
      </div>
    </form>

    <form class="remote-settings-form" method="post" aria-label="远程连接设置" @submit.prevent="doSaveRemoteConfig">
    <div v-if="remoteEnabled" class="remote-form">
      <div class="field remote-field-host">
        <label for="remote-host" class="field-label">服务器 IP</label>
        <InputText
          id="remote-host"
          name="remote-host"
          required
          v-model="remoteHost"
          placeholder="例如 192.168.31.117"
          size="small"
          class="full"
        />
      </div>
      <div class="field remote-field-port">
        <label for="remote-port" class="field-label">端口</label>
        <InputText
          id="remote-port"
          name="remote-port"
          v-model="remotePort"
          :placeholder="String(DEFAULT_API_PORT)"
          size="small"
          class="full"
        />
      </div>
      <div class="field remote-field-password">
        <label for="remote-connection-password" class="field-label">连接密码</label>
        <InputText id="remote-connection-password" v-model="connectionPassword" type="password" autocomplete="current-password"
          name="remote-connection-password" :required="!remoteConfig?.connectionPasswordSet || targetApiBaseUrl !== remoteConfig?.apiBaseUrl" minlength="8" maxlength="128" pattern="[!-~]{8,128}"
          :spellcheck="false" size="small" class="full" :placeholder="remoteConfig?.connectionPasswordSet ? '已保存，留空保留原密码' : '请输入服务端提供的连接密码'"
          aria-describedby="remote-connection-help" />
        <small id="remote-connection-help">在服务端主机的连接设置中查看。更换服务器地址时需重新填写。</small>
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
      <Button type="button" size="small" @click="doRestartApp">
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
          type="button"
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
          type="submit"
          size="small"
          :loading="remoteSaving"
          :disabled="remoteSaving || !remoteDirty"
        >
          <FluentIcon :name="remoteSaving ? 'sync' : 'save'" :size="14" :class="{ spin: remoteSaving }" />
          <span>保存配置</span>
        </Button>
      </div>
    </div>
    </form>
  </div>

  <Dialog v-model:visible="restartVisible" modal :draggable="false" header="重启软件以生效"
          :base-z-index="props.dialogBaseZIndex" :style="{ width: '440px' }">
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
      <Button size="small" label="稍后重启" severity="secondary" text @click="restartVisible = false" />
      <Button size="small" @click="doRestartApp">
        <FluentIcon name="arrow-clockwise" :size="14" />
        <span>立即重启</span>
      </Button>
    </template>
  </Dialog>
</template>

<style scoped src="./settings-section.css"></style>
<style scoped>
.host-password-section { display: grid; gap: 12px; padding-block: 16px; }
.host-password-section .remote-actions { flex-wrap: wrap; }
.remote-settings-form { display: flex; flex-direction: column; gap: 10px; }
.host-password-section small, .remote-field-password small { color: var(--fui-text-2); font-size: 12px; line-height: 1.6; }
.remote-field-password { grid-column: 1 / -1; }
.remote-unsupported {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-2);
  color: var(--fui-text-3);
  font-size: var(--fui-fs-base);
}

.remote-panel {
  display: flex;
  flex-direction: column;
  flex: 1;
  gap: 10px;
}

.remote-status {
  padding: 8px 12px;
  border: 1px solid var(--fui-info-stroke);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-info-bg);
}

.remote-status-row {
  display: flex;
  align-items: baseline;
  gap: 10px;
}

.remote-status-label {
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  color: var(--fui-text-2);
  flex-shrink: 0;
}

.remote-status-value {
  font-size: var(--fui-fs-base);
  font-weight: 600;
  color: var(--fui-info-fg);
  word-break: break-all;
  font-family: var(--fui-font-number);
}

.remote-status-hint {
  margin-top: 6px;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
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
  font-size: var(--fui-fs-base);
  font-weight: 600;
  color: var(--fui-text-1);
  cursor: pointer;
}

.remote-toggle-label small {
  font-weight: 400;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}

.remote-form {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 120px;
  gap: 12px;
  align-items: end;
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
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}

.remote-preview code {
  padding: 2px 6px;
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-2);
  color: var(--fui-text-1);
  font-size: var(--fui-fs-sm);
  font-family: var(--fui-font-number);
}

.remote-test-result {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--fui-radius-lg);
  border: 1px solid;
  font-size: var(--fui-fs-base);
  line-height: 1.5;
}

.remote-test-result i {
  margin-top: 2px;
  font-size: var(--fui-fs-lg);
  flex-shrink: 0;
}

.remote-test-result.is-ok {
  border-color: var(--fui-success-stroke);
  background: var(--fui-success-bg);
  color: var(--fui-success-fg);
}

.remote-test-result.is-warn {
  border-color: var(--fui-warning-stroke);
  background: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
}

.remote-test-result.is-error {
  border-color: var(--fui-danger-stroke);
  background: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
}

.remote-restart-banner {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--fui-warning-stroke);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
  font-size: var(--fui-fs-base);
}

.remote-restart-banner i {
  font-size: var(--fui-fs-lg);
  flex-shrink: 0;
}

.remote-restart-banner span {
  flex: 1;
}

.remote-bottom-bar {
  margin-top: auto;
  padding-top: 10px;
  border-top: 1px solid var(--fui-stroke-2);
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
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-2);
}

.restart-target-label {
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  color: var(--fui-text-2);
  flex-shrink: 0;
}

.restart-target code {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-1);
  word-break: break-all;
  font-family: var(--fui-font-number);
}
</style>
