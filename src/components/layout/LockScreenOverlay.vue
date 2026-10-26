<template>
  <div class="lock-screen">
    <!-- 背景建筑网格与氛围光晕（与登录页同系视觉语言） -->
    <div class="lock-backdrop" aria-hidden="true">
      <div class="backdrop-glow backdrop-glow--primary"></div>
      <div class="backdrop-glow backdrop-glow--secondary"></div>
      <div class="backdrop-grid"></div>
    </div>

    <!-- 锁屏盖住了 AppTopBar（frame: false 窗口），顶部留一条拖动区域与窗口控制 -->
    <header class="lock-titlebar">
      <div class="titlebar-brand">
        <img :src="appIconUrl" class="titlebar-logo" alt="" draggable="false" />
        <span class="titlebar-name">AIO DataCenter</span>
        <span class="titlebar-sep">·</span>
        <span class="titlebar-sub">会话已锁定</span>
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
      <!-- 顶部数字时钟与日期徽标 -->
      <div class="lock-clock">
        <div class="clock-pill">
          <FluentIcon name="shield-lock" :size="13" />
          <span>WORKBENCH LOCKED</span>
        </div>
        <div class="clock-time">{{ timeText }}</div>
        <div class="clock-date">{{ dateText }}</div>
      </div>

      <!-- 居中解锁卡片 -->
      <section class="lock-card" aria-label="解锁工作台">
        <div class="card-banner" aria-hidden="true"></div>

        <div class="lock-identity">
          <div class="lock-avatar-wrap">
            <div class="lock-avatar">
              <img v-if="user?.avatar" :src="user.avatar" alt="头像" />
              <span v-else>{{ avatarInitial }}</span>
            </div>
            <span class="lock-avatar-badge" title="屏幕已锁定">
              <FluentIcon name="lock" :size="12" :filled="true" />
            </span>
          </div>

          <div class="identity-name-row">
            <h2>{{ user?.displayName || '系统用户' }}</h2>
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

        <form class="lock-form" @submit.prevent="handleUnlock">
          <div class="field-header">
            <label for="lock-password">解锁密码</label>
            <span v-if="capsLockOn" class="capslock-hint">
              <FluentIcon name="warning" :size="12" />
              <span>大写锁定已开启</span>
            </span>
          </div>

          <div
            class="unlock-field"
            :class="{ 'is-error': !!errorMessage, 'is-disabled': loading }"
          >
            <span class="field-prefix">
              <FluentIcon name="key" :size="16" />
            </span>
            <input
              id="lock-password"
              ref="passwordEl"
              v-model="password"
              :type="showPassword ? 'text' : 'password'"
              placeholder="输入登录密码以恢复会话"
              autocomplete="current-password"
              :disabled="loading"
              @input="errorMessage = ''"
              @keydown="checkCapsLock"
              @keyup="checkCapsLock"
              @blur="capsLockOn = false"
            />
            <button
              type="button"
              class="affix-button"
              tabindex="-1"
              :title="showPassword ? '隐藏密码' : '显示密码'"
              :aria-label="showPassword ? '隐藏密码' : '显示密码'"
              @click="showPassword = !showPassword"
            >
              <FluentIcon :name="showPassword ? 'eye-off' : 'eye'" :size="15" />
            </button>
            <button
              type="submit"
              class="unlock-submit"
              :disabled="loading"
              title="解锁工作台"
              aria-label="解锁工作台"
            >
              <span v-if="loading" class="spinner"></span>
              <FluentIcon v-else name="arrow-right" :size="15" />
            </button>
          </div>

          <transition name="lock-fade">
            <div v-if="errorMessage" class="lock-error" role="alert">
              <FluentIcon name="error-circle" :size="14" class="error-icon" />
              <span>{{ errorMessage }}</span>
            </div>
          </transition>
        </form>

        <div class="card-footer">
          <span class="footer-hint">后台数据同步与未保存单据已在锁定期间保持</span>
          <button type="button" class="switch-account" @click="handleLogout">
            <FluentIcon name="logout" :size="14" />
            <span>切换账号</span>
          </button>
        </div>
      </section>
    </main>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { useRouter } from 'vue-router'
