/** 商品、规格、供应商、进货记录、采购单、报价单 */
import {
  PERMISSION_KEYS,
  addGoodsSpec,
  addGoodsUnit,
  addSupplierType,
  correctPurchaseOrderPayAmount,
  createGoods,
  getGoodsMergeCandidates,
  getGoodsMergeHistory,
  mergeGoods,
  previewGoodsMerge,
  createPurchase,
  createPurchaseOrder,
  createPurchasePickupBatch,
  createPurchasePickup,
  createQuote,
  createSpecProfile,
  createSupplier,
  deleteGoods,
  deleteGoodsSpec,
  deleteGoodsUnit,
  deletePurchase,
  deletePurchaseOrder,
  voidPurchaseOrder,
  deletePurchasePickupBatch,
  deletePurchasePickup,
  deleteQuote,
  deleteSpecProfile,
  deleteSupplier,
  deleteSupplierType,
  getDashboardStats,
  getGoods,
  getGoodsSpecs,
  getGoodsStats,
  getGoodsUnits,
  getNextPurchaseOrderNo,
  getNextQuoteNo,
  getPurchase,
  getPurchaseAddresses,
  getPurchaseOrder,
  getPurchaseOrderItemsForExport,
  getPurchaseOrderStats,
  getPurchaseOrders,
  getPurchases,
  getQuote,
  getQuoteStats,
  getQuotes,
  getSpecProfiles,
  getSpecSizeCoverage,
  getSupplierTypes,
  getSuppliers,
  openPurchaseOrder,
  payPurchaseOrder,
  undoPurchaseOrderPayment,
  previewRenameSpecSize,
  renameSpecSize,
  searchGoodsByCode,
  setDefaultSpecProfile,
  updateGoods,
  updatePurchase,
  updatePurchaseOrder,
  updateQuote,
  updateQuoteStatus,
  updateSpecProfile,
  updateSupplier,
  updateSupplierType,
} from '../db'
import {
  readGoodsFilters,
  readPurchaseFilters,
  readPurchaseOrderFilters,
  readQuoteFilters,
  readSupplierFilters,
} from '../requestFilters'
import { setMutationMetadata } from '../apiContext'
import type { RouteAuth, RouteDef } from '../router'

/*
 * 进货记录、采购单分查看 / 编辑两个权限点（2026-10-23）。编辑含查看，所以读接口两个都认；
 * EDIT 放前面，两个都没有时报错文案落在「查看进货管理」上
 */
const PURCHASE_VIEW: RouteAuth = { permission: [PERMISSION_KEYS.PURCHASE_EDIT, PERMISSION_KEYS.PURCHASE_VIEW] }
const PURCHASE_EDIT: RouteAuth = { permission: PERMISSION_KEYS.PURCHASE_EDIT }

