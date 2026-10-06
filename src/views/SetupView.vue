<template>
  <div class="auth-page">
    <!-- Left Hero Banner Panel -->
    <div class="hero-panel">
      <div class="hero-bg-grid"></div>
      <div class="glow-sphere sphere-1"></div>
      <div class="glow-sphere sphere-2"></div>

      <div class="hero-content">
        <div class="brand-badge">
          <div class="brand-icon-wrapper">
            <FluentIcon name="settings" :size="20" class="brand-icon" />
          </div>
          <span class="brand-name">AIO Initialization Wizard</span>
        </div>

        <div class="hero-text">
          <h1 class="hero-title">
            欢迎使用 <br />
            <span class="gradient-text">进销存数据管理系统</span>
          </h1>
          <p class="hero-description">
            检测到系统为首次运行。初始化向导将协助您建立首个组织机构与最高系统管理员权限账号。
          </p>
        </div>

        <div class="feature-grid">
          <div class="feature-card">
            <div class="feature-icon"><FluentIcon name="building" :size="20" /></div>
            <div class="feature-info">
              <h4>组织与账套隔离</h4>
              <p>建立专属组织节点，为后续多门店或部门扩展奠定架构基础</p>
            </div>
          </div>
          <div class="feature-card">
            <div class="feature-icon"><FluentIcon name="shield-person" :size="20" /></div>
            <div class="feature-info">
              <h4>最高管理员掌控</h4>
              <p>管理员拥有用户创建、重置密码及全量模块的管理控制能力</p>
            </div>
          </div>
        </div>

        <div class="hero-footer">
          <span>Enterprise Edition v{{ appVersion }}</span>
          <span class="dot">•</span>
          <span>First Time Setup</span>
        </div>
      </div>
    </div>

    <!-- Right Setup Form Panel -->
    <div class="form-panel">
      <div class="form-wrapper">
        <div class="form-header">
          <h2>初始化系统账号</h2>
          <p class="form-subtitle">请设置您的组织名称与管理员初始密码</p>
        </div>

        <form @submit.prevent="handleSetup" class="setup-form">
          <div class="input-group">
            <label for="organizationName">组织 / 门店名称</label>
            <div class="input-inner">
              <FluentIcon name="building-store" :size="16" class="input-icon" />
              <input
                id="organizationName"
                v-model="form.organizationName"
                type="text"
                placeholder="例如：默认组织 或 渝北门店"
                required
                :disabled="loading"
              />
            </div>
          </div>

          <div class="input-group">
            <label for="username">管理员登录名</label>
            <div class="input-inner">
              <FluentIcon name="person" :size="16" class="input-icon" />
              <input
                id="username"
                v-model="form.username"
                type="text"
                placeholder="请输入登录用户名"
                required
                :disabled="loading"
              />
            </div>
          </div>

          <div class="input-group">
            <label for="displayName">显示姓名</label>
            <div class="input-inner">
              <FluentIcon name="person-tag" :size="16" class="input-icon" />
              <input
                id="displayName"
                v-model="form.displayName"
                type="text"
                placeholder="例如：系统管理员"
                required
                :disabled="loading"
              />
            </div>
          </div>

          <div class="input-group">
            <label for="password">初始密码 (至少 8 位)</label>
            <div class="input-inner">
              <FluentIcon name="lock" :size="16" class="input-icon" />
              <input
                id="password"
                v-model="form.password"
                type="password"
                placeholder="请设置初始密码"
                required
                :disabled="loading"
              />
            </div>
          </div>

          <div class="input-group">
            <label for="confirmPassword">确认初始密码</label>
            <div class="input-inner">
              <FluentIcon name="lock" :size="16" class="input-icon" />
              <input
                id="confirmPassword"
                v-model="form.confirmPassword"
                type="password"
                placeholder="请再次输入初始密码"
                required
                :disabled="loading"
              />
            </div>
          </div>

          <div v-if="errorMessage" class="error-banner">
            <FluentIcon name="warning" :size="16" class="error-icon" />
            <span>{{ errorMessage }}</span>
          </div>

          <button type="submit" class="submit-button" :disabled="loading">
            <span v-if="loading" class="spinner"></span>
            <span>{{ loading ? '正在初始化...' : '完成初始化并进入系统' }}</span>
            <FluentIcon v-if="!loading" name="arrow-right" :size="16" class="button-arrow" />
          </button>
        </form>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive } from 'vue'
