/** 老系统（lk361）单据查询：全部只读，任何登录用户可查；进货单和成本在 db 层按「看成本」权限裁掉 */
import {
  countLegacyMatches,
  getLegacyBill,
  getLegacyGoodsPrices,
  getLegacyStatus,
  legacyGoodsForNew,
  listLegacyBills,
  searchLegacyGoods,
} from '../db/lk361History'
import type { RouteDef } from '../router'

const matchOf = (query: (name: string) => string | null) => ({
  phone: query('phone') ?? '',
  addr: query('addr') ?? '',
  cust: query('cust') ?? '',
})

export const legacyRoutes: RouteDef[] = [
  { method: 'GET', path: '/api/legacy/status', auth: 'user', handler: ({ context }) => getLegacyStatus(context.dbPath) },
  {
    method: 'GET', path: '/api/legacy/bills', auth: 'user',
    handler: ({ db, context, query }) => listLegacyBills(db, context.dbPath, {
      ...matchOf(query),
      segment: query('segment') ?? '',
      from: query('from') ?? '',
      to: query('to') ?? '',
      showRed: query('showRed') === '1',
      search: query('search') ?? '',
      page: Number(query('page')) || 1,
      pageSize: Number(query('pageSize')) || 50,
    }),
  },
  // 开单页按钮上的张数；门店没有老系统数据时 count 为 null，按钮不显示
  {
    method: 'GET', path: '/api/legacy/match-count', auth: 'user',
    handler: ({ db, context, query }) => ({ count: countLegacyMatches(db, context.dbPath, matchOf(query)) }),
  },
  { method: 'GET', path: '/api/legacy/bills/:id', auth: 'user', handler: ({ db, context, id }) => getLegacyBill(db, context.dbPath, id()) },
  {
    method: 'GET', path: '/api/legacy/goods', auth: 'user',
    handler: ({ db, context, query }) => {
      const goodsIds = String(query('goodsIds') ?? '').split(',').map(Number).filter(Boolean)
      if (goodsIds.length) return legacyGoodsForNew(db, context.dbPath, goodsIds)
      return searchLegacyGoods(context.dbPath, query('search') ?? '')
    },
  },
  {
    method: 'GET', path: '/api/legacy/goods/:legacyGoodsId/prices', auth: 'user',
    handler: ({ db, context, query, id }) => getLegacyGoodsPrices(db, context.dbPath, id('legacyGoodsId'), matchOf(query)),
  },
]