/** 商品档案、供应商、报价由店员日常维护，登录即可操作；进货要单独授权 */
export const catalogRoutes: RouteDef[] = [
  /* ── 进货记录 ── */
  { method: 'GET', path: '/api/purchases', auth: PURCHASE_VIEW, handler: ({ db, url }) => getPurchases(db, readPurchaseFilters(url)) },
  {
    method: 'GET', path: '/api/purchases/addresses', auth: PURCHASE_VIEW,
    handler: ({ db, query }) => getPurchaseAddresses(db, query('query') || ''),
  },
  {
    method: 'GET', path: '/api/purchases/dashboard-stats', auth: PURCHASE_VIEW,
    handler: ({ db, url }) => getDashboardStats(db, readPurchaseFilters(url)),
  },
  { method: 'GET', path: '/api/purchases/:id', auth: PURCHASE_VIEW, handler: ({ db, id }) => getPurchase(db, id()) },
  { method: 'POST', path: '/api/purchases', auth: PURCHASE_EDIT, handler: async ({ body, db }) => createPurchase(db, await body()) },
  {
    method: 'PUT', path: '/api/purchases/:id', auth: PURCHASE_EDIT,
    handler: async ({ body, db, id, req }) => {
      const purchaseId = id()
      const linked = (db.prepare(`
        SELECT e.date, e.sync_key
        FROM account_entry_purchase_items i
        JOIN account_entries e ON e.id = i.entry_id
        WHERE i.purchase_record_id = ?
      `).get(purchaseId) ?? db.prepare('SELECT date, sync_key FROM account_entries WHERE purchase_record_id = ?').get(purchaseId)) as {date: string, sync_key: string} | undefined
      const saved = updatePurchase(db, purchaseId, await body())
      if (linked) setMutationMetadata(req, { affectedDates: [linked.date], accountSyncKeys: [linked.sync_key] })
      return saved
    },
  },
  { method: 'DELETE', path: '/api/purchases/:id', auth: PURCHASE_EDIT, handler: ({ db, id }) => { deletePurchase(db, id()) } },

  /* ── 采购单 ── */
  {
    method: 'GET', path: '/api/purchase-orders', auth: PURCHASE_VIEW,
    handler: ({ db, url }) => getPurchaseOrders(db, readPurchaseOrderFilters(url)),
  },
  {
    method: 'GET', path: '/api/purchase-orders/stats', auth: PURCHASE_VIEW,
    handler: ({ db, url }) => getPurchaseOrderStats(db, readPurchaseOrderFilters(url)),
  },
  { method: 'GET', path: '/api/purchase-orders/next-number', auth: PURCHASE_VIEW, handler: ({ db }) => getNextPurchaseOrderNo(db) },
  {
    method: 'GET', path: '/api/purchase-orders/items/export', auth: PURCHASE_VIEW,
    handler: ({ db, url }) => getPurchaseOrderItemsForExport(db, readPurchaseOrderFilters(url)),
  },
  { method: 'GET', path: '/api/purchase-orders/:id', auth: PURCHASE_VIEW, handler: ({ db, id }) => getPurchaseOrder(db, id()) },
  { method: 'POST', path: '/api/purchase-orders', auth: PURCHASE_EDIT, handler: async ({ body, db }) => createPurchaseOrder(db, await body()) },
  {
    method: 'PUT', path: '/api/purchase-orders/:id/payment', auth: PURCHASE_EDIT,
    handler: async ({ body, db, id }) => {
      const orderId = id()
      return payPurchaseOrder(db, orderId, await body())
    },
  },
  {
    method: 'PUT', path: '/api/purchase-orders/:id/payment-correction', auth: PURCHASE_EDIT,
    handler: async ({ body, db, id }) => {
      const orderId = id()
      return correctPurchaseOrderPayAmount(db, orderId, await body())
    },
  },
  { method: 'DELETE', path: '/api/purchase-orders/:id/payment', auth: PURCHASE_EDIT, handler: ({ db, id }) => undoPurchaseOrderPayment(db, id()) },
  {
    method: 'PUT', path: '/api/purchase-orders/:id', auth: PURCHASE_EDIT,
    handler: async ({ body, db, id }) => {
      const orderId = id()
      return updatePurchaseOrder(db, orderId, await body())
    },
  },
  { method: 'DELETE', path: '/api/purchase-orders/:id', auth: PURCHASE_EDIT, handler: ({ db, id }) => { deletePurchaseOrder(db, id()) } },
  { method: 'POST', path: '/api/purchase-orders/:id/open', auth: PURCHASE_EDIT, handler: ({ db, id }) => openPurchaseOrder(db, id()) },
  { method: 'POST', path: '/api/purchase-orders/:id/void', auth: PURCHASE_EDIT, handler: ({ db, id }) => voidPurchaseOrder(db, id()) },
  {
    method: 'POST', path: '/api/purchase-orders/:id/pickups', auth: PURCHASE_EDIT,
    handler: async ({ body, db, id }) => {
      const orderId = id()
      return createPurchasePickupBatch(db, orderId, await body())
    },
  },
  {
    method: 'DELETE', path: '/api/purchase-pickup-batches/:key', auth: PURCHASE_EDIT,
    handler: ({ db, params }) => deletePurchasePickupBatch(db, params.key),
  },
  { method: 'POST', path: '/api/purchase-pickups', auth: PURCHASE_EDIT, handler: async ({ body, db }) => createPurchasePickup(db, await body()) },
  { method: 'DELETE', path: '/api/purchase-pickups/:id', auth: PURCHASE_EDIT, handler: ({ db, id }) => deletePurchasePickup(db, id()) },

  /* ── 报价单 ── */
  { method: 'GET', path: '/api/quotes', auth: 'user', handler: ({ db, url }) => getQuotes(db, readQuoteFilters(url)) },
  { method: 'GET', path: '/api/quotes/stats', auth: 'user', handler: ({ db }) => getQuoteStats(db) },
  { method: 'GET', path: '/api/quotes/next-number', auth: 'user', handler: ({ db }) => getNextQuoteNo(db) },
  { method: 'POST', path: '/api/quotes', auth: 'user', handler: async ({ body, db }) => createQuote(db, await body()) },
  { method: 'GET', path: '/api/quotes/:id', auth: 'user', handler: ({ db, id }) => getQuote(db, id()) },
  {
    method: 'PUT', path: '/api/quotes/:id/status', auth: 'user',
    handler: async ({ body, db, id }) => {
      const quoteId = id()
      return updateQuoteStatus(db, quoteId, (await body())?.status)
    },
  },
  {
    method: 'PUT', path: '/api/quotes/:id', auth: 'user',
    handler: async ({ body, db, id }) => {
      const quoteId = id()
      return updateQuote(db, quoteId, await body())
    },
  },
  { method: 'DELETE', path: '/api/quotes/:id', auth: 'user', handler: ({ db, id }) => { deleteQuote(db, id()) } },

  /* ── 商品 ── */
  { method: 'GET', path: '/api/goods', auth: 'user', handler: ({ db, url }) => getGoods(db, readGoodsFilters(url)) },
  { method: 'GET', path: '/api/goods/stats', auth: 'user', handler: ({ db }) => getGoodsStats(db) },
  {
    method: 'GET', path: '/api/goods/search', auth: 'user',
    handler: ({ db, query }) => searchGoodsByCode(db, query('code') || '', query('limit'), query('supplierId')),
  },
  { method: 'POST', path: '/api/goods', auth: 'user', handler: async ({ body, db }) => createGoods(db, await body()) },
  {
    method: 'PUT', path: '/api/goods/:id', auth: 'user',
    handler: async ({ body, db, id }) => {
      const goodsId = id()
      return updateGoods(db, goodsId, await body())
    },
  },
  { method: 'DELETE', path: '/api/goods/:id', auth: 'user', handler: ({ db, id }) => { deleteGoods(db, id()) } },

  /* ── 编号合并（库存台账「编号合并工具」，只有管理员）── */
  {
    method: 'GET', path: '/api/goods-merge/candidates', auth: 'admin',
    handler: ({ db, query }) => getGoodsMergeCandidates(db, query('search')),
  },
  {
    method: 'GET', path: '/api/goods-merge/preview', auth: 'admin',
    handler: ({ db, query }) => previewGoodsMerge(db, String(query('ids') ?? '').split(',').filter(Boolean)),
  },
  {
    method: 'GET', path: '/api/goods-merge/history', auth: 'admin',
    handler: ({ db, query }) => getGoodsMergeHistory(db, { search: query('search'), page: query('page'), pageSize: query('pageSize') }),
  },
  {
    method: 'POST', path: '/api/goods-merge', auth: 'admin',
    handler: async ({ body, db, user }) => mergeGoods(db, await body(), user.id),
  },
  { method: 'GET', path: '/api/goods-units', auth: 'user', handler: ({ db }) => getGoodsUnits(db) },
  { method: 'POST', path: '/api/goods-units', auth: 'user', handler: async ({ body, db }) => addGoodsUnit(db, (await body())?.name) },
  { method: 'DELETE', path: '/api/goods-units/*name', auth: 'user', handler: ({ db, params }) => { deleteGoodsUnit(db, params.name) } },
  { method: 'GET', path: '/api/goods-specs', auth: 'user', handler: ({ db }) => getGoodsSpecs(db) },
  { method: 'POST', path: '/api/goods-specs', auth: 'user', handler: async ({ body, db }) => addGoodsSpec(db, (await body())?.name) },
  { method: 'DELETE', path: '/api/goods-specs/*name', auth: 'user', handler: ({ db, params }) => { deleteGoodsSpec(db, params.name) } },

  /* ── 规格实体（带换算的三元组）。上面的 /api/goods-specs 是旧的纯文本字典，过渡期两者并存 ── */
  {
    method: 'GET', path: '/api/spec-profiles', auth: 'user',
    handler: ({ db, query }) => getSpecProfiles(db, {
      sizeText: query('sizeText') ?? undefined,
      search: query('search') ?? undefined,
    }),
  },
  // 补资料用的工作队列：哪些尺寸还没配换算、各覆盖多少个编号
  { method: 'GET', path: '/api/spec-profiles/coverage', auth: 'user', handler: ({ db }) => getSpecSizeCoverage(db) },
  // 改名 / 合并：预览只读，执行走 POST，执行要系统安全码
  {
    method: 'GET', path: '/api/spec-profiles/rename-preview', auth: 'user',
    handler: ({ db, query }) => previewRenameSpecSize(db, query('from'), query('to')),
  },
  {
    method: 'POST', path: '/api/spec-profiles/rename', auth: 'user',
    handler: async ({ body, db }) => {
      const data = await body()
      return renameSpecSize(db, data?.fromSizeText, data?.toSizeText, data?.securityCode)
    },
  },
  { method: 'POST', path: '/api/spec-profiles', auth: 'user', handler: async ({ body, db }) => createSpecProfile(db, await body()) },
  { method: 'POST', path: '/api/spec-profiles/:id/default', auth: 'user', handler: ({ db, id }) => setDefaultSpecProfile(db, id()) },
  {
    method: 'PUT', path: '/api/spec-profiles/:id', auth: 'user',
    handler: async ({ body, db, id }) => {
      const profileId = id()
      return updateSpecProfile(db, profileId, await body())
    },
  },
  { method: 'DELETE', path: '/api/spec-profiles/:id', auth: 'user', handler: ({ db, id }) => { deleteSpecProfile(db, id()) } },

  /* ── 供应商 ── */
  { method: 'GET', path: '/api/suppliers', auth: 'user', handler: ({ db, url }) => getSuppliers(db, readSupplierFilters(url)) },
  { method: 'POST', path: '/api/suppliers', auth: 'user', handler: async ({ body, db }) => createSupplier(db, await body()) },
  {
    method: 'PUT', path: '/api/suppliers/:id', auth: 'user',
    handler: async ({ body, db, id }) => {
      const supplierId = id()
      return updateSupplier(db, supplierId, await body())
    },
  },
  { method: 'DELETE', path: '/api/suppliers/:id', auth: 'user', handler: ({ db, id }) => { deleteSupplier(db, id()) } },
  { method: 'GET', path: '/api/supplier-types', auth: 'user', handler: ({ db }) => getSupplierTypes(db) },
  { method: 'POST', path: '/api/supplier-types', auth: 'user', handler: async ({ body, db }) => addSupplierType(db, (await body())?.name) },
  {
    method: 'PUT', path: '/api/supplier-types/*name', auth: 'user',
    handler: async ({ body, db, params }) => updateSupplierType(db, params.name, (await body())?.name),
  },
  { method: 'DELETE', path: '/api/supplier-types/*name', auth: 'user', handler: ({ db, params }) => { deleteSupplierType(db, params.name) } },
]
