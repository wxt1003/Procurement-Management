/**
 * 售价体系：价位字典、商品各档售价、开单取价。
 *
 * **两套定价机制并存，按客户分流**（见 plan §D8）：
 *
 *   客户指定了价位？
 *     ├─ 是 ─▶ ① goods_prices 里该 (编号, 价位) 的价
 *     │           ↓ 没维护这一档
 *     │        ② 该客户 × 该编号 最近成交价
 *     │           ↓ 无
 *     │        ③ 该编号全局最近成交价
 *     │           ↓ 无
 *     │        ④ 留空手填
 *     └─ 否 ─▶ 直接从 ② 开始
 *
 * 两条不能松的规则：
 *
 * 1. **「没有行」= 未维护**，不是 `price = 0`。0 是合法价格（赠品、样品、促销），
 *    用它表达「没维护」，以后就再也分不清「这个编号该档没定价」和「这个编号该档是 0 元」。
 * 2. **指定价位客户的成交记录不参与「最近成交价」的计算。** 否则一次手工改价就会
 *    渗进成交价池，两套机制互相侵蚀，跑半年后没人说得清价是哪来的。
 *
 * 依赖方向：goods ← pricing。不依赖 sales（sales 反过来调它）。
 */
import {
  type AppDatabase,
  createValidationError,
  moneyToCents,
  nowLocal,
  readNumber,
  readPositiveNumber,
} from './core'

/* ── 价位字典 ─────────────────────────────────────────────── */

export interface PriceTier {
  code: string
  label: string
  sortOrder: number
  isActive: boolean
  /** 有多少个商品维护了这一档的价，停用/删除前要让用户看见 */
  pricedGoodsCount: number
  /** 有多少个客户指定了这一档 */
  customerCount: number
}

export function getPriceTiers(db: AppDatabase, includeInactive = false): PriceTier[] {
  const rows = db.prepare(`
    SELECT t.code, t.label, t.sort_order, t.is_active,
           (SELECT COUNT(*) FROM goods_prices p WHERE p.tier = t.code) AS priced_goods,
           (SELECT COUNT(*) FROM debt_customers c WHERE c.price_tier = t.code) AS customers
    FROM price_tiers t
    ${includeInactive ? '' : 'WHERE t.is_active = 1'}
    ORDER BY t.sort_order, t.code
  `).all() as Record<string, unknown>[]
  return rows.map(row => ({
    code: String(row.code ?? ''),
    label: String(row.label ?? ''),
    sortOrder: Number(row.sort_order ?? 0),
    isActive: Number(row.is_active ?? 0) === 1,
    pricedGoodsCount: Number(row.priced_goods ?? 0),
    customerCount: Number(row.customers ?? 0),
  }))
}

export function createPriceTier(db: AppDatabase, input: Record<string, unknown>): PriceTier {
  const code = String(input?.code ?? '').trim().toUpperCase()
  const label = String(input?.label ?? '').trim()
  if (!code) throw createValidationError('价位标识不能为空')
  if (!/^[A-Z0-9_]{1,8}$/.test(code)) {
    throw createValidationError('价位标识只能用字母、数字或下划线，最长 8 位')
  }
  if (!label) throw createValidationError('价位名称不能为空')
  if (db.prepare('SELECT 1 FROM price_tiers WHERE code = ?').get(code)) {
    throw createValidationError(`价位「${code}」已存在`)
  }

  const maxRow = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS max FROM price_tiers').get() as { max: number }
  db.prepare('INSERT INTO price_tiers (code, label, sort_order, is_active, created_at) VALUES (?, ?, ?, 1, ?)')
    .run(code, label, Number(maxRow.max ?? 0) + 1, nowLocal())
  return getPriceTiers(db, true).find(tier => tier.code === code)!
}

