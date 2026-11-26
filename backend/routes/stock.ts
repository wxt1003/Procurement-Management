/** 进销存 · 库存、采购入库审核、采购退货、盘点单、价位 */
import {
  PERMISSION_KEYS,
  approveInbound,
  createFreightAllocation,
  deleteFreightAllocation,
  getFreightAllocation,
  getFreightAllocations,
  updateFreightAllocationNote,
  createPriceTier,
  createPurchaseReturn,
  createStockCountOrder,
  deletePriceTier,
  deleteStockCountOrder,
  getGoodsPrices,
  getInboundOrder,
  getInboundOrders,
  getNextStockCountNo,
  getPendingInbound,
  getPendingInboundStats,
  getPriceTiers,
  getStockAlertRules,
  getStockAlerts,
  getStockBalances,
  getStockCountOrder,
  getStockCountOrders,
  getStockLocationMovements,
  getStockMovements,
  getStockNegativePolicy,
  getStockStats,
  getStockSummaryReport,
  postStockCountOrder,
  preparePurchaseReturn,
  previewInboundReversal,
  previewStockCountImport,
  reverseInboundOrder,
  reverseStockCountOrder,
  setBatchDisabled,
  deleteRegisteredBatch,
  getNewBatchDefaults,
  registerBatch,
  updateRegisteredBatch,
  setGoodsPrices,
  setStockAlertRules,
  setStockNegativePolicy,
  moveBatchLocation,
  updatePriceTier,
  updateStockCountOrder,
  voidStockCountOrder,
} from '../db'
import { readOptionalNumber } from '../http'
import {
  readStockBalanceFilters,
  readStockCountFilters,
  readStockInboundFilters,
  readStockMovementFilters,
} from '../requestFilters'
import type { RouteDef } from '../router'

const INBOUND_APPROVE = { permission: PERMISSION_KEYS.STOCK_INBOUND_APPROVE }
/** 给现有编号登记新色号（库存 0）：和手工增减库存同一个「库存调整」权限（2026-10-25 用户定） */
const STOCK_ADJUST = { permission: PERMISSION_KEYS.STOCK_ADJUST }
const COUNT_APPROVE = { permission: PERMISSION_KEYS.STOCK_COUNT_APPROVE }
const OUTBOUND_CREATE = { permission: PERMISSION_KEYS.STOCK_OUTBOUND_CREATE }
const REVERSE = { permission: PERMISSION_KEYS.STOCK_REVERSE }

/**
 * versionCheck: false —— 这些接口改造前排在客户端版本校验之前，写请求不校验
 * X-Client-Version / X-Database-Generation。保留原行为；要统一校验时删掉这个标记即可。
 */
