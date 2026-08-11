<template>
  <div class="lock-screen-backdrop">
    <canvas ref="canvasEl" class="particles-canvas"></canvas>
    <div class="lock-screen-grid"></div>
    <div class="glow-sphere sphere-1"></div>
    <div class="glow-sphere sphere-2"></div>
    <div class="glow-sphere sphere-3"></div>

    <div class="lock-card">
      <div class="lock-badge">
        <i class="ti ti-lock"></i>
      </div>

      <div class="user-info">
        <div class="avatar-ring">
          <div class="user-avatar">
            <i class="ti ti-user"></i>
          </div>
        </div>
        <h2 class="display-name">{{ user?.displayName || '系统用户' }}</h2>
        <p class="user-meta">@{{ user?.username || 'user' }} • {{ user?.organizationName || '默认组织' }}</p>
      </div>

      <form @submit.prevent="handleUnlock" class="lock-form">
        <div class="input-group">
          <div class="input-inner">
            <i class="ti ti-key input-icon"></i>
            <input
              v-model="password"
              type="password"
              placeholder="请输入密码解锁系统"
              required
              autofocus
              :disabled="loading"
              class="password-input"
            />
          </div>
        </div>

        <div v-if="errorMessage" class="error-banner">
          <i class="ti ti-alert-triangle"></i>
          <span>{{ errorMessage }}</span>
        </div>

        <button type="submit" class="unlock-btn" :disabled="loading">
          <span v-if="loading" class="spinner"></span>
          <span>{{ loading ? '验证中...' : '解 锁 系统' }}</span>
          <i v-if="!loading" class="ti ti-arrow-right"></i>
        </button>
      </form>

      <div class="lock-footer">
        <button class="switch-account-btn" @click="handleLogout">
          <i class="ti ti-logout"></i>
          <span>切换账号 / 退出登录</span>
        </button>
      </div>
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

const password = ref('')
const loading = ref(false)
const errorMessage = ref('')

const canvasEl = ref<HTMLCanvasElement | null>(null)
let rafId = 0
let cleanupResize: (() => void) | null = null

function initParticles() {
  const canvas = canvasEl.value
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  function resize() {
    canvas!.width = window.innerWidth
    canvas!.height = window.innerHeight
  }
  resize()
  window.addEventListener('resize', resize)
  cleanupResize = () => window.removeEventListener('resize', resize)

  interface Dot { x: number; y: number; vx: number; vy: number; r: number; a: number }

  const dots: Dot[] = Array.from({ length: 70 }, () => ({
    x: Math.random() * canvas.width,
    y: Math.random() * canvas.height,
    vx: (Math.random() - 0.5) * 0.5,
    vy: (Math.random() - 0.5) * 0.5,
    r: Math.random() * 1.5 + 0.5,
    a: Math.random() * 0.4 + 0.15,
  }))

  const MAX = 140

  function frame() {
    ctx!.clearRect(0, 0, canvas!.width, canvas!.height)
    for (const d of dots) {
      d.x += d.vx
      d.y += d.vy
      if (d.x < 0 || d.x > canvas!.width) d.vx *= -1
      if (d.y < 0 || d.y > canvas!.height) d.vy *= -1
      ctx!.beginPath()
      ctx!.arc(d.x, d.y, d.r, 0, Math.PI * 2)
      ctx!.fillStyle = `rgba(148,163,240,${d.a})`
      ctx!.fill()
    }
    for (let i = 0; i < dots.length; i++) {
      for (let j = i + 1; j < dots.length; j++) {
        const dx = dots[i].x - dots[j].x
        const dy = dots[i].y - dots[j].y
        const dist = Math.sqrt(dx * dx + dy * dy)
        if (dist < MAX) {
          ctx!.beginPath()
          ctx!.moveTo(dots[i].x, dots[i].y)
          ctx!.lineTo(dots[j].x, dots[j].y)
          ctx!.strokeStyle = `rgba(99,130,241,${(1 - dist / MAX) * 0.2})`
          ctx!.lineWidth = 0.8
          ctx!.stroke()
        }
      }
    }
    rafId = requestAnimationFrame(frame)
  }
  frame()
}

onMounted(initParticles)
onUnmounted(() => {
  cancelAnimationFrame(rafId)
  cleanupResize?.()
})

