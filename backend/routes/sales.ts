/** 进销存 · 销售出库单、销售退货、红冲 */
import {
  PERMISSION_KEYS,
  createSalesOrder,
  createSalesReturn,
  deleteSalesOrder,
  dismissTrack,
  getSalesOrder,
  getSalesOrders,
  getSalesStats,
  getTrackPool,
  getWalkInLedger,
  ignoreTrack,
  markSalesOrderPaid,
  postSalesOrder,
  prepareLedgerReturn,
  previewSalesReversal,
  resolvePrice,
  restoreTrack,
  reverseSalesOrder,
  searchSalesGoods,
  searchSalesLedgers,
  updateSalesOrder,
  updateSalesOrderMoreInfo,
  updateSalesReturn,
  voidSalesOrder,
} from '../db'
import { setMutationMetadata } from '../apiContext'
import { readOptionalNumber } from '../http'
import { readSalesOrderFilters } from '../requestFilters'
import type { RouteDef } from '../router'

/** 开销售出库单、销售退货单同一个权限（2026-10-25 用户定，退货以前挂在「审核采购入库」下） */
const OUTBOUND_CREATE = { permission: PERMISSION_KEYS.STOCK_OUTBOUND_CREATE }
const REVERSE = { permission: PERMISSION_KEYS.STOCK_REVERSE }

/**
 * versionCheck: false —— 改造前排在客户端版本校验之前，保留原行为。
 *
 * 草稿级操作（建单、改草稿、作废 / 删除草稿）不动库存，和建草稿一样只要登录；
 * 过账、红冲、退货、补登收款才要业务权限。
 */
