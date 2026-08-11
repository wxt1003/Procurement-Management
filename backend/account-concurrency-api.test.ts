import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'
import packageJson from '../package.json'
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
  const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-account-concurrency-'))
  const dbPath = path.join(tempDir, 'concurrency.db')
  let server: ApiServerHandle | null = null
  try {
    server = await startApiServer({ dbPath, host: '127.0.0.1', port: 0 })
    const setupRes = await requestJson(`${server.baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', displayName: 'Admin', password: 'AdminPassword123' }),
    })
    const authToken = String(setupRes.body.data?.token ?? '')
    const health = await requestJson(`${server.baseUrl}/api/health`)
    const generation = String(health.body.data?.databaseGeneration ?? '')
    assert.equal(health.status, 200)
    assert.ok(generation.length >= 8)

    const headersFor = (clientId: string) => ({
      'Content-Type': 'application/json',
      Authorization: `Bearer ${authToken}`,
      'X-Client-Id': clientId,
      'X-Client-Version': packageJson.version,
      'X-Database-Generation': generation,
    })
    const saveDay = (clientId: string, body: Record<string, unknown>) => requestJson(
      `${server!.baseUrl}/api/account-entries/day`,
      { method: 'PUT', headers: headersFor(clientId), body: JSON.stringify(body) },
    )

    const conflictDate = '2026-08-01'
    const draftA = {
      date: conflictDate,
      entries: [{
        syncKey: 'client-a-row',
        date: conflictDate,
        direction: 'INCOME',
        entryType: '其他',
        subject: '客户端 A 草稿',
        paymentMethod: '微信',
        amount: 10,
        remark: '',
      }],
      expectedDayRevision: 0,
      expectedDatabaseGeneration: generation,
      commandId: 'concurrent-day-client-a',
    }
    const draftB = {
      ...draftA,
      entries: [{ ...draftA.entries[0], syncKey: 'client-b-row', subject: '客户端 B 草稿', amount: 20 }],
      commandId: 'concurrent-day-client-b',
    }
    const preservedDraftA = JSON.stringify(draftA)
    const preservedDraftB = JSON.stringify(draftB)
    const competingDayResults = await Promise.all([
      saveDay('m3-client-a', draftA),
      saveDay('m3-client-b', draftB),
    ])
    assert.deepEqual(competingDayResults.map(result => result.status).sort(), [200, 409])
    assert.equal(competingDayResults.find(result => result.status === 409)?.body.error?.code, 'EDIT_CONFLICT')
    assert.equal(JSON.stringify(draftA), preservedDraftA)
    assert.equal(JSON.stringify(draftB), preservedDraftB)
    const conflictSnapshot = await requestJson(
      `${server.baseUrl}/api/account-entries?date=${conflictDate}&snapshot=1`,
      { headers: headersFor('m3-observer') },
    )
    assert.equal(conflictSnapshot.body.data?.revision, 1)
    assert.equal(conflictSnapshot.body.data?.rows?.length, 1)

    const rejectedSettlement = await saveDay('m3-client-a', {
      date: '2026-08-03',
      entries: [{
        syncKey: 'settlement-client-a',
        date: '2026-08-03',
        direction: 'INCOME',
        entryType: '销售单',
        subject: 'XSCKD-20260803-001',
        paymentMethod: '微信',
        orderAmount: 100,
        settlementDepositId: 1,
        depositDeduction: 50,
        amount: 50,
        remark: '',
      }],
      expectedDayRevision: 0,
      expectedDatabaseGeneration: generation,
      commandId: 'settlement-client-a',
    })
    assert.equal(rejectedSettlement.status, 422)
    assert.equal(rejectedSettlement.body.error?.code, 'VALIDATION_ERROR')

    await server.close()
    server = null

    const persisted = new Database(dbPath, { readonly: true, fileMustExist: true })
    try {
      const clients = persisted.prepare(`
        SELECT client_id FROM api_client_observations
        WHERE client_id IN ('m3-client-a', 'm3-client-b')
        ORDER BY client_id
      `).all() as Array<{ client_id: string }>
      assert.deepEqual(clients.map(row => row.client_id), ['m3-client-a', 'm3-client-b'])
      const commandEvents = persisted.prepare(`
        SELECT command_id, outcome, error_code
        FROM api_request_events
        WHERE command_id IN ('concurrent-day-client-a', 'concurrent-day-client-b', 'settlement-client-a')
      `).all() as Array<{ command_id: string, outcome: string, error_code: string }>
      assert.equal(commandEvents.filter(row => row.outcome === 'SUCCESS').length, 1)
      assert.equal(commandEvents.filter(row => row.outcome === 'CONFLICT').length, 1)
      assert.equal(commandEvents.filter(row => row.outcome === 'VALIDATION_ERROR').length, 1)
      assert.ok(commandEvents.some(row => row.error_code === 'EDIT_CONFLICT'))
      assert.ok(commandEvents.some(row => row.error_code === 'VALIDATION_ERROR'))
    } finally {
      persisted.close()
    }
    console.log('账户双客户端并发与定金抢占测试通过')
  } finally {
    await server?.close()
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.stack || error.message : String(error))
  process.exitCode = 1
})
