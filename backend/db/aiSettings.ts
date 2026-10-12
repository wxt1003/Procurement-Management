/**
 * AI 接口配置与调用记录（数据分析看板第二期）。供应商未定（2026-10-12 用户定）→ 做成可配置：
 * · openai：OpenAI 兼容接口（DeepSeek / 通义千问 / Kimi / 智谱 / 本地 Ollama 等）
 * · anthropic：Claude 自己的接口格式
 *
 * API Key 用 AES-256-GCM 加密后存 app_settings；密钥文件放在数据库旁边（.ai-key），不进数据库，
 * 所以数据库备份流出去也解不开 Key。代价：换电脑恢复备份后要重新填一次 Key。
 * 读配置的接口永远不回 Key 明文，只回「已设置 · 末 4 位」。
 *
 * 发送范围：汇总指标必发；编号规格、毛利成本、客户名称分别可关；电话、地址、单据明细永远不发。
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { type AppDatabase, createValidationError, getSetting, nowLocal, safeParseJson, setSetting } from './core'
import { writeLog } from './log'
import { currentUserId } from './permission'
import { requestContextStore } from '../requestContext'

const SETTINGS_KEY = 'ai_settings'
const API_KEY_KEY = 'ai_api_key'
const KEY_FILE = '.ai-key'

export type AiProvider = 'openai' | 'anthropic'

export interface AiSettings {
  enabled: boolean
  provider: AiProvider
  baseUrl: string
  model: string
  /** 单次请求超时（秒） */
  timeoutSec: number
  /** 整个门店每天最多调用几次（简报 + 问数据 + 测试合计），防止误操作烧钱 */
  dailyLimit: number
  /** 允许发送编号、规格 */
  allowGoodsCodes: boolean
  /** 允许发送毛利、成本（且只在有「查看成本」权限的人发起时） */
  allowCost: boolean
  /** 允许发送客户名称；关着时发的是「客户 #12」这样的代号 */
  allowCustomerNames: boolean
}

export const DEFAULT_AI_SETTINGS: AiSettings = {
  enabled: false,
  provider: 'openai',
  baseUrl: 'https://api.deepseek.com/v1',
  model: 'deepseek-chat',
  timeoutSec: 60,
  dailyLimit: 200,
  allowGoodsCodes: true,
  allowCost: false,
  allowCustomerNames: false,
}

export interface AiSettingsView extends AiSettings {
  keySet: boolean
  /** Key 末 4 位，给人认一下是哪把 Key；没设为空串 */
  keyTail: string
  /** 今天已调用次数 */
  usedToday: number
}

export function getAiSettings(db: AppDatabase): AiSettings {
  const parsed = safeParseJson(getSetting(db, SETTINGS_KEY))
  const raw = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {}
  const bool = (key: keyof AiSettings) => typeof raw[key] === 'boolean' ? raw[key] as boolean : DEFAULT_AI_SETTINGS[key] as boolean
  const text = (key: 'baseUrl' | 'model') => typeof raw[key] === 'string' && (raw[key] as string).trim() ? (raw[key] as string).trim() : DEFAULT_AI_SETTINGS[key]
  const int = (key: 'timeoutSec' | 'dailyLimit', min: number, max: number) => {
    const value = Number(raw[key])
    return Number.isInteger(value) && value >= min && value <= max ? value : DEFAULT_AI_SETTINGS[key]
  }
  return {
    enabled: bool('enabled'),
    provider: raw.provider === 'anthropic' ? 'anthropic' : 'openai',
    baseUrl: text('baseUrl'),
    model: text('model'),
    timeoutSec: int('timeoutSec', 5, 300),
    dailyLimit: int('dailyLimit', 1, 100000),
    allowGoodsCodes: bool('allowGoodsCodes'),
    allowCost: bool('allowCost'),
    allowCustomerNames: bool('allowCustomerNames'),
  }
}

export function getAiSettingsView(db: AppDatabase): AiSettingsView {
  const key = readApiKey(db)
  return { ...getAiSettings(db), keySet: Boolean(key), keyTail: key ? key.slice(-4) : '', usedToday: countAiCallsToday(db) }
}

/**
 * 整体保存；缺的字段沿用当前值。apiKey：不传 / undefined = 不动，'' = 清除，其他 = 换成新 Key。
 */
