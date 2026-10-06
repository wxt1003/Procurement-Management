<template>
  <div class="lock-screen-backdrop">
    <canvas ref="canvasEl" class="cyber-canvas"></canvas>
    <div class="cyber-scanlines"></div>

    <div class="lock-card">
      <div class="lock-badge">
        <FluentIcon name="lock" :size="22" :filled="true" />
      </div>

      <div class="user-info">
        <div class="avatar-halo-ring">
          <div class="user-avatar">
            <img v-if="user?.avatar" :src="user.avatar" class="lock-avatar-img" alt="头像" />
            <FluentIcon v-else name="person" :size="32" />
          </div>
        </div>
        <h2 class="display-name">{{ user?.displayName || '系统用户' }}</h2>
        <p class="user-meta">
          <span class="user-tag">@{{ user?.username || 'user' }}</span>
          <span class="meta-divider">•</span>
          <span>{{ user?.organizationName || '默认组织' }}</span>
        </p>
      </div>

      <form @submit.prevent="handleUnlock" class="lock-form">
        <div class="input-group">
          <div class="input-inner">
            <FluentIcon name="key" :size="18" class="input-icon" />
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
          <FluentIcon name="warning" :size="16" />
          <span>{{ errorMessage }}</span>
        </div>

        <button type="submit" class="unlock-btn" :disabled="loading">
          <span v-if="loading" class="spinner"></span>
          <span>{{ loading ? '验证中...' : '解 锁 系 统' }}</span>
          <FluentIcon v-if="!loading" name="chevron-right" :size="16" />
        </button>
      </form>

      <div class="lock-footer">
        <button class="switch-account-btn" @click="handleLogout">
          <FluentIcon name="logout" :size="14" />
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

interface QuantumNode {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  radius: number
  baseAlpha: number
  pulseSpeed: number
  pulsePhase: number
  color: string
}

