export type SupplierType = string
export type StockStatus = 0 | 1 | 2  // 未入库 | 已入库 | 已打单
import type { DailyRepaymentReconciliation } from '../../backend/db/money/dailyRepayment'
export type { DailyRepaymentDifference, DailyRepaymentReconciliation } from '../../backend/db/money/dailyRepayment'
export type {
  CustomerMergeInput,
  CustomerMergeLedgerOverride,
  CustomerMergeLedgerPlan,
  CustomerMergePreview,
  CustomerMergeResult,
  CustomerMergeSummary,
} from '../../backend/db/money/customerMerge'

export type PayStatus = 0 | 1        // 未付款 | 已付款

export interface Supplier {
  id: number
  name: string
  type: SupplierType
  contact: string
  address: string
  phone: string
  brands: string[]
  remark: string
  goodsCount?: number
}

export interface Goods {
  id: number
  code: string
  brand: string
  spec: string
  specUnit: string
  /**
   * 绑定的规格实体：0 = 跟随该尺寸的默认规格，> 0 = 人工显式绑定。
   * 后端永远返回这个字段；写入侧可选，不传即 0（跟随默认）。
   */
  specId?: number
  unit: string
  supplierId: number
  supplierName: string
  price: number
  remark: string
}

export interface GoodsStats {
  totalGoods: number
  totalCatalogValue: number
  linkedSupplierCount: number
}

export interface PurchaseRecord {
  id: number
  /** 货款候选中的整单来源；此时 id 为 -purchaseOrderId，仅用于界面选择。 */
  purchaseOrderId?: number
  /** 非空表示这是备货型采购单的明细行；直发型进货记录为 null */
  orderId?: number | null
  /** 进哪个仓库：录入时的当前仓库，备货型照抄采购单。只在这个仓库的待审队列里出现 */
  warehouseId?: number
  date: string
  goodsId: number
  code: string
  spec: string
  /** 下单当时的规格单位快照，不随商品档案变 */
  specUnit?: string
  /** 色号（批次号）：同一编号不同色号会有色差，用来分辨是不是同一批。选填 */
  colorCode?: string
  /** 该编号当前绑定的规格实体 id（0 = 跟随尺寸默认）。换算显示用，不是单据事实 */
  goodsSpecId?: number
  unit: string
  qty: number
  /** 已提货数量，由提货流水汇总，仅采购单明细有意义 */
  pickedQty?: number
  supplierId: number
  supplierName: string
  supplierType?: SupplierType | null
  price: number
  subtotal: number
  /** 上车费单价（每 feeUnit 收多少），仅采购单明细有意义 */
  feeRate?: number
  /** 上车费计费单位，当前恒等于 unit，留给以后按规格换算计费 */
  feeUnit?: string
  /** 本行上车费金额 = qty × feeRate，开单时算死落库 */
  feeAmount?: number
  stockStatus: StockStatus
  // ── M2 入库审核流 ──
  /** 0无可入库量 1待审核 2已入库 3已驳回 9历史冻结。由系统判定，不再由人提交 */
  submitStatus: PurchaseSubmitStatus
  /** 已入库汇总，回写模式同 pickedQty */
  receivedQty: number
  submittedBy: number
  submittedAt: string
  rejectReason: string
  /** 「这批货是哪个客户要的」。address 是线索，绑定后以这个外键为准 */
  intendedLedgerId: number | null
  payStatus: PayStatus
  paymentVersion?: number
  payAmount: number | null
  payDate: string | null
  payMethod: string | null
  payDiffReason?: PurchasePaymentDiffReason | ''
  payDiffNote?: string
  /** 若付款/退款来自每日流水「货款」登记，记录对应流水日期；非空时不允许在进货记录页手动改回未付款 */
  payLinkedAccountDate?: string | null
  /** 采购单候选行携带的整单原应付总额（用于分批付款时展示已付/应付进度） */
  orderPayableAmount?: number
  address: string
  remark: string
}

import type { ExpenseSubtype, PurchasePaymentDiffReason } from '../domain/accountExpense'
export type { ExpenseSubtype, PurchasePaymentDiffReason } from '../domain/accountExpense'
export interface PurchasePaymentDraft { expectedPaymentVersion: number; warehouseId: number }
export interface PurchasePaymentItem {
  /** 整单付款使用 purchaseOrderId，purchaseRecordId 为 0。 */
  purchaseRecordId: number
  purchaseOrderId?: number
  amount: number
  diffReason?: PurchasePaymentDiffReason | ''
  diffNote?: string
  expectedPaymentVersion?: number
  warehouseId?: number
  code?: string
  spec?: string
  date?: string
  qty?: number
  subtotal?: number
  supplierName?: string
  price?: number
  unit?: string
  /** 采购单原应付总额与累计已付（重编/分批提示用） */
  orderPayableAmount?: number
  orderPaidAmount?: number
}
export interface PurchaseSupplierSummary {
  name: string
  payCount: number
  refundCount: number
  payDue: number
  refundDue: number
  latestDate: string
  totalCount: number
}

export type AccountDirection = 'INCOME' | 'EXPENSE'
export type AccountEntryType = '费用' | '成本' | '销售单' | '定金' | '欠款入账' | '其他'

export interface AccountEntry {
  id: number | string
  syncKey?: string
  version: number
  sortOrder: number
  date: string
  direction: AccountDirection
  entryType: AccountEntryType
  expenseSubtype?: ExpenseSubtype | null
  purchaseRecordId?: number | null
  purchaseItems?: PurchasePaymentItem[]
  trackingNumbers?: string[]
  purchasePayment?: PurchasePaymentDraft
  subject: string
  paymentMethod: string
  depositId?: number | null
  debtLedgerId?: number | null
  linkedDebtTransactionId?: number
  orderAmount?: number | null
  settlementDepositId?: number | null
  depositDeduction?: number
  writeOffAmount?: number
  amount: number
  remark: string
  createdAt?: string
  updatedAt?: string
}

export type AccountEntryDraft = Omit<AccountEntry, 'id' | 'version' | 'sortOrder' | 'createdAt' | 'updatedAt'> & {
  id?: number | string
  version?: number
  sortOrder?: number
  linkedDeposit?: LinkedDepositDraft
}

export interface AccountEntrySummary {
  income: number
  expense: number
  balance: number
  count: number
}

/** 销售日报（每日流水「日报」页签），口径见 backend/db/money/dailyReport.ts */
export interface DailyReport {
  date: string
  salesToday: number
  /** 今日出货（出库单）实际金额合计，含单据费用并加回定金抵扣；兼容尚未返回该字段的旧服务端。 */
  salesTodayOut?: number
  /** 今日退货单实际金额合计，正数，含单据费用；兼容尚未返回该字段的旧服务端。 */
  salesTodayReturn?: number
  salesMonth: number
  orderCount: number
  debtToday: number
  debtTodayCount: number
  /** 所选日期已过账、未被红冲且未退款的退货单合计，正数，含单据费用 */
  unrefundedToday: number
  repaymentToday: number
  repaymentTodayCount: number
  repaymentReconciliation: DailyRepaymentReconciliation
  writeOffToday: number
  outstandingDebt: number
  owingLedgerCount: number
  pendingDepositTotal: number
  pendingDepositCount: number
  newDepositCount: number
  methods: Array<{ method: string; opening: number; income: number; expense: number; closing: number }>
  /** via：收款方式，或「定金抵扣」「欠款」「未收款」「未退款」 */
  orders: Array<{ orderNo: string; via: string; amount: number; remark: string }>
  orderNoGaps: string[]
  others: Array<{ kind: string; detail: string; method: string; amount: number }>
  fees: Array<{ detail: string; method: string; amount: number; subtype?: ExpenseSubtype }>
  /** 成本单列；兼容尚未返回该字段的旧服务端。 */
  costs?: Array<{ detail: string; method: string; amount: number; subtype?: ExpenseSubtype }>
}

export interface LinkedDebtOrderRef {
  orderNo: string
  date: string
  entryId: number
}

export interface DebtCustomerRank {
  customerId: number
  customer: string
  phone?: string
  ledgerCount: number
  debtAmount: number
  percent: number
  isEmpty?: boolean
}

export interface DebtDashboardStats {
  totalReceivable: number
  monthDebt: number
  monthDebtCount: number
  monthPayment: number
  monthPaymentCount: number
  monthAccountReceipt: number
  monthAccountReceiptCount: number
  /** 本月减免，不算回款 */
  monthWriteOff: number
  monthWriteOffCount: number
  topCustomers: DebtCustomerRank[]
}

export interface AccountPaymentReminder {
  action: 'CREATE_PAYMENT' | 'DELETE_PAYMENT'
  accountEntryId?: number
  transactionId?: number
  version?: number
  syncKey: string
  date: string
  ledgerId: number
  ledgerAddress: string
  customer: string
  amount: number
  paymentMethod: string
  remark: string
  ledgerStatus: LedgerStatus
  /** 非空表示用户确认忽略此提醒 */
  ignoredAt?: string
  /** 用户可核对的同地址、同金额历史收款 */
  ledgerMatches?: AccountPaymentLedgerMatch[]
}

export interface AccountPaymentLedgerMatch {
  transactionId: number
  version: number
  amount: number
  ledgerAddress: string
  previousLink: boolean
  date: string
  paymentMethod: string
  remark: string
}

export type AccountPaymentReminderResolution = 'IGNORED' | 'ALREADY_LINKED'

export interface AccountPaymentReminderIgnoreResult {
  resolution: AccountPaymentReminderResolution
  syncKey: string
}

export type DepositStatus = 'PENDING_DEDUCTION' | 'PARTIALLY_DEDUCTED' | 'DEDUCTED' | 'REFUNDED'

export interface DepositRecord {
  id: number
  date: string
  orderNo: string
  depositAmount: number
  /** 已抵扣与可用余额；原定金金额不随抵扣改变 */
  deductedAmount?: number
  remainingAmount?: number
  paymentMethod: string
  address: string
  contact: string
  contactPhone: string
  remark: string
  status: DepositStatus
  origin: 'MANUAL' | 'ACCOUNT_ENTRY'
  version: number
  createdAt: string
  updatedAt: string
  statusChangedAt?: string
  statusChangeReason?: string
}

export type DepositRecordDraft = Omit<DepositRecord, 'id' | 'origin' | 'version' | 'createdAt' | 'updatedAt' | 'statusChangedAt' | 'statusChangeReason'> & {
  expectedVersion?: number
  statusChangeReason?: string
}

