import { readonly, ref } from 'vue'

// localStorage survives closing/reopening the application. Only Ctrl+Alt+K clears this flag.
// Documents, customer details and print choices never persist.
const MODE_KEY = 'procurement:print-only-mode'
function readMode() {
  try { return localStorage.getItem(MODE_KEY) === '1' } catch { return false }
}
const active = ref(readMode())
export const isPrintOnlyMode = readonly(active)

export function setPrintOnlyMode(value: boolean) {
  try {
    if (value) localStorage.setItem(MODE_KEY, '1')
    else localStorage.removeItem(MODE_KEY)
  } catch { /* In-memory isolation still applies if storage is unavailable. */ }
  active.value = value
}

/** Central routing policy: typing a URL cannot enter or leave this mode. */
export function printOnlyRedirect(path: string): string | null {
  if (active.value) return path === '/print-only' ? null : '/print-only'
  return path === '/print-only' ? '/login' : null
}
