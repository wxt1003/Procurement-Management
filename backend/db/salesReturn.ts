/**
 * 销售退货（XSTHD）与销售单红冲。
 *
 * 两件事都会让库存回补，但**业务含义完全不同，用错会让报表失真**：
 *
 * · **退货** = 货真的出去过，客户又退回来。计入销售统计（负数），
 *   原单保持「已过账」不变灰，可以部分退、可以多次退。
 * · **红冲** = 这张单从头到尾就是个错误（开错客户 / 开错编号 / 重复开单）。
 *   不计入销售统计（原单与冲销单互相抵消），原单永久只读，
 *   **只能整单冲，不能部分冲**。
 *
 * 一句话判断：「货真的出去过又回来了」→ 退货；「这张单就是个错误」→ 红冲。
 *
 * **退货按地址开、不分摊到出库单**（2026-09-30 按用户实际业务改）：一个工地完工后
 * 余料一起退回，跨很多张销售单。可退量按「地址 × 编号 × 色号」汇总（累计已售 − 已退）；
 * 单价默认取这个地址最近一次出货的价，退货员可以改。每行记一份「来源原单」快照
 * （sales_return_sources），只用于追溯，不参与可退量计算。
 *
 * 建单在这里，**过账仍走 `sales.ts` 的 `postSalesOrder()`**——负库存策略、
 * 幂等唯一索引、单号分配、过账前的可退量复核都在那一条路径上，不在这里另开一条。
 *
 * 依赖方向：goods ← stock ← pricing ← sales ← salesReturn。
 */
import {
  type SalesReturnInput,
  type SalesReversalInput,
} from '../models'
import {
  type AppDatabase,
  createValidationError,
  escapeHtml,
  nowLocal,
  readNumber,
  readPositiveNumber,
  normalizeIsoDate,
} from './core'
import {
  writeLog,
} from './log'
import { normalizeMoreInfo, writeMoreInfo } from './salesMoreInfo'
import { resolvePrice, type PriceSource } from './pricing'
import { primaryLocationOf } from './stockLocation'
import { resolveStorageLocation } from './storageLocation'
import {
  getLedgerLineQty,
  getSalesOrder,
  postSalesOrder,
  recalcTotals,
  requireDraft,
  roundQty,
  type SalesOrder,
} from './sales'
import {
  replaceOrderFees,
  writeOrderFees,
} from './salesFee'
import { releaseOrderDeposits } from './salesDeposit'
import { revertSalesPayments, salesPaymentEntryDates } from './money/salesPaymentEntries'
import { applyOrderPayments } from './salesPayment'
import {
  getDefaultWarehouseId,
  getStockBalanceQty,
  normalizeColorCode,
} from './stock'
import { displayColorCode } from './stockAlertRules'
import { deleteDebtTransaction, isWalkInLedgerId } from './money/debt'

/* ── 按地址准备退货 ───────────────────────────────────────── */

/**
 * 退货按**地址**开，不按单张销售单开。
 *
 * 实际业务是一个工地服务过程中开很多张销售单，完工后余料一起退回——退回的货
 * 天然跨很多张单。要退货员先找出所有原单、再逐张点退货，既费事又容易漏；
 * 打印时 5 个编号还可能拆成 5 张退货单。所以：
 *
 * · 退货员只看到这个地址「卖出过什么、还能退多少」，按「编号 × 色号」汇总；
 * · 填的是「这个编号退多少、按什么价退」，不追究出自哪一张原单；
 * · 一次退货只出一张 XSTHD 单。
 *
 * 为什么是地址而不是客户：欠款按地址账本记，退货冲减欠款也必须落到具体地址上。
 */
export interface ReturnSourceLine {
  /** 原出库单明细行 */
  sourceItemId: number
  orderId: number
  orderNo: string
  date: string
  soldQty: number
  priceCents: number
}

export interface LedgerReturnableLine {
  /** 商品档案的品牌（显示「规格 / 品牌」用） */
  brand: string
  /** 该批次在 warehouseId 仓库里的库位，没记过是空串 */
  location: string
  /** 商品当前绑定的规格 id（0 = 跟随尺寸默认），显示折合用 */
  specId: number
  /** 商品档案上的规格（不含品牌），折合按它匹配尺寸；spec 是出库行上「规格 + 品牌」的快照 */
  goodsSpec: string
  goodsId: number
  code: string
  spec: string
  unit: string
  /** 批次。只能退回卖出过的批次 */
  colorCode: string
  soldQty: number
  returnedQty: number
  returnableQty: number
  /** 该批次在 warehouseId 仓库里的当前结存（不分库位），候选浮层显示用 */
  stockQty: number
  /** 默认退货单价：这个地址最近一次出货的单价 */
  lastPriceCents: number
  lastOrderNo: string
  /** 来源原单，**最近的在前**。只用于追溯和取默认单价 */
  sources: ReturnSourceLine[]
}

