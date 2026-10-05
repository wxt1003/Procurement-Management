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

  /**
   * 等用户回答的确认框：确定 → true，取消 / 关闭 → false。
   * 用来替换原生 window.confirm（Windows 原生对话框，标题栏显示文件路径，和全站风格不一致），
   * 调用处仍可写成 `if (!(await askConfirm(...))) return`。
   */
  function askConfirm(options: Omit<ConfirmDangerOptions, 'onAccept'> & { danger?: boolean }): Promise<boolean> {
    return new Promise(resolve => {
      let settled = false
      const settle = (value: boolean) => {
        if (settled) return
        settled = true
        resolve(value)
      }
      confirm.require({
        message: options.message,
        header: options.header ?? '请确认',
        icon: 'pi pi-exclamation-triangle',
        rejectLabel: options.rejectLabel ?? '取消',
        acceptLabel: options.acceptLabel ?? '确定',
        acceptClass: options.danger ? 'p-button-danger' : undefined,
        accept: () => settle(true),
        reject: () => settle(false),
        onHide: () => settle(false),
      })
    })
  }

  return { confirm, confirmDanger, askConfirm }
}
