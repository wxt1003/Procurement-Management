/**
 * 数据分析看板的 AI：经营简报 + 问数据（第二期，原型 analytics-dashboard.html 的「AI 助手」）。
 *
 * 三层设计里的后两层（第一层规则洞察在 db/analytics.ts）：
 * · 经营简报：把汇总指标 + 规则洞察交给模型写成中文。每天按权限级别各一份（cost 含毛利 / basic 不含），
 *   当天这一级别第一个人打开首页时生成（2026-10-12 用户定「每天首次登录后生成」），同一天不重复生成。
 * · 问数据：模型只能调用下面登记的工具（指标查询），不写 SQL；权限在工具里拦——
 *   没有「查看成本」权限、或设置里不允许发毛利时，毛利类工具直接返回「无权限」。
 *
 * 发出去的只有汇总数字；编号规格、毛利、客户名称按设置决定发不发；电话、地址、单据明细永远不发。
 */
import { nowLocal, type AppDatabase } from '../db/core'
import {
  customerSales,
  dailySeries,
  getAnalyticsOverview,
  getAnalyticsStock,
  getAnalyticsYoy,
  getSalesSummary,
  goodsSales,
  readDateRange,
  shiftYear,
  type DateRange,
  type SalesSummary,
} from '../db/analytics'
import { getAiSettings, readApiKey, writeAiCallLog, countAiCallsToday, type AiPurpose, type AiSettings } from '../db/aiSettings'
import { getEffectiveLk361Cutoff } from '../db/lk361Sales'
import { canViewCost, currentUserId } from '../db/permission'
import { shiftIsoDate, todayLocal } from '../db/stock'
import { AiError, callAi, type AiMessage, type AiReply, type AiRequest, type AiTool } from './client'

/* ── 状态与限额 ───────────────────────────────────────────── */

export type AiLevel = 'cost' | 'basic'

export interface AiStatus {
  enabled: boolean
  /** 启用了且填了 Key（Ollama 这类本地接口可以不填 Key） */
  ready: boolean
  level: AiLevel
  model: string
  usedToday: number
  dailyLimit: number
  allowCost: boolean
}

function levelOf(db: AppDatabase, settings: AiSettings): AiLevel {
  return settings.allowCost && canViewCost(db) ? 'cost' : 'basic'
}

function isReady(settings: AiSettings, apiKey: string) {
  return settings.enabled && (Boolean(apiKey) || settings.provider === 'openai' && /\/\/(127\.0\.0\.1|localhost)[:/]/.test(settings.baseUrl))
}

export function getAiStatus(db: AppDatabase): AiStatus {
  const settings = getAiSettings(db)
  return {
    enabled: settings.enabled,
    ready: isReady(settings, readApiKey(db)),
    level: levelOf(db, settings),
    model: settings.model,
    usedToday: countAiCallsToday(db),
    dailyLimit: settings.dailyLimit,
    allowCost: settings.allowCost,
  }
}

function readyConfig(db: AppDatabase) {
  const settings = getAiSettings(db)
  const apiKey = readApiKey(db)
  if (!settings.enabled) throw new AiError('AI 没有启用（参数设置 → 系统配置 → AI 接口）')
  if (!isReady(settings, apiKey)) throw new AiError('还没有填 API Key（参数设置 → 系统配置 → AI 接口）')
  if (countAiCallsToday(db) >= settings.dailyLimit) throw new AiError(`今天的 AI 调用已达上限（${settings.dailyLimit} 次），明天再试，或请管理员调高上限`)
  return { settings, apiKey }
}

/** 调一次模型并记调用记录（成功失败都记，不记内容） */
async function runAi(db: AppDatabase, purpose: AiPurpose, settings: AiSettings, apiKey: string, request: AiRequest): Promise<AiReply> {
  const started = Date.now()
  try {
    const reply = await callAi(settings, apiKey, request)
    writeAiCallLog(db, { purpose, model: settings.model, inputTokens: reply.inputTokens, outputTokens: reply.outputTokens, durationMs: Date.now() - started, ok: true })
    return reply
  } catch (error) {
    writeAiCallLog(db, { purpose, model: settings.model, durationMs: Date.now() - started, ok: false, error: (error as Error).message })
    throw error
  }
}

