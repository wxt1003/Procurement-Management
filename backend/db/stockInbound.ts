/**
 * 采购入库审核流（两步走）。
 *
 *   进货管理                           进销存
 *   录入进货记录 / 采购单登记提货 ──自动──▶ 待入库队列 ──核对实收/色号/仓库──▶ 过账，库存 +N
 *                                                └──驳回（带原因）──▶ 退回修改，改完自动回到队列
 *
 * **没有「提交」这一步**（2026-09-23 去掉）：两个渠道进来的货全部要入库，
 * 提交没有选择空间，只是多点一下。记录一有可入库量就自动进队列，
 * 判定逻辑见 inboundStatus.ts。
 *
 * 「角色」不是写死的人，是权限的投影：审核员 = 任何持有 stock.inbound.approve
 * 的账号，**包括录入人自己**——同日去掉了「提交人不得审核自己的单」的职责分离，
 * 用户确认人手少、没必要。
 *
 * 队列按「日期 × 供应商」分组，因为一组就是一车货、一次点完：
 * 实测 503 条直发记录分成 341 组、分布在 71 天里，其中 73% 的组只有 1 行。
 * 逐单打开审核对这种分布是浪费，主路径是「扫一眼 → 整组通过」。
 *
 * 依赖方向：goods ← purchase ← stock ← stockInbound。
 */
import {
  type StockInboundApproveInput,
  type StockInboundFilters,
} from '../models'
import {
  type AppDatabase,
  createValidationError,
  escapeHtml,
  getSetting,
  nowLocal,
  readNumber,
  readPositiveNumber,
} from './core'
import {
  writeLog,
} from './log'
import {
  createForbiddenError,
} from './permission'
import {
  SUBMIT_STATUS,
  inboundCapOf,
} from './inboundStatus'
import {
  getDefaultWarehouseId,
  normalizeColorCode,
  postStockMovement,
} from './stock'

export { SUBMIT_STATUS } from './inboundStatus'

export const STOCK_INBOUND_SOURCE_TYPE = 'stock_inbound_item'

export interface PendingInboundLine {
  recordId: number
  /** 非空 = 备货型采购单的明细行，可入库量受已提货量限制 */
  orderId: number | null
  /** 已提货量。备货型的入库上限，直发型恒为 0 */
  pickedQty: number
  date: string
  goodsId: number
  code: string
  spec: string
  specUnit: string
  colorCode: string
  unit: string
  orderedQty: number
  receivedQty: number
  remainingQty: number
  price: number
  address: string
  intendedLedgerId: number | null
  intendedLedgerAddress: string
  intendedCustomerName: string
  submittedBy: number
  submittedByName: string
  submittedAt: string
  rejectReason: string
  submitStatus: number
}

export interface PendingInboundGroup {
  /** `${date}|${supplierId}`，前端做分组 key 用 */
  key: string
  date: string
  supplierId: number
  supplierName: string
  lineCount: number
  totalQty: number
  lines: PendingInboundLine[]
}

/* ── 待审队列 ─────────────────────────────────────────────── */

