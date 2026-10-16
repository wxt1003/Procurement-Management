<script setup lang="ts">
/** 远程连接：本机作为客户端连局域网里的服务端。是每台电脑自己的设置（写本机配置文件），所有人可用 */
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
import { useSectionCollapse } from './useSectionCollapse'

const { sectionOpen, toggleSection } = useSectionCollapse()
const toast = useToast()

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

onMounted(loadRemoteConfig)
</script>

<template>
  <section class="settings-section" :class="{ 'is-collapsed': !sectionOpen }">
    <div class="section-header section-header--toggle" role="button" tabindex="0" :aria-expanded="sectionOpen" @click="toggleSection" @keydown.enter.prevent="toggleSection" @keydown.space.prevent="toggleSection">
      <div class="section-icon remote-icon"><FluentIcon name="desktop" :size="20" /></div>
      <div class="section-info">
        <h2 class="section-title">远程连接</h2>
        <p class="section-desc">开启后本机不再启动数据服务，直接连接局域网内的服务端；修改后需重启软件生效</p>
      </div>
      <FluentIcon :name="sectionOpen ? 'chevron-down' : 'chevron-right'" :size="16" class="section-chevron" />
    </div>
    <!-- display: contents：展开时版面和没有这层一样；收起时 v-show 整块藏掉 -->
    <div v-show="sectionOpen" class="section-body">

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
    </div>
  </section>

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
</template>

<style scoped src="./settings-section.css"></style>
<style scoped>
.remote-icon {
  background: var(--fui-brand-subtle);
}

.remote-icon i {
  color: var(--fui-brand);
}

.remote-unsupported {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 14px;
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
