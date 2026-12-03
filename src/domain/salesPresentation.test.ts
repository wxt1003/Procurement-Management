import assert from 'node:assert/strict'
import {
  cashierAfterTotalChange,
  paidSum,
  paymentLabel,
  payStatusView,
  priceChip,
  salesDebtView,
  salesItemSummaryView,
  salesStatusView,
  salesExtraFeesText,
} from './salesPresentation'

/* ── 状态：已红冲的原单和红冲单都算「红」，与列表状态筛选同口径 ── */
assert.equal(salesStatusView({ status: 'DRAFT', docType: 'OUT', reversedById: 0 }).label, '草稿')
assert.equal(salesStatusView({ status: 'VOID', docType: 'RETURN', reversedById: 0 }).tone, 'void')
assert.equal(salesStatusView({ status: 'POSTED', docType: 'OUT', reversedById: 0 }).label, '已过账')
assert.deepEqual(salesStatusView({ status: 'POSTED', docType: 'OUT', reversedById: 9 }), { label: '已红冲', tone: 'danger' })
assert.deepEqual(salesStatusView({ status: 'POSTED', docType: 'REVERSAL', reversedById: 0 }), { label: '红冲单', tone: 'danger' })

/* ── 欠款：出库说「记账」，退货说「冲减」；未记账不是待办 ── */
assert.equal(salesDebtView({ debtState: 'done', docType: 'OUT' }).label, '已记账')
assert.equal(salesDebtView({ debtState: 'done', docType: 'RETURN' }).label, '已冲减')
assert.equal(salesDebtView({ debtState: 'done', docType: 'OUT' }).tone, 'booked', '已记账和已付清颜色要分开')
assert.equal(salesDebtView({ debtState: 'done', docType: 'OUT', ledgerSettled: true }).label, '已结清')
assert.equal(salesDebtView({ debtState: 'done', docType: 'OUT', ledgerSettled: true }).tone, 'done')
assert.equal(salesDebtView({ debtState: 'done', docType: 'RETURN', ledgerSettled: true }).label, '已冲减')
assert.equal(salesDebtView({ debtState: 'none', docType: 'OUT' }).label, '未记账')
assert.equal(salesDebtView({ debtState: 'none', docType: 'OUT' }).tone, 'none', '现结的单本来就不记，不能标成警告')
assert.equal(salesDebtView({ debtState: 'none', docType: 'RETURN' }).label, '未冲减')
assert.equal(salesDebtView({ debtState: 'paid', docType: 'OUT', paymentMethod: '微信' }).label, '已付清', '收银台已收款的不是「未记账」')
assert.equal(salesDebtView({ debtState: 'paid', docType: 'RETURN', paymentMethod: '现金' }).label, '已退款')
assert.equal(salesDebtView({ debtState: 'paid', docType: 'OUT' }).tone, 'done')
assert.equal(salesDebtView({ debtState: 'hanging', docType: 'OUT' }).tone, 'wrong')
assert.equal(salesDebtView({ debtState: 'wrong', docType: 'RETURN' }).tone, 'wrong')
assert.equal(salesDebtView({ debtState: 'wrong', docType: 'OUT' }).label, '异常 · 金额不符')
assert.equal(salesDebtView({ debtState: 'wrong', docType: 'OUT' }).tone, 'wrong')
assert.equal(salesDebtView({ debtState: 'na', docType: 'REVERSAL' }).label, '—')
assert.equal(
  salesDebtView({ debtState: 'paid', docType: 'OUT', totalCents: 0 }).title,
  '应付金额为 ¥0.00，无需付款，不涉及欠款',
  '应付金额为 0 的销售出库单显示已付清并说明无需付款',
)
assert.deepEqual(
  salesDebtView({ debtState: 'na', docType: 'OUT', status: 'POSTED', reversedById: 0, totalCents: 0 }),
  { label: '已付清', tone: 'done', title: '应付金额为 ¥0.00，无需付款，不涉及欠款' },
  '兜底：已过账且未红冲、应付为 0 的销售出库单即便是 na 也展示为已付清',
)
assert.equal(salesDebtView({ debtState: 'na', docType: 'OUT', status: 'DRAFT', reversedById: 0, totalCents: 0 }).label, '—')
assert.equal(salesDebtView({ debtState: 'na', docType: 'OUT', status: 'VOID', reversedById: 0, totalCents: 0 }).label, '—')
assert.equal(salesDebtView({ debtState: 'na', docType: 'OUT', status: 'POSTED', reversedById: 9, totalCents: 0 }).label, '—')
assert.equal(salesDebtView({ debtState: 'na', docType: 'RETURN', status: 'POSTED', reversedById: 0, totalCents: 0 }).label, '—')

