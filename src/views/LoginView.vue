<template>
  <div class="auth-page">
    <button
      type="button"
      class="close-button"
      title="关闭"
      aria-label="关闭"
      @click="handleClose"
    >
      <FluentIcon name="dismiss" :size="14" />
    </button>

    <!-- Left Hero Banner Panel -->
    <div class="hero-panel">
      <div class="hero-bg-grid"></div>
      <div class="glow-sphere sphere-1"></div>
      <div class="glow-sphere sphere-2"></div>

      <div class="hero-content">
        <div class="brand-badge">
          <div class="brand-icon-wrapper">
            <FluentIcon name="box" :size="20" class="brand-icon" />
          </div>
          <span class="brand-name">AIO Procurement & Finance</span>
        </div>

        <div class="hero-text">
          <h1 class="hero-title">
            智能进销存 <br />
            <span class="gradient-text">与多终端数据同步系统</span>
          </h1>
          <p class="hero-description">
            一款高性能、多用户协同、离线就绪的采购、库存及财务全流程数字化管理平台。
          </p>
        </div>

        <div class="feature-grid">
          <div class="feature-card">
            <div class="feature-icon"><FluentIcon name="shield-lock" :size="20" /></div>
            <div class="feature-info">
              <h4>原生安全认证</h4>
              <p>采用符合工业标准的密码加盐 Hash 与 Token 机制</p>
            </div>
          </div>
          <div class="feature-card">
            <div class="feature-icon"><FluentIcon name="arrow-clockwise" :size="20" /></div>
            <div class="feature-info">
              <h4>双轨秒级同步</h4>
              <p>局域网内多客户端数据实时变动通知与自动续传</p>
            </div>
          </div>
          <div class="feature-card">
            <div class="feature-icon"><FluentIcon name="chart" :size="20" /></div>
            <div class="feature-info">
              <h4>财务流水一致性</h4>
              <p>资金流水与欠款账本解耦，严格审计防挂账丢失</p>
            </div>
          </div>
        </div>

        <div class="hero-footer">
          <span>Enterprise Edition v{{ appVersion }}</span>
          <span class="dot">•</span>
          <span>Security Verified</span>
        </div>
      </div>
    </div>

    <!-- Right Login Form Panel -->
    <div class="form-panel">
      <div class="form-wrapper">
        <div class="login-header">
          <div class="mobile-logo">
            <FluentIcon name="box" :size="28" />
          </div>
          <h2>欢迎回来</h2>
          <p class="form-subtitle">请输入您的账号与密码以登录系统</p>
        </div>

        <form @submit.prevent="handleLogin" class="login-form">
          <div class="input-group" :class="{ 'has-focus': focusedField === 'username' }">
            <label for="username">用户名</label>
            <div class="input-inner">
              <FluentIcon name="person" :size="16" class="input-icon" />
              <input
                id="username"
                v-model="form.username"
                type="text"
                placeholder="请输入用户名"
                required
                autocomplete="username"
                :disabled="loading"
                @focus="focusedField = 'username'"
                @blur="focusedField = ''"
              />
            </div>
          </div>

          <div class="input-group" :class="{ 'has-focus': focusedField === 'password' }">
            <div class="label-row">
              <label for="password">密码</label>
            </div>
            <div class="input-inner">
              <FluentIcon name="lock" :size="16" class="input-icon" />
              <input
                id="password"
                v-model="form.password"
                :type="showPassword ? 'text' : 'password'"
                placeholder="请输入密码"
                required
                autocomplete="current-password"
                :disabled="loading"
                @focus="focusedField = 'password'"
                @blur="focusedField = ''"
              />
              <button
                type="button"
                class="password-toggle"
                tabindex="-1"
                @click="showPassword = !showPassword"
              >
                <FluentIcon :name="showPassword ? 'eye-off' : 'eye'" :size="16" />
              </button>
            </div>
          </div>

          <div class="remember-row">
            <label class="remember-label">
              <input type="checkbox" v-model="rememberMe" class="remember-checkbox" />
              <span>记住我</span>
            </label>
          </div>

          <div v-if="errorMessage" class="error-banner">
            <FluentIcon name="warning" :size="16" class="error-icon" />
            <span>{{ errorMessage }}</span>
          </div>

          <button type="submit" class="submit-button" :disabled="loading">
            <span v-if="loading" class="spinner"></span>
            <span>{{ loading ? '正在准备中···' : '立 即 登 录' }}</span>
            <FluentIcon v-if="!loading" name="arrow-right" :size="16" class="button-arrow" />
          </button>
        </form>

        <div class="form-footer">
          <p>如需注册新账号或重置密码，请联系系统管理员</p>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, onMounted } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { login } from '../services/authService'

