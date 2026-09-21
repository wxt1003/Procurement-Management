/**
 * M0 地基测试：库存表建立、权限授予/校验、view.cost 脱敏、结存一致性审计。
 *
 * M0 的库存层是只读的，所以这里用直接 INSERT 造流水——过账统一入口
 * postStockMovement() 要等 M1 才建。等它建好后，本文件里手写 INSERT 的地方
 * 应当改为调用它，否则测的就不是真实写入路径。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  PERMISSION_DEFINITIONS,
  PERMISSION_KEYS,
  assertPermission,
  auditStockBalanceConsistency,
  countUsersWithPermission,
  createGoods,
  createUser,
  ensureDefaultOrganization,
  getDefaultWarehouseId,
  getStockBalanceQty,
  getStockBalances,
  getStockMovements,
  getStockStats,
  getUserPermissions,
  getWarehouses,
  maskCostFields,
  normalizeColorCode,
  openAppDatabase,
  setUserPermissions,
  setUserStatus,
  userHasPermission,
  type AppDatabase,
} from './db'

const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-stock-m0-'))
let db: AppDatabase | null = null

function insertMovement(database: AppDatabase, row: {
  date: string
  type: string
  goodsId: number
  code: string
  colorCode: string
  qty: number
  costCents?: number
  sourceType?: string
  sourceLineId?: number
  warehouseId: number
}) {
  database.prepare(`
    INSERT INTO stock_movements
      (date, type, goods_id, code, spec, color_code, unit, warehouse_id, qty,
       cost_cents, source_type, source_line_id, operator_id, remark, created_at)
    VALUES (?, ?, ?, ?, '', ?, '片', ?, ?, ?, ?, ?, 0, '', datetime('now'))
  `).run(
    row.date, row.type, row.goodsId, row.code, row.colorCode, row.warehouseId,
    row.qty, row.costCents ?? 0, row.sourceType ?? '', row.sourceLineId ?? 0,
  )
}

function rebuildBalances(database: AppDatabase) {
  database.exec(`
    DELETE FROM stock_balances;
    INSERT INTO stock_balances (goods_id, color_code, warehouse_id, qty, updated_at)
    SELECT goods_id, color_code, warehouse_id, SUM(qty), datetime('now')
    FROM stock_movements
    GROUP BY goods_id, color_code, warehouse_id;
  `)
}

try {
  console.log('--- M0 库存地基与权限测试 ---')
  const dbPath = path.join(tempDir, 'stock-m0.db')
  db = openAppDatabase(dbPath)
  const database = db

  /* ── 1. 建表与默认仓库种子 ───────────────────────────────── */
  const warehouses = getWarehouses(database)
  assert.equal(warehouses.length, 1, '应种下且只种下一个默认仓库')
  assert.equal(warehouses[0].isDefault, true, '默认仓库的 is_default 应为 1')
  assert.equal(getDefaultWarehouseId(database), warehouses[0].id)
  const warehouseId = warehouses[0].id

  // 幂等：重开一次不应再种一条
  database.close()
  db = openAppDatabase(dbPath)
  assert.equal(getWarehouses(db).length, 1, '重复打开数据库不应重复种子')
  const reopened = db

  // 每个仓库最多一条默认（部分唯一索引）
  assert.throws(
    () => reopened.prepare('INSERT INTO warehouses (name, is_default, is_active, created_at) VALUES (?, 1, 1, ?)')
      .run('第二默认仓', '2026-09-21 00:00:00'),
    /UNIQUE/,
    '不应允许出现第二个默认仓库',
  )

  /* ── 2. 色号约束：哨兵批次 DF ─────────────────────────────── */
  assert.equal(normalizeColorCode(''), 'DF', '空色号应归一到哨兵批次 DF')
  assert.equal(normalizeColorCode('  '), 'DF', '纯空格色号同样归一到 DF')
  assert.equal(normalizeColorCode('2605'), '2605')

  const goods = createGoods(reopened, {
    code: '84301', brand: '路易多拉', spec: '400*800', unit: '片', price: 4.6,
  })

  assert.throws(
    () => insertMovement(reopened, {
      date: '2026-09-08', type: 'PURCHASE_IN', goodsId: goods.id, code: goods.code,
      colorCode: '   ', qty: 10, warehouseId,
    }),
    /CHECK/,
    '空白色号应被 CHECK 约束拒绝——库存维度不允许出现空批次',
  )

  assert.throws(
    () => insertMovement(reopened, {
      date: '2026-09-08', type: 'PURCHASE_IN', goodsId: goods.id, code: goods.code,
      colorCode: 'DF', qty: 0, warehouseId,
    }),
    /CHECK/,
    '数量为 0 的流水没有意义，应被拒绝',
  )

  assert.throws(
    () => insertMovement(reopened, {
      date: '2026-09-08', type: '不存在的类型', goodsId: goods.id, code: goods.code,
      colorCode: 'DF', qty: 5, warehouseId,
    }),
    /CHECK/,
    '未知的流水类型应被拒绝',
  )

  /* ── 3. 过账幂等：同一来源明细行只能过账一次 ───────────────── */
  insertMovement(reopened, {
    date: '2026-09-08', type: 'PURCHASE_IN', goodsId: goods.id, code: goods.code,
    colorCode: '2605', qty: 700, costCents: 460, sourceType: 'inbound_item', sourceLineId: 1, warehouseId,
  })
  assert.throws(
    () => insertMovement(reopened, {
      date: '2026-09-09', type: 'PURCHASE_IN', goodsId: goods.id, code: goods.code,
      colorCode: '2605', qty: 700, sourceType: 'inbound_item', sourceLineId: 1, warehouseId,
    }),
    /UNIQUE/,
    '同一来源明细行重复过账应被唯一索引挡住',
  )

  // source_type 为空的流水（手工调整）不受幂等约束，可以有多条
  insertMovement(reopened, {
    date: '2026-09-09', type: 'MANUAL_ADJUST', goodsId: goods.id, code: goods.code,
    colorCode: 'DF', qty: 5, warehouseId,
  })
  insertMovement(reopened, {
    date: '2026-09-09', type: 'MANUAL_ADJUST', goodsId: goods.id, code: goods.code,
    colorCode: 'DF', qty: 7, warehouseId,
  })

  /* ── 4. 结存与统计 ────────────────────────────────────────── */
  insertMovement(reopened, {
    date: '2026-09-10', type: 'SALES_OUT', goodsId: goods.id, code: goods.code,
    colorCode: '2605', qty: -180, sourceType: 'sales_item', sourceLineId: 1, warehouseId,
  })
  rebuildBalances(reopened)

  assert.equal(getStockBalanceQty(reopened, goods.id, '2605', warehouseId), 520, '700 - 180 = 520')
  assert.equal(getStockBalanceQty(reopened, goods.id, 'DF', warehouseId), 12, '5 + 7 = 12')
  assert.equal(getStockBalanceQty(reopened, goods.id, '不存在的色号', warehouseId), 0, '查不到结存即 0，不是错误')

  const balances = getStockBalances(reopened)
  assert.ok(Array.isArray(balances))
  assert.equal(balances.length, 2, '默认只返回有结存的行')

  const stats = getStockStats(reopened)
  assert.equal(stats.activeGoodsCount, 1)
  assert.equal(stats.activeBalanceRows, 2)
  assert.equal(stats.totalQty, 532)
  assert.equal(stats.dfQty, 12)
  assert.equal(stats.negativeRows, 0)
  // DF 占比按绝对值算：12 / 532
  assert.ok(Math.abs(stats.dfRatio - 12 / 532) < 1e-9, 'DF 占比应按绝对值口径计算')

  // 负库存不隐藏——藏起来只会让账实差异沉底
  insertMovement(reopened, {
    date: '2026-09-11', type: 'SALES_OUT', goodsId: goods.id, code: goods.code,
    colorCode: 'DF', qty: -20, sourceType: 'sales_item', sourceLineId: 2, warehouseId,
  })
  rebuildBalances(reopened)
  assert.equal(getStockBalanceQty(reopened, goods.id, 'DF', warehouseId), -8)
  assert.equal(getStockStats(reopened).negativeRows, 1, '负库存行应被统计出来')

  const negativeOnly = getStockBalances(reopened, { onlyNegative: true })
  assert.ok(Array.isArray(negativeOnly))
  assert.equal(negativeOnly.length, 1)
  assert.equal(negativeOnly[0].colorCode, 'DF')

  const dfOnly = getStockBalances(reopened, { colorScope: 'df' })
  assert.ok(Array.isArray(dfOnly) && dfOnly.every(row => row.colorCode === 'DF'))
  const batchOnly = getStockBalances(reopened, { colorScope: 'batch' })
  assert.ok(Array.isArray(batchOnly) && batchOnly.every(row => row.colorCode !== 'DF'))

  // onlyNonZero 从 URL 来时是字符串，'false' 不能被 Boolean() 当成 true
  const includingZero = getStockBalances(reopened, { onlyNonZero: 'false' })
  assert.ok(Array.isArray(includingZero))

  const movements = getStockMovements(reopened, { goodsId: goods.id })
  assert.ok(Array.isArray(movements))
  assert.equal(movements.length, 5)

  /* ── 5. 结存一致性审计 ────────────────────────────────────── */
  assert.deepEqual(auditStockBalanceConsistency(reopened), [], '刚重算完，结存应与流水完全一致')

  // 人为把结存改错，审计必须抓到
  reopened.prepare('UPDATE stock_balances SET qty = qty + 99 WHERE color_code = ?').run('2605')
  const drift = auditStockBalanceConsistency(reopened)
  assert.equal(drift.length, 1, '结存与流水不一致时应报告一条')
  assert.equal(drift[0].balanceQty, 619)
  assert.equal(drift[0].movementQty, 520)

  // 有流水却没有结存行，同样是漂移，不能漏
  reopened.prepare('DELETE FROM stock_balances').run()
  const missing = auditStockBalanceConsistency(reopened)
  assert.equal(missing.length, 2, '结存行缺失也应被审计抓到')
  rebuildBalances(reopened)
  assert.deepEqual(auditStockBalanceConsistency(reopened), [])

  /* ── 6. 权限：授予、校验、清单一致性 ──────────────────────── */
  const org = ensureDefaultOrganization(reopened)
  const staff = createUser(reopened, {
    username: 'xiaocai', displayName: '蔡蔡', organizationId: org.id, isSystemAdmin: false,
  }, 'scrypt$fake$hash')
  const admin = createUser(reopened, {
    username: 'boss', displayName: '系统管理员', organizationId: org.id, isSystemAdmin: true,
  }, 'scrypt$fake$hash')

  assert.deepEqual(getUserPermissions(reopened, staff.id), [], '新用户默认没有任何业务权限')
  assert.equal(userHasPermission(reopened, staff.id, PERMISSION_KEYS.STOCK_INBOUND_APPROVE), false)
  assert.equal(
    userHasPermission(reopened, admin.id, PERMISSION_KEYS.STOCK_INBOUND_APPROVE), true,
    '系统管理员天然拥有全部业务权限',
  )

  setUserPermissions(reopened, staff.id, [
    PERMISSION_KEYS.STOCK_INBOUND_APPROVE,
    PERMISSION_KEYS.STOCK_OUTBOUND_CREATE,
  ])
  assert.deepEqual(
    getUserPermissions(reopened, staff.id).sort(),
    ['stock.inbound.approve', 'stock.outbound.create'],
  )

  // 整体替换语义：再传一个子集应当把其余的撤掉，不是累加
  setUserPermissions(reopened, staff.id, [PERMISSION_KEYS.STOCK_OUTBOUND_CREATE])
  assert.deepEqual(getUserPermissions(reopened, staff.id), ['stock.outbound.create'])

  // 重复 key 去重、空数组清空
  setUserPermissions(reopened, staff.id, [PERMISSION_KEYS.STOCK_ADJUST, PERMISSION_KEYS.STOCK_ADJUST])
  assert.deepEqual(getUserPermissions(reopened, staff.id), ['stock.adjust'])
  setUserPermissions(reopened, staff.id, [])
  assert.deepEqual(getUserPermissions(reopened, staff.id), [])

  assert.throws(
    () => setUserPermissions(reopened, staff.id, ['stock.不存在的权限']),
    /未知的权限标识/,
    '未知权限点应被拒绝，而不是静默写进库里',
  )
  assert.throws(() => setUserPermissions(reopened, staff.id, 'not-an-array'), /格式无效/)
  assert.throws(() => setUserPermissions(reopened, 999999, []), /用户不存在/)

  // assertPermission 的拒绝路径
  assert.throws(
    () => assertPermission(reopened, staff.id, PERMISSION_KEYS.STOCK_INBOUND_APPROVE),
    (error: Error & { statusCode?: number }) => {
      assert.equal(error.statusCode, 403, '权限不足应返回 403 而不是 422')
      assert.match(error.message, /审核采购入库/, '错误信息应带上权限的中文名')
      return true
    },
  )
  assert.throws(
    () => assertPermission(reopened, undefined, PERMISSION_KEYS.STOCK_ADJUST),
    /无法确定当前用户身份/,
  )
  assert.doesNotThrow(() => assertPermission(reopened, admin.id, PERMISSION_KEYS.STOCK_ADJUST))

  /* ── 7. 权限变更即时生效，不依赖重新登录 ──────────────────── */
  setUserPermissions(reopened, staff.id, [PERMISSION_KEYS.STOCK_INBOUND_APPROVE])
  assert.equal(userHasPermission(reopened, staff.id, PERMISSION_KEYS.STOCK_INBOUND_APPROVE), true)
  setUserPermissions(reopened, staff.id, [])
  assert.equal(
    userHasPermission(reopened, staff.id, PERMISSION_KEYS.STOCK_INBOUND_APPROVE), false,
    '撤销后必须立刻失效，不能等到对方重新登录',
  )

  // 禁用的账号一律没有权限
  setUserPermissions(reopened, staff.id, [PERMISSION_KEYS.STOCK_ADJUST])
  setUserStatus(reopened, staff.id, false, admin.id)
  assert.equal(
    userHasPermission(reopened, staff.id, PERMISSION_KEYS.STOCK_ADJUST), false,
    '禁用账号不应再持有任何业务权限',
  )
  setUserStatus(reopened, staff.id, true, admin.id)

  /* ── 8. 审核人数：少于 2 人时入库流程会卡死 ───────────────── */
  setUserPermissions(reopened, staff.id, [])
  assert.equal(
    countUsersWithPermission(reopened, PERMISSION_KEYS.STOCK_INBOUND_APPROVE), 1,
    '只有管理员时，可审核人数为 1',
  )
  setUserPermissions(reopened, staff.id, [PERMISSION_KEYS.STOCK_INBOUND_APPROVE])
  assert.equal(
    countUsersWithPermission(reopened, PERMISSION_KEYS.STOCK_INBOUND_APPROVE), 2,
    '授予第二人后应达到可用下限',
  )

  /* ── 9. view.cost 脱敏 ────────────────────────────────────── */
  const costRow = { id: 1, code: '84301', qty: 700, costCents: 460, price: 4.6 }
  assert.deepEqual(maskCostFields({ ...costRow }, true), costRow, '有权限时原样返回')

  const masked = maskCostFields({ ...costRow }, false)
  assert.equal(masked.costCents, null, '无 view.cost 时成本应被置 null')
  assert.equal(masked.price, null, '进价同样要脱敏')
  assert.equal(masked.qty, 700, '数量不是成本，不应被脱敏')
  assert.equal(masked.code, '84301')

  // 脱敏不能就地改原对象——调用方可能还要用它写库
  const original = { ...costRow }
  maskCostFields(original, false)
  assert.equal(original.costCents, 460, '脱敏必须返回副本，不得污染原对象')

  // 只脱敏声明过的字段，没声明的即使叫 cost 也不动
  const partial = maskCostFields({ costCents: 100, otherCost: 200 }, false, ['costCents'])
  assert.equal(partial.costCents, null)
  assert.equal(partial.otherCost, 200)

  /* ── 10. 权限清单自身的一致性 ─────────────────────────────── */
  const keys = PERMISSION_DEFINITIONS.map(item => item.key)
  assert.equal(new Set(keys).size, keys.length, '权限点不应重复定义')
  assert.deepEqual(
    keys.slice().sort(),
    Object.values(PERMISSION_KEYS).slice().sort(),
    'PERMISSION_KEYS 与 PERMISSION_DEFINITIONS 必须一一对应，否则界面会漏掉权限点',
  )
  for (const item of PERMISSION_DEFINITIONS) {
    assert.ok(item.label.trim(), `${item.key} 缺少中文名`)
    assert.ok(item.description.trim(), `${item.key} 缺少说明`)
  }

  db = reopened
  console.log('M0 库存地基与权限测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
