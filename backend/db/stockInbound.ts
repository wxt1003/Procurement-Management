/**
 * 采购入库审核流（两步走）。
 *
 *   进货管理                           进销存
 *   录入进货记录 / 采购单登记提货 ──自动──▶ 待入库队列 ──核对实收/批次/入库成本──▶ 过账，库存 +N
 *
 * **没有驳回**（2026-09-23 去掉）：没有「提交」以后，审核人自己就能到进货管理
 * 改记录（改完队列自动更新）、删重复录入；货没到就留在队列里。驳回只剩
 * 「挪出队列 + 留一句话」，不值得一整条状态链。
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
 * **调货记录的退货行**（数量为负，2026-10-14 用户定）也进这个队列：同一天同一供应商的退货单独成一张卡片，
 * 审核时从选定的已有批次扣库存（PURCHASE_RETURN_OUT），生成一张采购退货单（CGTHD，不引用原入库单，
 * 原因「调货退货」）。以前退货行不进审核流，货退回去了库存没减，成了幽灵库存。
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
import { linkFreightAllocation } from './freightAllocation'
import {
  canViewCost,
  createForbiddenError,
  maskCostFields,
  maskCostFieldsAll,
} from './permission'
import {
  SUBMIT_STATUS,
  inboundCapOf,
} from './inboundStatus'
import {
  type StockBatch,
  getBatchesByGoods,
  isBatchDisabled,
  getDefaultWarehouseId,
  postStockMovement,
  resolveBatchColorCode,
  warehouseNameOf,
} from './stock'
import { getBatchAverageCostCents } from './salesCost'
import { resolveStorageLocation } from './storageLocation'
import { displayColorCode } from './stockAlertRules'
import { addToTrackPool } from './directTrack'

export { SUBMIT_STATUS } from './inboundStatus'

export const STOCK_INBOUND_SOURCE_TYPE = 'stock_inbound_item'

/**
 * 入库单列表只脱敏合计成本。明细上的进价（price）不在这里动：采购退货要按进价
 * 退款，而开退货单的权限（开销售出库单）不含看成本——把进价置空会让退货单算不出退款。
 */
const ORDER_COST_FIELDS = ['totalCost'] as const

export interface PendingInboundLine {
  recordId: number
  /** 非空 = 备货型采购单的明细行，可入库量受已提货量限制 */
  orderId: number | null
  /** 所属采购单号（CG-…）；调货记录（直发型）没有单号，为空串 */
  purchaseOrderNo: string
  /** 已提货量。备货型的入库上限，直发型恒为 0 */
  pickedQty: number
  /** 调货记录（直发型）收货地址；采购单明细恒为空串 */
  address: string
  date: string
  goodsId: number
  code: string
  /** 商品档案上的品牌，空串 = 没填 */
  brand: string
  spec: string
  specUnit: string
  colorCode: string
  unit: string
  orderedQty: number
  receivedQty: number
  remainingQty: number
  /** 进价。无成本权限时为 null */
  price: number | null
  /** 采购单上的上车费（每单位）。入库成本默认 = 进价 + 上车费。无成本权限时为 null */
  feeRate: number | null
  /** 这个编号在入库仓库里现有的批次，审核时选「并入哪一批」用 */
  batches: StockBatch[]
  submitStatus: number
  /** 商品档案绑定的规格 id（0 = 跟随尺寸默认）。费用分摊工具按它算件数、重量 */
  goodsSpecId: number
  /**
   * 费用分摊算出的每单位分摊（元），取这条记录最新一次、还没入库的分摊记录。
   * 前端用 进价 + 上车费 + 它 预填入库单价——算分摊的人和审核的人不是同一个时，审核人也能看到算好的价。
   * 分摊后本车数量变了（改了进货记录、又登记了提货），每单位就不对了，返回 null。无成本权限时为 null
   */
  allocatedUnitFee: number | null
  /** 上面那条分摊记录的 id，没有为 0 */
  freightAllocationId: number
  /** 调货记录的退货行（数量为负）：审核 = 从库存扣减。数量字段都是正数（要退多少） */
  isReturn: boolean
  /**
   * 退货行：各批次的出库成本单价（元）= 批次加权平均入库成本，按色号查；没有带成本入库的批次不在里面
   * （审核时按进价出库）。进货行和无成本权限时为 null
   */
  batchCosts: Record<string, number> | null
}

export interface PendingInboundGroup {
  /** `${date}|${supplierId}`，前端做分组 key 用 */
  key: string
  date: string
  supplierId: number
  supplierName: string
  lineCount: number
  totalQty: number
  /** 退货卡片：同一天同一供应商的退货行单独一组，审核生成采购退货单 */
  isReturn: boolean
  lines: PendingInboundLine[]
}

/* ── 待审队列 ─────────────────────────────────────────────── */

