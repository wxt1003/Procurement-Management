/**
 * 销售单据的展示规则：状态、欠款、单价来源。列表页和单据页共用，保证两处说法一致。
 *
 * 欠款状态由后端按 (单号, 地址) 匹配欠款流水算好（debtState），这里只负责说成人话；
 * 出库单和退货单同一个状态说法不同（记账 / 冲减），方向相反，不能共用一套文案。
 */
import type { PriceSource, SalesDocType, SalesOrder, SalesOrderItem } from '../types'

export const SALES_DOC_LABEL: Record<SalesDocType, string> = {
  OUT: '销售出库单',
  RETURN: '销售退货单',
  REVERSAL: '红冲单',
}

export type SalesStatusTone = 'draft' | 'posted' | 'danger' | 'void'

/** 界面上的状态：已红冲的原单与红冲单本身都算「红」，与列表的状态筛选口径一致 */
export function salesStatusView(order: Pick<SalesOrder, 'status' | 'docType' | 'reversedById'>) {
  if (order.status === 'DRAFT') return { label: '草稿', tone: 'draft' as SalesStatusTone }
  if (order.status === 'VOID') return { label: '已作废', tone: 'void' as SalesStatusTone }
  if (order.docType === 'REVERSAL') return { label: '红冲单', tone: 'danger' as SalesStatusTone }
  if (order.reversedById > 0) return { label: '已红冲', tone: 'danger' as SalesStatusTone }
  return { label: '已过账', tone: 'posted' as SalesStatusTone }
}

export type SalesDebtTone = 'done' | 'none' | 'wrong' | 'na'

export function salesDebtView(order: Pick<SalesOrder, 'debtState' | 'docType'> & Partial<Pick<SalesOrder, 'paymentMethod'>>) {
  const isReturn = order.docType === 'RETURN'
  switch (order.debtState) {
    case 'done':
      return { label: isReturn ? '已冲减' : '已记账', tone: 'done' as SalesDebtTone, title: '' }
    case 'paid':
      // 开单时在收银台整单结清，本来就不该记欠款，别说成「未记账」
      return {
        label: isReturn ? '已退款' : '已付清',
        tone: 'done' as SalesDebtTone,
        title: order.paymentMethod
          ? `开单时已用${order.paymentMethod}${isReturn ? '退款' : '付清'}，不涉及欠款`
          : `开单时已${isReturn ? '退款' : '付清'}，不涉及欠款`,
      }
    case 'none':
      return {
        label: isReturn ? '未冲减' : '未记账',
        tone: 'none' as SalesDebtTone,
        title: isReturn ? '当场退了现金的不用冲减' : '赊销要记账；现结的不用记',
      }
    case 'hanging':
      return {
        label: '需人工处理',
        tone: 'wrong' as SalesDebtTone,
        title: '原单已红冲，但欠款流水还在——红冲不会自动撤销欠款，请到地址账本手工处理',
      }
    case 'wrong':
      return {
        label: '异常 · 记成了正数',
        tone: 'wrong' as SalesDebtTone,
        title: '退货冲减欠款应记为负数，这里是正数，给客户多记了欠款',
      }
    default:
      return { label: '—', tone: 'na' as SalesDebtTone, title: '' }
  }
}

export type PriceChipTone = 'tier' | 'manual' | 'plain'

/**
 * 单价旁的来源标签。
 *
 * · 全局最近价不标：它只是「没有更好的参考时」的兜底，标出来反而让人以为有依据。
 * · 退货单的 LAST_CUSTOMER 是「这个地址上次出货价」——退货不新增来源值（表上有 CHECK 约束），
 *   复用这个值，按单据类型换个说法。
 */
export function priceChip(
  item: Pick<SalesOrderItem, 'priceSource' | 'priceSourceNote'>,
  docType: SalesDocType,
): { label: string; tone: PriceChipTone; title: string } | null {
  const source: PriceSource = item.priceSource
  if (source === 'LAST_GLOBAL') return null
  if (source === 'TIER') return { label: '客户价位', tone: 'tier', title: item.priceSourceNote }
  if (source === 'MANUAL') return { label: '手填', tone: 'manual', title: '' }
  return {
    label: docType === 'RETURN' ? '上次出货价' : '该客最近价',
    tone: 'plain',
    title: item.priceSourceNote,
  }
}