assert.equal(
  salesDebtView({ debtState: 'paid', docType: 'OUT', paymentMethod: '组合', paymentMethods: ['微信', '现金'] }).title,
  '已用组合 · 微信 + 现金付清，不涉及欠款',
  '组合支付说出用了哪些方式',
)

/* ── 收银台：组合支付 + 抹零；说法几处共用 ── */
const unpaid = { payments: [], roundOffCents: 0 }
const combo = { payments: [{ method: '微信', amountCents: 30000 }, { method: '现金', amountCents: 29950 }], roundOffCents: 50 }
assert.equal(paidSum(combo.payments), 59950)
assert.equal(paymentLabel(['微信']), '微信')
assert.equal(paymentLabel(['微信', '现金']), '组合 · 微信 + 现金')
assert.equal(paymentLabel(['']), '')
assert.equal(payStatusView('OUT', unpaid, 60000).chip, '未付款')
assert.equal(payStatusView('RETURN', unpaid, 60000).chip, '未退款')
assert.ok(payStatusView('OUT', unpaid, 60000).note.includes('不会自动记账'))
assert.ok(payStatusView('RETURN', unpaid, 60000).note.includes('不会自动冲减'))
assert.equal(payStatusView('OUT', { payments: [{ method: '微信', amountCents: 60000 }], roundOffCents: 0 }, 60000).chip, '已付款 · 微信')
assert.equal(payStatusView('OUT', combo, 60000).chip, '已付款 · 组合')
assert.equal(payStatusView('OUT', combo, 60000).line, '已付款 · 组合 · 微信 + 现金，抹零 ¥0.50')
assert.ok(payStatusView('RETURN', combo, 60000).chip.startsWith('已退款'))
const roundUp = { payments: [{ method: '微信', amountCents: 3200 }], roundOffCents: -40 }
assert.equal(payStatusView('OUT', roundUp, 3160).line, '已付款 · 微信，向上抹零 ¥0.40')
assert.equal(payStatusView('OUT', roundUp, 3160).note, '微信 ¥32.00，向上抹零 ¥0.40，合计 ¥31.60。不涉及欠款。')
assert.equal(payStatusView('RETURN', roundUp, 3160).line, '已退款 · 微信，向上抹零 ¥0.40')

/* ── 合计变了：一笔的跟着走（抹零保留），多笔的退回未付款，没变不动 ── */
assert.equal(cashierAfterTotalChange(combo, 60000), combo, '合计没变：原样')
assert.deepEqual(cashierAfterTotalChange(combo, 90000), unpaid, '多笔：退回未付款')
assert.deepEqual(
  cashierAfterTotalChange({ payments: [{ method: '微信', amountCents: 59600 }], roundOffCents: 400 }, 90000),
  { payments: [{ method: '微信', amountCents: 89600 }], roundOffCents: 400 },
)
assert.deepEqual(
  cashierAfterTotalChange(roundUp, 5160),
  { payments: [{ method: '微信', amountCents: 5200 }], roundOffCents: -40 },
  '向上抹零单笔跟着新合计走',
)
assert.deepEqual(
  cashierAfterTotalChange(roundUp, 0),
  unpaid,
  '向上抹零在合计归零时必须退回未付款',
)
assert.deepEqual(
  cashierAfterTotalChange({ payments: [{ method: '微信', amountCents: 100 }], roundOffCents: 400 }, 300),
  unpaid,
  '抹零比新合计还大：退回未付款',
)
assert.equal(cashierAfterTotalChange(unpaid, 1), unpaid)

/* ── 单价来源标签：全局最近价不标；退货的 LAST_CUSTOMER 说成「上次出货价」 ── */
assert.equal(priceChip({ priceSource: 'LAST_GLOBAL', priceSourceNote: '最近 ¥45.00' }, 'OUT'), null)
assert.equal(priceChip({ priceSource: 'TIER', priceSourceNote: '零售价' }, 'OUT')?.label, '客户价位')
assert.equal(priceChip({ priceSource: 'LAST_CUSTOMER', priceSourceNote: '' }, 'OUT')?.label, '该客最近价')
assert.equal(priceChip({ priceSource: 'LAST_CUSTOMER', priceSourceNote: '上次出货价 · XSCKD-1' }, 'RETURN')?.label, '上次出货价')
assert.equal(priceChip({ priceSource: 'MANUAL', priceSourceNote: '' }, 'RETURN')?.tone, 'manual')