export type LinkedDepositDraft = DepositRecordDraft & { id?: number }

export type TodoStatus = 'TODO' | 'IN_PROGRESS' | 'DONE'
export type TodoPriority = 'HIGH' | 'MEDIUM' | 'LOW'

export interface TodoAssigneeOption {
  id: number
  displayName: string
  avatar: string
  isSystemAdmin: boolean
}

export interface TodoTask {
  id: number
  title: string
  description: string
  status: TodoStatus
  priority: TodoPriority
  assignee: string
  assigneeUserId: number
  assigneeReadAt: string
  createdBy: number
  createdByName: string
  /** 提醒时间，支持 YYYY-MM-DD HH:mm（精确到时分）与历史 YYYY-MM-DD */
  dueDate: string | null
  sortOrder: number
  createdAt: string
  updatedAt: string
  completedAt: string | null
}

export interface TodoTaskDraft {
  title: string
  description?: string
  status?: TodoStatus
  priority?: TodoPriority
  assignee?: string
  assigneeUserId?: number
  dueDate?: string | null
  sortOrder?: number
}

export interface TodoFilters {
  search?: string
  status?: TodoStatus | ''
  priority?: TodoPriority | ''
  assignee?: string
  dueFrom?: string
  dueTo?: string
}

export interface TodoReorderItem {
  id: number
  status: TodoStatus
  sortOrder: number
}

export type AttendanceStatus = 'FULL' | 'HALF' | 'REST'

export interface AttendanceEmployee {
  id: number
  employeeNo: string
  name: string
  createdAt: string
  updatedAt: string
}

export type AttendanceEmployeeDraft = Pick<AttendanceEmployee, 'name'> & { employeeNo?: string }

export interface AttendanceRecord {
  id: number
  employeeId: number
  date: string
  status: AttendanceStatus
  updatedAt: string
}

export interface AttendanceRecordDraft {
  employeeId: number
  date: string
  status: AttendanceStatus
}

export interface AttendanceSalaryConfig {
  id: number
  employeeId: number
  month: string
  monthlySalary: number
  entitledRestDays: number
  updatedAt: string
}

export type AttendanceSalaryConfigDraft = Pick<
  AttendanceSalaryConfig,
  'employeeId' | 'month' | 'monthlySalary' | 'entitledRestDays'
>

export interface LogEntry {
  id: number
  datetime: string
  content: string
  category: LogCategory
  operatorName?: string
}

export type LogCategory = 'account' | 'supplier' | 'goods' | 'purchase' | 'system' | 'other'
export type LogAction = 'create' | 'update' | 'delete' | 'archive' | 'system' | 'other'

export interface DashboardStats {
  monthlyAmount: number
  unstockedCount: number
  uninvoicedCount: number
  unpaidAmount: number
  unpaidSupplierCount: number
  totalRecords: number
  monthlyRecords: number
  unrefundedAmount?: number
  unrefundedCount?: number
  totalReturnAmount?: number
  totalReturnCount?: number
  topSuppliers?: { supplier: string; amount: number }[]
}

export type CreateSupplierDto = Omit<Supplier, 'id'>
export type UpdateSupplierDto = Partial<CreateSupplierDto>

/**
 * 规格实体 = (尺寸, 片/箱, kg/箱) 三元组。同一尺寸可以有多条箱规，
 * 所以没有唯一可读名，界面上一律显示复合标签（见 formatSpecProfileLabel）。
 *
 * **单位对不是固定的「片 / 箱」**：瓷砖是 7 片 = 1 箱，腰线可能是 7 支 = 1 盒，
 * 辅料可能是 10 个 = 1 包。两个单位都由用户填、都存在这条规格上，
 * 换算时拿 subUnit 去跟 goods.unit / 单据行的 unit 对，对不上就不换算。
 */
export interface SpecProfile {
  id: number
  sizeText: string
  specUnit: string
  /** 录入 / 零售单位：片、支、个… */
  subUnit: string
  /** 包装单位：箱、盒、包… */
  baseUnit: string
  /** 1 个 baseUnit = N 个 subUnit */
  subPerBase: number
  /** 1 个 baseUnit = M kg，0 表示还没录 */
  weightPerBase: number
  /** 「该尺寸 + 该录入单位」的默认规格；spec_id = 0 的编号跟随它 */
  isDefault: boolean
  remark: string
}

/** 某个尺寸在商品档案里的覆盖情况，用来排补资料的优先级。 */
export interface SpecSizeCoverage {
  sizeText: string
  /** 商品档案里有多少个编号用这个尺寸 */
  goodsCount: number
  /** 这个尺寸已经配了几条换算规则；0 = 还没配，≥2 = 有歧义需要人工确认 */
  profileCount: number
}

/**
 * 尺寸改名 / 合并会动到什么。规格文本在四个入口都能自由输入，录错字会持续发生，
 * 所以改名要把「商品 + 字典 + 换算规则」三处一起改。**单据里的规格文本不动**，那是历史事实。
 */
export interface SpecSizeRenamePlan {
  fromSizeText: string
  toSizeText: string
  /** 会被改写规格文本的编号数 */
  goodsCount: number
  /** 目标尺寸当前已有的编号数；> 0 说明这是合并不是单纯改名 */
  targetGoodsCount: number
  /** 会挪到目标尺寸下的换算规则数 */
  movedProfileCount: number
  /** 其中与目标已有规则完全相同、会被合并删掉的条数 */
  mergedProfileCount: number
  /** 因为规则被合并而改绑到目标同名规则的编号数 */
  rebindGoodsCount: number
  /** 单据里出现过多少次这个尺寸文本（不会被改，只是告知） */
  documentCount: number
  /** 字典里有没有这条 */
  inDictionary: boolean
  /**
   * 影响面超过阈值（10 个编号），执行时必须输系统安全码。
   * 改名是批量改主数据、**没有撤销**，改错只能靠备份回滚，所以大范围的要停一下。
   */
  requiresSecurityCode: boolean
  /** 系统安全码有没有设过。没设过要引导去「设置 → 系统安全码管理」，而不是让人对着输入框猜 */
  securityCodeSet: boolean
}

export type CreateSpecProfileDto = Omit<SpecProfile, 'id'>
export type UpdateSpecProfileDto = Partial<CreateSpecProfileDto>

export type CreateGoodsDto = Omit<Goods, 'id'>
export type UpdateGoodsDto = Partial<CreateGoodsDto>

/**
 * 入库审核流的字段由服务端管理，客户端不传：
 * submitStatus / receivedQty / submittedBy / submittedAt / rejectReason
 * 只能由提交、审核、驳回这几个动作改，走各自的专用接口。
 * intendedLedgerId 同理，走 /api/stock-inbound/records/:id/ledger 绑定。
 */
type ServerManagedPurchaseFields =
  | 'submitStatus' | 'receivedQty' | 'submittedBy' | 'submittedAt' | 'rejectReason' | 'intendedLedgerId'
  | 'payLinkedAccountDate'

export type CreatePurchaseDto = Omit<PurchaseRecord, 'id' | 'subtotal' | ServerManagedPurchaseFields> & {
  confirmStockShortage?: boolean
}
export type UpdatePurchaseDto = Partial<Omit<PurchaseRecord, 'id' | ServerManagedPurchaseFields>>

export type QtyDirection = 'in' | 'out'

export interface PurchaseFilters {
  supplierName?: string
  includeEntrySyncKey?: string
  dateFrom?: string
  dateTo?: string
  supplierId?: number
  stockStatus?: StockStatus
  /** 审核状态，表格快选：1 待审核，2 已入库（后端连历史记录 9 一起算） */
  submitStatus?: number
  payStatus?: PayStatus
  qtyDirection?: QtyDirection
  search?: string
  page?: number
  pageSize?: number
}

// ── 备货型采购单 ────────────────────────────────────────────────────────
// 一次向供货商开单多个编号，货暂存供货商处，按需分批提货、整单结算。

/** DRAFT = 草稿（不占单号、不能提货付款），OPEN = 已开单 */
export type PurchaseOrderStatus = 'DRAFT' | 'OPEN' | 'VOID'

export interface PurchaseOrder {
  id: number
  /** 草稿是空串：单号确认开单时才分配 */
  orderNo: string
  status: PurchaseOrderStatus
  /** 开单时的当前仓库，整张单的提货都进这个仓库 */
  warehouseId?: number
  date: string
  supplierId: number
  supplierName: string
  supplierType?: SupplierType | null
  itemCount: number
  /** 开单总量 */
  totalQty: number
  /** 已提总量 */
  pickedQty: number
  /** 未提货量 = totalQty - pickedQty */
  remainingQty: number
  /** 货款合计（明细 subtotal 之和），不含任何费用 */
  totalAmount: number
  /** 行级费用合计（上车费） */
  itemFeeAmount: number
  /** 整单费用合计（送货费等） */
  orderFeeAmount: number
  /** 费用合计 = itemFeeAmount + orderFeeAmount */
  feeAmount: number
  /** 应付 = totalAmount + feeAmount，结算与结清判定都以它为准 */
  payableAmount: number
  payStatus: PayStatus
  /** 累计已付金额 */
  payAmount: number
  /** 未结清：已结清（payStatus === 1）为 0，否则为 max(0, payableAmount - payAmount) */
  unpaidAmount: number
  payDate: string | null
  payMethod: string | null
  payDiffReason?: PurchasePaymentDiffReason | ''
  payDiffNote?: string
  remark: string
  createdAt: string
  /** 确认开单的时间；草稿和这一列上线前开的单是空串 */
  openedAt: string
  /** 作废时间；没作废是空串 */
  voidedAt: string
  updatedAt: string
}

export interface PurchaseOrderItem extends PurchaseRecord {
  pickedQty: number
  remainingQty: number
  /** 可入库的数量 = 已提货 − 已入库。备货型只有提到手的货才能入库 */
  inboundableQty: number
}

export interface PurchasePickup {
  id: number
  recordId: number
  date: string
  qty: number
  remark: string
  /** 同一次提交（一车）的流水同一个值；老流水是 p<id>，自成一批 */
  batchKey: string
  createdAt: string
}

/** 整单费用：送货费、卸车费等，不针对某个编号。金额可为负（抹零/优惠） */
export interface PurchaseOrderFee {
  id: number
  orderId: number
  name: string
  amount: number
  remark: string
}

