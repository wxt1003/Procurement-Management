import { computed, nextTick, ref } from 'vue'
import type { Ref } from 'vue'
import { useConfirm } from 'primevue/useconfirm'
import type { ToastMessageOptions } from 'primevue/toast'
import { updatePurchaseRecord } from '../../services/purchaseService'
import { errMsg } from '../../utils/errors'
import type { PurchaseRecord } from '../../types'

type PurchasePaymentOptions = {
  canPay: Readonly<Ref<boolean>>
  reloadRecords: () => Promise<void>
  formatDate: (date: Date) => string
  showToast: (message: ToastMessageOptions) => void
}

export function usePurchasePayment({ canPay, reloadRecords, formatDate, showToast }: PurchasePaymentOptions) {
  const confirm = useConfirm()
  const paymentTarget = ref<PurchaseRecord | null>(null)
  const paymentAmount = ref<number | null>(null)
  const paymentDefaultAmount = ref(0)
  const paymentMethod = ref<string | null>(null)
  const paymentMethods = ref<string[]>([])
  const paymentErr = ref('')
  const paymentSaving = ref(false)

  const isReturnPayment = computed(() => paymentDefaultAmount.value < 0)
  const paymentDefaultAbs = computed(() => Math.abs(paymentDefaultAmount.value))
  const paymentExceeds = computed(() => {
    const value = paymentAmount.value
    if (value == null || !Number.isFinite(value)) return false
    return Math.abs(value) - paymentDefaultAbs.value > 0.005
  })
  const paymentOverage = computed(() => paymentExceeds.value && paymentAmount.value != null
    ? Math.abs(paymentAmount.value) - paymentDefaultAbs.value
    : 0)

  async function cyclePayStatus(record: PurchaseRecord) {
    if (!canPay.value) return
    if (record.payStatus === 1) {
      const isReturn = record.qty < 0
      if (record.payLinkedAccountDate) {
        showToast({
          severity: 'warn',
          summary: isReturn ? '不允许手动改回待退款' : '不允许手动改回未付款',
          detail: isReturn
            ? `该退货记录已通过每日流水（${record.payLinkedAccountDate}）「货款」登记退款，请前往每日流水中操作`
            : `该进货记录已通过每日流水（${record.payLinkedAccountDate}）「货款」登记付款，请前往每日流水中操作`,
          life: 4000,
        })
        return
      }
      confirm.require({
        message: isReturn
          ? `确认将「${record.code} ${record.spec}」的退款状态撤销为待退款？`
          : `确认将「${record.code} ${record.spec}」的付款状态撤销为未付款？`,
        header: isReturn ? '撤销退款确认' : '撤销付款确认',
        rejectLabel: '取消',
        acceptLabel: isReturn ? '确认撤销退款' : '确认撤销',
        acceptClass: 'p-button-danger',
        accept: async () => {
          if (!canPay.value) return
          try {
            await updatePurchaseRecord(record.id, { payStatus: 0, payAmount: null, payDate: null, payMethod: null })
            await reloadRecords()
            showToast({
              severity: 'info',
              summary: isReturn ? '已撤销退款' : '已撤销付款',
              detail: record.code,
              life: 2000,
            })
          } catch (error) {
            showToast({
              severity: 'error',
              summary: isReturn ? '撤销退款失败' : '撤销付款失败',
              detail: errMsg(error),
              life: 4000,
            })
            void reloadRecords()
          }
        },
      })
      return
    }
    paymentTarget.value = record
    paymentDefaultAmount.value = Number(record.subtotal.toFixed(2))
    paymentAmount.value = paymentDefaultAmount.value
    paymentMethod.value = null
    paymentErr.value = ''
  }

  function closePaymentDialog() {
    if (paymentSaving.value) return
    paymentTarget.value = null
    paymentAmount.value = null
    paymentDefaultAmount.value = 0
    paymentMethod.value = null
    paymentErr.value = ''
  }

  function fillDefaultPaymentAmount() {
    paymentAmount.value = paymentDefaultAmount.value
    if (paymentErr.value) paymentErr.value = ''
  }

  function selectPaymentMethod(method: string) {
    paymentMethod.value = method
    paymentErr.value = ''
  }

  function onPaymentMethodKeydown(event: KeyboardEvent, method: string) {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
    if (!paymentMethods.value.length) return
    event.preventDefault()
    const currentIndex = paymentMethods.value.indexOf(method)
    const lastIndex = paymentMethods.value.length - 1
    let nextIndex = currentIndex >= 0 ? currentIndex : 0
    if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = lastIndex
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') nextIndex = nextIndex <= 0 ? lastIndex : nextIndex - 1
    else nextIndex = nextIndex >= lastIndex ? 0 : nextIndex + 1
    selectPaymentMethod(paymentMethods.value[nextIndex])
    // 付款方式按钮改用采购单结算弹窗那套 .po-method-btn，选择器要跟着走
    nextTick(() => document.querySelectorAll<HTMLButtonElement>('.po-method-btn')[nextIndex]?.focus())
  }

  async function confirmPayment() {
    if (!canPay.value || !paymentTarget.value || paymentSaving.value) return
    const value = paymentAmount.value
    if (value == null || !Number.isFinite(value)) {
      paymentErr.value = isReturnPayment.value ? '请输入有效的退款金额' : '请输入有效的付款金额'
      return
    }
    if (isReturnPayment.value && value > 0) {
      paymentErr.value = '退货记录的退款金额应为 0 或负数（退款）'
      return
    }
    if (!isReturnPayment.value && value < 0) {
      paymentErr.value = '请输入 0 或正数的付款金额'
      return
    }
    if (!paymentMethod.value) {
      paymentErr.value = isReturnPayment.value ? '请选择退款接收账户' : '请选择付款方式'
      return
    }
    // 金额超出应付**不再弹二次确认**：登记付款现在是浮层（Popover），
    // 在浮层上再叠一层模态会把浮层顶掉。超额由浮层内联表达——
    // 警示行写清多出多少，主按钮文案直接变成「仍按 ¥X 付款」，点它本身就是确认。
    await doConfirmPayment()
  }

  async function doConfirmPayment() {
    if (!canPay.value || !paymentTarget.value || paymentSaving.value || paymentAmount.value == null || !paymentMethod.value) return
    paymentSaving.value = true
    paymentErr.value = ''
    try {
      await updatePurchaseRecord(paymentTarget.value.id, {
        payStatus: 1,
        payAmount: paymentAmount.value,
        payDate: formatDate(new Date()),
        payMethod: paymentMethod.value,
      })
      paymentSaving.value = false
      closePaymentDialog()
      await reloadRecords()
      showToast({
        severity: 'success',
        summary: isReturnPayment.value ? '已设为已退款' : '已设为已付款',
        life: 2000,
      })
    } catch (error: any) {
      paymentSaving.value = false
      paymentErr.value = error?.message || '保存失败，请重试'
    }
  }

  return {
    paymentTarget, paymentAmount, paymentDefaultAmount, paymentMethod, paymentMethods, paymentErr, paymentSaving,
    isReturnPayment, paymentExceeds, paymentOverage,
    cyclePayStatus, closePaymentDialog, fillDefaultPaymentAmount, selectPaymentMethod, onPaymentMethodKeydown, confirmPayment,
  }
}
