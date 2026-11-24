import assert from 'node:assert/strict'
import {
  computeCreditAndGrowthSummary,
  computeCustomerTypeBreakdown,
  computeDebtConcentration,
  computeDormantDebtSummary,
  computeFilteredSummary,
  computeOverdueSummary,
  formatSharePct,
} from './customerStats'
import type { Customer, Ledger } from '../types'

const NOW_MS = new Date('2026-11-24T12:00:00').getTime()

function makeCustomer(overrides: Partial<Customer> & { id: number; name: string }): Customer {
  return {
    type: 'INDIVIDUAL',
    phone: '',
    remark: '',
    status: 'ACTIVE',
    activeLedgers: 1,
    totalDebt: 0,
    priceTier: '',
    createdAt: '2026-01-10 09:00:00',
    ...overrides,
  }
}

function makeLedger(overrides: Partial<Ledger> & { id: number; customerId: number }): Ledger {
  return {
    customer: '测试客户',
    customerStatus: 'ACTIVE',
    type: 'INDIVIDUAL',
    phone: '',
    address: '工地A',
    total: 0,
    txCount: 1,
    status: 'ACTIVE',
    lastTx: '2026-11-01',
    createdAt: '2026-01-10',
    ...overrides,
  }
}

// 1. 占比格式化（极小非零占比显示 <1%）
assert.equal(formatSharePct(0, 10000), '0%')
assert.equal(formatSharePct(10, 100000), '<1%')
assert.equal(formatSharePct(2500, 10000), '25%')
assert.equal(formatSharePct(10000, 10000), '100%')

const sampleCustomers: Customer[] = [
  // 正常欠款（10天）
  makeCustomer({ id: 1, name: '新锐装饰', type: 'COMPANY', totalDebt: 1000, debtSince: '2026-11-14', lastDebtDate: '2026-11-20', createdAt: '2026-11-02 10:00:00' }),
  // 关注欠款（45天）
  makeCustomer({ id: 2, name: '王工长', type: 'INDIVIDUAL', totalDebt: 2000, debtSince: '2026-10-10', lastDebtDate: '2026-10-10' }),
  // 逾期欠款（70天，b3）
  makeCustomer({ id: 3, name: '恒达建材', type: 'COMPANY', totalDebt: 3000, debtSince: '2026-09-15', lastDebtDate: '2026-09-15' }),
  // 严重逾期（120天，b4），但近期在另一工地有新往来
  makeCustomer({ id: 4, name: '星辰设计', type: 'COMPANY', totalDebt: 4000, debtSince: '2026-07-27', lastDebtDate: '2026-08-01' }),
  // 严重逾期且停动（110天，带时间戳 lastTx）
  makeCustomer({ id: 5, name: '老李装修', type: 'RETAIL', totalDebt: 500, debtSince: '2026-08-06', lastDebtDate: '2026-08-06', createdAt: '2026-11-20T08:30:00Z' }),
  // 预存结余客户
  makeCustomer({ id: 6, name: '预存大户', type: 'COMPANY', totalDebt: -1500.5, createdAt: '2026-11-18' }),
  // 已结清客户
  makeCustomer({ id: 7, name: '清零客户', type: 'INDIVIDUAL', totalDebt: 0 }),
  // 不活跃客户（虽然有欠款且本月建档，欠款不计入活跃待收与逾期）
  makeCustomer({ id: 8, name: '停用客户', type: 'COMPANY', status: 'INACTIVE', totalDebt: 9999, debtSince: '2025-01-01', lastDebtDate: '2025-01-01', createdAt: '2026-11-22' }),
]

// 2. >60 天逾期汇总
const overdue = computeOverdueSummary(sampleCustomers, NOW_MS)
assert.equal(overdue.count, 3)
assert.equal(overdue.amount, 7500) // 3000 + 4000 + 500
assert.equal(overdue.shareText, '71%') // 7500 / 10500 = 71.4%
assert.equal(overdue.severeCount, 2)
assert.equal(overdue.severeAmount, 4500) // 4000 + 500

