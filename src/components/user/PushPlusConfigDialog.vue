<script setup lang="ts">
/**
 * PushPlus 微信备忘推送配置弹窗（支持个人自配与管理员代操作员配置）。
 * 采用原生 <dialog> 顶层模态，可干净叠放在备忘录浮窗或个人信息弹窗之上。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, useId, watch } from 'vue'
import {
  getMyPushConfig,
  getUserPushConfig,
  saveMyPushConfig,
  saveUserPushConfig,
  testMyPushConfig,
  testUserPushConfig,
} from '../../services/authService'
import { useAppToast } from '../../composables/useAppToast'
import { errMsg } from '../../utils/errors'
import type { UserPushConfig } from '../../../backend/models'

const PRESET_CHANNELS = [
  { value: 'clawbot', label: '微信 ClawBot（推荐，clawbot）' },
  { value: 'wechat', label: '微信公众号（wechat）' },
  { value: 'cp', label: '企业微信（cp）' },
  { value: 'webhook', label: '第三方 Webhook（webhook）' },
  { value: 'mail', label: '邮件（mail）' },
] as const

const props = defineProps<{
  visible: boolean
  /** 传入则以管理员身份配置该操作员；不传则配置当前登录用户自己 */
  targetUser?: { id: number; displayName: string; username?: string } | null
}>()

const emit = defineEmits<{
  close: []
  saved: [config: UserPushConfig]
}>()

const appToast = useAppToast()
const titleId = useId()
const dialogRef = ref<HTMLDialogElement | null>(null)
const tokenInputRef = ref<HTMLInputElement | null>(null)

const loading = ref(false)
const saving = ref(false)
const testing = ref(false)
const showToken = ref(false)
const feedback = ref<{ tone: 'success' | 'error'; text: string } | null>(null)

const form = reactive({
  enabled: true,
  token: '',
  channelMode: 'clawbot',
  customChannel: '',
})

const isAdminTarget = computed(() => Boolean(props.targetUser && props.targetUser.id > 0))
const effectiveChannel = computed(() =>
  (form.channelMode === '__custom__' ? form.customChannel.trim().toLowerCase() : form.channelMode) || 'clawbot',
)

function applyLoadedConfig(cfg: UserPushConfig) {
  form.enabled = cfg.enabled
  form.token = cfg.token || ''
  const ch = (cfg.channel || 'clawbot').trim().toLowerCase()
  if (PRESET_CHANNELS.some(item => item.value === ch)) {
    form.channelMode = ch
    form.customChannel = ''
  } else {
    form.channelMode = '__custom__'
    form.customChannel = ch
  }
}

async function loadConfig() {
  loading.value = true
  feedback.value = null
  showToken.value = false
  try {
    const cfg = isAdminTarget.value && props.targetUser
      ? await getUserPushConfig(props.targetUser.id)
      : await getMyPushConfig()
    applyLoadedConfig(cfg)
  } catch (error) {
    feedback.value = { tone: 'error', text: `读取配置失败：${errMsg(error)}` }
  } finally {
    loading.value = false
  }
}

function validateBeforeAction(requireToken: boolean): string {
  const token = form.token.trim()
  if (requireToken && !token) return '请先填写 PushPlus Token'
  if (token.length > 128) return 'PushPlus Token 长度不能超过 128 位'
  if (/\s/.test(token)) return 'PushPlus Token 不能包含空格或换行'
  const ch = effectiveChannel.value
  if (!/^[a-z0-9_-]{1,32}$/.test(ch)) return '推送渠道仅支持字母、数字、下划线或短横线'
  return ''
}

async function handleTest() {
  if (testing.value || saving.value) return
  const err = validateBeforeAction(true)
  if (err) {
    feedback.value = { tone: 'error', text: err }
    return
  }
  testing.value = true
  feedback.value = null
  try {
    const payload = { token: form.token.trim(), channel: effectiveChannel.value }
    const res = isAdminTarget.value && props.targetUser
      ? await testUserPushConfig(props.targetUser.id, payload)
      : await testMyPushConfig(payload)
    feedback.value = {
      tone: 'success',
      text: `测试消息已通过 ${res.channel} 发出，请查看手机微信确认是否收到`,
    }
  } catch (error) {
    feedback.value = { tone: 'error', text: errMsg(error) }
  } finally {
    testing.value = false
  }
}