export function getPendingInbound(db: AppDatabase, filters: StockInboundFilters = {}): PendingInboundGroup[] {
  const where: string[] = ['r.submit_status = ?']
  const params: unknown[] = [SUBMIT_STATUS.PENDING]

  const supplierId = readPositiveNumber(filters.supplierId)
  if (supplierId) {
    where.push('r.supplier_id = ?')
    params.push(supplierId)
  }
  // 进货记录属于哪个仓库就只在那个仓库的队列里出现（前端固定传顶栏的当前仓库）；不传 = 全部仓库
  const warehouseId = readPositiveNumber(filters.warehouseId)
  if (warehouseId) {
    where.push('r.warehouse_id = ?')
    params.push(warehouseId)
  }
  const search = String(filters.search ?? '').trim()
  if (search) {
    // 卡片的地址列只展示调货记录（order_id IS NULL）的地址，搜索口径与其一致
    where.push('(r.code LIKE ? OR r.supplier_name LIKE ? OR po.order_no LIKE ? OR (r.order_id IS NULL AND r.address LIKE ?))')
    const like = `%${search}%`
    params.push(like, like, like, like)
  }
  if (filters.dateFrom) {
    where.push('r.date >= ?')
    params.push(String(filters.dateFrom).trim())
  }
  if (filters.dateTo) {
    where.push('r.date <= ?')
    params.push(String(filters.dateTo).trim())
  }

  // 品牌取商品档案现在的值（进货记录上没存）：审核时一眼认出是哪个牌子的哪个编号，编号会重名
  const rows = db.prepare(`
    SELECT r.*, COALESCE(g.brand, '') AS brand, COALESCE(g.spec_id, 0) AS goods_spec_id, COALESCE(po.order_no, '') AS purchase_order_no,
           fa.allocation_id AS fa_allocation_id, fa.qty AS fa_qty, fa.unit_fee_cents AS fa_unit_fee_cents
    FROM purchase_records r
    LEFT JOIN goods g ON g.id = r.goods_id
    LEFT JOIN purchase_orders po ON po.id = r.order_id
    -- 最新一次、还没入库且未被替换的费用分摊（同 linkFreightAllocation 挂单的口径）
    LEFT JOIN freight_allocation_lines fa ON fa.id = (
      SELECT fl.id FROM freight_allocation_lines fl
      WHERE fl.record_id = r.id AND fl.inbound_order_id = 0 AND fl.superseded = 0
      ORDER BY fl.allocation_id DESC LIMIT 1
    )
    WHERE ${where.join(' AND ')}
    ORDER BY r.date DESC, r.supplier_id, r.id
  `).all(...params) as Record<string, unknown>[]

  // 批次按前端传来的当前仓库取；没传（旧调用）退回默认仓库
  const batches = getBatchesByGoods(
    db, rows.map(row => Number(row.goods_id ?? 0)), warehouseId ?? getDefaultWarehouseId(db),
  )
  const allowCost = canViewCost(db)

  const groups = new Map<string, PendingInboundGroup>()
  for (const row of rows) {
    const date = String(row.date ?? '')
    const supplierId = Number(row.supplier_id ?? 0)
    // 退货和进货分两张卡片：一次审核只生成一张单，入库单和退货单不能混
    const isReturn = inboundCapOf(row).isReturn
    const key = `${date}|${supplierId}${isReturn ? '|return' : ''}`
    let group = groups.get(key)
    if (!group) {
      group = {
        key,
        date,
        supplierId,
        supplierName: String(row.supplier_name ?? ''),
        lineCount: 0,
        totalQty: 0,
        isReturn,
        lines: [],
      }
      groups.set(key, group)
    }
    const line = rowToPendingLine(row, batches.get(Number(row.goods_id ?? 0)) ?? [])
    // 退货行的出库成本：审核时按所选批次的加权平均入库成本出库（口径同 approveInbound），先算好给界面显示
    if (line.isReturn && line.goodsId > 0) {
      const costs: Record<string, number> = {}
      for (const batch of line.batches) {
        const average = getBatchAverageCostCents(db, line.goodsId, batch.colorCode)
        if (average != null) costs[batch.colorCode] = roundMoney(average / 100)
      }
      line.batchCosts = costs
    }
    group.lines.push(maskCostFields(line, allowCost, ['price', 'feeRate', 'allocatedUnitFee', 'batchCosts']))
    group.lineCount += 1
    group.totalQty = roundQty(group.totalQty + line.remainingQty)
  }
  return [...groups.values()]
}