export interface PurchaseOrderDetail extends PurchaseOrder {
  /** 关联的已红冲入库单张数（全部入库单红冲且未付款时允许作废） */
  reversedInboundCount?: number
  items: PurchaseOrderItem[]
  fees: PurchaseOrderFee[]
  pickups: PurchasePickup[]
}

export interface PurchaseOrderStats {
  totalOrders: number
  pendingOrders: number
  pendingSupplierCount: number
  totalQty: number
  pickedQty: number
  pendingQty: number
  pendingAmount: number
  /** 货款合计，不含费用 */
  totalAmount: number
  /** 费用合计（上车费 + 整单费用） */
  feeAmount: number
  /** 应付 = totalAmount + feeAmount */
  payableAmount: number
  paidAmount: number
  unpaidAmount: number
}

export type PickState = 'pending' | 'done'

export interface PurchaseOrderFilters {
  dateFrom?: string
  dateTo?: string
  supplierId?: number
  payStatus?: PayStatus
  pickState?: PickState
  status?: PurchaseOrderStatus
  search?: string
  page?: number
  pageSize?: number
}

export interface PurchaseOrderItemDraft {
  id?: number
  goodsId?: number
  code: string
  spec: string
  specUnit?: string
  /** 色号（批次号），选填 */
  colorCode?: string
  unit: string
  qty: number
  price: number
  /** 上车费单价，按开单量计费；0 表示不收 */
  feeRate?: number
  remark: string
}

export interface PurchaseOrderFeeDraft {
  name: string
  amount: number
  remark: string
}

export interface PurchaseOrderDraft {
  /** 新建时 true = 存成草稿 */
  draft?: boolean
  date: string
  supplierId: number
  supplierName: string
  remark: string
  items: PurchaseOrderItemDraft[]
  fees: PurchaseOrderFeeDraft[]
}

/** 批量提货：一车拉的几个编号一次提交 */
export interface PurchasePickupBatchDraft {
  date: string
  /** 车牌 / 司机等 */
  remark: string
  lines: { recordId: number; qty: number }[]
}

/** 「导出明细」的一行：明细行 + 所属采购单 */
export interface PurchaseOrderExportRow extends PurchaseRecord {
  orderNo: string
  orderDate: string
  remainingQty: number
}

export interface PurchasePickupDraft {
  recordId: number
  date: string
  qty: number
  remark?: string
}

export interface PurchaseOrderPaymentDraft {
  amount: number
  date: string
  method: string | null
}

/** 更正累计已付：paidAmount 是改写后的累计值，不是本次付款额 */
export interface PurchaseOrderPayCorrectionDraft {
  paidAmount: number
  date: string
  method: string | null
}

export interface SupplierFilters {
  type?: SupplierType | ''
  name?: string
  contact?: string
  page?: number
  pageSize?: number
}

export interface GoodsFilters {
  supplierId?: number | ''
  code?: string
  spec?: string
  page?: number
  pageSize?: number
}

export interface LogFilters {
  dateFrom?: string
  dateTo?: string
  search?: string
  category?: LogCategory | ''
  action?: LogAction | ''
  page?: number
  pageSize?: number
}

export interface PagedResult<T> {
  rows: T[]
  total: number
  page: number
  pageSize: number
}

// ── 进销存 · 库存 ────────────────────────────────────────────────────────
/** 「没有指定色号」的哨兵批次。色号即批次，库存维度是 (编号, 色号, 仓库)。 */
export const DEFAULT_COLOR_CODE = 'DF'

/** 入为正、出为负由 qty 的符号表达，不体现在类型名里 */
export type StockMovementType =
  | 'OPENING'
  | 'PURCHASE_IN'
  | 'SALES_OUT'
  | 'SALES_RETURN_IN'
  | 'PURCHASE_RETURN_OUT'
  | 'COUNT_ADJUST'
  | 'MANUAL_ADJUST'
  /** 编号合并：被合并编号转出 / 保留编号转入（2026-10-15） */
  | 'MERGE_OUT'
  | 'MERGE_IN'

export interface Warehouse {
  id: number
  name: string
  isDefault: boolean
  isActive: boolean
  createdAt: string
}

export interface StockBalance {
  goodsId: number
  code: string
  /** 商品档案上绑定的供货商。编号会重名，靠它区分；空串 = 没绑 */
  supplierName: string
  brand: string
  spec: string
  specUnit: string
  unit: string
  /** 商品绑定的规格 id，0 = 跟随尺寸默认。换算「折合 X箱Y片」用 */
  specId: number
  colorCode: string
  warehouseId: number
  warehouseName: string
  qty: number
  updatedAt: string
  /**
   * 库位分布的一行文字：只有一处时是库位名，多处时如「A区-3(30)、B区-1(20)」；空串 = 没记过。
   * 同一批货可以分放几处（2026-10-23），各处数量看 locations
   */
  location: string
  /** 库位分布，先进货的在前；location 空串 = 未指定库位的货。各处之和 = 结存 */
  locations: StockLocationSplit[]
  /** 最近一笔入库的成本（整数分）。无 `view.cost` 权限时后端置 null */
  lastCostCents: number | null
  /** 估值使用的批次加权平均单位成本（分，可带小数）；includeValue 时返回 */
  averageUnitCostCents?: number | null
  /** 带符号的库存金额（整数分）；includeValue 时返回，缺成本或无权限为 null */
  valueCents?: number | null
  /** 各库位分配后的金额，已处理分钱尾差；只在 includeValue 时返回 */
  locationValues?: Array<{ location: string; valueCents: number | null }>
  /** 停滞天数：距最近一次销售出库多少天，从没卖过的从第一笔流水算。结存不为正时为 null */
  idleDays: number | null
  /** 已禁用：这批不会再到货，采购入库时不再列出。只有结存为 0 才能禁用 */
  disabled: boolean
  /** 登记的新色号、还没有任何进出（2026-10-25）：可以改库位、参考进价，可以删 */
  isNew: boolean
}

/** 登记新色号（库存 0）。参考进价单位是分；没有「看成本」权限时后端给 null */
export interface RegisteredBatch {
  goodsId: number
  code: string
  colorCode: string
  warehouseId: number
  location: string
  refCostCents: number | null
}

export interface NewBatchDefaults {
  goodsId: number
  code: string
  /** 这个编号在当前仓库已有的色号（含已出完、已登记的） */
  colors: string[]
  refCostCents: number | null
}

export interface StockMovement {
  id: number
  date: string
  type: StockMovementType
  goodsId: number
  code: string
  spec: string
  colorCode: string
  unit: string
  warehouseId: number
  warehouseName: string
  qty: number
  /** 无 view.cost 权限时被脱敏为 null（见 backend/db/permission.ts） */
  costCents: number | null
  sourceType: string
  sourceLineId: number
  operatorId: number
  operatorName: string
  remark: string
  createdAt: string
  /** 该格子（编号 × 色号 × 仓库）过完这一笔后的结存，不受日期 / 类型筛选影响 */
  balanceAfter: number
  /** 来源单据号；手工调整等无来源的流水为空串 */
  sourceOrderNo: string
  sourceOrderId: number
  /**
   * 编号合并的另一头（合并调入 / 调出才有，其余为 0 / 空串）：
   * 合并调入 → 从哪个编号、哪个色号转来的；合并调出 → 转到了哪个编号、哪个色号。
   * 被合并编号的档案已删除，靠它从保留编号的流水跳回去看被合并编号的历史
   */
  mergeOtherGoodsId: number
  mergeOtherCode: string
  mergeOtherColor: string
}

export interface StockMovementSummary {
  /** 起始日之前的结存 */
  openingQty: number
  inQty: number
  outQty: number
}

/** 按编号分页的结存：total 是编号数，cellTotal 是格子数 */
export interface StockBalancePage extends PagedResult<StockBalance> {
  cellTotal?: number
  /** 当前筛选的全部批次，分页前计算 */
  summary?: StockValueSummary
}

export interface StockValueSummary {
  /** 已知成本金额；非零批次全部缺成本、或无成本权限时为 null */
  valueCents: number | null
  costMissingRows: number
  costedRows: number
  negativeRows: number
}

export interface StockMovementPage extends PagedResult<StockMovement> {
  summary?: StockMovementSummary
}

/** 出入库流水页的类型：库存流水的类型，外加台账上手工挪库位（不是库存流水，不影响结存总数） */
export type StockLedgerType = StockMovementType | 'LOCATION_MOVE'

/**
 * 按库位的一行流水（2026-10-24）：一笔库存流水在某一处动了多少，一笔从两处扣的出库是两行；
 * 手工挪库位是两行（来源减、目标加）。balanceAfter 是该格子（编号 × 色号 × 仓库 × 库位）过完这一行后的结存
 */
export interface StockLocationMovement extends Omit<StockMovement, 'type'> {
  type: StockLedgerType
  /** 对应的库存流水；0 = 手工挪库位 */
  movementId: number
  /** 空串 = 未指定库位 */
  location: string
}

export interface StockLocationMovementPage extends PagedResult<StockLocationMovement> {
  summary?: StockMovementSummary
  /** 选定编号时：这个范围里出现过的库位（不受库位筛选影响，含已出完的），空串 = 未指定 */
  locations?: string[]
}

/** 按库位的流水筛「未指定库位」时传它（同后端 NO_LOCATION_FILTER） */
export const NO_LOCATION_FILTER = '__none__'

export interface StockLowCoverPreview {
  code: string
  colorCode: string
  qty: number
  unit: string
  coverDays: number
}

export interface StockRemnantPreview {
  code: string
  colorCode: string
  qty: number
  unit: string
}