export function updatePriceTier(db: AppDatabase, code: string, input: Record<string, unknown>): PriceTier {
  const existing = db.prepare('SELECT * FROM price_tiers WHERE code = ?')
    .get(code) as Record<string, unknown> | undefined
  if (!existing) throw createValidationError(`价位不存在（${code}）`)

  const label = input?.label === undefined ? String(existing.label) : String(input.label ?? '').trim()
  if (!label) throw createValidationError('价位名称不能为空')
  const sortOrder = input?.sortOrder === undefined
    ? Number(existing.sort_order ?? 0)
    : Math.trunc(readNumber(input.sortOrder))
  const isActive = input?.isActive === undefined
    ? Number(existing.is_active ?? 1)
    : (input.isActive ? 1 : 0)

  db.prepare('UPDATE price_tiers SET label = ?, sort_order = ?, is_active = ? WHERE code = ?')
    .run(label, sortOrder, isActive, code)
  return getPriceTiers(db, true).find(tier => tier.code === code)!
}

/**
 * 删除价位。被商品或客户引用时**拒绝删除**，让用户改成停用——
 * 删掉会在 goods_prices / debt_customers 上留下悬空引用，
 * 而那两处的取价逻辑会静默落回成交价链，谁也不会发现价位没了。
 */
export function deletePriceTier(db: AppDatabase, code: string) {
  const tier = getPriceTiers(db, true).find(item => item.code === code)
  if (!tier) throw createValidationError(`价位不存在（${code}）`)
  if (tier.pricedGoodsCount > 0 || tier.customerCount > 0) {
    throw createValidationError(
      `价位「${tier.label}」已被 ${tier.pricedGoodsCount} 个商品、${tier.customerCount} 个客户引用，不能删除。`
      + '如需停止使用请改为「停用」——停用后不再出现在开单取价与下拉里，已有数据保持可查。',
    )
  }
  db.prepare('DELETE FROM price_tiers WHERE code = ?').run(code)
}

/* ── 商品各档售价 ─────────────────────────────────────────── */

export interface GoodsPrice {
  tier: string
  label: string
  price: number
  updatedAt: string
}

export function getGoodsPrices(db: AppDatabase, goodsId: number): GoodsPrice[] {
  return (db.prepare(`
    SELECT p.tier, p.price, p.updated_at, t.label
    FROM goods_prices p
    JOIN price_tiers t ON t.code = p.tier
    WHERE p.goods_id = ?
    ORDER BY t.sort_order, t.code
  `).all(goodsId) as Record<string, unknown>[]).map(row => ({
    tier: String(row.tier ?? ''),
    label: String(row.label ?? ''),
    price: Number(row.price ?? 0),
    updatedAt: String(row.updated_at ?? ''),
  }))
}

/**
 * 整体替换某个商品的各档售价。
 *
 * **传空值 / 负值 = 删掉那一档的行**（回到「未维护」），而不是存 0——
 * 这是 `price = 0` 与「没维护」必须区分开的落地点。
 */
export function setGoodsPrices(db: AppDatabase, goodsId: number, prices: unknown) {
  if (prices === undefined) return
  if (!Array.isArray(prices)) throw createValidationError('售价格式无效')
  const goods = db.prepare('SELECT id FROM goods WHERE id = ?').get(goodsId)
  if (!goods) throw createValidationError(`商品不存在（ID:${goodsId}）`)

  const valid = new Set(getPriceTiers(db, true).map(tier => tier.code))
  const now = nowLocal()
  const write = db.transaction(() => {
    const del = db.prepare('DELETE FROM goods_prices WHERE goods_id = ? AND tier = ?')
    const upsert = db.prepare(`
      INSERT INTO goods_prices (goods_id, tier, price, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(goods_id, tier) DO UPDATE SET price = excluded.price, updated_at = excluded.updated_at
    `)
    for (const raw of prices as Array<Record<string, unknown>>) {
      const tier = String(raw?.tier ?? '').trim().toUpperCase()
      if (!valid.has(tier)) throw createValidationError(`未知的价位：${tier || '(空)'}`)
      const rawPrice = raw?.price
      // 空串 / null / undefined / 负数 都当成「不维护这一档」
      if (rawPrice === '' || rawPrice == null) {
        del.run(goodsId, tier)
        continue
      }
      const price = readNumber(rawPrice)
      if (!Number.isFinite(price) || price < 0) {
        del.run(goodsId, tier)
        continue
      }
      upsert.run(goodsId, tier, price, now)
    }
  })
  write()
}

/* ── 开单取价 ─────────────────────────────────────────────── */