const REMEMBER_KEY = 'pm_remembered_username'

const router = useRouter()
const route = useRoute()
const appVersion = __APP_VERSION__

const form = reactive({
  username: '',
  password: '',
})

const focusedField = ref('')
const showPassword = ref(false)
const loading = ref(false)
const errorMessage = ref('')
const rememberMe = ref(false)

onMounted(() => {
  const saved = localStorage.getItem(REMEMBER_KEY)
  if (saved) {
    form.username = saved
    rememberMe.value = true
  }
  // 进货页（登录后默认落地页）是懒加载的，等登录成功再拉要多等几百毫秒；
  // 趁用户输入账号密码时先拉下来，失败也无妨，跳转时会再拉
  import('./PurchaseView.vue').catch(() => {})
})

function handleClose() {
  window.desktop?.closeWindow?.()
}

async function handleLogin() {
  if (!form.username.trim()) {
    errorMessage.value = '请输入用户名'
    return
  }
  if (!form.password) {
    errorMessage.value = '请输入密码'
    return
  }

  loading.value = true
  errorMessage.value = ''

  try {
    await login({
      username: form.username.trim(),
      password: form.password,
    })
    if (rememberMe.value) {
      localStorage.setItem(REMEMBER_KEY, form.username.trim())
    } else {
      localStorage.removeItem(REMEMBER_KEY)
    }
    const redirectPath = (route.query.redirect as string) || '/purchase'
    // 等主界面加载完再结束 loading，免得按钮先恢复、登录页又停一会儿才跳走，像卡住了
    await router.push(redirectPath)
  } catch (err: any) {
    console.error('登录失败:', err)
    if (err?.code === 'TOO_MANY_REQUESTS') {
      errorMessage.value = err.message || '登录尝试过于频繁，请稍后再试'
    } else if (err?.code === 'ACCOUNT_DISABLED') {
      errorMessage.value = '该账号已被禁用，请联系系统管理员'
    } else if (err?.code === 'INVALID_CREDENTIALS' || err?.status === 401) {
      errorMessage.value = '用户名或密码错误'
    } else if (err?.code === 'NETWORK_ERROR') {
      errorMessage.value = '无法连接到服务端，请检查网络设置'
    } else {
      errorMessage.value = err?.message || '登录失败，请稍后重试'
    }
  } finally {
    loading.value = false
  }
}
</script>

<style scoped>
.auth-page {
  position: fixed;
  inset: 0;
  z-index: var(--fui-z-auth);
  display: flex;
  width: 100vw;
  height: 100vh;
  background-color: #0b0f19;
  font-family: var(--fui-font-base), sans-serif;
  overflow: hidden;
}