/* ── 测试连接 ─────────────────────────────────────────────── */

export async function testAiConnection(db: AppDatabase) {
  const settings = getAiSettings(db)
  const apiKey = readApiKey(db)
  if (!isReady({ ...settings, enabled: true }, apiKey)) throw new AiError('还没有填 API Key')
  const started = Date.now()
  const reply = await runAi(db, 'test', settings, apiKey, {
    system: '你是连通性测试。',
    messages: [{ role: 'user', text: '只回复两个字：好的' }],
    maxTokens: 20,
  })
  return { ok: true, reply: reply.text.trim().slice(0, 50), durationMs: Date.now() - started, model: settings.model }
}

/* ── 数字格式（发给模型的都是元，保留两位以内） ─────────── */

const yuan = (cents: number) => Math.round(cents) / 100
const pct = (rate: number | null) => (rate === null ? null : Math.round(rate * 1000) / 10)

function summaryForAi(summary: SalesSummary, withCost: boolean) {
  return {
    净销售额: yuan(summary.netCents),
    出库单数: summary.orders,
    客单价: yuan(summary.avgOrderCents),
    退货率百分比: pct(summary.returnRate),
    ...(withCost ? { 毛利: summary.profitCents === null ? null : yuan(summary.profitCents), 毛利率百分比: pct(summary.marginRate) } : {}),
  }
}

/* ── 经营简报 ─────────────────────────────────────────────── */

export interface AiBriefContent {
  lead: string
  focus: string[]
  actions: string[]
}

export interface AiBrief {
  date: string
  level: AiLevel
  content: AiBriefContent
  payload: unknown
  model: string
  inputTokens: number
  outputTokens: number
  createdAt: string
}

export interface AiBriefState {
  status: AiStatus
  brief: AiBrief | null
}

function readBrief(db: AppDatabase, date: string, level: AiLevel): AiBrief | null {
  const row = db.prepare('SELECT * FROM ai_briefs WHERE date = ? AND level = ?').get(date, level) as Record<string, unknown> | undefined
  if (!row) return null
  return {
    date: String(row.date),
    level: row.level as AiLevel,
    content: JSON.parse(String(row.content)),
    payload: JSON.parse(String(row.payload)),
    model: String(row.model ?? ''),
    inputTokens: Number(row.input_tokens ?? 0),
    outputTokens: Number(row.output_tokens ?? 0),
    createdAt: String(row.created_at),
  }
}

export function getAiBrief(db: AppDatabase): AiBriefState {
  const status = getAiStatus(db)
  return { status, brief: readBrief(db, todayLocal(), status.level) }
}

/** 发给模型的数据。界面上「发送给模型的数据」展示的就是它 */
export function buildBriefPayload(db: AppDatabase, warehouseId: number | undefined, level: AiLevel, settings: AiSettings) {
  const withCost = level === 'cost'
  const today = todayLocal()
  const week: DateRange = { from: shiftIsoDate(today, -6), to: today }
  const prevWeek: DateRange = { from: shiftIsoDate(today, -13), to: shiftIsoDate(today, -7) }
  const month: DateRange = { from: `${today.slice(0, 7)}-01`, to: today }
  const d30: DateRange = { from: shiftIsoDate(today, -29), to: today }
  const prev30: DateRange = { from: shiftIsoDate(today, -59), to: shiftIsoDate(today, -30) }
  const lastYear = (range: DateRange): DateRange => ({ from: shiftYear(range.from, -1), to: shiftYear(range.to, -1) })
  const summary = (range: DateRange) => summaryForAi(getSalesSummary(db, range, warehouseId), withCost)

  const overview = getAnalyticsOverview(db, d30, prev30, warehouseId, { customerNames: settings.allowCustomerNames })
  const stock = getAnalyticsStock(db, warehouseId)
  const insights = overview.insights
    .filter(item => withCost || item.kind !== 'margin')
    .filter(item => settings.allowGoodsCodes || (item.kind !== 'goods-up' && item.kind !== 'goods-down'))
    .map(item => {
      // 不允许发编号时，缺货只给个数；不含毛利的级别，呆滞不带占用金额
      if (!settings.allowGoodsCodes && item.kind === 'low-cover') return item.title
      if (!withCost && item.kind === 'stale') return `${item.title}。${item.detail.replace(/，占用 ¥\d+/, '')}`
      return `${item.title}。${item.detail}`
    })
  const top = goodsSales(db, d30, warehouseId, getEffectiveLk361Cutoff(db), false).slice(0, 5)

  return {
    今天: today,
    说明: '金额单位：元。净销售额 = 出库 − 退货，含单据费用（运费等）；毛利只算货款。同比取去年同一日历日。',
    近7天: { 期间: `${week.from} ~ ${week.to}`, 本期: summary(week), 上7天: summary(prevWeek), 去年同期: summary(lastYear(week)) },
    本月至今: { 期间: `${month.from} ~ ${month.to}`, 本期: summary(month), 去年同期: summary(lastYear(month)) },
    近30天: { 期间: `${d30.from} ~ ${d30.to}`, 本期: summary(d30), 上30天: summary(prev30), 去年同期: summary(lastYear(d30)) },
    近30天畅销: settings.allowGoodsCodes
      ? top.map(row => ({ 编号: row.code, 规格: row.spec, 销售额: yuan(row.netCents), 数量: row.qty }))
      : '（设置里不允许发送编号）',
    库存: {
      结存数量: stock.totalQty,
      周转天数: stock.turnoverDays,
      可售不足7天的色号数: stock.lowCover.length,
      呆滞色号数: stock.stale.enabled ? stock.stale.rows.length : null,
      ...(withCost && stock.valueCents !== null ? { 库存金额: yuan(stock.valueCents) } : {}),
    },
    规则洞察: insights,
  }
}

