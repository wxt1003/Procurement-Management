import assert from 'node:assert/strict'
import {
  centsToMoney,
  compareMoney,
  formatMoney,
  isZeroMoney,
  moneyToCents,
  MoneyValueError,
  roundMoney,
  sumMoney,
} from './money'

assert.equal(moneyToCents(0.01), 1)
assert.equal(moneyToCents(1.005), 101)
assert.equal(moneyToCents(-1.005), -101)
assert.equal(moneyToCents('2.675'), 268)
assert.equal(moneyToCents('1e-2'), 1)
assert.equal(moneyToCents('90071992547409.91'), Number.MAX_SAFE_INTEGER)
assert.throws(() => moneyToCents('90071992547409.92'), MoneyValueError)
assert.throws(() => moneyToCents('不是金额'), MoneyValueError)
assert.equal(centsToMoney(-101), -1.01)
assert.equal(roundMoney(10.126), 10.13)
assert.equal(sumMoney([0.1, 0.2, 1.005]), 1.31)
assert.equal(formatMoney(1.005), '1.01')
assert.equal(compareMoney(10.001, 10), 0)
assert.equal(compareMoney(10.006, 10), 1)
assert.equal(isZeroMoney(-0.004), true)
assert.equal(isZeroMoney(-0.005), false)

console.log('统一金额整数分与舍入规则测试通过')
