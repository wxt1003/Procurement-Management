import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'
import packageJson from '../package.json'
import { nowLocal } from './db/core'
import { PAST_ACCOUNT_DATE_FORBIDDEN_MESSAGE } from './db'
import { startApiServer, type ApiServerHandle } from './server'

function shiftIsoDate(iso: string, days: number) {
  const [y, m, d] = iso.split('-').map(Number)
  const dt = new Date(y, m - 1, d + days)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`
}

async function main() {
  fs.mkdirSync(path.join(process.cwd(), '.tmp'), { recursive: true })
  const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'account-past-date-permission-'))
  let server: ApiServerHandle | undefined
  try {
    server = await startApiServer({
      dbPath: path.join(tempDir, 'past-date.db'),
      host: '127.0.0.1',
      port: 0,
    })
    const base = server.baseUrl
    let generation = ''
    let seq = 0

    async function request(route: string, token: string, method = 'GET', body?: unknown, expectedStatus = 200) {
      const response = await fetch(base + route, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'X-Client-Version': packageJson.version,
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(generation ? { 'X-Database-Generation': generation } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const payload = await response.json() as any
      assert.equal(response.status, expectedStatus, `${method} ${route}: ${JSON.stringify(payload)}`)
      if (expectedStatus === 403) {
        assert.equal(payload.error?.code, 'FORBIDDEN')
        assert.equal(payload.error?.message, PAST_ACCOUNT_DATE_FORBIDDEN_MESSAGE)
      } else if (expectedStatus >= 400) {
        assert.equal(payload.ok, false, JSON.stringify(payload))
      } else {
        assert.equal(payload.ok, true, JSON.stringify(payload))
      }
      return expectedStatus >= 400 ? payload.error : payload.data
    }

    const adminSetup = await request('/api/auth/setup', '', 'POST', {
      username: 'admin',
      displayName: '系统管理员',
      password: 'AdminPassword123',
    })
    const adminToken = String(adminSetup.token)
    generation = String((await request('/api/health', adminToken)).databaseGeneration)

    const staff = await request('/api/users', adminToken, 'POST', {
      username: 'clerk',
      displayName: '财务店员',
      password: 'ClerkPassword123',
      isSystemAdmin: false,
    })
    await request(`/api/users/${staff.id}/permissions`, adminToken, 'PUT', {
      permissions: ['account.edit', 'purchase.edit'],
    })
    const staffToken = String((await request('/api/auth/login', '', 'POST', {
      username: 'clerk',
      password: 'ClerkPassword123',
    })).token)

    const today = nowLocal().slice(0, 10)
    const yesterday = shiftIsoDate(today, -1)
    const tomorrow = shiftIsoDate(today, 1)

    const makeEntry = (syncKey: string, date: string, subject: string, amount: number, sortOrder = 0) => ({
      syncKey,
      date,
      direction: amount >= 0 ? 'INCOME' : 'EXPENSE',
      entryType: '其他',
      subject,
      paymentMethod: '现金',
      amount,
      remark: '',
      sortOrder,
    })

    const patchEntry = (
      token: string,
      syncKey: string,
      date: string,
      entry: Record<string, unknown>,
      expectedVersion: number,
      expectedStatus = 200,
    ) => request(`/api/account-entries/${encodeURIComponent(syncKey)}`, token, 'PATCH', {
      date,
      entry,
      expectedVersion,
      commandId: `past-date-patch-${++seq}`,
      expectedDatabaseGeneration: generation,
    }, expectedStatus)

    const deleteEntry = (
      token: string,
      syncKey: string,
      expectedVersion: number,
      expectedStatus = 200,
    ) => request(`/api/account-entries/${encodeURIComponent(syncKey)}`, token, 'DELETE', {
      expectedVersion,
      commandId: `past-date-delete-${++seq}`,
      expectedDatabaseGeneration: generation,
    }, expectedStatus)

    // 1. 管理员先在昨日写入两条普通流水 + 一条来源定金流水 + 一笔历史未付款调货记录
    const yRow1 = (await patchEntry(adminToken, 'y-row-1', yesterday, makeEntry('y-row-1', yesterday, '昨日流水A', 100, 0), 0)).row
    const yRow2 = (await patchEntry(adminToken, 'y-row-2', yesterday, makeEntry('y-row-2', yesterday, '昨日流水B', 200, 1), 0)).row
    const yDepositRow = (await patchEntry(adminToken, 'y-deposit-row', yesterday, {
      syncKey: 'y-deposit-row',
      date: yesterday,
      direction: 'INCOME',
      entryType: '定金',
      subject: '订单号：DJ-Y1，地址：历史地址',
      paymentMethod: '现金',
      amount: 300,
      remark: '',
      sortOrder: 2,
      linkedDeposit: {
        date: yesterday,
        orderNo: 'DJ-Y1',
        depositAmount: 300,
        paymentMethod: '现金',
        address: '历史地址',
        contact: '张三',
        contactPhone: '13800000000',
        remark: '',
        status: 'PENDING_DEDUCTION',
      },
    }, 0)).row
    const yDeposit = await request(`/api/deposits/${yDepositRow.depositId}`, adminToken)

    const yPurchase = await request('/api/purchases', adminToken, 'POST', {
      date: yesterday,
      code: 'PAST-PURCHASE-1',
      spec: '600×600',
      unit: '片',
      qty: 5,
      price: 20,
      supplierName: '历史测试供应商',
    })

    // 2. 非管理员（持有 account.edit + purchase.edit）：可读昨日流水，但所有修改昨日流水的入口均返回 403
    const viewed = await request(`/api/account-entries?date=${yesterday}&snapshot=1`, staffToken)
    assert.equal(viewed.rows.length, 3, '非管理员应能正常查看当日之前的每日流水')

    // 2a. 新增昨日行
    await patchEntry(staffToken, 'y-staff-new', yesterday, makeEntry('y-staff-new', yesterday, '越权新增', 50, 3), 0, 403)
    // 2b. 修改昨日已有行
    await patchEntry(staffToken, 'y-row-1', yesterday, makeEntry('y-row-1', yesterday, '越权修改', 999, 0), yRow1.version, 403)
    // 2c. 试图用今日日期修改昨日 syncKey
    await patchEntry(staffToken, 'y-row-1', today, makeEntry('y-row-1', today, '跨日越权', 999, 0), yRow1.version, 403)
    // 2d. 删除昨日已有行（即使传旧版本也应先返回 403，而非 409）
    await deleteEntry(staffToken, 'y-row-1', yRow1.version, 403)
    await deleteEntry(staffToken, 'y-row-1', 999, 403)
    // 2e. 排序昨日流水
    await request('/api/account-entries/reorder', staffToken, 'PUT', {
      date: yesterday,
      items: [
        { syncKey: 'y-row-2', expectedVersion: yRow2.version },
        { syncKey: 'y-row-1', expectedVersion: yRow1.version },
        { syncKey: 'y-deposit-row', expectedVersion: yDepositRow.version },
      ],
      commandId: `past-date-reorder-${++seq}`,
      expectedDatabaseGeneration: generation,
    }, 403)
    // 2f. 整日保存（对账助手同步）昨日流水
    await request('/api/account-entries/day', staffToken, 'PUT', {
      date: yesterday,
      entries: viewed.rows,
      expectedDayRevision: viewed.revision,
      commandId: `past-date-day-${++seq}`,
      expectedDatabaseGeneration: generation,
    }, 403)
    // 2g. 昨日登记货款
    await request('/api/account-entries/purchase-payments', staffToken, 'POST', {
      date: yesterday,
      entries: [{
        syncKey: 'y-purchase-pay',
        date: yesterday,
        direction: 'EXPENSE',
        entryType: '费用',
        expenseSubtype: 'PURCHASE',
        subject: '货款',
        paymentMethod: '现金',
        amount: -100,
        remark: '',
        purchaseItems: [{
          purchaseRecordId: yPurchase.id,
          amount: -100,
          expectedPaymentVersion: yPurchase.paymentVersion,
          warehouseId: yPurchase.warehouseId,
        }],
      }],
      commandId: `past-date-purchase-${++seq}`,
      expectedDatabaseGeneration: generation,
    }, 403)

    // 2h. 修改或删除昨日流水生成的定金记录（改金额/改日期/删除均拦 403；仅切状态允许）
    await request(`/api/deposits/${yDeposit.id}`, staffToken, 'PUT', {
      ...yDeposit,
      depositAmount: 350,
      expectedVersion: yDeposit.version,
    }, 403)
    await request(`/api/deposits/${yDeposit.id}`, staffToken, 'PUT', {
      ...yDeposit,
      date: today,
      expectedVersion: yDeposit.version,
    }, 403)
    await request(`/api/deposits/${yDeposit.id}?expectedVersion=${yDeposit.version}`, staffToken, 'DELETE', undefined, 403)

    // 仅切换定金状态（待抵扣 → 已抵扣）不改动昨日流水，应允许非管理员操作
    const statusUpdated = await request(`/api/deposits/${yDeposit.id}`, staffToken, 'PUT', {
      ...yDeposit,
      status: 'DEDUCTED',
      statusChangeReason: '客户今日提货抵扣',
      expectedVersion: yDeposit.version,
    })
    assert.equal(statusUpdated.status, 'DEDUCTED')

    // 2i. 今日流水生成的定金：非管理员不能将其日期改到昨日
    const todayDepositRow = (await patchEntry(staffToken, 't-deposit-row', today, {
      syncKey: 't-deposit-row',
      date: today,
      direction: 'INCOME',
      entryType: '定金',
      subject: '订单号：DJ-T1，地址：今日地址',
      paymentMethod: '现金',
      amount: 120,
      remark: '',
      sortOrder: 0,
      linkedDeposit: {
        date: today,
        orderNo: 'DJ-T1',
        depositAmount: 120,
        paymentMethod: '现金',
        address: '今日地址',
        contact: '',
        contactPhone: '',
        remark: '',
        status: 'PENDING_DEDUCTION',
      },
    }, 0)).row
    const todayDeposit = await request(`/api/deposits/${todayDepositRow.depositId}`, staffToken)
    await request(`/api/deposits/${todayDeposit.id}`, staffToken, 'PUT', {
      ...todayDeposit,
      date: yesterday,
      expectedVersion: todayDeposit.version,
    }, 403)

    // 2j. 账本缺失流水补记（昨日欠款收款补记到昨日流水）：非管理员 403，管理员 200
    const customer = await request('/api/debt/customers', adminToken, 'POST', { name: '补记权限测试客户' })
    const ledger = await request('/api/debt/ledgers', adminToken, 'POST', { customerId: customer.id, address: '补记权限测试工地' })
    await request('/api/debt/transactions', adminToken, 'POST', {
      ledgerId: ledger.id, date: yesterday, type: 'DEBT', amount: 500,
    })
    const directDb = new Database(path.join(tempDir, 'past-date.db'))
    let unlinkedTxId = 0
    try {
      const inserted = directDb.prepare(`
        INSERT INTO debt_transactions
          (ledger_id, type, amount_cents, date, method, source_type, source_key, remark, balance_cents, version, created_at, deleted_at)
        VALUES (?, 'PAYMENT', 20000, ?, '现金', '', '', '历史遗留收款', 30000, 1, ?, '')
      `).run(ledger.id, yesterday, nowLocal())
      unlinkedTxId = Number(inserted.lastInsertRowid)
    } finally {
      directDb.close()
    }
    await request(`/api/debt/transactions/${unlinkedTxId}/record-account`, staffToken, 'POST', {
      expectedVersion: 1,
      commandId: `past-debt-supplement-staff-${++seq}`,
    }, 403)
    const supplementedByAdmin = await request(`/api/debt/transactions/${unlinkedTxId}/record-account`, adminToken, 'POST', {
      expectedVersion: 1,
      commandId: `past-debt-supplement-admin-${++seq}`,
    })
    assert.equal(supplementedByAdmin.id, unlinkedTxId)
    assert.ok(supplementedByAdmin.sourceKey, '管理员应可补记昨日欠款收款对应的每日流水')

    // 3. 非管理员操作「当日」和「当日之后」流水：增、改、排序、删、货款全部正常放行
    const tRow1 = (await patchEntry(staffToken, 't-row-1', today, makeEntry('t-row-1', today, '今日流水A', 80, 1), 0)).row
    const tRow1Edited = (await patchEntry(staffToken, 't-row-1', today, makeEntry('t-row-1', today, '今日流水A改', 88, 1), tRow1.version)).row
    assert.equal(tRow1Edited.amount, 88)
    await request('/api/account-entries/reorder', staffToken, 'PUT', {
      date: today,
      items: [
        { syncKey: 't-row-1', expectedVersion: tRow1Edited.version },
        { syncKey: 't-deposit-row', expectedVersion: todayDepositRow.version },
      ],
      commandId: `today-reorder-${++seq}`,
      expectedDatabaseGeneration: generation,
    })
    const tAfterReorder = await request(`/api/account-entries?date=${today}&snapshot=1`, staffToken)
    const tRowAfter = tAfterReorder.rows.find((row: any) => row.syncKey === 't-row-1')
    await deleteEntry(staffToken, 't-row-1', tRowAfter.version)

    const tomorrowRow = (await patchEntry(staffToken, 'f-row-1', tomorrow, makeEntry('f-row-1', tomorrow, '明日流水', 60, 0), 0)).row
    assert.equal(tomorrowRow.date, tomorrow)

    // 4. 系统管理员可以修改、排序、删除昨日流水
    const yRow1AdminEdited = (await patchEntry(adminToken, 'y-row-1', yesterday, makeEntry('y-row-1', yesterday, '管理员更正昨日流水', 150, 0), yRow1.version)).row
    assert.equal(yRow1AdminEdited.amount, 150)
    await request('/api/account-entries/purchase-payments', adminToken, 'POST', {
      date: yesterday,
      entries: [{
        syncKey: 'y-purchase-pay-admin',
        date: yesterday,
        direction: 'EXPENSE',
        entryType: '费用',
        expenseSubtype: 'PURCHASE',
        subject: '货款',
        paymentMethod: '现金',
        amount: -100,
        remark: '',
        purchaseItems: [{
          purchaseRecordId: yPurchase.id,
          amount: -100,
          expectedPaymentVersion: yPurchase.paymentVersion,
          warehouseId: yPurchase.warehouseId,
        }],
      }],
      commandId: `past-date-purchase-admin-${++seq}`,
      expectedDatabaseGeneration: generation,
    })
    await deleteEntry(adminToken, 'y-row-1', yRow1AdminEdited.version)

    // 5. 实时提权 / 撤权：无需重新登录即生效
    await request(`/api/users/${staff.id}`, adminToken, 'PUT', {
      displayName: '财务店员',
      isSystemAdmin: true,
    })
    const promotedEdit = (await patchEntry(staffToken, 'y-row-2', yesterday, makeEntry('y-row-2', yesterday, '提权后修改昨日流水', 260, 0), yRow2.version)).row
    assert.equal(promotedEdit.amount, 260)

    await request(`/api/users/${staff.id}`, adminToken, 'PUT', {
      displayName: '财务店员',
      isSystemAdmin: false,
    })
    await patchEntry(staffToken, 'y-row-2', yesterday, makeEntry('y-row-2', yesterday, '撤权后应失败', 280, 0), promotedEdit.version, 403)

    console.log('✅ 每日流水历史日期仅管理员可修改权限测试通过')
  } finally {
    await server?.close()
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
}

main().catch(error => {
  console.error('❌ 每日流水历史日期权限测试失败:', error)
  process.exit(1)
})