const BRIEF_SYSTEM = [
  '你是一家瓷砖建材门店的经营助手，给老板写今天的经营简报。',
  '只能使用用户给出的数据里的数字，不要编造、不要推算数据里没有的数。',
  '中文，口语化，简短直接，像店长跟老板汇报。',
  '只输出一个 JSON 对象，不要输出 JSON 以外的任何文字：',
  '{"lead":"一句话结论，不超过 60 字","focus":["值得关注的点，最多 3 条，每条不超过 50 字"],"actions":["今天可以做的事，最多 3 条，每条不超过 40 字"]}',
].join('\n')

export function parseBriefContent(text: string): AiBriefContent {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start >= 0 && end > start) {
    try {
      const data = JSON.parse(text.slice(start, end + 1))
      const list = (value: unknown) => (Array.isArray(value) ? value.map(item => String(item)).filter(Boolean).slice(0, 5) : [])
      if (typeof data?.lead === 'string') return { lead: data.lead.trim(), focus: list(data.focus), actions: list(data.actions) }
    } catch { /* 落到下面按纯文本处理 */ }
  }
  return { lead: text.trim().slice(0, 300), focus: [], actions: [] }
}

const generating = new Map<string, Promise<AiBrief>>()

/** 生成今天的简报：已经有了就直接返回（force 除外）；同一级别同时只生成一份 */
export async function generateAiBrief(db: AppDatabase, warehouseId: number | undefined, force = false): Promise<AiBrief> {
  const settings = getAiSettings(db)
  const level = levelOf(db, settings)
  const date = todayLocal()
  if (!force) {
    const existing = readBrief(db, date, level)
    if (existing) return existing
  }
  const key = `${db.name}|${date}|${level}`
  const running = generating.get(key)
  if (running) return running
  const task = (async () => {
    const { apiKey } = readyConfig(db)
    const payload = buildBriefPayload(db, warehouseId, level, settings)
    const reply = await runAi(db, 'brief', settings, apiKey, {
      system: BRIEF_SYSTEM,
      messages: [{ role: 'user', text: `今天的汇总数据如下（JSON）：\n${JSON.stringify(payload)}` }],
      maxTokens: 800,
    })
    const content = parseBriefContent(reply.text)
    if (!content.lead) throw new AiError('AI 没有返回简报内容')
    const createdAt = nowLocal()
    db.prepare(`
      INSERT INTO ai_briefs (date, level, content, payload, model, input_tokens, output_tokens, created_at, user_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(date, level) DO UPDATE SET content = excluded.content, payload = excluded.payload, model = excluded.model,
        input_tokens = excluded.input_tokens, output_tokens = excluded.output_tokens, created_at = excluded.created_at, user_id = excluded.user_id
    `).run(date, level, JSON.stringify(content), JSON.stringify(payload), settings.model, reply.inputTokens, reply.outputTokens, createdAt, currentUserId() ?? 0)
    return readBrief(db, date, level) as AiBrief
  })()
  generating.set(key, task)
  try {
    return await task
  } finally {
    generating.delete(key)
  }
}

