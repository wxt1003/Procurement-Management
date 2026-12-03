/**
 * 销售出库单。**库存能出，进销存闭环成立。**
 *
 * 结构照抄 `backend/db/purchaseOrder.ts`（单头 + 明细 + 汇总），那套形状已在生产验证。
 * 与采购单的三处差别：
 *
 * · 挂 `debt_ledgers`（地址账本）而不是客户——本业务里「城东工地」比「张三」
 *   更能唯一标识一笔生意，而且欠款是按地址记的，挂地址账本才对得上。
 * · 单价有来源（见 pricing.ts 的取价链），来源要落到单据行上，事后查账要用。
 * · 过账扣库存，走 `postStockMovement()` 统一入口——负库存策略挂在那里。
 *
 * **草稿不占单号**：号在过账那一刻才分配，保证 XSCKD 号段连续无空洞，
 * 废弃的草稿不会在序列里留坑。
 *
 * 依赖方向：goods ← stock ← pricing ← sales。
 */
import {
  type SalesOrderFilters,
  type SalesOrderInput,
  type SalesOrderPayment,
  type SalesPaymentInput,
} from '../models'
import {
  type AppDatabase,
  createValidationError,
  escapeHtml,
  moneyToCents,
  normalizeIsoDate,
  nowLocal,
  readNumber,
  readPositiveNumber,
} from './core'
import {
  writeLog,
} from './log'
import {
  resolvePrice,
  type PriceSource,
} from './pricing'
import {
  ensureWalkInCustomer,
  isWalkInCustomerId,
  WALK_IN_LEDGER_ADDRESS,
} from './money/debt'
import { canViewCost } from './permission'
import { snapshotOrderItemCosts } from './salesCost'
import { applyOrderPayments, describePayments, getOrderPayments } from './salesPayment'
import { writeSalesPaymentEntries } from './money/salesPaymentEntries'
import { recordSalesOrderEvent } from './salesEvents'
import { buildSalesTimeline, type SalesTimelineEvent } from './salesTimeline'
import {
  getOrderFees,
  replaceOrderFees,
  type SalesOrderFee,
} from './salesFee'
import {
  SALES_DEPOSIT_FEE_NAME,
  assertOrderDepositsHeld,
  orderDepositIds,
  releaseOrderDeposits,
  syncOrderDeposits,
} from './salesDeposit'
import {
  getDefaultWarehouseId,
  getStockBalanceQty,
  normalizeColorCode,
  postStockMovement,
  UNUSED_REGISTERED_SQL,
} from './stock'
import { displayColorCode, getStockAlertRules } from './stockAlertRules'
import { getTrackOverdueCount, matchSalesOrderTracks } from './directTrack'
import { SALES_ORDER_ACTUAL_CENTS_SQL, SALES_ORDER_DEPOSIT_CENTS_SQL } from './salesAmount'
import { resolveStorageLocation } from './storageLocation'
import {
  absorbLocationSplits,
  composeSplits,
  formatLocationSplits,
  getLocationSplits,
  locationRowsSql,
  parseLocationRows,
  type StockLocationSplit,
} from './stockLocation'
import { normalizeMoreInfo, rowToMoreInfo, type SalesMoreInfo, writeMoreInfo } from './salesMoreInfo'

export const SALES_SOURCE_TYPE = 'sales_order_item'

/** 沿用已经跑了 3 个月的号段 */
const SALES_OUT_PREFIX = 'XSCKD'
/** 销售退货。`getDebtSalesOrders` 已经在认这个前缀，欠款那边不用改 */
export const SALES_RETURN_PREFIX = 'XSTHD'

/**
 * 作废单号段（2026-10-01 用户提出）。草稿不占正式号段，所以作废的草稿原来没有单号，
 * 列表里显示成「草稿 · 未分配」，看着像还是草稿。现在作废那一刻给它一个**独立号段**的号：
 * 出库 XSZF-日期-序号，退货 XSTZF-日期-序号。
 * 不能占 XSCKD / XSTHD：那两个号段「过账才分配、连续无空洞」，作废单混进去已过账的单号中间就断号了。
 */
const VOID_PREFIX: Record<string, string> = { OUT: 'XSZF', RETURN: 'XSTZF' }

export type SalesOrderStatus = 'DRAFT' | 'POSTED' | 'VOID'

/** OUT=出库 · RETURN=销售退货 · REVERSAL=红冲 */
export type SalesDocType = 'OUT' | 'RETURN' | 'REVERSAL'

/**
 * 每种单据过账时的库存方向、流水类型与号段。
 *
 * **红冲写 `SALES_RETURN_IN` 而不是自造一个流水类型**：流水只表达库存方向，
 * 业务语义（退货计入销售额、红冲不计入）由单据的 `doc_type` 表达。
 * 报表要区分两者时去 join 单据，而不是看流水——单据才是业务事实的载体。
 */
type SalesPostPlan = {
  movementType: 'SALES_OUT' | 'SALES_RETURN_IN'
  /** 库存方向：出库为 -1，回补为 +1 */
  sign: 1 | -1
  prefix: string
  label: string
}

const SALES_POST_PLAN: Record<SalesDocType, SalesPostPlan> = {
  OUT: { movementType: 'SALES_OUT', sign: -1, prefix: SALES_OUT_PREFIX, label: '销售出库' },
  RETURN: { movementType: 'SALES_RETURN_IN', sign: 1, prefix: SALES_RETURN_PREFIX, label: '销售退货' },
  REVERSAL: { movementType: 'SALES_RETURN_IN', sign: 1, prefix: SALES_OUT_PREFIX, label: '销售单红冲' },
}

/** 红冲的是退货单：退回来的货再扣出去，方向与出库相同 */
const RETURN_REVERSAL_PLAN: SalesPostPlan = {
  movementType: 'SALES_OUT', sign: -1, prefix: SALES_RETURN_PREFIX, label: '销售退货单红冲',
}

/** 红冲单的方向跟着原单走：冲出库单回补库存，冲退货单扣减库存 */
function postPlanFor(db: AppDatabase, row: Record<string, unknown>): SalesPostPlan | undefined {
  const docType = String(row.doc_type ?? 'OUT') as SalesDocType
  if (docType === 'REVERSAL') {
    const source = db.prepare('SELECT doc_type FROM sales_orders WHERE id = ?')
      .get(Number(row.source_order_id ?? 0)) as { doc_type?: string } | undefined
    if (source?.doc_type === 'RETURN') return RETURN_REVERSAL_PLAN
  }
  return SALES_POST_PLAN[docType]
}

export interface SalesOrderItem {
  id: number
  goodsId: number
  code: string
  spec: string
  colorCode: string
  unit: string
  qty: number
  priceCents: number
  amountCents: number
  priceSource: PriceSource
  priceSourceNote: string
  remark: string
  /** 草稿才带：可用库存，不落库。选了库位时是那一处的数量，没选是整批结存 */
  availableQty?: number
  /** 草稿才带：整批结存（不分库位）。超量拦截按它——选的那一处不够，过账会从别处补 */
  batchQty?: number
  /**
   * 开单时选的库位（同一批货分放几处时按处选，2026-10-23）：出库先从这一处扣，退货放回这一处。
   * 空串 = 不指定，出库按先进先出扣。过账后不改；
   * 2026-10-23 之前过账的老单据，这里是当时的配货位置快照
   */
  location: string
  /** 过账时库存实际在哪几处动了多少：出库是各处扣了多少，退货是放回了哪一处。草稿为空数组 */
  pickedLocations: StockLocationSplit[]
  /**
   * 退货行里对不上这个地址新系统出货记录的数量（老系统时期卖的货、超出可退量的部分，2026-10-24）。
   * 照常回补库存、退款 / 冲欠款，只是不算进地址的「已退」。出库单、红冲单为 0
   */
  untrackedQty: number
  /** pickedLocations 的一行文字（配货位置），如「A区」「A区(25)、B区(5)」；没动到任何库位为空串 */
  pickedLocation: string
  /** 草稿没选库位时才带：这批货现在分在哪（同库存台账的文字），只展示 */
  locationSummary?: string
  /** 旧版（按单退货）遗留的原单行 id；按地址退货后恒为 0 */
  sourceItemId: number
  /** 商品当前绑定的规格 id（0 = 跟随尺寸默认），打印折合用；只有详情带 */
  specId?: number
  /**
   * 商品档案上的规格（不含品牌），折合按它匹配尺寸；只有详情带。
   * spec 是「规格 + 品牌」拼好给人看的，拿它去匹配尺寸永远对不上。
   */
  goodsSpec?: string
  /** 退货行才有：来源原单快照（最近的在前），只用于追溯，不参与可退量 */
  sources?: SalesReturnSource[]
}

export interface SalesReturnSource {
  orderId: number
  orderNo: string
  date: string
}

/**
 * 欠款状态只陈述事实：
 * done 已记账（出库）/ 已冲减（退货）· none 未记账 / 未冲减，也没在收银台结清——不算待办
 * · paid 没有欠款流水，开单时在收银台选了付款方式，或销售出库单应付金额为 0 = 已付清（出库）/ 已退款（退货）
 * · hanging 原单已红冲，但欠款流水还在，要人工处理 · wrong 退货单关联的欠款是正数（方向记反）
 * · na 不适用（草稿、作废、红冲单、退货金额为 0）
 *
 * 有欠款流水时一律按流水算（done / wrong），收银台的选择只在没有流水时起作用。
 */
export type SalesDebtState = 'done' | 'none' | 'paid' | 'hanging' | 'wrong' | 'na'

export interface SalesOrderItemSummary {
  code: string
  colorCode: string
  qty: number
  unit: string
}