export const stockRoutes: RouteDef[] = [
  /* ── 库存 ── */
  {
    method: 'GET', path: '/api/stock/stats', auth: 'user', versionCheck: false,
    handler: ({ db, query }) => getStockStats(db, readOptionalNumber(query('warehouseId'))),
  },
  {
    method: 'GET', path: '/api/stock/balances', auth: 'user', versionCheck: false,
    handler: ({ db, url }) => getStockBalances(db, readStockBalanceFilters(url)),
  },
  // 台账上挪库位（货挪了地方）：把某一处的数量（全部或部分）挪到另一处，不动结存总数。
  // 目标库位已有这批货时返回 409 LOCATION_MERGE_REQUIRED，前端问过用户再带 merge: true 重发。
  // 谁能在入库时定库位，谁就能改
  {
    method: 'PUT', path: '/api/stock/batch-location', auth: INBOUND_APPROVE, versionCheck: false,
    handler: async ({ body, db, user }) => {
      const data = await body()
      return moveBatchLocation(db, {
        operatorId: user.id,
        goodsId: data?.goodsId,
        colorCode: data?.colorCode,
        warehouseId: data?.warehouseId,
        from: data?.from,
        to: data?.to,
        qty: data?.qty,
        merge: data?.merge,
      })
    },
  },
  // 台账上禁用 / 启用批次（这批不会再到货）。只拦入库，所以和改库位一样归「审核采购入库」
  {
    method: 'PUT', path: '/api/stock/batch-disabled', auth: INBOUND_APPROVE, versionCheck: false,
    handler: async ({ body, db, user }) => {
      const data = await body()
      return setBatchDisabled(db, data?.goodsId, data?.colorCode, data?.warehouseId, data?.disabled, user.id)
    },
  },
  /* 登记新色号（2026-10-25）：给现有编号先建一个库存为 0 的色号，入库、开单、退货、盘点都能选到。
     没有任何进出时能改库位、参考进价，能删；参考进价按「看成本」权限在 db 层脱敏 */
  {
    method: 'GET', path: '/api/stock/new-batch-defaults', auth: STOCK_ADJUST, versionCheck: false,
    handler: ({ db, query }) => getNewBatchDefaults(db, { goodsId: query('goodsId'), warehouseId: query('warehouseId') }),
  },
  {
    method: 'POST', path: '/api/stock/registered-batches', auth: STOCK_ADJUST, versionCheck: false,
    handler: async ({ body, db, user }) => registerBatch(db, (await body()) ?? {}, user.id),
  },
  {
    method: 'PUT', path: '/api/stock/registered-batches', auth: STOCK_ADJUST, versionCheck: false,
    handler: async ({ body, db }) => updateRegisteredBatch(db, (await body()) ?? {}),
  },
  {
    method: 'POST', path: '/api/stock/registered-batches/delete', auth: STOCK_ADJUST, versionCheck: false,
    handler: async ({ body, db }) => deleteRegisteredBatch(db, (await body()) ?? {}),
  },
  // 进销存汇总表（M6）。毛利、盘盈亏金额按「看成本」权限在 db 层脱敏
  {
    method: 'GET', path: '/api/stock/report/summary', auth: 'user', versionCheck: false,
    handler: ({ db, query }) => getStockSummaryReport(db, {
      dateFrom: query('dateFrom') || undefined,
      dateTo: query('dateTo') || undefined,
      groupBy: query('groupBy') || undefined,
      warehouseId: readOptionalNumber(query('warehouseId')),
      search: query('search') || undefined,
      hideIdle: query('hideIdle') ?? undefined,
      page: query('page'),
      pageSize: query('pageSize'),
    }),
  },
  {
    method: 'GET', path: '/api/stock/movements', auth: 'user', versionCheck: false,
    handler: ({ db, url }) => getStockMovements(db, readStockMovementFilters(url)),
  },
  // 按库位的流水（出入库流水页）：一笔流水按库位拆行，结存按 编号 × 色号 × 库位 累计，分页
  {
    method: 'GET', path: '/api/stock/location-movements', auth: 'user', versionCheck: false,
    handler: ({ db, url }) => getStockLocationMovements(db, readStockMovementFilters(url)),
  },
  // 负库存策略：全局生效，不按客户区分。读给所有登录用户（开单界面要据此决定拦还是提示），写只给管理员
  {
    method: 'GET', path: '/api/stock/settings/negative-policy', auth: 'user', versionCheck: false,
    handler: ({ db }) => getStockNegativePolicy(db),
  },
  {
    method: 'PUT', path: '/api/stock/settings/negative-policy', auth: 'admin', versionCheck: false,
    handler: async ({ body, db }) => setStockNegativePolicy(db, (await body())?.policy),
  },
  // 库存预警页签（M6）：负库存 / 呆滞 / DF 混池 / 低库存 + 规则，一次取齐。呆滞占用资金按看成本权限脱敏
  {
    method: 'GET', path: '/api/stock/alerts', auth: 'user', versionCheck: false,
    handler: ({ db, query }) => getStockAlerts(db, Number(query('warehouseId')) || undefined),
  },
  // 预警规则（含 DF 的显示名称）。所有显示色号的页面都要读显示名称，所以读给所有登录用户
  { method: 'GET', path: '/api/stock/alert-rules', auth: 'user', versionCheck: false, handler: ({ db }) => getStockAlertRules(db) },
  // 预警规则全局生效，和负库存策略一样只给管理员改
  {
    method: 'PUT', path: '/api/stock/alert-rules', auth: 'admin', versionCheck: false,
    handler: async ({ body, db }) => setStockAlertRules(db, await body()),
  },

  /* ── 采购入库审核流 ──
     没有「提交」接口：记录一有可入库量就自动进队列（见 db/inboundStatus.ts） */
  {
    method: 'GET', path: '/api/stock-inbound/pending', auth: 'user', versionCheck: false,
    handler: ({ db, url }) => getPendingInbound(db, readStockInboundFilters(url)),
  },
  {
    method: 'GET', path: '/api/stock-inbound/pending/stats', auth: 'user', versionCheck: false,
    handler: ({ db, query }) => getPendingInboundStats(db, Number(query('warehouseId')) || undefined),
  },
  // 审核过账。要 stock.inbound.approve——持有即可审，包括自己录的单。没有驳回（2026-09-23 去掉）
  {
    method: 'POST', path: '/api/stock-inbound/approve', auth: INBOUND_APPROVE, versionCheck: false,
    handler: async ({ body, db, user }) => approveInbound(db, await body(), user.id),
  },
  {
    method: 'GET', path: '/api/stock-inbound/orders', auth: 'user', versionCheck: false,
    handler: ({ db, url }) => getInboundOrders(db, readStockInboundFilters(url)),
  },
  {
    method: 'GET', path: '/api/stock-inbound/orders/:id/returnable', auth: 'user', versionCheck: false,
    handler: ({ db, id }) => preparePurchaseReturn(db, id()),
  },
  {
    method: 'GET', path: '/api/stock-inbound/orders/:id/reversal-preview', auth: 'user', versionCheck: false,
    handler: ({ db, id }) => previewInboundReversal(db, id()),
  },
  // 红冲入库单会扣库存，而且是「货已卖出后冲销」这类最易打负的场景
  {
    method: 'POST', path: '/api/stock-inbound/orders/:id/reverse', auth: REVERSE, versionCheck: false,
    handler: async ({ body, db, id, user }) => {
      const orderId = id()
      return reverseInboundOrder(db, orderId, (await body()) ?? {}, user.id)
    },
  },
  {
    method: 'GET', path: '/api/stock-inbound/orders/:id', auth: 'user', versionCheck: false,
    handler: ({ db, id }) => getInboundOrder(db, id()),
  },
  /* ── 费用分摊记录（2026-10-14）：「采用」时存，审核入库时由 approveInbound 挂上入库单。
     记录里有进价和入库成本，查看也要审核采购入库权限（= 能看成本） */
  {
    method: 'GET', path: '/api/stock-inbound/freight-allocations', auth: INBOUND_APPROVE, versionCheck: false,
    handler: ({ db, query }) => getFreightAllocations(db, {
      warehouseId: query('warehouseId'), search: query('search'), status: query('status'),
    }),
  },
  {
    method: 'POST', path: '/api/stock-inbound/freight-allocations', auth: INBOUND_APPROVE, versionCheck: false,
    handler: async ({ body, db, user }) => createFreightAllocation(db, await body(), user.id),
  },
  {
    method: 'GET', path: '/api/stock-inbound/freight-allocations/:id', auth: INBOUND_APPROVE, versionCheck: false,
    handler: ({ db, id }) => getFreightAllocation(db, id()),
  },
  // 只改备注，数字只读
  {
    method: 'PUT', path: '/api/stock-inbound/freight-allocations/:id/note', auth: INBOUND_APPROVE, versionCheck: false,
    handler: async ({ body, db, id }) => {
      const recordId = id()
      return updateFreightAllocationNote(db, recordId, (await body())?.note)
    },
  },
  // 一行都没入库的才能删
  {
    method: 'DELETE', path: '/api/stock-inbound/freight-allocations/:id', auth: INBOUND_APPROVE, versionCheck: false,
    handler: ({ db, id }) => deleteFreightAllocation(db, id()),
  },
  // 采购退货 = 货出库，和开销售出库单同一类权力
  {
    method: 'POST', path: '/api/purchase-returns', auth: OUTBOUND_CREATE, versionCheck: false,
    handler: async ({ body, db, user }) => createPurchaseReturn(db, (await body()) ?? {}, user.id),
  },

  /* ── 盘点单 ──
     建单、改草稿、作废 / 删除草稿不动库存，和建草稿同一级别；过账才要 stock.count.approve */
  { method: 'GET', path: '/api/stock-counts/next-number', auth: 'user', versionCheck: false, handler: ({ db }) => getNextStockCountNo(db) },
  {
    method: 'POST', path: '/api/stock-counts/import-preview', auth: 'user', versionCheck: false,
    handler: async ({ body, db }) => {
      const data = await body()
      return previewStockCountImport(db, data?.rows, data?.warehouseId)
    },
  },
  {
    method: 'GET', path: '/api/stock-counts', auth: 'user', versionCheck: false,
    handler: ({ db, url }) => getStockCountOrders(db, readStockCountFilters(url)),
  },
  { method: 'GET', path: '/api/stock-counts/:id', auth: 'user', versionCheck: false, handler: ({ db, id }) => getStockCountOrder(db, id()) },
  {
    method: 'POST', path: '/api/stock-counts', auth: 'user', versionCheck: false,
    handler: async ({ body, db, user }) => createStockCountOrder(db, { ...(await body()), operatorId: user.id }),
  },
  {
    method: 'POST', path: '/api/stock-counts/:id/post', auth: COUNT_APPROVE, versionCheck: false,
    handler: async ({ body, db, id, user }) => {
      const orderId = id()
      // bookMode：录入后账面变了时，界面让人选 current（按当前结存重算）或 snapshot（照旧）
      return postStockCountOrder(db, orderId, user.id, { bookMode: (await body())?.bookMode })
    },
  },
  {
    method: 'POST', path: '/api/stock-counts/:id/reverse', auth: REVERSE, versionCheck: false,
    handler: async ({ db, id, user, body }) => reverseStockCountOrder(db, id(), user.id, (await body())?.confirmation),
  },
  {
    method: 'POST', path: '/api/stock-counts/:id/void', auth: 'user', versionCheck: false,
    handler: ({ db, id }) => voidStockCountOrder(db, id()),
  },
  {
    method: 'PUT', path: '/api/stock-counts/:id', auth: 'user', versionCheck: false,
    handler: async ({ body, db, id }) => {
      const orderId = id()
      return updateStockCountOrder(db, orderId, await body())
    },
  },
  {
    method: 'DELETE', path: '/api/stock-counts/:id', auth: 'user', versionCheck: false,
    handler: ({ db, id }) => { deleteStockCountOrder(db, id()) },
  },

  /* ── 价位 ── */
  {
    method: 'GET', path: '/api/price-tiers', auth: 'user', versionCheck: false,
    handler: ({ db, query }) => getPriceTiers(db, query('includeInactive') === 'true'),
  },
  {
    method: 'POST', path: '/api/price-tiers', auth: 'user', versionCheck: false,
    handler: async ({ body, db }) => createPriceTier(db, (await body()) ?? {}),
  },
  {
    method: 'PUT', path: '/api/price-tiers/*code', auth: 'user', versionCheck: false,
    handler: async ({ body, db, params }) => updatePriceTier(db, params.code, (await body()) ?? {}),
  },
  {
    method: 'DELETE', path: '/api/price-tiers/*code', auth: 'user', versionCheck: false,
    handler: ({ db, params }) => { deletePriceTier(db, params.code) },
  },
  { method: 'GET', path: '/api/goods/:id/prices', auth: 'user', versionCheck: false, handler: ({ db, id }) => getGoodsPrices(db, id()) },
  {
    method: 'PUT', path: '/api/goods/:id/prices', auth: 'user', versionCheck: false,
    handler: async ({ body, db, id }) => {
      const goodsId = id()
      return setGoodsPrices(db, goodsId, (await body())?.prices)
    },
  },
]
