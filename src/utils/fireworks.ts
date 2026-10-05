/**
 * 放烟花：收银台确认付款后的小庆祝。临时铺一张全屏 canvas（不挡鼠标），放完自己移除。
 * 颜色从主题 token 里取（--fui-*），暗色主题也跟着变；系统设了「减少动态效果」就不放。
 */

interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  maxLife: number
  size: number
  color: string
}

const TOKENS = ['--fui-brand', '--fui-success-fg', '--fui-warning-fg', '--fui-danger-fg', '--fui-info-fg']
const GRAVITY = 0.06
const DRAG = 0.985

function palette(): string[] {
  const style = getComputedStyle(document.documentElement)
  const colors = TOKENS.map(name => style.getPropertyValue(name).trim()).filter(Boolean)
  return colors.length ? colors : ['currentColor']
}

/** origin：烟花升起的位置（屏幕坐标），缺省在屏幕中下部 */
export function launchFireworks(origin?: { x: number; y: number }) {
  if (typeof document === 'undefined') return
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return

  const canvas = document.createElement('canvas')
  const dpr = window.devicePixelRatio || 1
  const width = window.innerWidth
  const height = window.innerHeight
  canvas.width = Math.round(width * dpr)
  canvas.height = Math.round(height * dpr)
  canvas.style.cssText = `position:fixed;inset:0;width:${width}px;height:${height}px;pointer-events:none;z-index:3000;`
  canvas.setAttribute('aria-hidden', 'true')
  document.body.appendChild(canvas)
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    canvas.remove()
    return
  }
  ctx.scale(dpr, dpr)

  const colors = palette()
  const particles: Particle[] = []
  const burst = (x: number, y: number) => {
    const color = colors[Math.floor(Math.random() * colors.length)]
    const count = 46 + Math.floor(Math.random() * 18)
    for (let i = 0; i < count; i += 1) {
      const angle = (Math.PI * 2 * i) / count + Math.random() * 0.2
      const speed = 1.6 + Math.random() * 3.2
      particles.push({
        x, y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: 0,
        maxLife: 55 + Math.random() * 30,
        size: 1.6 + Math.random() * 1.4,
        color,
      })
    }
  }

  // 几朵错开时间的烟花，围着出发点散开
  const cx = origin?.x ?? width / 2
  const cy = origin?.y ?? height * 0.55
  const shots = [
    { delay: 0, dx: 0, dy: 0 },
    { delay: 260, dx: -150, dy: -70 },
    { delay: 480, dx: 160, dy: -40 },
    { delay: 720, dx: -60, dy: -130 },
    { delay: 940, dx: 90, dy: -110 },
  ]
  const start = performance.now()
  let fired = 0

  const frame = (now: number) => {
    const elapsed = now - start
    while (fired < shots.length && elapsed >= shots[fired].delay) {
      const shot = shots[fired]
      burst(cx + shot.dx, cy + shot.dy)
      fired += 1
    }

    ctx.clearRect(0, 0, width, height)
    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const p = particles[i]
      p.life += 1
      if (p.life > p.maxLife) {
        particles.splice(i, 1)
        continue
      }
      p.vx *= DRAG
      p.vy = p.vy * DRAG + GRAVITY
      p.x += p.vx
      p.y += p.vy
      ctx.globalAlpha = Math.max(0, 1 - p.life / p.maxLife)
      ctx.fillStyle = p.color
      ctx.beginPath()
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.globalAlpha = 1

    if (fired < shots.length || particles.length) requestAnimationFrame(frame)
    else canvas.remove()
  }
  requestAnimationFrame(frame)
}