export interface SalesOrder extends SalesMoreInfo {
  id: number
  orderNo: string
  date: string
  status: SalesOrderStatus
  docType: SalesDocType
  /** 退货/红冲引用的原单 id，0 = 本单就是原单 */
  sourceOrderId: number
  sourceOrderNo: string
  /** 原单的类型：红冲单靠它分辨冲的是出库单还是退货单；没有原单为空串 */
  sourceDocType: SalesDocType | ''
  /** 本单被哪张冲销单红冲了。> 0 = 已红冲，永久只读 */
  reversedById: number
  reversedByNo: string
  /** 退货原因 / 红冲原因 */
  reason: string
  /** 退货单的来源原单号（各行来源快照的并集）。按地址退货会跨多张单，打印时列在底部 */
  returnSourceNos: string[]
  /** 按 (单号, 地址) 匹配到的未删除欠款流水 */
  debtState: SalesDebtState
  debtCents: number
  /** 所属地址账本当前余额为 0（口径同账本页「已结清」）。统计用的轻查询不算，恒为 false */
  ledgerSettled: boolean
  /** 出库单详情才带：把本单记为来源原单的已过账退货单 */
  referencingReturns?: Array<{ id: number; orderNo: string; date: string }>
  /** 详情才带：地址时间线，从新到旧，第一条是账本余额；散客单为空（见 salesTimeline.ts） */
  timeline?: SalesTimelineEvent[]
  customerId: number
  customerName: string
  /** 挂的是系统内置的「散客」档案：现场结清、不记欠款；送货地址开单时现场填（以前的散客单地址按空处理） */
  isWalkIn: boolean
  ledgerId: number
  address: string
  recipient: string
  recipientPhone: string
  warehouseId: number
  warehouseName: string
  /** 合计 = 明细货款 + feeCents */
  totalCents: number
  /** 单据费用合计，可正可负 */
  feeCents: number
  /** 定金抵扣金额（正数，分）：已计在 feeCents 里（是负的费用行）。totalCents + depositCents = 未扣定金的销售金额 */
  depositCents: number
  totalQty: number
  remark: string
  /** 收银台：出库单 = 收款方式，退货单 = 退款方式。空串 = 未付 / 未退；组合支付时是「组合」 */
  paymentMethod: string
  /** 用到的付款方式，按收款明细的顺序（列表也带，显示「组合 · 微信 + 现金」用） */
  paymentMethods: string[]
  /** 实收 / 实退金额（整数分）= 收款明细之和；没有付款方式时为 0 */
  paidCents: number
  /** 抹零（整数分，正数为正常抹零，负数为向上抹零）：收款明细之和 + 抹零 = 合计 */
  roundOffCents: number
  /** 逐笔收款明细，详情才带 */
  payments?: SalesOrderPayment[]
  /** 付款日期（客户实际付款的日子）、系统登记时间和登记人。草稿、未付款、老单据为空串 */
  paidDate: string
  paidAt: string
  paidBy: number
  paidByName: string
  createdBy: number
  createdByName: string
  postedBy: number
  postedByName: string
  postedAt: string
  createdAt: string
  updatedAt: string
  itemCount: number
  /** 列表和详情均带，按明细录入顺序，供列表商品摘要列与悬停明细展示 */
  itemSummaries?: SalesOrderItemSummary[]
  /** 退货单：各行无出货记录的数量合计（老系统时期卖的货等）；其余单据为 0 */
  untrackedQty: number
  items?: SalesOrderItem[]
  /** 列表和详情均带，按费用录入顺序 */
  fees?: SalesOrderFee[]
}

/* ── 查询 ─────────────────────────────────────────────────── */

/**
 * 欠款流水按 (单号, 地址) 匹配，排除已删除的。草稿没单号，匹配不到任何流水。
 * 列表、详情、统计共用这一段，保证三处的欠款状态是同一个口径。
 */
const DEBT_COLUMNS_SQL = `
  (SELECT COUNT(*) FROM debt_transactions t
    WHERE o.order_no <> '' AND t.order_no = o.order_no AND t.ledger_id = o.ledger_id
      AND COALESCE(t.deleted_at, '') = '') AS debt_count,
  (SELECT COALESCE(SUM(t.amount_cents), 0) FROM debt_transactions t
    WHERE o.order_no <> '' AND t.order_no = o.order_no AND t.ledger_id = o.ledger_id
      AND COALESCE(t.deleted_at, '') = '') AS debt_cents`

/** 取值见 SalesDebtState。红冲后欠款还挂着、退货欠款记成正数、出库欠款金额不符，这些需要人工处理 */
const DEBT_STATE_SQL = `
  CASE
    WHEN status <> 'POSTED' OR doc_type = 'REVERSAL' THEN 'na'
    WHEN reversed_by_id > 0 THEN CASE WHEN debt_count > 0 THEN 'hanging' ELSE 'na' END
    WHEN debt_count > 0 THEN CASE
      WHEN (doc_type = 'RETURN' AND debt_cents >= 0) OR (doc_type = 'OUT' AND debt_cents <> total_cents) THEN 'wrong'
      ELSE 'done'
    END
    WHEN total_cents <= 0 THEN CASE WHEN doc_type = 'OUT' THEN 'paid' ELSE 'na' END
    WHEN COALESCE(payment_method, '') <> '' THEN 'paid'
    ELSE 'none'
  END`

/**
 * 单据行查询，带欠款状态。`light` 只算欠款，不连用户名、来源单号这些展示字段——统计用。
 * 外层包一层，才能在 WHERE / ORDER BY 里用 debt_state。
 */
function salesOrderRowsSql(whereSql: string, light = false) {
  const display = light ? '' : `
      w.name AS warehouse_name,
      (SELECT COALESCE(c.is_walk_in, 0) FROM debt_customers c WHERE c.id = o.customer_id) AS is_walk_in,
      cu.display_name AS created_by_name,
      pu.display_name AS posted_by_name,
      pbu.display_name AS paid_by_name,
      src.order_no AS source_order_no,
      src.doc_type AS source_doc_type,
      rev.order_no AS reversed_by_no,
      (SELECT GROUP_CONCAT(DISTINCT so.order_no)
         FROM sales_return_sources s
         JOIN sales_order_items ri ON ri.id = s.return_item_id
         JOIN sales_orders so ON so.id = s.source_order_id
        WHERE ri.order_id = o.id) AS return_source_nos,
      (SELECT COUNT(*) FROM sales_order_items i WHERE i.order_id = o.id) AS item_count,
      (SELECT json_group_array(json_object('code', i.code, 'colorCode', i.color_code, 'qty', i.qty, 'unit', i.unit))
         FROM (SELECT code, color_code, qty, unit FROM sales_order_items
               WHERE order_id = o.id ORDER BY id) i) AS item_summaries_json,
      (SELECT COALESCE(SUM(i.untracked_qty), 0) FROM sales_order_items i WHERE i.order_id = o.id) AS untracked_qty,
      ${SALES_ORDER_DEPOSIT_CENTS_SQL} AS deposit_cents,
      (SELECT json_group_array(json_object('name', f.name, 'amountCents', f.amount_cents))
         FROM (SELECT name, amount_cents FROM sales_order_fees
               WHERE order_id = o.id ORDER BY sort_order, id) f) AS fees_json,
      (SELECT COALESCE(SUM(CASE WHEN t.type = 'DEBT' THEN t.amount_cents ELSE -t.amount_cents END), 0)
         FROM debt_transactions t
        WHERE t.ledger_id = o.ledger_id AND COALESCE(t.deleted_at, '') = '') AS ledger_balance_cents,
      (SELECT GROUP_CONCAT(method, char(31)) FROM
         (SELECT p.method FROM sales_order_payments p WHERE p.order_id = o.id ORDER BY p.seq, p.id)) AS payment_methods_text,`
  const joins = light ? '' : `
    LEFT JOIN warehouses w ON w.id = o.warehouse_id
    LEFT JOIN users cu ON cu.id = o.created_by
    LEFT JOIN users pu ON pu.id = o.posted_by
    LEFT JOIN users pbu ON pbu.id = o.paid_by
    LEFT JOIN sales_orders src ON src.id = o.source_order_id
    LEFT JOIN sales_orders rev ON rev.id = o.reversed_by_id`
  return `
    SELECT scored.* FROM (
      SELECT base.*, ${DEBT_STATE_SQL} AS debt_state FROM (
        SELECT o.*, ${display} ${DEBT_COLUMNS_SQL}
        FROM sales_orders o ${joins}
        WHERE ${whereSql}
      ) base
    ) scored`
}

/*
 * 状态筛选按界面上看到的状态来，不是 status 列原值：
 * 「已过账」不含已红冲的原单和红冲单本身，否则出库页签里三种会混在一起。
 */
const STATUS_FILTER_SQL: Record<string, string> = {
  DRAFT: "o.status = 'DRAFT'",
  VOID: "o.status = 'VOID'",
  POSTED: "o.status = 'POSTED' AND o.reversed_by_id = 0 AND o.doc_type <> 'REVERSAL'",
  REVERSED: "o.status = 'POSTED' AND o.reversed_by_id > 0",
  REVERSAL: "o.doc_type = 'REVERSAL'",
}

const DEBT_FILTER_SQL: Record<string, string> = {
  done: "debt_state = 'done'",
  none: "debt_state = 'none'",
  paid: "debt_state = 'paid'",
  attention: "debt_state IN ('hanging', 'wrong')",
}

const SORT_SQL: Record<string, string> = {
  // 草稿置顶：待办的单据先看到。其余按日期、单号新→旧（2026-10-27 用户定，以前按建单先后 id，
  // 先建后过账的单号大却排在下面）。单号同一天内是过账顺序、等宽，按字符串比就是按大小；
  // 作废单是独立号段（XSZF / XSTZF），字母比 XSCKD 大，不压后的话会排到当天最上面
  recent: "(status = 'DRAFT') DESC, date DESC, (status = 'VOID') ASC, order_no DESC, id DESC",
  'date-desc': 'date DESC, id DESC',
  'date-asc': 'date ASC, id ASC',
  // 按列表上显示的金额排：出库单不扣定金抵扣
  amount: 'total_cents + deposit_cents DESC, date DESC, id DESC',
}