export interface StockStats {
  activeGoodsCount: number
  activeBalanceRows: number
  totalQty: number
  dfQty: number
  /** DF 混池占比，0~1。运营纪律指标：过高意味着批次管理名存实亡 */
  dfRatio: number
  negativeRows: number
  /** 呆滞预警是否开启（预警规则里可关） */
  staleEnabled: boolean
  /** 呆滞判定天数（预警规则，默认 90） */
  staleDays: number
  /** 呆滞：结存为正、超过 staleDays 天没有销售出库 */
  staleRows: number
  staleQty: number
  /** 呆滞库存占用资金（整数分）。没有看成本权限时为 null */
  staleValueCents: number | null
  /** 找不到入库成本、没算进占用资金的呆滞格子数 */
  staleCostMissingRows: number
  /** 全仓正库存总估值（整数分，不含负库存抵减）。无看成本权限或全部缺成本时为 null */
  positiveValueCents: number | null
  positiveCostedRows: number
  positiveCostMissingRows: number
  /** 今日（YYYY-MM-DD）已过账库存变动笔数（不含编号合并） */
  todayDate: string
  todayInCount: number
  todayOutCount: number
  todayPurchaseInCount: number
  todaySalesOutCount: number
  todayReturnCount: number
  todayAdjustCount: number
  /** 快断货：按近 30 天日均净出库估算，可售不足 lowCoverDays 天的非零头格子数 */
  lowCoverDays: number
  lowCoverRows: number
  lowCoverPreview: StockLowCoverPreview[]
  /** 零头色号：同编号还有大货色号在库、该色号结存不足 remnantQty 的尾货格子数 */
  remnantQty: number
  remnantRows: number
  remnantPreview: StockRemnantPreview[]
}

/** 库存预警规则（「库存预警」页签最下方维护，只有管理员能改） */
export interface StockAlertRules {
  dfEnabled: boolean
  /** DF 占比阈值，百分数 1~100 */
  dfThresholdPct: number
  staleEnabled: boolean
  staleDays: number
  lowStockEnabled: boolean
  /** 编号合计结存低于它算低库存（各编号自己的单位） */
  lowStockQty: number
  /** 只看近多少天卖过的编号 */
  lowStockSalesDays: number
  /** 低库存排除只走过调货的编号（有调货记录、从没开过采购单），默认开 */
  lowStockExcludeDirect: boolean
  /** 调货开单追踪：入库满 trackDays 天还没对上销售单，在销售单列表页出横幅 */
  trackEnabled: boolean
  trackDays: number
  /** DF（没有色号的混池批次）在界面上显示成什么。只改显示，库里仍存 DF */
  dfLabel: string
}

export interface StockAlertCell {
  goodsId: number
  code: string
  spec: string
  unit: string
  colorCode: string
  warehouseId: number
  warehouseName: string
  qty: number
}

export interface NegativeStockAlert extends StockAlertCell {
  /** 最近一次让结存减少的流水；没有时为空串 */
  lastOutDate: string
  lastOutOrderNo: string
}

export interface StaleStockAlert extends StockAlertCell {
  idleDays: number
  /** 最近一次销售出库；从没卖过为空串 */
  lastSaleDate: string
  firstDate: string
  /** 占用资金（整数分）。找不到成本或没有看成本权限时为 null */
  valueCents: number | null
}

export interface LowStockAlert {
  goodsId: number
  code: string
  spec: string
  unit: string
  /** 编号合计结存 */
  qty: number
  lastSaleDate: string
}

export interface StockAlerts {
  rules: StockAlertRules
  negativePolicy: StockNegativePolicy
  negative: NegativeStockAlert[]
  stale: {
    rows: StaleStockAlert[]
    /** 没有看成本权限时为 null */
    valueCents: number | null
    costMissingRows: number
  }
  df: {
    ratio: number
    over: boolean
    qty: { df: number; batch: number }
    goods: { df: number; batch: number }
    monthIn: { df: number; batch: number }
  }
  lowStock: LowStockAlert[]
  /** 页签角标：负库存 + 呆滞 + 低库存的项数 */
  badgeCount: number
}

export type StockSummaryGroupBy = 'goods' | 'batch'

export interface StockSummaryFilters {
  dateFrom?: string
  dateTo?: string
  groupBy?: StockSummaryGroupBy
  warehouseId?: number
  search?: string
  hideIdle?: boolean
  page?: number
  pageSize?: number
}

/** 进销存汇总的一行数量与金额。合计行也是这个形状 */
export interface StockSummaryFigures {
  openingQty: number
  /** 期初建账（OPENING） */
  buildQty: number
  purchaseInQty: number
  /** 采购退货出库，正数 */
  purchaseReturnQty: number
  /** 销售出库，正数 */
  salesOutQty: number
  salesReturnQty: number
  /** 盘盈为正、盘亏为负 */
  adjustQty: number
  /** 红冲，带符号 */
  reversalQty: number
  /** 编号合并转入（正）/ 转出（负）。不算盘盈亏，全店合计为 0 */
  mergeQty: number
  closingQty: number
  /** 销售净额（出库 − 退货，不含单据费用），整数分 */
  salesCents: number
  /** 毛利，整数分；没有看成本权限时为 null */
  grossProfitCents: number | null
  costMissingLines: number
  /** 盘盈亏金额，整数分；没有看成本权限时为 null */
  adjustValueCents: number | null
  adjustCostMissing: number
}

export interface StockSummaryRow extends StockSummaryFigures {
  goodsId: number
  code: string
  supplierName: string
  brand: string
  spec: string
  unit: string
  specId: number
  /** 按批次汇总时是色号；按编号汇总时为空串 */
  colorCode: string
}

export interface StockSummaryReport {
  dateFrom: string
  dateTo: string
  groupBy: StockSummaryGroupBy
  rows: StockSummaryRow[]
  totals: StockSummaryFigures
  total: number
  page: number
  columns: { build: boolean; reversal: boolean; merge: boolean }
}

export interface StockBalanceFilters {
  includeValue?: boolean
  code?: string
  /** 编号 / 品牌 / 规格 / 色号 任一模糊匹配 */
  search?: string
  goodsId?: number
  brand?: string
  spec?: string
  colorCode?: string
  warehouseId?: number
  colorScope?: 'df' | 'batch'
  /** 默认 true：3161 个商品档案里仅 344 个有过进货记录 */
  onlyNonZero?: boolean
  onlyNegative?: boolean
  /** 只看呆滞库存（M6） */
  onlyStale?: boolean
  /** 只看快断货批次（可售不足 7 天的非零头） */
  onlyLowCover?: boolean
  /** 只看零头色号（同编号仍有大货色号在库的尾货） */
  onlyRemnant?: boolean
  /**
   * 带上已出完（结存 0）的格子，回查流水用。'cells' = 有结存的编号连同它们已出完的色号；
   * 'all' = 凡有过流水的格子都要。传了它 onlyNonZero 不再生效
   */
  soldOut?: 'cells' | 'all'
  /** 'goods' = 按编号分页，同一编号的格子不会被切到两页 */
  groupBy?: 'goods'
  /** 排序：按编号的结存合计（qty_desc / qty_asc）或按最后变动时间倒序（updated_desc）；不传 = 按编号 */
  sort?: 'qty_desc' | 'qty_asc' | 'updated_desc'
  page?: number
  pageSize?: number
}

export interface StockMovementFilters {
  goodsId?: number
  code?: string
  colorCode?: string
  warehouseId?: number
  type?: StockMovementType
  sourceType?: string
  dateFrom?: string
  dateTo?: string
  order?: 'asc' | 'desc'
  /** 按库位的流水才用：某一处，NO_LOCATION_FILTER = 未指定库位 */
  location?: string
  /** 附带期初 / 本期入 / 本期出汇总 */
  withSummary?: boolean
  page?: number
  pageSize?: number
}

/** 全局生效，不按客户区分。口径是「不允许出现负库存」，范围比「不允许超卖」大 */
export type StockNegativePolicy = 'FORBID' | 'WARN' | 'OFF'

// ── 进销存 · 盘点单 ──────────────────────────────────────────────────────
export type StockCountType = 'OPENING' | 'ROUTINE'
export type StockCountStatus = 'DRAFT' | 'POSTED' | 'VOID'

export interface StockCountItem {
  id: number
  goodsId: number
  code: string
  /** 商品档案上现在绑定的供货商。编号会重名，靠它区分；空串 = 没绑 */
  supplierName: string
  spec: string
  colorCode: string
  unit: string
  /** 录入当时的账面数快照，不是过账时现取的 */
  bookQty: number
  actualQty: number
  diffQty: number
  /** 期初建账的单位成本（元）；null = 没填（过账取批次均价 / 档案进价）。日常盘点恒为 null */
  costPrice: number | null
  remark: string
}

export interface StockCountOrder {
  reversedAt: string
  id: number
  orderNo: string
  date: string
  countType: StockCountType
  warehouseId: number
  warehouseName: string
  status: StockCountStatus
  remark: string
  createdBy: number
  createdByName: string
  postedBy: number
  postedByName: string
  postedAt: string
  createdAt: string
  updatedAt: string
  itemCount: number
  gainQty: number
  lossQty: number
  items?: StockCountItem[]
}

export interface StockCountFilters {
  search?: string
  status?: StockCountStatus
  countType?: StockCountType
  warehouseId?: number
  dateFrom?: string
  dateTo?: string
  page?: number
  pageSize?: number
}

export interface StockCountItemDto {
  goodsId: number
  code?: string
  spec?: string
  colorCode?: string
  unit?: string
  bookQty?: number
  actualQty: number
  /** 只有期初建账会保存；null = 没填 */
  costPrice?: number | null
  remark?: string
}

/** 盘点单「添加商品」弹窗选中的一格；实盘数由盘点单页面填默认值 */
export interface PickedCountLine {
  goodsId: number
  code: string
  supplierName: string
  spec: string
  colorCode: string
  unit: string
  bookQty: number
}

export interface StockCountOrderDto {
  date?: string
  countType?: StockCountType
  warehouseId?: number
  remark?: string
  items?: StockCountItemDto[]
}

export interface StockCountPostResult {
  order: StockCountOrder
  /** 实际产生流水的行数。差异为 0 的行不写流水 */
  postedLines: number
  skippedLines: number
}

export interface StockCountImportPreview {
  matched: Array<{
    goodsId: number
    code: string
    supplierName: string
    spec: string
    colorCode: string
    unit: string
    bookQty: number
    actualQty: number
    diffQty: number
    /** 期初成本（元）；文件里没有「成本」列或留空为 null */
    costPrice: number | null
  }>
  /** 编号（+ 供货商）在商品档案里找不到。不静默丢弃——丢掉就等于期初直接少货 */
  unknownCodes: Array<{ code: string; supplierName: string; colorCode: string; actualQty: number }>
  /** 编号重名、供货商没填或不够区分。candidates 是对得上的那几件商品的供货商 */
  ambiguous: Array<{ code: string; supplierName: string; colorCode: string; candidates: string[] }>
  duplicates: Array<{ code: string; colorCode: string }>
  invalidQty: Array<{ code: string; colorCode: string; raw: string }>
  /** 成本填了但不是不小于 0 的数字，整行不导入 */
  invalidCost: Array<{ code: string; colorCode: string; raw: string }>
  /** 色号留空、已归入 DF 混池的行数 */
  defaultedColorCount: number
}