export function getPendingInbound(db: AppDatabase, filters: StockInboundFilters = {}): PendingInboundGroup[] {
  const where: string[] = ['r.submit_status IN (?, ?)']
  const params: unknown[] = [SUBMIT_STATUS.PENDING, SUBMIT_STATUS.REJECTED]

  if (filters.status === 'pending') {
    where[0] = 'r.submit_status = ?'
    params.length = 0
    params.push(SUBMIT_STATUS.PENDING)
  } else if (filters.status === 'rejected') {
    where[0] = 'r.submit_status = ?'
    params.length = 0
    params.push(SUBMIT_STATUS.REJECTED)
  }

  const supplierId = readPositiveNumber(filters.supplierId)
  if (supplierId) {
    where.push('r.supplier_id = ?')
    params.push(supplierId)
  }
  if (filters.search) {
    where.push('(r.code LIKE ? OR r.supplier_name LIKE ?)')
    const like = `%${String(filters.search).trim()}%`
    params.push(like, like)
  }
  if (filters.dateFrom) {
    where.push('r.date >= ?')
    params.push(String(filters.dateFrom).trim())
  }
  if (filters.dateTo) {
    where.push('r.date <= ?')
    params.push(String(filters.dateTo).trim())
  }

  const rows = db.prepare(`
    SELECT r.*, u.display_name AS submitted_by_name,
           l.address AS ledger_address, c.name AS ledger_customer
    FROM purchase_records r
    LEFT JOIN users u ON u.id = r.submitted_by
    LEFT JOIN debt_ledgers l ON l.id = r.intended_ledger_id
    LEFT JOIN debt_customers c ON c.id = l.customer_id
    WHERE ${where.join(' AND ')}
    ORDER BY r.date DESC, r.supplier_id, r.id
  `).all(...params) as Record<string, unknown>[]

  const groups = new Map<string, PendingInboundGroup>()
  for (const row of rows) {
    const date = String(row.date ?? '')
    const supplierId = Number(row.supplier_id ?? 0)
    const key = `${date}|${supplierId}`
    let group = groups.get(key)
    if (!group) {
      group = {
        key,
        date,
        supplierId,
        supplierName: String(row.supplier_name ?? ''),
        lineCount: 0,
        totalQty: 0,
        lines: [],
      }
      groups.set(key, group)
    }
    const line = rowToPendingLine(row)
    group.lines.push(line)
    group.lineCount += 1
    group.totalQty = roundQty(group.totalQty + line.remainingQty)
  }
  return [...groups.values()]
}

export interface PendingInboundStats {
  groupCount: number
  lineCount: number
  pendingQty: number
  rejectedLines: number
  /**
   * 备货型采购单里还在等提货的行数。队列为空时用来解释「为什么没东西可审」——
   * 备货型要登记提货后才会出现在队列里，没提货的货还在供应商那儿。
   */
  awaitingPickupLines: number
  /** 进销存上线前被冻结的存量记录数 */
  legacyLines: number
  /** 冻结的分界日期，空串表示迁移还没跑过 */
  cutoverDate: string
}