export function getSalesOrders(db: AppDatabase, filters: SalesOrderFilters = {}) {
  const where: string[] = ['1=1']
  const params: unknown[] = []

  if (filters.search) {
    // 收货人 / 收货电话取单上的快照；客户电话取客户档案（单上没存，按主键查一条）
    where.push(`(o.order_no LIKE ? OR o.customer_name LIKE ? OR o.address LIKE ?
      OR o.recipient LIKE ? OR o.recipient_phone LIKE ?
      OR EXISTS (SELECT 1 FROM debt_customers c WHERE c.id = o.customer_id AND c.phone LIKE ?)
      OR EXISTS (SELECT 1 FROM sales_order_items i WHERE i.order_id = o.id AND i.code LIKE ?))`)
    const like = `%${String(filters.search).trim()}%`
    params.push(like, like, like, like, like, like, like)
  }
  if (filters.status) {
    const statusSql = STATUS_FILTER_SQL[String(filters.status).trim().toUpperCase()]
    if (!statusSql) throw createValidationError(`未知的状态筛选：${String(filters.status)}`)
    where.push(`(${statusSql})`)
  }
  /* 缺省只看出库单。可以逗号分隔多选。红冲单很少，跟着原单放进同一个列表里一起看：
     REVERSAL_OUT = 冲出库单的红冲单（出库页签传 OUT,REVERSAL_OUT），
     REVERSAL_RETURN = 冲退货单的红冲单（退货页签传 RETURN,REVERSAL_RETURN），REVERSAL = 全部红冲单。
     统计口径不受影响（统计不走这里）。 */
  const docTypes = String(filters.docType ?? 'OUT').split(',')
    .map(type => type.trim().toUpperCase()).filter(Boolean)
  if (!docTypes.includes('ALL')) {
    const sourceDocType = "(SELECT s.doc_type FROM sales_orders s WHERE s.id = o.source_order_id)"
    const plain = docTypes.filter(type => type !== 'REVERSAL_OUT' && type !== 'REVERSAL_RETURN')
    const parts: string[] = []
    if (plain.length) {
      parts.push(`o.doc_type IN (${plain.map(() => '?').join(', ')})`)
      params.push(...plain)
    }
    if (docTypes.includes('REVERSAL_OUT')) parts.push(`(o.doc_type = 'REVERSAL' AND COALESCE(${sourceDocType}, 'OUT') <> 'RETURN')`)
    if (docTypes.includes('REVERSAL_RETURN')) parts.push(`(o.doc_type = 'REVERSAL' AND ${sourceDocType} = 'RETURN')`)
    where.push(parts.length ? `(${parts.join(' OR ')})` : '0')
  }
  const customerId = readPositiveNumber(filters.customerId)
  if (customerId) {
    where.push('o.customer_id = ?')
    params.push(customerId)
  }
  const ledgerId = readPositiveNumber(filters.ledgerId)
  if (ledgerId) {
    where.push('o.ledger_id = ?')
    params.push(ledgerId)
  }
  // 只看这个仓库的单据（前端固定传顶栏的当前仓库，2026-10-05 用户定）；不传 = 全部仓库
  const warehouseId = readPositiveNumber(filters.warehouseId)
  if (warehouseId) {
    where.push('o.warehouse_id = ?')
    params.push(warehouseId)
  }
  if (filters.dateFrom) {
    where.push('o.date >= ?')
    params.push(String(filters.dateFrom).trim())
  }
  if (filters.dateTo) {
    where.push('o.date <= ?')
    params.push(String(filters.dateTo).trim())
  }
  if (String(filters.untracked ?? '') === '1') {
    where.push('EXISTS (SELECT 1 FROM sales_order_items i WHERE i.order_id = o.id AND i.untracked_qty > 0)')
  }

  const debtKey = String(filters.debt ?? '').trim()
  const debtSql = debtKey ? DEBT_FILTER_SQL[debtKey] : ''
  if (debtKey && !debtSql) throw createValidationError(`未知的欠款筛选：${debtKey}`)
  const outerWhere = debtSql ? `WHERE ${debtSql}` : ''
  const orderBy = SORT_SQL[String(filters.sort ?? '').trim()] ?? SORT_SQL['date-desc']

  const whereSql = where.join(' AND ')
  const sql = `SELECT * FROM (${salesOrderRowsSql(whereSql)}) ${outerWhere} ORDER BY ${orderBy}`

  if (filters.page != null && filters.pageSize != null) {
    const page = Math.max(1, Number(filters.page) || 1)
    const pageSize = Math.max(1, Number(filters.pageSize) || 1)
    const countSql = debtSql
      ? `SELECT COUNT(*) AS total FROM (${salesOrderRowsSql(whereSql, true)}) ${outerWhere}`
      : `SELECT COUNT(*) AS total FROM sales_orders o WHERE ${whereSql}`
    const total = (db.prepare(countSql).get(...params) as { total: number }).total
    const rows = (db.prepare(`${sql} LIMIT ? OFFSET ?`)
      .all(...params, pageSize, (page - 1) * pageSize) as Record<string, unknown>[])
      .map(rowToOrder)
    return { rows, total, page, pageSize }
  }
  return (db.prepare(sql).all(...params) as Record<string, unknown>[]).map(rowToOrder)
}

export function getSalesOrder(db: AppDatabase, id: number): SalesOrder {
  const row = db.prepare(salesOrderRowsSql('o.id = ?')).get(id) as Record<string, unknown> | undefined
  if (!row) throw createValidationError(`销售单不存在（ID:${id}）`)

  const order = rowToOrder(row)
  // 带出商品当前绑定的规格 id 和档案规格：「折合」按它们换算，和库存台账同一口径
  const items = (db.prepare(`
    SELECT i.*, COALESCE(g.spec_id, 0) AS spec_id, COALESCE(g.spec, '') AS goods_spec
    FROM sales_order_items i LEFT JOIN goods g ON g.id = i.goods_id
    WHERE i.order_id = ? ORDER BY i.id
  `).all(id) as Record<string, unknown>[]).map(rowToItem)

  // 草稿要带出当前可用库存和批次库位；已过账的单是历史事实，库位看过账时的快照
  if (order.status === 'DRAFT') {
    for (const item of items) {
      item.availableQty = getStockBalanceQty(db, item.goodsId, item.colorCode, order.warehouseId)
      item.batchQty = item.availableQty
      if (order.docType !== 'OUT') continue
      if (item.location) {
        // 开单时选了库位：可用量看那一处（不够的过账时从别处补，超量拦截看 batchQty）
        const split = getLocationSplits(db, item.goodsId, item.colorCode, order.warehouseId)
          .find(entry => entry.location === item.location)
        item.availableQty = split?.qty ?? 0
      } else {
        item.locationSummary = getBatchLocation(db, item.goodsId, item.colorCode, order.warehouseId)
      }
    }
  }

  if (order.docType === 'RETURN') {
    const sources = db.prepare(`
      SELECT s.return_item_id, so.id, so.order_no, so.date
      FROM sales_return_sources s
      JOIN sales_order_items ri ON ri.id = s.return_item_id
      JOIN sales_orders so ON so.id = s.source_order_id
      WHERE ri.order_id = ?
      ORDER BY s.seq
    `).all(id) as Record<string, unknown>[]
    for (const item of items) {
      item.sources = sources
        .filter(row => Number(row.return_item_id) === item.id)
        .map(row => ({ orderId: Number(row.id), orderNo: String(row.order_no ?? ''), date: String(row.date ?? '') }))
    }
  }

  if (order.docType === 'OUT' && order.status === 'POSTED') {
    order.referencingReturns = (db.prepare(`
      SELECT DISTINCT r.id, r.order_no, r.date
      FROM sales_return_sources s
      JOIN sales_order_items ri ON ri.id = s.return_item_id
      JOIN sales_orders r ON r.id = ri.order_id
      WHERE s.source_order_id = ? AND r.status = 'POSTED' AND r.reversed_by_id = 0
      ORDER BY r.date DESC, r.id DESC
    `).all(id) as Record<string, unknown>[])
      .map(row => ({ id: Number(row.id), orderNo: String(row.order_no ?? ''), date: String(row.date ?? '') }))
  }

  order.items = items
  order.itemCount = items.length
  order.fees = getOrderFees(db, id)
  order.payments = getOrderPayments(db, id)
  order.timeline = buildSalesTimeline(db, order)
  return order
}

export interface SalesStats {
  monthOrders: number
  monthQty: number
  monthAmountCents: number
  /** 本月已过账的单据张数，按类型分开（出库单含已被红冲的） */
  monthOutCount: number
  monthOutReversedCount: number
  monthReturnCount: number
  monthReversalCount: number
  /** 本月销售金额：未被红冲的出库单实际销售金额（含普通费用，加回定金抵扣） */
  monthSalesCents: number
  /** 本月退款金额：未被红冲的退货单合计（含单据费用），正数 */
  monthRefundCents: number
  /** 本月毛利。没有「看成本」权限时为 null——后端脱敏，不只是前端隐藏 */
  monthGrossProfitCents: number | null
  /** 找不到入库成本、没算进毛利的明细行数 */
  monthCostMissingLines: number
  /** 全部待过账草稿（出库 + 退货） */
  draftCount: number
  outDraftCount: number
  returnDraftCount: number
  /** 欠款需人工处理：红冲后欠款还挂着（出库页签）+ 退货欠款记成正数（退货页签） */
  debtAttentionCount: number
  debtAttentionOutCount: number
  debtAttentionReturnCount: number
  /**
   * 未记账：已过账、没选付款方式、也没有关联欠款流水的单（欠款状态 none）。
   * 过账后不再弹「记欠款」确认、也不自动记账，这个数提醒用户别漏了。出库单叫「未记账」，退货单叫「未冲减」
   */
  debtPendingCount: number
  debtPendingOutCount: number
  debtPendingReturnCount: number
  /** 调货入库满提醒天数还没对上销售单的条数（见 directTrack.ts），销售单列表页横幅用 */
  trackOverdueCount: number
  /** 提醒天数（预警规则 trackDays），横幅文字用 */
  trackDays: number
}

/**
 * 本月销售口径。**退货计入（负数），红冲不计入。**
 *
 * 这是退货与红冲最重要的业务差别：退货是「货真的出去过又回来了」，
 * 销售额该减掉；红冲是「这张单从头到尾就是个错误」，原单与冲销单在报表里
 * 互相抵消——所以两张都不计，而不是各计一次正负。
 *
 * 已被红冲的原单（`reversed_by_id > 0`）同样排除，否则红冲就只抵消了一半。
 */
