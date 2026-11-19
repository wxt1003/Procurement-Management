// Centralized PrimeVue 4 setup — Aura 基准 + 紧凑密度 token
// 原则：
//   · 组件观感(圆角/颜色/悬停/浮层/焦点)全部交给 @primeuix/themes 预设 token；
//   · 本文件只做三件事：品牌主色(Fluent Blue)、与业务 chrome 一致的中性 surface ramp、
//     紧凑密度(控件 ≈32px、表格 8px/12px、13px 根字号下的稳定 px 值)；
//   · 不再在业务代码里用 CSS 硬覆盖 .p-*（历史残留请逐步清理）。
import { ref } from 'vue'
import type { App } from 'vue'
import PrimeVue from 'primevue/config'
import ToastService from 'primevue/toastservice'
import ConfirmationService from 'primevue/confirmationservice'
import Tooltip from 'primevue/tooltip'
import Aura from '@primevue/themes/aura'
import { definePreset, usePreset } from '@primevue/themes'


// ── Available presets (运行时切换器) ───────────────────────────────────────
export type PresetName = 'aura' | 'material' | 'lara' | 'nora'

/*
 * 只有默认的 Aura 打进首包；其余三套只在切换（或上次选过）时才加载。
 * 以前四套预设全部静态导入，业务里绝大多数时候只用 Aura。
 */
type BasePreset = typeof Aura
const PRESET_LOADERS: Record<PresetName, () => Promise<BasePreset>> = {
  aura: async () => Aura,
  material: () => import('@primevue/themes/material').then(module => module.default as BasePreset),
  lara: () => import('@primevue/themes/lara').then(module => module.default as BasePreset),
  nora: () => import('@primevue/themes/nora').then(module => module.default as BasePreset),
}

/* Fluent 2 Communication Blue 主色 ramp */
export const FLUENT_PRIMARY_RAMP = {
  50:  '#EFF6FC',
  100: '#EBF3FC',
  200: '#CFE4FA',
  300: '#B4D6FA',
  400: '#479EF5',
  500: '#0F6CBD', // Fluent 2 Communication Blue
  600: '#115EA3',
  700: '#0C3B5E',
  800: '#092C47',
  900: '#061D30',
  950: '#041320',
} as const

/* 中性 surface ramp 说明：
   · light：保留 Aura 默认 slate（文字/边框/选中语义都由 Aura 原样提供，对比度正确）；
   · dark：覆盖为业务灰阶，让 PrimeVue 浮层/输入/表格在暗色下与页面 chrome（fluent-tokens.css
     的暗色中性色）同色系，避免出现“深蓝黑面板镶在暖灰壳里”的割裂。

   ⚠ ramp 方向：surface.0 最浅、surface.950 最深，**亮暗两个 colorScheme 一致**。
   Aura 不是靠反转 ramp 来做暗色的，而是靠在暗色里取不同的档位，例如：
       text.color            = {surface.0}    → 必须是最浅（白字）
       content.background    = {surface.900}  → 深色面板
       formField.background  = {surface.950}  → 最深（输入框底）
       primary.contrastColor = {surface.900}  → 浅蓝主色按钮上的深色字
   本表曾经写反（0=#1C1C1C 最深、950=#FFFFFF 最浅），导致暗色下正文变近黑、
   输入框变白底、浮层变浅灰——整个暗色模式不可用。改动时务必保持由浅到深。 */
const SURFACE_DARK = {
  0:   '#FFFFFF',
  50:  '#F3F3F3', // Gray 100
  100: '#EDEDED', // Gray 200
  200: '#E2E2E2', // Gray 300
  300: '#C7C7C7', // Gray 400
  400: '#999999', // Gray 500
  500: '#7C7C7C', // Gray 600
  600: '#525252', // Gray 700
  700: '#383838', // Gray 800
  800: '#282828', // Gray 850
  900: '#212121', // Gray 875
  950: '#1C1C1C', // Gray 890
}

