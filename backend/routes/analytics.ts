/** 数据分析看板（登录后首页）。全部只读；毛利、成本、库存金额在 db 层按「看成本」权限脱敏 */
import {
  getAnalyticsOverview,
  getAnalyticsSales,
  getAnalyticsStock,
  getAnalyticsYoy,
  getLk361SalesStatus,
  readDateRange,
  setLk361Cutoff,
} from '../db'
import { readOptionalNumber } from '../http'
import type { RouteDef } from '../router'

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
]