export function setAiSettings(db: AppDatabase, input: unknown): AiSettingsView {
  const patch = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {}
  const next: AiSettings = { ...getAiSettings(db) }
  for (const key of ['enabled', 'allowGoodsCodes', 'allowCost', 'allowCustomerNames'] as const) {
    if (patch[key] === undefined) continue
    if (typeof patch[key] !== 'boolean') throw createValidationError('开关应为是 / 否')
    next[key] = patch[key] as boolean
  }
  if (patch.provider !== undefined) {
    if (patch.provider !== 'openai' && patch.provider !== 'anthropic') throw createValidationError('接口类型只能是 OpenAI 兼容或 Anthropic')
    next.provider = patch.provider
  }
  if (patch.baseUrl !== undefined) {
    const url = String(patch.baseUrl).trim().replace(/\/+$/, '')
    if (!/^https?:\/\/[^\s]+$/.test(url)) throw createValidationError('接口地址应以 http:// 或 https:// 开头')
    next.baseUrl = url
  }
  if (patch.model !== undefined) {
    const model = String(patch.model).trim()
    if (!model || model.length > 100) throw createValidationError('请填写模型名称')
    next.model = model
  }
  if (patch.timeoutSec !== undefined) {
    const value = Number(patch.timeoutSec)
    if (!Number.isInteger(value) || value < 5 || value > 300) throw createValidationError('超时应为 5–300 秒的整数')
    next.timeoutSec = value
  }
  if (patch.dailyLimit !== undefined) {
    const value = Number(patch.dailyLimit)
    if (!Number.isInteger(value) || value < 1 || value > 100000) throw createValidationError('每日调用上限应为正整数')
    next.dailyLimit = value
  }
  setSetting(db, SETTINGS_KEY, JSON.stringify(next))
  if (patch.apiKey !== undefined && patch.apiKey !== null) {
    const key = String(patch.apiKey).trim()
    if (key.length > 500) throw createValidationError('API Key 太长')
    setSetting(db, API_KEY_KEY, key ? encryptSecret(db, key) : '')
  }
  writeLog(db, `修改 AI 接口配置：${next.enabled ? '启用' : '停用'} · ${next.provider} · ${next.model}${patch.apiKey !== undefined ? ' · 更换了 API Key' : ''}`, 'system')
  return getAiSettingsView(db)
}

/** 只给服务端发请求用，绝不出接口 */
export function readApiKey(db: AppDatabase): string {
  const stored = getSetting(db, API_KEY_KEY)
  if (!stored) return ''
  try {
    return decryptSecret(db, stored)
  } catch {
    // 密钥文件丢了（换了电脑、恢复了备份）：当作没设，让管理员重新填
    return ''
  }
}

/* ── 加密 ─────────────────────────────────────────────────── */

function keyFilePath(db: AppDatabase) {
  const file = db.name
  return file && file !== ':memory:' ? path.join(path.dirname(path.resolve(file)), KEY_FILE) : ''
}

const memoryKeys = new WeakMap<AppDatabase, Buffer>()

function secretKey(db: AppDatabase): Buffer {
  const file = keyFilePath(db)
  if (!file) {
    let key = memoryKeys.get(db)
    if (!key) { key = crypto.randomBytes(32); memoryKeys.set(db, key) }
    return key
  }
  if (fs.existsSync(file)) {
    const key = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'base64')
    if (key.length === 32) return key
  }
  const key = crypto.randomBytes(32)
  fs.writeFileSync(file, key.toString('base64'), { mode: 0o600 })
  return key
}

function encryptSecret(db: AppDatabase, plain: string): string {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', secretKey(db), iv)
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), data.toString('base64')].join(':')
}

function decryptSecret(db: AppDatabase, stored: string): string {
  const [version, iv, tag, data] = stored.split(':')
  if (version !== 'v1' || !iv || !tag || !data) throw new Error('bad secret')
  const decipher = crypto.createDecipheriv('aes-256-gcm', secretKey(db), Buffer.from(iv, 'base64'))
  decipher.setAuthTag(Buffer.from(tag, 'base64'))
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8')
}

/* ── 调用记录 ─────────────────────────────────────────────── */

export type AiPurpose = 'brief' | 'ask' | 'test'

export interface AiCallLog {
  id: number
  createdAt: string
  userName: string
  purpose: AiPurpose
  model: string
  inputTokens: number
  outputTokens: number
  durationMs: number
  ok: boolean
  error: string
}

export function writeAiCallLog(db: AppDatabase, entry: {
  purpose: AiPurpose
  model: string
  inputTokens?: number
  outputTokens?: number
  durationMs: number
  ok: boolean
  error?: string
}) {
  const user = requestContextStore.getStore()?.currentUser
  db.prepare(`
    INSERT INTO ai_call_logs (created_at, user_id, user_name, purpose, model, input_tokens, output_tokens, duration_ms, ok, error)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    nowLocal(), currentUserId() ?? 0, user?.displayName || user?.username || '', entry.purpose, entry.model,
    entry.inputTokens ?? 0, entry.outputTokens ?? 0, Math.round(entry.durationMs), entry.ok ? 1 : 0, (entry.error ?? '').slice(0, 300),
  )
}

export function getAiCallLogs(db: AppDatabase, limit = 50): AiCallLog[] {
  return (db.prepare(`
    SELECT id, created_at, user_name, purpose, model, input_tokens, output_tokens, duration_ms, ok, error
    FROM ai_call_logs ORDER BY id DESC LIMIT ?
  `).all(Math.min(200, Math.max(1, limit))) as Array<Record<string, unknown>>).map(row => ({
    id: Number(row.id),
    createdAt: String(row.created_at),
    userName: String(row.user_name ?? ''),
    purpose: String(row.purpose) as AiPurpose,
    model: String(row.model ?? ''),
    inputTokens: Number(row.input_tokens ?? 0),
    outputTokens: Number(row.output_tokens ?? 0),
    durationMs: Number(row.duration_ms ?? 0),
    ok: Number(row.ok) === 1,
    error: String(row.error ?? ''),
  }))
}

export function countAiCallsToday(db: AppDatabase): number {
  const today = nowLocal().slice(0, 10)
  return Number((db.prepare('SELECT COUNT(*) AS n FROM ai_call_logs WHERE created_at >= ?').get(`${today} 00:00:00`) as { n: number }).n)
}
