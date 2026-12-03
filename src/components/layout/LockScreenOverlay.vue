<template>
  <!-- 原生顶层模态 <dialog>：置于 Top Layer 最高层（可压住备忘录/配置弹窗等原生模态并自动将底层置为 inert）；
       closedby="none" + Escape keydown + cancel + close 三重拦截确保无法绕过锁屏 -->
  <dialog
    ref="dialogRef"
    class="lock-screen"
    closedby="none"
    :aria-labelledby="titleId"
    :aria-describedby="statusId"
    @cancel.prevent
    @close="handleNativeClose"
    @keydown="handleDialogKeydown"
  >
    <!-- 方案一背景层：科技细网格 + 十字节点 + 径向遮罩 + 弥散极光 + 抽象机柜线框（与登录页同源） -->
    <div class="lock-backdrop" aria-hidden="true">
      <div class="theme-aurora-bg"></div>
      <div class="theme-aurora-crosses"></div>
      <div class="theme-aurora-mask"></div>
      <div class="aurora-blob aurora-blob--1"></div>
      <div class="aurora-blob aurora-blob--2"></div>
      <div class="aurora-blob aurora-blob--3"></div>

      <svg class="aurora-datacenter-svg" viewBox="0 0 200 200" fill="none">
        <path d="M20 180 L100 140 L180 180 L100 220 Z" stroke="currentColor" stroke-width="1.5" />
        <path d="M20 140 L100 100 L180 140 L100 180 Z" stroke="currentColor" stroke-width="1.5" />
        <path d="M20 100 L100 60 L180 100 L100 140 Z" stroke="currentColor" stroke-width="1.5" />
        <line x1="20" y1="100" x2="20" y2="180" stroke="currentColor" stroke-width="1.5" />
        <line x1="100" y1="60" x2="100" y2="220" stroke="currentColor" stroke-width="1.5" />
        <line x1="180" y1="100" x2="180" y2="180" stroke="currentColor" stroke-width="1.5" />
      </svg>
    </div>

    <!-- 锁屏盖住了 AppTopBar（frame: false 窗口），顶部留一条拖动区域与窗口控制 -->
    <header class="lock-titlebar">
      <div class="titlebar-brand">
        <img :src="appIconUrl" class="titlebar-logo" alt="" draggable="false" />
        <span class="titlebar-name">AIO DataCenter</span>
        <span class="titlebar-sep">·</span>
        <span class="titlebar-sub">{{ isAutoLocked ? '无操作自动锁定' : '会话已锁定' }}</span>
      </div>

      <div class="titlebar-controls" aria-label="窗口控制">
        <button
          type="button"
          class="win-button"
          title="最小化"
          aria-label="最小化"
          @click="handleMinimize"
        >
          <FluentIcon name="subtract" :size="12" />
        </button>
        <button
          type="button"
          class="win-button"
          :title="isMaximized ? '还原' : '最大化'"
          :aria-label="isMaximized ? '还原' : '最大化'"
          @click="handleToggleMaximize"
        >
          <FluentIcon :name="isMaximized ? 'square-multiple' : 'square'" :size="12" />
        </button>
        <button
          type="button"
          class="win-button win-button--close"
          title="关闭"
          aria-label="关闭"
          @click="handleClose"
        >
          <FluentIcon name="dismiss" :size="13" />
        </button>
      </div>
    </header>

    <main class="lock-main">
      <div class="lock-column">
        <!-- 卡片上方时钟与日期（对应登录页卡片上方品牌区位置） -->
        <div class="lock-clock">
          <div class="clock-time">{{ timeText }}</div>
          <div class="clock-date">{{ dateText }}</div>
        </div>

        <!-- 扁平化居中解锁卡片 -->
        <section class="lock-card" aria-label="解锁工作台">
          <div class="card-top-accent" aria-hidden="true"></div>

          <div class="lock-identity">
            <div class="lock-avatar-wrap">
              <div class="lock-avatar">
                <img v-if="user?.avatar" :src="user.avatar" alt="头像" />
                <!-- 没设头像：和侧栏、用户管理一样用默认的人形头像 -->
                <FluentIcon v-else name="person" filled :size="32" />
              </div>
              <span class="lock-avatar-badge" title="屏幕已锁定">
                <FluentIcon name="lock" :size="11" :filled="true" />
              </span>
            </div>

            <div class="identity-name-row">
              <h1 :id="titleId">{{ user?.displayName || '系统用户' }}</h1>
              <span class="identity-role-badge">
                {{ user?.isSystemAdmin ? '管理员' : '操作员' }}
              </span>
            </div>

            <p class="identity-meta">
              <span>@{{ user?.username || 'user' }}</span>
              <template v-if="user?.organizationName">
                <span class="meta-dot">·</span>
                <span>{{ user.organizationName }}</span>
              </template>
            </p>
          </div>

          <form class="lock-form" novalidate @submit.prevent="handleUnlock">
            <div class="field">
              <div class="field-header">
                <label :for="passwordId">解锁密码</label>
                <span v-if="capsLockOn" class="capslock-hint" role="status">
                  <FluentIcon name="warning" :size="12" />
                  <span>大写锁定已开启</span>
                </span>
              </div>

              <div
                class="field-control"
                :class="{ 'is-error': !!errorMessage, 'is-disabled': loading }"
              >
                <span class="field-prefix">
                  <FluentIcon name="key" :size="16" />
                </span>
                <input
                  :id="passwordId"
                  ref="passwordEl"
                  v-model="password"
                  name="password"
                  class="field-input"
                  :type="showPassword ? 'text' : 'password'"
                  placeholder="输入登录密码以恢复会话"
                  autocomplete="current-password"
                  autofocus
                  required
                  :aria-invalid="errorMessage ? 'true' : undefined"
                  :aria-describedby="errorMessage ? errorId : undefined"
                  :disabled="loading"
                  @input="errorMessage = ''"
                  @keydown="checkCapsLock"
                  @keyup="checkCapsLock"
                  @blur="capsLockOn = false"
                />
                <button
                  type="button"
                  class="affix-button"
                  :title="showPassword ? '隐藏密码' : '显示密码'"
                  :aria-label="showPassword ? '隐藏密码' : '显示密码'"
                  :aria-pressed="showPassword"
                  @click="showPassword = !showPassword"
                >
                  <FluentIcon :name="showPassword ? 'eye-off' : 'eye'" :size="16" />
                </button>
              </div>
            </div>

            <transition name="lock-fade">
              <div v-if="errorMessage" :id="errorId" class="lock-error" role="alert">
                <FluentIcon name="error-circle" :size="14" class="error-icon" />
                <span>{{ errorMessage }}</span>
              </div>
            </transition>

            <button
              type="submit"
              class="submit-button"
              :disabled="loading"
            >
              <span v-if="loading" class="spinner"></span>
              <span>{{ loading ? '正在验证密码…' : '解锁工作台' }}</span>
              <FluentIcon v-if="!loading" name="arrow-right" :size="15" class="submit-arrow" />
            </button>
          </form>
        </section>

        <!-- 卡片下方：扁平化锁定状态与切换账号条（对应登录页遥测条） -->
        <div class="lock-status-strip">
          <div :id="statusId" class="status-indicator">
            <span class="status-dot"></span>
            <span class="status-label">{{ isAutoLocked ? '无操作自动锁定' : '工作台已锁定' }}</span>
            <span class="status-sub">{{ isAutoLocked ? `· 已超过 ${AUTO_LOCK_IDLE_MINUTES} 分钟无操作` : '· 会话与草稿保持中' }}</span>
          </div>

          <button type="button" class="switch-account" @click="handleLogout">
            <FluentIcon name="logout" :size="12" />
            <span>切换账号</span>
          </button>
        </div>

        <p class="footer-meta-note">后台数据同步与未保存单据已在锁定期间保持</p>
      </div>
    </main>
  </dialog>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount, useId } from 'vue'
