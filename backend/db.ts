/**
 * 数据层的对外统一入口 —— **本文件只做转发，不含任何实现**。
 *
 * 实现按域分布在 backend/db/ 下，依赖方向严格无环（core 不依赖任何模块）：
 *
 *   core ← security ← log ← settings / seed / observability …
 *   money/deposit ← money/debt ← money/reconcile ← money/account
 *   money/salesPaymentEntries ← money/account、sales（收银台收款 ↔ 每日流水）
 *   goods ← purchase ← purchaseOrder
 *   migrations ← open（openAppDatabase 编排全部迁移）
 *
 * 保留这个桶的意义：backend/server.ts 与全部测试文件都从 「./db」 导入，
 * 拆分过程中它们一行未改。新增导出时，除了写进对应的域模块，也要在这里加一条转发。
 */

export type {
  AccountEntryInput,
  AttendanceEmployeeInput,
  AttendanceRecordInput,
  AttendanceSalaryConfigInput,
  AttendanceStatus,
  DebtCustomerInput,
  DebtLedgerInput,
  DebtTransactionInput,
  DepositRecordFilters,
  DepositRecordInput,
  DepositStatus,
  GoodsFilters,
  GoodsInput,
  AccountPaymentReminder,
  LinkedDebtOrderRef,
  LinkedDepositInput,
  LogFilters,
  PurchaseFilters,
  PurchaseInput,
  PurchaseOrderFilters,
  PurchaseOrderFeeInput,
  PurchaseOrderInput,
  PurchaseOrderItemInput,
  PurchaseOrderPayCorrectionInput,
  PurchaseOrderPaymentInput,
  PurchasePickupBatchInput,
  PurchasePickupInput,
  PurchaseReturnInput,
  PurchaseReversalInput,
  QuoteFilters,
  QuoteInput,
  QuoteItemInput,
  QuoteStatus,
  PriceTierInput,
  SalesOrderFilters,
  SalesOrderInput,
  SalesOrderItemInput,
  SalesReturnInput,
  SalesReturnLineInput,
  SalesReversalInput,
  SaveAccountDayCommandInput,
  SpecProfileFilters,
  SpecProfileInput,
  StockBalanceFilters,
  StockCountFilters,
  StockCountItemInput,
  StockCountOrderInput,
  StockInboundApproveInput,
  StockInboundFilters,
  StockInboundLineInput,
  StockMovementFilters,
  StockMovementType,
  SupplierFilters,
  SupplierInput,
  UserPermissionInput,
  TodoAssigneeOption,
  TodoFilters,
  TodoPriority,
  TodoReorderInput,
  TodoStatus,
  TodoTaskInput,
  AuthSetupInput,
  LoginInput,
  PasswordChangeInput,
  CreateUserInput,
  UpdateUserInput,
  ResetPasswordInput,
  User,
  UserPushConfig,
  UserPushConfigInput,
  Organization,
  UserSession,
} from './models'