export interface PendingInboundStats {
  groupCount: number
  lineCount: number
  pendingQty: number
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

/** warehouseId：只统计这个仓库的进货记录（前端固定传当前仓库）；不传 = 全部仓库 */
export function getPendingInboundStats(db: AppDatabase, warehouseId?: number): PendingInboundStats {
  const wh = readPositiveNumber(warehouseId)
  const row = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN submit_status = ? THEN 1 ELSE 0 END), 0) AS lineCount,
      COUNT(DISTINCT CASE WHEN submit_status = ? THEN date || '|' || supplier_id END) AS groupCount,
      COALESCE(SUM(CASE WHEN submit_status = ?
        -- 备货型只有提到手的货才能入库，上限是已提货量而不是开单量；
        -- 已结清的短收量不会再入库，要扣掉（口径同 inboundCapOf）
        -- 调货记录的退货行数量为负，按绝对值算
        THEN MAX(0, (CASE WHEN order_id IS NULL THEN ABS(qty) ELSE picked_qty END) - received_qty - short_qty)
        ELSE 0 END), 0) AS pendingQty,
      COALESCE(SUM(CASE WHEN submit_status = ? AND order_id IS NOT NULL AND picked_qty < qty
        THEN 1 ELSE 0 END), 0) AS awaitingPickupLines,
      COALESCE(SUM(CASE WHEN submit_status = ? THEN 1 ELSE 0 END), 0) AS legacyLines
    FROM purchase_records${wh ? ' WHERE warehouse_id = ?' : ''}
  `).get(
    SUBMIT_STATUS.PENDING, SUBMIT_STATUS.PENDING, SUBMIT_STATUS.PENDING,
    SUBMIT_STATUS.DRAFT, SUBMIT_STATUS.LEGACY, ...(wh ? [wh] : []),
  ) as Record<string, number>
  return {
    groupCount: Number(row.groupCount ?? 0),
    lineCount: Number(row.lineCount ?? 0),
    pendingQty: roundQty(Number(row.pendingQty ?? 0)),
    awaitingPickupLines: Number(row.awaitingPickupLines ?? 0),
    legacyLines: Number(row.legacyLines ?? 0),
    cutoverDate: getSetting(db, 'inventory_cutover_date'),
  }
}

/* ── 审核过账 ─────────────────────────────────────────────── */

/** IN=采购入库 · RETURN=采购退货（CGTHD，库存扣减）· REVERSAL=红冲入库单 */
export type InboundDocType = 'IN' | 'RETURN' | 'REVERSAL'

/** 入库单列表里用于「入库摘要」列与悬停明细的轻量商品摘要 */
export interface StockInboundItemSummary {
  code: string
  colorCode: string
  qty: number
  unit: string
}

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
  /** 来源采购单（明细行指回的进货记录所属的备货型采购单），按单号排序 */
  purchaseOrders: Array<{ id: number; orderNo: string }>
  /** 含调货记录（直发型进货，没有单号） */
  hasDirectRecords: boolean
  supplierId: number
  supplierName: string
  /** 供应商类型；没关联供应商为 null */
  supplierType?: string | null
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
  /** 入库成本合计（实收 × 入库单价）。不能看成本时为 null */
  totalCost: number | null
  /** 列表和详情均带，按明细录入顺序，供入库摘要列与悬停明细展示 */
  itemSummaries?: StockInboundItemSummary[]
  items?: StockInboundItem[]
}

export interface StockInboundItem {
  id: number
  recordId: number
  /** 来源采购单 id（0 = 调货记录），用于采购单全量红冲后作废仍可追溯采购单 */
  purchaseOrderId: number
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
  /** 进价：跟供应商对账、采购退货退款都按它 */
  price: number
  /** 入库成本单价（进价 + 上车费，审核时可改）。老单据没有单独记，等于进价 */
  costPrice: number
  /** 入库时放到的库位，空串 = 没指定。分放时是第一处 */
  location: string
  /** 分放到几处时各放多少；只放一处时为空数组 */
  locationSplits: Array<{ location: string; qty: number }>
  diffReason: string
  remark: string
}

/**
 * 审核通过并过账。
 *
 * 不可退让的约束：
 * 1. **实收 ≠ 应收时必须填差异原因**，差异是采购对账与供应商追责的唯一依据。
 * 2. 库存变动一律经 postStockMovement()——负库存策略、幂等唯一索引都挂在那里。
 *
 * 每行可以带：
 * · colorCode —— 入到哪个批次。只按大小写对齐已有批次（见 resolveBatchColorCode），
 *   「2 其实就是 AM2」由审核人在界面上选，这里不猜。
 * · costPrice —— 入库成本单价，不传 = 进价 + 上车费。进价本身（price）不变，
 *   跟供应商对账、采购退货退款仍按进价。
 * · location —— 放到哪个库位，选填，必须是库位字典里有的。记在明细上。
 * · locations —— 一行分放到几处（2026-10-27）：[{ location, qty }]，2 ~ 4 处，
 *   各处数量之和必须等于实收，库位不能重复。给了就不看 location。
 * · batches —— 退货行按多个批次扣减：[{ colorCode, qty }]，各批须为库存里已有批次、
 *   不重复、数量 > 0 且合计等于实退；按各批各自加权平均入库成本拆成多行退货明细出库。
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
    const selectRecord = db.prepare(`
      SELECT r.*, s.name AS supplier_name_ref
      FROM purchase_records r
      LEFT JOIN suppliers s ON s.id = r.supplier_id
      WHERE r.id = ?
    `)
    // 入到哪个仓库：前端传顶栏的当前仓库；没传（老调用）就按进货记录自己的仓库
    const firstRecord = selectRecord.get(readPositiveNumber(lines[0]?.recordId) ?? 0) as Record<string, unknown> | undefined
    const warehouseId = readPositiveNumber(input?.warehouseId)
      ?? (Number(firstRecord?.warehouse_id ?? 0) || getDefaultWarehouseId(db))

    // 先全量校验再落任何一笔：一行不合格整单都不过账，避免半截入库
    type PreparedReturnBatch = {
      colorCode: string
      qty: number
      costPrice: number
    }
    type Prepared = {
      record: Record<string, unknown>
      receivedQty: number
      /** 本次应入量（直发=开单量，备货=已提货−已入库），落到入库单明细上 */
      orderedQty: number
      colorCode: string
      costPrice: number
      /** 退货行扣减的批次清单（1 批或多批）；进货行为空数组 */
      returnBatches: PreparedReturnBatch[]
      location: string
      locationSplits: Array<{ location: string; qty: number }>
      diffReason: string
      remark: string
      /** 进调货开单追踪池（见 directTrack.ts）。退货行恒为 false */
      track: boolean
    }
    const prepared: Prepared[] = []
    const seenRecordIds = new Set<number>()
    /** 这一批是退货（调货记录的负数行）还是入库；两种不能混在一次审核里 */
    let isReturn: boolean | null = null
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
      if (seenRecordIds.has(recordId)) {
        throw createValidationError(`编号 ${code} 在本次审核中重复出现`)
      }
      seenRecordIds.add(recordId)
      // 进货记录录入时就定了仓库，只能入到那个仓库（2026-10-05 用户定）
      const recordWarehouseId = Number(record.warehouse_id ?? 0)
      if (recordWarehouseId && recordWarehouseId !== warehouseId) {
        const own = warehouseNameOf(db, recordWarehouseId)
        throw createValidationError(
          `编号 ${code} 的进货属于「${own}」，不能入到「${warehouseNameOf(db, warehouseId)}」。请在顶栏切换到「${own}」再审核`,
        )
      }
      if (status === SUBMIT_STATUS.RECEIVED) throw createValidationError(`编号 ${code} 已入库，不能重复过账`)
      if (status === SUBMIT_STATUS.LEGACY) throw createValidationError(`编号 ${code} 是历史冻结记录，不进入库流程`)
      if (status !== SUBMIT_STATUS.PENDING) throw createValidationError(`编号 ${code} 当前没有可入库的数量`)

      // 应入量：直发型是开单量，备货型是「已提货 − 已入库」（见 inboundCapOf）；退货行是要退出去的量
      const cap = inboundCapOf(record)
      if (isReturn == null) isReturn = cap.isReturn
      else if (isReturn !== cap.isReturn) throw createValidationError('退货和进货要分开审核')
      const orderedQty = cap.remaining
      const capLabel = cap.isReturn ? '退货量' : cap.isStocking ? '本次可入库量' : '开单量'
      const actLabel = cap.isReturn ? '实退' : '实收'
      const receivedQty = roundQty(readNumber(line?.receivedQty))
      if (!(receivedQty > 0)) throw createValidationError(`编号 ${code} 的${actLabel}数量必须大于 0`)
      if (!(orderedQty > 0)) {
        throw createValidationError(`编号 ${code} 没有可入库的数量，请先登记提货`)
      }
      if (receivedQty > orderedQty) {
        throw createValidationError(`编号 ${code} ${actLabel} ${receivedQty} 超过${capLabel} ${orderedQty}`)
      }
      const diffReason = String(line?.diffReason ?? '').trim()
      if (receivedQty !== orderedQty && !diffReason) {
        throw createValidationError(
          `编号 ${code} ${actLabel} ${receivedQty} 与${capLabel} ${orderedQty} 不符，必须填写差异原因`,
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

      const goodsId = Number(record.goods_id ?? 0)

      if (cap.isReturn) {
        const returnBatches = resolveReturnBatches(db, line, record, goodsId, warehouseId, code, receivedQty)
        prepared.push({
          record,
          receivedQty,
          orderedQty,
          colorCode: returnBatches[0].colorCode,
          costPrice: returnBatches[0].costPrice,
          returnBatches,
          location: '',
          locationSplits: [],
          diffReason,
          remark: String(line?.remark ?? '').trim(),
          track: false,
        })
        continue
      }

      if (Array.isArray(line?.batches) && line.batches.length > 1) {
        throw createValidationError(`编号 ${code} 只有退货行支持按多个批次扣减`)
      }
      const colorCode = resolveBatchColorCode(db, goodsId, warehouseId, line?.colorCode ?? record.color_code)

      // 入库成本：没传就按进价 + 上车费。按分取整——库存流水的成本就是整数分
      const defaultCost = Number(record.price ?? 0) + Number(record.fee_rate ?? 0)
      const rawCost = line?.costPrice
      const costPrice = rawCost === undefined || rawCost === null || rawCost === ''
        ? roundMoney(defaultCost)
        : roundMoney(readNumber(rawCost))
      if (!Number.isFinite(costPrice) || costPrice < 0) {
        throw createValidationError(`编号 ${code} 的入库单价无效`)
      }

      // 禁用的批次不再进货：撞上了拒绝，免得货并进一个「不会再来」的批次。界面上已经拦了，这里兜底
      if (isBatchDisabled(db, goodsId, colorCode, warehouseId)) {
        throw createValidationError(
          `编号 ${code} 的批次「${displayColorCode(db, colorCode)}」已禁用：先到库存台账启用，或改成别的批次`,
        )
      }

      prepared.push({
        record,
        receivedQty,
        // 本次应入量，写进入库单明细。备货型的差异是「这批提的货少收了多少」，
        // 不是「相对整张采购单少了多少」——后者跨多次提货，没有意义
        orderedQty,
        colorCode,
        costPrice,
        returnBatches: [],
        ...resolveInboundLocations(db, line, code, receivedQty),
        diffReason,
        remark: String(line?.remark ?? '').trim(),
        track: line?.track === true,
      })
    }

    const now = nowLocal()
    // 退货行生成采购退货单（CGTHD），不引用原入库单（调货记录本来就没有），原因固定写「调货退货」
    const returning = isReturn === true
    const orderNo = buildInboundNo(db, date, returning ? 'CGTHD' : 'RKD')
    const orderResult = db.prepare(`
      INSERT INTO stock_inbound_orders
        (order_no, date, doc_type, reason, supplier_id, supplier_name, warehouse_id,
         submitted_by, approved_by, approved_at, remark, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      // submitted_by 已经没有「提交」这回事了，列保留给历史单据，新单写 0
      orderNo, date, returning ? 'RETURN' : 'IN', returning ? DIRECT_RETURN_REASON : '',
      supplierId, supplierName, warehouseId,
      0, approver, now,
      String(input?.remark ?? '').trim(), now,
    )
    const orderId = Number(orderResult.lastInsertRowid)

    const insertItem = db.prepare(`
      INSERT INTO stock_inbound_items
        (order_id, record_id, purchase_order_id, goods_id, code, spec, color_code, unit,
         ordered_qty, received_qty, price, cost_price, location, location_splits, diff_reason, remark)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    const updateRecord = db.prepare(`
      UPDATE purchase_records
      SET received_qty = ?, short_qty = ?, submit_status = ?, stock_status = ?, color_code = ?
      WHERE id = ?
    `)

    for (const item of prepared) {
      const record = item.record
      const recordId = Number(record.id)
      const purchaseOrderId = record.order_id == null ? 0 : Number(record.order_id)
      const goodsId = Number(record.goods_id ?? 0)
      const price = Number(record.price ?? 0)

      if (returning) {
        const shortQty = roundQty(Math.max(0, item.orderedQty - item.receivedQty))
        const deductions = item.returnBatches
        for (let index = 0; index < deductions.length; index += 1) {
          const batch = deductions[index]
          const isLast = index === deductions.length - 1
          // 多批次退货有少退差异时，把少退量挂在最后一条明细上，既满足表级 CHECK，又让整单 ordered_qty / diffQty 精确对上
          const rowOrderedQty = isLast ? roundQty(batch.qty + shortQty) : batch.qty
          const rowDiffReason = isLast && shortQty > 0 ? item.diffReason : ''
          const itemResult = insertItem.run(
            orderId, recordId, purchaseOrderId, goodsId,
            String(record.code ?? ''), String(record.spec ?? ''),
            batch.colorCode, String(record.unit ?? ''),
            rowOrderedQty, batch.qty, price, batch.costPrice,
            '', '',
            rowDiffReason, item.remark,
          )
          const itemId = Number(itemResult.lastInsertRowid)
          // goods_id = 0 的历史行（手填编号没挂档案）不产生库存流水——
          // 库存必须挂在真实商品上，否则台账里会冒出一个无主的格子
          if (goodsId > 0) {
            postStockMovement(db, {
              date,
              type: 'PURCHASE_RETURN_OUT',
              goodsId,
              code: record.code,
              spec: record.spec,
              colorCode: batch.colorCode,
              unit: record.unit,
              warehouseId,
              // 退回给供应商 = 出库，为负；负库存按全局策略处理（postStockMovement 里拦）
              qty: -batch.qty,
              costCents: Math.round(batch.costPrice * 100),
              sourceType: STOCK_INBOUND_SOURCE_TYPE,
              sourceLineId: itemId,
              operatorId: approver,
              remark: item.diffReason || DIRECT_RETURN_REASON,
            })
          }
        }
      } else {
        const itemResult = insertItem.run(
          orderId, recordId, purchaseOrderId, goodsId,
          String(record.code ?? ''), String(record.spec ?? ''),
          item.colorCode, String(record.unit ?? ''),
          item.orderedQty, item.receivedQty, price, item.costPrice,
          item.location, item.locationSplits.length ? JSON.stringify(item.locationSplits) : '',
          item.diffReason, item.remark,
        )
        const itemId = Number(itemResult.lastInsertRowid)
        // 这批货算过费用分摊的，把分摊记录标成已入库、记下实际入库单价（退货不分摊运费）
        linkFreightAllocation(db, recordId, orderId, item.costPrice)
        if (item.track) {
          addToTrackPool(db, {
            inboundItemId: itemId,
            recordId,
            goodsId,
            code: String(record.code ?? ''),
            spec: String(record.spec ?? ''),
            colorCode: item.colorCode,
            unit: String(record.unit ?? ''),
            qty: item.receivedQty,
            warehouseId,
            supplierName,
            address: String(record.address ?? ''),
            recordDate: String(record.date ?? ''),
          })
        }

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
            // 入库成本落库（不是进价），M6 算毛利时不必回填
            costCents: Math.round(item.costPrice * 100),
            sourceType: STOCK_INBOUND_SOURCE_TYPE,
            sourceLineId: itemId,
            operatorId: approver,
            remark: item.diffReason,
            // 同色号放在别处的货单独记一处，不再把整批的库位改过来（2026-10-23）；分放的各处分别加
            location: item.locationSplits.length ? item.locationSplits : item.location,
          })
        }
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
        // 退货行的入库状态 2 =「已退单」（录入时默认 1，表示货还没退出去）
        returning ? 2 : 1,
        item.colorCode,
        recordId,
      )
    }

    const trackedLines = prepared.filter(item => item.track && Number(item.record.goods_id ?? 0) > 0).length
    const diffLines = prepared.filter(item => item.receivedQty !== Math.abs(roundQty(Number(item.record.qty ?? 0)))).length
    writeLog(
      db,
      `${returning ? '调货退货过账' : '入库过账'}：<strong>${escapeHtml(orderNo)}</strong>（${escapeHtml(supplierName)}）`
      + `${prepared.length} 行${diffLines > 0 ? `，其中 ${diffLines} 行有差异` : ''}`
      + `${trackedLines > 0 ? `，${trackedLines} 行进入调货开单追踪` : ''}`,
      'purchase',
    )
    return getInboundOrder(db, orderId)
  })

  return approve()
}

/* ── 入库单查询 ───────────────────────────────────────────── */

/**
 * 入库单的来源：明细行指回的进货记录属于哪些采购单（备货型，有单号），有没有调货记录（直发型，没有单号）。
 * 一张入库单是「同一天同一供应商的一车」，可能混着几张采购单和调货记录。
 */
const PURCHASE_SOURCE_JOIN = `
    LEFT JOIN (
      SELECT si.order_id,
             GROUP_CONCAT(DISTINCT spo.id || ':' || spo.order_no) AS purchase_order_refs,
             -- 调货记录红冲后允许删除、采购单全量红冲后允许作废（会清理 purchase_records）：
             -- 采购单来源优先读 si.purchase_order_id 快照直接指向永不删除的 purchase_orders，
             -- 只有快照与关联记录均无采购单 id 时才视为调货记录来源
             MAX(CASE WHEN si.record_id > 0 AND COALESCE(NULLIF(si.purchase_order_id, 0), sr.order_id, 0) = 0 THEN 1 ELSE 0 END) AS has_direct_records
      FROM stock_inbound_items si
      LEFT JOIN purchase_records sr ON sr.id = si.record_id
      LEFT JOIN purchase_orders spo ON spo.id = COALESCE(NULLIF(si.purchase_order_id, 0), sr.order_id)
      GROUP BY si.order_id
    ) psrc ON psrc.order_id = o.id`
const PURCHASE_SOURCE_COLUMNS = `COALESCE(psrc.purchase_order_refs, '') AS purchase_order_refs,
           COALESCE(psrc.has_direct_records, 0) AS has_direct_records`

/** "12:CG-20261012-01,9:CG-20261011-02" → 按单号排好的 [{ id, orderNo }] */
function readPurchaseOrderRefs(value: unknown): Array<{ id: number; orderNo: string }> {
  return String(value ?? '').split(',').filter(Boolean).map(ref => {
    const at = ref.indexOf(':')
    return { id: Number(ref.slice(0, at)), orderNo: ref.slice(at + 1) }
  }).filter(ref => ref.id > 0 && ref.orderNo).sort((a, b) => a.orderNo.localeCompare(b.orderNo))
}

export function getInboundOrders(db: AppDatabase, filters: StockInboundFilters = {}) {
  const where: string[] = ['1=1']
  const params: unknown[] = []

  if (filters.search) {
    // 也能按来源采购单号搜（优先走 purchase_order_id 快照，采购单作废后仍能按原单号搜到）
    where.push(`(o.order_no LIKE ? OR o.supplier_name LIKE ? OR EXISTS (
      SELECT 1 FROM stock_inbound_items si
      LEFT JOIN purchase_records sr ON sr.id = si.record_id
      JOIN purchase_orders spo ON spo.id = COALESCE(NULLIF(si.purchase_order_id, 0), sr.order_id)
      WHERE si.order_id = o.id AND spo.order_no LIKE ?))`)
    const like = `%${String(filters.search).trim()}%`
    params.push(like, like, like)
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
  // 前端固定传顶栏的当前仓库；不传 = 全部仓库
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
  if (filters.approvedDate) {
    where.push('substr(o.approved_at, 1, 10) = ?')
    params.push(String(filters.approvedDate).trim())
  }
  // 审核时间范围（入库单历史的「审核时间」筛选）：按审核那天的日期比，含两端
  if (filters.approvedFrom) {
    where.push('substr(o.approved_at, 1, 10) >= ?')
    params.push(String(filters.approvedFrom).trim())
  }
  if (filters.approvedTo) {
    where.push("o.approved_at <> '' AND substr(o.approved_at, 1, 10) <= ?")
    params.push(String(filters.approvedTo).trim())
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
           COALESCE(agg.diff_qty, 0)   AS diff_qty,
           COALESCE(agg.total_cost, 0) AS total_cost,
           (SELECT json_group_array(json_object('code', i.code, 'colorCode', i.color_code, 'qty', i.received_qty, 'unit', i.unit))
              FROM (SELECT code, color_code, received_qty, unit FROM stock_inbound_items
                    WHERE order_id = o.id ORDER BY id) i) AS item_summaries_json,
           ${PURCHASE_SOURCE_COLUMNS},
           sup.type AS supplier_type
    FROM stock_inbound_orders o
    LEFT JOIN suppliers sup ON sup.id = o.supplier_id
    LEFT JOIN warehouses w ON w.id = o.warehouse_id
    LEFT JOIN users su ON su.id = o.submitted_by
    LEFT JOIN users au ON au.id = o.approved_by
    LEFT JOIN stock_inbound_orders src ON src.id = o.source_order_id
    LEFT JOIN stock_inbound_orders rev ON rev.id = o.reversed_by_id
    LEFT JOIN (
      SELECT order_id, COUNT(*) AS item_count,
             SUM(received_qty) AS total_qty,
             SUM(received_qty - ordered_qty) AS diff_qty,
             SUM(received_qty * COALESCE(cost_price, price)) AS total_cost
      FROM stock_inbound_items GROUP BY order_id
    ) agg ON agg.order_id = o.id
    ${PURCHASE_SOURCE_JOIN}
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
    return { rows: maskCostFieldsAll(db, rows, ORDER_COST_FIELDS), total, page, pageSize }
  }
  return maskCostFieldsAll(
    db,
    (db.prepare(sql).all(...params) as Record<string, unknown>[]).map(rowToInboundOrder),
    ORDER_COST_FIELDS,
  )
}

export function getInboundOrder(db: AppDatabase, id: number): StockInboundOrder {
  const row = db.prepare(`
    SELECT o.*, w.name AS warehouse_name,
           su.display_name AS submitted_by_name,
           au.display_name AS approved_by_name,
           src.order_no AS source_order_no,
           rev.order_no AS reversed_by_no,
           ${PURCHASE_SOURCE_COLUMNS},
           sup.type AS supplier_type
    FROM stock_inbound_orders o
    LEFT JOIN suppliers sup ON sup.id = o.supplier_id
    LEFT JOIN warehouses w ON w.id = o.warehouse_id
    LEFT JOIN users su ON su.id = o.submitted_by
    LEFT JOIN users au ON au.id = o.approved_by
    LEFT JOIN stock_inbound_orders src ON src.id = o.source_order_id
    LEFT JOIN stock_inbound_orders rev ON rev.id = o.reversed_by_id
    ${PURCHASE_SOURCE_JOIN}
    WHERE o.id = ?
  `).get(id) as Record<string, unknown> | undefined
  if (!row) throw createValidationError(`入库单不存在（ID:${id}）`)

  const items = (db.prepare('SELECT * FROM stock_inbound_items WHERE order_id = ? ORDER BY id')
    .all(id) as Record<string, unknown>[]).map(rowToInboundItem)

  const order = rowToInboundOrder(row)
  order.items = items
  order.itemSummaries = items.map(item => ({
    code: item.code,
    colorCode: item.colorCode,
    qty: item.receivedQty,
    unit: item.unit,
  }))
  order.itemCount = items.length
  order.totalQty = roundQty(items.reduce((sum, item) => sum + item.receivedQty, 0))
  order.diffQty = roundQty(items.reduce((sum, item) => sum + item.diffQty, 0))
  order.totalCost = roundMoney(items.reduce((sum, item) => sum + item.receivedQty * item.costPrice, 0))
  return order
}

/* ── 内部 ─────────────────────────────────────────────────── */

/** 调货记录退货生成的采购退货单的原因 */
const DIRECT_RETURN_REASON = '调货退货'

/** RKD-YYYYMMDD-NNNN（调货退货是 CGTHD-…），按单据日期而不是当天，方便和进货记录对得上 */
function buildInboundNo(db: AppDatabase, date: string, kind: 'RKD' | 'CGTHD' = 'RKD') {
  const datePart = (date || nowLocal().slice(0, 10)).replace(/-/g, '')
  const prefix = `${kind}-${datePart}-`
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
  throw createValidationError(kind === 'RKD' ? '当日入库单号已用尽' : '当日采购退货单号已用尽')
}

function readBoolean(value: unknown): boolean {
  if (typeof value === 'boolean') return value
  const text = String(value ?? '').trim().toLowerCase()
  return text === 'true' || text === '1' || text === 'yes'
}

function roundQty(value: number): number {
  return Math.round(value * 10000) / 10000
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100
}

function rowToPendingLine(row: Record<string, unknown>, batches: StockBatch[]): PendingInboundLine {
  // 退货行数量为负，队列里一律显示要退多少（正数）
  const orderedQty = Math.abs(roundQty(Number(row.qty ?? 0)))
  const cap = inboundCapOf(row)
  const receivedQty = cap.received
  return {
    recordId: Number(row.id),
    orderId: row.order_id == null ? null : Number(row.order_id),
    purchaseOrderNo: String(row.purchase_order_no ?? ''),
    pickedQty: roundQty(Number(row.picked_qty ?? 0)),
    address: row.order_id == null ? String(row.address ?? '').trim() : '',
    date: String(row.date ?? ''),
    goodsId: Number(row.goods_id ?? 0),
    code: String(row.code ?? ''),
    brand: String(row.brand ?? ''),
    spec: String(row.spec ?? ''),
    specUnit: String(row.spec_unit ?? ''),
    colorCode: String(row.color_code ?? ''),
    unit: String(row.unit ?? ''),
    orderedQty,
    receivedQty,
    // 待入库量按可入库上限算：备货型是「已提货 − 已入库」，不是「开单 − 已入库」
    remainingQty: cap.remaining,
    price: Number(row.price ?? 0),
    feeRate: Number(row.fee_rate ?? 0),
    batches,
    submitStatus: Number(row.submit_status ?? 0),
    goodsSpecId: Number(row.goods_spec_id ?? 0),
    // 分摊时的本车数量和现在的可入库量对不上，每单位分摊就作废，回到默认单价
    allocatedUnitFee: row.fa_allocation_id != null && roundQty(Number(row.fa_qty ?? 0)) === cap.remaining
      ? Number(row.fa_unit_fee_cents ?? 0) / 100
      : null,
    freightAllocationId: Number(row.fa_allocation_id ?? 0),
    isReturn: cap.isReturn,
    batchCosts: null,
  }
}

function parseInboundItemSummaries(value: unknown): StockInboundItemSummary[] {
  if (typeof value !== 'string' || !value) return []
  try {
    const rows = JSON.parse(value) as Array<Record<string, unknown>>
    if (!Array.isArray(rows)) return []
    return rows.map(item => ({
      code: String(item.code ?? ''),
      colorCode: String(item.colorCode ?? 'DF'),
      qty: roundQty(Number(item.qty ?? 0)),
      unit: String(item.unit ?? ''),
    }))
  } catch {
    return []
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
    purchaseOrders: readPurchaseOrderRefs(row.purchase_order_refs),
    hasDirectRecords: Number(row.has_direct_records ?? 0) === 1,
    supplierId: Number(row.supplier_id ?? 0),
    supplierName: String(row.supplier_name ?? ''),
    supplierType: row.supplier_type == null ? null : String(row.supplier_type),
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
    totalCost: roundMoney(Number(row.total_cost ?? 0)),
    itemSummaries: parseInboundItemSummaries(row.item_summaries_json),
  }
}

/** 一行最多分放几处（2026-10-27 用户定） */
export const MAX_INBOUND_LOCATION_SPLITS = 4

/**
 * 退货行从哪些批次扣：
 * · 传了 batches（多批次分摊退货）：逐批校验为库存里已有批次、不重复、数量 > 0 且合计等于实退；
 * · 没传 batches（老调用 / 单批次）：沿用 colorCode，单批全额扣减。
 * 每批各自按该批次的加权平均入库成本出库，没有带成本入库的批次退回进价。
 */
function resolveReturnBatches(
  db: AppDatabase,
  line: Record<string, unknown> | undefined,
  record: Record<string, unknown>,
  goodsId: number,
  warehouseId: number,
  code: string,
  receivedQty: number,
): Array<{ colorCode: string; qty: number; costPrice: number }> {
  const existing = goodsId > 0 ? getBatchesByGoods(db, [goodsId], warehouseId).get(goodsId) ?? [] : []
  const raw = Array.isArray(line?.batches) ? line.batches as Array<Record<string, unknown>> : null
  const costOf = (colorCode: string) => {
    const average = goodsId > 0 ? getBatchAverageCostCents(db, goodsId, colorCode) : null
    return average == null ? roundMoney(Number(record.price ?? 0)) : roundMoney(average / 100)
  }
  const assertBatchExists = (colorCode: string) => {
    // 退货只能从库存里已有的批次扣：扣一个不存在的批次只会凭空造出一个负数格子
    if (goodsId > 0 && !existing.some(batch => batch.colorCode === colorCode)) {
      throw createValidationError(
        `编号 ${code} 在「${warehouseNameOf(db, warehouseId)}」没有批次「${displayColorCode(db, colorCode)}」，退货要从已有的批次里扣`,
      )
    }
  }

  if (!raw || raw.length === 0) {
    const colorCode = resolveBatchColorCode(db, goodsId, warehouseId, line?.colorCode ?? record.color_code)
    assertBatchExists(colorCode)
    return [{ colorCode, qty: receivedQty, costPrice: costOf(colorCode) }]
  }

  const seen = new Set<string>()
  const resolved: Array<{ colorCode: string; qty: number; costPrice: number }> = []
  for (const piece of raw) {
    const rawColor = String(piece?.colorCode ?? '').trim()
    if (!rawColor) throw createValidationError(`编号 ${code} 分批退货有批次没选`)
    const colorCode = resolveBatchColorCode(db, goodsId, warehouseId, rawColor)
    assertBatchExists(colorCode)
    if (seen.has(colorCode)) {
      throw createValidationError(`编号 ${code} 退货批次「${displayColorCode(db, colorCode)}」重复了`)
    }
    seen.add(colorCode)
    const qty = roundQty(readNumber(piece?.qty))
    if (!(qty > 0)) {
      throw createValidationError(`编号 ${code} 批次「${displayColorCode(db, colorCode)}」的退货数量必须大于 0`)
    }
    resolved.push({ colorCode, qty, costPrice: costOf(colorCode) })
  }
  const total = roundQty(resolved.reduce((sum, piece) => sum + piece.qty, 0))
  if (total !== receivedQty) {
    throw createValidationError(`编号 ${code} 分批退货合计 ${total} 和实退 ${receivedQty} 对不上`)
  }
  return resolved
}

/**
 * 这一行放到哪：分放（locations 2 ~ 4 处）逐处校验，否则就是单个 location。
 * 分放时 location 记第一处，入库单明细、按库位搜索照旧能用它
 */
function resolveInboundLocations(
  db: AppDatabase,
  line: Record<string, unknown> | undefined,
  code: string,
  receivedQty: number,
): { location: string; locationSplits: Array<{ location: string; qty: number }> } {
  const raw = Array.isArray(line?.locations) ? line.locations as Array<Record<string, unknown>> : []
  if (raw.length <= 1) {
    return { location: resolveStorageLocation(db, raw[0]?.location ?? line?.location, code), locationSplits: [] }
  }
  if (raw.length > MAX_INBOUND_LOCATION_SPLITS) {
    throw createValidationError(`编号 ${code} 最多分放到 ${MAX_INBOUND_LOCATION_SPLITS} 个库位`)
  }
  const splits = raw.map(piece => {
    const location = resolveStorageLocation(db, piece?.location, code)
    if (!location) throw createValidationError(`编号 ${code} 分放有库位没选`)
    const qty = roundQty(readNumber(piece?.qty))
    if (!(qty > 0)) throw createValidationError(`编号 ${code} 分放到「${location}」的数量必须大于 0`)
    return { location, qty }
  })
  if (new Set(splits.map(piece => piece.location)).size !== splits.length) {
    throw createValidationError(`编号 ${code} 分放的库位重复了`)
  }
  const total = roundQty(splits.reduce((sum, piece) => sum + piece.qty, 0))
  if (total !== receivedQty) {
    throw createValidationError(`编号 ${code} 分放合计 ${total} 和实收 ${receivedQty} 对不上`)
  }
  return { location: splits[0].location, locationSplits: splits }
}

export function parseInboundLocationSplits(value: unknown): Array<{ location: string; qty: number }> {
  if (typeof value !== 'string' || !value) return []
  try {
    const rows = JSON.parse(value) as Array<{ location?: unknown; qty?: unknown }>
    return Array.isArray(rows)
      ? rows.map(row => ({ location: String(row.location ?? ''), qty: roundQty(Number(row.qty ?? 0)) })).filter(row => row.location)
      : []
  } catch {
    return []
  }
}

export function rowToInboundItem(row: Record<string, unknown>): StockInboundItem {
  const orderedQty = roundQty(Number(row.ordered_qty ?? 0))
  const receivedQty = roundQty(Number(row.received_qty ?? 0))
  return {
    id: Number(row.id),
    recordId: Number(row.record_id ?? 0),
    purchaseOrderId: Number(row.purchase_order_id ?? 0),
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
    costPrice: row.cost_price == null ? Number(row.price ?? 0) : Number(row.cost_price),
    location: String(row.location ?? ''),
    locationSplits: parseInboundLocationSplits(row.location_splits),
    diffReason: String(row.diff_reason ?? ''),
    remark: String(row.remark ?? ''),
  }
}