async function handleUnlock() {
  if (!password.value) {
    errorMessage.value = '请输入密码'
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
  } finally {
    loading.value = false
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
.lock-screen-backdrop {
  position: fixed;
  inset: 0;
  z-index: 10000;
  background: rgba(11, 15, 25, 0.92);
  backdrop-filter: blur(24px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  overflow: hidden;
  font-family: 'PingFangSC-Medium', var(--font-sans), sans-serif;
}

.particles-canvas {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 0;
}

.lock-screen-grid {
  position: absolute;
  inset: 0;
  background-image: radial-gradient(rgba(255, 255, 255, 0.08) 1px, transparent 1px);
  background-size: 32px 32px;
  opacity: 0.2;
  pointer-events: none;
  z-index: 0;
}

.glow-sphere {
  position: absolute;
  border-radius: 50%;
  filter: blur(100px);
  pointer-events: none;
  z-index: 0;
}

.sphere-1 {
  width: 500px;
  height: 500px;
  top: -140px;
  left: -140px;
  background: rgba(37, 99, 235, 0.3);
  animation: sphereDrift1 14s ease-in-out infinite alternate;
}

.sphere-2 {
  width: 550px;
  height: 550px;
  bottom: -160px;
  right: -160px;
  background: rgba(99, 102, 241, 0.25);
  animation: sphereDrift2 18s ease-in-out infinite alternate;
}

.sphere-3 {
  width: 350px;
  height: 350px;
  top: 40%;
  left: 55%;
  background: rgba(139, 92, 246, 0.18);
  animation: sphereDrift3 22s ease-in-out infinite alternate;
}

.lock-card {
  position: relative;
  z-index: 2;
  width: 100%;
  max-width: 400px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 20px;
  padding: 40px 32px 32px;
  box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.5);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 28px;
}

.lock-badge {
  position: absolute;
  top: -24px;
  width: 48px;
  height: 48px;
  border-radius: 50%;
  background: linear-gradient(135deg, #3b82f6 0%, #1d4ed8 100%);
  color: #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 22px;
  box-shadow: 0 0 20px rgba(59, 130, 246, 0.5);
  border: 2px solid rgba(255, 255, 255, 0.2);
}

.user-info {
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.avatar-ring {
  padding: 4px;
  border-radius: 50%;
  background: linear-gradient(135deg, rgba(255, 255, 255, 0.2), rgba(255, 255, 255, 0.05));
  margin-bottom: 4px;
}

.user-avatar {
  width: 64px;
  height: 64px;
  border-radius: 50%;
  background: #1e293b;
  color: #60a5fa;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 32px;
}

.display-name {
  font-family: 'PingFangSC-Semibold', var(--font-sans), sans-serif;
  margin: 0;
  font-size: 22px;
  font-weight: 700;
  color: #ffffff;
  letter-spacing: -0.01em;
}

.user-meta {
  margin: 0;
  font-size: 13px;
  color: #94a3b8;
}

.lock-form {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.input-inner {
  position: relative;
  display: flex;
  align-items: center;
}

.input-icon {
  position: absolute;
  left: 14px;
  font-size: 18px;
  color: #64748b;
  pointer-events: none;
}

.password-input {
  width: 100%;
  padding: 13px 14px 13px 42px;
  background: rgba(255, 255, 255, 0.06);
  border: 1.5px solid rgba(255, 255, 255, 0.12);
  border-radius: 12px;
  font-size: 15px;
  color: #ffffff;
  transition: all 0.2s ease;
  box-sizing: border-box;
}

.password-input:focus {
  outline: none;
  border-color: #3b82f6;
  background: rgba(255, 255, 255, 0.1);
  box-shadow: 0 0 0 4px rgba(59, 130, 246, 0.2);
}

.error-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  background: rgba(239, 68, 68, 0.15);
  border: 1px solid rgba(239, 68, 68, 0.3);
  border-radius: 10px;
  color: #fca5a5;
  font-size: 13px;
}

.unlock-btn {
  width: 100%;
  padding: 13px;
  background: linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%);
  color: #ffffff;
  border: none;
  border-radius: 12px;
  font-size: 15.5px;
  font-weight: 700;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  box-shadow: 0 4px 16px rgba(37, 99, 235, 0.4);
  transition: all 0.2s ease;
}

.unlock-btn:hover:not(:disabled) {
  transform: translateY(-1px);
  box-shadow: 0 6px 22px rgba(37, 99, 235, 0.5);
}

.unlock-btn:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

.spinner {
  width: 16px;
  height: 16px;
  border: 2px solid rgba(255, 255, 255, 0.35);
  border-top-color: #ffffff;
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}

.lock-footer {
  width: 100%;
  display: flex;
  justify-content: center;
}

.switch-account-btn {
  background: transparent;
  border: none;
  color: #94a3b8;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border-radius: 6px;
  transition: color 0.15s ease;
}

.switch-account-btn:hover {
  color: #ef4444;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

@keyframes sphereDrift1 {
  0%   { transform: translate(0, 0) scale(1); }
  50%  { transform: translate(60px, 40px) scale(1.12); }
  100% { transform: translate(20px, 80px) scale(0.95); }
}

@keyframes sphereDrift2 {
  0%   { transform: translate(0, 0) scale(1); }
  50%  { transform: translate(-50px, -30px) scale(1.08); }
  100% { transform: translate(-80px, 20px) scale(1.15); }
}

@keyframes sphereDrift3 {
  0%   { transform: translate(0, 0) scale(1); }
  40%  { transform: translate(-40px, 30px) scale(1.2); }
  100% { transform: translate(30px, -50px) scale(0.9); }
}
</style>
