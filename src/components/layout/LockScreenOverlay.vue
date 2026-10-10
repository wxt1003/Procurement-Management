<template>
  <div class="lock-screen">
    <!-- 锁屏盖住了 AppTopBar（frame: false 窗口），顶部留一条拖动区域 -->
    <div class="lock-dragbar"></div>

    <div class="lock-clock">
      <div class="clock-time">{{ timeText }}</div>
      <div class="clock-date">{{ dateText }}</div>
    </div>

    <div class="lock-panel">
      <div class="lock-avatar">
        <img v-if="user?.avatar" :src="user.avatar" alt="头像" />
        <span v-else>{{ avatarInitial }}</span>
        <span class="lock-avatar-badge" title="已锁定">
          <FluentIcon name="lock" :size="12" :filled="true" />
        </span>
      </div>

      <div class="lock-identity">
        <h2>{{ user?.displayName || '系统用户' }}</h2>
        <p>
          <span>@{{ user?.username || 'user' }}</span>
          <span v-if="user?.organizationName"><span class="meta-dot">·</span>{{ user.organizationName }}</span>
        </p>
      </div>

      <form class="lock-form" @submit.prevent="handleUnlock">
        <div class="unlock-field" :class="{ 'is-error': !!errorMessage }">
          <input
            ref="passwordEl"
            v-model="password"
            type="password"
            placeholder="输入密码解锁"
            autocomplete="current-password"
            :disabled="loading"
            @input="errorMessage = ''"
          />
          <button
            type="submit"
            class="unlock-submit"
            :disabled="loading"
            title="解锁"
            aria-label="解锁"
          >
            <span v-if="loading" class="spinner"></span>
            <FluentIcon v-else name="arrow-right" :size="16" />
          </button>
        </div>
        <p class="lock-error" role="alert">{{ errorMessage }}</p>
      </form>

      <button type="button" class="switch-account" @click="handleLogout">
        切换账号
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { useRouter } from 'vue-router'
import { getAuthUser } from '../../services/authSession'
import { login, logout } from '../../services/authService'

const emit = defineEmits<{
  (e: 'unlock'): void
}>()

const router = useRouter()
const user = computed(() => getAuthUser())
const avatarInitial = computed(() => (user.value?.displayName || user.value?.username || '用').slice(0, 1).toUpperCase())

const password = ref('')
const loading = ref(false)
const errorMessage = ref('')
const passwordEl = ref<HTMLInputElement | null>(null)

const now = ref(new Date())
let clockTimer = 0
const timeText = computed(() =>
  now.value.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }),
)
const dateText = computed(() =>
  now.value.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' }),
)

onMounted(() => {
  passwordEl.value?.focus()
  clockTimer = window.setInterval(() => { now.value = new Date() }, 1000)
})
onUnmounted(() => {
  window.clearInterval(clockTimer)
})

async function handleUnlock() {
  if (!password.value) {
    errorMessage.value = '请输入密码'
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
  align-items: center;
  background: var(--fui-neutral-bg-2);
  font-family: var(--fui-font-base);
  color: var(--fui-text-1);
  overflow: auto;
}

.lock-dragbar {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 40px;
  -webkit-app-region: drag;
}

/* ── 时钟：放在上方三分之一，和下面的解锁区拉开层次 ── */
.lock-clock {
  margin-top: 16vh;
  text-align: center;
}

.clock-time {
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-display);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--fui-text-1);
  /* 字号受规范限制在 24px 以内，靠字距让时间更醒目 */
  letter-spacing: 0.08em;
}

.clock-date {
  margin-top: 4px;
  font-size: var(--fui-fs-base);
  color: var(--fui-text-3);
}

/* ── 解锁区 ── */
.lock-panel {
  width: 100%;
  max-width: 320px;
  margin-top: 48px;
  padding: 0 24px 48px;
  box-sizing: content-box;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.lock-avatar {
  position: relative;
  width: 72px;
  height: 72px;
  border-radius: var(--fui-radius-full);
  background: var(--fui-brand-subtle);
  color: var(--fui-brand-foreground);
  border: 1px solid var(--fui-brand-border);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: var(--fui-fs-display);
  font-weight: 600;
}

.lock-avatar img {
  width: 100%;
  height: 100%;
  border-radius: var(--fui-radius-full);
  object-fit: cover;
}

.lock-avatar-badge {
  position: absolute;
  right: -2px;
  bottom: -2px;
  width: 24px;
  height: 24px;
  box-sizing: border-box;
  border-radius: var(--fui-radius-full);
  border: 2px solid var(--fui-neutral-bg-2);
  background: var(--fui-brand);
  color: var(--fui-on-brand);
  display: flex;
  align-items: center;
  justify-content: center;
}

.lock-identity {
  margin-top: 16px;
  text-align: center;
}

.lock-identity h2 {
  margin: 0;
  font-size: var(--fui-fs-xl);
  font-weight: 600;
  color: var(--fui-text-1);
}

.lock-identity p {
  margin: 4px 0 0;
  font-size: var(--fui-fs-base);
  color: var(--fui-text-3);
}

.meta-dot {
  margin: 0 6px;
}

.lock-form {
  width: 100%;
  margin-top: 24px;
}

/* 密码框与提交按钮合成一个控件：白底 + 常规描边，聚焦转品牌色 */
.unlock-field {
  display: flex;
  align-items: center;
  height: 36px;
  padding: 0 4px 0 10px;
  box-sizing: border-box;
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  transition: border-color 0.15s ease;
}

.unlock-field:focus-within {
  border-color: var(--fui-brand);
}

.unlock-field.is-error {
  border-color: var(--fui-danger-fg);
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
}

.unlock-field input::placeholder {
  color: var(--fui-text-disabled);
}

.unlock-field input:-webkit-autofill {
  -webkit-text-fill-color: var(--fui-text-1);
  -webkit-box-shadow: 0 0 0 1000px var(--fui-neutral-bg-1) inset;
}

.unlock-submit {
  flex-shrink: 0;
  width: 28px;
  height: 28px;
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

/* 错误行常驻占位，出错时不会把下面的按钮顶下去 */
.lock-error {
  min-height: 20px;
  margin: 6px 0 0;
  font-size: var(--fui-fs-sm);
  line-height: 20px;
  color: var(--fui-danger-fg);
  text-align: center;
}

.switch-account {
  margin-top: 12px;
  height: 28px;
  padding: 0 10px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-3);
  font-family: inherit;
  font-size: var(--fui-fs-base);
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}

.switch-account:hover {
  background: var(--fui-neutral-hover);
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
