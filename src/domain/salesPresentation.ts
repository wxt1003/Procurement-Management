/**
 * 销售单据的展示规则：状态、欠款、单价来源。列表页和单据页共用，保证两处说法一致。
 *
 * 欠款状态由后端按 (单号, 地址) 匹配欠款流水算好（debtState），这里只负责说成人话；
 * 出库单和退货单同一个状态说法不同（记账 / 冲减），方向相反，不能共用一套文案。
 */
import type { PriceSource, SalesCashierValue, SalesDocType, SalesOrder, SalesOrderItem, SalesPayment } from '../types'
import { formatMoney } from '../utils/money'

export const SALES_DOC_LABEL: Record<SalesDocType, string> = {
  OUT: '销售出库单',
  RETURN: '销售退货单',
  REVERSAL: '红冲单',
}

export type SalesStatusTone = 'draft' | 'posted' | 'danger' | 'void'

/** 费用按明细判断，正负相抵为零的单也要提示；抹零（正数抵减 / 向上抹零增加）属于货款以外的差额。 */
export function salesExtraFeesText(order: Pick<SalesOrder, 'fees' | 'roundOffCents' | 'docType' | 'sourceDocType'>) {
  const rows = (order.fees ?? []).map(fee => ({ name: fee.name, amountCents: fee.amountCents }))
  if (order.roundOffCents > 0) rows.push({ name: '抹零', amountCents: -order.roundOffCents })
  else if (order.roundOffCents < 0) rows.push({ name: '向上抹零', amountCents: -order.roundOffCents })
  if (!rows.length) return ''
  const isReturn = order.docType === 'RETURN' || (order.docType === 'REVERSAL' && order.sourceDocType === 'RETURN')
  return [
    '本单有额外费用',
    ...rows.map(row => `${row.name}：${row.amountCents < 0 ? '−' : row.amountCents > 0 ? '+' : ''}¥${formatMoney(Math.abs(row.amountCents) / 100)}`),
    isReturn ? '正数增加退款，负数抵减退款' : '正数增加应收，负数抵减应收',
  ].join('\n')
}

export interface SalesItemSummaryView {
  /** 前两个不重复商品编号，如「21568、455014」；无明细时为空串 */
  codes: string
  /** 尾部计数，如「等共4项商品」或「共2项商品」；无明细时为空串 */
  countText: string
  /** 是否有未展示的商品编号（已加「等」字，无需额外间距） */
  truncated: boolean
  /** 悬停完整明细（每行一个商品） */
  title: string
}

const ITEM_SUMMARY_LIMIT = 2

/** 销售/退货列表商品摘要：展示前 2 个不重复编号 + 「等共 N 项商品」；悬停看全部明细 */
export function salesItemSummaryView(
  order: Pick<SalesOrder, 'itemCount' | 'itemSummaries'>,
): SalesItemSummaryView {
  const items = order.itemSummaries ?? []
  const totalCount = order.itemCount || items.length
  if (totalCount <= 0) return { codes: '', countText: '', truncated: false, title: '' }

  const uniqueCodes: string[] = []
  const seen = new Set<string>()
  for (const item of items) {
    const code = item.code.trim()
    if (code && !seen.has(code)) {
      seen.add(code)
      uniqueCodes.push(code)
    }
  }
  const truncated = uniqueCodes.length > ITEM_SUMMARY_LIMIT
  const codes = uniqueCodes.slice(0, ITEM_SUMMARY_LIMIT).join('、')
  const countText = `${truncated ? '等' : ''}共${totalCount}项商品`
  const title = items
    .map((item) => {
      const color = item.colorCode && item.colorCode !== 'DF' ? `（${item.colorCode}）` : ''
      return `${item.code}${color}${color ? '' : ' '}× ${item.qty}${item.unit}`
    })
    .join('\n')
  return { codes, countText, truncated, title }
}

/** 界面上的状态：已红冲的原单与红冲单本身都算「红」，与列表的状态筛选口径一致 */
export function salesStatusView(order: Pick<SalesOrder, 'status' | 'docType' | 'reversedById'>) {
  if (order.status === 'DRAFT') return { label: '草稿', tone: 'draft' as SalesStatusTone }
  if (order.status === 'VOID') return { label: '已作废', tone: 'void' as SalesStatusTone }
  if (order.docType === 'REVERSAL') return { label: '红冲单', tone: 'danger' as SalesStatusTone }
  if (order.reversedById > 0) return { label: '已红冲', tone: 'danger' as SalesStatusTone }
  return { label: '已过账', tone: 'posted' as SalesStatusTone }
}

/** done 钱已到位（已付清 / 已退款 / 账本已结清），绿 · booked 记进了账本、账本还没结清，蓝 */
export type SalesDebtTone = 'done' | 'booked' | 'none' | 'wrong' | 'na'