async function handleSave() {
  if (saving.value || testing.value) return
  const err = validateBeforeAction(false)
  if (err) {
    feedback.value = { tone: 'error', text: err }
    return
  }
  saving.value = true
  feedback.value = null
  try {
    const payload: UserPushConfig = {
      token: form.token.trim(),
      channel: effectiveChannel.value,
      enabled: form.enabled,
    }
    const saved = isAdminTarget.value && props.targetUser
      ? await saveUserPushConfig(props.targetUser.id, payload)
      : await saveMyPushConfig(payload)
    const statusLabel = saved.token ? (saved.enabled ? `已启用 (${saved.channel})` : '已暂停') : '已清空 Token'
    appToast.success(
      isAdminTarget.value && props.targetUser
        ? `已保存 ${props.targetUser.displayName} 的微信推送配置`
        : '微信推送配置已保存',
      statusLabel,
      2500,
    )
    emit('saved', saved)
    requestClose()
  } catch (error) {
    feedback.value = { tone: 'error', text: errMsg(error) }
  } finally {
    saving.value = false
  }
}

// ── 原生 <dialog> 顶层控制 ──
function syncDialogState(open: boolean) {
  const el = dialogRef.value
  if (!el) return
  if (open) {
    if (!el.open) el.showModal()
    void loadConfig().then(() => nextTick(() => tokenInputRef.value?.focus()))
  } else if (el.open) {
    el.close()
  }
}

function requestClose() {
  const el = dialogRef.value
  if (el?.open) el.close()
  else emit('close')
}

function onNativeClose() {
  if (dialogRef.value) dialogRef.value.returnValue = ''
  if (props.visible) emit('close')
}

/* closedby="any" 缺失时的外部点击关闭兜底 */
let pressedOutside = false
const needsClosedbyFallback = typeof HTMLDialogElement !== 'undefined' && !('closedBy' in HTMLDialogElement.prototype)

function isOutsideDialog(e: PointerEvent, dialog: HTMLDialogElement) {
  const r = dialog.getBoundingClientRect()
  return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom
}

function onPointerDown(e: PointerEvent) {
  if (!needsClosedbyFallback || !dialogRef.value) return
  pressedOutside = isOutsideDialog(e, dialogRef.value)
}

function onPointerUp(e: PointerEvent) {
  if (!needsClosedbyFallback || !dialogRef.value) return
  if (pressedOutside && isOutsideDialog(e, dialogRef.value)) requestClose()
  pressedOutside = false
}

watch(() => props.visible, open => syncDialogState(open))

onMounted(() => {
  if (props.visible) syncDialogState(true)
})

onBeforeUnmount(() => {
  if (dialogRef.value?.open) dialogRef.value.close()
})
</script>

