export type DepositStatus = 'PENDING_DEDUCTION' | 'PARTIALLY_DEDUCTED' | 'DEDUCTED' | 'REFUNDED'
export type TodoStatus = 'TODO' | 'IN_PROGRESS' | 'DONE'
export type TodoPriority = 'HIGH' | 'MEDIUM' | 'LOW'
export type AttendanceStatus = 'FULL' | 'HALF' | 'REST'

export interface SupplierFilters {
  type?: string
  name?: string
  contact?: string
  page?: number
  pageSize?: number
}

export interface SupplierInput {
  name?: unknown
  type?: unknown
  contact?: unknown
  address?: unknown
  phone?: unknown
  brands?: unknown
  remark?: unknown
}

export interface GoodsFilters {
  supplierId?: number | string
  code?: string
  spec?: string
  page?: number
  pageSize?: number
}

/** 库存流水类型。入为正、出为负由 qty 的符号表达，不体现在类型名里。 */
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

export interface StockBalanceFilters {
  /** 库存台账需要行金额及筛选合计；其他选货接口不额外计算成本 */
  includeValue?: boolean | string
  /** 编号模糊匹配 */
  code?: string
  /** 编号 / 品牌 / 规格 / 色号 任一模糊匹配（台账的综合搜索框） */
  search?: string
  goodsId?: number | string
  brand?: string
  spec?: string
  colorCode?: string
  warehouseId?: number | string
  /** 'df' = 只看混池，'batch' = 只看真实批次 */
  colorScope?: 'df' | 'batch' | string
  /** 默认 true：3161 个商品档案里仅 344 个有过进货记录，全量展示打开就是三千行零 */
  onlyNonZero?: boolean | string
  /** 只看负库存 */
  onlyNegative?: boolean | string
  /** 只看呆滞库存：结存为正、超过「呆滞天数」没有销售出库（M6） */
  onlyStale?: boolean | string
  /** 只看快断货批次：近 30 天日均净出库下可售不足 7 天的非零头批次 */
  onlyLowCover?: boolean | string
  /** 只看零头色号：同编号还有大货色号在库、该色号结存不足 5 的尾货批次 */
  onlyRemnant?: boolean | string
  /**
   * 带上已出完（结存 0）的格子，给台账回查流水留入口。不传 = 只看结存表里的格子（零结存不留行）。
   * · 'cells' = 有结存的编号，连同它们已出完的色号；
   * · 'all'   = 凡有过流水的格子都要，含整个编号都出完的。
   * 传了它 onlyNonZero 不再生效；onlyNegative / onlyStale 照常按格子筛。
   */
  soldOut?: 'cells' | 'all' | string
  /**
   * 'goods' = 按编号分页：total 是编号数，一页取若干个编号的**全部**格子，
   * 同一编号的色号不会被切到两页（台账按编号分组显示）
   */
  groupBy?: 'goods' | string
  /**
   * 排序方式：
   * · 'qty_desc' / 'qty_asc'：按编号的结存合计从多到少 / 从少到多（负库存排最前）；
   * · 'updated_desc'：按编号的最后变动时间倒序（最新变动排最前），同时间按编号；
   * · 不传 = 按编号。同一编号的格子总是挨在一起，分页、导出都按这个顺序
   */
  sort?: 'qty_desc' | 'qty_asc' | 'updated_desc' | string
  page?: number
  pageSize?: number
}

export interface StockMovementFilters {
  goodsId?: number | string
  code?: string
  colorCode?: string
  warehouseId?: number | string
  type?: string
  dateFrom?: string
  dateTo?: string
  sourceType?: string
  /** 按库位的流水（getStockLocationMovements）才用：某一处；NO_LOCATION_FILTER = 未指定库位 */
  location?: string
  /** 默认 'desc'（最新在前）；流水报表用 'asc'，逐行结存从上往下读 */
  order?: 'asc' | 'desc' | string
  /** 分页时附带期初 / 本期入 / 本期出汇总（流水报表的汇总条） */
  withSummary?: boolean | string
  page?: number
  pageSize?: number
}

export interface UserPermissionInput {
  permissions?: unknown
}

export interface StockCountFilters {
  search?: string
  status?: string
  countType?: string
  warehouseId?: number | string
  dateFrom?: string
  dateTo?: string
  page?: number
  pageSize?: number
}