import { useRouter } from 'vue-router'
import { getAuthUser } from '../../services/authSession'
import { login, logout } from '../../services/authService'
import { AUTO_LOCK_IDLE_MINUTES, type ScreenLockReason } from '../../services/screenLock'
import appIconUrl from '../../../build/icon.ico'

const props = withDefaults(defineProps<{
  reason?: ScreenLockReason
}>(), {
  reason: 'manual',
})

const emit = defineEmits<{
  (e: 'unlock'): void
  (e: 'logout'): void
}>()

const router = useRouter()
const user = ref(getAuthUser())
const isAutoLocked = computed(() => props.reason === 'idle')

const titleId = useId()
const statusId = useId()
const passwordId = useId()
const errorId = useId()

const dialogRef = ref<HTMLDialogElement | null>(null)
const password = ref('')
const showPassword = ref(false)
const capsLockOn = ref(false)
const loading = ref(false)
const errorMessage = ref('')
const passwordEl = ref<HTMLInputElement | null>(null)

const isMaximized = ref(false)
let unsubscribeMaximize: (() => void) | undefined
let allowDialogClose = false

const now = ref(new Date())
let clockTimer = 0
const timeText = computed(() =>
  now.value.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }),
)
const dateText = computed(() =>
  now.value.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' }),
)