export interface LedgerReturnable {
  ledgerId: number
  customerId: number
  customerName: string
  address: string
  /** 已归档的账本也能退货（工地完工 → 退余料 → 归档，顺序不一定），只是不能再冲减欠款 */
  ledgerStatus: string
  lines: LedgerReturnableLine[]
  totalReturnableQty: number
}

/**
 * 列出这个地址卖出过、还能退的「编号 × 色号」。
 * `code`：只列编号含这段文字的（不区分大小写）。散客地址上是所有散客的出库记录，量大又没有「这位顾客」的概念，
 * 界面不整表载入，开单员输入编号再按编号查；建单 / 改单的校验仍然按整个地址算，不受这个过滤影响。
 */
export function prepareLedgerReturn(
  db: AppDatabase,
  ledgerId: number,
  code?: unknown,
  warehouseId?: number,
): LedgerReturnable {
  const id = readPositiveNumber(ledgerId) ?? 0
  const codeFilter = String(code ?? '').trim()
  if (!id) throw createValidationError('请先选择送货地址')
  const ledger = db.prepare(`
    SELECT l.id, l.customer_id, l.address, l.status, c.name AS customer_name
    FROM debt_ledgers l LEFT JOIN debt_customers c ON c.id = l.customer_id
    WHERE l.id = ?
  `).get(id) as Record<string, unknown> | undefined
  if (!ledger) throw createValidationError(`地址账本不存在（ID:${id}）`)

  // 只列已过账、没被红冲的出库单：草稿的货没出去过，红冲的单等于从没发生
  const soldRows = db.prepare(`
    SELECT i.id AS item_id, i.goods_id, i.code, i.spec, i.unit, i.color_code, i.qty, i.price_cents,
           o.id AS order_id, o.order_no, o.date
    FROM sales_order_items i
    JOIN sales_orders o ON o.id = i.order_id
    WHERE o.ledger_id = ? AND o.doc_type = 'OUT' AND o.status = 'POSTED' AND o.reversed_by_id = 0
      ${codeFilter ? "AND i.code LIKE ? ESCAPE '\\'" : ''}
    ORDER BY o.date DESC, o.id DESC, i.id DESC
  `).all(...(codeFilter ? [id, `%${codeFilter.replace(/[\\%_]/g, ch => `\\${ch}`)}%`] : [id])) as Record<string, unknown>[]
  const qtyMap = getLedgerLineQty(db, id)

  const groups = new Map<string, LedgerReturnableLine>()
  for (const row of soldRows) {
    const goodsId = Number(row.goods_id)
    const colorCode = String(row.color_code ?? 'DF')
    const key = `${goodsId}|${colorCode}`
    let line = groups.get(key)
    if (!line) {
      const qty = qtyMap.get(key) ?? { sold: 0, returned: 0 }
      // soldRows 按「最近的在前」排，第一次碰到的就是最近一次出货
      line = {
        goodsId,
        code: String(row.code ?? ''),
        spec: String(row.spec ?? ''),
        brand: '',
        location: '',
        specId: 0,
        goodsSpec: '',
        unit: String(row.unit ?? ''),
        colorCode,
        soldQty: qty.sold,
        returnedQty: qty.returned,
        returnableQty: roundQty(qty.sold - qty.returned),
        stockQty: 0,
        lastPriceCents: Number(row.price_cents ?? 0),
        lastOrderNo: String(row.order_no ?? ''),
        sources: [],
      }
      groups.set(key, line)
    }
    line.sources.push({
      sourceItemId: Number(row.item_id),
      orderId: Number(row.order_id),
      orderNo: String(row.order_no ?? ''),
      date: String(row.date ?? ''),
      soldQty: roundQty(Number(row.qty ?? 0)),
      priceCents: Number(row.price_cents ?? 0),
    })
  }

  const lines = [...groups.values()].sort((a, b) =>
    a.code.localeCompare(b.code) || a.colorCode.localeCompare(b.colorCode))
  // 规格、品牌、绑定的规格取商品档案，库位取该批次在退回仓库里的库位（没传仓库就用默认仓库）。
  // 规格不能沿用出库单上存的那段文字：那是「规格 品牌」拼好的、按出库那一刻的档案存的——
  // 出库后才补的品牌显示不出来，前端再拼一次档案品牌又会重复（2026-10-21）。保存退货单时后端同样按档案重算。
  const wh = readPositiveNumber(warehouseId) ?? getDefaultWarehouseId(db)
  const findGoodsInfo = db.prepare('SELECT brand, spec, COALESCE(spec_id, 0) AS spec_id FROM goods WHERE id = ?')
  for (const line of lines) {
    const goods = findGoodsInfo.get(line.goodsId) as { brand?: string; spec?: string; spec_id?: number } | undefined
    if (goods) line.spec = String(goods.spec ?? '')
    line.brand = String(goods?.brand ?? '')
    line.goodsSpec = String(goods?.spec ?? '')
    line.specId = Number(goods?.spec_id ?? 0)
    // 退回的货放进这批货最近进货的那一处（过账时库存同样这么记，见 db/stockLocation.ts）
    line.location = primaryLocationOf(db, line.goodsId, line.colorCode, wh)
    line.stockQty = roundQty(getStockBalanceQty(db, line.goodsId, line.colorCode, wh))
  }
  return {
    ledgerId: id,
    customerId: Number(ledger.customer_id ?? 0),
    customerName: String(ledger.customer_name ?? ''),
    address: String(ledger.address ?? ''),
    ledgerStatus: String(ledger.status ?? 'ACTIVE'),
    lines,
    totalReturnableQty: roundQty(lines.reduce((sum, line) => sum + Math.max(0, line.returnableQty), 0)),
  }
}