export interface StockCountItemInput {
  goodsId?: unknown
  code?: unknown
  spec?: unknown
  colorCode?: unknown
  unit?: unknown
  /** 不传则取当前结存。传了就用传的——盘点员核对过的账面数应当定格 */
  bookQty?: unknown
  actualQty?: unknown
  remark?: unknown
}

export interface StockInboundFilters {
  search?: string
  /** 缺省只看入库单；'ALL' = 三种单据一起看 */
  docType?: 'IN' | 'RETURN' | 'REVERSAL' | 'ALL' | string
  supplierId?: number | string
  /** 待审队列里每行可选的批次按这个仓库取；不传 = 默认仓库 */
  warehouseId?: number | string
  dateFrom?: string
  dateTo?: string
  /** 按审核（过账）日期筛，YYYY-MM-DD。单据日期是进货日期，「今天审了哪些」要按这个 */
  approvedDate?: string
  /** 按审核（过账）日期范围筛，YYYY-MM-DD，含两端（入库单历史的「审核时间」筛选） */
  approvedFrom?: string
  approvedTo?: string
  onlyDiff?: boolean | string
  page?: number
  pageSize?: number
}

export interface StockInboundLineInput {
  recordId?: unknown
  receivedQty?: unknown
  /** 入到哪个批次；大小写不同会对齐到库存里已有的写法 */
  colorCode?: unknown
  /** 退货行分批扣减：[{ colorCode, qty }]，合计必须等于实退；给了就不看 colorCode */
  batches?: unknown
  /** 入库成本单价，不传 = 进价 + 上车费 */
  costPrice?: unknown
  /** 放到哪个库位（库位字典里的名字），不传 / 空串 = 不指定 */
  location?: unknown
  /** 分放到 2 ~ 4 处时各放多少，合计等于实收；给了就不看 location */
  locations?: unknown
  /** 实收 ≠ 应收时必填 */
  diffReason?: unknown
  remark?: unknown
  /** 进调货开单追踪池 */
  track?: unknown
}

export interface StockInboundApproveInput {
  warehouseId?: unknown
  remark?: unknown
  lines?: unknown
}

export interface StockCountOrderInput {
  date?: unknown
  countType?: unknown
  warehouseId?: unknown
  remark?: unknown
  operatorId?: unknown
  items?: unknown
}

export interface SalesOrderFilters {
  /** 单号 / 客户 / 地址 / 明细编号，一个框搜四处 */
  search?: string
  /** 只看这个仓库的单据（前端固定传顶栏的当前仓库）；不传 = 全部仓库 */
  warehouseId?: number | string
  /**
   * 缺省只看出库单；'ALL' = 三种单据一起看；可逗号多选，如 'OUT,REVERSAL'。
   * 'REVERSAL_OUT' / 'REVERSAL_RETURN' 只取冲出库单 / 冲退货单的红冲单
   */
  docType?: 'OUT' | 'RETURN' | 'REVERSAL' | 'ALL' | string
  /** DRAFT / POSTED（不含已红冲）/ REVERSED（已红冲的原单）/ REVERSAL（红冲单）/ VOID */
  status?: string
  /** done / none / attention（红冲后欠款还挂着、退货欠款记反） */
  debt?: string
  /** recent（草稿置顶）/ date-desc（缺省）/ date-asc / amount */
  sort?: string
  customerId?: number | string
  ledgerId?: number | string
  dateFrom?: string
  dateTo?: string
  /** '1' = 只看含无出货记录退货的退货单（老系统时期卖的货等，事后核对用） */
  untracked?: string
  page?: number
  pageSize?: number
}

export interface SalesOrderItemInput {
  goodsId?: unknown
  code?: unknown
  spec?: unknown
  colorCode?: unknown
  unit?: unknown
  qty?: unknown
  /** 整数分优先；只传 price（元）时由后端换算 */
  priceCents?: unknown
  price?: unknown
  /** 取价来源，由前端取价接口带回来，人工改过则为 MANUAL */
  priceSource?: unknown
  priceSourceNote?: unknown
  remark?: unknown
}

/** 收银台的一笔收款（退货单是一笔退款）：一种付款方式 + 金额（整数分，> 0） */
export interface SalesOrderPayment {
  method: string
  amountCents: number
}