export { changeAttendanceSalaryPassword, createAttendanceEmployee, deleteAttendanceEmployee, getAttendanceEmployees, getAttendanceRecords, getAttendanceSalaryAccessStatus, getAttendanceSalaryConfigs, saveAttendanceRecord, saveAttendanceSalaryConfig, setAttendanceSalaryPassword, updateAttendanceEmployee } from './db/attendance'
export { auditAccountDepositConsistency } from './db/audit'
export type { AccountDepositConsistencyAudit } from './db/audit'
export { backupDatabase, getDatabaseBackupConfig, getDatabaseRebuildStatus, rebuildDatabase, setDatabaseBackupConfig, setDatabaseRebuildPassword } from './db/backup'
export type { DatabaseBackupConfig, DatabaseBackupResult } from './db/backup'
export { acknowledgeUpgradeReport, compareUpgradeSnapshot, computeUpgradeSnapshotMetrics, createUpgradeSnapshot, deleteUpgradeSnapshot, getUpgradeReconcileOverview, listUpgradeReports, listUpgradeSnapshots, runPostUpgradeAutoCheck } from './db/upgradeSnapshot'
export type { UpgradeCompareResult, UpgradeDiffGroup, UpgradeDiffItem, UpgradeDiffKind, UpgradeReconcileOverview, UpgradeReconcileReport, UpgradeReconcileSnapshot, UpgradeSnapshotAccountItem, UpgradeSnapshotMetrics, UpgradeSnapshotTrigger } from './db/upgradeSnapshot'
export { getDatabaseGeneration } from './db/core'
export type { AppDatabase } from './db/core'
export { GOODS_MERGE_IN_SOURCE, GOODS_MERGE_OUT_SOURCE, getGoodsMergeCandidates, getGoodsMergeHistory, mergeGoods, previewGoodsMerge } from './db/goodsMerge'
export type { GoodsMergeCandidate, GoodsMergeCell, GoodsMergeChoice, GoodsMergeGoods, GoodsMergeHistoryFilters, GoodsMergeHistoryLine, GoodsMergeHistoryRow, GoodsMergeInput, GoodsMergePreview, GoodsMergeResult } from './db/goodsMerge'
export type { GoodsPendingDoc } from './db/goodsUsage'
export { addGoodsSpec, addGoodsUnit, createGoods, deleteGoods, deleteGoodsSpec, deleteGoodsUnit, getGoods, getGoodsSpecs, getGoodsStats, getGoodsUnits, searchGoodsByCode, updateGoods } from './db/goods'
export { DEFAULT_PUSHPLUS_CHANNEL, countUsers, createOrganization, createUser, createUserSession, deleteOrganization, ensureDefaultOrganization, findValidSessionByTokenHash, getOrganizations, getUserById, getUserByUsername, getUserPushConfig, getUserPushTarget, getUsers, normalizePushPlusChannel, normalizePushPlusToken, revokeAllUserSessions, revokeOtherUserSessions, revokeSession, setUserPassword, setUserPushConfig, setUserStatus, setupInitialAdmin, touchUserSession, updateOrganization, updateUser, updateUserLastLogin } from './db/identity'
export type { UserPushTarget } from './db/identity'
export { addLog, clearLogs, getLogs } from './db/log'
export { backfillSalesOrderPayments, backfillSalesPaidCents, getAccountMoneyMigrationReport } from './db/migrations'
export type { AccountMoneyMigrationAdjustment, AccountMoneyMigrationReport } from './db/migrations'
export { deleteAccountEntry, getAccountEntriesByDate, getAccountEntriesSnapshot, getAccountEntrySummary, getAccountPaymentReminders, getLinkedDebtOrderRefs, ignoreAccountPaymentReminder, patchAccountEntry, reorderAccountEntries, restoreAccountPaymentReminder, saveAccountEntriesForDate } from './db/money/account'
export type { AccountSaveTestHooks } from './db/money/account'
export { saveAccountPurchasePayments } from './db/money/account'
export { getLogisticsPayments } from './db/money/accountExpenses'
export { getDailyReport } from './db/money/dailyReport'
export type { DailyReport } from './db/money/dailyReport'
export { archiveDebtLedger, createDebtCustomer, createDebtLedger, createDebtCustomerWithLedger, createDebtTransaction, debtOrderNoExists, ensureWalkInCustomer, isWalkInCustomerId, deleteDebtTransaction, getDebtCustomers, getDebtDashboardStats, getDebtLedgerTransactions, getDebtLedgers, getDebtLedgersByCustomer, getDebtSalesOrders, lookupSalesOrderForDebt, setDebtCustomerActive, updateDebtCustomer, updateDebtLedger, updateDebtTransaction } from './db/money/debt'
export { mergeDebtCustomers, previewCustomerMerge } from './db/money/customerMerge'
export type { CustomerMergeInput, CustomerMergeLedgerOverride, CustomerMergeLedgerPlan, CustomerMergePreview, CustomerMergeResult, CustomerMergeSummary } from './db/money/customerMerge'
export { getDebtLedgerStatementDocs } from './db/money/debtStatement'
export type { DebtStatementDoc, DebtStatementLine } from './db/money/debtStatement'
export { getMissingAccountEntries, getPendingDebtReviews, ignoreMissingAccountEntry, restoreMissingAccountEntry, reviewDebtTransaction } from './db/money/debtReview'
export { DEBT_WRITE_OFF_REASONS, getDebtReviewWindow, getDebtWriteOffSettings, setDebtReviewSalesStartDate, setDebtReviewStartDate, setDebtWriteOffThreshold } from './db/money/debt'
export type { MissingAccountEntry, PendingDebtReview } from './db/money/debtReview'
export type { DebtCustomerRank, DebtDashboardStats } from './db/money/debt'
export { createDepositRecord, deleteDepositRecord, getDepositRecord, getDepositRecords, getDepositSourceDates, updateDepositRecord } from './db/money/deposit'
export { legacyReconcileSettlementDeposits, reconcileAccountDebtPayments } from './db/money/reconcile'
export { appendDataChangeEvent, getApiObservabilitySummary, getDataChangeEventsAfter, getLatestDataChangeSequence, pruneApiObservability, recordApiClientObservation, recordApiRequestEvent } from './db/observability'
export type { ApiRequestEventInput, ApiRequestOutcome, PersistedDataChangeEvent } from './db/observability'
export { openAppDatabase } from './db/open'
export { PAST_ACCOUNT_DATE_FORBIDDEN_MESSAGE, PERMISSION_DEFINITIONS, PERMISSION_KEYS, assertCanEditAccountDate, assertPermission, canViewCost, countUsersWithPermission, createForbiddenError, currentUserId, getUserPermissions, isUserSystemAdmin, isValidPermissionKey, maskCostFields, maskCostFieldsAll, setUserPermissions, userHasPermission } from './db/permission'
export type { PermissionDefinition, PermissionKey } from './db/permission'
export { createPriceTier, deletePriceTier, getGoodsPrices, getPriceTiers, resolvePrice, setGoodsPrices, updatePriceTier } from './db/pricing'
export type { GoodsPrice, PriceSource, PriceTier, ResolvedPrice } from './db/pricing'
export { createPurchase, deletePurchase, getDashboardStats, getLastPurchasePrice, getPurchase, getPurchaseAddresses, getPurchases, getPurchasePaymentCandidates, updatePurchase } from './db/purchase'
export type { LastPurchasePrice } from './db/purchase'
export { correctPurchaseOrderPayAmount, createPurchaseOrder, createPurchaseOrderDraft, createPurchasePickup, createPurchasePickupBatch, deletePurchaseOrder, deletePurchasePickup, deletePurchasePickupBatch, getNextPurchaseOrderNo, getPurchaseOrder, getPurchaseOrderItemsForExport, getPurchaseOrderStats, getPurchaseOrders, openPurchaseOrder, payPurchaseOrder, undoPurchaseOrderPayment, updatePurchaseOrder, voidPurchaseOrder } from './db/purchaseOrder'
export { createQuote, deleteQuote, getNextQuoteNo, getQuote, getQuoteStats, getQuotes, updateQuote, updateQuoteStatus } from './db/quote'
export { SALES_SOURCE_TYPE, createSalesOrder, deleteSalesOrder, getSalesOrder, getSalesOrders, getSalesStats, getWalkInLedger, markSalesOrderPaid, postSalesOrder, searchSalesGoods, searchSalesLedgers, updateSalesOrder, updateSalesOrderMoreInfo, voidSalesOrder } from './db/sales'
export { backfillVoidOrderNos } from './db/sales'
export type { SalesDebtState, SalesDocType, SalesGoodsOption, SalesLedgerOption, SalesOrder, SalesOrderItem, SalesOrderStatus, SalesPostResult, SalesReturnSource, SalesStats } from './db/sales'
export { createSalesReturn, prepareLedgerReturn, previewSalesReversal, reverseSalesOrder, updateSalesReturn } from './db/salesReturn'
export type { LedgerReturnable, LedgerReturnableLine, ReturnSourceLine, SalesReversalPreview } from './db/salesReturn'
export { isSecurityCodeSet } from './db/security'
export { addPaymentMethod, deletePaymentMethod, getPaymentBalancesBeforeDate, getPaymentInitialBalanceStatus, getPaymentInitialBalances, getPaymentMethodUsage, getAllPaymentMethods, getPaymentMethodBalanceCents, getPaymentMethodUsageMap, getPaymentMethods, getQuoteCompanyInfo, reorderPaymentMethods, setPaymentInitialBalances, setPaymentMethodActive, setQuoteCompanyInfo } from './db/settings'
export type { PaymentMethodUsage, PaymentMethodUsageItem } from './db/settings'
export { SPEC_RENAME_SECURITY_THRESHOLD, createSpecProfile, deleteSpecProfile, getSpecProfiles, getSpecSizeCoverage, previewRenameSpecSize, renameSpecSize, setDefaultSpecProfile, updateSpecProfile } from './db/specProfile'
export type { SpecSizeRenamePlan } from './db/specProfile'
export { auditStockBalanceConsistency, getDefaultWarehouseId, getStockBalanceQty, getStockBalances, getStockLocationMovements, getStockMovements, getStockNegativePolicy, getStockStats, getBatchesByGoods, getWarehouses, isBatchDisabled, setBatchDisabled, normalizeColorCode, postStockMovement, postStockMovements, refreshStockBalance, resolveBatchColorCode, setStockNegativePolicy } from './db/stock'
export { formatLocationSplits, getLocationSplits, moveBatchLocation, primaryLocationOf } from './db/stockLocation'
export { deleteRegisteredBatch, getNewBatchDefaults, registerBatch, updateRegisteredBatch } from './db/stockBatchRegistry'
export type { NewBatchDefaults, RegisteredBatch } from './db/stockBatchRegistry'
export { DEFAULT_STOCK_ALERT_RULES, displayColorCode, getDfLabel, getStockAlertRules, storedColorCode, getStockStaleDays, setStockAlertRules } from './db/stockAlertRules'
export type { StockAlertRules } from './db/stockAlertRules'
export { dismissTrack, getTrackOverdueCount, getTrackPool, ignoreTrack, restoreTrack } from './db/directTrack'
export type { DirectTrackPool, DirectTrackRow, DirectTrackStatus, DirectTrackTab } from './db/directTrack'
export { getStockAlerts } from './db/stockAlert'
export { getAnalyticsOverview, getAnalyticsSales, getAnalyticsStock, getAnalyticsYoy, getSalesSummary, readDateRange, shiftYear } from './db/analytics'
export type { AnalyticsOverview, AnalyticsSales, AnalyticsStock, AnalyticsYoy, DateRange, SalesSummary } from './db/analytics'
export { getAnalyticsPurchase } from './db/analyticsPurchase'
export type { AnalyticsPurchase, PurchaseDailyPoint, PurchasePayableRow, PurchasePendingPickupRow, PurchasePeriodSummary, PurchasePriceAlertRow, PurchaseSnapshot, PurchaseSpecRow, PurchaseSupplierTypeRow, PurchaseTopSupplierRow } from './db/analyticsPurchase'
export { getEffectiveLk361Cutoff, getLk361SalesStatus, importLk361Sales, setLk361Cutoff } from './db/lk361Sales'
export type { Lk361SalesImportResult, Lk361SalesStatus } from './db/lk361Sales'
export { DEFAULT_AI_SETTINGS, countAiCallsToday, getAiCallLogs, getAiSettings, getAiSettingsView, readApiKey, setAiSettings, writeAiCallLog } from './db/aiSettings'
export type { AiCallLog, AiProvider, AiPurpose, AiSettings, AiSettingsView } from './db/aiSettings'
export type { StockAlerts } from './db/stockAlert'
export { getStockSummaryReport } from './db/stockReport'
export type { StockSummaryFigures, StockSummaryFilters, StockSummaryGroupBy, StockSummaryReport, StockSummaryRow } from './db/stockReport'
export type { StockBatch } from './db/stock'
export { addStorageLocation, deleteStorageLocation, getStorageLocationUsageMap, getStorageLocations, reorderStorageLocations } from './db/storageLocation'
export type { StorageLocationUsage } from './db/storageLocation'
export { addSalesFeeName, deleteSalesFeeName, getSalesFeeNameUsageMap, getSalesFeeNames, reorderSalesFeeNames } from './db/salesFee'
export type { SalesFeeNameUsage, SalesOrderFee } from './db/salesFee'
export { addPurchaseFeeName, deletePurchaseFeeName, getPurchaseFeeNameUsageMap, getPurchaseFeeNames, reorderPurchaseFeeNames } from './db/purchaseFee'
export type { PurchaseFeeNameUsage } from './db/purchaseFee'
export { backfillSalesItemCosts, batchAverageCostSql, getBatchAverageCostCents } from './db/salesCost'
export {
  DEFAULT_DOC_PRINT_SETTINGS,
  deleteDotMatrixPreset,
  getDocPrintSettings,
  getDotMatrixLayout,
  listDotMatrixPresets,
  readDotMatrixKind,
  saveDotMatrixPreset,
  setDocPrintSettings,
  setDotMatrixLayout,
} from './db/docPrint'
export type { DocPrintPaper, DocPrintSettings } from './db/docPrint'
export { getManagedWarehouses, updateWarehouse } from './db/warehouseAdmin'
export type { StockBalance, StockConsistencyIssue, StockMovement, StockMovementInput, StockNegativePolicy, StockPostResult, StockStats, Warehouse } from './db/stock'
export { createFreightAllocation, deleteFreightAllocation, getFreightAllocation, getFreightAllocations, updateFreightAllocationNote } from './db/freightAllocation'
export type { FreightAllocation, FreightAllocationFee, FreightAllocationLine, FreightAllocationStatus, FreightAllocationSummary } from './db/freightAllocation'
export { STOCK_INBOUND_SOURCE_TYPE, SUBMIT_STATUS, approveInbound, getInboundOrder, getInboundOrders, getPendingInbound, getPendingInboundStats } from './db/stockInbound'
export { hasReceivedStock, inboundCapOf, syncInboundStatus } from './db/inboundStatus'
export type { InboundDocType, PendingInboundGroup, PendingInboundLine, PendingInboundStats, StockInboundItem, StockInboundOrder } from './db/stockInbound'
export { createPurchaseReturn, preparePurchaseReturn, previewInboundReversal, reverseInboundOrder } from './db/purchaseReturn'
export type { InboundReturnableLine, InboundReturnablePrepared, InboundReversalPreview, PurchaseReturnResult } from './db/purchaseReturn'
export { STOCK_COUNT_SOURCE_TYPE, createStockCountOrder, deleteStockCountOrder, getNextStockCountNo, getStockCountOrder, getStockCountOrders, postStockCountOrder, reverseStockCountOrder, previewStockCountImport, updateStockCountOrder, voidStockCountOrder } from './db/stockCount'
export type { StockCountImportPreview, StockCountItem, StockCountOrder, StockCountPostResult, StockCountStatus, StockCountType } from './db/stockCount'
export { addSupplierType, createSupplier, deleteSupplier, deleteSupplierType, getSupplierTypes, getSuppliers, updateSupplier, updateSupplierType } from './db/supplier'
export {
  createTodoTask,
  deleteTodoTask,
  getTodoAssignees,
  getTodoTask,
  getTodoTasks,
  listPendingDueMemoCandidates,
  markAllTodoTasksRead,
  markTodoDuePushed,
  markTodoTaskRead,
  reorderTodoTasks,
  updateTodoTask,
} from './db/todo'
export type { PendingDueMemoCandidate } from './db/todo'
