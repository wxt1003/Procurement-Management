// Centralized PrimeVue setup with Frappe Books Desktop Productivity theme presets
import { ref } from 'vue'
import type { App } from 'vue'
import PrimeVue from 'primevue/config'
import ToastService from 'primevue/toastservice'
import ConfirmationService from 'primevue/confirmationservice'
import Tooltip from 'primevue/tooltip'
import Aura from '@primevue/themes/aura'
import Lara from '@primevue/themes/lara'
import Material from '@primevue/themes/material'
import Nora from '@primevue/themes/nora'
import { definePreset, usePreset } from '@primevue/themes'

import 'primeicons/primeicons.css'

// ── Available presets ─────────────────────────────────────────────────────
export type PresetName = 'aura' | 'material' | 'lara' | 'nora'

const BASE_PRESETS = {
  aura: Aura,
  material: Material,
  lara: Lara,
  nora: Nora,
} as const

/* Frappe Books Design Tokens & Overrides (§4, §5, §8, §21, §25) */
const SHARED_OVERRIDES = {
  semantic: {
    primary: {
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
    },
    colorScheme: {
      light: {
        surface: {
          0:   '#FFFFFF',
          50:  '#FBFBFB', // Gray 25
          100: '#F8F8F8', // Gray 50
          200: '#F3F3F3', // Gray 100
          300: '#EDEDED', // Gray 200
          400: '#E2E2E2', // Gray 300
          500: '#C7C7C7', // Gray 400
          600: '#999999', // Gray 500
          700: '#7C7C7C', // Gray 600
          800: '#525252', // Gray 700
          900: '#171717', // Gray 900
          950: '#0A0A0A',
        },
      },
      dark: {
        surface: {
          0:   '#1C1C1C', // Gray 890
          50:  '#212121', // Gray 875
          100: '#282828', // Gray 850
          200: '#383838', // Gray 800
          300: '#525252', // Gray 700
          400: '#7C7C7C', // Gray 600
          500: '#999999', // Gray 500
          600: '#C7C7C7', // Gray 400
          700: '#E2E2E2', // Gray 300
          800: '#EDEDED', // Gray 200
          900: '#F3F3F3', // Gray 100
          950: '#FFFFFF',
        },
      },
    },
  },
  components: {
    datatable: {
      headerCellBackground: 'var(--surface-subtle, #FBFBFB)',
      headerCellBorderColor: 'var(--border, #EDEDED)',
      rowBorderColor: 'var(--border, #EDEDED)',
      headerCell: { padding: '8px 12px' },
      bodyCell:   { padding: '8px 12px' },
    },
    button: {
      borderRadius: '4px',
      paddingY: '5px',
      paddingX: '12px',
      fontSize: '13px',
      fontWeight: '500',
      sm: { fontSize: '12px', paddingX: '8px', paddingY: '3px', fontWeight: '500' },
    },
    inputtext: {
      borderRadius: '4px',
      paddingY: '5px',
      paddingX: '10px',
      fontSize: '13px',
      fontWeight: '400',
    },
    autocomplete: {
      overlay: {
        background: '#FFFFFF',
        borderColor: '#E0E0E0',
        borderRadius: '4px',
        color: '#242424',
        shadow: '0 4px 12px rgba(0, 0, 0, 0.12)',
      },
      option: {
        focusBackground: '#F5F5F5',
        selectedBackground: '#EBF3FC',
        selectedFocusBackground: '#CFE4FA',
        color: '#242424',
        focusColor: '#242424',
        selectedColor: '#0F6CBD',
      },
    },
    select: {
      borderRadius: '4px',
      paddingY: '5px',
      paddingX: '10px',
      fontSize: '13px',
      fontWeight: '400',
      overlay: {
        background: '#FFFFFF',
        borderColor: '#E0E0E0',
        borderRadius: '4px',
        color: '#242424',
        shadow: '0 4px 12px rgba(0, 0, 0, 0.12)',
      },
      option: {
        focusBackground: '#F5F5F5',
        selectedBackground: '#EBF3FC',
        selectedFocusBackground: '#CFE4FA',
        color: '#242424',
        focusColor: '#242424',
        selectedColor: '#0F6CBD',
      },
    },
    card: {
      borderRadius: '8px',
      shadow: '0 1px 2px rgba(0,0,0,0.04)',
    },
    dialog: {
      borderRadius: '8px',
      header: { padding: '14px 18px' },
      content: { padding: '18px' },
      footer: { padding: '12px 18px' },
    },
    drawer: {
      header: { padding: '16px 20px' },
      content: { padding: '20px' },
      footer: { padding: '14px 20px' },
    },
    tag: {
      borderRadius: '9999px',
      fontSize: '11px',
      fontWeight: '500',
      paddingX: '6px',
      paddingY: '2px',
    },
    badge: {
      borderRadius: '9999px',
      fontSize: '11px',
      fontWeight: '500',
    },
  },
}

function buildPreset(name: PresetName) {
  return definePreset(BASE_PRESETS[name], SHARED_OVERRIDES)
}

// ── Reactive state (read by the switcher UI) ─────────────────────────────
const STORAGE_KEY = 'app:preset'
const DEFAULT_PRESET: PresetName = 'nora'

function loadSavedPreset(): PresetName {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved === 'aura' || saved === 'material' || saved === 'lara' || saved === 'nora') return saved
  } catch { /* ignore (e.g. SSR / non-browser) */ }
  return DEFAULT_PRESET
}

export const currentPreset = ref<PresetName>(loadSavedPreset())

// Runtime preset switch — call from anywhere in the app.
export function setPreset(name: PresetName) {
  if (name === currentPreset.value) return
  usePreset(buildPreset(name))
  currentPreset.value = name
  try { localStorage.setItem(STORAGE_KEY, name) } catch { /* ignore */ }
}

// ── Plugin install (once, from main.ts) ──────────────────────────────────
export function installPrimeVue(app: App) {
  app.use(PrimeVue, {
    theme: {
      preset: buildPreset(currentPreset.value),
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