/**
 * 收银台收款字段（建单、改单、补登共用）。
 * payments + roundOffCents 是现在的接口：各笔之和 + 抹零必须正好等于单据合计。
 * paymentMethod + paidCents 是老接口（一种方式 + 实收，差额按抹零），保留兼容。
 * 两种都不传 = 不改。
 */
export interface SalesCashierInput {
  /** [{ method, amountCents }]，空数组 = 未付款 / 未退款 */
  payments?: unknown
  /** 抹零金额（整数分，正数为正常抹零，负数为向上抹零），不设上限 */
  roundOffCents?: unknown
  paymentMethod?: unknown
  paidCents?: unknown
}

/** 已过账的单据补登「已付款」：客户开单后晚点才付款，不必到地址账本记一笔欠款 */
export interface SalesPaymentInput extends SalesCashierInput {
  /** 实际付款日期 YYYY-MM-DD；不传 = 今天，不能晚于今天 */
  paidDate?: unknown
}

/** 单据的「更多信息」，见 backend/db/salesMoreInfo.ts。不传的字段不改 */
export interface SalesMoreInfoInput {
  /** attendance_employees.id；0 = 清空 */
  salespersonId?: unknown
  /** OWN_VEHICLE / THIRD_PARTY / CUSTOMER；空串 = 清空 */
  deliveryMethod?: unknown
  driver?: unknown
  vehicleNo?: unknown
  /** YYYY-MM-DD；空串 = 清空 */
  deliveryDate?: unknown
  /** DOWNSTAIRS / ELEVATOR / STAIRS；空串 = 清空 */
  unloading?: unknown
  /** 业务备注（不是单头的 remark），最多 200 字 */
  bizRemark?: unknown
}

export interface SalesOrderInput extends SalesCashierInput, SalesMoreInfoInput {
  date?: unknown
  /** 送货地址账本。客户由它反查，传 customerId 只作校验 */
  ledgerId?: unknown
  customerId?: unknown
  /**
   * 送货地址，**只有散客单认**：散客挂系统内置账本，地址由开单员现场填。
   * 普通客户的地址一律取地址账本，传了也不用——欠款按账本记，地址不能和账本对不上。
   */
  address?: unknown
  recipient?: unknown
  recipientPhone?: unknown
  warehouseId?: unknown
  remark?: unknown
  operatorId?: unknown
  items?: unknown
  /** 单据费用 [{ name, amountCents }]，整体替换；不传 = 不改 */
  fees?: unknown
}

export interface SalesReturnLineInput {
  goodsId?: unknown
  /** 必须是这个地址卖出过的批次——退回的货就是当初发出去的那批 */
  colorCode?: unknown
  /** 本次退货量。0 或留空 = 这行不退。分摊到哪几张原单由系统决定 */
  qty?: unknown
  priceCents?: unknown
  location?: unknown
  remark?: unknown
}

/**
 * 销售退货按**地址**开：一个工地完工后一次退回，货往往跨很多张销售单。
 * 退货员只填「哪个编号、哪个色号、退多少」，不用管出自哪张原单。
 */
export interface SalesReturnInput extends SalesCashierInput, SalesMoreInfoInput {
  /** 地址账本 id，必填。客户由账本反查 */
  ledgerId?: unknown
  /** 送货地址，**只有散客退货单认**（散客挂内置账本，地址现场填）；普通客户取地址账本，传了也不用 */
  address?: unknown
  /** 退货人 / 联系电话，同 address 只有散客退货单认；普通客户取地址账本 */
  recipient?: unknown
  recipientPhone?: unknown
  date?: unknown
  /** 退货原因，选填（完工退货 / 色差 / 破损 / 多发 / 客户取消 / 规格不符） */
  reason?: unknown
  warehouseId?: unknown
  remark?: unknown
  operatorId?: unknown
  lines?: unknown
  /** 单据费用 [{ name, amountCents }]，整体替换；不传 = 不改 */
  fees?: unknown
}

export interface PurchaseReturnInput {
  /** 原采购入库单 id，必填 */
  sourceOrderId?: unknown
  date?: unknown
  /** 退货原因，必填（发错货 / 质量问题 / 多发 / 规格不符） */
  reason?: unknown
  warehouseId?: unknown
  remark?: unknown
  lines?: unknown
}