/* ── 问数据：工具 ─────────────────────────────────────────── */

interface ToolContext {
  db: AppDatabase
  warehouseId: number | undefined
  withCost: boolean
  settings: AiSettings
}

interface ToolDef extends AiTool {
  /** 界面上显示的中文名 */
  label: string
  run: (args: Record<string, unknown>, ctx: ToolContext) => unknown
}

class ToolRefusal extends Error {}

const DATE_RANGE_PARAMS = {
  from: { type: 'string', description: '开始日期 YYYY-MM-DD（含）' },
  to: { type: 'string', description: '结束日期 YYYY-MM-DD（含）' },
}

function rangeArg(args: Record<string, unknown>): DateRange {
  const today = todayLocal()
  if (!args.from && !args.to) return { from: shiftIsoDate(today, -29), to: today }
  return readDateRange(args.from ?? args.to, args.to ?? today)
}

function limitArg(value: unknown, fallback = 10, max = 20) {
  const n = Number(value)
  return Number.isInteger(n) && n > 0 ? Math.min(n, max) : fallback
}

function requireCost(ctx: ToolContext) {
  if (!ctx.withCost) throw new ToolRefusal('无权限：毛利、成本需要「查看成本」权限，且设置里允许发送毛利')
}

function requireCodes(ctx: ToolContext) {
  if (!ctx.settings.allowGoodsCodes) throw new ToolRefusal('设置里不允许发送商品编号，这个问题答不了')
}