/* ── 建 / 改退货单 ────────────────────────────────────────── */

/**
 * 按地址开一张销售退货草稿。
 *
 * 1. 任何商品都能退、不限数量（2026-10-24）：对不上这个地址新系统出货记录的部分记成无出货记录，
 *    见 resolveReturnLines。
 * 2. 单价不传：有出货记录的取这个地址最近一次出货价，没有的取客户现在的售价；
 *    传了就按传的（允许为 0，不允许为负）。
 *
 * 退货原因选填，95% 的情况是「完工退货」。
 */
export function createSalesReturn(db: AppDatabase, input: SalesReturnInput): SalesOrder {
  const create = db.transaction((data: SalesReturnInput) => {
    const ledgerId = readPositiveNumber(data.ledgerId) ?? 0
    if (!ledgerId) throw createValidationError('请先选择送货地址——退货按地址开')
    const rows = resolveReturnLines(db, ledgerId, data.lines)

    const ledger = db.prepare(`
      SELECT l.id, l.customer_id, l.address, l.recipient, l.recipient_phone,
             c.name AS customer_name
      FROM debt_ledgers l LEFT JOIN debt_customers c ON c.id = l.customer_id
      WHERE l.id = ?
    `).get(ledgerId) as Record<string, unknown>

    const reason = String(data.reason ?? '').trim()
    // 散客共用一个内置账本，账本上的地址、收货人只是占位；送货地址、退货人、电话由开单员现场填
    const walkIn = isWalkInLedgerId(db, ledgerId)
    const address = walkIn ? String(data.address ?? '').trim() : String(ledger.address ?? '')
    const recipient = walkIn ? String(data.recipient ?? '').trim() : String(ledger.recipient ?? '')
    const recipientPhone = walkIn ? String(data.recipientPhone ?? '').trim() : String(ledger.recipient_phone ?? '')
    const now = nowLocal()
    const result = db.prepare(`
      INSERT INTO sales_orders
        (order_no, date, status, doc_type, source_order_id, reason,
         customer_id, customer_name, ledger_id, address, recipient, recipient_phone,
         warehouse_id, total_cents, total_qty, remark, created_by, created_at, updated_at)
      VALUES ('', ?, 'DRAFT', 'RETURN', 0, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?)
    `).run(
      normalizeIsoDate(data.date),
      reason,
      Number(ledger.customer_id ?? 0), String(ledger.customer_name ?? ''), ledgerId,
      address, recipient, recipientPhone,
      readPositiveNumber(data.warehouseId) || getDefaultWarehouseId(db),
      String(data.remark ?? '').trim(),
      readPositiveNumber(data.operatorId) ?? 0, now, now,
    )
    const orderId = Number(result.lastInsertRowid)
    writeMoreInfo(db, orderId, normalizeMoreInfo(db, data))
    writeReturnItems(db, orderId, rows)
    replaceOrderFees(db, orderId, data.fees)
    recalcTotals(db, orderId)
    applyOrderPayments(db, orderId, data, { isReturn: true })

    writeLog(
      db,
      `新建销售退货草稿：<strong>${escapeHtml(String(ledger.customer_name ?? ''))}</strong>`
      + ` · ${escapeHtml(address)}，${rows.length} 行`
      + (reason ? `，原因：${escapeHtml(reason)}` : ''),
      'other',
    )
    return getSalesOrder(db, orderId)
  })
  return create(input)
}

