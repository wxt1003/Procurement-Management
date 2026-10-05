import assert from 'node:assert/strict'
import {
  centsToMoney,
  compareMoney,
  formatMoney,
  isZeroMoney,
  moneyToCents,
  MoneyValueError,
  rmbUpper,
  roundMoney,
  sumMoney,
  tryMoneyToCents,
} from './money'

assert.equal(moneyToCents(0.01), 1)
assert.equal(moneyToCents(1.005), 101)
assert.equal(moneyToCents(-1.005), -101)
assert.equal(moneyToCents('2.675'), 268)
assert.equal(moneyToCents('1e-2'), 1)
assert.equal(moneyToCents('90071992547409.91'), Number.MAX_SAFE_INTEGER)
assert.throws(() => moneyToCents('90071992547409.92'), MoneyValueError)
assert.throws(() => moneyToCents('不是金额'), MoneyValueError)
assert.equal(tryMoneyToCents('1.005'), 101)
assert.equal(tryMoneyToCents('不是金额'), null)
assert.equal(tryMoneyToCents(''), 0)
assert.equal(centsToMoney(-101), -1.01)
assert.equal(roundMoney(10.126), 10.13)
assert.equal(sumMoney([0.1, 0.2, 1.005]), 1.31)
assert.equal(formatMoney(1.005), '1.01')
assert.equal(compareMoney(10.001, 10), 0)
assert.equal(compareMoney(10.006, 10), 1)
assert.equal(isZeroMoney(-0.004), true)
assert.equal(isZeroMoney(-0.005), false)

assert.equal(rmbUpper(0), '零元整')
assert.equal(rmbUpper(45000), '肆佰伍拾元整')
assert.equal(rmbUpper(124100), '壹仟贰佰肆拾壹元整')
assert.equal(rmbUpper(9450), '玖拾肆元伍角整')
assert.equal(rmbUpper(1005), '壹拾元零伍分')
assert.equal(rmbUpper(10000500), '壹拾万零伍元整')
assert.equal(rmbUpper(-8000), '负捌拾元整')

console.log('统一金额整数分与舍入规则测试通过')
