import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import packageJson from '../package.json'
import {
  acknowledgeUpgradeReport,
  computeUpgradeSnapshotMetrics,
  createUpgradeSnapshot,
  deleteUpgradeSnapshot,
  getDebtDashboardStats,
  getPaymentMethodBalanceCents,
  getUpgradeReconcileOverview,
  listUpgradeReports,
  listUpgradeSnapshots,
  openAppDatabase,
  runPostUpgradeAutoCheck,
  setPaymentInitialBalances,
} from './db'
import { startApiServer, type ApiServerHandle } from './server'

function makeTempDir(prefix: string) {
  fs.mkdirSync(path.join(process.cwd(), '.tmp'), { recursive: true })
  return fs.mkdtempSync(path.join(process.cwd(), '.tmp', prefix))
}

async function testMetricsAndUpgradeAutoCheck() {
  const dir = makeTempDir('procurement-upgrade-snap-')
  const dbPath = path.join(dir, 'store.db')
  const db = openAppDatabase(dbPath)
  try {
    const now = '2026-12-01 10:00:00'

    // 1. 期初余额 + 每日流水（微信 1000 + 350.25 = 1350.25；现金 500 - 80 = 420）
    setPaymentInitialBalances(db, { 微信: 1000, 支付宝: 0, 现金: 500, 农业银行: 0 })
    db.prepare(`
      INSERT INTO account_entries
        (sync_key, date, direction, entry_type, subject, payment_method, amount_cents, remark, version, sort_order, created_at, updated_at)
      VALUES
        ('k1', '2026-12-01', 'INCOME', '销售单', '张三', '微信', 35025, '', 1, 0, ?, ?),
        ('k2', '2026-12-01', 'EXPENSE', '费用', '运费', '现金', -8000, '', 1, 1, ?, ?)
    `).run(now, now, now, now)

    // 2. 欠款（有效欠款 800 - 200 - 50 = 550 元；归档账本 999 元不计；预存客户 -120 元计入结余）
    const c1 = Number(db.prepare(`INSERT INTO debt_customers (name, phone, status, created_at) VALUES ('客户甲', '13800000001', 'ACTIVE', ?)`).run(now).lastInsertRowid)
    const c2 = Number(db.prepare(`INSERT INTO debt_customers (name, phone, status, created_at) VALUES ('客户乙', '13800000002', 'ACTIVE', ?)`).run(now).lastInsertRowid)
    const l1 = Number(db.prepare(`INSERT INTO debt_ledgers (customer_id, address, status, created_at) VALUES (?, '一期1栋', 'ACTIVE', ?)`).run(c1, now).lastInsertRowid)
    const lArchived = Number(db.prepare(`INSERT INTO debt_ledgers (customer_id, address, status, created_at) VALUES (?, '已归档地址', 'ARCHIVED', ?)`).run(c1, now).lastInsertRowid)
    const lCredit = Number(db.prepare(`INSERT INTO debt_ledgers (customer_id, address, status, created_at) VALUES (?, '预存地址', 'ACTIVE', ?)`).run(c2, now).lastInsertRowid)

    db.prepare(`
      INSERT INTO debt_transactions (ledger_id, type, amount_cents, date, balance_cents, created_at)
      VALUES
        (?, 'DEBT', 80000, '2026-12-01', 80000, ?),
        (?, 'PAYMENT', 20000, '2026-12-01', 60000, ?),
        (?, 'WRITE_OFF', 5000, '2026-12-01', 55000, ?),
        (?, 'DEBT', 99900, '2026-12-01', 99900, ?),
        (?, 'PAYMENT', 12000, '2026-12-01', -12000, ?)
    `).run(l1, now, l1, now, l1, now, lArchived, now, lCredit, now)

    // 3. 定金（1000 元部分抵扣 300 元 → 剩余 700 元）
    const depId = Number(db.prepare(`
      INSERT INTO deposit_records (date, order_no, deposit_amount_cents, payment_method, status, origin, created_at, updated_at)
      VALUES ('2026-12-01', 'DJ001', 100000, '微信', 'PARTIALLY_DEDUCTED', 'MANUAL', ?, ?)
    `).run(now, now).lastInsertRowid)
    db.prepare(`
      INSERT INTO debt_transactions (ledger_id, type, amount_cents, date, deposit_id, balance_cents, created_at)
      VALUES (?, 'PAYMENT', 30000, '2026-12-01', ?, 25000, ?)
    `).run(l1, depId, now)

    // 4. 商品与库存（20 箱 × 55.50 元 = 1110.00 元）
    const wh = db.prepare('SELECT id FROM warehouses ORDER BY id LIMIT 1').get() as { id: number }
    const goodsId = Number(db.prepare(`
      INSERT INTO goods (code, brand, spec, unit)
      VALUES ('T8001', '测试砖', '800x800', '箱')
    `).run().lastInsertRowid)
    db.prepare(`
      INSERT INTO stock_movements (date, goods_id, color_code, warehouse_id, type, qty, cost_cents, source_type, source_line_id, created_at)
      VALUES ('2026-12-01', ?, 'A1', ?, 'OPENING', 20, 5550, '', 0, ?)
    `).run(goodsId, wh.id, now)
    db.prepare(`
      INSERT INTO stock_balances (goods_id, color_code, warehouse_id, qty, updated_at)
      VALUES (?, 'A1', ?, 20, ?)
    `).run(goodsId, wh.id, now)

    // 5. 销售单（2026-12-01 出库 1200 元含定金抵扣 -200 → 实际销售额 1400 元；退货 150 元 → 净额 1250 元；草稿和已红冲单不计）
    const outId = Number(db.prepare(`
      INSERT INTO sales_orders (order_no, date, warehouse_id, doc_type, status, total_cents, reversed_by_id, created_at, updated_at)
      VALUES ('XS001', '2026-12-01', ?, 'OUT', 'POSTED', 120000, 0, ?, ?)
    `).run(wh.id, now, now).lastInsertRowid)
    db.prepare(`
      INSERT INTO sales_order_fees (order_id, name, amount_cents, deposit_id, sort_order)
      VALUES (?, '定金抵扣', -20000, ?, 0)
    `).run(outId, depId)
    db.prepare(`
      INSERT INTO sales_orders (order_no, date, warehouse_id, doc_type, status, total_cents, reversed_by_id, created_at, updated_at)
      VALUES
        ('TH001', '2026-12-01', ?, 'RETURN', 'POSTED', 15000, 0, ?, ?),
        ('XS002', '2026-11-15', ?, 'OUT', 'POSTED', 50000, 0, ?, ?),
        ('XS_DRAFT', '2026-12-01', ?, 'OUT', 'DRAFT', 88888, 0, ?, ?),
        ('XS_REV', '2026-12-01', ?, 'OUT', 'POSTED', 77777, 999, ?, ?)
    `).run(wh.id, now, now, wh.id, now, now, wh.id, now, now, wh.id, now, now)

    // 校验指标与各业务模块口径完全一致
    const metrics = computeUpgradeSnapshotMetrics(db, '2026-12-01')
    const debtStats = getDebtDashboardStats(db, '2026-12')
    assert.equal(metrics.debt.totalDebtCents, Math.round(debtStats.totalReceivable * 100), '欠款总额必须与欠款看板一致')
    assert.equal(metrics.debt.totalDebtCents, 25000)
    assert.equal(metrics.debt.totalCreditCents, 12000)

    assert.equal(metrics.sales.dayNetCents, 125000, '当日净销售额须加回定金抵扣并扣减退货')
    assert.equal(metrics.sales.dayOutOrderCount, 1)
    assert.equal(metrics.sales.monthNetCents, 125000)
    assert.equal(metrics.sales.allTimeNetCents, 175000, '历史累计净销售额含上月 500 元')

    assert.equal(
      metrics.accounts.items.find(i => i.name === '微信')?.balanceCents,
      getPaymentMethodBalanceCents(db, '微信'),
      '微信余额必须与系统核算一致',
    )
    assert.equal(
      metrics.accounts.items.find(i => i.name === '现金')?.balanceCents,
      getPaymentMethodBalanceCents(db, '现金'),
      '现金余额必须与系统核算一致',
    )
    assert.equal(metrics.accounts.totalBalanceCents, 135025 + 42000)

    assert.equal(metrics.stock.positiveValueCents, 111000, '库存正货值 20 * 55.50 = 1110.00 元')
    assert.equal(metrics.stock.totalQty, 20)
    assert.equal(metrics.deposits.pendingRemainingCents, 70000, '待抵扣定金余额 1000 - 300 = 700 元')

    // 模拟在 v0.4.39 拍一份退出前自动快照，再升级到 v0.4.40（即使跨天也不应误报）
    const oldSnap = createUpgradeSnapshot(db, {
      trigger: 'auto-shutdown',
      appVersion: '0.4.39',
      schemaVersion: 20261120,
      businessDate: '2026-12-01',
      note: '关闭软件前自动记录',
    })
    assert.equal(listUpgradeSnapshots(db).length, 1)

    const matchReport = runPostUpgradeAutoCheck(db, {
      appVersion: '0.4.40',
      schemaVersion: 20261121,
      migrationBackupPath: path.join(dir, 'backups', 'procurement-migration-v20261120.db'),
    })
    assert.ok(matchReport)
    assert.equal(matchReport.status, 'MATCH', '无改动升级后应零差异')
    assert.equal(matchReport.diffCount, 0)
    assert.equal(matchReport.baselineId, oldSnap.id)
    assert.ok(matchReport.migrationBackupPath?.includes('procurement-migration-v20261120.db'))

    // 重复调用不会重复生成同一份升级报告
    const secondCall = runPostUpgradeAutoCheck(db, { appVersion: '0.4.40', schemaVersion: 20261121 })
    assert.equal(secondCall?.id, matchReport.id)
    assert.equal(listUpgradeReports(db).length, 1)

    // 模拟新版本迁移 bug：偷偷把微信一笔流水改多 1 分、欠款多 10 元
    createUpgradeSnapshot(db, {
      trigger: 'manual',
      appVersion: '0.4.40',
      schemaVersion: 20261121,
      businessDate: '2026-12-01',
      note: '升级 0.4.41 前手动留档',
    })
    db.prepare(`UPDATE account_entries SET amount_cents = amount_cents + 1 WHERE sync_key = 'k1'`).run()
    db.prepare(`UPDATE debt_transactions SET amount_cents = amount_cents + 1000 WHERE ledger_id = ? AND type = 'DEBT'`).run(l1)

    const diffReport = runPostUpgradeAutoCheck(db, {
      appVersion: '0.4.41',
      schemaVersion: 20261202,
      migrationBackupPath: path.join(dir, 'backups', 'procurement-migration-v20261121.db'),
    })
    assert.ok(diffReport)
    assert.equal(diffReport.status, 'DIFF', '只要差 1 分钱就必须检出差异')
    assert.ok(diffReport.diffCount >= 3)
    const wechatItem = diffReport.items.find(i => i.key === 'accounts.item.微信')
    assert.equal(wechatItem?.matched, false)
    assert.equal(wechatItem?.diff, 1)
    const debtItem = diffReport.items.find(i => i.key === 'debt.totalDebtCents')
    assert.equal(debtItem?.matched, false)
    assert.equal(debtItem?.diff, 1000)

    // 确认已知晓
    const acked = acknowledgeUpgradeReport(db, diffReport.id)
    assert.ok(acked.acknowledgedAt)

    // 删除旧快照
    deleteUpgradeSnapshot(db, oldSnap.id)
    assert.equal(listUpgradeSnapshots(db).some(s => s.id === oldSnap.id), false)

    // 读取总览接口数据结构正常
    const overview = getUpgradeReconcileOverview(db)
    assert.equal(overview.latestAutoReport?.id, diffReport.id)
    assert.ok(overview.liveComparison)
  } finally {
    db.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

async function testHttpRoutesAndShutdownAutoSnapshot() {
  const dir = makeTempDir('procurement-upgrade-api-')
  const dbPath = path.join(dir, 'api.db')
  let server: ApiServerHandle | null = null
  try {
    server = await startApiServer({ dbPath, host: '127.0.0.1', port: 0 })
    const base = server.baseUrl

    const setupRes = await fetch(`${base}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', displayName: '管理员', password: 'AdminPassword123' }),
    })
    const setupBody = await setupRes.json() as { ok: boolean; data: { token: string } }
    assert.equal(setupBody.ok, true)

    const healthBody = await (await fetch(`${base}/api/health`)).json() as { data: { databaseGeneration: string } }
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${setupBody.data.token}`,
      'X-Client-Version': packageJson.version,
      'X-Database-Generation': healthBody.data.databaseGeneration,
    }

    // 1. 创建手动快照
    const createRes = await fetch(`${base}/api/settings/upgrade-reconcile/snapshots`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ note: '发版前手工记录' }),
    })
    assert.equal(createRes.status, 200)
    const createBody = await createRes.json() as {
      ok: boolean
      data: { snapshot: { id: string; note: string; trigger: string }; overview: { liveComparison: { status: string } } }
    }
    assert.equal(createBody.ok, true)
    assert.equal(createBody.data.snapshot.note, '发版前手工记录')
    assert.equal(createBody.data.snapshot.trigger, 'manual')
    assert.equal(createBody.data.overview.liveComparison.status, 'MATCH')

    // 2. 指定 baselineId 查询对比
    const getRes = await fetch(`${base}/api/settings/upgrade-reconcile?baselineId=${encodeURIComponent(createBody.data.snapshot.id)}`, { headers })
    assert.equal(getRes.status, 200)
    const getBody = await getRes.json() as { ok: boolean; data: { liveComparison: { baselineId: string; status: string } } }
    assert.equal(getBody.data.liveComparison.baselineId, createBody.data.snapshot.id)
    assert.equal(getBody.data.liveComparison.status, 'MATCH')

    // 3. 删除手动快照（路由参数 :snapshotId 带非数字字符必须正常匹配）
    const delRes = await fetch(`${base}/api/settings/upgrade-reconcile/snapshots/${encodeURIComponent(createBody.data.snapshot.id)}`, {
      method: 'DELETE',
      headers,
    })
    assert.equal(delRes.status, 200)
    const delBody = await delRes.json() as { ok: boolean; data: { snapshots: unknown[] } }
    assert.equal(delBody.data.snapshots.length, 0)

    // 4. 正常关服会自动留存一条 auto-shutdown 快照
    await server.close()
    server = null

    const reopened = openAppDatabase(dbPath)
    try {
      const snaps = listUpgradeSnapshots(reopened)
      assert.equal(snaps.length, 1, '关闭服务自动备份前必须自动写入一条退出快照')
      assert.equal(snaps[0]!.trigger, 'auto-shutdown')
    } finally {
      reopened.close()
    }
  } finally {
    if (server) await server.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

async function main() {
  await testMetricsAndUpgradeAutoCheck()
  await testHttpRoutesAndShutdownAutoSnapshot()
  console.log('upgradeSnapshot: metric formulas, cross-midnight match, 1-cent diff detection, HTTP routes and shutdown snapshot passed')
}

void main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