/**
 * 改退货草稿：日期、原因、备注、明细（数量与单价）。地址不能改——换地址等于换一张单，
 * 可退清单、来源原单、欠款冲减的账本全都跟着变，删了重开更不容易出错。
 */
export function updateSalesReturn(db: AppDatabase, id: number, input: SalesReturnInput): SalesOrder {
  const update = db.transaction((orderId: number, data: SalesReturnInput) => {
    const before = requireDraft(db, orderId, '修改')
    if (String(before.doc_type ?? '') !== 'RETURN') throw createValidationError('这张单不是退货单')
    const ledgerId = Number(before.ledger_id ?? 0)
    const requested = readPositiveNumber(data.ledgerId)
    if (requested && requested !== ledgerId) {
      throw createValidationError('退货单的地址不能修改，请删除这张草稿后重新开')
    }

    db.prepare(`
      UPDATE sales_orders SET date = ?, reason = ?, remark = ?, warehouse_id = ?, updated_at = ? WHERE id = ?
    `).run(
      normalizeIsoDate(data.date ?? before.date),
      data.reason === undefined ? String(before.reason ?? '') : String(data.reason ?? '').trim(),
      data.remark === undefined ? String(before.remark ?? '') : String(data.remark ?? '').trim(),
      readPositiveNumber(data.warehouseId) ?? Number(before.warehouse_id ?? 0),
      nowLocal(), orderId,
    )
    writeMoreInfo(db, orderId, normalizeMoreInfo(db, data, before))
    // 散客退货单的送货地址、退货人、电话可以改（账本没变，只是现场填的）；普通客户的跟着账本，不能改
    if (isWalkInLedgerId(db, ledgerId)) {
      if (data.address !== undefined) {
        db.prepare('UPDATE sales_orders SET address = ? WHERE id = ?').run(String(data.address ?? '').trim(), orderId)
      }
      if (data.recipient !== undefined) {
        db.prepare('UPDATE sales_orders SET recipient = ? WHERE id = ?').run(String(data.recipient ?? '').trim(), orderId)
      }
      if (data.recipientPhone !== undefined) {
        db.prepare('UPDATE sales_orders SET recipient_phone = ? WHERE id = ?').run(String(data.recipientPhone ?? '').trim(), orderId)
      }
    }
    if (data.lines !== undefined) {
      const rows = resolveReturnLines(db, ledgerId, data.lines)
      // 来源快照挂在明细行上，ON DELETE CASCADE 一起清掉
      db.prepare('DELETE FROM sales_order_items WHERE order_id = ?').run(orderId)
      writeReturnItems(db, orderId, rows)
    }
    replaceOrderFees(db, orderId, data.fees)
    recalcTotals(db, orderId)
    applyOrderPayments(db, orderId, data, { isReturn: true })
    return getSalesOrder(db, orderId)
  })
  return update(id, input)
}

type ResolvedReturnLine = {
  line: LedgerReturnableLine
  /** 退回的货放到哪个库位（开单员选的），空串 = 放进这批货最近进货的那一处 */
  location: string
  qty: number
  /** 其中对不上这个地址出货记录的数量（老系统时期卖的货、超出可退量的部分） */
  untrackedQty: number
  priceCents: number
  priceSource: PriceSource
  priceSourceNote: string
  remark: string
}

/**
 * 逐行校验退货请求，没填退货量的行直接跳过，不当成错误。
 *
 * **所有客户都能退任何商品、不限数量**（2026-10-24 用户定）：新系统接替老进销存，老客户在新系统里
 * 没有出货记录，按出货记录卡死就开不了退货单；老系统认人只能靠电话、编号名称也变过，对不上来源。
 * 所以每行拆成两部分：
 * · 对得上这个地址新系统出货记录的（同一「编号 × 色号」各库位行合计 ≤ 可退量）——照旧算「已退」；
 * · 对不上的（从没卖过的编号、超出可退量的部分）记成**无出货记录**（untracked_qty）：照常回补库存、
 *   退款 / 冲欠款，但不算进地址的「已退」，不占新系统出货的可退量、不挡出库单红冲。
 * 散客同样这么记（散客本来就不限）。
 *
 * 单价不传时：有出货记录的取这个地址最近一次出货价；这个地址从没卖过的取客户现在的售价（同开出库单的取价链）。
 */