import { getAuthUser } from '../../services/authSession'
import { login, logout } from '../../services/authService'
import appIconUrl from '../../../build/icon.ico'

const emit = defineEmits<{
  (e: 'unlock'): void
}>()

const router = useRouter()
const user = computed(() => getAuthUser())
const avatarInitial = computed(() =>
  (user.value?.displayName || user.value?.username || '用').slice(0, 1).toUpperCase(),
)

const password = ref('')
const showPassword = ref(false)
const capsLockOn = ref(false)
const loading = ref(false)
const errorMessage = ref('')
const passwordEl = ref<HTMLInputElement | null>(null)

const isMaximized = ref(false)
let unsubscribeMaximize: (() => void) | undefined

const now = ref(new Date())
let clockTimer = 0
const timeText = computed(() =>
  now.value.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }),
)
const dateText = computed(() =>
  now.value.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' }),
)

onMounted(async () => {
  passwordEl.value?.focus()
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

onUnmounted(() => {
  window.clearInterval(clockTimer)
  unsubscribeMaximize?.()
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
    emit('unlock')
    router.push('/login')
  }
}
</script>

<style scoped>
.lock-screen {
  position: fixed;
  inset: 0;
  z-index: var(--fui-z-lock);
  display: flex;
  flex-direction: column;
  background: var(--fui-neutral-bg-2);
  font-family: var(--fui-font-base);
  color: var(--fui-text-1);
  overflow: auto;
  user-select: none;
}

/* ── 背景建筑网格与氛围光晕 ── */
.lock-backdrop {
  position: fixed;
  inset: 0;
  pointer-events: none;
  overflow: hidden;
  z-index: 0;
}

.backdrop-glow {
  position: absolute;
  border-radius: var(--fui-radius-full);
  filter: blur(80px);
  opacity: 0.55;
}

.backdrop-glow--primary {
  width: 520px;
  height: 520px;
  top: -160px;
  left: 50%;
  transform: translateX(-50%);
  background: radial-gradient(circle, var(--fui-brand-subtle) 0%, transparent 70%);
}

.backdrop-glow--secondary {
  width: 460px;
  height: 460px;
  right: -120px;
  bottom: -140px;
  background: radial-gradient(circle, var(--fui-brand-subtle-hover) 0%, transparent 72%);
}

.backdrop-grid {
  position: absolute;
  inset: 0;
  background-image:
    linear-gradient(to right, color-mix(in srgb, var(--fui-stroke-2) 60%, transparent) 1px, transparent 1px),
    linear-gradient(to bottom, color-mix(in srgb, var(--fui-stroke-2) 60%, transparent) 1px, transparent 1px);
  background-size: 32px 32px;
  mask-image: radial-gradient(ellipse 80% 70% at 50% 50%, var(--fui-text-1) 20%, transparent 100%);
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
  gap: 24px;
  padding: 16px 24px 48px;
}

/* ── 顶部时钟区 ── */
.lock-clock {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  text-align: center;
}

.clock-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 10px;
  margin-bottom: 4px;
  border-radius: var(--fui-radius-full);
  background: var(--fui-brand-subtle);
  border: 1px solid var(--fui-brand-border);
  color: var(--fui-brand);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  letter-spacing: 0.05em;
}

.clock-time {
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-display);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--fui-text-1);
  letter-spacing: 0.1em;
  line-height: 28px;
}

.clock-date {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}

/* ── 居中锁定卡片 ── */
.lock-card {
  position: relative;
  width: 100%;
  max-width: 400px;
  box-sizing: border-box;
  padding: 32px;
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  box-shadow: var(--fui-shadow-dialog);
  display: flex;
  flex-direction: column;
  gap: 24px;
  overflow: hidden;
}