const TOOLS: ToolDef[] = [
  {
    name: 'sales_summary',
    label: '销售汇总',
    description: '某段日期的净销售额、出库单数、客单价、退货率（有权限时含毛利），同时给出去年同一日历日的同期数。',
    parameters: { type: 'object', properties: DATE_RANGE_PARAMS, required: ['from', 'to'] },
    run: (args, ctx) => {
      const range = rangeArg(args)
      const lastYear = { from: shiftYear(range.from, -1), to: shiftYear(range.to, -1) }
      return {
        期间: `${range.from} ~ ${range.to}`,
        本期: summaryForAi(getSalesSummary(ctx.db, range, ctx.warehouseId), ctx.withCost),
        去年同期: summaryForAi(getSalesSummary(ctx.db, lastYear, ctx.warehouseId), ctx.withCost),
      }
    },
  },
  {
    name: 'sales_trend',
    label: '销售走势',
    description: '按日 / 周 / 月汇总的净销售额走势（有权限时含毛利率），最多 60 段。',
    parameters: {
      type: 'object',
      properties: { ...DATE_RANGE_PARAMS, granularity: { type: 'string', enum: ['day', 'week', 'month'], description: '汇总粒度' } },
      required: ['from', 'to'],
    },
    run: (args, ctx) => {
      const range = rangeArg(args)
      const granularity = args.granularity === 'week' || args.granularity === 'month' ? args.granularity : 'day'
      const points = dailySeries(ctx.db, range, ctx.warehouseId, getEffectiveLk361Cutoff(ctx.db), ctx.withCost)
      const buckets = new Map<string, { net: number; profit: number; costed: number }>()
      for (const point of points) {
        const key = granularity === 'month' ? point.date.slice(0, 7)
          : granularity === 'week' ? shiftIsoDate(point.date, -((new Date(`${point.date}T00:00:00Z`).getUTCDay() + 6) % 7)) : point.date
        const bucket = buckets.get(key) ?? { net: 0, profit: 0, costed: 0 }
        bucket.net += point.netCents
        bucket.profit += point.profitCents ?? 0
        bucket.costed += point.costedCents ?? 0
        buckets.set(key, bucket)
      }
      return [...buckets.entries()].slice(-60).map(([key, bucket]) => ({
        [granularity === 'month' ? '月份' : granularity === 'week' ? '周一' : '日期']: key,
        净销售额: yuan(bucket.net),
        ...(ctx.withCost ? { 毛利率百分比: bucket.costed ? pct(bucket.profit / bucket.costed) : null } : {}),
      }))
    },
  },
  {
    name: 'top_goods',
    label: '编号排行',
    description: '按编号（含规格）排行：按销售额、数量或毛利率排序，可升序（找最差的）。',
    parameters: {
      type: 'object',
      properties: {
        ...DATE_RANGE_PARAMS,
        order_by: { type: 'string', enum: ['amount', 'qty', 'margin'], description: 'amount=销售额 qty=数量 margin=毛利率（需要权限）' },
        ascending: { type: 'boolean', description: 'true 从低到高' },
        min_amount: { type: 'number', description: '只看销售额不少于这么多元的编号，排毛利率时建议 2000 以上' },
        limit: { type: 'integer', description: '条数，最多 20' },
      },
      required: ['from', 'to'],
    },
    run: (args, ctx) => {
      requireCodes(ctx)
      const orderBy = args.order_by === 'qty' || args.order_by === 'margin' ? args.order_by : 'amount'
      if (orderBy === 'margin') requireCost(ctx)
      const minCents = Math.max(0, Number(args.min_amount ?? 0) * 100)
      const rows = goodsSales(ctx.db, rangeArg(args), ctx.warehouseId, getEffectiveLk361Cutoff(ctx.db), ctx.withCost)
        .filter(row => row.netCents >= minCents && (orderBy !== 'margin' || row.marginRate !== null))
      const key = (row: typeof rows[number]) => (orderBy === 'qty' ? row.qty : orderBy === 'margin' ? row.marginRate ?? 0 : row.netCents)
      rows.sort((a, b) => (args.ascending === true ? key(a) - key(b) : key(b) - key(a)))
      return rows.slice(0, limitArg(args.limit)).map(row => ({
        编号: row.code, 规格: row.spec, 销售额: yuan(row.netCents), 数量: row.qty,
        ...(ctx.withCost ? { 毛利率百分比: pct(row.marginRate) } : {}),
      }))
    },
  },
  {
    name: 'spec_breakdown',
    label: '规格结构',
    description: '各规格的净销售额（货款）和占比。',
    parameters: { type: 'object', properties: DATE_RANGE_PARAMS, required: ['from', 'to'] },
    run: (args, ctx) => {
      const map = new Map<string, number>()
      for (const row of goodsSales(ctx.db, rangeArg(args), ctx.warehouseId, getEffectiveLk361Cutoff(ctx.db), false)) {
        const spec = row.spec || '未填规格'
        map.set(spec, (map.get(spec) ?? 0) + row.netCents)
      }
      const total = [...map.values()].reduce((sum, value) => sum + value, 0)
      return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15)
        .map(([spec, cents]) => ({ 规格: spec, 销售额: yuan(cents), 占比百分比: total ? pct(cents / total) : null }))
    },
  },
  {
    name: 'customers',
    label: '客户排行',
    description: '客户排行（只有新系统上线后的数据）。filter=sleeping 只看沉睡客户（累计 6 单以上、近 30 天没下单）。',
    parameters: {
      type: 'object',
      properties: {
        ...DATE_RANGE_PARAMS,
        filter: { type: 'string', enum: ['all', 'sleeping'] },
        customer_type: { type: 'string', enum: ['COMPANY', 'RETAIL', 'INDIVIDUAL'], description: '公司 / 零售 / 个人客户' },
        limit: { type: 'integer', description: '条数，最多 20' },
      },
    },
    run: (args, ctx) => {
      const { customers, since } = customerSales(ctx.db, rangeArg(args), ctx.warehouseId, getEffectiveLk361Cutoff(ctx.db), ctx.withCost)
      const rows = customers
        .filter(row => args.filter !== 'sleeping' || row.sleeping)
        .filter(row => !args.customer_type || row.type === args.customer_type)
        .slice(0, limitArg(args.limit))
      return {
        说明: since ? `客户数据从 ${since} 起（之前的旧系统没有客户数据）` : '',
        客户: rows.map(row => ({
          客户: ctx.settings.allowCustomerNames ? row.name : `客户 #${row.id}`,
          类型: { COMPANY: '公司', RETAIL: '零售', INDIVIDUAL: '个人' }[row.type] ?? row.type,
          单数: row.orders, 净销售额: yuan(row.netCents), 最近下单: row.lastDate, 累计单数: row.totalOrders, 沉睡: row.sleeping,
          ...(ctx.withCost ? { 毛利率百分比: pct(row.marginRate) } : {}),
        })),
      }
    },
  },
  {
    name: 'stock_summary',
    label: '库存概况',
    description: '当前结存数量、编号数、周转天数、缺货风险和呆滞的个数（有权限时含库存金额）。',
    parameters: { type: 'object', properties: {} },
    run: (_args, ctx) => {
      const stock = getAnalyticsStock(ctx.db, ctx.warehouseId)
      return {
        结存数量: stock.totalQty, 编号数: stock.goodsCount, 色号数: stock.cellCount, 周转天数: stock.turnoverDays,
        可售不足7天的色号数: stock.lowCover.length,
        呆滞: stock.stale.enabled ? { 天数阈值: stock.stale.days, 色号数: stock.stale.rows.length } : '呆滞规则已关闭',
        库龄按编号: stock.age.map(item => ({ 段: item.label, 编号数: item.goods })),
        ...(ctx.withCost && stock.valueCents !== null ? { 库存金额: yuan(stock.valueCents) } : {}),
      }
    },
  },
  {
    name: 'stock_low_cover',
    label: '缺货风险',
    description: '按近 30 天走量，可售不足 7 天的色号。',
    parameters: { type: 'object', properties: { limit: { type: 'integer', description: '条数，最多 20' } } },
    run: (args, ctx) => {
      requireCodes(ctx)
      return getAnalyticsStock(ctx.db, ctx.warehouseId).lowCover.slice(0, limitArg(args.limit)).map(row => ({
        编号: row.code, 规格: row.spec, 色号: row.colorCode, 结存: row.qty, 日均出库: row.dailyOut, 可售天数: Math.round(row.coverDays * 10) / 10,
      }))
    },
  },
  {
    name: 'stock_stale',
    label: '呆滞库存',
    description: '超过呆滞天数没出库的色号（库存预警规则），可按结存过滤。',
    parameters: {
      type: 'object',
      properties: { min_qty: { type: 'number', description: '只看结存大于这个数的' }, limit: { type: 'integer', description: '条数，最多 20' } },
    },
    run: (args, ctx) => {
      requireCodes(ctx)
      const stock = getAnalyticsStock(ctx.db, ctx.warehouseId)
      if (!stock.stale.enabled) return '库存预警里关掉了呆滞规则'
      const minQty = Number(args.min_qty ?? 0) || 0
      return stock.stale.rows.filter(row => row.qty > minQty).slice(0, limitArg(args.limit)).map(row => ({
        编号: row.code, 规格: row.spec, 色号: row.colorCode, 结存: row.qty, 没出库天数: row.idleDays,
        ...(ctx.withCost ? { 占用金额: row.valueCents === null ? null : yuan(row.valueCents) } : {}),
      }))
    },
  },
  {
    name: 'yearly_compare',
    label: '往年同期',
    description: '每年 1 月 1 日至今天同一月日的净销售额、单数（有权限时含毛利率），以及每月净销售额。',
    parameters: { type: 'object', properties: {} },
    run: (_args, ctx) => getAnalyticsYoy(ctx.db, ctx.warehouseId).years.map(item => ({
      年份: item.year,
      ...(item.since ? { 数据起始: item.since } : {}),
      同期: summaryForAi(item.ytd, ctx.withCost),
      全年净销售额: item.full ? yuan(item.full.netCents) : '进行中',
      每月净销售额: item.monthlyNetCents.map(value => (value === null ? null : yuan(value))),
    })),
  },
]