function openLockDialog() {
  const el = dialogRef.value
  if (!el) return
  if (!el.open && typeof el.showModal === 'function') {
    el.showModal()
  }
  passwordEl.value?.focus()
}

function closeDialogSafely() {
  allowDialogClose = true
  const el = dialogRef.value
  if (el?.open) {
    el.close()
  }
}

function handleNativeClose() {
  if (allowDialogClose) return
  // Electron 30 / Chromium 124 尚未支持 closedby="none"，连续 Esc 可能绕过 cancel 强制触发 close，
  // 立即重新顶层打开确保无法通过键盘逃逸锁屏。
  openLockDialog()
}

function handleDialogKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.preventDefault()
  }
  // 阻止事件冒泡到 window/document，避免锁屏期间触发底层单据页快捷键（Ctrl+S/Ctrl+K/Alt+M 等）
  e.stopPropagation()
}

function syncUser() {
  user.value = getAuthUser()
}

onMounted(async () => {
  allowDialogClose = false
  openLockDialog()
  window.addEventListener('auth:user-updated', syncUser)
  clockTimer = window.setInterval(() => {
    now.value = new Date()
  }, 1000)

  if (window.desktop?.isWindowMaximized) {
    try {
      isMaximized.value = await window.desktop.isWindowMaximized()
    } catch {
      // 非 Electron 环境忽略
    }
  }
  if (window.desktop?.onWindowMaximizeChange) {
    unsubscribeMaximize = window.desktop.onWindowMaximizeChange((maximized: boolean) => {
      isMaximized.value = maximized
    })
  }
})

onBeforeUnmount(() => {
  window.clearInterval(clockTimer)
  window.removeEventListener('auth:user-updated', syncUser)
  unsubscribeMaximize?.()
  closeDialogSafely()
})

function handleMinimize() {
  window.desktop?.minimizeWindow?.()
}

async function handleToggleMaximize() {
  if (window.desktop?.toggleMaximizeWindow) {
    isMaximized.value = await window.desktop.toggleMaximizeWindow()
  }
}

function handleClose() {
  window.desktop?.closeWindow?.()
}

function checkCapsLock(e: KeyboardEvent) {
  if (typeof e.getModifierState === 'function') {
    capsLockOn.value = e.getModifierState('CapsLock')
  }
}

async function handleUnlock() {
  if (!password.value) {
    errorMessage.value = '请输入解锁密码'
    passwordEl.value?.focus()
    return
  }

  if (!user.value) {
    errorMessage.value = '无法获取当前账号信息'
    return
  }

  loading.value = true
  errorMessage.value = ''

  try {
    await login({
      username: user.value.username,
      password: password.value,
    })
    closeDialogSafely()
    emit('unlock')
  } catch (err: any) {
    console.error('解锁失败:', err)
    if (err?.code === 'INVALID_CREDENTIALS' || err?.status === 401) {
      errorMessage.value = '密码错误，请重新输入'
    } else {
      errorMessage.value = err?.message || '解锁失败，请重试'
    }
    password.value = ''
  } finally {
    loading.value = false
    // disabled 期间输入框会丢焦点，验证失败后放回去方便直接重输
    if (errorMessage.value) requestAnimationFrame(() => passwordEl.value?.focus())
  }
}