<template>
  <dialog
    ref="dialogRef"
    class="pp-dialog"
    closedby="any"
    :aria-labelledby="titleId"
    @close="onNativeClose"
    @pointerdown="onPointerDown"
    @pointerup="onPointerUp"
  >
    <header class="pp-head">
      <div class="pp-head-l">
        <span class="pp-head-ico">
          <FluentIcon name="alert" :size="16" />
        </span>
        <div>
          <h1 :id="titleId" class="pp-title">
            {{ isAdminTarget && targetUser ? `微信备忘推送 · ${targetUser.displayName}` : '微信备忘推送 (PushPlus)' }}
          </h1>
          <p class="pp-sub">同事推送备忘或备忘到点时，自动通过 PushPlus 通知微信</p>
        </div>
      </div>
      <button type="button" class="pp-close-btn" title="关闭 (Esc)" aria-label="关闭微信推送配置" @click="requestClose">
        <FluentIcon name="dismiss" :size="14" />
      </button>
    </header>

    <div class="pp-body">
      <div v-if="loading" class="pp-loading">
        <FluentIcon name="sync" :size="16" class="pp-spin" />
        <span>正在读取推送配置…</span>
      </div>

      <template v-else>
        <label class="pp-toggle-row">
          <input v-model="form.enabled" type="checkbox" class="pp-checkbox" />
          <div class="pp-toggle-text">
            <span class="pp-toggle-title">开启微信推送提醒</span>
            <span class="pp-toggle-desc">取消勾选可暂时静音，已填的 Token 会保留</span>
          </div>
        </label>

        <div class="pp-field">
          <label class="pp-label" for="pp-token-input">PushPlus Token</label>
          <div class="pp-token-wrap">
            <input
              id="pp-token-input"
              ref="tokenInputRef"
              v-model="form.token"
              :type="showToken ? 'text' : 'password'"
              class="pp-input pp-token-input"
              placeholder="粘贴个人 PushPlus Token（留空并保存即清空）"
              autocomplete="off"
              @input="feedback = null"
            />
            <button
              type="button"
              class="pp-eye-btn"
              :title="showToken ? '隐藏 Token' : '显示 Token'"
              :aria-label="showToken ? '隐藏 Token' : '显示 Token'"
              @click="showToken = !showToken"
            >
              <FluentIcon :name="showToken ? 'eye-off' : 'eye'" :size="14" />
            </button>
          </div>
          <span class="pp-hint">仅保存在本机服务端账号库，不会写入浏览器本地缓存</span>
        </div>

        <div class="pp-field">
          <label class="pp-label" for="pp-channel-select">推送渠道 (channel)</label>
          <select id="pp-channel-select" v-model="form.channelMode" class="pp-select" @change="feedback = null">
            <option v-for="opt in PRESET_CHANNELS" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
            <option value="__custom__">其他自定义渠道…</option>
          </select>
          <input
            v-if="form.channelMode === '__custom__'"
            v-model="form.customChannel"
            type="text"
            class="pp-input"
            placeholder="输入渠道代码，例如 clawbot / wechat / cp"
            autocomplete="off"
            @input="feedback = null"
          />
          <span class="pp-hint">使用 clawbot 时请先在 PushPlus 后台绑定微信 ClawBot 并完成一次激活对话</span>
        </div>

        <div v-if="feedback" class="pp-feedback" :class="`is-${feedback.tone}`" role="status">
          <FluentIcon :name="feedback.tone === 'success' ? 'checkmark-circle' : 'warning'" :size="14" class="pp-fb-ico" />
          <span>{{ feedback.text }}</span>
        </div>
      </template>
    </div>

    <footer class="pp-foot">
      <button
        type="button"
        class="pp-btn pp-btn-test"
        :disabled="loading || testing || saving || !form.token.trim()"
        @click="handleTest"
      >
        <FluentIcon :name="testing ? 'sync' : 'flash'" :size="13" :class="{ 'pp-spin': testing }" />
        <span>{{ testing ? '发送中…' : '发送测试消息' }}</span>
      </button>

      <div class="pp-foot-r">
        <button type="button" class="pp-btn pp-btn-sec" :disabled="saving" @click="requestClose">取消</button>
        <button type="button" class="pp-btn pp-btn-pri" :disabled="loading || saving || testing" @click="handleSave">
          <span>{{ saving ? '保存中…' : '保存' }}</span>
        </button>
      </div>
    </footer>
  </dialog>
</template>

<!-- @starting-style 保持顶层非 scoped（modern-web-guidance: dialog + animate-to-from-top-layer） -->
<style>
.pp-dialog {
  width: min(460px, calc(100vw - 32px));
  max-width: calc(100vw - 32px);
  margin: 12vh auto auto;
  padding: 0;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-lg);
  overflow: hidden;
  background-color: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  box-shadow: var(--fui-shadow-dialog);
  font-family: var(--fui-font-base);
  opacity: 0;
  transition-property: opacity, transform, display, overlay;
  transition-duration: 150ms;
  transition-timing-function: cubic-bezier(0.22, 1, 0.36, 1);
  transition-behavior: allow-discrete;
}

@media (prefers-reduced-motion: no-preference) {
  .pp-dialog {
    transform: translateY(-8px) scale(0.98);
  }
}

.pp-dialog:modal {
  overscroll-behavior: contain;
}

.pp-dialog::backdrop {
  background-color: transparent;
  overflow: hidden;
  overscroll-behavior: contain;
  transition-property: background-color, display, overlay;
  transition-duration: 150ms;
  transition-timing-function: ease-out;
  transition-behavior: allow-discrete;
}

.pp-dialog[open] {
  display: flex;
  flex-direction: column;
  opacity: 1;
}

@starting-style {
  .pp-dialog[open] {
    opacity: 0;
  }
}

@media (prefers-reduced-motion: no-preference) {
  .pp-dialog[open] {
    transform: translateY(0) scale(1);
  }

  @starting-style {
    .pp-dialog[open] {
      transform: translateY(-8px) scale(0.98);
    }
  }
}

