/**
 * API 可观测性与数据变更事件流：api_request_events、api_client_observations、
 * data_change_events。前两张表按 90 天 / 10000 条滚动清理，第三张只留最近 500 条。
 */
import { parseJsonArray, parseJsonObject, type AppDatabase } from './core'

export interface PersistedDataChangeEvent {
  sequence: number
  topics: string[]
  affectedDates: string[]
  accountSyncKeys: string[]
  depositIds: number[]
  sourceClientId: string
  changedAt: string
}

export type ApiRequestOutcome =
  | 'SUCCESS'
  | 'VALIDATION_ERROR'
  | 'CONFLICT'
  | 'CLIENT_REJECTED'
  | 'TRANSACTION_ERROR'
  | 'SYNC_RECOVERY'

export interface ApiRequestEventInput {
  requestId: string
  commandId?: string
  method: string
  path: string
  outcome: ApiRequestOutcome
  statusCode: number
  errorCode?: string
  clientId?: string
  clientVersion?: string
  clientAddress?: string
  databaseGeneration?: string
  durationMs?: number
  details?: unknown
}

export function recordApiClientObservation(
  db: AppDatabase,
  input: { clientId?: string, clientVersion?: string, clientAddress?: string },
) {
  const clientId = String(input.clientId ?? '').trim().slice(0, 160)
  const clientVersion = String(input.clientVersion ?? '').trim().slice(0, 80)
  const clientAddress = String(input.clientAddress ?? '').trim().slice(0, 160)
  if (!clientId && !clientAddress) return
  const clientKey = clientId ? `id:${clientId}` : `address:${clientAddress}`
  const observedAt = new Date().toISOString()
  db.prepare(`
    INSERT INTO api_client_observations(
      client_key, client_id, client_version, client_address, first_seen_at, last_seen_at, request_count
    ) VALUES (?, ?, ?, ?, ?, ?, 1)
    ON CONFLICT(client_key) DO UPDATE SET
      client_id = excluded.client_id,
      client_version = excluded.client_version,
      client_address = excluded.client_address,
      last_seen_at = excluded.last_seen_at,
      request_count = api_client_observations.request_count + 1
  `).run(clientKey, clientId, clientVersion, clientAddress, observedAt, observedAt)
  db.prepare("DELETE FROM api_client_observations WHERE datetime(last_seen_at) < datetime('now', '-90 days')").run()
}

