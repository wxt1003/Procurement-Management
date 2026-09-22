/**
 * 默认查找表种子数据。migrations 与 rebuildDatabase 都要用，
 * 单独成文件是为了避免 backup ──> migrations 的反向依赖。
 */
import {
  DEFAULT_PAYMENT_METHODS,
  DEFAULT_WAREHOUSE_NAME,
} from '../schema'
import {
  type AppDatabase,
  getSetting,
  nowLocal,
  setSetting,
} from './core'

export function seedDefaultLookupData(db: AppDatabase, force = false) {
  if (force || !getSetting(db, 'payment_methods_seeded')) {
    const countRow = db.prepare('SELECT COUNT(*) AS count FROM payment_methods').get() as { count: number }
    if (force || !countRow || countRow.count === 0) {
      const insertPayment = db.prepare('INSERT OR IGNORE INTO payment_methods (name) VALUES (?)')
      for (const method of DEFAULT_PAYMENT_METHODS) insertPayment.run(method)
    }
    setSetting(db, 'payment_methods_seeded', '1')
  }

  seedDefaultWarehouse(db)
  seedDefaultPriceTiers(db)
}

/**
 * 预置两个价位，保持开箱即用（原计划的 price_a / price_b 就是这两档）。
 * 用户可以改名成「经销价 / 零售价」，也可以加第三档——档数是行数据。
 *
 * 同样不看 seeded 标记：有没有价位查一下就知道，不需要中间状态。
 */
function seedDefaultPriceTiers(db: AppDatabase) {
  const existing = db.prepare('SELECT COUNT(*) AS count FROM price_tiers').get() as { count: number } | undefined
  if (existing && existing.count > 0) return
  const now = nowLocal()
  const insert = db.prepare(
    'INSERT INTO price_tiers (code, label, sort_order, is_active, created_at) VALUES (?, ?, ?, 1, ?)',
  )
  insert.run('A', '单价A', 1, now)
  insert.run('B', '单价B', 2, now)
}

/**
 * 默认仓库。stock_movements.warehouse_id 默认值是 1，所以库里必须有一条 id=1 的仓库，
 * 否则外键约束会让第一笔过账直接失败。
 *
 * 不看 seeded 标记而是直接查表：标记位可能因为手工改库或还原备份而与事实脱节，
 * 而「有没有默认仓库」这件事查一下就知道，不需要中间状态。
 */
function seedDefaultWarehouse(db: AppDatabase) {
  const existing = db.prepare('SELECT COUNT(*) AS count FROM warehouses').get() as { count: number } | undefined
  if (existing && existing.count > 0) return
  db.prepare('INSERT INTO warehouses (name, is_default, is_active, created_at) VALUES (?, 1, 1, ?)')
    .run(DEFAULT_WAREHOUSE_NAME, nowLocal())
}