// 3. 停动欠款预警（超 60 天无往来）
const ledgersByCustomer = new Map<number, Ledger[]>([
  [1, [makeLedger({ id: 11, customerId: 1, lastTx: '2026-11-20' })]],
  [2, [makeLedger({ id: 12, customerId: 2, lastTx: '2026-10-10' })]], // 45天，未超60天
  [3, [makeLedger({ id: 13, customerId: 3, lastTx: '2026-09-15' })]], // 70天，停动
  [4, [
    makeLedger({ id: 14, customerId: 4, lastTx: '2026-08-01' }),
    makeLedger({ id: 15, customerId: 4, lastTx: '2026-11-22' }), // 另一工地2天前有往来 -> 非停动
  ]],
  [5, [makeLedger({ id: 16, customerId: 5, lastTx: '2026-08-06 14:20:00' })]], // 110天，停动
])
const dormant = computeDormantDebtSummary(sampleCustomers, ledgersByCustomer, NOW_MS)
assert.equal(dormant.count, 2)
assert.deepEqual([...dormant.ids].sort((a, b) => a - b), [3, 5])
assert.equal(dormant.amount, 3500) // 3000 + 500
assert.equal(dormant.shareText, '33%') // 3500 / 10500

// 4. 欠款集中度（Top 3 & Top 5）
const top3 = computeDebtConcentration(sampleCustomers, 3)
assert.equal(top3.debtorCount, 5)
assert.equal(top3.topCount, 3)
assert.equal(top3.topAmount, 9000) // 4000 + 3000 + 2000
assert.equal(top3.topShareText, '86%') // 9000 / 10500
assert.equal(top3.avgDebt, 2100) // 10500 / 5
assert.deepEqual(top3.topItems.map(i => i.id), [4, 3, 2])

// 5. 预存结余、净应收与本月新增
const creditGrowth = computeCreditAndGrowthSummary(sampleCustomers, '2026-11')
assert.equal(creditGrowth.creditCount, 1)
assert.equal(creditGrowth.creditAmount, 1500.5)
assert.equal(creditGrowth.netReceivable, 8999.5) // 10500 - 1500.5
assert.equal(creditGrowth.monthNewCount, 4) // id 1, 5, 6, 8

// 6. 客户类型金额分布（待收模式 vs 预存模式）
const activeDebtors = sampleCustomers.filter(c => c.status === 'ACTIVE' && c.totalDebt > 0)
const typeDebt = computeCustomerTypeBreakdown(activeDebtors, 'debt')
assert.equal(typeDebt.COMPANY.count, 3)
assert.equal(typeDebt.COMPANY.amount, 8000)
assert.equal(typeDebt.COMPANY.shareText, '76%')
assert.equal(typeDebt.INDIVIDUAL.count, 1)
assert.equal(typeDebt.INDIVIDUAL.amount, 2000)
assert.equal(typeDebt.INDIVIDUAL.shareText, '19%')
assert.equal(typeDebt.RETAIL.count, 1)
assert.equal(typeDebt.RETAIL.amount, 500)
assert.equal(typeDebt.RETAIL.shareText, '5%')

const creditOnly = sampleCustomers.filter(c => c.status === 'ACTIVE' && c.totalDebt < 0)
const typeCredit = computeCustomerTypeBreakdown(creditOnly, 'credit')
assert.equal(typeCredit.COMPANY.count, 1)
assert.equal(typeCredit.COMPANY.amount, 1500.5)
assert.equal(typeCredit.COMPANY.shareText, '100%')

// 7. 当前筛选小计（待收与预存分列，不互相抵消）
const filteredSummary = computeFilteredSummary([sampleCustomers[0], sampleCustomers[5], sampleCustomers[6]])
assert.equal(filteredSummary.count, 3)
assert.equal(filteredSummary.debtTotal, 1000)
assert.equal(filteredSummary.creditTotal, 1500.5)

console.log('customerStats tests passed')