/* 紧凑密度：应用为 13px 根字号，控件高 ≈32px、表格格距 8px/12px；全部 px 写死。
   圆角/颜色不覆盖 = 各预设默认（Aura 6px/12px）。 */
const THEME_OVERRIDES = {
  semantic: {
    primary: FLUENT_PRIMARY_RAMP,
    /* Aura 默认给每个表单控件一层 0 1px 2px rgba(18,18,23,.05) 的投影。
       工具栏去掉卡片以后控件直接落在画布上，这层投影会让它们看着像浮起来的小块，
       和「只留表格一个面」的方向冲突，所以关掉。要改回 Aura 原样，删掉两处 shadow 即可。

       ⚠️ 这个 token 必须写在 **colorScheme.light / dark 里面**：Aura 是在
       colorScheme 层定义 formField.shadow 的（见 @primeuix/themes aura/base），
       写在外层的 semantic.formField.shadow 会被 colorScheme 的值盖掉，静默无效。 */
    colorScheme: {
      light: {
        // 亮色文字改用纯中性炭黑（与 fluent-tokens.css 的 --fui-text-* 对齐），
        // 提升 1x 屏小字对比度，避免 Aura 默认 slate-700/500 在白底上发灰发虚。
        text: {
          color: '#18181B',
          hoverColor: '#09090B',
          mutedColor: '#52525B',
          hoverMutedColor: '#3F3F46',
        },
        formField: {
          color: '#18181B',
          placeholderColor: '#71717A',
          disabledColor: '#71717A',
          shadow: 'none',
        },
      },
      dark:  { surface: SURFACE_DARK, formField: { shadow: 'none' } },
    },
    formField: {
      paddingX: '10px',
      paddingY: '6px',
    },
  },
  components: {
    datatable: {
      headerCell: { padding: '8px 12px' },
      bodyCell:   { padding: '8px 12px' },
    },
    dialog: {
      header:  { padding: '12px 16px' },
      content: { padding: '16px' },
      footer:  { padding: '10px 16px' },
    },
    drawer: {
      header:  { padding: '12px 16px' },
      content: { padding: '16px' },
      footer:  { padding: '10px 16px' },
    },
  },
} as const

async function buildPreset(name: PresetName) {
  return definePreset(await PRESET_LOADERS[name](), THEME_OVERRIDES)
}

// ── Reactive state (read by the switcher UI) ─────────────────────────────
const STORAGE_KEY = 'app:preset'
const DEFAULT_PRESET: PresetName = 'aura'

function loadSavedPreset(): PresetName {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved === 'aura' || saved === 'material' || saved === 'lara' || saved === 'nora') return saved
  } catch { /* ignore (e.g. SSR / non-browser) */ }
  return DEFAULT_PRESET
}

export const currentPreset = ref<PresetName>(loadSavedPreset())

// Runtime preset switch — call from anywhere in the app.
export function setPreset(name: PresetName): Promise<void> {
  if (name === currentPreset.value) return Promise.resolve()
  return buildPreset(name).then(preset => {
    usePreset(preset)
    currentPreset.value = name
    try { localStorage.setItem(STORAGE_KEY, name) } catch { /* ignore */ }
  }).catch(error => {
    console.error('[theme] preset load failed:', error)
  })
}

// ── Plugin install (once, from main.ts) ──────────────────────────────────
/** 上次选过非默认预设时要先加载它，再装 PrimeVue，避免先闪一下 Aura */
export async function installPrimeVue(app: App) {
  let preset
  try {
    preset = await buildPreset(currentPreset.value)
  } catch (error) {
    console.error('[theme] saved preset load failed, falling back to aura:', error)
    currentPreset.value = DEFAULT_PRESET
    preset = await buildPreset(DEFAULT_PRESET)
  }
  app.use(PrimeVue, {
    theme: {
      preset,
      options: {
        darkModeSelector: '.dark',
        cssLayer: false,
      },
    },
    ripple: false,
  })
  app.use(ToastService)
  app.use(ConfirmationService)
  app.directive('tooltip', Tooltip)
}