export function salesDebtView(
  order: Pick<SalesOrder, 'debtState' | 'docType'>
    & Partial<Pick<SalesOrder, 'paymentMethod' | 'paymentMethods' | 'ledgerSettled' | 'totalCents' | 'status' | 'reversedById'>>,
) {
  const isReturn = order.docType === 'RETURN'
  switch (order.debtState) {
    case 'done':
      // 记了欠款的出库单，地址账本后来收齐了（余额为 0）就说「已结清」，不再停在「已记账」
      if (!isReturn && order.ledgerSettled) {
        return { label: '已结清', tone: 'done' as SalesDebtTone, title: '已记入地址账本，账本欠款已结清' }
      }
      return { label: isReturn ? '已冲减' : '已记账', tone: 'booked' as SalesDebtTone, title: '' }
    case 'paid': {
      // 在收银台登记了「已付款」，或销售出库单应付金额为 0，不涉及欠款（抹零也不算欠款），别说成「未记账」
      const methods = paymentLabel(order.paymentMethods?.length ? order.paymentMethods : [order.paymentMethod ?? ''])
      return {
        label: isReturn ? '已退款' : '已付清',
        tone: 'done' as SalesDebtTone,
        title: methods
          ? `已用${methods}${isReturn ? '退款' : '付清'}，不涉及欠款`
          : !isReturn && order.totalCents != null && order.totalCents <= 0
            ? '应付金额为 ¥0.00，无需付款，不涉及欠款'
            : `已${isReturn ? '退款' : '付清'}，不涉及欠款`,
      }
    }
    case 'none':
      return {
        label: isReturn ? '未冲减' : '未记账',
        tone: 'none' as SalesDebtTone,
        title: isReturn ? '未退款的单：到单据页「地址账本欠款」里按需冲减' : '未付款的单：到单据页「地址账本欠款」里按需记入',
      }
    case 'hanging':
      return {
        label: '需人工处理',
        tone: 'wrong' as SalesDebtTone,
        title: '已红冲单据仍有关联欠款，请到地址账本核对',
      }
    case 'wrong':
      return isReturn
        ? {
            label: '异常 · 记成了正数',
            tone: 'wrong' as SalesDebtTone,
            title: '退货冲减欠款应记为负数，这里是正数，给客户多记了欠款',
          }
        : {
            label: '异常 · 金额不符',
            tone: 'wrong' as SalesDebtTone,
            title: '账本记入的欠款金额与本销售单金额不一致，请到地址账本核对更正',
          }
    default:
      if (order.docType === 'OUT' && order.status === 'POSTED' && !order.reversedById && order.totalCents != null && order.totalCents <= 0) {
        return { label: '已付清', tone: 'done' as SalesDebtTone, title: '应付金额为 ¥0.00，无需付款，不涉及欠款' }
      }
      return { label: '—', tone: 'na' as SalesDebtTone, title: '' }
  }
}

/* ── 收银台：已付款 / 未付款，组合支付 + 抹零 ─────────────────────── */

function cents(value: number) {
  return `¥${formatMoney(Math.abs(value) / 100)}`
}

/** 各笔收款之和（分） */
export function paidSum(payments: SalesPayment[]) {
  return payments.reduce((sum, payment) => sum + payment.amountCents, 0)
}

/** 付款方式的说法：一种 =「微信」，多种 =「组合 · 微信 + 现金」，没有 = 空串 */
export function paymentLabel(methods: string[]) {
  const list = methods.filter(Boolean)
  if (list.length <= 1) return list[0] ?? ''
  return `组合 · ${list.join(' + ')}`
}

/**
 * 登记完收款又改了明细、合计变了：只有一笔的跟着合计走（这一笔 = 合计 − 抹零），
 * 多笔的不知道该改哪一笔，退回未付款。和后端 applyOrderPayments 同一个规则
 */
export function cashierAfterTotalChange(value: SalesCashierValue, totalCents: number): SalesCashierValue {
  if (!value.payments.length) return value
  if (totalCents > 0 && paidSum(value.payments) + value.roundOffCents === totalCents) return value
  if (value.payments.length === 1 && totalCents > 0 && totalCents - value.roundOffCents > 0) {
    return {
      payments: [{ method: value.payments[0].method, amountCents: totalCents - value.roundOffCents }],
      roundOffCents: value.roundOffCents,
    }
  }
  return { payments: [], roundOffCents: 0 }
}

/**
 * 收银台状态的说法：页头胶囊、「金额合计」下一行、过账确认框、卡片共用，保证几处写的一样。
 * payments 为空 = 未付款（退货单 = 未退款）。
 */
export function payStatusView(docType: SalesDocType, value: SalesCashierValue, totalCents: number) {
  const isReturn = docType === 'RETURN'
  if (!value.payments.length) {
    return {
      paid: false,
      chip: isReturn ? '未退款' : '未付款',
      line: isReturn ? '未退款 · 过账后不自动冲减' : '未付款 · 过账后不自动记账',
      note: isReturn
        ? '过账后不会自动冲减欠款。需要时到这张单的查看页，在「地址账本欠款」里再冲减。'
        : '过账后不会自动记账。需要时到这张单的查看页，在「地址账本欠款」里再记入。',
    }
  }
  const methods = paymentLabel(value.payments.map(payment => payment.method))
  const roundOff = value.roundOffCents > 0
    ? `，抹零 ${cents(value.roundOffCents)}`
    : value.roundOffCents < 0
      ? `，向上抹零 ${cents(value.roundOffCents)}`
      : ''
  const head = isReturn ? '已退款' : '已付款'
  return {
    paid: true,
    chip: `${head} · ${value.payments.length > 1 ? '组合' : methods}`,
    line: `${head} · ${methods}${roundOff}`,
    note: `${value.payments.map(payment => `${payment.method} ${cents(payment.amountCents)}`).join(' + ')}${roundOff}`
      + `，合计 ${cents(totalCents)}。不涉及欠款。`,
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