function resolveReturnLines(db: AppDatabase, ledgerId: number, lines: unknown): ResolvedReturnLine[] {
  const prepared = prepareLedgerReturn(db, ledgerId)
  const lineMap = new Map(prepared.lines.map(line => [`${line.goodsId}|${line.colorCode}`, line]))
  const findGoods = db.prepare('SELECT id, code, spec, unit FROM goods WHERE id = ?')
  const requested = Array.isArray(lines) ? lines as Array<Record<string, unknown>> : []

  /** 同一「编号 × 色号」各行已经用掉的有记录可退量（按行的先后分配） */
  const trackedByColor = new Map<string, number>()
  const rows: ResolvedReturnLine[] = []
  for (const raw of requested) {
    const qty = roundQty(readNumber(raw?.qty))
    if (!(qty > 0)) continue

    const goodsId = readPositiveNumber(raw?.goodsId) ?? 0
    const colorCode = normalizeColorCode(raw?.colorCode, db)
    const key = `${goodsId}|${colorCode}`
    const sold = lineMap.get(key)
    let line = sold
    if (!line) {
      // 这个地址在新系统里没卖过：老系统时期卖的货，按商品档案建一行，整行都是无出货记录
      const goods = findGoods.get(goodsId) as { id: number; code: string; spec: string; unit: string } | undefined
      if (!goods) throw createValidationError(`商品不存在（ID:${goodsId}）`)
      line = {
        goodsId, code: String(goods.code ?? ''), spec: String(goods.spec ?? ''), brand: '', location: '', specId: 0, goodsSpec: '', unit: String(goods.unit ?? ''), colorCode,
        soldQty: 0, returnedQty: 0, returnableQty: 0, stockQty: 0, lastPriceCents: 0, lastOrderNo: '', sources: [],
      }
    }
    // 退回的货放到哪一处。同一商品可以开几行（同色号同库位也行，2026-10-25）
    const location = resolveStorageLocation(db, raw?.location, line.code)

    // 有记录可退量按行的先后分给同色号各行，分不到的就是无出货记录
    const usedTracked = trackedByColor.get(key) ?? 0
    const tracked = roundQty(Math.max(0, Math.min(qty, Math.max(0, line.returnableQty) - usedTracked)))
    trackedByColor.set(key, roundQty(usedTracked + tracked))
    const untrackedQty = roundQty(qty - tracked)

    // 默认单价：有出货记录取上次出货价；没有的取客户现在的售价，取不到为 0
    const current = sold ? null : resolvePrice(db, prepared.customerId, goodsId)
    const defaultCents = sold ? line.lastPriceCents : (current?.priceCents ?? 0)
    const hasPrice = raw?.priceCents !== undefined && raw?.priceCents !== null && raw?.priceCents !== ''
    const priceCents = hasPrice ? Math.trunc(readNumber(raw.priceCents)) : defaultCents
    if (!Number.isFinite(priceCents) || priceCents < 0) {
      throw createValidationError(`${line.code}（色号 ${displayColorCode(db, colorCode)}）的退货单价不能为负`)
    }
    // 单价来源：没改过默认价的照实记（上次出货价 / 客户现价的出处），改过的记手填
    let priceSource: PriceSource = 'MANUAL'
    let priceSourceNote = ''
    if (sold && priceCents === line.lastPriceCents) {
      priceSource = 'LAST_CUSTOMER'
      priceSourceNote = `上次出货价 · ${line.lastOrderNo}`
    } else if (current && current.priceCents != null && priceCents === current.priceCents) {
      priceSource = current.source
      priceSourceNote = current.note
    }
    const remark = String(raw?.remark ?? '').trim()
    rows.push({ line, location, qty, untrackedQty, priceCents, priceSource, priceSourceNote, remark })
  }
  if (rows.length === 0) throw createValidationError('没有填任何退货量')
  return rows
}

/**
 * 落明细与来源快照。单头合计由调用方随后 recalcTotals（要连同费用一起算）。
 * 无出货记录的行没有来源原单，不写来源快照。
 */