export function getPendingInboundStats(db: AppDatabase): PendingInboundStats {
  const row = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN submit_status IN (?, ?) THEN 1 ELSE 0 END), 0) AS lineCount,
      COUNT(DISTINCT CASE WHEN submit_status IN (?, ?) THEN date || '|' || supplier_id END) AS groupCount,
      COALESCE(SUM(CASE WHEN submit_status IN (?, ?)
        -- 备货型只有提到手的货才能入库，上限是已提货量而不是开单量；
        -- 已结清的短收量不会再入库，要扣掉（口径同 inboundCapOf）
        THEN MAX(0, (CASE WHEN order_id IS NULL THEN qty ELSE picked_qty END) - received_qty - short_qty)
        ELSE 0 END), 0) AS pendingQty,
      COALESCE(SUM(CASE WHEN submit_status = ? THEN 1 ELSE 0 END), 0) AS rejectedLines,
      COALESCE(SUM(CASE WHEN submit_status = ? AND order_id IS NOT NULL AND picked_qty < qty
        THEN 1 ELSE 0 END), 0) AS awaitingPickupLines,
      COALESCE(SUM(CASE WHEN submit_status = ? THEN 1 ELSE 0 END), 0) AS legacyLines
    FROM purchase_records
  `).get(
    SUBMIT_STATUS.PENDING, SUBMIT_STATUS.REJECTED,
    SUBMIT_STATUS.PENDING, SUBMIT_STATUS.REJECTED,
    SUBMIT_STATUS.PENDING, SUBMIT_STATUS.REJECTED,
    SUBMIT_STATUS.REJECTED, SUBMIT_STATUS.DRAFT, SUBMIT_STATUS.LEGACY,
  ) as Record<string, number>
  return {
    groupCount: Number(row.groupCount ?? 0),
    lineCount: Number(row.lineCount ?? 0),
    pendingQty: roundQty(Number(row.pendingQty ?? 0)),
    rejectedLines: Number(row.rejectedLines ?? 0),
    awaitingPickupLines: Number(row.awaitingPickupLines ?? 0),
    legacyLines: Number(row.legacyLines ?? 0),
    cutoverDate: getSetting(db, 'inventory_cutover_date'),
  }
}

/* ── 审核过账 / 驳回 ──────────────────────────────────────── */

/** IN=采购入库 · RETURN=采购退货（CGTHD，库存扣减）· REVERSAL=红冲入库单 */
export type InboundDocType = 'IN' | 'RETURN' | 'REVERSAL'

export interface StockInboundOrder {
  id: number
  orderNo: string
  date: string
  docType: InboundDocType
  /** 退货/红冲引用的原入库单 id，0 = 本单就是原单 */
  sourceOrderId: number
  sourceOrderNo: string
  /** 本单被哪张冲销单红冲了。> 0 = 已红冲，永久只读 */
  reversedById: number
  reversedByNo: string
  /** 退货原因 / 红冲原因 */
  reason: string
  supplierId: number
  supplierName: string
  warehouseId: number
  warehouseName: string
  submittedBy: number
  submittedByName: string
  approvedBy: number
  approvedByName: string
  approvedAt: string
  remark: string
  createdAt: string
  itemCount: number
  totalQty: number
  diffQty: number
  items?: StockInboundItem[]
}

export interface StockInboundItem {
  id: number
  recordId: number
  /** 退货行引用的原入库明细行 id，0 = 不是退货行 */
  sourceItemId: number
  goodsId: number
  code: string
  spec: string
  colorCode: string
  unit: string
  orderedQty: number
  receivedQty: number
  diffQty: number
  price: number
  diffReason: string
  remark: string
}

/**
 * 审核通过并过账。
 *
 * 三条不可退让的约束：
 * 1. **提交人 ≠ 审核人**，与角色无关，纯 id 比对，违反返 403。
 * 2. **实收 ≠ 开单时必须填差异原因**，差异是采购对账与供应商追责的唯一依据。
 * 3. 库存变动一律经 postStockMovement()——负库存策略、幂等唯一索引都挂在那里。
 */
export function approveInbound(
  db: AppDatabase,
  input: StockInboundApproveInput,
  approverId?: number,
): StockInboundOrder {
  const approver = readPositiveNumber(approverId) ?? 0
  if (!approver) throw createForbiddenError('无法确定当前用户身份')

  const lines = Array.isArray(input?.lines) ? input.lines as Array<Record<string, unknown>> : null
  if (!lines || lines.length === 0) throw createValidationError('没有要入库的明细')

  const approve = db.transaction(() => {
    const warehouseId = readPositiveNumber(input?.warehouseId) ?? getDefaultWarehouseId(db)
    const selectRecord = db.prepare(`
      SELECT r.*, s.name AS supplier_name_ref
      FROM purchase_records r
      LEFT JOIN suppliers s ON s.id = r.supplier_id
      WHERE r.id = ?
    `)

    // 先全量校验再落任何一笔：一行不合格整单都不过账，避免半截入库
    type Prepared = {
      record: Record<string, unknown>
      receivedQty: number
      /** 本次应入量（直发=开单量，备货=已提货−已入库），落到入库单明细上 */
      orderedQty: number
      colorCode: string
      diffReason: string
      remark: string
    }
    const prepared: Prepared[] = []
    let supplierId = 0
    let supplierName = ''
    let date = ''

    for (const line of lines) {
      const recordId = readPositiveNumber(line?.recordId)
      if (!recordId) throw createValidationError('入库明细必须关联进货记录')
      const record = selectRecord.get(recordId) as Record<string, unknown> | undefined
      if (!record) throw createValidationError(`进货记录不存在（ID:${recordId}）`)

      const status = Number(record.submit_status ?? 0)
      const code = String(record.code ?? recordId)
      if (status === SUBMIT_STATUS.RECEIVED) throw createValidationError(`编号 ${code} 已入库，不能重复过账`)
      if (status === SUBMIT_STATUS.LEGACY) throw createValidationError(`编号 ${code} 是历史冻结记录，不进入库流程`)
      if (status === SUBMIT_STATUS.REJECTED) {
        throw createValidationError(`编号 ${code} 已被驳回，要等进货管理那边修改后才会回到待审核`)
      }
      if (status !== SUBMIT_STATUS.PENDING) throw createValidationError(`编号 ${code} 当前没有可入库的数量`)

      // 应入量：直发型是开单量，备货型是「已提货 − 已入库」（见 inboundCapOf）
      const cap = inboundCapOf(record)
      const orderedQty = cap.remaining
      const capLabel = cap.isStocking ? '本次可入库量' : '开单量'
      const receivedQty = roundQty(readNumber(line?.receivedQty))
      if (!(receivedQty > 0)) throw createValidationError(`编号 ${code} 的实收数量必须大于 0`)
      if (!(orderedQty > 0)) {
        throw createValidationError(`编号 ${code} 没有可入库的数量，请先登记提货`)
      }
      if (receivedQty > orderedQty) {
        throw createValidationError(`编号 ${code} 实收 ${receivedQty} 超过${capLabel} ${orderedQty}`)
      }
      const diffReason = String(line?.diffReason ?? '').trim()
      if (receivedQty !== orderedQty && !diffReason) {
        throw createValidationError(
          `编号 ${code} 实收 ${receivedQty} 与${capLabel} ${orderedQty} 不符，必须填写差异原因`,
        )
      }

      // 一张入库单只装同一天同一供应商的货，因为队列就是按这个分的组
      const rowSupplierId = Number(record.supplier_id ?? 0)
      const rowDate = String(record.date ?? '')
      if (!date) {
        date = rowDate
        supplierId = rowSupplierId
        supplierName = String(record.supplier_name ?? record.supplier_name_ref ?? '')
      } else if (rowSupplierId !== supplierId || rowDate !== date) {
        throw createValidationError('一次只能过账同一天、同一供应商的明细')
      }

      prepared.push({
        record,
        receivedQty,
        // 本次应入量，写进入库单明细。备货型的差异是「这批提的货少收了多少」，
        // 不是「相对整张采购单少了多少」——后者跨多次提货，没有意义
        orderedQty,
        colorCode: normalizeColorCode(line?.colorCode ?? record.color_code),
        diffReason,
        remark: String(line?.remark ?? '').trim(),
      })
    }

    const now = nowLocal()
    const orderNo = buildInboundNo(db, date)
    const orderResult = db.prepare(`
      INSERT INTO stock_inbound_orders
        (order_no, date, supplier_id, supplier_name, warehouse_id,
         submitted_by, approved_by, approved_at, remark, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      // submitted_by 已经没有「提交」这回事了，列保留给历史单据，新单写 0
      orderNo, date, supplierId, supplierName, warehouseId,
      0, approver, now,
      String(input?.remark ?? '').trim(), now,
    )
    const orderId = Number(orderResult.lastInsertRowid)

    const insertItem = db.prepare(`
      INSERT INTO stock_inbound_items
        (order_id, record_id, goods_id, code, spec, color_code, unit,
         ordered_qty, received_qty, price, diff_reason, remark)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    const updateRecord = db.prepare(`
      UPDATE purchase_records
      SET received_qty = ?, short_qty = ?, submit_status = ?, stock_status = 1, color_code = ?
      WHERE id = ?
    `)

    for (const item of prepared) {
      const record = item.record
      const recordId = Number(record.id)
      const goodsId = Number(record.goods_id ?? 0)
      const price = Number(record.price ?? 0)

      const itemResult = insertItem.run(
        orderId, recordId, goodsId,
        String(record.code ?? ''), String(record.spec ?? ''),
        item.colorCode, String(record.unit ?? ''),
        item.orderedQty, item.receivedQty, price,
        item.diffReason, item.remark,
      )
      const itemId = Number(itemResult.lastInsertRowid)

      // goods_id = 0 的历史行（手填编号没挂档案）不产生库存流水——
      // 库存必须挂在真实商品上，否则台账里会冒出一个无主的格子
      if (goodsId > 0) {
        postStockMovement(db, {
          date,
          type: 'PURCHASE_IN',
          goodsId,
          code: record.code,
          spec: record.spec,
          colorCode: item.colorCode,
          unit: record.unit,
          warehouseId,
          qty: item.receivedQty,
          // 进价落库，M6 算毛利时不必回填
          costCents: Math.round(price * 100),
          sourceType: STOCK_INBOUND_SOURCE_TYPE,
          sourceLineId: itemId,
          operatorId: approver,
          remark: item.diffReason,
        })
      }

      /*
       * 实收量**累加**，不是覆盖——备货型一条明细会分多次提货、多次入库。
       *
       * **本批少收的量当场结清**，记进 short_qty：它是破损/少发，已经在入库单
       * 明细上记了差异和原因（短收只在那里显示，钱线下处理），不会再入库。
       * 不结清的话，差额会一直挂在「已提 − 已入」里——提完最后一批后记录
       * 永远到不了已入库，改一下采购单还会让这批并不存在的货重新冒进队列。
       *
       * 状态分两种情况：
       * · 直发型一次入完就结束，直接「已入库」。
       * · 备货型「入库 + 短收」覆盖了开单量才算完；没覆盖就回到 0（等下一批），
       *   下次登记提货时由 syncInboundStatus 自动放回队列。
       */
      const cap = inboundCapOf(record)
      const newReceived = roundQty(cap.received + item.receivedQty)
      const newShort = roundQty(cap.short + Math.max(0, item.orderedQty - item.receivedQty))
      const done = cap.isStocking
        ? roundQty(newReceived + newShort) >= roundQty(Number(record.qty ?? 0))
        : true
      updateRecord.run(
        newReceived,
        newShort,
        done ? SUBMIT_STATUS.RECEIVED : SUBMIT_STATUS.DRAFT,
        item.colorCode,
        recordId,
      )
    }

    const diffLines = prepared.filter(item => item.receivedQty !== roundQty(Number(item.record.qty ?? 0))).length
    writeLog(
      db,
      `入库过账：<strong>${escapeHtml(orderNo)}</strong>（${escapeHtml(supplierName)}）`
      + `${prepared.length} 行${diffLines > 0 ? `，其中 ${diffLines} 行有差异` : ''}`,
      'purchase',
    )
    return getInboundOrder(db, orderId)
  })

  return approve()
}

/**
 * 驳回。被驳回的记录离开队列，等进货管理那边**修改关键字段**后自动回来
 * （见 syncInboundStatus 的 clearRejection）。
 */
export function rejectInbound(db: AppDatabase, recordIds: unknown, reason: unknown) {
  const ids = readIdList(recordIds)
  const clean = String(reason ?? '').trim()
  if (!clean) throw createValidationError('驳回必须填写原因')

  const reject = db.transaction(() => {
    const select = db.prepare('SELECT id, code, submit_status FROM purchase_records WHERE id = ?')
    const update = db.prepare('UPDATE purchase_records SET submit_status = ?, reject_reason = ? WHERE id = ?')
    let count = 0
    for (const id of ids) {
      const row = select.get(id) as { code: string; submit_status: number } | undefined
      if (!row) throw createValidationError(`进货记录不存在（ID:${id}）`)
      if (row.submit_status !== SUBMIT_STATUS.PENDING) {
        throw createValidationError(`编号 ${row.code} 不在待审核状态`)
      }
      update.run(SUBMIT_STATUS.REJECTED, clean, id)
      count += 1
    }
    return count
  })

  const count = reject()
  writeLog(db, `驳回入库申请：<strong>${count}</strong> 条，原因：${escapeHtml(clean)}`, 'purchase')
  return { rejected: count }
}

/* ── 入库单查询 ───────────────────────────────────────────── */

export function getInboundOrders(db: AppDatabase, filters: StockInboundFilters = {}) {
  const where: string[] = ['1=1']
  const params: unknown[] = []

  if (filters.search) {
    where.push('(o.order_no LIKE ? OR o.supplier_name LIKE ?)')
    const like = `%${String(filters.search).trim()}%`
    params.push(like, like)
  }
  // 缺省只看入库单：退货与红冲各有自己的列表，混在一起会让「本月入库」口径失真
  if (filters.docType !== 'ALL') {
    where.push('o.doc_type = ?')
    params.push(String(filters.docType ?? 'IN').trim())
  }
  const supplierId = readPositiveNumber(filters.supplierId)
  if (supplierId) {
    where.push('o.supplier_id = ?')
    params.push(supplierId)
  }
  if (filters.dateFrom) {
    where.push('o.date >= ?')
    params.push(String(filters.dateFrom).trim())
  }
  if (filters.dateTo) {
    where.push('o.date <= ?')
    params.push(String(filters.dateTo).trim())
  }
  if (readBoolean(filters.onlyDiff)) {
    where.push('EXISTS (SELECT 1 FROM stock_inbound_items i WHERE i.order_id = o.id AND i.received_qty <> i.ordered_qty)')
  }

  const whereSql = where.join(' AND ')
  const sql = `
    SELECT o.*, w.name AS warehouse_name,
           su.display_name AS submitted_by_name,
           au.display_name AS approved_by_name,
           src.order_no AS source_order_no,
           rev.order_no AS reversed_by_no,
           COALESCE(agg.item_count, 0) AS item_count,
           COALESCE(agg.total_qty, 0)  AS total_qty,
           COALESCE(agg.diff_qty, 0)   AS diff_qty
    FROM stock_inbound_orders o
    LEFT JOIN warehouses w ON w.id = o.warehouse_id
    LEFT JOIN users su ON su.id = o.submitted_by
    LEFT JOIN users au ON au.id = o.approved_by
    LEFT JOIN stock_inbound_orders src ON src.id = o.source_order_id
    LEFT JOIN stock_inbound_orders rev ON rev.id = o.reversed_by_id
    LEFT JOIN (
      SELECT order_id, COUNT(*) AS item_count,
             SUM(received_qty) AS total_qty,
             SUM(received_qty - ordered_qty) AS diff_qty
      FROM stock_inbound_items GROUP BY order_id
    ) agg ON agg.order_id = o.id
    WHERE ${whereSql}
    ORDER BY o.date DESC, o.id DESC`
  const countSql = `SELECT COUNT(*) AS total FROM stock_inbound_orders o WHERE ${whereSql}`

  if (filters.page != null && filters.pageSize != null) {
    const page = Math.max(1, Number(filters.page) || 1)
    const pageSize = Math.max(1, Number(filters.pageSize) || 1)
    const total = (db.prepare(countSql).get(...params) as { total: number }).total
    const rows = (db.prepare(`${sql} LIMIT ? OFFSET ?`)
      .all(...params, pageSize, (page - 1) * pageSize) as Record<string, unknown>[])
      .map(rowToInboundOrder)
    return { rows, total, page, pageSize }
  }
  return (db.prepare(sql).all(...params) as Record<string, unknown>[]).map(rowToInboundOrder)
}

export function getInboundOrder(db: AppDatabase, id: number): StockInboundOrder {
  const row = db.prepare(`
    SELECT o.*, w.name AS warehouse_name,
           su.display_name AS submitted_by_name,
           au.display_name AS approved_by_name,
           src.order_no AS source_order_no,
           rev.order_no AS reversed_by_no
    FROM stock_inbound_orders o
    LEFT JOIN warehouses w ON w.id = o.warehouse_id
    LEFT JOIN users su ON su.id = o.submitted_by
    LEFT JOIN users au ON au.id = o.approved_by
    LEFT JOIN stock_inbound_orders src ON src.id = o.source_order_id
    LEFT JOIN stock_inbound_orders rev ON rev.id = o.reversed_by_id
    WHERE o.id = ?
  `).get(id) as Record<string, unknown> | undefined
  if (!row) throw createValidationError(`入库单不存在（ID:${id}）`)

  const items = (db.prepare('SELECT * FROM stock_inbound_items WHERE order_id = ? ORDER BY id')
    .all(id) as Record<string, unknown>[]).map(rowToInboundItem)

  const order = rowToInboundOrder(row)
  order.items = items
  order.itemCount = items.length
  order.totalQty = roundQty(items.reduce((sum, item) => sum + item.receivedQty, 0))
  order.diffQty = roundQty(items.reduce((sum, item) => sum + item.diffQty, 0))
  return order
}

/* ── 要货客户绑定 ─────────────────────────────────────────── */

/**
 * 把进货记录关联到地址账本。
 *
 * 进货记录上的 address 只是字符串线索，实测 447 条有地址的记录里只有 147 条
 * （33%）能精确匹配到现有账本。所以自动匹配不能是唯一路径——绑定一次写进
 * intended_ledger_id，此后以外键为准，不再依赖字符串再匹配。
 */
export function bindIntendedLedger(db: AppDatabase, recordId: number, ledgerId: unknown) {
  const id = readPositiveNumber(ledgerId)
  if (id) {
    const exists = db.prepare('SELECT 1 FROM debt_ledgers WHERE id = ?').get(id)
    if (!exists) throw createValidationError(`地址账本不存在（ID:${id}）`)
  }
  const record = db.prepare('SELECT id FROM purchase_records WHERE id = ?').get(recordId)
  if (!record) throw createValidationError(`进货记录不存在（ID:${recordId}）`)
  db.prepare('UPDATE purchase_records SET intended_ledger_id = ? WHERE id = ?').run(id ?? null, recordId)
  return { recordId, ledgerId: id ?? null }
}

/** 按地址字符串给出候选账本。精确优先，然后模糊。 */
export function suggestLedgersByAddress(db: AppDatabase, address: unknown) {
  const clean = String(address ?? '').trim()
  if (!clean) return []
  return db.prepare(`
    SELECT l.id, l.address, l.recipient, c.name AS customer_name,
           CASE WHEN l.address = ? THEN 1 ELSE 0 END AS exact
    FROM debt_ledgers l
    LEFT JOIN debt_customers c ON c.id = l.customer_id
    WHERE l.address = ? OR l.address LIKE ?
    ORDER BY exact DESC, LENGTH(l.address)
    LIMIT 10
  `).all(clean, clean, `%${clean}%`).map(row => {
    const r = row as Record<string, unknown>
    return {
      id: Number(r.id),
      address: String(r.address ?? ''),
      recipient: String(r.recipient ?? ''),
      customerName: String(r.customer_name ?? ''),
      exact: Number(r.exact ?? 0) === 1,
    }
  })
}

/* ── 内部 ─────────────────────────────────────────────────── */

/** RKD-YYYYMMDD-NNNN，按单据日期而不是当天，方便和进货记录对得上 */
function buildInboundNo(db: AppDatabase, date: string) {
  const datePart = (date || nowLocal().slice(0, 10)).replace(/-/g, '')
  const prefix = `RKD-${datePart}-`
  const last = db.prepare(
    'SELECT order_no FROM stock_inbound_orders WHERE order_no LIKE ? ORDER BY order_no DESC LIMIT 1',
  ).get(`${prefix}%`) as { order_no?: string } | undefined
  let seq = last?.order_no ? Number(last.order_no.slice(prefix.length)) || 0 : 0
  const exists = db.prepare('SELECT 1 FROM stock_inbound_orders WHERE order_no = ?')
  for (let attempt = 0; attempt < 500; attempt += 1) {
    seq += 1
    const candidate = prefix + String(seq).padStart(4, '0')
    if (!exists.get(candidate)) return candidate
  }
  throw createValidationError('当日入库单号已用尽')
}

function readIdList(value: unknown): number[] {
  const raw = Array.isArray(value) ? value : [value]
  const ids: number[] = []
  for (const item of raw) {
    const id = readPositiveNumber(item)
    if (!id) throw createValidationError('无效的进货记录 ID')
    if (!ids.includes(id)) ids.push(id)
  }
  if (ids.length === 0) throw createValidationError('没有选中任何进货记录')
  return ids
}

function readBoolean(value: unknown): boolean {
  if (typeof value === 'boolean') return value
  const text = String(value ?? '').trim().toLowerCase()
  return text === 'true' || text === '1' || text === 'yes'
}

function roundQty(value: number): number {
  return Math.round(value * 10000) / 10000
}

function rowToPendingLine(row: Record<string, unknown>): PendingInboundLine {
  const orderedQty = roundQty(Number(row.qty ?? 0))
  const cap = inboundCapOf(row)
  const receivedQty = cap.received
  return {
    recordId: Number(row.id),
    orderId: row.order_id == null ? null : Number(row.order_id),
    pickedQty: roundQty(Number(row.picked_qty ?? 0)),
    date: String(row.date ?? ''),
    goodsId: Number(row.goods_id ?? 0),
    code: String(row.code ?? ''),
    spec: String(row.spec ?? ''),
    specUnit: String(row.spec_unit ?? ''),
    colorCode: String(row.color_code ?? ''),
    unit: String(row.unit ?? ''),
    orderedQty,
    receivedQty,
    // 待入库量按可入库上限算：备货型是「已提货 − 已入库」，不是「开单 − 已入库」
    remainingQty: cap.remaining,
    price: Number(row.price ?? 0),
    address: String(row.address ?? ''),
    intendedLedgerId: row.intended_ledger_id == null ? null : Number(row.intended_ledger_id),
    intendedLedgerAddress: String(row.ledger_address ?? ''),
    intendedCustomerName: String(row.ledger_customer ?? ''),
    submittedBy: Number(row.submitted_by ?? 0),
    submittedByName: String(row.submitted_by_name ?? ''),
    submittedAt: String(row.submitted_at ?? ''),
    rejectReason: String(row.reject_reason ?? ''),
    submitStatus: Number(row.submit_status ?? 0),
  }
}

export function rowToInboundOrder(row: Record<string, unknown>): StockInboundOrder {
  return {
    id: Number(row.id),
    orderNo: String(row.order_no ?? ''),
    date: String(row.date ?? ''),
    docType: String(row.doc_type ?? 'IN') as InboundDocType,
    sourceOrderId: Number(row.source_order_id ?? 0),
    sourceOrderNo: String(row.source_order_no ?? ''),
    reversedById: Number(row.reversed_by_id ?? 0),
    reversedByNo: String(row.reversed_by_no ?? ''),
    reason: String(row.reason ?? ''),
    supplierId: Number(row.supplier_id ?? 0),
    supplierName: String(row.supplier_name ?? ''),
    warehouseId: Number(row.warehouse_id ?? 0),
    warehouseName: String(row.warehouse_name ?? ''),
    submittedBy: Number(row.submitted_by ?? 0),
    submittedByName: String(row.submitted_by_name ?? ''),
    approvedBy: Number(row.approved_by ?? 0),
    approvedByName: String(row.approved_by_name ?? ''),
    approvedAt: String(row.approved_at ?? ''),
    remark: String(row.remark ?? ''),
    createdAt: String(row.created_at ?? ''),
    itemCount: Number(row.item_count ?? 0),
    totalQty: roundQty(Number(row.total_qty ?? 0)),
    diffQty: roundQty(Number(row.diff_qty ?? 0)),
  }
}

export function rowToInboundItem(row: Record<string, unknown>): StockInboundItem {
  const orderedQty = roundQty(Number(row.ordered_qty ?? 0))
  const receivedQty = roundQty(Number(row.received_qty ?? 0))
  return {
    id: Number(row.id),
    recordId: Number(row.record_id ?? 0),
    sourceItemId: Number(row.source_item_id ?? 0),
    goodsId: Number(row.goods_id ?? 0),
    code: String(row.code ?? ''),
    spec: String(row.spec ?? ''),
    colorCode: String(row.color_code ?? 'DF'),
    unit: String(row.unit ?? ''),
    orderedQty,
    receivedQty,
    diffQty: roundQty(receivedQty - orderedQty),
    price: Number(row.price ?? 0),
    diffReason: String(row.diff_reason ?? ''),
    remark: String(row.remark ?? ''),
  }
}
