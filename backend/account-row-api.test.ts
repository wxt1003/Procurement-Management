import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'
import packageJson from '../package.json'
import { openAppDatabase } from './db'
import { startApiServer, type ApiServerHandle } from './server'

type ApiPayload = {
  ok?: boolean
  data?: Record<string, any>
  error?: { code?: string, message?: string }
}

async function requestJson(url: string, init?: RequestInit) {
  const response = await fetch(url, init)
  return { status: response.status, body: await response.json() as ApiPayload }
}

async function main() {
  const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-account-row-api-'))
  const dbPath = path.join(tempDir, 'row-api.db')
  let server: ApiServerHandle | null = null
  try {
    server = await startApiServer({
      dbPath,
      host: '127.0.0.1',
      port: 0,
      testHooks: {
        beforeAccountSaveCommit: ({ commandId }) => {
          if (commandId === 'm4-row-rollback') throw new Error('模拟行级事务失败')
        },
      },
    })
    const setupRes = await requestJson(`${server.baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', displayName: 'Admin', password: 'AdminPassword123' }),
    })
    const authToken = String(setupRes.body.data?.token ?? '')
    const health = await requestJson(`${server.baseUrl}/api/health`)
    const generation = String(health.body.data?.databaseGeneration ?? '')
    assert.ok(generation.length >= 8)
    const headersFor = (clientId: string) => ({
      'Content-Type': 'application/json',
      Authorization: `Bearer ${authToken}`,
      'X-Client-Id': clientId,
      'X-Client-Version': packageJson.version,
      'X-Database-Generation': generation,
    })
    const date = '2026-08-10'
    const entry = (syncKey: string, subject: string, amount: number, sortOrder: number) => ({
      syncKey,
      date,
      direction: 'INCOME',
      entryType: '其他',
      subject,
      paymentMethod: '微信',
      amount,
      remark: '',
      sortOrder,
    })
    const patchRow = (
      clientId: string,
      syncKey: string,
      row: Record<string, unknown>,
      expectedVersion: number,
      commandId: string,
    ) => requestJson(`${server!.baseUrl}/api/account-entries/${encodeURIComponent(syncKey)}`, {
      method: 'PATCH',
      headers: headersFor(clientId),
      body: JSON.stringify({
        date,
        entry: row,
        expectedVersion,
        commandId,
        expectedDatabaseGeneration: generation,
      }),
    })
    const getSnapshot = () => requestJson(
      `${server!.baseUrl}/api/account-entries?date=${date}&snapshot=1`,
      { headers: headersFor('m4-observer') },
    )

    const rollbackResult = await patchRow('m4-client-a', 'row-rollback', {
      syncKey: 'row-rollback',
      date,
      direction: 'INCOME',
      entryType: '定金',
      subject: '回滚定金草稿',
      paymentMethod: '现金',
      amount: 9.99,
      remark: '',
      sortOrder: 0,
      linkedDeposit: {
        date,
        orderNo: 'M4-ROLLBACK-DEPOSIT',
        depositAmount: 9.99,
        paymentMethod: '现金',
        status: 'PENDING_DEDUCTION',
      },
    }, 0, 'm4-row-rollback')
    assert.equal(rollbackResult.status, 500)
    assert.equal((await getSnapshot()).body.data?.revision, 0)

    const createResults = await Promise.all([
      patchRow('m4-client-a', 'row-a', entry('row-a', 'A-1', 10, 0), 0, 'm4-create-row-a'),
      patchRow('m4-client-b', 'row-b', entry('row-b', 'B-1', 20, 1), 0, 'm4-create-row-b'),
    ])
    assert.deepEqual(createResults.map(result => result.status), [200, 200])
    let snapshot = await getSnapshot()
    assert.equal(snapshot.body.data?.rows?.length, 2)
    assert.equal(snapshot.body.data?.revision, 2)
    const initialRows = snapshot.body.data?.rows as Array<Record<string, any>>
    assert.deepEqual(initialRows.map(row => [row.syncKey, row.version, row.sortOrder]), [
      ['row-a', 1, 0],
      ['row-b', 1, 1],
    ])
    const initialIds = Object.fromEntries(initialRows.map(row => [row.syncKey, row.id]))

    const independentUpdates = await Promise.all([
      patchRow('m4-client-a', 'row-a', entry('row-a', 'A-2', 11, 0), 1, 'm4-update-row-a'),
      patchRow('m4-client-b', 'row-b', entry('row-b', 'B-2', 21, 1), 1, 'm4-update-row-b'),
    ])
    assert.deepEqual(independentUpdates.map(result => result.status), [200, 200])
    snapshot = await getSnapshot()
    assert.equal(snapshot.body.data?.revision, 4)
    assert.ok((snapshot.body.data?.rows as Array<Record<string, any>>).every(row => row.version === 2))

    const sameRowResults = await Promise.all([
      patchRow('m4-client-a', 'row-a', entry('row-a', 'A-3A', 12, 0), 2, 'm4-race-row-a-1'),
      patchRow('m4-client-b', 'row-a', entry('row-a', 'A-3B', 13, 0), 2, 'm4-race-row-a-2'),
    ])
    assert.deepEqual(sameRowResults.map(result => result.status).sort(), [200, 409])
    assert.equal(sameRowResults.find(result => result.status === 409)?.body.error?.code, 'ENTRY_EDIT_CONFLICT')
    snapshot = await getSnapshot()
    assert.equal(snapshot.body.data?.revision, 5)
    const afterRace = snapshot.body.data?.rows as Array<Record<string, any>>
    assert.equal(afterRace.find(row => row.syncKey === 'row-a')?.version, 3)
    assert.equal(afterRace.find(row => row.syncKey === 'row-b')?.version, 2)

    const compatibilityRows = afterRace.map(row => ({
      ...row,
      amount: row.syncKey === 'row-b' ? 25 : row.amount,
      subject: row.syncKey === 'row-b' ? 'B-兼容接口更新' : row.subject,
    }))
    const compatibilitySave = await requestJson(`${server.baseUrl}/api/account-entries/day`, {
      method: 'PUT',
      headers: headersFor('m4-compat-client'),
      body: JSON.stringify({
        date,
        entries: compatibilityRows,
        expectedDayRevision: 5,
        expectedDatabaseGeneration: generation,
        commandId: 'm4-compatible-day-save',
      }),
    })
    assert.equal(compatibilitySave.status, 200)
    const compatibilitySavedRows = compatibilitySave.body.data?.rows as Array<Record<string, any>>
    assert.equal(compatibilitySavedRows.find(row => row.syncKey === 'row-a')?.version, 3)
    assert.equal(compatibilitySavedRows.find(row => row.syncKey === 'row-b')?.version, 3)
    assert.equal(compatibilitySavedRows.find(row => row.syncKey === 'row-a')?.id, initialIds['row-a'])
    assert.equal(compatibilitySavedRows.find(row => row.syncKey === 'row-b')?.id, initialIds['row-b'])

    const reorderItems = [...compatibilitySavedRows].reverse().map(row => ({
      syncKey: row.syncKey,
      expectedVersion: row.version,
    }))
    const reorderBody = {
      date,
      items: reorderItems,
      expectedDatabaseGeneration: generation,
      commandId: 'm4-reorder-rows',
    }
    const reordered = await requestJson(`${server.baseUrl}/api/account-entries/reorder`, {
      method: 'PUT',
      headers: headersFor('m4-client-a'),
      body: JSON.stringify(reorderBody),
    })
    assert.equal(reordered.status, 200)
    assert.equal(reordered.body.data?.changed, true)
    assert.deepEqual((reordered.body.data?.rows as Array<Record<string, any>>).map(row => row.syncKey), ['row-b', 'row-a'])
    assert.ok((reordered.body.data?.rows as Array<Record<string, any>>).every(row => row.version === 4))
    const reorderReplay = await requestJson(`${server.baseUrl}/api/account-entries/reorder`, {
      method: 'PUT',
      headers: headersFor('m4-client-a'),
      body: JSON.stringify(reorderBody),
    })
    assert.equal(reorderReplay.status, 200)
    assert.equal(reorderReplay.body.data?.idempotentReplay, true)

    const deleted = await requestJson(`${server.baseUrl}/api/account-entries/row-a`, {
      method: 'DELETE',
      headers: headersFor('m4-client-a'),
      body: JSON.stringify({
        expectedVersion: 4,
        expectedDatabaseGeneration: generation,
        commandId: 'm4-delete-row-a',
      }),
    })
    assert.equal(deleted.status, 200)
    snapshot = await getSnapshot()
    assert.deepEqual((snapshot.body.data?.rows as Array<Record<string, any>>).map(row => row.syncKey), ['row-b'])

    const depositEntry = {
      syncKey: 'row-deposit',
      date,
      direction: 'INCOME',
      entryType: '定金',
      subject: '定金草稿',
      paymentMethod: '农业银行',
      amount: 66.66,
      remark: '',
      sortOrder: 1,
      linkedDeposit: {
        date,
        orderNo: 'M4-ROW-DEPOSIT',
        depositAmount: 66.66,
        paymentMethod: '农业银行',
        status: 'PENDING_DEDUCTION',
      },
    }
    const createdDepositRow = await patchRow(
      'm4-client-a', 'row-deposit', depositEntry, 0, 'm4-create-deposit-row',
    )
    assert.equal(createdDepositRow.status, 200)
    const depositId = Number(createdDepositRow.body.data?.row?.depositId)
    assert.ok(depositId > 0)
    const deleteDepositRow = await requestJson(`${server.baseUrl}/api/account-entries/row-deposit`, {
      method: 'DELETE',
      headers: headersFor('m4-client-a'),
      body: JSON.stringify({
        expectedVersion: createdDepositRow.body.data?.row?.version,
        expectedDatabaseGeneration: generation,
        commandId: 'm4-delete-deposit-row',
      }),
    })
    assert.equal(deleteDepositRow.status, 200)

    const customer = await requestJson(`${server.baseUrl}/api/debt/customers`, {
      method: 'POST',
      headers: headersFor('m4-client-a'),
      body: JSON.stringify({ type: 'INDIVIDUAL', name: 'M4 行级测试客户', phone: '', remark: '' }),
    })
    assert.equal(customer.status, 200)
    const ledger = await requestJson(`${server.baseUrl}/api/debt/ledgers`, {
      method: 'POST',
      headers: headersFor('m4-client-a'),
      body: JSON.stringify({
        customerId: customer.body.data?.id,
        address: 'M4 行级测试地址',
        recipient: '',
        recipientPhone: '',
        remark: '',
      }),
    })
    assert.equal(ledger.status, 200)
    const ledgerId = Number(ledger.body.data?.id)
    const debtRow = {
      syncKey: 'row-debt-payment',
      date,
      direction: 'INCOME',
      entryType: '欠款入账',
      subject: 'M4 欠款入账',
      paymentMethod: '现金',
      debtLedgerId: ledgerId,
      amount: 30,
      remark: '',
      sortOrder: 2,
    }
    const createdDebtRow = await patchRow(
      'm4-client-a', 'row-debt-payment', debtRow, 0, 'm4-create-debt-row',
    )
    assert.equal(createdDebtRow.status, 200)
    const updatedDebtRow = await patchRow(
      'm4-client-a',
      'row-debt-payment',
      { ...debtRow, amount: 35 },
      Number(createdDebtRow.body.data?.row?.version),
      'm4-update-debt-row',
    )
    assert.equal(updatedDebtRow.status, 200)
    const deletedDebtRow = await requestJson(`${server.baseUrl}/api/account-entries/row-debt-payment`, {
      method: 'DELETE',
      headers: headersFor('m4-client-a'),
      body: JSON.stringify({
        expectedVersion: updatedDebtRow.body.data?.row?.version,
        expectedDatabaseGeneration: generation,
        commandId: 'm4-delete-debt-row',
      }),
    })
    assert.equal(deletedDebtRow.status, 200)

    await server.close()
    server = null
    const persisted = new Database(dbPath, { readonly: true, fileMustExist: true })
    try {
      const accountColumns = persisted.prepare('PRAGMA table_info(account_entries)').all() as Array<{ name: string }>
      assert.ok(accountColumns.some(column => column.name === 'version'))
      assert.ok(accountColumns.some(column => column.name === 'sort_order'))
      const deletedDeposit = persisted.prepare('SELECT deleted_at FROM deposit_records WHERE id = ?')
        .get(depositId) as { deleted_at: string }
      assert.notEqual(deletedDeposit.deleted_at, '')
      assert.equal((persisted.prepare(`
        SELECT COUNT(*) AS count FROM deposit_records WHERE order_no = 'M4-ROLLBACK-DEPOSIT'
      `).get() as { count: number }).count, 0)
      assert.equal((persisted.prepare(`
        SELECT COUNT(*) AS count FROM command_receipts WHERE command_id = 'm4-row-rollback'
      `).get() as { count: number }).count, 0)
      const debtSource = persisted.prepare(`
        SELECT id, amount_cents, deleted_at FROM debt_transactions
        WHERE source_key = 'row-debt-payment'
      `).get() as { id: number; amount_cents: number; deleted_at: string }
      assert.equal(debtSource.id, Number(createdDebtRow.body.data?.row?.linkedDebtTransactionId))
      assert.equal(debtSource.id, Number(updatedDebtRow.body.data?.row?.linkedDebtTransactionId))
      assert.equal(debtSource.amount_cents, 3500)
      assert.ok(debtSource.deleted_at)
      const receiptTypes = persisted.prepare(`
        SELECT DISTINCT command_type FROM command_receipts
        WHERE command_type IN ('PATCH_ACCOUNT_ENTRY', 'DELETE_ACCOUNT_ENTRY', 'REORDER_ACCOUNT_ENTRIES')
        ORDER BY command_type
      `).all() as Array<{ command_type: string }>
      assert.deepEqual(receiptTypes.map(row => row.command_type), [
        'DELETE_ACCOUNT_ENTRY',
        'PATCH_ACCOUNT_ENTRY',
        'REORDER_ACCOUNT_ENTRIES',
      ])
    } finally {
      persisted.close()
    }

    const legacyLinePath = path.join(tempDir, 'legacy-line-metadata.db')
    const legacyLine = new Database(legacyLinePath)
    legacyLine.exec(`
      CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '');
      INSERT INTO app_settings(key, value) VALUES ('schema_version', '20260724');
      CREATE TABLE account_entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sync_key TEXT NOT NULL DEFAULT '',
        date TEXT NOT NULL,
        direction TEXT NOT NULL DEFAULT 'EXPENSE',
        entry_type TEXT NOT NULL DEFAULT '费用',
        subject TEXT NOT NULL DEFAULT '',
        payment_method TEXT NOT NULL DEFAULT '',
        deposit_id INTEGER,
        debt_ledger_id INTEGER,
        order_amount_cents INTEGER,
        settlement_deposit_id INTEGER,
        deposit_deduction_cents INTEGER NOT NULL DEFAULT 0,
        write_off_amount_cents INTEGER NOT NULL DEFAULT 0,
        amount_cents INTEGER NOT NULL DEFAULT 0,
        remark TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT INTO account_entries(
        sync_key, date, direction, entry_type, subject, payment_method, amount_cents, remark, created_at, updated_at
      ) VALUES
        ('legacy-line-1', '2026-08-11', 'INCOME', '其他', '旧流水 1', '现金', 100, '', '2026-08-11 10:00:00', '2026-08-11 10:00:00'),
        ('legacy-line-2', '2026-08-11', 'INCOME', '其他', '旧流水 2', '现金', 200, '', '2026-08-11 10:01:00', '2026-08-11 10:01:00'),
        ('legacy-line-3', '2026-08-12', 'INCOME', '其他', '旧流水 3', '现金', 300, '', '2026-08-12 10:00:00', '2026-08-12 10:00:00');
    `)
    legacyLine.close()
    const migratedLine = openAppDatabase(legacyLinePath)
    try {
      const lineColumns = migratedLine.prepare('PRAGMA table_info(account_entries)').all() as Array<{ name: string }>
      assert.ok(lineColumns.some(column => column.name === 'version'))
      assert.ok(lineColumns.some(column => column.name === 'sort_order'))
      const migratedRows = migratedLine.prepare(`
        SELECT sync_key, version, sort_order FROM account_entries ORDER BY date, sort_order, id
      `).all() as Array<{ sync_key: string, version: number, sort_order: number }>
      assert.deepEqual(migratedRows, [
        { sync_key: 'legacy-line-1', version: 1, sort_order: 0 },
        { sync_key: 'legacy-line-2', version: 1, sort_order: 1 },
        { sync_key: 'legacy-line-3', version: 1, sort_order: 0 },
      ])
    } finally {
      migratedLine.close()
    }
    console.log('账户行级保存、并发、排序与兼容接口测试通过')
  } finally {
    await server?.close()
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.stack || error.message : String(error))
  process.exitCode = 1
})
