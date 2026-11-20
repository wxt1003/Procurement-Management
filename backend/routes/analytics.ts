/** 数据分析看板（登录后首页）。全部只读；毛利、成本、库存金额在 db 层按「看成本」权限脱敏 */
import {
  PERMISSION_KEYS,
  getAnalyticsOverview,
  getAnalyticsPurchase,
  getAnalyticsSales,
  getAnalyticsStock,
  getAnalyticsYoy,
  getAiCallLogs,
  getAiSettingsView,
  getLk361SalesStatus,
  readDateRange,
  setAiSettings,
  setLk361Cutoff,
} from '../db'
import { readOptionalNumber } from '../http'
import { httpError } from '../apiContext'
import type { RouteAuth, RouteDef } from '../router'
import { askAi, generateAiBrief, getAiBrief, getAiStatus, testAiConnection } from '../ai/analyticsAi'
import { AiError } from '../ai/client'

const PURCHASE_VIEW: RouteAuth = { permission: [PERMISSION_KEYS.PURCHASE_EDIT, PERMISSION_KEYS.PURCHASE_VIEW] }

/** AI 接口的错误（没配置、超时、对方返回 4xx/5xx）原样告诉用户，不当成服务器内部错误 */
async function aiCall<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (error instanceof AiError) throw httpError(502, 'AI_ERROR', error.message)
    throw error
  }
}

export const analyticsRoutes: RouteDef[] = [
  {
    method: 'GET', path: '/api/analytics/overview', auth: 'user',
    handler: ({ db, query }) => getAnalyticsOverview(
      db,
      readDateRange(query('from'), query('to')),
      readDateRange(query('prevFrom'), query('prevTo'), '对比期间'),
      readOptionalNumber(query('warehouseId')),
    ),
  },
  {
    method: 'GET', path: '/api/analytics/sales', auth: 'user',
    handler: ({ db, query }) => getAnalyticsSales(db, readDateRange(query('from'), query('to')), readOptionalNumber(query('warehouseId'))),
  },
  {
    method: 'GET', path: '/api/analytics/purchase', auth: PURCHASE_VIEW,
    handler: ({ db, query }) => getAnalyticsPurchase(
      db,
      readDateRange(query('from'), query('to')),
      readDateRange(query('prevFrom'), query('prevTo'), '对比期间'),
      readOptionalNumber(query('warehouseId')),
    ),
  },
  {
    method: 'GET', path: '/api/analytics/stock', auth: 'user',
    handler: ({ db, query }) => getAnalyticsStock(db, readOptionalNumber(query('warehouseId'))),
  },
  {
    method: 'GET', path: '/api/analytics/yoy', auth: 'user',
    handler: ({ db, query }) => getAnalyticsYoy(db, readOptionalNumber(query('warehouseId'))),
  },
  // lk361 销售汇总的导入状态与停用日。导入本身走命令行（lk361/run-import.mjs sales），晚上跑
  { method: 'GET', path: '/api/analytics/lk361', auth: 'user', handler: ({ db }) => getLk361SalesStatus(db) },
  {
    method: 'PUT', path: '/api/analytics/lk361/cutoff', auth: 'admin',
    handler: async ({ body, db }) => setLk361Cutoff(db, (await body())?.cutoffDate),
  },

  /* ── AI（第二期）：配置只给管理员；简报、问数据所有登录用户可用，毛利在工具里按权限拦 ── */
  { method: 'GET', path: '/api/analytics/ai/status', auth: 'user', handler: ({ db }) => getAiStatus(db) },
  { method: 'GET', path: '/api/analytics/ai/settings', auth: 'admin', handler: ({ db }) => getAiSettingsView(db) },
  { method: 'PUT', path: '/api/analytics/ai/settings', auth: 'admin', handler: async ({ body, db }) => setAiSettings(db, await body()) },
  { method: 'GET', path: '/api/analytics/ai/logs', auth: 'admin', handler: ({ db }) => getAiCallLogs(db) },
  { method: 'POST', path: '/api/analytics/ai/test', auth: 'admin', handler: ({ db }) => aiCall(() => testAiConnection(db)) },
  { method: 'GET', path: '/api/analytics/ai/brief', auth: 'user', handler: ({ db }) => getAiBrief(db) },
  // 生成今天的经营简报（当天已有就直接返回；force = 手动重新生成）。只写简报表和调用记录，不动业务数据
  {
    method: 'POST', path: '/api/analytics/ai/brief', auth: 'user',
    handler: async ({ body, db }) => {
      const data = await body()
      return aiCall(() => generateAiBrief(db, readOptionalNumber(data?.warehouseId == null ? null : String(data.warehouseId)), data?.force === true))
    },
  },
  // 问数据：模型只能调用登记过的指标查询（ai/analyticsAi.ts 的 TOOLS），只读
  {
    method: 'POST', path: '/api/analytics/ai/ask', auth: 'user',
    handler: async ({ body, db }) => {
      const data = await body()
      return aiCall(() => askAi(db, {
        question: data?.question,
        history: data?.history,
        warehouseId: readOptionalNumber(data?.warehouseId == null ? null : String(data.warehouseId)),
      }))
    },
  },
]