export interface PurchaseReversalInput {
  reason?: unknown
  date?: unknown
  remark?: unknown
}

export interface SalesReversalInput {
  /** 红冲原因，必填 */
  reason?: unknown
  /** 冲销单日期，缺省取今天——红冲是今天发生的更正动作 */
  date?: unknown
  remark?: unknown
}

export interface PriceTierInput {
  code?: unknown
  label?: unknown
  sortOrder?: unknown
  isActive?: unknown
}

export interface GoodsInput {
  code?: unknown
  brand?: unknown
  spec?: unknown
  specUnit?: unknown
  /** 0 = 跟随该尺寸的默认规格，> 0 = 人工显式绑定 */
  specId?: unknown
  unit?: unknown
  supplierId?: unknown
  price?: unknown
  remark?: unknown
}

/** 规格实体 = (尺寸, 片/箱, kg/箱) 三元组。换算的基准单位固定是「箱」。 */
export interface SpecProfileInput {
  sizeText?: unknown
  specUnit?: unknown
  /** 录入 / 零售单位：片、支、个… 必须和 goods.unit 对得上才会换算 */
  subUnit?: unknown
  /** 包装单位：箱、盒、包… */
  baseUnit?: unknown
  /** 1 个包装单位 = 几个录入单位 */
  subPerBase?: unknown
  /** 1 个包装单位多少 kg，0 = 还没录 */
  weightPerBase?: unknown
  isDefault?: unknown
  remark?: unknown
}

export interface SpecProfileFilters {
  sizeText?: string
  search?: string
}

export type QuoteStatus = 'DRAFT' | 'SENT' | 'CONFIRMED' | 'VOID'

export interface QuoteFilters {
  search?: string
  status?: string
  dateFrom?: string
  dateTo?: string
  page?: number
  pageSize?: number
}

export interface QuoteItemInput {
  goodsId?: unknown
  area?: unknown
  qty?: unknown
  unitPrice?: unknown
  remark?: unknown
}

export interface QuoteInput {
  quoteNo?: unknown
  expectedUpdatedAt?: unknown
  status?: unknown
  customerName?: unknown
  contact?: unknown
  contactPhone?: unknown
  address?: unknown
  customerRemark?: unknown
  quoteDate?: unknown
  validUntil?: unknown
  preparedBy?: unknown
  remark?: unknown
  freightDesc?: unknown
  freightAmount?: unknown
  otherDesc?: unknown
  otherAmount?: unknown
  feeItems?: unknown
  pdfColumns?: unknown
  items?: unknown
}

export interface LogFilters {
  dateFrom?: string
  dateTo?: string
  search?: string
  category?: string
  action?: string
  page?: number
  pageSize?: number
}

export interface PurchaseFilters {
  /** Exact supplier snapshot name, including records without a supplier master ID. */
  supplierName?: string
  /** Keep records already linked to this daily entry visible while editing the settlement. */
  includeEntrySyncKey?: string
  /** 只看这个仓库的进货（前端固定传顶栏的当前仓库）；不传 = 全部仓库 */
  warehouseId?: number | string
  dateFrom?: string
  dateTo?: string
  supplierId?: number | string
  stockStatus?: number | string
  /** 审核状态（submit_status）。表格快选「待审核」传 1 */
  submitStatus?: number | string
  payStatus?: number | string
  search?: string
  qtyDirection?: 'in' | 'out' | string
  page?: number
  pageSize?: number
}

export interface AccountEntryInput {
  expenseSubtype?: unknown
  purchaseRecordId?: unknown
  purchaseItems?: unknown
  trackingNumbers?: unknown
  purchasePayment?: unknown
  id?: unknown
  syncKey?: unknown
  version?: unknown
  sortOrder?: unknown
  date?: unknown
  direction?: unknown
  entryType?: unknown
  subject?: unknown
  paymentMethod?: unknown
  depositId?: unknown
  debtLedgerId?: unknown
  orderAmount?: unknown
  settlementDepositId?: unknown
  depositDeduction?: unknown
  writeOffAmount?: unknown
  amount?: unknown
  remark?: unknown
  linkedDeposit?: unknown
}

