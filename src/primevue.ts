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

/* [VISUAL ONLY] Modern Warm ERP brand palette + component tokens */
const SHARED_OVERRIDES = {
  semantic: {
    primary: {
      50:  '#FFF3EC',
      100: '#FFE3D2',
      200: '#FFC4A4',
      300: '#FFA071',
      400: '#FF7536',
      500: '#FF4F00',
      600: '#E04500',
      700: '#C73D00',
      800: '#A43300',
      900: '#822900',
      950: '#481400',
    },
    colorScheme: {
      light: {
        surface: {
          0:   '#ffffff',
          50:  '#F8F6F0',
          100: '#F4EFE9',
          200: '#EDE7DF',
          300: '#D8D3C5',
          400: '#B8B4A8',
          500: '#939084',
          600: '#605D52',
          700: '#302B27',
          800: '#261E1E',
          900: '#201515',
          950: '#140D0D',
        },
      },
    },
  },
  components: {
    datatable: {
      headerCellBackground: '#F4EFE9',
      headerCellBorderColor: '#D8D3C5',
      rowBorderColor: '#EAE5D9',
      headerCell: { padding: '8px 10px' },
      bodyCell:   { padding: '6px 10px' },
    },
    button: {
      borderRadius: '6px',
      paddingY: '5px',
      paddingX: '12px',
      sm: { fontSize: '0.8rem', paddingX: '0.75rem', paddingY: '0.375rem' },
    },
    inputtext: {
      borderRadius: '6px',
      paddingY: '4px',
      paddingX: '8px',
    },
    card: {
      borderRadius: '10px',
      shadow: '0 1px 3px rgba(32,21,21,0.06), 0 1px 2px rgba(32,21,21,0.04)',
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