function writeReturnItems(db: AppDatabase, orderId: number, rows: ResolvedReturnLine[]) {
  const insertItem = db.prepare(`
    INSERT INTO sales_order_items
      (order_id, goods_id, code, spec, color_code, unit, qty,
       price_cents, amount_cents, price_source, price_source_note, remark, source_item_id, location, untracked_qty)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
  `)
  const insertSource = db.prepare(`
    INSERT OR IGNORE INTO sales_return_sources (return_item_id, source_order_id, seq) VALUES (?, ?, ?)
  `)

  for (const { line, location, qty, untrackedQty, priceCents, priceSource, priceSourceNote, remark } of rows) {
    const amountCents = Math.round(priceCents * qty)
    const itemId = Number(insertItem.run(
      orderId, line.goodsId, line.code, line.spec, line.colorCode, line.unit, qty,
      priceCents, amountCents, priceSource, priceSourceNote, remark, location, untrackedQty,
    ).lastInsertRowid)
    const orderIds = [...new Set(line.sources.map(source => source.orderId))]
    orderIds.forEach((sourceOrderId, seq) => insertSource.run(itemId, sourceOrderId, seq))
  }
}

/* ── 红冲 ─────────────────────────────────────────────────── */

export interface SalesReversalPreview {
  order: SalesOrder
  /**
   * 红冲后各行的库存变动。冲退货单是把货再扣出去，附当前结存——
   * 退回来的货可能已经又卖掉了，**结存不足的行会把库存打负**
   */
  stockLines: Array<{ code: string; colorCode: string; qty: number; balanceQty?: number; willGoNegative?: boolean }>
  /** 冲销后会转负的行数（只有冲退货单才可能 > 0） */
  negativeLineCount: number
  hasPaymentEntries: boolean
  /** 红冲时从原地址账本撤销的欠款或退货冲减。 */
  linkedDebts: Array<{ id: number; ledgerId: number; address: string; amountCents: number; date: string }>
}

function linkedSalesDebts(db: AppDatabase, order: SalesOrder): SalesReversalPreview['linkedDebts'] {
  return db.prepare(`
    SELECT t.id, t.ledger_id AS ledgerId, t.amount_cents AS amountCents, t.date, l.address
    FROM debt_transactions t JOIN debt_ledgers l ON l.id = t.ledger_id
    WHERE t.ledger_id = ? AND t.order_no = ? AND t.type = 'DEBT' AND COALESCE(t.deleted_at, '') = ''
    ORDER BY t.id
  `).all(order.ledgerId, order.orderNo) as SalesReversalPreview['linkedDebts']
}

/**
 * 红冲预检。**把后果摆出来再让人确认**，而不是点完才发现库存被改了。
 */
export function previewSalesReversal(db: AppDatabase, orderId: number): SalesReversalPreview {
  const order = getSalesOrder(db, orderId)
  assertReversableOrder(db, order)

  const deducts = order.docType === 'RETURN'
  // 同一「编号 × 色号」可以有几行（按库位分，或同一处开了几行）：按行的先后累计扣，
  // 每行看的是扣完前面几行之后剩的结存——单看每行都够、合起来不够的也要标出来
  const deducted = new Map<string, number>()
  const stockLines = (order.items ?? []).map(item => {
    const qty = roundQty(item.qty)
    if (!deducts) return { code: item.code, colorCode: item.colorCode, qty }
    const key = `${item.goodsId}|${item.colorCode}`
    const used = deducted.get(key) ?? 0
    deducted.set(key, roundQty(used + qty))
    const balanceQty = roundQty(getStockBalanceQty(db, item.goodsId, item.colorCode, order.warehouseId) - used)
    return { code: item.code, colorCode: item.colorCode, qty, balanceQty, willGoNegative: roundQty(balanceQty - qty) < 0 }
  })

  return {
    order,
    stockLines,
    negativeLineCount: stockLines.filter(line => line.willGoNegative).length,
    hasPaymentEntries: salesPaymentEntryDates(db, order.id).length > 0,
    linkedDebts: linkedSalesDebts(db, order),
  }
}

/**
 * 整单红冲：生成一张反向冲销单并立即过账，原单标记为「已红冲」后永久只读。
 * 出库单、退货单都能冲：冲出库单库存回补，冲退货单库存扣回（方向见 sales.ts 的 postPlanFor）；
 * 被冲的退货单不再算进地址的「已退」，那部分又可以重新退。
 *
 * **不物理删除已过账的单据**——这是审计底线。两张单互相指向
 * （冲销单的 `source_order_id` → 原单，原单的 `reversed_by_id` → 冲销单）。
 *
 * 冲销单的号是「原单号 + -R」，不占新号段：它不是一笔新业务，
 * 是对某一张具体单据的更正，号上带着原单号才看得出配对关系。
 */
