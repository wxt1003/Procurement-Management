/**
 * 默认查找表种子数据。migrations 与 rebuildDatabase 都要用，
 * 单独成文件是为了避免 backup ──> migrations 的反向依赖。
 */
import {
  DEFAULT_PAYMENT_METHODS,
} from '../schema'
import {
  type AppDatabase,
  getSetting,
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
}
