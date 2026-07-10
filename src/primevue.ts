// Centralized PrimeVue setup with runtime-switchable preset (Aura / Material / Lara / Nora).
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

/* [VISUAL ONLY] Enhanced brand palette + component tokens */
const SHARED_OVERRIDES = {
  semantic: {
    primary: {
      50:  '#EEF2FF',
      100: '#E0E7FF',
      200: '#C7D2FE',
      300: '#A5B4FC',
      400: '#818CF8',
      500: '#4F63D2',
      600: '#3B4FBF',
      700: '#2E3EA0',
      800: '#1E3A8A',
      900: '#1E3560',
      950: '#0F172A',
    },
    colorScheme: {
      light: {
        surface: {
          0:   '#ffffff',
          50:  '#F8F9FC',
          100: '#F1F3F8',
          200: '#E4E8F0',
          300: '#CBD5E1',
          400: '#94A3B8',
          500: '#64748B',
          600: '#475569',
          700: '#334155',
          800: '#1E293B',
          900: '#0F172A',
          950: '#020617',
        },
      },
    },
  },
  components: {
    datatable: {
      headerCellBackground: '#F8F9FC',
      headerCellBorderColor: '#E4E8F0',
      rowBorderColor: '#F1F3F8',
      headerCell: { padding: '6px 8px' },
      bodyCell:   { padding: '4px 8px' },
    },
    button: {
      borderRadius: '6px',
      paddingY: '4px',
      paddingX: '10px',
      sm: { fontSize: '0.8rem', paddingX: '0.75rem', paddingY: '0.375rem' },
    },
    inputtext: {
      borderRadius: '6px',
      paddingY: '4px',
      paddingX: '8px',
    },
    card: {
      borderRadius: '10px',
      shadow: '0 1px 3px rgba(15,23,42,0.08), 0 1px 2px rgba(15,23,42,0.06)',
    },
    dialog: {
      borderRadius: '12px',
    },
    tag: {
      borderRadius: '4px',
      fontSize: '0.75rem',
      paddingX: '0.5rem',
      paddingY: '0.15rem',
    },
    badge: {
      borderRadius: '4px',
      fontSize: '0.7rem',
      fontWeight: '600',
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