export function getSalesStats(db: AppDatabase, monthParam?: unknown, warehouseParam?: unknown): SalesStats {
  // 统计哪个月，'YYYY-MM'；不传或格式不对就是本月。测试靠它把结果钉在固定月份，不随运行日期漂
  const text = String(monthParam ?? '').trim()
  const month = /^\d{4}-\d{2}$/.test(text) ? text : nowLocal().slice(0, 7)
  // 只统计这个仓库的单据（前端固定传当前仓库）；不传 = 全部仓库
  const wh = readPositiveNumber(warehouseParam)
  const whAnd = wh ? ` AND warehouse_id = ${wh}` : ''
  const whAndO = wh ? ` AND o.warehouse_id = ${wh}` : ''
  const row = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN counted THEN 1 ELSE 0 END), 0) AS monthOrders,
      COALESCE(SUM(CASE WHEN counted THEN signed_qty ELSE 0 END), 0) AS monthQty,
      COALESCE(SUM(CASE WHEN counted THEN signed_cents ELSE 0 END), 0) AS monthAmount,
      COALESCE(SUM(CASE WHEN status = 'DRAFT' THEN 1 ELSE 0 END), 0) AS draftCount,
      COALESCE(SUM(CASE WHEN status = 'DRAFT' AND doc_type = 'OUT' THEN 1 ELSE 0 END), 0) AS outDraftCount,
      COALESCE(SUM(CASE WHEN status = 'DRAFT' AND doc_type = 'RETURN' THEN 1 ELSE 0 END), 0) AS returnDraftCount
    FROM (
      SELECT status, doc_type,
             status = 'POSTED' AND date LIKE ?
               AND doc_type IN ('OUT', 'RETURN') AND reversed_by_id = 0 AS counted,
             CASE WHEN doc_type = 'RETURN' THEN -total_qty ELSE total_qty END AS signed_qty,
             (CASE WHEN doc_type = 'RETURN' THEN -1 ELSE 1 END) * ${SALES_ORDER_ACTUAL_CENTS_SQL} AS signed_cents
      FROM sales_orders o
      WHERE 1=1${whAnd}
    )
  `).get(`${month}%`) as Record<string, number>
  // 只有已过账的单才可能要人工处理，先按状态收窄再逐行算欠款。
  // 按单据类型分开数，界面点「欠款需人工处理」时才知道该跳到哪个页签
  const attention = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN doc_type = 'RETURN' THEN 0 ELSE 1 END), 0) AS outCount,
      COALESCE(SUM(CASE WHEN doc_type = 'RETURN' THEN 1 ELSE 0 END), 0) AS returnCount
    FROM (${salesOrderRowsSql(`o.status = 'POSTED'${whAndO}`, true)})
    WHERE ${DEBT_FILTER_SQL.attention}
  `).get() as { outCount: number; returnCount: number }
  const pending = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN doc_type = 'RETURN' THEN 0 ELSE 1 END), 0) AS outCount,
      COALESCE(SUM(CASE WHEN doc_type = 'RETURN' THEN 1 ELSE 0 END), 0) AS returnCount
    FROM (${salesOrderRowsSql(`o.status = 'POSTED'${whAndO}`, true)})
    WHERE ${DEBT_FILTER_SQL.none}
  `).get() as { outCount: number; returnCount: number }
  return {
    monthOrders: Number(row.monthOrders ?? 0),
    monthQty: roundQty(Number(row.monthQty ?? 0)),
    monthAmountCents: Number(row.monthAmount ?? 0),
    draftCount: Number(row.draftCount ?? 0),
    outDraftCount: Number(row.outDraftCount ?? 0),
    returnDraftCount: Number(row.returnDraftCount ?? 0),
    debtAttentionOutCount: Number(attention.outCount ?? 0),
    debtAttentionReturnCount: Number(attention.returnCount ?? 0),
    debtAttentionCount: Number(attention.outCount ?? 0) + Number(attention.returnCount ?? 0),
    debtPendingOutCount: Number(pending.outCount ?? 0),
    debtPendingReturnCount: Number(pending.returnCount ?? 0),
    debtPendingCount: Number(pending.outCount ?? 0) + Number(pending.returnCount ?? 0),
    trackOverdueCount: getTrackOverdueCount(db, wh),
    trackDays: getStockAlertRules(db).trackDays,
    ...getMonthBreakdown(db, month, whAnd, whAndO),
  }
}

/**
 * 顶部统计条用的本月分项。
 *
 * 单量按单据类型数张数——出库单含已被红冲的（它确实开过），红冲单单独数。
 * 金额和毛利的口径与 monthAmountCents 一致：红冲单和被红冲的原单都不计。
 *
 * 毛利 = (出库货款 − 退货货款) − (出库成本 − 退回货的成本)，**按明细行算，单据费用不计**
 * （2026-09-30 用户决定）。成本是过账时的快照（salesCost.ts）；快照为 NULL 的行
 * 整行不进毛利（收入也不算），单独数出来提示，不当成 0 让毛利虚高。
 */
function getMonthBreakdown(db: AppDatabase, month: string, whAnd = '', whAndO = '') {
  const like = `${month}%`
  const docs = db.prepare(`
    SELECT
      COALESCE(SUM(doc_type = 'OUT'), 0) AS outCount,
      COALESCE(SUM(doc_type = 'OUT' AND reversed_by_id > 0), 0) AS outReversed,
      COALESCE(SUM(doc_type = 'RETURN'), 0) AS returnCount,
      COALESCE(SUM(doc_type = 'REVERSAL'), 0) AS reversalCount,
      COALESCE(SUM(CASE WHEN doc_type = 'OUT' AND reversed_by_id = 0 THEN ${SALES_ORDER_ACTUAL_CENTS_SQL} ELSE 0 END), 0) AS sales,
      COALESCE(SUM(CASE WHEN doc_type = 'RETURN' AND reversed_by_id = 0 THEN ${SALES_ORDER_ACTUAL_CENTS_SQL} ELSE 0 END), 0) AS refund
    FROM sales_orders o
    WHERE status = 'POSTED' AND date LIKE ?${whAnd}
  `).get(like) as Record<string, number>

  let profit: number | null = null
  let missing = 0
  if (canViewCost(db)) {
    const row = db.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN i.cost_amount_cents IS NULL THEN 0
          ELSE (CASE WHEN o.doc_type = 'RETURN' THEN -1 ELSE 1 END) * (i.amount_cents - i.cost_amount_cents) END), 0) AS profit,
        COALESCE(SUM(i.cost_amount_cents IS NULL), 0) AS missing
      FROM sales_order_items i
      JOIN sales_orders o ON o.id = i.order_id
      WHERE o.status = 'POSTED' AND o.date LIKE ? AND o.doc_type IN ('OUT', 'RETURN') AND o.reversed_by_id = 0${whAndO}
    `).get(like) as { profit: number; missing: number }
    profit = Number(row.profit ?? 0)
    missing = Number(row.missing ?? 0)
  }

  return {
    monthOutCount: Number(docs.outCount ?? 0),
    monthOutReversedCount: Number(docs.outReversed ?? 0),
    monthReturnCount: Number(docs.returnCount ?? 0),
    monthReversalCount: Number(docs.reversalCount ?? 0),
    monthSalesCents: Number(docs.sales ?? 0),
    monthRefundCents: Number(docs.refund ?? 0),
    monthGrossProfitCents: profit,
    monthCostMissingLines: missing,
  }
}

/**
 * 某地址各「编号 × 色号」的累计已售与已退，退货可退量的唯一依据。
 *
 * · 已售：已过账、未被红冲的出库单——草稿的货没出去过，红冲的单等于没发生
 * · 已退：已过账、未被红冲的退货单。草稿退货不算：算进去会让同时开的两张草稿互相卡住，
 *   过账时会按最新数据再核一次（assertReturnWithinLedger），两张草稿不会一起超退
 *
 * 退货不分摊到具体出库单，所以只按地址汇总。`excludeOrderId` 用于过账校验时排除本单。
 */
export function getLedgerLineQty(db: AppDatabase, ledgerId: number, excludeOrderId = 0) {
  const rows = db.prepare(`
    SELECT i.goods_id, i.color_code,
           COALESCE(SUM(CASE WHEN o.doc_type = 'OUT' AND o.reversed_by_id = 0 THEN i.qty ELSE 0 END), 0) AS sold,
           -- 无出货记录的退货（untracked_qty）不算：它退的是老系统时期卖的货，不占这个地址新系统出货的可退量
           COALESCE(SUM(CASE WHEN o.doc_type = 'RETURN' AND o.reversed_by_id = 0 THEN i.qty - i.untracked_qty ELSE 0 END), 0) AS returned
    FROM sales_order_items i
    JOIN sales_orders o ON o.id = i.order_id
    WHERE o.ledger_id = ? AND o.status = 'POSTED' AND o.id <> ?
    GROUP BY i.goods_id, i.color_code
  `).all(ledgerId, excludeOrderId) as Array<{ goods_id: number; color_code: string; sold: number; returned: number }>
  const result = new Map<string, { sold: number; returned: number }>()
  for (const row of rows) {
    result.set(`${row.goods_id}|${row.color_code}`, {
      sold: roundQty(Number(row.sold)),
      returned: roundQty(Number(row.returned)),
    })
  }
  return result
}

/**
 * 批次放在哪：只有一处时是库位名，分放几处时带数量，如「A区-3(30)、B区-1(20)」。空串 = 没记过
 */
export function getBatchLocation(db: AppDatabase, goodsId: number, colorCode: string, warehouseId: number) {
  return formatLocationSplits(getLocationSplits(db, goodsId, colorCode, warehouseId))
}

/**
 * 过账时库存实际在哪几处动了多少（见 db/stockLocation.ts），写成配货位置。
 * 只动了一处时只写库位名；一处库位都没动到（都是未指定库位的货）为空串
 */
function pickedLocationText(picked: StockLocationSplit[]) {
  if (!picked.some(item => item.location)) return ''
  if (picked.length === 1) return picked[0].location
  return picked.map(item => `${item.location || '未指定'}(${item.qty})`).join('、')
}

/* ── 建单 / 改单 / 删单 ───────────────────────────────────── */

export function createSalesOrder(db: AppDatabase, input: SalesOrderInput): SalesOrder {
  const create = db.transaction((data: SalesOrderInput) => {
    const head = normalizeHead(db, data)
    const now = nowLocal()
    const result = db.prepare(`
      INSERT INTO sales_orders
        (order_no, date, status, customer_id, customer_name, ledger_id, address,
         recipient, recipient_phone, warehouse_id, total_cents, total_qty,
         remark, created_by, created_at, updated_at)
      VALUES ('', ?, 'DRAFT', ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?)
    `).run(
      head.date, head.customerId, head.customerName, head.ledgerId, head.address,
      head.recipient, head.recipientPhone, head.warehouseId,
      head.remark, readPositiveNumber(data.operatorId) ?? 0, now, now,
    )
    const orderId = Number(result.lastInsertRowid)
    writeMoreInfo(db, orderId, normalizeMoreInfo(db, data))
    replaceItems(db, orderId, data.items)
    replaceOrderFees(db, orderId, data.fees, { allowDeposit: true })
    syncOrderDeposits(db, orderId, [])
    recalcTotals(db, orderId)
    applyOrderPayments(db, orderId, data, { isReturn: false })
    return getSalesOrder(db, orderId)
  })
  return create(input)
}

export function updateSalesOrder(db: AppDatabase, id: number, input: SalesOrderInput): SalesOrder {
  const update = db.transaction((orderId: number, data: SalesOrderInput) => {
    const before = requireDraft(db, orderId, '修改')
    // 退货草稿的明细要按地址校验可退量、记来源原单快照，走 salesReturn.ts 的 updateSalesReturn
    if (String(before.doc_type ?? 'OUT') !== 'OUT') {
      throw createValidationError('退货单草稿请在退货单里修改')
    }
    const head = normalizeHead(db, data, before)
    db.prepare(`
      UPDATE sales_orders
      SET date = ?, customer_id = ?, customer_name = ?, ledger_id = ?, address = ?,
          recipient = ?, recipient_phone = ?, warehouse_id = ?, remark = ?, updated_at = ?
      WHERE id = ?
    `).run(
      head.date, head.customerId, head.customerName, head.ledgerId, head.address,
      head.recipient, head.recipientPhone, head.warehouseId, head.remark, nowLocal(), orderId,
    )
    writeMoreInfo(db, orderId, normalizeMoreInfo(db, data, before))
    if (data.items !== undefined) replaceItems(db, orderId, data.items)
    const depositsBefore = orderDepositIds(db, orderId)
    replaceOrderFees(db, orderId, data.fees, { allowDeposit: true })
    syncOrderDeposits(db, orderId, depositsBefore)
    recalcTotals(db, orderId)
    applyOrderPayments(db, orderId, data, { isReturn: false })
    return getSalesOrder(db, orderId)
  })
  return update(id, input)
}

