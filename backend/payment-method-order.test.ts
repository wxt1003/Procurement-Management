/**
 * 付款方式排序：顺序决定全系统各处付款方式选项的先后，第一项还是新记录的默认值，
 * 所以它必须稳定落库、经得起并发提交的旧列表，并且存量库升级后不能乱。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import {
  addPaymentMethod,
  deletePaymentMethod,
  getPaymentMethods,
  openAppDatabase,
  reorderPaymentMethods,
  type AppDatabase,
} from './db'
import { DEFAULT_PAYMENT_METHODS } from './schema'

const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-payment-order-test-'))
let db: AppDatabase | null = null

try {
  db = openAppDatabase(path.join(tempDir, 'test.db'))

  // 1. 新库的初始顺序就是默认项的顺序
  assert.deepEqual(getPaymentMethods(db), [...DEFAULT_PAYMENT_METHODS], '新库按默认项顺序排列')

  // 2. 新增的排在最后，不打扰已排好的顺序
  addPaymentMethod(db, '建设银行')
  addPaymentMethod(db, '对公转账')
  assert.deepEqual(
    getPaymentMethods(db),
    [...DEFAULT_PAYMENT_METHODS, '建设银行', '对公转账'],
    '新增的付款方式接在末尾',
  )

  // 3. 重排后顺序落库
  const target = ['现金', '对公转账', '微信', '建设银行', '支付宝', '农业银行']
  assert.deepEqual(reorderPaymentMethods(db, target), target, '返回落库后的完整顺序')
  assert.deepEqual(getPaymentMethods(db), target, '重新读取仍是新顺序')

  // 4. 重排后再新增，仍然接在末尾
  addPaymentMethod(db, '承兑汇票')
  assert.deepEqual(getPaymentMethods(db), [...target, '承兑汇票'])

  // 5. 重名新增不改动已有位置
  addPaymentMethod(db, '现金')
  assert.deepEqual(getPaymentMethods(db), [...target, '承兑汇票'], '重名新增被忽略，位置不变')

  // 6. 提交的列表里没有的付款方式补到末尾，而不是丢掉顺序
  //    （另一个客户端刚加了一条，本地拿的还是旧列表）
  const partial = ['承兑汇票', '微信']
  const merged = reorderPaymentMethods(db, partial)
  assert.deepEqual(merged.slice(0, 2), partial, '入参给出的部分按提交顺序排在前面')
  assert.equal(merged.length, 7, '一条都没丢')
  assert.deepEqual([...merged].sort(), [...getPaymentMethods(db)].sort())
  assert.deepEqual(getPaymentMethods(db), merged)

  // 7. 脏输入：不存在的名字、重复项、空白项都被忽略，且不影响其余顺序
  const before = getPaymentMethods(db)
  const cleaned = reorderPaymentMethods(db, ['微信', '微信', '  ', '根本没有这个方式', null, '现金'])
  assert.deepEqual(cleaned.slice(0, 2), ['微信', '现金'], '重复与非法项被丢弃')
  assert.deepEqual([...cleaned].sort(), [...before].sort(), '付款方式集合没变')
  assert.deepEqual(getPaymentMethods(db), cleaned)

  // 8. 删除一条之后，其余相对顺序保持不变
  const beforeDelete = getPaymentMethods(db)
  deletePaymentMethod(db, '承兑汇票')
  assert.deepEqual(
    getPaymentMethods(db),
    beforeDelete.filter(name => name !== '承兑汇票'),
    '删除不影响其余付款方式的先后',
  )

  // 9. 顺序没变就是空操作：拖起来放回原位不该写库，也不该记一条什么都没改的日志
  const logCountBefore = (db.prepare('SELECT COUNT(*) AS count FROM operation_logs').get() as { count: number }).count
  const unchanged = getPaymentMethods(db)
  assert.deepEqual(reorderPaymentMethods(db, [...unchanged]), unchanged)
  const logCountAfter = (db.prepare('SELECT COUNT(*) AS count FROM operation_logs').get() as { count: number }).count
  assert.equal(logCountAfter, logCountBefore, '原样提交不写操作日志')

  // 真的改了顺序才记日志
  reorderPaymentMethods(db, [unchanged[unchanged.length - 1], ...unchanged.slice(0, -1)])
  const logCountMoved = (db.prepare('SELECT COUNT(*) AS count FROM operation_logs').get() as { count: number }).count
  assert.equal(logCountMoved, logCountBefore + 1, '顺序真的变了才记一条日志')

  // 10. 空列表 / 非数组是调用方的 bug，明确报错而不是当成「保持原样」
  assert.throws(() => reorderPaymentMethods(db!, []), /请提供付款方式顺序/)
  assert.throws(() => reorderPaymentMethods(db!, '不是数组'), /请提供付款方式顺序/)

  db.close()
  db = null

  // 11. 存量库升级：老表没有 sort_order 列，加列并回填后原有顺序必须原样保留
  const legacyPath = path.join(tempDir, 'legacy.db')
  const legacyOrder = ['农业银行', '现金', '微信', '支付宝']
  const rawDb = new Database(legacyPath)
  rawDb.exec(`
    CREATE TABLE payment_methods (
      name TEXT PRIMARY KEY
    );
    CREATE TABLE app_settings (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL DEFAULT ''
    );
    INSERT INTO app_settings (key, value) VALUES ('payment_methods_seeded', '1');
  `)
  const insertLegacy = rawDb.prepare('INSERT INTO payment_methods (name) VALUES (?)')
  for (const name of legacyOrder) insertLegacy.run(name)
  rawDb.close()

  const migrated = openAppDatabase(legacyPath)
  try {
    assert.deepEqual(getPaymentMethods(migrated), legacyOrder, '升级后顺序与升级前一致')

    const backfilled = migrated.prepare('SELECT name, sort_order FROM payment_methods ORDER BY sort_order')
      .all() as { name: string, sort_order: number }[]
    assert.deepEqual(backfilled.map(row => row.name), legacyOrder)
    assert.deepEqual(backfilled.map(row => row.sort_order), [1, 2, 3, 4], '回填成 1..N，不再依赖 rowid')

    // 升级完照样能排序
    const reordered = reorderPaymentMethods(migrated, ['微信', '农业银行', '支付宝', '现金'])
    assert.deepEqual(getPaymentMethods(migrated), reordered)
  } finally {
    migrated.close()
  }

  console.log('✅ 付款方式排序与存量库回填测试全数通过！')
} finally {
  if (db) db.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