.pp-dialog[open]::backdrop {
  background-color: var(--fui-dialog-overlay);
}

@starting-style {
  .pp-dialog[open]::backdrop {
    background-color: transparent;
  }
}

@media (prefers-reduced-motion: reduce) {
  .pp-dialog,
  .pp-dialog::backdrop {
    transition-duration: 80ms;
  }
}
</style>

<style scoped>
.pp-head {
  padding: 16px 20px 12px;
  border-bottom: 1px solid var(--fui-stroke-2);
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.pp-head-l {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  min-width: 0;
}

.pp-head-ico {
  width: 32px;
  height: 32px;
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-brand-subtle);
  color: var(--fui-brand);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.pp-title {
  margin: 0;
  font-size: var(--fui-fs-md);
  font-weight: 600;
  color: var(--fui-text-1);
  line-height: 1.3;
}

.pp-sub {
  margin: 2px 0 0;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  line-height: 1.4;
}

.pp-close-btn {
  width: 28px;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-3);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.pp-close-btn:hover {
  background-color: var(--fui-neutral-bg-3);
  color: var(--fui-text-1);
}

.pp-body {
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.pp-loading {
  padding: 24px 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}

.pp-toggle-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 12px;
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-neutral-bg-2);
  cursor: pointer;
  user-select: none;
}

.pp-checkbox {
  margin: 2px 0 0;
  width: 15px;
  height: 15px;
  accent-color: var(--fui-brand);
  cursor: pointer;
  flex-shrink: 0;
}

.pp-toggle-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.pp-toggle-title {
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  color: var(--fui-text-1);
}

.pp-toggle-desc {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.pp-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.pp-label {
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  color: var(--fui-text-2);
}

.pp-token-wrap {
  display: flex;
  align-items: center;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-neutral-bg-1);
  overflow: hidden;
  transition: border-color 120ms ease;
}

.pp-token-wrap:focus-within {
  border-color: var(--fui-stroke-focus-1);
}

.pp-token-input {
  border: none;
  border-radius: 0;
}

.pp-eye-btn {
  width: 32px;
  height: 32px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--fui-text-3);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.pp-eye-btn:hover {
  background-color: var(--fui-neutral-bg-3);
  color: var(--fui-text-1);
}

.pp-input,
.pp-select {
  width: 100%;
  box-sizing: border-box;
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  outline: none;
}

.pp-input.pp-token-input {
  border: none;
  font-family: var(--fui-font-number);
}

.pp-input:focus,
.pp-select:focus {
  border-color: var(--fui-stroke-focus-1);
}

.pp-hint {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  line-height: 1.4;
}

.pp-feedback {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 8px 10px;
  border-radius: var(--fui-radius-md);
  font-size: var(--fui-fs-xs);
  line-height: 1.45;
}

.pp-feedback.is-success {
  background-color: var(--fui-success-bg);
  color: var(--fui-success-fg);
}

.pp-feedback.is-error {
  background-color: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
}

.pp-fb-ico {
  flex-shrink: 0;
  margin-top: 2px;
}

.pp-foot {
  padding: 12px 20px;
  border-top: 1px solid var(--fui-stroke-2);
  background-color: var(--fui-neutral-bg-2);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.pp-foot-r {
  display: flex;
  align-items: center;
  gap: 8px;
}

.pp-btn {
  height: 30px;
  padding: 0 12px;
  border-radius: var(--fui-radius-md);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease, opacity 120ms ease;
}

.pp-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.pp-btn-test {
  border: none;
  background-color: var(--fui-brand-subtle);
  color: var(--fui-brand);
}

.pp-btn-test:hover:not(:disabled) {
  background-color: var(--fui-brand-subtle-hover);
}

.pp-btn-sec {
  border: 1px solid var(--fui-stroke-1);
  background-color: var(--fui-neutral-bg-1);
  color: var(--fui-text-2);
}

.pp-btn-sec:hover:not(:disabled) {
  background-color: var(--fui-neutral-bg-3);
  color: var(--fui-text-1);
}

.pp-btn-pri {
  border: none;
  background-color: var(--fui-brand);
  color: var(--fui-on-brand);
  font-weight: 600;
}

.pp-btn-pri:hover:not(:disabled) {
  background-color: var(--fui-brand-hover);
}

.pp-spin {
  animation: pp-rotate 1s linear infinite;
}

@keyframes pp-rotate {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
</style>
