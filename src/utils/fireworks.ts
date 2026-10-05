/**
 * 收银台确认付款 / 退款后的小庆祝：每次从 烟花 / 彩带 / 星星 三种动画里随机放一种。
 * 临时铺一张全屏 canvas（不挡鼠标），放完自己移除。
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
  shape: 'dot' | 'rect' | 'star'
  gravity: number
  drag: number
  /** 旋转角 / 角速度（rect、star 用） */
  rot: number
  vr: number
  /** 左右飘动的幅度（彩带用） */
  sway: number
}

interface Shot {
  delay: number
  /** 到点时往粒子池里加粒子 */
  fire: (add: (p: Partial<Particle> & Pick<Particle, 'x' | 'y'>) => void) => void
}

const TOKENS = ['--fui-brand', '--fui-success-fg', '--fui-warning-fg', '--fui-danger-fg', '--fui-info-fg']

function palette(): string[] {
  const style = getComputedStyle(document.documentElement)
  const colors = TOKENS.map(name => style.getPropertyValue(name).trim()).filter(Boolean)
  return colors.length ? colors : ['currentColor']
}

/** 播放速度倍率：1 = 每帧按原参数推进，越小越慢（粒子寿命和出手间隔同比拉长） */
const SPEED = 0.6

const rand = (min: number, max: number) => min + Math.random() * (max - min)

/** 烟花：几朵错开时间的圆形礼花，围着出发点散开 */
function fireworksShots(cx: number, cy: number, colors: string[]): Shot[] {
  const burst = (x: number, y: number): Shot['fire'] => add => {
    const color = colors[Math.floor(Math.random() * colors.length)]
    const count = 46 + Math.floor(Math.random() * 18)
    for (let i = 0; i < count; i += 1) {
      const angle = (Math.PI * 2 * i) / count + Math.random() * 0.2
      const speed = rand(1.6, 4.8)
      add({
        x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        maxLife: rand(55, 85), size: rand(1.6, 3), color, gravity: 0.06, drag: 0.985,
      })
    }
  }
  return [
    { delay: 0, dx: 0, dy: 0 },
    { delay: 260, dx: -150, dy: -70 },
    { delay: 480, dx: 160, dy: -40 },
    { delay: 720, dx: -60, dy: -130 },
    { delay: 940, dx: 90, dy: -110 },
  ].map(s => ({ delay: s.delay, fire: burst(cx + s.dx, cy + s.dy) }))
}

/** 彩带：从出发点向上喷出一把彩色纸片，翻转着飘落 */
function confettiShots(cx: number, cy: number, colors: string[]): Shot[] {
  const wave = (count: number): Shot['fire'] => add => {
    for (let i = 0; i < count; i += 1) {
      const angle = -Math.PI / 2 + rand(-0.9, 0.9)
      const speed = rand(5, 12)
      add({
        x: cx + rand(-10, 10), y: cy,
        vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        maxLife: rand(90, 150), size: rand(5, 9), color: colors[Math.floor(Math.random() * colors.length)],
        shape: 'rect', gravity: 0.2, drag: 0.96, rot: rand(0, Math.PI * 2), vr: rand(-0.3, 0.3), sway: rand(0.2, 0.8),
      })
    }
  }
  return [{ delay: 0, fire: wave(50) }, { delay: 180, fire: wave(40) }, { delay: 380, fire: wave(30) }]
}

/** 星星：一把小星星从出发点附近升起，边转边闪着淡出 */
function starsShots(cx: number, cy: number, colors: string[]): Shot[] {
  const rise = (count: number): Shot['fire'] => add => {
    for (let i = 0; i < count; i += 1) {
      add({
        x: cx + rand(-110, 110), y: cy + rand(-20, 30),
        vx: rand(-0.4, 0.4), vy: rand(-2.6, -0.9),
        maxLife: rand(60, 100), size: rand(5, 10), color: colors[Math.floor(Math.random() * colors.length)],
        shape: 'star', gravity: -0.005, drag: 0.99, rot: rand(0, Math.PI), vr: rand(-0.08, 0.08),
      })
    }
  }
  return [0, 150, 300, 450, 600].map(delay => ({ delay, fire: rise(9) }))
}

function drawStar(ctx: CanvasRenderingContext2D, r: number) {
  ctx.beginPath()
  for (let i = 0; i < 10; i += 1) {
    const radius = i % 2 === 0 ? r : r * 0.45
    const angle = (Math.PI / 5) * i - Math.PI / 2
    const x = Math.cos(angle) * radius
    const y = Math.sin(angle) * radius
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.closePath()
  ctx.fill()
}

/** origin：动画出发的位置（屏幕坐标），缺省在屏幕中下部。名字沿用旧的，每次随机放三种之一 */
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
  const cx = origin?.x ?? width / 2
  const cy = origin?.y ?? height * 0.55
  const effects = [fireworksShots, confettiShots, starsShots]
  const shots = effects[Math.floor(Math.random() * effects.length)](cx, cy, colors)

  const particles: Particle[] = []
  const add: Parameters<Shot['fire']>[0] = p => {
    particles.push({
      vx: 0, vy: 0, life: 0, maxLife: 60, size: 2, color: colors[0], shape: 'dot',
      gravity: 0.06, drag: 0.985, rot: 0, vr: 0, sway: 0, ...p,
    })
  }
  const start = performance.now()
  let fired = 0

  const frame = (now: number) => {
    const elapsed = now - start
    while (fired < shots.length && elapsed * SPEED >= shots[fired].delay) {
      shots[fired].fire(add)
      fired += 1
    }

    ctx.clearRect(0, 0, width, height)
    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const p = particles[i]
      p.life += SPEED
      if (p.life > p.maxLife) {
        particles.splice(i, 1)
        continue
      }
      p.vx = p.vx * p.drag ** SPEED + (p.sway ? Math.sin(p.life * 0.15 + p.rot) * p.sway * 0.1 * SPEED : 0)
      p.vy = p.vy * p.drag ** SPEED + p.gravity * SPEED
      p.x += p.vx * SPEED
      p.y += p.vy * SPEED
      p.rot += p.vr * SPEED
      const t = p.life / p.maxLife
      ctx.globalAlpha = Math.max(0, 1 - t)
      ctx.fillStyle = p.color
      if (p.shape === 'dot') {
        ctx.beginPath()
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2)
        ctx.fill()
      } else {
        ctx.save()
        ctx.translate(p.x, p.y)
        ctx.rotate(p.rot)
        if (p.shape === 'rect') {
          // 纸片翻转：宽度随时间在 0~1 之间来回，看起来是在空中翻面
          ctx.scale(1, Math.abs(Math.cos(p.life * 0.2 + p.rot)) * 0.8 + 0.2)
          ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2)
        } else {
          // 星星：先放大再缩小，闪一下
          const pulse = 0.6 + 0.6 * Math.sin(Math.PI * Math.min(1, t * 1.4))
          drawStar(ctx, p.size * pulse)
        }
        ctx.restore()
      }
    }
    ctx.globalAlpha = 1

    if (fired < shots.length || particles.length) requestAnimationFrame(frame)
    else canvas.remove()
  }
  requestAnimationFrame(frame)
}
