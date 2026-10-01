import assert from 'node:assert/strict'
import { payDiff, payStatusView, priceChip, salesDebtView, salesStatusView } from './salesPresentation'

/* ── 状态：已红冲的原单和红冲单都算「红」，与列表状态筛选同口径 ── */
assert.equal(salesStatusView({ status: 'DRAFT', docType: 'OUT', reversedById: 0 }).label, '草稿')
assert.equal(salesStatusView({ status: 'VOID', docType: 'RETURN', reversedById: 0 }).tone, 'void')
assert.equal(salesStatusView({ status: 'POSTED', docType: 'OUT', reversedById: 0 }).label, '已过账')
assert.deepEqual(salesStatusView({ status: 'POSTED', docType: 'OUT', reversedById: 9 }), { label: '已红冲', tone: 'danger' })
assert.deepEqual(salesStatusView({ status: 'POSTED', docType: 'REVERSAL', reversedById: 0 }), { label: '红冲单', tone: 'danger' })

/* ── 欠款：出库说「记账」，退货说「冲减」；未记账不是待办 ── */
assert.equal(salesDebtView({ debtState: 'done', docType: 'OUT' }).label, '已记账')
assert.equal(salesDebtView({ debtState: 'done', docType: 'RETURN' }).label, '已冲减')
assert.equal(salesDebtView({ debtState: 'none', docType: 'OUT' }).label, '未记账')
assert.equal(salesDebtView({ debtState: 'none', docType: 'OUT' }).tone, 'none', '现结的单本来就不记，不能标成警告')
assert.equal(salesDebtView({ debtState: 'none', docType: 'RETURN' }).label, '未冲减')
assert.equal(salesDebtView({ debtState: 'paid', docType: 'OUT', paymentMethod: '微信' }).label, '已付清', '收银台已收款的不是「未记账」')
assert.equal(salesDebtView({ debtState: 'paid', docType: 'RETURN', paymentMethod: '现金' }).label, '已退款')
assert.equal(salesDebtView({ debtState: 'paid', docType: 'OUT' }).tone, 'done')
assert.equal(salesDebtView({ debtState: 'hanging', docType: 'OUT' }).tone, 'wrong')
assert.equal(salesDebtView({ debtState: 'wrong', docType: 'RETURN' }).tone, 'wrong')
assert.equal(salesDebtView({ debtState: 'na', docType: 'REVERSAL' }).label, '—')

/* ── 收银台：差额算优惠、超额按实收记；说法几处共用 ── */
assert.deepEqual(payDiff(59600, 60000), { shortCents: 400, overCents: 0 })
assert.deepEqual(payDiff(65000, 60000), { shortCents: 0, overCents: 5000 })
assert.deepEqual(payDiff(60000, 60000), { shortCents: 0, overCents: 0 })
assert.equal(payStatusView('OUT', '', 0, 60000).chip, '未付款')
assert.equal(payStatusView('RETURN', '', 0, 60000).chip, '未退款')
assert.ok(payStatusView('OUT', '', 0, 60000).note.includes('不会自动记账'))
assert.ok(payStatusView('RETURN', '', 0, 60000).note.includes('不会自动冲减'))
assert.equal(payStatusView('OUT', '微信', 60000, 60000).chip, '已付款 · 微信')
assert.ok(payStatusView('OUT', '微信', 60000, 60000).note.endsWith('不涉及欠款。'))
assert.ok(payStatusView('OUT', '微信', 59600, 60000).note.includes('差额 ¥4.00 按优惠 / 抹零处理'))
assert.ok(payStatusView('OUT', '微信', 65000, 60000).note.includes('多收 ¥50.00'))
assert.ok(payStatusView('RETURN', '现金', 5000, 6000).note.includes('已用现金退款 ¥50.00'))

/* ── 单价来源标签：全局最近价不标；退货的 LAST_CUSTOMER 说成「上次出货价」 ── */
assert.equal(priceChip({ priceSource: 'LAST_GLOBAL', priceSourceNote: '最近 ¥45.00' }, 'OUT'), null)
assert.equal(priceChip({ priceSource: 'TIER', priceSourceNote: '零售价' }, 'OUT')?.label, '客户价位')
assert.equal(priceChip({ priceSource: 'LAST_CUSTOMER', priceSourceNote: '' }, 'OUT')?.label, '该客最近价')
assert.equal(priceChip({ priceSource: 'LAST_CUSTOMER', priceSourceNote: '上次出货价 · XSCKD-1' }, 'RETURN')?.label, '上次出货价')
assert.equal(priceChip({ priceSource: 'MANUAL', priceSourceNote: '' }, 'RETURN')?.tone, 'manual')

console.log('销售单据状态、欠款说法与单价来源标签测试通过')