// ── 进销存 · 采购入库审核流 ──────────────────────────────────────────────
/**
 * 1待审核 2已入库 9历史冻结（进销存上线前的存量记录）。3 = 已驳回，驳回已于 2026-09-23 下线，
 * 只剩老数据可能带着（启动时会被放回正常流程）。
 * 0 = 当前没有可入库的量：备货型还没提货（或本批已审完、等下次提货），或退款行。
 * **由系统判定，不再由人提交**——有可入库量就自动是 1。
 */
export type PurchaseSubmitStatus = 0 | 1 | 2 | 3 | 9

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
  /** 进价。没有审核入库权限（= 不能看成本）时为 null */
  price: number | null
  /** 采购单上的上车费（每单位）。入库单价默认 = 进价 + 上车费。不能看成本时为 null */
  feeRate: number | null
  /** 这个编号在入库仓库里现有的批次，审核时选「并入哪一批」 */
  batches: StockBatch[]
  submitStatus: PurchaseSubmitStatus
  /** 商品档案绑定的规格 id（0 = 跟随尺寸默认）。费用分摊工具按它算件数、重量 */
  goodsSpecId: number
  /**
   * 费用分摊算出的每单位分摊（元）：这条记录最新一次、还没入库的分摊记录。有值时入库单价按
   * 进价 + 上车费 + 它 预填，算分摊的人和审核的人不是同一个也能看到。分摊后数量变了、不能看成本时为 null
   */
  allocatedUnitFee: number | null
  /** 上面那条分摊记录的 id，没有为 0 */
  freightAllocationId: number
  /** 调货记录的退货行（数量为负）：审核 = 从库存扣减。数量字段都是正数（要退多少） */
  isReturn: boolean
  /**
   * 退货行：各批次的出库成本单价（元）= 批次加权平均入库成本，按色号查；没有的批次审核时按进价出库。
   * 进货行和无成本权限时为 null
   */
  batchCosts: Record<string, number> | null
}

/** 批次在某个库位上的数量。location 空串 = 未指定库位 */
export interface StockLocationSplit {
  location: string
  qty: number
}

export interface StockBatch {
  colorCode: string
  qty: number
  /** 「当前库位」：最近进货的那一处，入库没选库位时放这里。空串 = 没记过 */
  location: string
  /** 库位分布，先进货的在前 */
  locations: StockLocationSplit[]
  /** 最近一次采购入库 / 盘点建账的日期，没有为空串。批次选择按它排 */
  lastInDate: string
  /** 已禁用（这批不会再到货）：批次选择里不列出；录入的色号撞上它时拦下，提示先启用 */
  disabled: boolean
  /** 登记的新色号、还没进过货（2026-10-25）：批次选择里单独一组，不算「已出完」 */
  isNew?: boolean
}

export interface PendingInboundGroup {
  /** `${date}|${supplierId}` —— 一组就是一车货；退货卡片后面再加 `|return` */
  key: string
  date: string
  supplierId: number
  supplierName: string
  lineCount: number
  totalQty: number
  /** 退货卡片：调货记录的退货行，审核生成采购退货单、扣库存 */
  isReturn: boolean
  lines: PendingInboundLine[]
}

export interface PendingInboundStats {
  groupCount: number
  lineCount: number
  pendingQty: number
  /** 备货型采购单里还在等提货的行数。队列为空时用来解释为什么没东西可审 */
  awaitingPickupLines: number
  /** 进销存上线前被冻结的存量记录数 */
  legacyLines: number
  /** 冻结的分界日期，空串 = 迁移还没跑过 */
  cutoverDate: string
}

/* ── 费用分摊记录（2026-10-14）：「采用」时存，审核入库后自动标已入库。金额单位：元 ── */
export type FreightAllocationStatus = 'pending' | 'partial' | 'done'

export interface FreightAllocationLine {
  id: number
  recordId: number
  code: string
  spec: string
  supplierName: string
  purchaseOrderNo: string
  unit: string
  qty: number
  boxes: number
  boxUnit: string
  weightKg: number | null
  ratio: number
  share: number
  ownMode: 'none' | 'fixed' | 'rate'
  ownValue: number
  own: number
  unitFee: number
  /** 分摊算出的入库单价 */
  calcCostPrice: number
  inboundOrderId: number
  inboundOrderNo: string
  /** 实际入库单价，还没入库为 null */
  inboundCostPrice: number | null
}

export interface FreightAllocationSummary {
  id: number
  warehouseId: number
  basis: 'weight' | 'box' | 'qty' | 'amount'
  fees: Array<{ name: string; amount: number }>
  pool: number
  ownTotal: number
  total: number
  booked: number
  note: string
  createdBy: number
  createdByName: string
  createdAt: string
  lineCount: number
  inboundLineCount: number
  status: FreightAllocationStatus
  suppliers: string[]
  codes: string[]
}

export interface FreightAllocation extends FreightAllocationSummary {
  lines: FreightAllocationLine[]
}

export interface FreightAllocationDto {
  warehouseId?: number
  basis: FreightAllocationSummary['basis']
  note: string
  fees: Array<{ name: string; amount: number }>
  lines: Array<{
    recordId: number
    basisValue: number | null
    boxes: number
    boxUnit: string
    weightKg: number | null
    ownMode: FreightAllocationLine['ownMode']
    ownValue: number
  }>
}

export interface StockInboundItem {
  id: number
  recordId: number
  /** 来源采购单 id（0 = 调货记录），用于采购单作废后追溯来源 */
  purchaseOrderId?: number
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
  /** 入库成本单价（进价 + 上车费，审核时可改）。老单据等于进价 */
  costPrice: number
  /** 入库时放到的库位，空串 = 没指定。分放时是第一处 */
  location: string
  /** 分放到几处时各放多少；只放一处时为空数组（老接口没有这个字段） */
  locationSplits?: Array<{ location: string; qty: number }>
  diffReason: string
  remark: string
}

export interface StockInboundItemSummary {
  code: string
  colorCode: string
  qty: number
  unit: string
}

export interface StockInboundOrder {
  /** 入库成本合计（实收 × 入库单价）。不能看成本时为 null */
  totalCost: number | null
  id: number
  orderNo: string
  date: string
  docType: InboundDocType
  /** 退货/红冲引用的原入库单，0 = 本单就是原单 */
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
  /** 供应商类型（生产厂家 / 代理商 / 经销商或自定义），没关联供应商为 null */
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
  /** 列表和详情均带，按明细录入顺序，供入库摘要列与悬停明细展示 */
  itemSummaries?: StockInboundItemSummary[]
  items?: StockInboundItem[]
}

export interface StockInboundFilters {
  search?: string
  /** 缺省只看入库单；'ALL' = 三种单据一起看 */
  docType?: InboundDocType | 'ALL'
  supplierId?: number
  /** 待审队列里每行可选的批次按这个仓库取；不传 = 默认仓库 */
  warehouseId?: number
  dateFrom?: string
  dateTo?: string
  /** 按审核（过账）日期筛，YYYY-MM-DD */
  approvedDate?: string
  /** 按审核（过账）日期范围筛，YYYY-MM-DD，含两端 */
  approvedFrom?: string
  approvedTo?: string
  onlyDiff?: boolean
  page?: number
  pageSize?: number
}

export interface StockInboundLineDto {
  recordId: number
  receivedQty: number
  /** 入到哪个批次；大小写不同时后端会对齐到库存里已有的写法 */
  colorCode?: string
  /** 退货行按多个批次扣减：各批数量之和等于实退；给了就不看 colorCode */
  batches?: Array<{ colorCode: string; qty: number }>
  /** 入库成本单价，不传 = 进价 + 上车费 */
  costPrice?: number
  /** 放到哪个库位（库位字典里的名字），不传 / 空串 = 不指定 */
  location?: string
  /** 分放到 2 ~ 4 处时各放多少，合计等于实收；给了就不看 location */
  locations?: Array<{ location: string; qty: number }>
  /** 实收 ≠ 应收时必填 */
  diffReason?: string
  remark?: string
  /** 进调货开单追踪池：开销售单时按编号 + 数量自动划掉，满天数没开单在销售单页提醒 */
  track?: boolean
}

// ── 进销存 · 价位与取价 ──────────────────────────────────────────────────
export interface PriceTier {
  code: string
  label: string
  sortOrder: number
  isActive: boolean
  /** 有多少个商品维护了这一档的价，停用/删除前要让用户看见 */
  pricedGoodsCount: number
  /** 有多少个客户指定了这一档。与上者任一 > 0 就不能删，只能停用 */
  customerCount: number
}

export interface GoodsPrice {
  tier: string
  label: string
  price: number
  updatedAt: string
}

/** 取价来源。落到单据行上——取价逻辑会变，事后重算还原不出「当时这个价是哪来的」 */
export type PriceSource = 'TIER' | 'LAST_CUSTOMER' | 'LAST_GLOBAL' | 'MANUAL'

export interface ResolvedPrice {
  /** 整数分。null = 四层都没取到，留空手填 */
  priceCents: number | null
  source: PriceSource
  /** 给界面显示的来源说明，如「经销价」「上次 ¥4.60 · 09-08 · 唐老师」 */
  note: string
}

// ── 进销存 · 销售出库单 ──────────────────────────────────────────────────
export type SalesOrderStatus = 'DRAFT' | 'POSTED' | 'VOID'

/**
 * OUT=出库 · RETURN=销售退货（XSTHD）· REVERSAL=红冲（原单号 + -R）
 *
 * 退货与红冲都让库存回补，但**业务含义完全不同，用错会让报表失真**：
 * 退货计入销售统计（负数），红冲不计入（原单与冲销单互相抵消）。
 * 一句话判断：「货真的出去过又回来了」→ 退货；「这张单就是个错误」→ 红冲。
 */