function toolsFor(ctx: ToolContext): ToolDef[] {
  // 不允许发编号时，必须带编号的工具干脆不给模型看见
  return TOOLS.filter(tool => ctx.settings.allowGoodsCodes || !['top_goods', 'stock_low_cover', 'stock_stale'].includes(tool.name))
}

/* ── 问数据：对话 ─────────────────────────────────────────── */

export interface AskHistoryItem {
  role: 'user' | 'assistant'
  text: string
}

export interface AskToolCall {
  name: string
  label: string
  args: Record<string, unknown>
  ok: boolean
  error: string
}

export interface AskResult {
  answer: string
  toolCalls: AskToolCall[]
  inputTokens: number
  outputTokens: number
}

const MAX_ROUNDS = 5

function askSystem(level: AiLevel, today: string) {
  const d = (days: number) => shiftIsoDate(today, days)
  return [
    '你是一家瓷砖建材门店的数据助手，回答老板和店员关于销售、库存的问题。',
    `今天是 ${today}。近 7 天 = ${d(-6)} ~ ${today}；近 30 天 = ${d(-29)} ~ ${today}；本月 = ${today.slice(0, 7)}-01 ~ ${today}。`,
    '规则：',
    '1. 数字必须先调用工具查出来，绝不编造；工具返回「无权限」或报错时，如实告诉用户原因。',
    '2. 金额单位是元；净销售额含单据费用，毛利只算货款；同比取去年同一日历日。',
    '3. 回答用中文，简短直接，先给结论再给关键数字；列点用「·」开头，不要用 Markdown 表格和标题。',
    '4. 超出销售、库存数据范围的问题（欠款、进货、天气等），说明现在还查不了。',
    level === 'cost' ? '当前用户可以查看毛利和成本。' : '当前用户不能查看毛利和成本，不要提供或推算毛利、成本、进价。',
  ].join('\n')
}

