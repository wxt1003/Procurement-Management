<template>
  <div class="auth-page">
    <!-- 窗口是 frame: false，初始化页盖住了 AppTopBar：顶部留一条可拖动区域，右侧自备关闭按钮（同登录页） -->
    <header class="auth-titlebar">
      <button
        type="button"
        class="close-button"
        title="关闭"
        aria-label="关闭"
        @click="handleClose"
      >
        <FluentIcon name="dismiss" :size="14" />
      </button>
    </header>

    <main class="auth-main">
      <div class="auth-card">
        <div class="auth-brand">
          <div class="brand-mark">
            <FluentIcon name="settings" :size="18" />
          </div>
          <span class="brand-name">AIO DataCenter</span>
        </div>

        <div class="auth-heading">
          <h1>初始化系统</h1>
          <p>首次运行，请建立组织并设置最高管理员账号。管理员可创建用户、重置密码并管理全部模块。</p>
        </div>

        <form class="auth-form" @submit.prevent="handleSetup">
          <div class="field">
            <label for="organizationName">组织 / 门店名称</label>
            <input
              id="organizationName"
              v-model="form.organizationName"
              class="field-input"
              type="text"
              placeholder="例如：默认组织 或 渝北门店"
              required
              :disabled="loading"
            />
          </div>

          <div class="field-row">
            <div class="field">
              <label for="username">管理员登录名</label>
              <input
                id="username"
                v-model="form.username"
                class="field-input"
                type="text"
                placeholder="请输入登录用户名"
                autocomplete="username"
                required
                :disabled="loading"
              />
            </div>

            <div class="field">
              <label for="displayName">显示姓名</label>
              <input
                id="displayName"
                v-model="form.displayName"
                class="field-input"
                type="text"
                placeholder="例如：系统管理员"
                required
                :disabled="loading"
              />
            </div>
          </div>

          <div class="field">
            <label for="password">初始密码（至少 8 位）</label>
            <input
              id="password"
              v-model="form.password"
              class="field-input"
              type="password"
              placeholder="请设置初始密码"
              autocomplete="new-password"
              required
              :disabled="loading"
            />
          </div>

          <div class="field">
            <label for="confirmPassword">确认初始密码</label>
            <input
              id="confirmPassword"
              v-model="form.confirmPassword"
              class="field-input"
              type="password"
              placeholder="请再次输入初始密码"
              autocomplete="new-password"
              required
              :disabled="loading"
            />
          </div>

          <p v-if="errorMessage" class="auth-error" role="alert">
            <FluentIcon name="warning" :size="14" />
            <span>{{ errorMessage }}</span>
          </p>

          <button type="submit" class="submit-button" :disabled="loading">
            <span v-if="loading" class="spinner"></span>
            <span>{{ loading ? '正在初始化…' : '完成初始化并进入系统' }}</span>
          </button>
        </form>
      </div>

      <p class="auth-footer">首次运行设置 · v{{ appVersion }}</p>
    </main>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive } from 'vue'
import { setupInitialAdmin } from '../services/authService'

const appVersion = __APP_VERSION__

function handleClose() {
  window.desktop?.closeWindow?.()
}

const form = reactive({
  organizationName: '默认组织',
  username: 'admin',
  displayName: '系统管理员',
  password: '',
  confirmPassword: '',
})

const loading = ref(false)
const errorMessage = ref('')

async function handleSetup() {
  if (!form.organizationName.trim()) {
    errorMessage.value = '请输入组织名称'
    return
  }
  if (!form.username.trim()) {
    errorMessage.value = '请输入管理员账号'
    return
  }
  if (!form.displayName.trim()) {
    errorMessage.value = '请输入显示姓名'
    return
  }
  if (!form.password || form.password.length < 8) {
    errorMessage.value = '密码长度至少为 8 位'
    return
  }
  if (form.password !== form.confirmPassword) {
    errorMessage.value = '两次输入的密码不一致'
    return
  }

  loading.value = true
  errorMessage.value = ''

  try {
    await setupInitialAdmin({
      organizationName: form.organizationName.trim(),
      username: form.username.trim(),
      displayName: form.displayName.trim(),
      password: form.password,
    })
    window.location.href = '#/purchase'
    window.location.reload()
  } catch (err: any) {
    console.error('初始化失败:', err)
    if (err?.code === 'SETUP_NOT_ALLOWED' || err?.status === 409) {
      errorMessage.value = '系统已有用户，不能进行重复初始化'
    } else {
      errorMessage.value = err?.message || '初始化失败，请稍后重试'
    }
  } finally {
    loading.value = false
  }
}
</script>