export type SalesDocType = 'OUT' | 'RETURN' | 'REVERSAL'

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
  /** 草稿才带：可用库存。选了库位时是那一处的数量，没选是整批结存。已过账的单是历史事实，不现取 */
  availableQty?: number
  /** 草稿才带：整批结存（不分库位）。超量拦截按它——选的那一处不够，过账会从别处补 */
  batchQty?: number
  /**
   * 开单时选的库位：出库先从这一处扣，退货放回这一处；空串 = 不指定。过账后不改。
   * 2026-10-23 之前过账的老单据，这里是当时的配货位置快照
   */
  location: string
  /** 过账时库存实际在哪几处动了多少：出库是各处扣了多少，退货是放回了哪一处。草稿为空数组 */
  pickedLocations?: StockLocationSplit[]
  /** 配货位置文字，如「A区」「A区(25)、B区(5)」；草稿、没动到任何库位时为空串 */
  pickedLocation?: string
  /** 退货行里没有出货记录的数量（老系统时期卖的货、超出可退量的部分）：照常退，不占可退量。其余为 0 */
  untrackedQty?: number
  /** 草稿没选库位时才带：这批货现在分在哪，只展示 */
  locationSummary?: string
  /** 旧版（按单退货）遗留字段；按地址退货后恒为 0 */
  sourceItemId: number
  /** 商品当前绑定的规格 id（0 = 跟随尺寸默认），打印折合用；只有详情带 */
  specId?: number
  /** 商品档案上的规格（不含品牌），折合按它匹配尺寸；只有详情带。spec 是「规格 + 品牌」，匹配不上尺寸 */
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
 * 欠款状态只陈述事实，后端算好：
 * done 已记账 / 已冲减 · none 未记账 / 未冲减（不算待办）
 * · paid 没有欠款流水、开单时在收银台结清了（或销售出库单应付金额为 0）= 已付清 / 已退款
 * · hanging 原单已红冲、欠款流水还在 · wrong 退货单关联了正数欠款 · na 不适用
 */
export type SalesDebtState = 'done' | 'none' | 'paid' | 'hanging' | 'wrong' | 'na'

/**
 * 单据的「更多信息」（业务员、业务备注、送货），见 backend/db/salesMoreInfo.ts。
 * 不影响库存和金额，过账后也能改；送货方式、装卸要求存代码，显示文字见 domain/salesMoreInfo.ts
 */
export type SalesDeliveryMethod = 'OWN_VEHICLE' | 'THIRD_PARTY' | 'CUSTOMER'
export type SalesUnloading = 'DOWNSTAIRS' | 'ELEVATOR' | 'STAIRS'

export interface SalesMoreInfoDto {
  /** 考勤人员 id；0 = 没指定 */
  salespersonId: number
  /** 空串 = 没指定 */
  deliveryMethod: SalesDeliveryMethod | ''
  driver: string
  vehicleNo: string
  /** YYYY-MM-DD；空串 = 没指定 */
  deliveryDate: string
  unloading: SalesUnloading | ''
  /** 业务备注：只在系统里看，不是单头那个打印在单据上的 remark */
  bizRemark: string
}

export interface SalesMoreInfo extends SalesMoreInfoDto {
  /** 选定时的人员名字快照：人员改名或删除后照样显示当时的名字 */
  salespersonName: string
}

/** 地址时间线的一条。规则见 backend/db/salesTimeline.ts */
export type SalesTimelineKind = 'POST' | 'PAID' | 'VOID' | 'DEBT' | 'PAYMENT' | 'WRITE_OFF' | 'TX_EDIT' | 'TX_DELETE' | 'LEDGER'

export interface SalesTimelineEvent {
  kind: SalesTimelineKind
  /** 本地时间 YYYY-MM-DD HH:MM:SS；LEDGER（「现在」）为空串 */
  at: string
  /** 空串 = 没记操作人（事件表上线前的账本流水 / 作废） */
  operatorName: string
  /** 这件事是哪张单的；账本流水是它挂的那张，挂不上为空 */
  doc: { id: number; orderNo: string; docType: SalesDocType } | null
  amountCents: number
  lines: Array<{ code: string; colorCode: string; qty: number; unit: string }>
  lineCount: number
  paidAtPost: boolean
  methods: string[]
  paidDate: string
  roundOffCents: number
  daysAfterPost: number
  reason: string
  sources: Array<{ id: number; orderNo: string }>
  /** 账本流水挂的单号在系统里找不到单据（旧系统迁来的） */
  refNo: string
  txType: 'DEBT' | 'PAYMENT' | 'WRITE_OFF' | ''
  method: string
  deposit: boolean
  fromAccount: boolean
  deletedAt: string
}

export interface SalesOrderItemSummary {
  code: string
  colorCode: string
  qty: number
  unit: string
}

export interface SalesOrder extends SalesMoreInfo {
  id: number
  /** 草稿恒为空串——单号在过账那一刻才分配 */
  orderNo: string
  date: string
  status: SalesOrderStatus
  docType: SalesDocType
  /** 退货/红冲引用的原单，0 = 本单就是原单 */
  sourceOrderId: number
  sourceOrderNo: string
  /** 原单的类型：红冲单靠它分辨冲的是出库单还是退货单；没有原单为空串 */
  sourceDocType: SalesDocType | ''
  /** 本单被哪张冲销单红冲了。> 0 = 已红冲，永久只读 */
  reversedById: number
  reversedByNo: string
  /** 退货原因 / 红冲原因 */
  reason: string
  /** 退货单的来源原单号（各行来源快照的并集） */
  returnSourceNos: string[]
  debtState: SalesDebtState
  debtCents: number
  /** 所属地址账本当前余额为 0（口径同账本页「已结清」） */
  ledgerSettled: boolean
  /** 出库单详情才带：把本单记为来源原单的已过账退货单 */
  referencingReturns?: Array<{ id: number; orderNo: string; date: string }>
  /** 详情才带：地址时间线，从新到旧，第一条是账本余额；散客单为空 */
  timeline?: SalesTimelineEvent[]
  customerId: number
  customerName: string
  /** 挂的是系统内置的「散客」：现场结清、不记欠款；送货地址开单时现场填（以前的散客单地址是空的） */
  isWalkIn: boolean
  /** 地址账本。客户由它反查，不由前端指定 */
  ledgerId: number
  address: string
  recipient: string
  recipientPhone: string
  warehouseId: number
  warehouseName: string
  /** 合计 = 明细货款 + feeCents */
  totalCents: number
  /** 单据费用合计，可正可负；老单据为 0 */
  feeCents: number
  /** 定金抵扣金额（正数，分）：已计在 feeCents 里（是负的费用行）。totalCents + depositCents = 未扣定金的销售金额 */
  depositCents: number
  totalQty: number
  remark: string
  /** 收银台：出库单 = 收款方式，退货单 = 退款方式。空串 = 未付 / 未退；多种方式组合时是「组合」 */
  paymentMethod: string
  /** 用到的付款方式，按收款明细的顺序（列表也带） */
  paymentMethods: string[]
  /** 实收 / 实退金额（分）= 收款明细之和；没付款时为 0 */
  paidCents: number
  /** 抹零（分，正数为正常抹零，负数为向上抹零）：收款明细之和 + 抹零 = 合计。抹零不算欠款 */
  roundOffCents: number
  /** 逐笔收款明细，详情才带 */
  payments?: SalesPayment[]
  /** 付款日期（客户实际付款的日子）、系统登记时间和登记人；草稿、未付款、老单据为空串 */
  paidDate: string
  paidAt: string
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
  untrackedQty?: number
  items?: SalesOrderItem[]
  /** 列表和详情均带，按费用录入顺序；定金关联信息仅详情带 */
  fees?: SalesOrderFee[]
}

/**
 * 单据费用行。金额按单据自己的方向计入合计，可正可负：
 * 出库单正数 = 多收（运费），负数 = 优惠；退货单正数 = 多退，负数 = 从退款里扣。
 */
export interface SalesOrderFee {
  name: string
  amountCents: number
  /** 定金抵扣行（出库单）：抵扣的是哪笔定金，金额 = −定金金额。普通费用没有 */
  depositId?: number | null
  /** 定金抵扣行：定金的订单号，后端读单时带出 */
  depositOrderNo?: string
  /** 定金抵扣行：定金登记的地址 */
  depositAddress?: string
}

export interface SalesOrderFilters {
  /** 单号 / 客户 / 地址 / 明细编号，一个框搜四处 */
  search?: string
  /**
   * 缺省只看出库单；'ALL' = 三种单据一起看；可逗号多选，如 'OUT,REVERSAL'。
   * 'REVERSAL_OUT' / 'REVERSAL_RETURN' 只取冲出库单 / 冲退货单的红冲单
   */
  docType?: SalesDocType | 'ALL' | string
  status?: SalesListStatus
  debt?: SalesDebtFilter
  sort?: SalesListSort
  customerId?: number
  ledgerId?: number
  dateFrom?: string
  dateTo?: string
  /** '1' = 只看含无出货记录退货的退货单（事后核对用） */
  untracked?: string
  page?: number
  pageSize?: number
}

/** 列表状态筛选按界面上看到的状态：「已过账」不含已红冲的原单和红冲单 */
export type SalesListStatus = 'DRAFT' | 'POSTED' | 'REVERSED' | 'REVERSAL' | 'VOID'
/** attention = 红冲后欠款还挂着 + 退货欠款记反 */
export type SalesDebtFilter = 'done' | 'none' | 'paid' | 'attention'
/** recent = 草稿置顶、日期新到旧 */
export type SalesListSort = 'recent' | 'date-desc' | 'date-asc' | 'amount'

export interface SalesOrderItemDto {
  goodsId: number
  code?: string
  spec?: string
  colorCode?: string
  unit?: string
  qty: number
  priceCents: number
  priceSource?: PriceSource
  priceSourceNote?: string
  remark?: string
  /** 开单时选的库位，过账先从这一处扣；空串 / 不传 = 按先进先出 */
  location?: string
}

/** 收银台的一笔收款（退货单是一笔退款）：一种付款方式 + 金额（分，> 0） */
export interface SalesPayment {
  method: string
  amountCents: number
}

/**
 * 收银台的登记结果：payments 为空 = 未付款（未退款）。
 * 各笔之和 + 抹零必须正好等于单据合计（后端同样校验）
 */
export interface SalesCashierValue {
  payments: SalesPayment[]
  roundOffCents: number
}

export interface SalesOrderDto extends Partial<SalesMoreInfoDto> {
  date?: string
  ledgerId?: number
  customerId?: number
  /** 送货地址，只有散客单传（散客挂内置账本，地址现场填）；普通客户的地址后端取地址账本 */
  address?: string
  recipient?: string
  recipientPhone?: string
  warehouseId?: number
  remark?: string
  /** 收银台收款明细，空数组 = 未付款 */
  payments?: SalesPayment[]
  /** 抹零（分） */
  roundOffCents?: number
  items?: SalesOrderItemDto[]
  fees?: SalesOrderFee[]
}