console.log('销售单据状态、欠款说法与单价来源标签测试通过')

const noFees = { docType: 'OUT' as const, sourceDocType: '' as const, roundOffCents: 0 }
assert.equal(salesExtraFeesText(noFees), '', '无费用不显示提示')
assert.equal(salesExtraFeesText({ ...noFees, fees: [] }), '')
assert.equal(salesExtraFeesText({ ...noFees, fees: [
  { name: '运费', amountCents: 8000 },
  { name: '优惠', amountCents: -3000 },
  { name: '定金抵扣', amountCents: -5000 },
] }), '本单有额外费用\n运费：+¥80.00\n优惠：−¥30.00\n定金抵扣：−¥50.00\n正数增加应收，负数抵减应收', '净费用为零也逐项显示，不能漏定金')
assert.equal(salesExtraFeesText({ ...noFees, roundOffCents: 50 }), '本单有额外费用\n抹零：−¥0.50\n正数增加应收，负数抵减应收')
assert.equal(salesExtraFeesText({ ...noFees, roundOffCents: -40 }), '本单有额外费用\n向上抹零：+¥0.40\n正数增加应收，负数抵减应收')
assert.equal(salesExtraFeesText({ ...noFees, docType: 'RETURN', roundOffCents: -40 }), '本单有额外费用\n向上抹零：+¥0.40\n正数增加退款，负数抵减退款')
assert.equal(salesExtraFeesText({ ...noFees, docType: 'RETURN', fees: [{ name: '退货运费', amountCents: -1500 }] }),
  '本单有额外费用\n退货运费：−¥15.00\n正数增加退款，负数抵减退款')
assert.ok(salesExtraFeesText({ ...noFees, docType: 'REVERSAL', sourceDocType: 'RETURN', roundOffCents: 10 }).endsWith('正数增加退款，负数抵减退款'))

/* ── 列表商品摘要：最多展示 2 个不重复编号 + 「等共 N 项商品」 ── */
assert.deepEqual(salesItemSummaryView({ itemCount: 0, itemSummaries: [] }), {
  codes: '', countText: '', truncated: false, title: '',
})
assert.deepEqual(
  salesItemSummaryView({
    itemCount: 1,
    itemSummaries: [{ code: '21568', colorCode: 'DF', qty: 30, unit: '片' }],
  }),
  { codes: '21568', countText: '共1项商品', truncated: false, title: '21568 × 30片' },
)
assert.deepEqual(
  salesItemSummaryView({
    itemCount: 2,
    itemSummaries: [
      { code: '21568', colorCode: 'A1', qty: 20, unit: '片' },
      { code: '455014', colorCode: 'DF', qty: 10, unit: '片' },
    ],
  }),
  { codes: '21568、455014', countText: '共2项商品', truncated: false, title: '21568（A1）× 20片\n455014 × 10片' },
)
assert.deepEqual(
  salesItemSummaryView({
    itemCount: 4,
    itemSummaries: [
      { code: '21568', colorCode: 'DF', qty: 10, unit: '片' },
      { code: '455014', colorCode: 'DF', qty: 5, unit: '片' },
      { code: '84301', colorCode: 'B2', qty: 8, unit: '片' },
      { code: '99001', colorCode: 'DF', qty: 2, unit: '箱' },
    ],
  }),
  {
    codes: '21568、455014',
    countText: '等共4项商品',
    truncated: true,
    title: '21568 × 10片\n455014 × 5片\n84301（B2）× 8片\n99001 × 2箱',
  },
  '超过 2 个不重复编号时展示前 2 个 + 等共N项商品',
)
assert.deepEqual(
  salesItemSummaryView({
    itemCount: 3,
    itemSummaries: [
      { code: '21568', colorCode: 'A1', qty: 10, unit: '片' },
      { code: '21568', colorCode: 'A2', qty: 12, unit: '片' },
      { code: '455014', colorCode: 'DF', qty: 5, unit: '片' },
    ],
  }),
  {
    codes: '21568、455014',
    countText: '共3项商品',
    truncated: false,
    title: '21568（A1）× 10片\n21568（A2）× 12片\n455014 × 5片',
  },
  '同编号不同色号去重展示，编号全部可见不加「等」',
)
assert.deepEqual(
  salesItemSummaryView({ itemCount: 3 }),
  { codes: '', countText: '共3项商品', truncated: false, title: '' },
  '缺少明细摘要数据时退化展示总项数',
)
