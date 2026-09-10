import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import {
  createSupplier,
  getSuppliers,
  updateSupplier,
  openAppDatabase,
  type AppDatabase,
} from './db'

const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-supplier-test-'))
const dbPath = path.join(tempDir, 'test.db')
let db: AppDatabase | null = null

try {
  db = openAppDatabase(dbPath)

  // 1. 新增供应商包含联系人
  const s1 = createSupplier(db, {
    name: '佛山新濠陶瓷',
    type: '生产厂家',
    contact: '张经理',
    address: '广东省佛山市南庄镇',
    phone: '13800138000',
    brands: ['新濠', '依诺'],
    remark: '支持月结',
  })

  assert.equal(s1.name, '佛山新濠陶瓷')
  assert.equal(s1.contact, '张经理')
  assert.equal(s1.phone, '13800138000')

  // 2. 查询供应商列表能够返回 contact 字段
  const list = getSuppliers(db) as Array<{ id: number; name: string; contact: string }>
  const found = list.find(s => s.id === s1.id)
  assert.ok(found, '能够查询到刚才新增的供应商')
  assert.equal(found?.contact, '张经理')

  // 3. 按联系人关键词搜索 (通过 name / 综合搜索框)
  const searchResults = getSuppliers(db, { name: '张经理' }) as Array<{ id: number; name: string; contact: string }>
  assert.equal(searchResults.length, 1)
  assert.equal(searchResults[0].id, s1.id)

  // 4. 按 contact 独立字段筛选
  const contactResults = getSuppliers(db, { contact: '张' }) as Array<{ id: number; name: string; contact: string }>
  assert.equal(contactResults.length, 1)
  assert.equal(contactResults[0].id, s1.id)

  // 5. 更新供应商联系人
  const updated = updateSupplier(db, s1.id, {
    contact: '李总监',
  })
  assert.equal(updated.contact, '李总监')

  const updatedCheck = (getSuppliers(db) as Array<{ id: number; contact: string }>).find(s => s.id === s1.id)
  assert.equal(updatedCheck?.contact, '李总监')

  // 6. 存量库迁移测试：模拟旧表结构（无 contact 列），通过 openAppDatabase 自动迁移补齐
  const legacyDbPath = path.join(tempDir, 'legacy.db')
  const rawDb = new Database(legacyDbPath)
  rawDb.exec(`
    CREATE TABLE suppliers (
      id      INTEGER PRIMARY KEY AUTOINCREMENT,
      name    TEXT    NOT NULL,
      type    TEXT    NOT NULL DEFAULT '生产厂家',
      address TEXT    NOT NULL DEFAULT '',
      phone   TEXT    NOT NULL DEFAULT '',
      brands  TEXT    NOT NULL DEFAULT '[]',
      remark  TEXT    NOT NULL DEFAULT ''
    );
    INSERT INTO suppliers (name, type, address, phone, brands, remark)
    VALUES ('老牌供应商', '生产厂家', '某地', '123456', '[]', '');
  `)
  rawDb.close()

  const migratedDb = openAppDatabase(legacyDbPath)
  const legacyList = getSuppliers(migratedDb) as Array<{ name: string; contact: string }>
  const legacySupplier = legacyList.find(s => s.name === '老牌供应商')
  assert.ok(legacySupplier, '迁移后原供应商数据存在')
  assert.equal(legacySupplier?.contact, '', '缺省联系人为空字符串')

  migratedDb.close()

  console.log('✅ 供应商联系人字段与存量库迁移测试全数通过！')
} finally {
  if (db) {
    db.close()
  }
  fs.rmSync(tempDir, { recursive: true, force: true })
}