export interface SalesPostResult {
  order: SalesOrder
  /** 过账后结存变负的行。负库存策略为「警告放行」时才可能非空 */
  negativeLines: Array<{ code: string; colorCode: string; balanceQty: number }>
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
  /** 本月毛利（货款 − 成本，单据费用不计）。没有「看成本」权限时后端给 null */
  monthGrossProfitCents: number | null
  /** 找不到入库成本、没算进毛利的明细行数 */
  monthCostMissingLines: number
  draftCount: number
  outDraftCount: number
  returnDraftCount: number
  /** 欠款需人工处理，按页签拆开：红冲后挂账在出库页签，退货记反在退货页签 */
  debtAttentionCount: number
  debtAttentionOutCount: number
  debtAttentionReturnCount: number
  /** 已过账、没选付款方式、也没记过欠款的单据张数（出库页签「未记账」、退货页签「未冲减」） */
  debtPendingCount: number
  debtPendingOutCount: number
  debtPendingReturnCount: number
  /** 调货入库满提醒天数还没对上销售单的条数（销售单列表页横幅）；提醒关掉时为 0 */
  trackOverdueCount: number
  trackDays: number
}

/**
 * 调货开单追踪池的一条（GET /api/sales-orders/track-pool）。审核入库时标了「追踪」的行进池子，
 * 销售出库单过账时按「商品 + 数量合计」对上就划掉；满天数没划掉的出横幅，看过可以忽略
 */
export type DirectTrackStatus = 'OPEN' | 'MATCHED' | 'IGNORED' | 'VOID'
export type DirectTrackTab = 'due' | 'open' | 'matched' | 'ignored'
export interface DirectTrackRow {
  id: number
  code: string
  spec: string
  colorCode: string
  unit: string
  qty: number
  supplierName: string
  address: string
  recordDate: string
  /** 入库（审核）时间 */
  pooledAt: string
  status: DirectTrackStatus
  /** 入库到今天过了几天，入库当天是 0 */
  ageDays: number
  due: boolean
  matchedOrderId: number
  matchedOrderNo: string
  matchedAt: string
  closedByName: string
  closedAt: string
}
export interface DirectTrackPool {
  rows: DirectTrackRow[]
  counts: Record<DirectTrackTab, number>
  trackDays: number
  total: number
  page: number
  pageSize: number
}

/** 开单时按编号搜到的 (编号 × 色号)。零结存也返回，但界面要标出来 */
/** 开单 / 退货选送货地址时搜出来的一条（GET /api/sales-orders/ledgers），比 Ledger 轻：没有欠款汇总 */
export interface SalesLedgerOption {
  id: number
  customerId: number
  customer: string
  /** 客户电话；地址自己的电话是 recipientPhone */
  phone: string
  address: string
  recipient: string
  recipientPhone: string
  status: LedgerStatus
}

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
  specId?: number
  priceCents: number | null
  priceSource: PriceSource
  priceSourceNote: string
}

// ── 进销存 · 退货与红冲 ──────────────────────────────────────────────────
/**
 * 销售退货**按地址开、不分摊到出库单**：一个工地完工后余料一起退回，货跨很多张销售单。
 * 可退量按「地址 × 编号 × 色号」汇总；单价默认取这个地址最近一次出货价，可改。
 */
export interface ReturnSourceLine {
  sourceItemId: number
  orderId: number
  orderNo: string
  date: string
  soldQty: number
  priceCents: number
}

export interface LedgerReturnableLine {
  goodsId: number
  code: string
  spec: string
  /** 商品档案的品牌 */
  brand: string
  /** 退回仓库里该批次的库位，没记过是空串 */
  location: string
  /** 商品当前绑定的规格 id（0 = 跟随尺寸默认），显示折合用 */
  specId?: number
  /** 商品档案上的规格（不含品牌），折合按它匹配尺寸 */
  goodsSpec?: string
  unit: string
  /** 只能退回卖出过的批次 */
  colorCode: string
  soldQty: number
  returnedQty: number
  returnableQty: number
  /** 该批次在当前仓库的结存（不分库位），候选浮层显示用；从商品库加的行没有 */
  stockQty?: number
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
  /** 已归档也能退货，只是不能冲减欠款 */
  ledgerStatus: LedgerStatus
  lines: LedgerReturnableLine[]
  totalReturnableQty: number
}

export interface SalesReturnLineDto {
  goodsId: number
  colorCode: string
  qty: number
  /** 不传 = 按上次出货价 */
  priceCents?: number
  /** 退回的货放到哪个库位；不传 = 放进这批货最近进货的那一处 */
  location?: string
  /** 行备注 */
  remark?: string
}

export interface SalesReturnDto extends Partial<SalesMoreInfoDto> {
  ledgerId: number
  /** 送货地址，只有散客退货单传（散客挂内置账本，地址现场填）；普通客户的地址后端取地址账本 */
  address?: string
  /** 退货人 / 联系电话，同 address 只有散客退货单传 */
  recipient?: string
  recipientPhone?: string
  date?: string
  /** 选填。95% 的情况是「完工退货」 */
  reason?: string
  warehouseId?: number
  remark?: string
  /** 收银台退款明细，空数组 = 未退款 */
  payments?: SalesPayment[]
  /** 抹零（分） */
  roundOffCents?: number
  lines: SalesReturnLineDto[]
  fees?: SalesOrderFee[]
}

/** 采购退货仍按单张入库单退，逐行引用原单行 */
export interface PurchaseReturnLineDto {
  sourceItemId: number
  qty: number
}

export interface SalesReversalPreview {
  order: SalesOrder
  /** 冲退货单是把货再扣出去，才带当前结存与「会不会转负」 */
  stockLines: Array<{ code: string; colorCode: string; qty: number; balanceQty?: number; willGoNegative?: boolean }>
  /** 冲销后会转负的行数（只有冲退货单才可能 > 0） */
  negativeLineCount: number
  hasPaymentEntries: boolean
  /** 红冲时从原地址账本撤销的欠款或退货冲减。 */
  linkedDebts: Array<{ id: number; ledgerId: number; address: string; amountCents: number; date: string }>
}

export interface ReversalDto {
  reason: string
  date?: string
  remark?: string
}

/** IN=采购入库 · RETURN=采购退货（CGTHD）· REVERSAL=红冲入库单 */
export type InboundDocType = 'IN' | 'RETURN' | 'REVERSAL'

export interface InboundReturnableLine extends StockInboundItem {
  returnedQty: number
  returnableQty: number
  /** 该 (编号, 色号) 的当前结存。退货量可以超过它，但会把库存打负 */
  balanceQty: number
}

export interface InboundReturnablePrepared {
  order: StockInboundOrder
  lines: InboundReturnableLine[]
  totalReturnableQty: number
}

export interface PurchaseReturnDto {
  sourceOrderId: number
  date?: string
  reason: string
  warehouseId?: number
  remark?: string
  lines: PurchaseReturnLineDto[]
}

export interface StockNegativeLine {
  code: string
  colorCode: string
  balanceQty: number
}

export interface PurchaseReturnResult {
  order: StockInboundOrder
  negativeLines: StockNegativeLine[]
}

export interface InboundReversalPreview {
  order: StockInboundOrder
  /** 红冲会扣减的各行，附当前结存——结存不足的行会把库存打负 */
  stockLines: Array<{ code: string; colorCode: string; qty: number; balanceQty: number; willGoNegative: boolean }>
  /** 有多少行冲销后会转负。> 0 时界面必须显著提示 */
  negativeLineCount: number
}

export interface InboundReversalResult {
  reversal: StockInboundOrder
  original: StockInboundOrder
  negativeLines: StockNegativeLine[]
}

// ── 进销存 · 业务权限 ────────────────────────────────────────────────────
export type PermissionKey =
  | 'stock.inbound.approve'
  | 'stock.outbound.create'
  | 'stock.count.approve'
  | 'stock.adjust'
  | 'stock.reverse'
  | 'account.edit'
  | 'debt.review'
  | 'purchase.view'
  | 'purchase.edit'
  | 'purchase.payment'

export interface PermissionDefinition {
  key: PermissionKey
  label: string
  description: string
  group: '进货' | '库存操作' | '销售操作' | '财务' | '数据可见'
  /** 建议只给一两个人的权限，界面上加「慎重」标记 */
  sensitive?: boolean
  /** 被另一个权限包含（如编辑含查看）：持有那个权限时这一项视同已有 */
  impliedBy?: PermissionKey
  /** 持有该权限的启用账号数（含管理员）。审核权不足 2 人时入库流程会卡死 */
  holderCount: number
}

// ── Debt Management ─────────────────────────────────────────────────────
export type CustomerType = 'COMPANY' | 'INDIVIDUAL' | 'RETAIL'
export type CustomerStatus = 'ACTIVE' | 'INACTIVE'
export type LedgerStatus = 'ACTIVE' | 'ARCHIVED'
/** WRITE_OFF：减免（抹零 / 优惠 / 折让），没有资金进账却让欠款变少，不算回款 */
export type DebtTxType = 'DEBT' | 'PAYMENT' | 'WRITE_OFF'

export interface Customer {
  id: number
  type: CustomerType
  name: string
  phone: string
  remark: string
  status: CustomerStatus
  activeLedgers: number
  totalDebt: number
  /** 指定价位（price_tiers.code）。空串 = 未指定，开单时落到最近成交价 */
  priceTier: string
  createdAt: string
  /** 首次欠款日（账龄的起点） */
  debtSince?: string
  /** 最近一笔欠款流水的日期（只算「欠款」类型，收款不算） */
  lastDebtDate?: string
}

export interface Ledger {
  id: number
  customerId: number
  customer: string
  customerStatus: CustomerStatus
  type: CustomerType
  phone: string
  address: string
  recipient?: string
  recipientPhone?: string
  total: number
  txCount: number
  status: LedgerStatus
  lastTx: string
  createdAt: string
  remark?: string
}

