import { useConfirm } from 'primevue/useconfirm'
import type { ConfirmationOptions } from 'primevue/confirmationoptions'

/**
 * 销售业务的确认框。由 `SalesConfirmDialog`（挂在 App.vue，group = sales）渲染，
 * 与全局默认的 ConfirmDialog 分开，其他模块不受影响。
 *
 * 只说这一步会有什么影响，不复述单据信息（客户、地址、明细）——点按钮的人正看着这张单。
 * 「会发生什么」放进说明，「要特别当心的」放进提示条。
 */
export const SALES_CONFIRM_GROUP = 'sales'

/** primary = 正常推进（过账、记账）· danger = 作废 / 删除 / 丢弃修改 · info = 可选的顺带操作 */
export type SalesConfirmTone = 'primary' | 'danger' | 'info'

export interface SalesConfirmPayload {
  header: string
  tone: SalesConfirmTone
  /** 说明这一步会发生什么 */
  body?: string
  /** 过账确认里的收款一行：已付款（绿）/ 未付款（黄），写明过账后欠款会怎样 */
  pay?: { paid: boolean; chip: string; text: string }
  /** 需要特别当心的情况（如库存会转负），黄色提示条 */
  note?: string
  acceptLabel: string
  rejectLabel: string
  /** 有它时主按钮变成 SplitButton，这里是收进下拉菜单的次要动作（如「不保存离开」） */
  menuAction?: { label: string; onClick: () => void }
}

export interface SalesConfirmOptions extends Partial<Omit<SalesConfirmPayload, 'header'>> {
  header: string
  acceptLabel: string
  onAccept?: () => void | Promise<void>
  onReject?: () => void
  /** Esc 或点遮罩关掉时 */
  onHide?: () => void
}

/** ConfirmationOptions 没有扩展字段，内容挂在这个键上交给弹窗 */
export type SalesConfirmation = ConfirmationOptions & { sales: SalesConfirmPayload }

export function useSalesConfirm() {
  const confirm = useConfirm()

  function ask(options: SalesConfirmOptions) {
    const sales: SalesConfirmPayload = {
      header: options.header,
      tone: options.tone ?? 'primary',
      body: options.body,
      pay: options.pay,
      note: options.note,
      acceptLabel: options.acceptLabel,
      rejectLabel: options.rejectLabel ?? '取消',
      menuAction: options.menuAction,
    }
    confirm.require({
      group: SALES_CONFIRM_GROUP,
      header: options.header,
      accept: options.onAccept,
      reject: options.onReject,
      onHide: options.onHide,
      sales,
    } as SalesConfirmation)
  }

  /**
   * 未保存离开：出库单、退货单共用同一套说法。
   * 传了 onSave：主按钮「保存并离开」，「不保存离开」收进下拉菜单；保存失败（校验没过等）就留在本页。
   */
  function askDiscard(onSave?: () => Promise<boolean>): Promise<boolean> {
    return new Promise(resolve => {
      if (onSave) {
        ask({
          header: '有未保存的修改',
          tone: 'danger',
          body: '离开前可以先保存草稿；不保存的话，这张单据上还没保存的修改会丢失。',
          acceptLabel: '保存并离开',
          rejectLabel: '继续编辑',
          menuAction: { label: '不保存离开', onClick: () => resolve(true) },
          onAccept: () => { onSave().then(resolve, () => resolve(false)) },
          onReject: () => resolve(false),
          onHide: () => resolve(false),
        })
        return
      }
      ask({
        header: '有未保存的修改',
        tone: 'danger',
        body: '离开后，这张单据上还没保存的修改会丢失。',
        acceptLabel: '不保存离开',
        rejectLabel: '继续编辑',
        onAccept: () => resolve(true),
        onReject: () => resolve(false),
        onHide: () => resolve(false),
      })
    })
  }

  return { ask, askDiscard }
}