export interface LinkedDepositInput extends DepositRecordInput {
  id?: unknown
  expectedVersion?: unknown
}

export interface SaveAccountDayCommandInput {
  commandId?: unknown
  date?: unknown
  expectedDayRevision?: unknown
  expectedDatabaseGeneration?: unknown
  entries?: unknown
}

export interface LinkedDebtOrderRef {
  orderNo: string
  date: string
  entryId: number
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
  ledgerStatus: 'ACTIVE' | 'ARCHIVED'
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

export interface DepositRecordInput {
  date?: unknown
  orderNo?: unknown
  depositAmount?: unknown
  paymentMethod?: unknown
  address?: unknown
  contact?: unknown
  contactPhone?: unknown
  remark?: unknown
  status?: unknown
  statusChangeReason?: unknown
  expectedVersion?: unknown
}

export interface DepositRecordFilters {
  search?: string
  status?: unknown
}

export interface TodoFilters {
  search?: string
  status?: unknown
  priority?: unknown
  assignee?: unknown
  dueFrom?: unknown
  dueTo?: unknown
}

export interface TodoAssigneeOption {
  id: number
  displayName: string
  avatar: string
  isSystemAdmin: boolean
}

export interface TodoTaskInput {
  title?: unknown
  description?: unknown
  status?: unknown
  priority?: unknown
  assignee?: unknown
  assigneeUserId?: unknown
  dueDate?: unknown
  sortOrder?: unknown
}

export interface TodoReorderInput {
  id?: unknown
  status?: unknown
  sortOrder?: unknown
}

export interface AttendanceEmployeeInput {
  employeeNo?: unknown
  name?: unknown
}

export interface AttendanceRecordInput {
  employeeId?: unknown
  date?: unknown
  status?: unknown
}

export interface AttendanceSalaryConfigInput {
  employeeId?: unknown
  month?: unknown
  monthlySalary?: unknown
  entitledRestDays?: unknown
}

export interface PurchaseInput {
  /** 库存不足且策略为 WARN 时，用户确认后才允许新增退货记录；FORBID 不接受此标志绕过。 */
  confirmStockShortage?: unknown
  /** 进哪个仓库：新增时取顶栏的当前仓库，不传 = 默认仓库；修改时忽略（仓库定了不改） */
  warehouseId?: unknown
  date?: unknown
  goodsId?: unknown
  code?: unknown
  spec?: unknown
  /** 色号（批次号），选填 */
  colorCode?: unknown
  unit?: unknown
  qty?: unknown
  supplierId?: unknown
  supplierName?: unknown
  price?: unknown
  subtotal?: unknown
  stockStatus?: unknown
  payStatus?: unknown
  payAmount?: unknown
  payDate?: unknown
  payMethod?: unknown
  address?: unknown
  remark?: unknown
}

export interface PurchaseOrderFilters {
  /** 只看这个仓库的采购单；不传 = 全部仓库 */
  warehouseId?: number | string
  dateFrom?: string
  dateTo?: string
  supplierId?: number | string
  payStatus?: number | string
  /** pending = 还有未提完的编号，done = 已全部提完（都只看已开单） */
  pickState?: 'pending' | 'done' | string
  /** DRAFT = 只看草稿，OPEN = 只看已开单；不传 = 全部 */
  status?: 'DRAFT' | 'OPEN' | string
  search?: string
  page?: number
  pageSize?: number
}

export interface PurchaseOrderItemInput {
  id?: unknown
  goodsId?: unknown
  code?: unknown
  spec?: unknown
  /** 色号（批次号），选填 */
  colorCode?: unknown
  unit?: unknown
  qty?: unknown
  price?: unknown
  /** 上车费单价（每 feeUnit 收多少），按开单量计费 */
  feeRate?: unknown
  /** 计费单位，留空则跟随行的 unit */
  feeUnit?: unknown
  remark?: unknown
}

/** 整单费用：送货费、卸车费等，不针对某个编号 */
export interface PurchaseOrderFeeInput {
  name?: unknown
  amount?: unknown
  remark?: unknown
}

export interface PurchaseOrderInput {
  /** 进哪个仓库：开单时取顶栏的当前仓库，不传 = 默认仓库；修改时忽略。明细行照抄 */
  warehouseId?: unknown
  orderNo?: unknown
  /** 新建时 true = 存成草稿（不分配单号、明细不进 purchase_records），确认开单走 openPurchaseOrder */
  draft?: unknown
  date?: unknown
  supplierId?: unknown
  supplierName?: unknown
  remark?: unknown
  items?: unknown
  fees?: unknown
}

export interface PurchasePickupInput {
  recordId?: unknown
  date?: unknown
  qty?: unknown
  remark?: unknown
}

/** 批量提货：一车拉的几个编号一次提交，一个事务写入，流水带同一个 batch_key */
export interface PurchasePickupBatchInput {
  date?: unknown
  /** 车牌 / 司机等，记在这一批的每条流水上 */
  remark?: unknown
  lines?: unknown
}

export interface PurchaseOrderPaymentInput {
  amount?: unknown
  date?: unknown
  method?: unknown
}

/** 更正累计已付：paidAmount 是改写后的累计值，不是增量 */
export interface PurchaseOrderPayCorrectionInput {
  paidAmount?: unknown
  date?: unknown
  method?: unknown
}

export interface DebtCustomerInput {
  type?: unknown
  name?: unknown
  phone?: unknown
  remark?: unknown
  /** 指定价位（price_tiers.code）。空串 = 不指定，开单时落到最近成交价 */
  priceTier?: unknown
}

/**
 * 一次建档：客户 + 首个送货地址（address 为空 = 只建客户）。
 * 快速建档弹窗、详细建档页、开单现场建档都走它。
 */
export interface DebtCustomerProfileInput extends DebtCustomerInput {
  address?: unknown
  recipient?: unknown
  recipientPhone?: unknown
  /** 地址账本备注（账期约定、送货时间等）；客户自己的备注是 remark */
  ledgerRemark?: unknown
}

export interface DebtLedgerInput {
  customerId?: unknown
  address?: unknown
  recipient?: unknown
  recipientPhone?: unknown
  remark?: unknown
}

export interface DebtTransactionInput {
  expectedVersion?: unknown
  expectedAccountVersion?: unknown
  ledgerId?: unknown
  type?: unknown
  amount?: unknown
  date?: unknown
  orderNo?: unknown
  method?: unknown
  depositOrderNo?: unknown
  depositId?: unknown
  expectedDepositVersion?: unknown
  sourceType?: unknown
  sourceKey?: unknown
  /** 减免原因（type = 'WRITE_OFF' 时必填，固定选项） */
  writeOffReason?: unknown
  remark?: unknown
  /** 收款时一并减免（2026-10-23）：{ amount, reason }，和收款同一事务存成另一条减免流水 */
  writeOff?: unknown
}

export interface Organization {
  id: number
  name: string
  code: string
  isActive: boolean
  createdAt: string
  updatedAt: string
}

export interface User {
  id: number
  username: string
  displayName: string
  avatar?: string
  /** 是否已配置并开启 PushPlus 微信推送（不返回 token 明文） */
  pushplusConfigured?: boolean
  organizationId: number
  organizationName?: string
  isActive: boolean
  isSystemAdmin: boolean
  lastLoginAt: string | null
  createdAt: string
  updatedAt: string
}

export interface UserPushConfig {
  token: string
  channel: string
  enabled: boolean
}

export interface UserPushConfigInput {
  token?: unknown
  channel?: unknown
  enabled?: unknown
}

export interface UserSession {
  id: number
  userId: number
  tokenHash: string
  expiresAt: string
  createdAt: string
  lastSeenAt: string
  revokedAt: string
  userAgent: string
  clientAddress: string
}

export interface AuthSetupInput {
  username?: unknown
  displayName?: unknown
  password?: unknown
  organizationName?: unknown
}

export interface LoginInput {
  username?: unknown
  password?: unknown
}

export interface PasswordChangeInput {
  oldPassword?: unknown
  newPassword?: unknown
}

export interface CreateUserInput {
  username?: unknown
  displayName?: unknown
  avatar?: unknown
  password?: unknown
  organizationId?: unknown
  isSystemAdmin?: unknown
}

export interface UpdateUserInput {
  displayName?: unknown
  avatar?: unknown
  organizationId?: unknown
  isSystemAdmin?: unknown
}

export interface ResetPasswordInput {
  newPassword?: unknown
}

