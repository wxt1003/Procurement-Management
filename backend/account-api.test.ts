import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'
import packageJson from '../package.json'
import { startApiServer, type ApiServerHandle } from './server'

async function readResponse(response: Response) {
  return await response.json() as {
    ok?: boolean
    data?: Record<string, unknown>
    error?: { code?: string, message?: string, details?: unknown }
  }
}

async function readEventStream(url: string, until: (text: string) => boolean) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 10000)
  try {
    const response = await fetch(url, { signal: controller.signal })
    assert.equal(response.status, 200)
    const reader = response.body!.getReader()
    const decoder = new TextDecoder()
    let text = ''
    while (!until(text)) {
      const chunk = await reader.read()
      if (chunk.done) break
      text += decoder.decode(chunk.value, { stream: true })
    }
    return text
  } finally {
    clearTimeout(timeout)
    controller.abort()
  }
}

async function main() {
  const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-account-api-'))
  const dbPath = path.join(tempDir, 'api.db')
  let server: ApiServerHandle | null = null
  let publishAttempt = 0
  try {
    server = await startApiServer({
      dbPath,
      host: '127.0.0.1',
      port: 0,
      testHooks: {
        beforeAccountSaveCommit: ({ commandId }) => {
          if (commandId === 'api-transaction-failure') throw new Error('模拟账户事务失败')
        },
        beforePublishDataChange: () => {
          publishAttempt += 1
          if (publishAttempt === 4) throw new Error('模拟同步事件持久化失败')
        },
      },
    })
    const setupResponse = await fetch(`${server.baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', displayName: 'Admin', password: 'AdminPassword123' }),
    })
    const setupData = await readResponse(setupResponse)
    const authToken = String(setupData.data?.token ?? '')
    const authHeaders = { Authorization: `Bearer ${authToken}` }

    const healthResponse = await fetch(`${server.baseUrl}/api/health`)
    const health = await readResponse(healthResponse)
    assert.equal(healthResponse.status, 200)
    assert.equal(health.ok, true)
    const generation = String(health.data?.databaseGeneration ?? '')
    assert.ok(generation.length >= 8)

    const preflight = await fetch(`${server.baseUrl}/api/account-entries/day`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://127.0.0.1:5173',
        'Access-Control-Request-Method': 'PUT',
        'Access-Control-Request-Headers': 'content-type,x-client-version,x-database-generation',
      },
    })
    assert.equal(preflight.status, 204)
    const allowedHeaders = preflight.headers.get('access-control-allow-headers') ?? ''
    assert.match(allowedHeaders, /X-Client-Version/i)
    assert.match(allowedHeaders, /X-Database-Generation/i)
    assert.match(allowedHeaders, /X-Request-Id/i)

    const readWithoutVersion = await fetch(`${server.baseUrl}/api/deposits`, { headers: authHeaders })
    assert.equal(readWithoutVersion.status, 200)

    const rejectedOldClient = await fetch(`${server.baseUrl}/api/deposits`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({}),
    })
    const oldClientError = await readResponse(rejectedOldClient)
    assert.equal(rejectedOldClient.status, 426)
    assert.equal(oldClientError.error?.code, 'CLIENT_UPGRADE_REQUIRED')

    const rejectedGeneration = await fetch(`${server.baseUrl}/api/deposits`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Client-Version': packageJson.version,
        'X-Database-Generation': 'restored-database-generation',
        ...authHeaders,
      },
      body: JSON.stringify({}),
    })
    const generationError = await readResponse(rejectedGeneration)
    assert.equal(rejectedGeneration.status, 409)
    assert.equal(generationError.error?.code, 'DATABASE_GENERATION_CHANGED')

    const mutationHeaders = {
      'Content-Type': 'application/json',
      'X-Client-Id': 'api-test-client',
      'X-Client-Version': packageJson.version,
      'X-Database-Generation': generation,
      ...authHeaders,
    }
    const transactionFailure = await fetch(`${server.baseUrl}/api/account-entries/day`, {
      method: 'PUT',
      headers: mutationHeaders,
      body: JSON.stringify({
        date: '2026-07-19',
        entries: [{
          syncKey: 'api-transaction-rollback-row',
          date: '2026-07-19',
          direction: 'INCOME',
          entryType: '定金',
          subject: '事务回滚测试',
          paymentMethod: '现金',
          amount: 15,
          remark: '',
          linkedDeposit: {
            date: '2026-07-19',
            orderNo: 'API-TRANSACTION-ROLLBACK',
            depositAmount: 15,
            paymentMethod: '现金',
            status: 'PENDING_DEDUCTION',
          },
        }],
        expectedDayRevision: 0,
        expectedDatabaseGeneration: generation,
        commandId: 'api-transaction-failure',
      }),
    })
    const transactionFailureError = await readResponse(transactionFailure)
    assert.equal(transactionFailure.status, 500)
    assert.equal(transactionFailureError.error?.code, 'INTERNAL_ERROR')
    const rolledBackSnapshotResponse = await fetch(`${server.baseUrl}/api/account-entries?date=2026-07-19&snapshot=1`, { headers: authHeaders })
    const rolledBackSnapshot = await readResponse(rolledBackSnapshotResponse)
    assert.equal(rolledBackSnapshot.data?.revision, 0)
    assert.deepEqual(rolledBackSnapshot.data?.rows, [])

    const manualStatusWithoutReason = await fetch(`${server.baseUrl}/api/deposits`, {
      method: 'POST',
      headers: mutationHeaders,
      body: JSON.stringify({
        date: '2026-07-20',
        orderNo: 'MANUAL-STATUS-NO-REASON',
        depositAmount: 10,
        paymentMethod: '现金',
        status: 'REFUNDED',
      }),
    })
    const manualStatusError = await readResponse(manualStatusWithoutReason)
    assert.equal(manualStatusWithoutReason.status, 422)
    assert.equal(manualStatusError.error?.code, 'VALIDATION_ERROR')

    const manualStatusWithReason = await fetch(`${server.baseUrl}/api/deposits`, {
      method: 'POST',
      headers: mutationHeaders,
      body: JSON.stringify({
        date: '2026-07-20',
        orderNo: 'MANUAL-STATUS-WITH-REASON',
        depositAmount: 10,
        paymentMethod: '现金',
        status: 'REFUNDED',
        statusChangeReason: '测试线下退款后补录状态',
      }),
    })
    assert.equal(manualStatusWithReason.status, 200)
    const manualStatusBody = await readResponse(manualStatusWithReason)
    assert.equal(manualStatusBody.data?.status, 'REFUNDED')
    assert.match(String(manualStatusBody.data?.statusChangedAt ?? ''), /^\d{4}-\d{2}-\d{2}/)
    assert.equal(manualStatusBody.data?.statusChangeReason, '测试线下退款后补录状态')
    await new Promise(resolve => setTimeout(resolve, 25))
    const persistedRefundResponse = await fetch(`${server.baseUrl}/api/deposits/${manualStatusBody.data?.id}`, { headers: authHeaders })
    const persistedRefund = await readResponse(persistedRefundResponse)
    assert.equal(persistedRefundResponse.status, 200)
    assert.equal(persistedRefund.data?.statusChangeReason, '测试线下退款后补录状态')
    const missingRevision = await fetch(`${server.baseUrl}/api/account-entries/day`, {
      method: 'PUT',
      headers: mutationHeaders,
      body: JSON.stringify({
        date: '2026-07-20',
        entries: [],
        commandId: 'api-missing-revision',
        expectedDatabaseGeneration: generation,
      }),
    })
    const revisionError = await readResponse(missingRevision)
    assert.equal(missingRevision.status, 422)
    assert.equal(revisionError.error?.code, 'VALIDATION_ERROR')

    const command = {
      date: '2026-07-20',
      entries: [],
      expectedDayRevision: 0,
      expectedDatabaseGeneration: generation,
      commandId: 'api-idempotency-command',
    }
    const firstSaveResponse = await fetch(`${server.baseUrl}/api/account-entries/day`, {
      method: 'PUT',
      headers: mutationHeaders,
      body: JSON.stringify(command),
    })
    const firstSave = await readResponse(firstSaveResponse)
    assert.equal(firstSaveResponse.status, 200)
    assert.equal(firstSave.data?.revision, 1)
    assert.equal(firstSave.data?.idempotentReplay, false)

    const replayResponse = await fetch(`${server.baseUrl}/api/account-entries/day`, {
      method: 'PUT',
      headers: mutationHeaders,
      body: JSON.stringify(command),
    })
    const replay = await readResponse(replayResponse)
    assert.equal(replayResponse.status, 200)
    assert.equal(replay.data?.revision, 1)
    assert.equal(replay.data?.idempotentReplay, true)

    await new Promise(resolve => setTimeout(resolve, 25))
    const secondSaveResponse = await fetch(`${server.baseUrl}/api/account-entries/day`, {
      method: 'PUT',
      headers: mutationHeaders,
      body: JSON.stringify({ ...command, expectedDayRevision: 1, commandId: 'api-second-command' }),
    })
    assert.equal(secondSaveResponse.status, 200)
    await new Promise(resolve => setTimeout(resolve, 25))

    const replayStream = await readEventStream(
      `${server.baseUrl}/api/events?clientId=replay-client&lastSequence=1&token=${authToken}`,
      text => text.includes('event: change'),
    )
    assert.match(replayStream, /"requiresFullRefresh":false/)
    assert.match(replayStream, /id: 2\nevent: change/)

    const fullRefreshStream = await readEventStream(
      `${server.baseUrl}/api/events?clientId=new-client&lastSequence=0&token=${authToken}`,
      text => text.includes('\n\n'),
    )
    assert.match(fullRefreshStream, /"requiresFullRefresh":true/)
    assert.doesNotMatch(fullRefreshStream, /event: change/)

    const committedWithoutEvent = await fetch(`${server.baseUrl}/api/account-entries/day`, {
      method: 'PUT',
      headers: mutationHeaders,
      body: JSON.stringify({ ...command, expectedDayRevision: 2, commandId: 'api-sync-recovery-command' }),
    })
    const committedResult = await readResponse(committedWithoutEvent)
    assert.equal(committedWithoutEvent.status, 200)
    assert.equal(committedResult.data?.revision, 3)
    await new Promise(resolve => setTimeout(resolve, 25))

    const recoveryStream = await readEventStream(
      `${server.baseUrl}/api/events?clientId=recovery-client&lastSequence=2&token=${authToken}`,
      text => text.includes('\n\n'),
    )
    assert.match(recoveryStream, /"requiresFullRefresh":true/)
    assert.match(recoveryStream, /"syncRecoveryRequired":true/)

    const diagnosticsResponse = await fetch(`${server.baseUrl}/api/diagnostics/observability?limit=20`, {
      headers: {
        'X-Client-Id': 'diagnostics-client',
        'X-Client-Version': packageJson.version,
        ...authHeaders,
      },
    })
    const diagnostics = await readResponse(diagnosticsResponse)
    assert.equal(diagnosticsResponse.status, 200)
    const syncRecovery = diagnostics.data?.syncRecovery as { required?: boolean, reason?: string } | undefined
    assert.equal(syncRecovery?.required, true)
    assert.equal(syncRecovery?.reason, 'DATA_CHANGE_EVENT_PERSIST_FAILED')
    const recentFailures = diagnostics.data?.recentFailures as Array<{ outcome?: string, errorCode?: string }> | undefined
    assert.ok(recentFailures?.some(item => item.outcome === 'SYNC_RECOVERY'
      && item.errorCode === 'DATA_CHANGE_EVENT_PERSIST_FAILED'))
    const clientVersions = diagnostics.data?.clientVersions as Array<{ version?: string }> | undefined
    assert.ok(clientVersions?.some(item => item.version === packageJson.version))

    await server.close()
    server = null

    const persisted = new Database(dbPath, { readonly: true, fileMustExist: true })
    try {
      const eventCount = (persisted.prepare('SELECT COUNT(*) AS count FROM data_change_events').get() as { count: number }).count
      assert.equal(eventCount, 3)
      const outcomeRows = persisted.prepare(`
        SELECT outcome, COUNT(*) AS count FROM api_request_events GROUP BY outcome
      `).all() as Array<{ outcome: string, count: number }>
      const outcomeCounts = Object.fromEntries(outcomeRows.map(row => [row.outcome, row.count]))
      assert.ok(Number(outcomeCounts.SUCCESS ?? 0) >= 3)
      assert.ok(Number(outcomeCounts.VALIDATION_ERROR ?? 0) >= 1)
      assert.ok(Number(outcomeCounts.CONFLICT ?? 0) >= 1)
      assert.ok(Number(outcomeCounts.CLIENT_REJECTED ?? 0) >= 1)
      assert.ok(Number(outcomeCounts.TRANSACTION_ERROR ?? 0) >= 1)
      assert.equal(Number(outcomeCounts.SYNC_RECOVERY ?? 0), 1)
      const transactionFailureLog = persisted.prepare(`
        SELECT outcome, error_code FROM api_request_events WHERE command_id = 'api-transaction-failure'
      `).get() as { outcome?: string, error_code?: string } | undefined
      assert.equal(transactionFailureLog?.outcome, 'TRANSACTION_ERROR')
      assert.equal(transactionFailureLog?.error_code, 'INTERNAL_ERROR')
      assert.equal((persisted.prepare(`
        SELECT COUNT(*) AS count FROM deposit_records WHERE order_no = 'API-TRANSACTION-ROLLBACK'
      `).get() as { count: number }).count, 0)
      assert.equal((persisted.prepare(`
        SELECT COUNT(*) AS count FROM command_receipts WHERE command_id = 'api-transaction-failure'
      `).get() as { count: number }).count, 0)
      const commandLog = persisted.prepare(`
        SELECT outcome FROM api_request_events WHERE command_id = 'api-sync-recovery-command'
      `).get() as { outcome?: string } | undefined
      assert.equal(commandLog?.outcome, 'SUCCESS')
      const manualStatusLog = persisted.prepare(`
        SELECT details_json FROM api_request_events
        WHERE path = '/api/deposits' AND outcome = 'SUCCESS'
        ORDER BY id DESC LIMIT 1
      `).get() as { details_json?: string } | undefined
      const manualStatusDetails = JSON.parse(manualStatusLog?.details_json ?? '{}') as { reason?: string, afterStatus?: string }
      assert.equal(manualStatusDetails.reason, '测试线下退款后补录状态')
      assert.equal(manualStatusDetails.afterStatus, 'REFUNDED')
    } finally {
      persisted.close()
    }
    console.log('账户一致性 API 冒烟测试通过')
  } finally {
    await server?.close()
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.stack || error.message : String(error))
  process.exitCode = 1
})