async function handleLogout() {
  try {
    await logout()
  } catch (err) {
    console.error('退出异常:', err)
  } finally {
    closeDialogSafely()
    emit('logout')
    void router.push('/login')
  }
}
</script>

<style scoped>
.lock-screen {
  position: fixed;
  inset: 0;
  width: 100vw;
  height: 100vh;
  max-width: none;
  max-height: none;
  margin: 0;
  padding: 0;
  border: none;
  z-index: var(--fui-z-lock);
  background: var(--fui-neutral-bg-2);
  font-family: var(--fui-font-base);
  color: var(--fui-text-1);
  overflow: auto;
  user-select: none;
}

.lock-screen[open] {
  display: flex;
  flex-direction: column;
}

.lock-screen:modal {
  overscroll-behavior: contain;
}

.lock-screen::backdrop {
  background: var(--fui-neutral-bg-2);
  overflow: hidden;
  overscroll-behavior: contain;
}

/* ── 方案一背景：科技细网格 + 十字节点 + 径向遮罩 + 弥散极光 ── */
.lock-backdrop {
  position: fixed;
  inset: 0;
  pointer-events: none;
  overflow: hidden;
  z-index: 0;
}

.theme-aurora-bg {
  position: absolute;
  inset: 0;
  background-color: var(--fui-neutral-bg-2);
  background-image:
    linear-gradient(to right, color-mix(in srgb, var(--fui-brand) 6%, transparent) 1px, transparent 1px),
    linear-gradient(to bottom, color-mix(in srgb, var(--fui-brand) 6%, transparent) 1px, transparent 1px);
  background-size: 32px 32px;
}

.theme-aurora-crosses {
  position: absolute;
  inset: 0;
  background-image: radial-gradient(color-mix(in srgb, var(--fui-brand) 22%, transparent) 1px, transparent 1px);
  background-size: 128px 128px;
  opacity: 0.6;
}

.theme-aurora-mask {
  position: absolute;
  inset: 0;
  background: radial-gradient(circle at 50% 50%, transparent 20%, var(--fui-neutral-bg-2) 90%);
}

.aurora-blob {
  position: absolute;
  border-radius: var(--fui-radius-full);
  pointer-events: none;
}

.aurora-blob--1 {
  top: -112px;
  left: -96px;
  width: 520px;
  height: 520px;
  background: color-mix(in srgb, var(--fui-brand) 15%, transparent);
  filter: blur(95px);
  animation: auroraFloat1 14s infinite ease-in-out alternate;
}

.aurora-blob--2 {
  right: -96px;
  bottom: -128px;
  width: 500px;
  height: 500px;
  background: color-mix(in srgb, var(--fui-chart-7) 14%, transparent);
  filter: blur(95px);
  animation: auroraFloat2 18s infinite ease-in-out alternate;
}

.aurora-blob--3 {
  top: 25%;
  right: 25%;
  width: 320px;
  height: 320px;
  background: color-mix(in srgb, var(--fui-brand-border) 28%, transparent);
  filter: blur(80px);
  animation: auroraFloat1 16s infinite ease-in-out alternate-reverse;
}

.aurora-datacenter-svg {
  position: absolute;
  left: 32px;
  bottom: 32px;
  width: 256px;
  height: 256px;
  color: color-mix(in srgb, var(--fui-brand) 8%, transparent);
  display: none;
}

@media (min-width: 1024px) {
  .aurora-datacenter-svg {
    display: block;
  }
}

/* ── 顶部拖动条与窗口控制 ── */
.lock-titlebar {
  position: relative;
  z-index: 2;
  flex-shrink: 0;
  height: 40px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 0 0 16px;
  -webkit-app-region: drag;
}

.titlebar-brand {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
}

.titlebar-logo {
  width: 16px;
  height: 16px;
  object-fit: contain;
}

.titlebar-name {
  font-weight: 600;
  color: var(--fui-text-2);
}

.titlebar-sep {
  color: var(--fui-text-disabled);
}

