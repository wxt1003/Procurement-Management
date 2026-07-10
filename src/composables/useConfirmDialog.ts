import { useConfirm } from 'primevue/useconfirm'

export interface ConfirmDangerOptions {
  message: string
  header?: string
  acceptLabel?: string
  rejectLabel?: string
  onAccept: () => void | Promise<void>
}

export function useConfirmDialog() {
  const confirm = useConfirm()

  function confirmDanger(options: ConfirmDangerOptions) {
    confirm.require({
      message: options.message,
      header: options.header ?? '删除确认',
      icon: 'pi pi-exclamation-triangle',
      rejectLabel: options.rejectLabel ?? '取消',
      acceptLabel: options.acceptLabel ?? '删除',
      acceptClass: 'p-button-danger',
      accept: options.onAccept,
    })
  }

  return { confirm, confirmDanger }
}