function initCyberCanvas() {
  const canvas = canvasEl.value
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  let width = (canvas.width = window.innerWidth)
  let height = (canvas.height = window.innerHeight)

  let mouseX = width / 2
  let mouseY = height / 2

  function onMouseMove(e: MouseEvent) {
    mouseX = e.clientX
    mouseY = e.clientY
  }

  function resize() {
    if (!canvas) return
    width = canvas.width = window.innerWidth
    height = canvas.height = window.innerHeight
  }

  window.addEventListener('resize', resize)
  window.addEventListener('mousemove', onMouseMove)

  const palette = [
    'rgba(59, 130, 246, ',   // Blue
    'rgba(99, 102, 241, ',   // Indigo
    'rgba(168, 85, 247, ',   // Purple
    'rgba(14, 165, 233, ',   // Cyan
  ]

  const nodeCount = Math.min(90, Math.floor((width * height) / 12000))
  const nodes: QuantumNode[] = Array.from({ length: nodeCount }, () => ({
    x: Math.random() * width,
    y: Math.random() * height,
    z: Math.random() * 2 + 0.5,
    vx: (Math.random() - 0.5) * 0.45,
    vy: (Math.random() - 0.5) * 0.45,
    radius: Math.random() * 2 + 1,
    baseAlpha: Math.random() * 0.4 + 0.2,
    pulseSpeed: Math.random() * 0.03 + 0.015,
    pulsePhase: Math.random() * Math.PI * 2,
    color: palette[Math.floor(Math.random() * palette.length)],
  }))

  let time = 0

  function renderGrid() {
    ctx!.strokeStyle = 'rgba(59, 130, 246, 0.035)'
    ctx!.lineWidth = 1
    const gridSize = 45
    const offsetY = (time * 12) % gridSize

    ctx!.beginPath()
    for (let x = 0; x < width; x += gridSize) {
      ctx!.moveTo(x, 0)
      ctx!.lineTo(x, height)
    }
    for (let y = offsetY; y < height; y += gridSize) {
      ctx!.moveTo(0, y)
      ctx!.lineTo(width, y)
    }
    ctx!.stroke()
  }

  function renderEnergyWaves() {
    for (let i = 0; i < 3; i++) {
      ctx!.beginPath()
      const waveAlpha = 0.07 - i * 0.02
      ctx!.strokeStyle = `rgba(59, 130, 246, ${waveAlpha})`
      ctx!.lineWidth = 1.5
      for (let x = 0; x < width; x += 12) {
        const y = height / 2 + Math.sin(x * 0.004 + time * (0.8 + i * 0.3) + i) * (70 + i * 35)
        if (x === 0) ctx!.moveTo(x, y)
        else ctx!.lineTo(x, y)
      }
      ctx!.stroke()
    }
  }

  function renderFrame() {
    time += 0.015
    ctx!.clearRect(0, 0, width, height)

    // Deep Cyber Gradient Background
    const bgGrad = ctx!.createRadialGradient(
      width / 2, height / 2, 0,
      width / 2, height / 2, Math.max(width, height) * 0.85
    )
    bgGrad.addColorStop(0, '#0a0f1d')
    bgGrad.addColorStop(0.55, '#060811')
    bgGrad.addColorStop(1, '#020306')
    ctx!.fillStyle = bgGrad
    ctx!.fillRect(0, 0, width, height)

    renderGrid()
    renderEnergyWaves()

    // Draw Quantum Nodes & Constellation Connections
    for (let i = 0; i < nodes.length; i++) {
      const p = nodes[i]
      p.pulsePhase += p.pulseSpeed
      const alpha = p.baseAlpha + Math.sin(p.pulsePhase) * 0.22

      // Gentle interactive drift towards cursor distance
      const dx = mouseX - p.x
      const dy = mouseY - p.y
      const dist = Math.sqrt(dx * dx + dy * dy)
      if (dist < 180 && dist > 0) {
        const force = (180 - dist) / 180
        p.x -= (dx / dist) * force * 0.5
        p.y -= (dy / dist) * force * 0.5
      }

      p.x += p.vx * p.z
      p.y += p.vy * p.z

      if (p.x < 0) p.x = width
      if (p.x > width) p.x = 0
      if (p.y < 0) p.y = height
      if (p.y > height) p.y = 0

      // Glowing Node Dot
      ctx!.beginPath()
      ctx!.arc(p.x, p.y, p.radius * p.z, 0, Math.PI * 2)
      ctx!.fillStyle = p.color + Math.max(0.12, alpha) + ')'
      ctx!.shadowBlur = 10
      ctx!.shadowColor = p.color + '0.7)'
      ctx!.fill()
      ctx!.shadowBlur = 0

      // Inter-particle Connection Web
      for (let j = i + 1; j < nodes.length; j++) {
        const p2 = nodes[j]
        const pdx = p.x - p2.x
        const pdy = p.y - p2.y
        const pDist = Math.sqrt(pdx * pdx + pdy * pdy)
        if (pDist < 125) {
          const lineAlpha = (1 - pDist / 125) * 0.22
          ctx!.beginPath()
          ctx!.moveTo(p.x, p.y)
          ctx!.lineTo(p2.x, p2.y)
          ctx!.strokeStyle = `rgba(99, 102, 241, ${lineAlpha})`
          ctx!.lineWidth = 0.8
          ctx!.stroke()
        }
      }
    }

    rafId = requestAnimationFrame(renderFrame)
  }

  renderFrame()

  cleanupResize = () => {
    window.removeEventListener('resize', resize)
    window.removeEventListener('mousemove', onMouseMove)
  }
}

onMounted(initCyberCanvas)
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
  z-index: var(--fui-z-lock);
  background: #040711;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  overflow: hidden;
  font-family: var(--fui-font-base), sans-serif;
}

.cyber-canvas {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 0;
}

.cyber-scanlines {
  position: absolute;
  inset: 0;
  background: linear-gradient(
    rgba(18, 16, 16, 0) 50%,
    rgba(0, 0, 0, 0.25) 50%
  );
  background-size: 100% 4px;
  opacity: 0.35;
  pointer-events: none;
  z-index: 1;
}

/* Glassmorphism Cyber Card */
.lock-card {
  position: relative;
  z-index: 2;
  width: 100%;
  max-width: 410px;
  background: rgba(15, 23, 42, 0.65);
  backdrop-filter: blur(28px) saturate(180%);
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 24px;
  padding: 44px 34px 34px;
  box-shadow: 0 30px 60px -12px rgba(0, 0, 0, 0.65),
              0 0 30px rgba(59, 130, 246, 0.12);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 28px;
  transition: transform 0.3s cubic-bezier(0.16, 1, 0.3, 1);
}