.titlebar-sub {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.titlebar-controls {
  display: flex;
  align-items: stretch;
  height: 40px;
  -webkit-app-region: no-drag;
}

.win-button {
  width: 46px;
  height: 40px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--fui-text-2);
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}

.win-button:hover {
  background: var(--fui-neutral-hover);
  color: var(--fui-text-1);
}

.win-button:active {
  background: var(--fui-neutral-pressed);
}

.win-button--close:hover {
  background: var(--fui-danger-fg);
  color: var(--fui-on-brand);
}

.win-button:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: -2px;
}

/* ── 主舞台 ── */
.lock-main {
  position: relative;
  z-index: 1;
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 12px 20px 24px;
}

.lock-column {
  width: 100%;
  max-width: 396px;
  display: flex;
  flex-direction: column;
  align-items: stretch;
}

/* ── 卡片上方时钟区 ── */
.lock-clock {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  margin-bottom: 20px;
  text-align: center;
}

.clock-time {
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-display);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--fui-text-1);
  letter-spacing: 0.08em;
  line-height: 28px;
}

.clock-date {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}

/* ── 扁平化居中解锁卡片 ── */
.lock-card {
  position: relative;
  width: 100%;
  padding: 24px 32px;
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  display: flex;
  flex-direction: column;
  gap: 20px;
  overflow: hidden;
}

.card-top-accent {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 3px;
  background: var(--fui-brand);
}

/* ── 用户身份信息 ── */
.lock-identity {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
}

.lock-avatar-wrap {
  position: relative;
}

.lock-avatar {
  width: 60px;
  height: 60px;
  border-radius: var(--fui-radius-full);
  background: var(--fui-brand-subtle);
  color: var(--fui-brand-foreground);
  border: 1px solid var(--fui-brand-border);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}

.lock-avatar img {
  width: 100%;
  height: 100%;
  border-radius: var(--fui-radius-full);
  object-fit: cover;
}

.lock-avatar-badge {
  position: absolute;
  right: 0;
  bottom: 0;
  width: 22px;
  height: 22px;
  box-sizing: border-box;
  border-radius: var(--fui-radius-full);
  border: 2px solid var(--fui-neutral-bg-1);
  background: var(--fui-brand);
  color: var(--fui-on-brand);
  display: flex;
  align-items: center;
  justify-content: center;
}

.identity-name-row {
  margin-top: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
}

.identity-name-row h1 {
  margin: 0;
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-text-1);
}

.identity-role-badge {
  padding: 2px 6px;
  border-radius: var(--fui-radius-sm);
  background: var(--fui-neutral-bg-3);
  border: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-2);
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  line-height: 14px;
}

.identity-meta {
  margin: 4px 0 0;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}

.meta-dot {
  margin: 0 6px;
  color: var(--fui-text-disabled);
}

/* ── 解锁表单（与登录页一致的扁平化输入与按钮） ── */
.lock-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.field-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.field-header label {
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  color: var(--fui-text-2);
}

.capslock-hint {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  color: var(--fui-warning-fg);
}

.field-control {
  position: relative;
  display: flex;
  align-items: center;
  height: 38px;
  padding: 0 6px 0 10px;
  box-sizing: border-box;
  border: 1px solid transparent;
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-3);
  transition: background 0.15s ease, border-color 0.15s ease;
}

.field-control:hover:not(.is-disabled):not(:focus-within) {
  background: var(--fui-neutral-bg-4);
}

.field-control:focus-within {
  background: var(--fui-neutral-bg-1);
  border-color: var(--fui-brand);
}

.field-control.is-error:not(:focus-within) {
  border-color: var(--fui-danger-fg);
  background: var(--fui-danger-bg);
}

.field-control.is-disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

.field-prefix {
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--fui-text-3);
  margin-right: 8px;
  flex-shrink: 0;
  transition: color 0.15s ease;
}

.field-control:focus-within .field-prefix {
  color: var(--fui-brand);
}

.field-input {
  flex: 1;
  min-width: 0;
  height: 100%;
  padding: 0;
  border: none;
  outline: none;
  background: transparent;
  color: var(--fui-text-1);
  font-family: inherit;
  font-size: var(--fui-fs-base);
  user-select: text;
}