<style scoped>
/* 与登录页（LoginView）同一套外观：浅灰底 + 居中白卡片 + 品牌蓝主按钮 */
.auth-page {
  position: fixed;
  inset: 0;
  z-index: var(--fui-z-auth);
  display: flex;
  flex-direction: column;
  background: var(--fui-neutral-bg-2);
  font-family: var(--fui-font-base);
  color: var(--fui-text-1);
  overflow: auto;
}

/* ── 顶部拖动条 + 关闭按钮 ── */
.auth-titlebar {
  flex-shrink: 0;
  height: 40px;
  display: flex;
  justify-content: flex-end;
  -webkit-app-region: drag;
}

.close-button {
  width: 48px;
  height: 40px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--fui-text-3);
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
  -webkit-app-region: no-drag;
}

.close-button:hover {
  background: var(--fui-danger-fg);
  color: var(--fui-on-brand);
}

.close-button:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: -2px;
}

/* ── 居中卡片：字段比登录多，卡片比登录页（360px）宽一些 ── */
.auth-main {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 20px;
  padding: 24px 24px 48px;
}

.auth-card {
  width: 100%;
  max-width: 440px;
  box-sizing: border-box;
  padding: 32px;
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  display: flex;
  flex-direction: column;
  gap: 24px;
}

.auth-brand {
  display: flex;
  align-items: center;
  gap: 10px;
}

.brand-mark {
  width: 32px;
  height: 32px;
  border-radius: var(--fui-radius-lg);
  background: var(--fui-brand);
  color: var(--fui-on-brand);
  display: flex;
  align-items: center;
  justify-content: center;
}

.brand-name {
  font-size: var(--fui-fs-md);
  font-weight: 600;
  color: var(--fui-text-1);
}

.auth-heading h1 {
  margin: 0 0 4px;
  font-size: var(--fui-fs-display);
  font-weight: 600;
  color: var(--fui-text-1);
}

.auth-heading p {
  margin: 0;
  font-size: var(--fui-fs-base);
  line-height: 20px;
  color: var(--fui-text-3);
}

/* ── 表单 ── */
.auth-form {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.field-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.field label {
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  color: var(--fui-text-2);
}

/* 输入框：浅灰底无边框，聚焦时转白底 + 品牌色描边（Frappe 风格），高度同登录页 36px */
.field-input {
  width: 100%;
  height: 36px;
  box-sizing: border-box;
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-3);
  color: var(--fui-text-1);
  font-family: inherit;
  font-size: var(--fui-fs-md);
  transition: background 0.15s ease, border-color 0.15s ease;
}

.field-input::placeholder {
  color: var(--fui-text-disabled);
}

.field-input:hover:not(:disabled):not(:focus) {
  background: var(--fui-neutral-bg-4);
}

.field-input:focus {
  outline: none;
  background: var(--fui-neutral-bg-1);
  border-color: var(--fui-brand);
}

.field-input:disabled {
  color: var(--fui-text-disabled);
}

/* 浏览器自动填充会强刷一层浅色底（暗色下成白底白字），用 inset 阴影盖回 token 底色 */
.field-input:-webkit-autofill,
.field-input:-webkit-autofill:hover,
.field-input:-webkit-autofill:focus {
  -webkit-text-fill-color: var(--fui-text-1);
  -webkit-box-shadow: 0 0 0 1000px var(--fui-neutral-bg-3) inset;
  caret-color: var(--fui-text-1);
}

.auth-error {
  margin: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fui-fs-sm);
  color: var(--fui-danger-fg);
}

.submit-button {
  height: 36px;
  margin-top: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: var(--fui-brand);
  color: var(--fui-on-brand);
  font-family: inherit;
  font-size: var(--fui-fs-md);
  font-weight: 500;
  cursor: pointer;
  transition: background 0.15s ease;
}

.submit-button:hover:not(:disabled) {
  background: var(--fui-brand-hover);
}

.submit-button:active:not(:disabled) {
  background: var(--fui-brand-pressed);
}

.submit-button:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: 2px;
}

.submit-button:disabled {
  opacity: 0.6;
  cursor: not-allowed;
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

.auth-footer {
  margin: 0;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  text-align: center;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}
</style>