/**
 * 只改「更多信息」（业务员、送货）：不动库存和金额，所以草稿、已过账的单都能改（出库单、退货单、红冲单都一样），
 * 作废的单不能改。没传的字段不改。
 */
export function updateSalesOrderMoreInfo(db: AppDatabase, id: number, input: SalesOrderInput): SalesOrder {
  const update = db.transaction((orderId: number, data: SalesOrderInput) => {
    const before = db.prepare('SELECT * FROM sales_orders WHERE id = ?')
      .get(orderId) as Record<string, unknown> | undefined
    if (!before) throw createValidationError(`销售单不存在（ID:${orderId}）`)
    if (String(before.status ?? '') === 'VOID') throw createValidationError('单据已作废，不能修改')
    writeMoreInfo(db, orderId, normalizeMoreInfo(db, data, before))
    db.prepare('UPDATE sales_orders SET updated_at = ? WHERE id = ?').run(nowLocal(), orderId)
    return getSalesOrder(db, orderId)
  })
  return update(id, input)
}

export function deleteSalesOrder(db: AppDatabase, id: number) {
  const remove = db.transaction((orderId: number) => {
    const row = requireDraft(db, orderId, '删除')
    // 草稿占着的定金放回「待抵扣」，费用行随单据级联删掉
    releaseOrderDeposits(db, orderId)
    db.prepare('DELETE FROM sales_orders WHERE id = ?').run(orderId)
    writeLog(db, `删除销售单草稿：<strong>${escapeHtml(String(row.order_no ?? `#${orderId}`))}</strong>`, 'other')
  })
  remove(id)
}

/* ── 过账 ─────────────────────────────────────────────────── */

export interface SalesPostResult {
  order: SalesOrder
  /** 过账后结存变负的行，交给界面提示（负库存策略为「警告放行」时会发生） */
  negativeLines: Array<{ code: string; colorCode: string; balanceQty: number }>
}

/**
 * 过账。**销售链上三种单据（出库 / 退货 / 红冲）共用这一条路径。**
 *
 * 库存变动一律走 `postStockMovement()`——负库存策略、幂等唯一索引都挂在那里，
 * 这里不重复实现，也不绕过去。方向与流水类型由 `doc_type` 决定，
 * 不让调用方自己传：传错一个符号就是库存加减反了，而且事后看不出来。
 *
 * **单号在这一刻才分配**，草稿不占号。红冲单例外——它的号是
 * 「原单号 + -R」，建单时就定死了（见 `salesReturn.ts`）。
 */
export function postSalesOrder(db: AppDatabase, id: number, operatorId?: number): SalesPostResult {
  const post = db.transaction((orderId: number) => {
    const row = requireDraft(db, orderId, '过账')
    const docType = String(row.doc_type ?? 'OUT') as SalesDocType
    const plan = postPlanFor(db, row)
    if (!plan) throw createValidationError(`未知的单据类型：${docType}`)
    // 草稿保存后若账本被归档，过账前必须重新校验：否则库存扣掉后欠款再也记不进该账本
    if (docType === 'OUT') {
      const ledger = db.prepare('SELECT address, status FROM debt_ledgers WHERE id = ?')
        .get(Number(row.ledger_id ?? 0)) as { address?: string; status?: string } | undefined
      if (!ledger) throw createValidationError(`地址账本不存在（ID:${row.ledger_id}）`)
      if (String(ledger.status ?? '') === 'ARCHIVED') {
        throw createValidationError(
          `地址账本「${String(ledger.address ?? '')}」已归档，不能过账出库单。`
          + '归档的账本无法记欠款，出库后会对不上账；请删除草稿或先恢复账本。',
        )
      }
    }
    // 散客不建档、记不了欠款，必须当场结清：没选付款方式的散客单一旦过账就成了没人跟进的「未付款」
    if (
      docType !== 'REVERSAL'
      && Number(row.total_cents ?? 0) > 0
      && !String(row.payment_method ?? '')
      && isWalkInCustomerId(db, Number(row.customer_id ?? 0))
    ) {
      throw createValidationError(
        `散客单需要当场${docType === 'RETURN' ? '退款' : '结清'}，请在收银台选择「${docType === 'RETURN' ? '已退款' : '已付款'}」后再过账。`
        + '客户要赊账的话，请先给他建档',
      )
    }
    // 出库、退货先记下这一刻的成本快照（毛利用），流水的单位成本从它来；
    // 红冲单建单时已照抄原单的快照。快照只读采购入库流水，先记后记结果一样
    if (docType !== 'REVERSAL') snapshotOrderItemCosts(db, orderId)

    const items = db.prepare('SELECT * FROM sales_order_items WHERE order_id = ? ORDER BY id')
      .all(orderId) as Record<string, unknown>[]
    if (items.length === 0) throw createValidationError('单据没有明细，无法过账')
    assertOrderDepositsHeld(db, orderId)
    if (docType === 'RETURN') assertReturnWithinLedger(db, row, items)

    const warehouseId = Number(row.warehouse_id)
    const date = String(row.date)
    const operator = readPositiveNumber(operatorId) ?? 0
    const negativeLines: SalesPostResult['negativeLines'] = []
    // 记下这一单库存实际在哪几处动了多少：之后批次挪了位置，配货位置也不跟着变；红冲照它原样放回 / 扣回
    const savePicked = db.prepare('UPDATE sales_order_items SET picked_locations = ? WHERE id = ?')

    for (const item of items) {
      const goodsId = Number(item.goods_id)
      const colorCode = String(item.color_code ?? 'DF')
      // 红冲单的明细抄了原单行实际动过的位置（见 salesReturn.ts reverseSalesOrder）
      const sourcePicked = docType === 'REVERSAL' ? parseLocationRows(item.picked_locations) : []
      // 冲出库单（回补）：原单从哪几处扣的就放回哪几处，一笔流水分到几处，库位分布由这里补
      const restoring = docType === 'REVERSAL' && plan.sign > 0 && sourcePicked.length > 0
      // 出库：先扣开单时选的那一处；退货：放回选的那一处；冲退货单（扣减）：先扣当初放回的那一处。
      // 没有记录的老单据红冲按先进先出 / 放进最近那一处
      const location = docType !== 'REVERSAL'
        ? String(item.location ?? '')
        : plan.sign < 0 ? (sourcePicked.find(split => split.location)?.location ?? '') : ''
      const result = postStockMovement(db, {
        date,
        type: plan.movementType,
        goodsId,
        code: item.code,
        spec: item.spec,
        colorCode,
        unit: item.unit,
        warehouseId,
        // 出库为负、退货为正（货回到库里）；红冲与原单相反
        qty: plan.sign * roundQty(Number(item.qty ?? 0)),
        costCents: lineUnitCostCents(item),
        sourceType: SALES_SOURCE_TYPE,
        sourceLineId: Number(item.id),
        operatorId: operator,
        remark: String(item.remark ?? ''),
        location,
        skipLocation: restoring,
        ledgerSplits: restoring ? sourcePicked : undefined,
      })
      if (restoring) absorbLocationSplits(db, sourcePicked, goodsId, colorCode, warehouseId)
      savePicked.run(JSON.stringify(restoring ? sourcePicked : result.locationSplits), Number(item.id))
      if (result.wentNegative) {
        negativeLines.push({
          code: String(item.code ?? ''),
          colorCode: String(item.color_code ?? ''),
          balanceQty: result.balanceQty,
        })
      }
    }

    const now = nowLocal()
    // 红冲单的号在建单时就定死（原单号 + -R），不再重新分配
    const orderNo = String(row.order_no ?? '') || buildSalesNo(db, date, plan.prefix)
    db.prepare(`
      UPDATE sales_orders
      SET order_no = ?, status = 'POSTED', posted_by = ?, posted_at = ?, updated_at = ?
      WHERE id = ?
    `).run(orderNo, operator, now, now, orderId)
    // 开单时就选了已付款：付款日期记过账当天，登记时间 / 人就是过账这一刻
    if (String(row.payment_method ?? '') && docType !== 'REVERSAL') {
      db.prepare('UPDATE sales_orders SET paid_date = ?, paid_at = ?, paid_by = ? WHERE id = ?')
        .run(now.slice(0, 10), now, operator, orderId)
      // 收款同步到每日流水（见 money/salesPaymentEntries.ts）
      writeSalesPaymentEntries(db, orderId)
    }
    // 调货开单追踪：按商品数量合计去池子里划掉对得上的（见 directTrack.ts）。只认出库单
    const tracked = docType === 'OUT' ? matchSalesOrderTracks(db, orderId, warehouseId) : 0

    writeLog(
      db,
      `${plan.label}过账：<strong>${escapeHtml(orderNo)}</strong>（${escapeHtml(String(row.customer_name ?? ''))}）`
      + `${items.length} 行`
      + (negativeLines.length > 0 ? `，其中 ${negativeLines.length} 行库存转负` : '')
      + (tracked > 0 ? `，对上 ${tracked} 笔调货追踪` : ''),
      'other',
    )
    return { order: getSalesOrder(db, orderId), negativeLines }
  })
  return post(id)
}

/**
 * 流水上的单位成本（整数分），由明细行的整行成本快照折算。
 * 快照为 NULL（找不到入库成本）时记 0——与流水上「没有成本」的一贯写法一致，
 * 报表据此单独数出缺成本的行，不当成零成本。
 */
function lineUnitCostCents(item: Record<string, unknown>): number {
  const amount = item.cost_amount_cents
  const qty = Number(item.qty ?? 0)
  if (amount == null || !(qty > 0)) return 0
  return Math.round(Number(amount) / qty)
}

/** 付款日期：不传 = 今天；必须是真实存在的日期，且不能晚于今天（付款是已经发生的事） */
function normalizePaidDate(value: unknown, today: string): string {
  if (value === undefined || value === null || value === '') return today
  const text = String(value).trim()
  const parsed = new Date(`${text}T00:00:00Z`)
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === text
  if (!valid) throw createValidationError('付款日期格式不对，应为 YYYY-MM-DD')
  if (text > today) throw createValidationError('付款日期不能晚于今天')
  return text
}

/**
 * 已过账的出库单 / 退货单补登「已付款（已退款）」。
 * 场景：客户开单时没付钱，晚点才付，这笔不用再到地址账本记欠款。
 * 只改收款登记（付款方式 + 实收 + 付款日期），不动库存，也不写欠款流水；
 * 只给「还没付款、也没记过欠款」的单——已经记了欠款的，收款要在地址账本里冲，不能在这里重复登记。
 */
export function markSalesOrderPaid(
  db: AppDatabase,
  id: number,
  input: SalesPaymentInput,
  operatorId?: number,
): SalesOrder {
  const mark = db.transaction((orderId: number, data: SalesPaymentInput) => {
    const order = getSalesOrder(db, orderId)
    if (order.status !== 'POSTED' || (order.docType !== 'OUT' && order.docType !== 'RETURN')) {
      throw createValidationError('只有已过账的出库单、退货单才能登记付款')
    }
    if (order.reversedById > 0) throw createValidationError('这张单已被红冲，不能再登记付款')
    const isReturn = order.docType === 'RETURN'
    if (order.paymentMethod) throw createValidationError(`这张单已经登记过${isReturn ? '退款' : '付款'}`)
    if (order.totalCents <= 0) throw createValidationError(`单据${isReturn ? '退款' : '应付'}金额为 0，无需登记${isReturn ? '退款' : '付款'}`)
    if (order.debtState !== 'none') {
      throw createValidationError(`这张单已经记过欠款，${isReturn ? '退款' : '收款'}请到地址账本里处理`)
    }
    const now = nowLocal()
    const paidDate = normalizePaidDate(data.paidDate, now.slice(0, 10))
    applyOrderPayments(db, orderId, data, { isReturn, required: true })
    db.prepare('UPDATE sales_orders SET paid_date = ?, paid_at = ?, paid_by = ?, updated_at = ? WHERE id = ?')
      .run(paidDate, now, readPositiveNumber(operatorId) ?? 0, now, orderId)
    // 收款同步到每日流水，记在付款日期那一天
    writeSalesPaymentEntries(db, orderId)
    const saved = getSalesOrder(db, orderId)
    writeLog(
      db,
      `${isReturn ? '退货单' : '出库单'}补登${isReturn ? '退款' : '收款'}：<strong>${escapeHtml(order.orderNo)}</strong>`
      + `（${escapeHtml(order.customerName)}）${escapeHtml(describePayments(saved.payments ?? [], saved.roundOffCents))}`
      + `，付款日期 ${paidDate}`,
      'other',
    )
    return saved
  })
  return mark(id, input)
}

/** 作废草稿。已过账的动了库存，只能走销售退货 / 红冲（M4）。operatorId 记进单据履历 */
export function voidSalesOrder(db: AppDatabase, id: number, operatorId?: number): SalesOrder {
  const voidTx = db.transaction((orderId: number) => {
    const row = requireDraft(db, orderId, '作废')
    releaseOrderDeposits(db, orderId)
    const orderNo = String(row.order_no ?? '') || buildVoidNo(db, row)
    db.prepare("UPDATE sales_orders SET status = 'VOID', order_no = ?, updated_at = ? WHERE id = ?")
      .run(orderNo, nowLocal(), orderId)
    recordSalesOrderEvent(db, { ledgerId: Number(row.ledger_id ?? 0), orderId, kind: 'VOID' }, operatorId)
    writeLog(db, `作废销售单：<strong>${escapeHtml(orderNo)}</strong>`, 'other')
    return getSalesOrder(db, orderId)
  })
  return voidTx(id)
}

function buildVoidNo(db: AppDatabase, row: Record<string, unknown>) {
  const prefix = VOID_PREFIX[String(row.doc_type ?? 'OUT')] ?? VOID_PREFIX.OUT
  return buildSalesNo(db, String(row.date ?? ''), prefix)
}

/** 启动时给改动之前就已作废、还没有单号的草稿补号。只补空号，重复执行无害 */
export function backfillVoidOrderNos(db: AppDatabase) {
  const rows = db.prepare("SELECT * FROM sales_orders WHERE status = 'VOID' AND TRIM(order_no) = '' ORDER BY id")
    .all() as Record<string, unknown>[]
  if (rows.length === 0) return
  const update = db.prepare('UPDATE sales_orders SET order_no = ? WHERE id = ?')
  db.transaction(() => {
    for (const row of rows) update.run(buildVoidNo(db, row), Number(row.id))
  })()
}

/* ── 开单辅助 ─────────────────────────────────────────────── */

export interface SalesGoodsOption {
  goodsId: number
  code: string
  brand: string
  /** 商品档案上的供货商名，没关联供货商为空串 */
  supplierName: string
  spec: string
  unit: string
  colorCode: string
  /** 这一处的可用量（同一批货分放几处时每处一行） */
  availableQty: number
  /** 整批结存（不分库位）。选的那一处不够时过账从别处补，超量拦截按它 */
  batchQty: number
  /** 库位，空串 = 未指定库位的货（从没记过库位） */
  location: string
  /** 商品绑定的规格 id（0 = 跟随尺寸默认），开单时显示折合用 */
  specId: number
  priceCents: number | null
  priceSource: PriceSource
  priceSourceNote: string
}

export interface SalesLedgerOption {
  id: number
  customerId: number
  customer: string
  /** 客户电话（debt_customers.phone）；地址自己的电话是 recipientPhone */
  phone: string
  address: string
  recipient: string
  recipientPhone: string
  status: 'ACTIVE' | 'ARCHIVED'
}

export interface SalesLedgerSearch {
  keyword?: unknown
  customerId?: number
  /** 按 id 精确取一个（不受归档过滤影响），用来回显草稿已经挂着的地址 */
  ledgerId?: number
  includeArchived?: boolean
  /** 不列系统内置的「散客」地址：出库单的地址下拉另有散客入口；退货单要列出来，不传 */
  excludeWalkIn?: boolean
  limit?: number
}

const LEDGER_SEARCH_DEFAULT_LIMIT = 30
const LEDGER_SEARCH_MAX_LIMIT = 100

/** LIKE 里的 % _ \ 按字面找，别让用户输入的下划线变成通配符 */
const likeLiteral = (text: string) => `%${text.replace(/[\\%_]/g, ch => `\\${ch}`)}%`

/**
 * 开单 / 退货时搜送货地址。地址是主入口：业务上是拿地址或电话找人，不是先想到客户名。
 *
 * 地址、收货人、地址电话、客户名、客户电话都能搜；空格分隔的多个词要同时命中（每个词各自在这五项里找）。
 * **只回前 N 条**——地址账本会有几百上千个，不能整表下发给下拉。没有关键词时回最近建的。
 * 已归档的默认不回（归档账本记不了欠款，库存却照扣）；退货单传 includeArchived。
 */
export function searchSalesLedgers(db: AppDatabase, search: SalesLedgerSearch = {}): SalesLedgerOption[] {
  const ledgerId = readPositiveNumber(search.ledgerId) ?? 0
  const customerId = readPositiveNumber(search.customerId) ?? 0
  const limit = Math.min(LEDGER_SEARCH_MAX_LIMIT, Math.max(1, Math.floor(Number(search.limit)) || LEDGER_SEARCH_DEFAULT_LIMIT))
  const tokens = String(search.keyword ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 6)

  const where: string[] = []
  const params: unknown[] = []
  if (ledgerId) {
    where.push('l.id = ?')
    params.push(ledgerId)
  } else {
    if (customerId) {
      where.push('l.customer_id = ?')
      params.push(customerId)
    }
    if (!search.includeArchived) where.push("UPPER(COALESCE(l.status, 'ACTIVE')) <> 'ARCHIVED'")
    if (search.excludeWalkIn) where.push('c.is_walk_in = 0')
    for (const token of tokens) {
      const like = likeLiteral(token)
      where.push(`(l.address LIKE ? ESCAPE '\\' OR l.recipient LIKE ? ESCAPE '\\' OR l.recipient_phone LIKE ? ESCAPE '\\'
        OR c.name LIKE ? ESCAPE '\\' OR c.phone LIKE ? ESCAPE '\\')`)
      params.push(like, like, like, like, like)
    }
  }

  const rows = db.prepare(`
    SELECT l.id, l.customer_id, l.address, l.recipient, l.recipient_phone, l.status,
           c.name AS customer, c.phone
    FROM debt_ledgers l
    JOIN debt_customers c ON c.id = l.customer_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY l.id DESC
    LIMIT ?
  `).all(...params, limit) as Record<string, unknown>[]

  return rows.map(row => ({
    id: Number(row.id),
    customerId: Number(row.customer_id),
    customer: String(row.customer ?? ''),
    phone: String(row.phone ?? ''),
    address: String(row.address ?? ''),
    recipient: String(row.recipient ?? ''),
    recipientPhone: String(row.recipient_phone ?? ''),
    status: String(row.status ?? 'ACTIVE').toUpperCase() === 'ARCHIVED' ? 'ARCHIVED' : 'ACTIVE',
  }))
}

/** 系统内置的「散客」地址账本（首次调用时建）。散客单挂它，客户由它反查 */
export function getWalkInLedger(db: AppDatabase): SalesLedgerOption {
  const { ledgerId } = ensureWalkInCustomer(db)
  return searchSalesLedgers(db, { ledgerId })[0]
}

/**
 * 开单时按编号搜可售的 (编号 × 库位 × 色号)。同一批货分放几处时每处一行（2026-10-23），
 * 开单员按客户要的那一处选，过账时从那一处扣。
 *
 * **零结存也返回，但标出来**——开单员需要知道「这个色号有过但卖完了」，
 * 隐藏会让他以为从来没进过货。
 */
/** 高级搜索的过滤条件：都是「含这段文字」，彼此取交集；至少填一项才会查 */
export interface SalesGoodsFilters {
  brand?: unknown
  supplier?: unknown
  spec?: unknown
  colorCode?: unknown
  /** 只看当前仓库有结存的批次 */
  inStock?: unknown
}

export function searchSalesGoods(
  db: AppDatabase,
  code: unknown,
  customerId?: number,
  warehouseId?: number,
  filters: SalesGoodsFilters = {},
): SalesGoodsOption[] {
  const text = (value: unknown) => String(value ?? '').trim()
  const keyword = text(code)
  const brand = text(filters.brand)
  const supplier = text(filters.supplier)
  const spec = text(filters.spec)
  const color = text(filters.colorCode)
  const inStock = filters.inStock === true || filters.inStock === '1'
  const advanced = Boolean(brand || supplier || spec || color || inStock)
  if (!keyword && !advanced) return []
  const wh = readPositiveNumber(warehouseId) ?? getDefaultWarehouseId(db)

  const where: string[] = []
  const params: unknown[] = [wh]
  if (keyword) { where.push('g.code LIKE ?'); params.push(`%${keyword}%`) }
  if (brand) { where.push('g.brand LIKE ?'); params.push(`%${brand}%`) }
  if (supplier) { where.push('s.name LIKE ?'); params.push(`%${supplier}%`) }
  if (spec) { where.push('g.spec LIKE ?'); params.push(`%${spec}%`) }
  if (color) { where.push('b.color_code LIKE ?'); params.push(`%${color}%`) }
  if (inStock) where.push('b.qty > 0')

  const rows = db.prepare(`
    SELECT g.id AS goods_id, g.code, g.brand, g.spec, g.unit, COALESCE(g.spec_id, 0) AS spec_id, COALESCE(s.name, '') AS supplier_name,
           b.color_code, b.qty, ${locationRowsSql('b')} AS location_rows
    FROM goods g
    LEFT JOIN suppliers s ON s.id = g.supplier_id
    -- 结存表 + 登记了还没进过货的新色号（2026-10-25）：货没到也能先开单，库位是登记时定的那一处
    LEFT JOIN (
      SELECT goods_id, color_code, warehouse_id, qty FROM stock_balances
      UNION ALL ${UNUSED_REGISTERED_SQL}
    ) b ON b.goods_id = g.id AND b.warehouse_id = ?
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY (COALESCE(b.qty, 0) <= 0), g.code, (b.qty IS NULL), b.qty DESC
    LIMIT ${advanced ? 200 : 60}
  `).all(...params) as Record<string, unknown>[]

  // 取价按 (客户, 编号) 一次算好，同一编号的多个色号共用——色号不影响定价
  const priceCache = new Map<number, ReturnType<typeof resolvePrice>>()
  return rows.flatMap(row => {
    const goodsId = Number(row.goods_id)
    if (!priceCache.has(goodsId)) {
      priceCache.set(goodsId, resolvePrice(db, readPositiveNumber(customerId) ?? 0, goodsId))
    }
    const price = priceCache.get(goodsId)!
    const balance = roundQty(Number(row.qty ?? 0))
    const splits = composeSplits(parseLocationRows(row.location_rows), balance)
    const base = {
      goodsId,
      code: String(row.code ?? ''),
      brand: String(row.brand ?? ''),
      supplierName: String(row.supplier_name ?? ''),
      spec: String(row.spec ?? ''),
      unit: String(row.unit ?? ''),
      colorCode: String(row.color_code ?? '') || normalizeColorCode(''),
      batchQty: balance,
      specId: Number(row.spec_id ?? 0),
      priceCents: price.priceCents,
      priceSource: price.source,
      priceSourceNote: price.note,
    }
    if (splits.length === 0) return [{ ...base, availableQty: balance, location: '' }]
    return splits
      .filter(split => !inStock || split.qty > 0)
      .map(split => ({ ...base, availableQty: split.qty, location: split.location }))
  })
}

/* ── 内部 ─────────────────────────────────────────────────── */

export function requireDraft(db: AppDatabase, orderId: number, action: string) {
  const row = db.prepare('SELECT * FROM sales_orders WHERE id = ?')
    .get(orderId) as Record<string, unknown> | undefined
  if (!row) throw createValidationError(`销售单不存在（ID:${orderId}）`)
  const status = String(row.status ?? '')
  if (status !== 'DRAFT') {
    const label = status === 'POSTED' ? '已过账' : '已作废'
    throw createValidationError(
      `销售单${label}，不能${action}。已影响库存的单据不可撤销，如需更正请开销售退货单或红冲。`,
    )
  }
  return row
}

/**
 * 单头归一。客户与地址账本必须对得上——挂错账本，欠款就记到别人头上了。
 */
function normalizeHead(db: AppDatabase, data: SalesOrderInput, before?: Record<string, unknown>) {
  const ledgerId = data.ledgerId === undefined
    ? Number(before?.ledger_id ?? 0)
    : (readPositiveNumber(data.ledgerId) ?? 0)
  if (!ledgerId) throw createValidationError('请选择送货地址（地址账本）')

  const ledger = db.prepare(`
    SELECT l.id, l.customer_id, l.address, l.recipient, l.recipient_phone, l.status,
           c.name AS customer_name
    FROM debt_ledgers l LEFT JOIN debt_customers c ON c.id = l.customer_id
    WHERE l.id = ?
  `).get(ledgerId) as Record<string, unknown> | undefined
  if (!ledger) throw createValidationError(`地址账本不存在（ID:${ledgerId}）`)

  /* 已归档的账本挡在**建单**这一步，不能等到过账之后。
     `createDebtTransaction` 拒绝给已归档账本记账，如果这里放行，就会出现
     「库存已经扣了、欠款却记不进去」的死局——出库不可撤销，只能再开退货单。
     两个模块必须用同一个口径。 */
  if (String(ledger.status ?? '') === 'ARCHIVED') {
    throw createValidationError(
      `地址账本「${String(ledger.address ?? '')}」已归档，不能开销售单。`
      + '归档的账本无法记欠款，出库后会对不上账；如需继续使用请先在地址账本里恢复。',
    )
  }

  // 客户从账本反查，不信前端传的——传错了欠款会记到别人头上
  const customerId = Number(ledger.customer_id ?? 0)
  const requested = readPositiveNumber(data.customerId)
  if (requested && requested !== customerId) {
    throw createValidationError('所选地址不属于该客户，请重新选择')
  }

  // 散客共用一个内置账本，账本上的地址只是占位；送货地址由开单员现场填（没传就沿用单据原来的）
  const walkIn = isWalkInCustomerId(db, customerId)
  const address = !walkIn
    ? String(ledger.address ?? '')
    : data.address === undefined
      ? String(before?.address ?? '')
      : String(data.address ?? '').trim()

  return {
    date: normalizeIsoDate(data.date ?? before?.date),
    customerId,
    customerName: String(ledger.customer_name ?? ''),
    ledgerId,
    address,
    recipient: data.recipient === undefined
      ? String(before?.recipient ?? ledger.recipient ?? '')
      : String(data.recipient ?? '').trim(),
    recipientPhone: data.recipientPhone === undefined
      ? String(before?.recipient_phone ?? ledger.recipient_phone ?? '')
      : String(data.recipientPhone ?? '').trim(),
    // ?? 链在这里救不了场：Number(undefined ?? 0) 是 0，不是 nullish，会一路漏到外键约束
    warehouseId: readPositiveNumber(data.warehouseId)
      || readPositiveNumber(before?.warehouse_id)
      || getDefaultWarehouseId(db),
    remark: data.remark === undefined ? String(before?.remark ?? '') : String(data.remark ?? '').trim(),
  }
}

/** 整体替换明细。草稿一次一个人改，不需要 account 那种行级 patch */
function replaceItems(db: AppDatabase, orderId: number, items: unknown) {
  if (items === undefined) return
  if (!Array.isArray(items)) throw createValidationError('销售明细格式无效')

  db.prepare('DELETE FROM sales_order_items WHERE order_id = ?').run(orderId)
  const insert = db.prepare(`
    INSERT INTO sales_order_items
      (order_id, goods_id, code, spec, color_code, unit, qty,
       price_cents, amount_cents, price_source, price_source_note, remark, source_item_id, location)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const findGoods = db.prepare('SELECT id, code, spec, unit, brand FROM goods WHERE id = ?')

  for (const raw of items as Array<Record<string, unknown>>) {
    const goodsId = readPositiveNumber(raw?.goodsId)
    if (!goodsId) throw createValidationError('销售明细必须关联商品')
    const goods = findGoods.get(goodsId) as { code: string; spec: string; unit: string; brand: string } | undefined
    if (!goods) throw createValidationError(`商品不存在（ID:${goodsId}）`)

    const colorCode = normalizeColorCode(raw?.colorCode, db)
    // 开单时选的库位，过账从这一处扣（不够才按先进先出从别处补）；空串 = 不指定。
    // 同一商品可以开几行（同色号同库位也行，2026-10-25）：各行各自扣，超量拦截按色号合计
    const location = resolveStorageLocation(db, raw?.location, String(goods.code ?? ''))

    const qty = roundQty(readNumber(raw?.qty))
    if (!(qty > 0)) throw createValidationError(`${goods.code} 的数量必须大于 0`)

    // 单价允许为 0（赠品、样品），但不允许为负
    const priceCents = raw?.priceCents !== undefined
      ? Math.trunc(readNumber(raw.priceCents))
      : moneyToCents(raw?.price ?? 0)
    if (priceCents < 0) throw createValidationError(`${goods.code} 的单价不能为负`)

    const source = String(raw?.priceSource ?? 'MANUAL').trim().toUpperCase()
    const priceSource: PriceSource =
      source === 'TIER' || source === 'LAST_CUSTOMER' || source === 'LAST_GLOBAL' ? source : 'MANUAL'

    // 编号、规格、单位一律取商品档案，不用客户端传的——传错了单据上印的编号
    // 就和实际扣库存的商品对不上，而且事后从流水上看不出来（客户也是按这个原则从账本反查）
    insert.run(
      orderId, goodsId,
      String(goods.code ?? ''),
      salesItemSpec(goods),
      colorCode,
      String(goods.unit ?? ''),
      qty, priceCents, Math.round(priceCents * qty),
      priceSource, String(raw?.priceSourceNote ?? '').trim(),
      String(raw?.remark ?? '').trim(),
      readPositiveNumber(raw?.sourceItemId) ?? 0,
      location,
    )
  }
}

/** 单据上的规格栏：「规格 品牌」，与开单界面（SalesOrderItemsEditor）的显示一致 */
export function salesItemSpec(goods: { spec?: unknown; brand?: unknown }) {
  return [String(goods.spec ?? '').trim(), String(goods.brand ?? '').trim()].filter(Boolean).join(' ')
}

/**
 * 汇总从明细和费用现算并回写，不做增量——增量一旦漂了就再也对不齐。
 * 出库、退货共用：合计 = 货款 + 费用。费用可以是负数，但合计不能被扣成负数。
 */
export function recalcTotals(db: AppDatabase, orderId: number) {
  const row = db.prepare(`
    SELECT COALESCE(SUM(amount_cents), 0) AS amount, COALESCE(SUM(qty), 0) AS qty
    FROM sales_order_items WHERE order_id = ?
  `).get(orderId) as { amount: number; qty: number }
  const fee = db.prepare('SELECT COALESCE(SUM(amount_cents), 0) AS cents FROM sales_order_fees WHERE order_id = ?')
    .get(orderId) as { cents: number }
  const feeCents = Math.trunc(Number(fee.cents ?? 0))
  const totalCents = Math.trunc(Number(row.amount ?? 0)) + feeCents
  if (totalCents < 0) {
    const hasDeposit = Boolean(db.prepare('SELECT 1 FROM sales_order_fees WHERE order_id = ? AND deposit_id IS NOT NULL').get(orderId))
    throw createValidationError(hasDeposit
      ? `${SALES_DEPOSIT_FEE_NAME}超过了本单金额：定金只能整笔抵扣，请换一笔定金或先在「定金管理」里处理`
      : '加上单据费用后金额合计成了负数，请检查费用金额')
  }
  db.prepare('UPDATE sales_orders SET total_cents = ?, fee_cents = ?, total_qty = ?, updated_at = ? WHERE id = ?')
    .run(totalCents, feeCents, roundQty(Number(row.qty ?? 0)), nowLocal(), orderId)
}

/**
 * `<前缀>-YYYYMMDD-NNNN`，按单据日期。出库用 XSCKD、退货用 XSTHD。
 *
 * 号段与现有每日流水里的 `account_entries.subject` 同源——那边已经跑了 3 个月、
 * 有 477 个 XSCKD 号。所以生成时**要避开账目里已经用掉的号**，否则两边会撞。
 * 欠款流水（`debt_transactions.order_no`）同样共用这个号段，也要避开：
 * 撞上了会让「过账后记欠款」那一步被唯一性校验拒掉。
 */
function buildSalesNo(db: AppDatabase, date: string, docPrefix = SALES_OUT_PREFIX) {
  const datePart = (date || nowLocal().slice(0, 10)).replace(/-/g, '')
  const prefix = `${docPrefix}-${datePart}-`

  const lastOrder = db.prepare(
    'SELECT order_no FROM sales_orders WHERE order_no LIKE ? ORDER BY order_no DESC LIMIT 1',
  ).get(`${prefix}%`) as { order_no?: string } | undefined
  // 账目模块的历史单号也要避开——两边共用一个号段
  const lastEntry = db.prepare(
    'SELECT subject FROM account_entries WHERE subject LIKE ? ORDER BY subject DESC LIMIT 1',
  ).get(`${prefix}%`) as { subject?: string } | undefined

  const lastDebt = db.prepare(
    'SELECT order_no FROM debt_transactions WHERE order_no LIKE ? ORDER BY order_no DESC LIMIT 1',
  ).get(`${prefix}%`) as { order_no?: string } | undefined

  const seqOf = (value?: string) => (value ? Number(value.slice(prefix.length)) || 0 : 0)
  let seq = Math.max(
    seqOf(lastOrder?.order_no),
    seqOf(lastEntry?.subject),
    seqOf(lastDebt?.order_no),
  )

  const orderExists = db.prepare('SELECT 1 FROM sales_orders WHERE order_no = ?')
  const entryExists = db.prepare('SELECT 1 FROM account_entries WHERE subject = ?')
  // 欠款流水的单号有唯一性校验（assertUniqueDebtOrderNo），撞上了会让
  // 「过账后记一笔欠款」那一步被拒——而那时库存已经扣了，退不回去
  const debtExists = db.prepare('SELECT 1 FROM debt_transactions WHERE order_no = ?')
  for (let attempt = 0; attempt < 500; attempt += 1) {
    seq += 1
    const candidate = prefix + String(seq).padStart(4, '0')
    if (!orderExists.get(candidate) && !entryExists.get(candidate) && !debtExists.get(candidate)) {
      return candidate
    }
  }
  throw createValidationError('当日单号已用尽')
}

/**
 * 退货单过账前按地址再核一次可退量。
 *
 * 建草稿时算的可退量只看**已过账**的退货——两张草稿同时开，可能占用同一批
 * 可退量；草稿放着的这段时间里，原出库单也可能被红冲了。任何一种情况下过账，
 * 都会退出比卖出去还多的货。所以过账这一刻按最新数据重算，不信草稿当时的结果。
 */
function assertReturnWithinLedger(db: AppDatabase, row: Record<string, unknown>, items: Record<string, unknown>[]) {
  // 散客退货不限制是否买过、不限数量（见 salesReturn.ts 的 resolveReturnLines）
  if (isWalkInCustomerId(db, Number(row.customer_id ?? 0))) return
  const qtyMap = getLedgerLineQty(db, Number(row.ledger_id ?? 0), Number(row.id))
  // 同一「编号 × 色号」可以按库位分几行退（2026-10-23），按色号合计再比。
  // 只核「按出货记录退」的部分（数量 − 无出货记录的数量）：无记录的部分本来就不限
  const wanted = new Map<string, { code: string; colorCode: string; qty: number }>()
  for (const item of items) {
    const colorCode = String(item.color_code ?? 'DF')
    const key = `${Number(item.goods_id)}|${colorCode}`
    const tracked = roundQty(Number(item.qty ?? 0) - Number(item.untracked_qty ?? 0))
    const hit = wanted.get(key)
    if (hit) hit.qty = roundQty(hit.qty + tracked)
    else wanted.set(key, { code: String(item.code ?? ''), colorCode, qty: tracked })
  }
  for (const [key, item] of wanted) {
    const colorCode = item.colorCode
    const line = qtyMap.get(key) ?? { sold: 0, returned: 0 }
    const left = roundQty(line.sold - line.returned)
    const qty = item.qty
    if (qty > left) {
      // 不在过账时悄悄改成「无出货记录」：出货记录变少多半是原单开错被红冲了，要人看一眼
      throw createValidationError(
        `${String(item.code ?? '')}（色号 ${displayColorCode(db, colorCode)}）这个地址现在对得上出货记录的只剩 ${left}，`
        + `这张草稿按出货记录退 ${qty}——开草稿之后，有别的退货单过账了，或者原出库单被红冲了。`
        + '请打开这张退货草稿重新保存（对不上的部分会记成无出货记录）后再过账',
      )
    }
  }
}

export function roundQty(value: number): number {
  return Math.round(value * 10000) / 10000
}

export function rowToOrder(row: Record<string, unknown>): SalesOrder {
  return {
    id: Number(row.id),
    orderNo: String(row.order_no ?? ''),
    date: String(row.date ?? ''),
    status: String(row.status ?? 'DRAFT') as SalesOrderStatus,
    docType: String(row.doc_type ?? 'OUT') as SalesDocType,
    sourceOrderId: Number(row.source_order_id ?? 0),
    sourceOrderNo: String(row.source_order_no ?? ''),
    sourceDocType: String(row.source_doc_type ?? '') as SalesDocType | '',
    reversedById: Number(row.reversed_by_id ?? 0),
    reversedByNo: String(row.reversed_by_no ?? ''),
    reason: String(row.reason ?? ''),
    returnSourceNos: String(row.return_source_nos ?? '')
      .split(',').map(no => no.trim()).filter(Boolean).sort(),
    debtState: String(row.debt_state ?? 'na') as SalesDebtState,
    debtCents: Number(row.debt_cents ?? 0),
    ledgerSettled: row.ledger_balance_cents != null && Number(row.ledger_balance_cents) === 0,
    customerId: Number(row.customer_id ?? 0),
    customerName: String(row.customer_name ?? ''),
    isWalkIn: Number(row.is_walk_in ?? 0) === 1,
    ledgerId: Number(row.ledger_id ?? 0),
    // 以前的散客单（和散客退货单）地址是内置账本的占位「零售（散客）」，不是真的送货地址，按没填处理
    address: Number(row.is_walk_in ?? 0) === 1 && String(row.address ?? '') === WALK_IN_LEDGER_ADDRESS
      ? ''
      : String(row.address ?? ''),
    recipient: String(row.recipient ?? ''),
    recipientPhone: String(row.recipient_phone ?? ''),
    warehouseId: Number(row.warehouse_id ?? 0),
    warehouseName: String(row.warehouse_name ?? ''),
    totalCents: Number(row.total_cents ?? 0),
    feeCents: Number(row.fee_cents ?? 0),
    depositCents: Number(row.deposit_cents ?? 0),
    fees: JSON.parse(String(row.fees_json ?? '[]')) as SalesOrderFee[],
    totalQty: Number(row.total_qty ?? 0),
    remark: String(row.remark ?? ''),
    paymentMethod: String(row.payment_method ?? ''),
    paymentMethods: String(row.payment_methods_text ?? '').split('\u001f').filter(Boolean),
    paidCents: Number(row.paid_cents ?? 0),
    roundOffCents: Number(row.round_off_cents ?? 0),
    paidDate: String(row.paid_date ?? ''),
    paidAt: String(row.paid_at ?? ''),
    paidBy: Number(row.paid_by ?? 0),
    paidByName: String(row.paid_by_name ?? ''),
    createdBy: Number(row.created_by ?? 0),
    createdByName: String(row.created_by_name ?? ''),
    postedBy: Number(row.posted_by ?? 0),
    postedByName: String(row.posted_by_name ?? ''),
    postedAt: String(row.posted_at ?? ''),
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
    itemCount: Number(row.item_count ?? 0),
    itemSummaries: JSON.parse(String(row.item_summaries_json ?? '[]')) as SalesOrderItemSummary[],
    untrackedQty: Number(row.untracked_qty ?? 0),
    ...rowToMoreInfo(row),
  }
}

export function rowToItem(row: Record<string, unknown>): SalesOrderItem {
  const pickedLocations = parseLocationRows(row.picked_locations)
  return {
    id: Number(row.id),
    sourceItemId: Number(row.source_item_id ?? 0),
    goodsId: Number(row.goods_id ?? 0),
    code: String(row.code ?? ''),
    spec: String(row.spec ?? ''),
    colorCode: String(row.color_code ?? 'DF'),
    unit: String(row.unit ?? ''),
    qty: Number(row.qty ?? 0),
    priceCents: Number(row.price_cents ?? 0),
    amountCents: Number(row.amount_cents ?? 0),
    priceSource: String(row.price_source ?? 'MANUAL') as PriceSource,
    priceSourceNote: String(row.price_source_note ?? ''),
    remark: String(row.remark ?? ''),
    location: String(row.location ?? ''),
    pickedLocations,
    pickedLocation: pickedLocationText(pickedLocations),
    untrackedQty: Number(row.untracked_qty ?? 0),
    ...(row.spec_id !== undefined ? { specId: Number(row.spec_id ?? 0) } : {}),
    ...(row.goods_spec !== undefined ? { goodsSpec: String(row.goods_spec ?? '') } : {}),
  }
}