.field-input::placeholder {
  color: var(--fui-text-disabled);
  font-size: var(--fui-fs-base);
}

.field-input:disabled {
  color: var(--fui-text-disabled);
  cursor: not-allowed;
}

.field-input:-webkit-autofill,
.field-input:-webkit-autofill:hover,
.field-input:-webkit-autofill:focus {
  -webkit-text-fill-color: var(--fui-text-1);
  -webkit-box-shadow: 0 0 0 1000px var(--fui-neutral-bg-3) inset;
  caret-color: var(--fui-text-1);
}

.field-control:focus-within .field-input:-webkit-autofill {
  -webkit-box-shadow: 0 0 0 1000px var(--fui-neutral-bg-1) inset;
}

.affix-button {
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  margin-left: 4px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-3);
  cursor: pointer;
  flex-shrink: 0;
  transition: background 0.15s ease, color 0.15s ease;
}

.affix-button:hover {
  background: var(--fui-neutral-hover);
  color: var(--fui-text-1);
}

.affix-button:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: -2px;
}

.lock-error {
  margin: 0;
  padding: 8px 10px;
  border-radius: var(--fui-radius-md);
  background: var(--fui-danger-bg);
  border: 1px solid var(--fui-danger-stroke);
  display: flex;
  align-items: flex-start;
  gap: 8px;
  font-size: var(--fui-fs-sm);
  color: var(--fui-danger-fg);
  line-height: 18px;
}

.error-icon {
  margin-top: 2px;
  flex-shrink: 0;
}

.lock-fade-enter-active,
.lock-fade-leave-active {
  transition: opacity 0.15s ease, transform 0.15s ease;
}

.lock-fade-enter-from,
.lock-fade-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

.submit-button {
  width: 100%;
  height: 38px;
  margin-top: 2px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: var(--fui-brand);
  color: var(--fui-on-brand);
  font-family: inherit;
  font-size: var(--fui-fs-base);
  font-weight: 500;
  cursor: pointer;
  transition: background 0.15s ease, opacity 0.15s ease;
}

.submit-button:hover:not(:disabled) {
  background: var(--fui-brand-hover);
}

.submit-button:hover:not(:disabled) .submit-arrow {
  transform: translateX(3px);
}

.submit-button:active:not(:disabled) {
  background: var(--fui-brand-pressed);
}

.submit-button:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: 2px;
}

.submit-button:disabled {
  opacity: 0.58;
  cursor: not-allowed;
}

.submit-arrow {
  transition: transform 0.15s ease;
}

.spinner {
  width: 14px;
  height: 14px;
  box-sizing: border-box;
  border: 2px solid currentColor;
  border-right-color: transparent;
  border-radius: var(--fui-radius-full);
  animation: spin 0.8s linear infinite;
}

/* ── 卡片下方扁平化状态与切换账号条 ── */
.lock-status-strip {
  margin-top: 12px;
  padding: 10px 12px;
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.status-indicator {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.status-dot {
  width: 8px;
  height: 8px;
  flex-shrink: 0;
  border-radius: var(--fui-radius-full);
  background: var(--fui-brand);
}

.status-label {
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  color: var(--fui-text-1);
  white-space: nowrap;
}

.status-sub {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.switch-account {
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-2);
  font-family: inherit;
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
  flex-shrink: 0;
  transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}

.switch-account:hover {
  background: var(--fui-neutral-bg-3);
  border-color: var(--fui-stroke-1);
  color: var(--fui-text-1);
}

.switch-account:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: -2px;
}

.footer-meta-note {
  margin: 12px 0 0;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  text-align: center;
  line-height: 18px;
}

@keyframes auroraFloat1 {
  0% { transform: translate(0, 0) scale(1); }
  50% { transform: translate(60px, 40px) scale(1.12); }
  100% { transform: translate(-20px, 70px) scale(0.95); }
}

@keyframes auroraFloat2 {
  0% { transform: translate(0, 0) scale(1); }
  50% { transform: translate(-70px, -50px) scale(1.15); }
  100% { transform: translate(40px, -30px) scale(0.92); }
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

@media (max-width: 480px) {
  .lock-card {
    padding: 20px;
  }
}
</style>