.card-banner {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 56px;
  background: linear-gradient(
    180deg,
    color-mix(in srgb, var(--fui-brand-subtle) 65%, transparent) 0%,
    transparent 100%
  );
  pointer-events: none;
}

/* ── 用户身份信息 ── */
.lock-identity {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
}

.lock-avatar-wrap {
  position: relative;
  padding: 4px;
  border-radius: var(--fui-radius-full);
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  box-shadow: var(--fui-shadow-subtle);
}

.lock-avatar {
  width: 68px;
  height: 68px;
  border-radius: var(--fui-radius-full);
  background: var(--fui-brand-subtle);
  color: var(--fui-brand-foreground);
  border: 1px solid var(--fui-brand-border);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: var(--fui-fs-display);
  font-weight: 600;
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
  width: 24px;
  height: 24px;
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

.identity-name-row h2 {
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

/* ── 解锁表单 ── */
.lock-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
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
  color: var(--fui-warning-fg);
}

/* 密码框与提交按钮合成一个复合控件 */
.unlock-field {
  display: flex;
  align-items: center;
  height: 40px;
  padding: 0 4px 0 10px;
  box-sizing: border-box;
  background: var(--fui-neutral-bg-2);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  transition: background 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease;
}

.unlock-field:hover:not(.is-disabled):not(:focus-within) {
  border-color: var(--fui-stroke-1);
  background: var(--fui-neutral-bg-3);
}

.unlock-field:focus-within {
  background: var(--fui-neutral-bg-1);
  border-color: var(--fui-brand);
  box-shadow: 0 0 0 3px var(--fui-brand-subtle);
}

.unlock-field.is-error {
  border-color: var(--fui-danger-fg);
  box-shadow: 0 0 0 3px var(--fui-danger-bg);
}

.unlock-field.is-disabled {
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

.unlock-field:focus-within .field-prefix {
  color: var(--fui-brand);
}

.unlock-field input {
  flex: 1;
  min-width: 0;
  height: 100%;
  padding: 0;
  border: none;
  outline: none;
  background: transparent;
  color: var(--fui-text-1);
  font-family: inherit;
  font-size: var(--fui-fs-md);
  user-select: text;
}

.unlock-field input::placeholder {
  color: var(--fui-text-disabled);
  font-size: var(--fui-fs-base);
}

.unlock-field input:-webkit-autofill {
  -webkit-text-fill-color: var(--fui-text-1);
  -webkit-box-shadow: 0 0 0 1000px var(--fui-neutral-bg-2) inset;
}

.unlock-field:focus-within input:-webkit-autofill {
  -webkit-box-shadow: 0 0 0 1000px var(--fui-neutral-bg-1) inset;
}

.affix-button {
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  margin-right: 4px;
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

.unlock-submit {
  flex-shrink: 0;
  width: 32px;
  height: 30px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  border-radius: var(--fui-radius-md);
  background: var(--fui-brand);
  color: var(--fui-on-brand);
  cursor: pointer;
  transition: background 0.15s ease;
}

.unlock-submit:hover:not(:disabled) {
  background: var(--fui-brand-hover);
}

.unlock-submit:active:not(:disabled) {
  background: var(--fui-brand-pressed);
}

.unlock-submit:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.lock-error {
  margin-top: 2px;
  padding: 6px 10px;
  border-radius: var(--fui-radius-md);
  background: var(--fui-danger-bg);
  border: 1px solid var(--fui-danger-stroke);
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fui-fs-xs);
  color: var(--fui-danger-fg);
  line-height: 16px;
}

.error-icon {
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

/* ── 卡片底部栏 ── */
.card-footer {
  padding-top: 16px;
  border-top: 1px solid var(--fui-stroke-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.footer-hint {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.switch-account {
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-2);
  font-family: inherit;
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  flex-shrink: 0;
  transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}

.switch-account:hover {
  background: var(--fui-neutral-bg-3);
  border-color: var(--fui-stroke-1);
  color: var(--fui-text-1);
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

@keyframes spin {
  to { transform: rotate(360deg); }
}
</style>