/* Glowing Top Badge */
.lock-badge {
  position: absolute;
  top: -24px;
  width: 48px;
  height: 48px;
  border-radius: 50%;
  background: linear-gradient(135deg, #ff7536 0%, #ff4f00 100%);
  color: #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 22px;
  box-shadow: 0 0 24px rgba(255, 79, 0, 0.6);
  border: 2px solid rgba(255, 255, 255, 0.25);
  animation: badgePulse 3s ease-in-out infinite alternate;
}

.user-info {
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

/* Rotating Gradient Halo Ring around Avatar */
.avatar-halo-ring {
  position: relative;
  width: 80px;
  height: 80px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 3px;
  background: linear-gradient(135deg, #ff7536, #f59e0b, #ff4f00, #ff7536);
  background-size: 300% 300%;
  animation: haloRotate 6s linear infinite;
  box-shadow: 0 0 20px rgba(255, 79, 0, 0.35);
  margin-bottom: 4px;
}

.user-avatar {
  width: 100%;
  height: 100%;
  border-radius: 50%;
  background: #0f172a;
  color: #ff9057;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 34px;
  overflow: hidden;
}

.lock-avatar-img {
  width: 100%;
  height: 100%;
  border-radius: 50%;
  object-fit: cover;
}

.display-name {
  font-family: var(--fui-font-base), sans-serif;
  margin: 0;
  font-size: var(--fui-fs-xl);
  font-weight: 600;
  color: #ffffff;
  letter-spacing: -0.01em;
}

.user-meta {
  margin: 0;
  font-size: var(--fui-fs-base);
  color: #94a3b8;
  display: flex;
  align-items: center;
  gap: 6px;
}

.user-tag {
  color: #cbd5e1;
  font-weight: 400;
}

.meta-divider {
  color: #475569;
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
  font-size: var(--fui-fs-xl);
  color: #64748b;
  pointer-events: none;
  transition: color 0.2s ease;
}

.password-input {
  width: 100%;
  padding: 13px 14px 13px 42px;
  background: rgba(255, 255, 255, 0.05);
  border: 1.5px solid rgba(255, 255, 255, 0.12);
  border-radius: 12px;
  font-size: var(--fui-fs-lg);
  color: #ffffff;
  transition: all 0.2s ease;
  box-sizing: border-box;
}

.password-input:focus {
  outline: none;
  border-color: #ff4f00;
  background: rgba(255, 255, 255, 0.09);
  box-shadow: 0 0 0 4px rgba(255, 79, 0, 0.25);
}

.password-input:focus + .input-icon,
.input-inner:focus-within .input-icon {
  color: #ff4f00;
}

.error-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  background: rgba(239, 68, 68, 0.15);
  border: 1px solid rgba(239, 68, 68, 0.35);
  border-radius: 10px;
  color: #fca5a5;
  font-size: var(--fui-fs-base);
  animation: shake 0.3s ease;
}

.unlock-btn {
  width: 100%;
  padding: 13px;
  background: linear-gradient(135deg, #ff7536 0%, #ff4f00 100%);
  color: #ffffff;
  border: none;
  border-radius: 12px;
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  box-shadow: 0 4px 18px rgba(255, 79, 0, 0.45);
  transition: all 0.2s ease;
}

.unlock-btn:hover:not(:disabled) {
  transform: translateY(-1px);
  background: linear-gradient(135deg, #ff8952 0%, #ff4f00 100%);
  box-shadow: 0 6px 24px rgba(255, 79, 0, 0.55);
}

.unlock-btn:active:not(:disabled) {
  transform: translateY(0);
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
  font-size: var(--fui-fs-base);
  font-weight: 400;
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

@keyframes haloRotate {
  0% { background-position: 0% 50%; }
  50% { background-position: 100% 50%; }
  100% { background-position: 0% 50%; }
}

@keyframes badgePulse {
  0% { box-shadow: 0 0 16px rgba(37, 99, 235, 0.5); }
  100% { box-shadow: 0 0 28px rgba(99, 102, 241, 0.8); }
}

@keyframes shake {
  0%, 100% { transform: translateX(0); }
  20%, 60% { transform: translateX(-4px); }
  40%, 80% { transform: translateX(4px); }
}
</style>