export interface DebtTransaction {
  id: number | string
  ledgerId: number
  version: number
  type: DebtTxType
  amount: number
  date: string
  orderNo?: string
  method?: string
  depositOrderNo?: string
  depositId?: number
  expectedDepositVersion?: number
  /** 编辑定金抵扣时展示原金额及当前剩余余额 */
  depositAmount?: number
  depositRemainingAmount?: number
  sourceType?: string
  sourceKey?: string
  requiresReceiptReconciliation?: boolean
  remark?: string
  balance: number
  createdAt?: string
  /** 减免原因（只有减免有，固定选项） */
  writeOffReason?: string
  /** 记收款时一并创建的减免所关联的收款流水 ID */
  linkedPaymentId?: number
  /** 退货冲减对不上销售退货单、或减免超过审核金额，等「复核地址账本」的人放行 */
  needsReview?: boolean
  reviewVersion?: string
  /** 收款在每日流水里找不到对应的欠款入账、也没被忽略：每日流水页会提醒补记 */
  missingAccountEntry?: boolean
  reviewedAt?: string
  reviewedBy?: string
  reviewNote?: string
  /** 关联本系统销售单 / 销售退货单 ID（仅同地址 DEBT 流水匹配时存在） */
  salesOrderId?: number
  /** 关联单据类型：出库单或退货单 */
  salesOrderDocType?: 'OUT' | 'RETURN'
  /** 关联单据是否处于已过账且未红冲的正常状态 */
  salesOrderActive?: boolean
}

/** 待复核的账本流水（跨地址，含已归档地址） */
export interface PendingDebtReview {
  transactionId: number
  reviewVersion: string
  ledgerId: number
  ledgerAddress: string
  ledgerStatus: LedgerStatus
  customer: string
  type: DebtTxType
  amount: number
  date: string
  method: string
  /** 减免原因（只有减免有） */
  writeOffReason: string
  remark: string
  createdAt: string
}

/** 账本记了收款、每日流水里找不到对应「欠款入账」的（跨地址，含已归档地址） */
export interface MissingAccountEntry {
  transactionId: number
  version: number
  ledgerId: number
  ledgerAddress: string
  ledgerStatus: LedgerStatus
  customer: string
  amount: number
  date: string
  method: string
  remark: string
  createdAt: string
  requiresReconciliation?: boolean
  account?: DebtReceiptAccountMatch
  accountMatches?: DebtReceiptAccountMatch[]
  /** 以下只有已忽略的才有 */
  ignoredAt?: string
  ignoredBy?: string
  ignoreNote?: string
}

export interface DebtReceiptAccountMatch {
  syncKey: string
  version: number
  date: string
  amount: number
  method: string
  ledgerAddress: string
}

export interface MissingAccountEntries {
  pending: MissingAccountEntry[]
  /** 最近忽略的若干条，留条回头路 */
  ignored: MissingAccountEntry[]
}

export interface DebtSalesOrder {
  id: number
  txId: number
  ledgerId: number
  customerId: number
  customer: string
  address: string
  orderNo: string
  orderDate: string
  amount: number
  remark: string
}

/**
 * `priceTier` 可选：**不传 = 不改动，传空串 = 显式清除**。
 * 客户档案有好几个编辑入口不涉及价位，它们不该因为没传这个字段就把价位抹掉。
 */
export type CreateCustomerDto =
  Omit<Customer, 'id' | 'status' | 'activeLedgers' | 'totalDebt' | 'createdAt' | 'priceTier'>
  & { priceTier?: string }
/** 一次建档：客户 + 首个送货地址（没填 address 就只建客户）。备注：remark 是客户的，ledgerRemark 是地址账本的 */
export interface CustomerProfileDto {
  type?: CustomerType
  name: string
  phone: string
  remark?: string
  priceTier?: string
  address?: string
  recipient?: string
  recipientPhone?: string
  ledgerRemark?: string
}
export interface CustomerProfileResult { customer: Customer; ledger: Ledger | null }
export type CreateLedgerDto   = Omit<Ledger,  'id' | 'total' | 'txCount' | 'status' | 'lastTx' | 'createdAt' | 'customer' | 'customerStatus' | 'type' | 'phone'> & { customerId: number }
export type CreateDebtTxDto   = Omit<DebtTransaction, 'id' | 'version' | 'balance' | 'createdAt' | 'reviewVersion'> & {
  commandId?: string
  expectedVersion?: number
  expectedAccountVersion?: number
  /** 记收款时把没收齐的部分一并减免：后端同一事务里再存一条减免流水（日期、备注跟收款） */
  writeOff?: { amount: number; reason: string }
}
/** 创建流水的结果；带了 writeOff 的收款，减免那条挂在 writeOff 上 */
export type CreatedDebtTx = DebtTransaction & { writeOff?: DebtTransaction }

export interface CustomerFilters {
  type?: CustomerType | ''
  search?: string
  page?: number
  pageSize?: number
}

export interface LedgerFilters {
  status?: LedgerStatus | ''
  type?:   CustomerType | ''
  search?: string
  page?: number
  pageSize?: number
}

export type QuoteStatus = 'DRAFT' | 'SENT' | 'CONFIRMED' | 'VOID'
export type QuotePdfColumn = 'area' | 'brand' | 'model' | 'specification' | 'unit' | 'qty' | 'unitPrice' | 'amount' | 'remark'

export interface QuoteItem {
  id?: number
  goodsId: number
  area: string
  brand: string
  model: string
  specification: string
  specUnit: string
  unit: string
  qty: number
  unitPrice: number
  remark: string
  amount: number
  sortOrder: number
}

export interface QuoteFee {
  description: string
  amount: number
}

export interface Quote {
  id: number
  quoteNo: string
  status: QuoteStatus
  customerName: string
  contact: string
  contactPhone: string
  address: string
  customerRemark: string
  quoteDate: string
  validUntil: string
  preparedBy: string
  remark: string
  freightDesc: string
  freightAmount: number
  otherDesc: string
  otherAmount: number
  feeItems: QuoteFee[]
  itemSubtotal: number
  totalAmount: number
  itemCount?: number
  pdfColumns: QuotePdfColumn[]
  createdAt: string
  updatedAt: string
  items?: QuoteItem[]
}

export interface QuoteDraft {
  quoteNo?: string
  expectedUpdatedAt?: string
  status: QuoteStatus
  customerName: string
  contact: string
  contactPhone: string
  address: string
  customerRemark: string
  quoteDate: string
  validUntil: string
  preparedBy: string
  remark: string
  freightDesc: string
  freightAmount: number
  otherDesc: string
  otherAmount: number
  feeItems: QuoteFee[]
  pdfColumns: QuotePdfColumn[]
  items: Array<Pick<QuoteItem, 'goodsId' | 'area' | 'qty' | 'unitPrice' | 'remark'>>
}

export interface QuoteFilters {
  search?: string
  status?: QuoteStatus | ''
  dateFrom?: string
  dateTo?: string
  page?: number
  pageSize?: number
}

export interface QuoteStats {
  total: number
  monthNew: number
  draft: number
  sent: number
  confirmed: number
  voided: number
}

/** 单据打印设置（销售出库 / 退货、采购入库共用）。抬头复用 QuoteCompanyInfo */
export type DocPrintPaper = 'A4' | 'A4_LANDSCAPE' | 'A5'
export interface DocPrintSettings {
  paper: DocPrintPaper
  /** 明细不满这么多行时补空行，签名区位置固定。0 = 不补 */
  minRows: number
  /** 一式几联 */
  copies: 1 | 2 | 3
  showAmountInWords: boolean
  /** 销售出库单页脚的注意事项，一行一条 */
  salesNotes: string
}

export interface QuoteCompanyInfo {
  name: string
  contact: string
  address: string
  footerContact: string
}

/* ── 编号合并（库存台账「编号合并工具」，2026-10-15）── */
export interface GoodsMergeCandidate {
  id: number
  code: string
  brand: string
  spec: string
  unit: string
  supplierId: number
  supplierName: string
  /** 各仓库结存合计 */
  qty: number
  /** 有结存的批次数（色号 × 仓库） */
  batches: number
}

export interface GoodsMergeCell {
  colorCode: string
  warehouseId: number
  warehouseName: string
  qty: number
  location: string
  disabled: boolean
  /** 批次加权平均入库单位成本（分）；没有带成本的入库时为 null */
  avgCostCents: number | null
  /** 批次全部带成本入库的数量 / 金额（分） */
  inboundQty: number
  inboundCostCents: number
}

export interface GoodsMergeGoods extends GoodsMergeCandidate {
  cells: GoodsMergeCell[]
  /** 已发出的报价单张数，合并时改挂到保留编号 */
  issuedQuotes: number
}

export interface GoodsPendingDoc {
  goodsId: number
  text: string
  route: string
}

export interface GoodsMergePreview {
  goods: GoodsMergeGoods[]
  pending: GoodsPendingDoc[]
}

export interface GoodsMergeChoice {
  goodsId: number
  colorCode: string
  mode: 'merge' | 'new'
  newColor?: string
}

export interface GoodsMergeInput {
  goodsIds: number[]
  targetId: number
  newCode?: string
  choices: GoodsMergeChoice[]
}

export interface GoodsMergeResult {
  mergeId: number
  targetId: number
  code: string
  movedCells: number
}

/** 合并记录里的一个批次转移 */
export interface GoodsMergeHistoryLine {
  fromCode: string
  fromColor: string
  toColor: string
  warehouseName: string
  qty: number
  /** 合并调入记的单位成本（分），0 = 没有成本 */
  costCents: number
}

/** 「库存管理 › 合并记录」的一行 = 一次合并 */
export interface GoodsMergeHistoryRow {
  id: number
  createdAt: string
  /** 保留档案还在时可点进流水；之后又被合并掉了就是 0 */
  targetGoodsId: number
  targetCode: string
  /** 自定义了新编号时，保留档案原来的编号 */
  oldCode: string
  merged: Array<{ id: number; code: string; brand: string }>
  spec: string
  unit: string
  supplierName: string
  operatorName: string
  totalQty: number
  lines: GoodsMergeHistoryLine[]
}

/** 「库存管理 › 合并记录」页头统计汇总（随搜索条件同步口径） */
export interface GoodsMergeHistorySummary {
  /** 已合并编号数（被合并掉的重复编号总数） */
  mergedGoodsCount: number
  /** 影响编号（参与合并的不重复编号总数：保留编号 + 被合并编号） */
  affectedGoodsCount: number
  /** 共转移批次 */
  movedBatchCount: number
}

export type GoodsMergeHistoryPage = PagedResult<GoodsMergeHistoryRow> & {
  summary?: GoodsMergeHistorySummary
}