export function recordApiRequestEvent(db: AppDatabase, input: ApiRequestEventInput) {
  const createdAt = new Date().toISOString()
  db.prepare(`
    INSERT INTO api_request_events(
      request_id, command_id, method, path, outcome, status_code, error_code,
      client_id, client_version, client_address, database_generation,
      duration_ms, details_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    String(input.requestId ?? '').slice(0, 160),
    String(input.commandId ?? '').slice(0, 160),
    String(input.method ?? '').slice(0, 16),
    String(input.path ?? '').slice(0, 500),
    input.outcome,
    Math.max(0, Math.trunc(Number(input.statusCode) || 0)),
    String(input.errorCode ?? '').slice(0, 120),
    String(input.clientId ?? '').slice(0, 160),
    String(input.clientVersion ?? '').slice(0, 80),
    String(input.clientAddress ?? '').slice(0, 160),
    String(input.databaseGeneration ?? '').slice(0, 160),
    Math.max(0, Math.trunc(Number(input.durationMs) || 0)),
    JSON.stringify(input.details ?? {}),
    createdAt,
  )
  db.prepare("DELETE FROM api_request_events WHERE datetime(created_at) < datetime('now', '-90 days')").run()
  db.prepare(`
    DELETE FROM api_request_events
    WHERE id <= (SELECT COALESCE(MAX(id), 0) - 10000 FROM api_request_events)
  `).run()
}

export function getApiObservabilitySummary(db: AppDatabase, recentFailureLimit = 50) {
  const limit = Math.min(200, Math.max(1, Math.trunc(Number(recentFailureLimit) || 50)))
  const outcomes = db.prepare(`
    SELECT outcome, COUNT(*) AS count
    FROM api_request_events
    WHERE datetime(created_at) >= datetime('now', '-24 hours')
    GROUP BY outcome
    ORDER BY outcome
  `).all() as Array<{ outcome: ApiRequestOutcome, count: number }>
  const clientVersions = db.prepare(`
    SELECT CASE WHEN TRIM(client_version) = '' THEN 'UNKNOWN' ELSE client_version END AS version,
           COUNT(*) AS clients,
           SUM(request_count) AS requests,
           MAX(last_seen_at) AS last_seen_at
    FROM api_client_observations
    GROUP BY CASE WHEN TRIM(client_version) = '' THEN 'UNKNOWN' ELSE client_version END
    ORDER BY clients DESC, version
  `).all() as Array<{ version: string, clients: number, requests: number, last_seen_at: string }>
  const recentFailures = db.prepare(`
    SELECT id, request_id, command_id, method, path, outcome, status_code, error_code,
           client_id, client_version, client_address, database_generation,
           duration_ms, details_json, created_at
    FROM api_request_events
    WHERE outcome <> 'SUCCESS'
    ORDER BY id DESC
    LIMIT ?
  `).all(limit) as Array<Record<string, unknown>>
  return {
    window: '24h',
    outcomes: Object.fromEntries(outcomes.map(row => [row.outcome, Number(row.count)])),
    clientVersions: clientVersions.map(row => ({
      version: row.version,
      clients: Number(row.clients),
      requests: Number(row.requests),
      lastSeenAt: row.last_seen_at,
    })),
    recentFailures: recentFailures.map(row => ({
      id: Number(row.id),
      requestId: String(row.request_id ?? ''),
      commandId: String(row.command_id ?? ''),
      method: String(row.method ?? ''),
      path: String(row.path ?? ''),
      outcome: String(row.outcome ?? ''),
      statusCode: Number(row.status_code ?? 0),
      errorCode: String(row.error_code ?? ''),
      clientId: String(row.client_id ?? ''),
      clientVersion: String(row.client_version ?? ''),
      clientAddress: String(row.client_address ?? ''),
      databaseGeneration: String(row.database_generation ?? ''),
      durationMs: Number(row.duration_ms ?? 0),
      details: parseJsonObject(row.details_json),
      createdAt: String(row.created_at ?? ''),
    })),
  }
}

export function appendDataChangeEvent(
  db: AppDatabase,
  input: Omit<PersistedDataChangeEvent, 'sequence' | 'changedAt'>,
) {
  const changedAt = new Date().toISOString()
  const result = db.prepare(`
    INSERT INTO data_change_events(
      topics_json, affected_dates_json, account_sync_keys_json, deposit_ids_json, source_client_id, changed_at
    ) VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    JSON.stringify(Array.from(new Set(input.topics))),
    JSON.stringify(Array.from(new Set(input.affectedDates))),
    JSON.stringify(Array.from(new Set(input.accountSyncKeys))),
    JSON.stringify(Array.from(new Set(input.depositIds))),
    input.sourceClientId,
    changedAt,
  )
  const sequence = Number(result.lastInsertRowid)
  db.prepare(`
    DELETE FROM data_change_events
    WHERE sequence <= (SELECT MAX(sequence) - 500 FROM data_change_events)
  `).run()
  return { ...input, sequence, changedAt }
}

export function getLatestDataChangeSequence(db: AppDatabase) {
  const row = db.prepare('SELECT COALESCE(MAX(sequence), 0) AS sequence FROM data_change_events')
    .get() as { sequence?: number }
  return Number(row.sequence ?? 0)
}

export function getDataChangeEventsAfter(db: AppDatabase, sequence: number, limit = 500) {
  const rows = db.prepare(`
    SELECT * FROM data_change_events
    WHERE sequence > ?
    ORDER BY sequence ASC
    LIMIT ?
  `).all(sequence, limit) as Array<Record<string, unknown>>
  return rows.map(rowToDataChangeEvent)
}

export function rowToDataChangeEvent(row: Record<string, unknown>): PersistedDataChangeEvent {
  return {
    sequence: Number(row.sequence ?? 0),
    topics: parseJsonArray(row.topics_json).map(String),
    affectedDates: parseJsonArray(row.affected_dates_json).map(String),
    accountSyncKeys: parseJsonArray(row.account_sync_keys_json).map(String),
    depositIds: parseJsonArray(row.deposit_ids_json).map(Number).filter(value => Number.isSafeInteger(value) && value > 0),
    sourceClientId: String(row.source_client_id ?? ''),
    changedAt: String(row.changed_at ?? ''),
  }
}