export function reverseSalesOrder(
  db: AppDatabase,
  orderId: number,
  input: SalesReversalInput,
  operatorId?: number,
): { reversal: SalesOrder; original: SalesOrder; paymentDates: string[]; deletedDebtCount: number } {
  const reverse = db.transaction((id: number, data: SalesReversalInput) => {
    const order = getSalesOrder(db, id)
    assertReversableOrder(db, order)

    const reason = String(data?.reason ?? '').trim()
    if (!reason) throw createValidationError('请选择红冲原因')

    const items = order.items ?? []
    if (items.length === 0) throw createValidationError('原单没有明细，无需红冲')

    const operator = readPositiveNumber(operatorId) ?? 0
    const now = nowLocal()
    // 冲销单的日期取**今天**而不是原单日期：红冲是今天发生的更正动作，
    // 记回原单日期会让历史月份的账在结账后被改动
    const date = normalizeIsoDate(data?.date ?? now.slice(0, 10))

    const result = db.prepare(`
      INSERT INTO sales_orders
        (order_no, date, status, doc_type, source_order_id, reason,
         customer_id, customer_name, ledger_id, address, recipient, recipient_phone,
         warehouse_id, total_cents, fee_cents, total_qty, remark, created_by, created_at, updated_at)
      VALUES (?, ?, 'DRAFT', 'REVERSAL', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      `${order.orderNo}-R`, date, id, reason,
      order.customerId, order.customerName, order.ledgerId, order.address,
      order.recipient, order.recipientPhone, order.warehouseId,
      order.totalCents, order.feeCents, order.totalQty,
      String(data?.remark ?? '').trim(),
      operator, now, now,
    )
    const reversalId = Number(result.lastInsertRowid)
    // 业务员、送货信息照抄原单：红冲单是原单的更正，两张单对得上
    writeMoreInfo(db, reversalId, order)

    const insert = db.prepare(`
      INSERT INTO sales_order_items
        (order_id, goods_id, code, spec, color_code, unit, qty,
         price_cents, amount_cents, price_source, price_source_note, remark, source_item_id, location, picked_locations)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    for (const item of items) {
      // 整单原样复制。红冲只能整单冲，所以没有「选行」这回事。
      // picked_locations 抄原单行实际动过的位置：过账时照它把货原样放回（冲出库单）/ 从放回的那一处扣（冲退货单）
      insert.run(
        reversalId, item.goodsId, item.code, item.spec, item.colorCode, item.unit, item.qty,
        item.priceCents, item.amountCents, item.priceSource, item.priceSourceNote, item.remark, item.id,
        item.location, item.pickedLocations.length ? JSON.stringify(item.pickedLocations) : '',
      )
    }

    // 费用也整单照抄，冲销单的合计才和原单对得上；定金抵扣只抄金额，那笔定金放回「待抵扣」
    writeOrderFees(db, reversalId, order.fees ?? [])
    releaseOrderDeposits(db, id)
    // 成本快照照抄原单（source_item_id 指向原单明细行）；红冲单不计入毛利，留着对账用
    db.prepare(`
      UPDATE sales_order_items
      SET cost_amount_cents = (SELECT src.cost_amount_cents FROM sales_order_items src WHERE src.id = sales_order_items.source_item_id)
      WHERE order_id = ?
    `).run(reversalId)

    // 先把原单标记为已红冲再过账：过账失败（比如负库存被拒）时外层事务整个回滚，
    // 不会留下「标记了但没冲」的中间态（见下方 reverseSalesOrder 的外层事务）
    db.prepare('UPDATE sales_orders SET reversed_by_id = ?, updated_at = ? WHERE id = ?')
      .run(reversalId, now, id)

    // 单据不存在了，收款也不该存在：生成过每日流水的，流水删掉、付款登记清掉。
    // 没生成过的（这个功能之前登记的老单）不动，那时的收款是手工记的流水
    const paymentDates = salesPaymentEntryDates(db, id).length ? revertSalesPayments(db, [id], 'reversal').dates : []

    const debts = linkedSalesDebts(db, order)
    for (const debt of debts) {
      deleteDebtTransaction(db, debt.ledgerId, debt.id, operatorId)
    }
    return { reversalId, orderNo: order.orderNo, docType: order.docType, customerName: order.customerName, reason, paymentDates, deletedDebtCount: debts.length }
  })

  // 建冲销单与过账放在同一个事务里：冲退货单是扣库存，严格禁止负库存时过账会被拒，
  // 这时原单的「已红冲」标记和那张冲销草稿都要一起回滚
  const { staged, posted } = db.transaction(() => {
    const staged = reverse(orderId, input)
    // 过账走 sales.ts 的统一入口：负库存策略在那里，红冲时的拦截靠它
    return { staged, posted: postSalesOrder(db, staged.reversalId, operatorId).order }
  })()
  writeLog(
    db,
    `红冲${staged.docType === 'RETURN' ? '销售退货单' : '销售单'}：<strong>${escapeHtml(staged.orderNo)}</strong> → `
    + `<strong>${escapeHtml(posted.orderNo)}</strong>`
    + `（${escapeHtml(staged.customerName)}），原因：${escapeHtml(staged.reason)}`,
    'other',
  )
  return { reversal: posted, original: getSalesOrder(db, orderId), paymentDates: staged.paymentDates, deletedDebtCount: staged.deletedDebtCount }
}

/* ── 内部 ─────────────────────────────────────────────────── */

function assertReversableOrder(db: AppDatabase, order: SalesOrder) {
  if (order.docType !== 'OUT' && order.docType !== 'RETURN') {
    throw createValidationError('只能红冲销售出库单和销售退货单')
  }
  if (order.status !== 'POSTED') {
    throw createValidationError('只有已过账的单才需要红冲。草稿直接改或删即可')
  }
  if (order.reversedById > 0) {
    throw createValidationError(`这张单已经被 ${order.reversedByNo} 红冲过了，不能重复红冲`)
  }
  /* 只能红冲当天过账的单（2026-10-15 用户定）。红冲会删掉它的收款流水，
     删的是往日的流水，那天各付款方式的余额就和当时核对过的真实结余对不上，事后也查不出原因。
     不是当天的单开错了，请开退货单。 */
  const today = nowLocal().slice(0, 10)
  if (order.postedAt.slice(0, 10) !== today) {
    throw createValidationError(`只能红冲当天过账的单，这张单是 ${order.postedAt.slice(0, 10) || '更早'} 过账的。需要退回的话请开退货单`)
  }
  const pastPaymentDates = salesPaymentEntryDates(db, order.id).filter(date => date !== today)
  if (pastPaymentDates.length) {
    throw createValidationError(
      `这张单的${order.docType === 'RETURN' ? '退款' : '收款'}记在 ${pastPaymentDates.join('、')} 的每日流水里，`
      + '红冲会删掉往日的流水、改变当天的余额，不能红冲。需要退回的话请开退货单',
    )
  }

  /* 红冲后这个地址不能变成「退的比卖的多」。
     退货已经把那部分货加回库里了，红冲又是整单加回——两者叠加会把同一批货
     重复入账，库存凭空多出来。退货不分摊到具体出库单，所以按地址算：
     红冲之后，该地址每个「编号 × 色号」的累计出库量仍要 ≥ 已退量。
     退货草稿不算在内，它们过账时会按最新数据再核一次。
     冲退货单只会让「已退」变少，不会超退，不用核。 */
  if (order.docType !== 'OUT') return
  const qtyMap = getLedgerLineQty(db, order.ledgerId)
  const blockers: string[] = []
  // 同一「编号 × 色号」可以按库位分几行（2026-10-23），先按色号合计这张单的出库量再比
  const orderQty = new Map<string, { code: string; colorCode: string; qty: number }>()
  for (const item of order.items ?? []) {
    const key = `${item.goodsId}|${item.colorCode}`
    const hit = orderQty.get(key)
    if (hit) hit.qty = roundQty(hit.qty + item.qty)
    else orderQty.set(key, { code: item.code, colorCode: item.colorCode, qty: item.qty })
  }
  for (const [key, item] of orderQty) {
    const line = qtyMap.get(key) ?? { sold: 0, returned: 0 }
    const after = roundQty(line.sold - item.qty)
    if (line.returned > after) {
      blockers.push(`${item.code}（色号 ${displayColorCode(db, item.colorCode)}）已退 ${line.returned}，红冲后出库只剩 ${after}`)
    }
  }
  if (blockers.length > 0) {
    throw createValidationError(
      `红冲后这个地址会变成退的比卖的多——会重复入账：${blockers.join('；')}。`
      + '没退的部分如果也要退回，请开退货单。',
    )
  }
}