export type PriceSource = 'TIER' | 'LAST_CUSTOMER' | 'LAST_GLOBAL' | 'MANUAL'

export interface ResolvedPrice {
  /** 整数分。null = 四层都没取到，留空手填 */
  priceCents: number | null
  source: PriceSource
  /** 给界面显示的来源说明，如「经销价」「上次 ¥4.60 · 09-08 · 唐老师」 */
  note: string
}

/**
 * 按 (客户, 编号) 取价。**色号不参与**——色号是批次，不影响定价。
 *
 * 取到的价必须连同 source/note 一起交给界面：取价逻辑会变，
 * 事后靠重算还原不出「当时这个价是哪来的」，所以来源要落到单据行上。
 */
export function resolvePrice(db: AppDatabase, customerId: number, goodsId: number): ResolvedPrice {
  const id = readPositiveNumber(goodsId)
  if (!id) return { priceCents: null, source: 'MANUAL', note: '' }

  const customer = readPositiveNumber(customerId)
    ? db.prepare('SELECT price_tier FROM debt_customers WHERE id = ?').get(customerId) as { price_tier?: string } | undefined
    : undefined
  const tier = String(customer?.price_tier ?? '').trim()

  // ① 客户指定了价位 → 取该档的价。没有行 = 未维护，往下落
  if (tier) {
    const row = db.prepare(`
      SELECT p.price, t.label, t.is_active
      FROM goods_prices p JOIN price_tiers t ON t.code = p.tier
      WHERE p.goods_id = ? AND p.tier = ?
    `).get(id, tier) as { price: number; label: string; is_active: number } | undefined
    // 停用的档位不再参与取价，但已有数据保持可查
    if (row && row.is_active === 1) {
      return {
        priceCents: moneyToCents(row.price),
        source: 'TIER',
        note: row.label,
      }
    }
  }

  // ② 该客户 × 该编号 的最近成交价
  if (readPositiveNumber(customerId)) {
    const row = lastDealPrice(db, id, customerId)
    if (row) {
      return {
        priceCents: row.priceCents,
        source: 'LAST_CUSTOMER',
        note: `上次 ${formatCents(row.priceCents)} · ${row.date.slice(5)} · ${row.customerName}`,
      }
    }
  }

  // ③ 该编号的全局最近成交价（任意客户）
  const global = lastDealPrice(db, id, null)
  if (global) {
    return {
      priceCents: global.priceCents,
      source: 'LAST_GLOBAL',
      note: `最近 ${formatCents(global.priceCents)} · ${global.date.slice(5)} · ${global.customerName}`,
    }
  }

  // ④ 留空手填
  return { priceCents: null, source: 'MANUAL', note: '' }
}

/**
 * 最近成交价。只看**已过账**的单，草稿不算数。
 *
 * **指定了价位的客户的成交记录被排除在外**（`o.customer_id NOT IN (指定价位的客户)`）——
 * 否则价位客户的一次手工改价会渗进成交价池，污染所有散客的取价。
 */
function lastDealPrice(db: AppDatabase, goodsId: number, customerId: number | null) {
  const where = customerId
    ? 'AND o.customer_id = ?'
    // 全局口径才需要排除价位客户；按客户查时客户是谁已经定死了
    : "AND COALESCE(c.price_tier, '') = ''"
  const params: unknown[] = customerId ? [goodsId, customerId] : [goodsId]

  const row = db.prepare(`
    SELECT i.price_cents, o.date, o.customer_name
    FROM sales_order_items i
    JOIN sales_orders o ON o.id = i.order_id
    LEFT JOIN debt_customers c ON c.id = o.customer_id
    WHERE i.goods_id = ? AND o.status = 'POSTED' AND i.price_cents > 0
      ${where}
    ORDER BY o.date DESC, o.id DESC
    LIMIT 1
  `).get(...params) as { price_cents: number; date: string; customer_name: string } | undefined

  if (!row) return null
  return {
    priceCents: Number(row.price_cents ?? 0),
    date: String(row.date ?? ''),
    customerName: String(row.customer_name ?? '') || '散客',
  }
}

function formatCents(cents: number) {
  return `¥${(cents / 100).toFixed(2)}`
}