export const salesRoutes: RouteDef[] = [
  // 开单时按 (客户, 商品) 取价。客户没指定价位就落到最近成交价，由 resolvePrice 决定
  {
    method: 'GET', path: '/api/sales-orders/resolve-price', auth: 'user', versionCheck: false,
    handler: ({ db, query }) => resolvePrice(
      db,
      readOptionalNumber(query('customerId')) ?? 0,
      readOptionalNumber(query('goodsId')) ?? 0,
    ),
  },
  {
    method: 'GET', path: '/api/sales-orders/stats', auth: 'user', versionCheck: false,
    handler: ({ db, query }) => getSalesStats(db, query('month'), query('warehouseId')),
  },
  {
    method: 'GET', path: '/api/sales-orders/goods', auth: 'user', versionCheck: false,
    handler: ({ db, query }) => searchSalesGoods(
      db,
      query('code'),
      readOptionalNumber(query('customerId')),
      readOptionalNumber(query('warehouseId')),
      {
        brand: query('brand'),
        supplier: query('supplier'),
        spec: query('spec'),
        colorCode: query('colorCode'),
        inStock: query('inStock'),
      },
    ),
  },
  // 送货地址搜索：只回前 N 条，不整表下发
  {
    method: 'GET', path: '/api/sales-orders/ledgers', auth: 'user', versionCheck: false,
    handler: ({ db, query }) => searchSalesLedgers(db, {
      keyword: query('keyword'),
      customerId: readOptionalNumber(query('customerId')),
      ledgerId: readOptionalNumber(query('ledgerId')),
      includeArchived: query('includeArchived') === '1',
      excludeWalkIn: query('excludeWalkIn') === '1',
      limit: readOptionalNumber(query('limit')),
    }),
  },
  /*
   * 调货开单追踪清单（销售单列表页横幅点进去）。看谁都能看；忽略 / 恢复和开单同一个权限——
   * 忽略就等于说「这批不用开单了」
   */
  {
    method: 'GET', path: '/api/sales-orders/track-pool', auth: 'user', versionCheck: false,
    handler: ({ db, query }) => getTrackPool(db, {
      tab: query('tab'),
      warehouseId: query('warehouseId'),
      page: readOptionalNumber(query('page')),
      pageSize: readOptionalNumber(query('pageSize')),
    }),
  },
  {
    method: 'POST', path: '/api/sales-orders/track-pool/:id/ignore', auth: OUTBOUND_CREATE, versionCheck: false,
    handler: ({ db, id, user }) => { ignoreTrack(db, id(), user.id) },
  },
  {
    method: 'POST', path: '/api/sales-orders/track-pool/:id/restore', auth: OUTBOUND_CREATE, versionCheck: false,
    handler: ({ db, id }) => { restoreTrack(db, id()) },
  },
  {
    method: 'POST', path: '/api/sales-orders/track-pool/:id/dismiss', auth: OUTBOUND_CREATE, versionCheck: false,
    handler: ({ db, id }) => { dismissTrack(db, id()) },
  },
  // 系统内置的「散客」地址（首次访问时建档）
  { method: 'GET', path: '/api/sales-orders/walk-in', auth: 'user', versionCheck: false, handler: ({ db }) => getWalkInLedger(db) },
  {
    method: 'GET', path: '/api/sales-orders', auth: 'user', versionCheck: false,
    handler: ({ db, url }) => getSalesOrders(db, readSalesOrderFilters(url)),
  },

  /* ── 销售退货与红冲 ── */
  // 退货按地址开：列出这个地址卖出过、还能退的「编号 × 色号」，附各自的来源原单
  {
    method: 'GET', path: '/api/sales-returns/returnable', auth: 'user', versionCheck: false,
    handler: ({ db, query }) => prepareLedgerReturn(
      db,
      readOptionalNumber(query('ledgerId')) ?? 0,
      query('code'),
      readOptionalNumber(query('warehouseId')),
    ),
  },
  // 开退货单和开出库单同一个权限
  {
    method: 'POST', path: '/api/sales-returns', auth: OUTBOUND_CREATE, versionCheck: false,
    handler: async ({ body, db, user }) => createSalesReturn(db, { ...(await body()), operatorId: user.id }),
  },
  // 改退货草稿（数量、单价、原因、备注）。和建单同一个权限
  {
    method: 'PUT', path: '/api/sales-returns/:id', auth: OUTBOUND_CREATE, versionCheck: false,
    handler: async ({ body, db, id }) => {
      const orderId = id()
      return updateSalesReturn(db, orderId, (await body()) ?? {})
    },
  },
  {
    method: 'GET', path: '/api/sales-orders/:id/reversal-preview', auth: 'user', versionCheck: false,
    handler: ({ db, id }) => previewSalesReversal(db, id()),
  },
  // 红冲影响面最大：整单反转 + 原单永久只读 + 不计入销售统计
  {
    method: 'POST', path: '/api/sales-orders/:id/reverse', auth: REVERSE, versionCheck: false,
    handler: async ({ body, db, id, req, user }) => {
      const orderId = id()
      const result = reverseSalesOrder(db, orderId, (await body()) ?? {}, user.id)
      // 红冲删了收款流水的，通知别的客户端刷新每日流水
      if (result.paymentDates.length) setMutationMetadata(req, { affectedDates: result.paymentDates })
      return result
    },
  },
  { method: 'GET', path: '/api/sales-orders/:id', auth: 'user', versionCheck: false, handler: ({ db, id }) => getSalesOrder(db, id()) },
  {
    method: 'POST', path: '/api/sales-orders', auth: 'user', versionCheck: false,
    handler: async ({ body, db, user }) => createSalesOrder(db, { ...(await body()), operatorId: user.id }),
  },
  // 过账扣库存，要 stock.outbound.create；建单/改草稿不需要
  {
    method: 'POST', path: '/api/sales-orders/:id/post', auth: OUTBOUND_CREATE, versionCheck: false,
    handler: ({ db, id, req, user }) => {
      const result = postSalesOrder(db, id(), user.id)
      // 带付款过账会写每日流水，通知别的客户端刷新那一天
      if (result.order.paidAt) setMutationMetadata(req, { affectedDates: [result.order.paidAt.slice(0, 10)] })
      return result
    },
  },
  /*
   * 已过账的未付款单补登「已付款」：只改收款登记，不动库存、不写欠款。
   * 收款登记直接进财务口径，和过账同一级别：出库单、退货单都要「开销售出库单」。
   */
  {
    method: 'POST', path: '/api/sales-orders/:id/payment', auth: OUTBOUND_CREATE, versionCheck: false,
    handler: async ({ body, db, id, req, user }) => {
      const orderId = id()
      const saved = markSalesOrderPaid(db, orderId, await body(), user.id)
      // 收款流水记在登记当天（paid_at），不是付款日期
      if (saved.paidAt) setMutationMetadata(req, { affectedDates: [saved.paidAt.slice(0, 10)] })
      return saved
    },
  },
  // 只改「更多信息」（业务员、送货）：不动库存和金额，草稿和已过账的单都能改，权限同改草稿
  {
    method: 'PUT', path: '/api/sales-orders/:id/more-info', auth: 'user', versionCheck: false,
    handler: async ({ body, db, id }) => updateSalesOrderMoreInfo(db, id(), (await body()) ?? {}),
  },
  {
    method: 'POST', path: '/api/sales-orders/:id/void', auth: 'user', versionCheck: false,
    handler: ({ db, id, user }) => voidSalesOrder(db, id(), user.id),
  },
  {
    method: 'PUT', path: '/api/sales-orders/:id', auth: 'user', versionCheck: false,
    handler: async ({ body, db, id }) => {
      const orderId = id()
      return updateSalesOrder(db, orderId, await body())
    },
  },
  {
    method: 'DELETE', path: '/api/sales-orders/:id', auth: 'user', versionCheck: false,
    handler: ({ db, id }) => { deleteSalesOrder(db, id()) },
  },
]
