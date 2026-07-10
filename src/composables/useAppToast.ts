import { useToast } from 'primevue/usetoast'
import { errMsg } from '../utils/errors'

export const TOAST_LIFE = {
  SHORT: 1600,
  NORMAL: 2200,
  LONG: 3500,
  ERROR: 4000,
} as const

export function useAppToast() {
  const toast = useToast()

  function success(summary: string, detail?: string, life: number = TOAST_LIFE.NORMAL) {
    toast.add({ severity: 'success', summary, detail, life })
  }

  function info(summary: string, detail?: string, life: number = TOAST_LIFE.NORMAL) {
    toast.add({ severity: 'info', summary, detail, life })
  }

  function warn(summary: string, detail?: string, life: number = TOAST_LIFE.LONG) {
    toast.add({ severity: 'warn', summary, detail, life })
  }

  function error(summary: string, errorValue: unknown, life: number = TOAST_LIFE.ERROR) {
    toast.add({ severity: 'error', summary, detail: errMsg(errorValue), life })
  }

  return { toast, success, info, warn, error }
}