import { setupInitialAdmin } from '../services/authService'

const appVersion = __APP_VERSION__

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
.auth-page {
  position: fixed;
  inset: 0;
  z-index: var(--fui-z-auth);
  display: flex;
  width: 100vw;
  height: 100vh;
  background-color: #0b0f19;
  font-family: var(--font-sans), sans-serif;
  overflow: hidden;
}

/* ── Left Hero Panel ────────────────────────────────────────── */
.hero-panel {
  flex: 1;
  position: relative;
  background: linear-gradient(135deg, #0b0f19 0%, #064e3b 50%, #0f172a 100%);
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
  background: rgba(255, 117, 54, 0.25);
}

.sphere-2 {
  width: 420px;
  height: 420px;
  bottom: -100px;
  right: -100px;
  background: rgba(255, 79, 0, 0.2);
}

.hero-content {
  position: relative;
  z-index: 2;
  max-width: 620px;
  display: flex;
  flex-direction: column;
  gap: 36px;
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
  font-family: var(--font-ui), sans-serif;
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
  color: #94a3b8;
  margin: 0;
}

.feature-grid {
  display: flex;
  flex-direction: column;
  gap: 16px;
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
  overflow-y: auto;
}

.form-wrapper {
  width: 100%;
  max-width: 400px;
  display: flex;
  flex-direction: column;
  gap: 24px;
}

.form-header h2 {
  font-family: var(--font-ui), sans-serif;
  margin: 0 0 6px;
  font-size: var(--fui-fs-display);
  font-weight: 600;
  color: var(--text-primary, #272835);
  letter-spacing: -0.01em;
}

.form-subtitle {
  margin: 0;
  font-size: var(--fui-fs-base);
  color: var(--text-secondary, #525866);
}

.setup-form {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.input-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.input-group label {
  font-size: var(--fui-fs-base);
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
  font-size: var(--fui-fs-lg);
  color: #94a3b8;
  pointer-events: none;
}

.input-inner input {
  width: 100%;
  padding: 11px 14px 11px 40px;
  border: 1.5px solid #e2e8f0;
  border-radius: 9px;
  font-size: var(--fui-fs-lg);
  color: #0f172a;
  background-color: #f8fafc;
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
  box-sizing: border-box;
}

.input-inner input:focus {
  outline: none;
  border-color: var(--color-primary, #ff4f00);
  background-color: #ffffff;
  box-shadow: 0 0 0 4px rgba(255, 79, 0, 0.12);
}

.error-banner {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  background-color: #fef2f2;
  border: 1px solid #fecaca;
  border-radius: 9px;
  color: #991b1b;
  font-size: var(--fui-fs-base);
}

.error-icon {
  font-size: var(--fui-fs-lg);
  color: #dc2626;
  flex-shrink: 0;
}

.submit-button {
  width: 100%;
  padding: 13px;
  margin-top: 6px;
  background: linear-gradient(135deg, #ff7536 0%, #ff4f00 100%);
  color: #ffffff;
  border: none;
  border-radius: 9px;
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  box-shadow: 0 4px 14px rgba(5, 150, 105, 0.3);
  transition: all 0.2s ease;
}

.submit-button:hover:not(:disabled) {
  transform: translateY(-1px);
  box-shadow: 0 6px 20px rgba(5, 150, 105, 0.4);
}

.submit-button:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

.button-arrow {
  font-size: var(--fui-fs-xl);
}

.spinner {
  width: 18px;
  height: 18px;
  border: 2.5px solid rgba(255, 255, 255, 0.35);
  border-top-color: #ffffff;
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

@media (max-width: 1024px) {
  .hero-panel {
    display: none;
  }
  .form-panel {
    width: 100vw;
    height: 100vh;
  }
}
</style>