/* ── Left Hero Panel ────────────────────────────────────────── */
.hero-panel {
  flex: 1;
  position: relative;
  background: linear-gradient(135deg, #0b0f19 0%, #111827 50%, #1e1b4b 100%);
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 60px 80px;
  overflow: hidden;
  border-right: 1px solid rgba(255, 255, 255, 0.08);
}

.hero-bg-grid {
  position: absolute;
  inset: 0;
  background-image: radial-gradient(rgba(255, 255, 255, 0.1) 1px, transparent 1px);
  background-size: 32px 32px;
  opacity: 0.25;
  pointer-events: none;
}

.glow-sphere {
  position: absolute;
  border-radius: 50%;
  filter: blur(90px);
  pointer-events: none;
}

.sphere-1 {
  width: 380px;
  height: 380px;
  top: -80px;
  left: -80px;
  background: rgba(37, 99, 235, 0.25);
}

.sphere-2 {
  width: 420px;
  height: 420px;
  bottom: -100px;
  right: -100px;
  background: rgba(99, 102, 241, 0.2);
}

.hero-content {
  position: relative;
  z-index: 2;
  max-width: 620px;
  display: flex;
  flex-direction: column;
  gap: 40px;
}

.brand-badge {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  padding: 6px 14px 6px 8px;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 999px;
  backdrop-filter: blur(12px);
  width: fit-content;
}

.brand-icon {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: linear-gradient(135deg, #ff7536 0%, #ff4f00 100%);
  display: flex;
  align-items: center;
  justify-content: center;
  color: #ffffff;
  font-size: var(--fui-fs-lg);
  box-shadow: 0 0 12px rgba(255, 79, 0, 0.5);
}

.brand-name {
  font-size: var(--fui-fs-md);
  font-weight: 600;
  color: #e2e8f0;
  letter-spacing: 0.03em;
}

.hero-title {
  font-family: var(--fui-font-base), sans-serif;
  font-size: 38px;
  font-weight: 600;
  line-height: 1.25;
  color: #ffffff;
  letter-spacing: -0.02em;
  margin: 0;
}

.gradient-text {
  background: linear-gradient(135deg, #ff9057 0%, #ff4f00 100%);
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
}

.hero-description {
  font-size: var(--fui-fs-lg);
  line-height: 1.6;
  color: #cbd5e1;
  margin: 0;
  max-width: 440px;
}

.feature-grid {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.feature-card {
  display: flex;
  align-items: flex-start;
  gap: 16px;
  padding: 16px;
  background: rgba(255, 255, 255, 0.03);
  border: 1px solid rgba(255, 255, 255, 0.06);
  border-radius: 12px;
  backdrop-filter: blur(8px);
  transition: transform 0.2s ease, background 0.2s ease;
}

.feature-card:hover {
  background: rgba(255, 255, 255, 0.06);
  transform: translateX(4px);
}

.feature-icon {
  width: 38px;
  height: 38px;
  border-radius: 10px;
  background: rgba(255, 79, 0, 0.15);
  color: #ff9057;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 20px;
  flex-shrink: 0;
}

.feature-info h4 {
  margin: 0 0 4px;
  font-size: var(--fui-fs-md);
  font-weight: 600;
  color: #f1f5f9;
}

.feature-info p {
  margin: 0;
  font-size: var(--fui-fs-base);
  color: #94a3b8;
  line-height: 1.4;
}

.hero-footer {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: var(--fui-fs-base);
  color: #64748b;
  font-weight: 400;
}

.hero-footer .dot {
  opacity: 0.5;
}

/* ── Right Form Panel ───────────────────────────────────────── */
.form-panel {
  width: 520px;
  background: #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 40px;
  box-sizing: border-box;
}

.form-wrapper {
  width: 100%;
  max-width: 380px;
  display: flex;
  flex-direction: column;
  gap: 32px;
}

.login-header h2 {
  font-family: var(--fui-font-base), sans-serif;
  margin: 0 0 8px;
  font-size: var(--fui-fs-display);
  font-weight: 600;
  color: var(--fui-text-1);
  letter-spacing: -0.01em;
}

.form-subtitle {
  margin: 0;
  font-size: var(--fui-fs-base);
  color: var(--fui-text-2);
}

.mobile-logo {
  display: none;
  width: 44px;
  height: 44px;
  border-radius: 12px;
  background: var(--fui-brand);
  color: #fff;
  align-items: center;
  justify-content: center;
  font-size: var(--fui-fs-display);
  margin-bottom: 16px;
}

.login-form {
  display: flex;
  flex-direction: column;
  gap: 22px;
}

.input-group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.input-group label {
  font-size: var(--fui-fs-md);
  font-weight: 600;
  color: #334155;
}

.input-inner {
  position: relative;
  display: flex;
  align-items: center;
}

.input-icon {
  position: absolute;
  left: 14px;
  font-size: var(--fui-fs-xl);
  color: #94a3b8;
  transition: color 0.2s ease;
  pointer-events: none;
}

.input-inner input {
  width: 100%;
  padding: 13px 40px 13px 42px;
  border: 1.5px solid #e2e8f0;
  border-radius: 10px;
  font-size: var(--fui-fs-lg);
  color: #0f172a;
  background-color: #f8fafc;
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
  box-sizing: border-box;
}

.input-inner input:hover {
  border-color: #cbd5e1;
  background-color: #ffffff;
}

.input-inner input:focus {
  outline: none;
  border-color: var(--fui-brand);
  background-color: #ffffff;
  box-shadow: 0 0 0 4px rgba(255, 79, 0, 0.12);
}

.input-group.has-focus .input-icon {
  color: var(--fui-brand);
}

.password-toggle {
  position: absolute;
  right: 12px;
  background: transparent;
  border: none;
  color: #94a3b8;
  font-size: var(--fui-fs-xl);
  cursor: pointer;
  padding: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  transition: color 0.15s ease;
}

.password-toggle:hover {
  color: #475569;
}

.remember-row {
  display: flex;
  align-items: center;
  margin-top: -6px;
}

.remember-label {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  font-size: var(--fui-fs-md);
  color: #475569;
  user-select: none;
}

.remember-checkbox {
  width: 15px;
  height: 15px;
  accent-color: var(--fui-brand);
  cursor: pointer;
  flex-shrink: 0;
}

.error-banner {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 14px;
  background-color: #fef2f2;
  border: 1px solid #fecaca;
  border-radius: 10px;
  color: #991b1b;
  font-size: var(--fui-fs-md);
  animation: shake 0.3s ease-in-out;
}

.error-icon {
  font-size: var(--fui-fs-xl);
  color: #dc2626;
  flex-shrink: 0;
}

.submit-button {
  width: 100%;
  padding: 14px;
  margin-top: 4px;
  background: linear-gradient(135deg, #ff7536 0%, #ff4f00 100%);
  color: #ffffff;
  border: none;
  border-radius: 10px;
  font-family: var(--fui-font-base), sans-serif;
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  box-shadow: 0 4px 14px rgba(255, 79, 0, 0.3);
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
}

.submit-button:hover:not(:disabled) {
  transform: translateY(-1px);
  box-shadow: 0 6px 20px rgba(255, 79, 0, 0.4);
  background: linear-gradient(135deg, #ff8952 0%, #ff4f00 100%);
}

.submit-button:active:not(:disabled) {
  transform: translateY(0);
}

.submit-button:disabled {
  opacity: 0.65;
  cursor: not-allowed;
  box-shadow: none;
}

.button-arrow {
  font-size: var(--fui-fs-xl);
  transition: transform 0.2s ease;
}

.submit-button:hover:not(:disabled) .button-arrow {
  transform: translateX(4px);
}

.spinner {
  width: 18px;
  height: 18px;
  border: 2.5px solid rgba(255, 255, 255, 0.35);
  border-top-color: #ffffff;
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}

.form-footer {
  text-align: center;
}

.form-footer p {
  margin: 0;
  font-size: var(--fui-fs-base);
  color: #94a3b8;
  line-height: 1.5;
}

/* ── 右上角关闭按钮 ───────────────────────
   窗口是 frame: false，而登录页盖住了 AppTopBar，所以这里要自备一个关闭入口，
   走和标题栏同一条 desktop.closeWindow 通道，hover 红沿用 Windows 的 #E81123。 */
.close-button {
  position: absolute;
  top: 14px;
  right: 14px;
  z-index: 10;
  width: 34px;
  height: 34px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--fui-text-2);
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
  -webkit-app-region: no-drag;
}

.close-button:hover {
  background: #e81123;
  color: #ffffff;
}

.close-button:active {
  background: #c4101f;
  color: #ffffff;
}

.close-button:focus-visible {
  outline: 2px solid var(--fui-brand);
  outline-offset: 2px;
}

/* 暗色下按钮压在 #1f1f1f 面板上，只需把静默色提亮；hover 的红底白字两种模式通用 */
.dark .close-button {
  color: var(--fui-text-3, #adadad);
}

/* ── 暗色模式：右侧表单面板 ───────────────────────────────────
   左侧 hero 本身就是深色，无需覆盖；右侧原本硬编码 #ffffff 白底，
   而文字走 var(--fui-text-1)（暗色下翻成近白），会出现白底白字。
   取值对齐 fluent-tokens 的暗色阶。 */
.dark .form-panel {
  background: var(--fui-neutral-bg-2, #1f1f1f);
}

.dark .login-header h2 {
  color: var(--fui-text-1, #ffffff);
}

.dark .form-subtitle {
  color: var(--fui-text-3, #adadad);
}

.dark .input-group label {
  color: var(--fui-text-2, #d6d6d6);
}

.dark .input-icon {
  color: var(--fui-text-3, #adadad);
}

.dark .input-inner input {
  border-color: var(--fui-stroke-2, #383838);
  background-color: var(--fui-neutral-bg-3, #141414);
  color: var(--fui-text-1, #ffffff);
}

.dark .input-inner input::placeholder {
  color: var(--fui-text-disabled, #5c5c5c);
}

.dark .input-inner input:hover {
  border-color: var(--fui-stroke-1, #525252);
  background-color: var(--fui-neutral-bg-4, #0c0c0c);
}

.dark .input-inner input:focus {
  border-color: var(--fui-brand);
  background-color: var(--fui-neutral-bg-4, #0c0c0c);
  box-shadow: 0 0 0 4px rgba(255, 79, 0, 0.22);
}

.dark .input-inner input:disabled {
  color: var(--fui-text-disabled, #5c5c5c);
  background-color: var(--fui-neutral-bg-2, #1f1f1f);
}

/* 浏览器记住密码后的自动填充会强刷近白底，必须用 inset 阴影顶掉 */
.dark .input-inner input:-webkit-autofill,
.dark .input-inner input:-webkit-autofill:hover,
.dark .input-inner input:-webkit-autofill:focus {
  -webkit-text-fill-color: var(--fui-text-1, #ffffff);
  -webkit-box-shadow: 0 0 0 1000px var(--fui-neutral-bg-3, #141414) inset;
  caret-color: var(--fui-text-1, #ffffff);
}

.dark .password-toggle {
  color: var(--fui-text-3, #adadad);
}

.dark .password-toggle:hover {
  color: var(--fui-text-1, #ffffff);
}

.dark .remember-label {
  color: var(--fui-text-2, #d6d6d6);
}

.dark .error-banner {
  background-color: var(--fui-danger-bg, #381316);
  border-color: var(--fui-danger-stroke, #782229);
  color: var(--fui-danger-fg, #f8727e);
}

.dark .error-icon {
  color: var(--fui-danger-fg, #f8727e);
}

.dark .form-footer p {
  color: var(--fui-text-3, #adadad);
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

@keyframes shake {
  0%, 100% { transform: translateX(0); }
  25% { transform: translateX(-4px); }
  75% { transform: translateX(4px); }
}

@media (max-width: 1024px) {
  .hero-panel {
    display: none;
  }
  .form-panel {
    width: 100vw;
    height: 100vh;
  }
  .mobile-logo {
    display: flex;
  }
}
</style>