export async function askAi(db: AppDatabase, input: { question?: unknown; history?: unknown; warehouseId?: number }): Promise<AskResult> {
  const question = String(input.question ?? '').trim()
  if (!question) throw new AiError('请输入问题')
  if (question.length > 500) throw new AiError('问题太长了，请精简到 500 字以内')
  const { settings, apiKey } = readyConfig(db)
  const level = levelOf(db, settings)
  const ctx: ToolContext = { db, warehouseId: input.warehouseId, withCost: level === 'cost', settings }
  const tools = toolsFor(ctx)

  const history = (Array.isArray(input.history) ? input.history : [])
    .filter((item: any) => (item?.role === 'user' || item?.role === 'assistant') && typeof item?.text === 'string' && item.text.trim())
    .slice(-6)
    .map((item: any): AiMessage => (item.role === 'user' ? { role: 'user', text: item.text.slice(0, 1000) } : { role: 'assistant', text: item.text.slice(0, 2000) }))
  const messages: AiMessage[] = [...history, { role: 'user', text: question }]
  const toolCalls: AskToolCall[] = []
  let inputTokens = 0
  let outputTokens = 0
  const started = Date.now()

  try {
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      const lastRound = round === MAX_ROUNDS - 1
      const reply = await callAi(settings, apiKey, {
        system: askSystem(level, todayLocal()),
        messages,
        tools: lastRound ? undefined : tools,
        maxTokens: 1200,
      })
      inputTokens += reply.inputTokens
      outputTokens += reply.outputTokens
      if (!reply.toolCalls.length) {
        writeAiCallLog(db, { purpose: 'ask', model: settings.model, inputTokens, outputTokens, durationMs: Date.now() - started, ok: true })
        return { answer: reply.text.trim() || '没有查到结果。', toolCalls, inputTokens, outputTokens }
      }
      messages.push({ role: 'assistant', text: reply.text, toolCalls: reply.toolCalls })
      const results = reply.toolCalls.map(call => {
        const tool = tools.find(item => item.name === call.name)
        try {
          if (!tool) throw new ToolRefusal(`没有这个工具：${call.name}`)
          const output = tool.run(call.args, ctx)
          toolCalls.push({ name: call.name, label: tool.label, args: call.args, ok: true, error: '' })
          return { id: call.id, name: call.name, content: JSON.stringify(output) }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          toolCalls.push({ name: call.name, label: tool?.label ?? call.name, args: call.args, ok: false, error: message })
          return { id: call.id, name: call.name, content: JSON.stringify({ 错误: message }) }
        }
      })
      messages.push({ role: 'tool', results })
    }
    throw new AiError('查询步骤太多，没能得出结论，换个问法试试')
  } catch (error) {
    writeAiCallLog(db, { purpose: 'ask', model: settings.model, inputTokens, outputTokens, durationMs: Date.now() - started, ok: false, error: (error as Error).message })
    throw error
  }
}
