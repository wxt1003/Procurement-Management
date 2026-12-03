/** 系统设置、字典、操作日志、待办、考勤、数据库备份与重建 */
import {
  acknowledgeUpgradeReport,
  addLog,
  addPaymentMethod,
  addPurchaseFeeName,
  addSalesFeeName,
  addStorageLocation,
  changeAttendanceSalaryPassword,
  clearLogs,
  createAttendanceEmployee,
  createTodoTask,
  createUpgradeSnapshot,
  deleteAttendanceEmployee,
  deletePaymentMethod,
  deletePurchaseFeeName,
  deleteSalesFeeName,
  deleteStorageLocation,
  deleteTodoTask,
  deleteUpgradeSnapshot,
  getAttendanceEmployees,
  getAttendanceRecords,
  getAttendanceSalaryAccessStatus,
  getAttendanceSalaryConfigs,
  getDatabaseBackupConfig,
  getDatabaseRebuildStatus,
  getUpgradeReconcileOverview,
  deleteDotMatrixPreset,
  getDocPrintSettings,
  getDotMatrixLayout,
  listDotMatrixPresets,
  getLogs,
  getPaymentMethodUsageMap,
  getAllPaymentMethods,
  getPaymentMethods,
  getQuoteCompanyInfo,
  getPurchaseFeeNameUsageMap,
  getPurchaseFeeNames,
  getSalesFeeNameUsageMap,
  getSalesFeeNames,
  getStorageLocationUsageMap,
  getStorageLocations,
  getTodoAssignees,
  getTodoTask,
  getTodoTasks,
  markAllTodoTasksRead,
  markTodoTaskRead,
  rebuildDatabase,
  reorderPaymentMethods,
  setPaymentMethodActive,
  reorderPurchaseFeeNames,
  reorderSalesFeeNames,
  reorderStorageLocations,
  reorderTodoTasks,
  saveAttendanceRecord,
  saveAttendanceSalaryConfig,
  setAttendanceSalaryPassword,
  setDatabaseBackupConfig,
  setDatabaseRebuildPassword,
  readDotMatrixKind,
  saveDotMatrixPreset,
  setDocPrintSettings,
  setDotMatrixLayout,
  setQuoteCompanyInfo,
  updateAttendanceEmployee,
  updateTodoTask,
} from '../db'
import { readLogFilters, readTodoFilters } from '../requestFilters'
import { backupAllStores, openStoreContext } from '../apiContext'
import { getStore } from '../db/stores'
import { notifyAssignedMemo } from '../pushplus'
import type { RouteDef } from '../router'

export const systemRoutes: RouteDef[] = [
  /* ── 字典：付款方式、库位、单据费用名称（店员日常维护） ── */
  { method: 'GET', path: '/api/settings/payment-methods', auth: 'user', handler: ({ db }) => getPaymentMethods(db) },
  // 含停用的完整列表，只给设置页用；其余各处一律用上面那条（只有启用的）
  { method: 'GET', path: '/api/settings/payment-methods/all', auth: 'user', handler: ({ db }) => getAllPaymentMethods(db) },
  { method: 'GET', path: '/api/settings/payment-methods/usage', auth: 'user', handler: ({ db }) => getPaymentMethodUsageMap(db) },
  {
    method: 'POST', path: '/api/settings/payment-methods', auth: 'user',
    handler: async ({ body, db }) => addPaymentMethod(db, (await body())?.name),
  },
  {
    method: 'PUT', path: '/api/settings/payment-methods/order', auth: 'user',
    handler: async ({ body, db }) => reorderPaymentMethods(db, (await body())?.names),
  },
  {
    method: 'PUT', path: '/api/settings/payment-methods/active', auth: 'user',
    handler: async ({ body, db }) => {
      const input = await body()
      setPaymentMethodActive(db, input?.name, input?.active)
    },
  },
  {
    method: 'DELETE', path: '/api/settings/payment-methods/*name', auth: 'user',
    handler: ({ db, params }) => { deletePaymentMethod(db, params.name) },
  },
  { method: 'GET', path: '/api/settings/storage-locations', auth: 'user', handler: ({ db }) => getStorageLocations(db) },
  { method: 'GET', path: '/api/settings/storage-locations/usage', auth: 'user', handler: ({ db }) => getStorageLocationUsageMap(db) },
  {
    method: 'POST', path: '/api/settings/storage-locations', auth: 'user',
    handler: async ({ body, db }) => addStorageLocation(db, (await body())?.name),
  },
  {
    method: 'PUT', path: '/api/settings/storage-locations/order', auth: 'user',
    handler: async ({ body, db }) => reorderStorageLocations(db, (await body())?.names),
  },
  {
    method: 'DELETE', path: '/api/settings/storage-locations/*name', auth: 'user',
    handler: ({ db, params }) => { deleteStorageLocation(db, params.name) },
  },
  { method: 'GET', path: '/api/settings/sales-fee-names', auth: 'user', handler: ({ db }) => getSalesFeeNames(db) },
  { method: 'GET', path: '/api/settings/sales-fee-names/usage', auth: 'user', handler: ({ db }) => getSalesFeeNameUsageMap(db) },
  {
    method: 'POST', path: '/api/settings/sales-fee-names', auth: 'user',
    handler: async ({ body, db }) => addSalesFeeName(db, (await body())?.name),
  },
  {
    method: 'PUT', path: '/api/settings/sales-fee-names/order', auth: 'user',
    handler: async ({ body, db }) => reorderSalesFeeNames(db, (await body())?.names),
  },
  {
    method: 'DELETE', path: '/api/settings/sales-fee-names/*name', auth: 'user',
    handler: ({ db, params }) => { deleteSalesFeeName(db, params.name) },
  },
  /* 采购单整单费用名称：和销售的单据费用名称分开一组 */
  { method: 'GET', path: '/api/settings/purchase-fee-names', auth: 'user', handler: ({ db }) => getPurchaseFeeNames(db) },
  { method: 'GET', path: '/api/settings/purchase-fee-names/usage', auth: 'user', handler: ({ db }) => getPurchaseFeeNameUsageMap(db) },
  {
    method: 'POST', path: '/api/settings/purchase-fee-names', auth: 'user',
    handler: async ({ body, db }) => addPurchaseFeeName(db, (await body())?.name),
  },
  {
    method: 'PUT', path: '/api/settings/purchase-fee-names/order', auth: 'user',
    handler: async ({ body, db }) => reorderPurchaseFeeNames(db, (await body())?.names),
  },
  {
    method: 'DELETE', path: '/api/settings/purchase-fee-names/*name', auth: 'user',
    handler: ({ db, params }) => { deletePurchaseFeeName(db, params.name) },
  },

  /* ── 报价单抬头、单据打印 ── */
  { method: 'GET', path: '/api/settings/quote-company-info', auth: 'user', handler: ({ db }) => getQuoteCompanyInfo(db) },
  {
    method: 'PUT', path: '/api/settings/quote-company-info', auth: 'user',
    handler: async ({ body, db }) => setQuoteCompanyInfo(db, await body()),
  },
  { method: 'GET', path: '/api/settings/doc-print', auth: 'user', handler: ({ db }) => getDocPrintSettings(db) },
  { method: 'PUT', path: '/api/settings/doc-print', auth: 'user', handler: async ({ body, db }) => setDocPrintSettings(db, await body()) },
  // 针式打印四联排版：kind = sales（销售出库单）/ return（销售退货单）
  {
    method: 'GET', path: '/api/settings/dot-matrix/:kind', auth: 'user',
    handler: ({ db, params }) => getDotMatrixLayout(db, readDotMatrixKind(params.kind)),
  },
  {
    method: 'PUT', path: '/api/settings/dot-matrix/:kind', auth: 'user',
    handler: async ({ body, db, params }) => setDotMatrixLayout(db, readDotMatrixKind(params.kind), await body()),
  },
  // 格式库：另存的多套命名排版，和排版本身同一级别
  {
    method: 'GET', path: '/api/settings/dot-matrix/:kind/presets', auth: 'user',
    handler: ({ db, params }) => listDotMatrixPresets(db, readDotMatrixKind(params.kind)),
  },
  {
    method: 'POST', path: '/api/settings/dot-matrix/:kind/presets', auth: 'user',
    handler: async ({ body, db, params }) => saveDotMatrixPreset(db, readDotMatrixKind(params.kind), await body()),
  },
  {
    method: 'DELETE', path: '/api/settings/dot-matrix/:kind/presets', auth: 'user',
    handler: async ({ body, db, params }) => deleteDotMatrixPreset(db, readDotMatrixKind(params.kind), (await body())?.name),
  },

  /* ── 操作日志 ──
     日志由服务端在各业务操作里写（writeLog），前端不需要写日志。写接口只留给管理员，
     内容一律转义（日志页会把 <strong> 渲染成粗体）。清空日志除了安全码，还要管理员 */
  { method: 'GET', path: '/api/logs', auth: 'user', handler: ({ db, url }) => getLogs(db, readLogFilters(url)) },
  {
    method: 'POST', path: '/api/logs', auth: 'admin',
    handler: async ({ body, db }) => {
      const data = await body()
      return addLog(db, data?.content, data?.category)
    },
  },
  { method: 'DELETE', path: '/api/logs', auth: 'admin', handler: async ({ body, db }) => clearLogs(db, (await body())?.password) },

  /* ── 备忘录：创建人与被推送负责人可见；负责人仅可标已读与完成/恢复 ── */
  {
    method: 'GET', path: '/api/todos/assignees', auth: 'user',
    handler: ({ db, req, user }) => {
      const storeId = (user.isSystemAdmin ? Number(req.headers['x-store-id'] ?? 0) : 0) || user.organizationId || 0
      return getTodoAssignees(db, storeId)
    },
  },
  { method: 'GET', path: '/api/todos', auth: 'user', handler: ({ db, url, user }) => getTodoTasks(db, user, readTodoFilters(url)) },
  {
    method: 'POST', path: '/api/todos', auth: 'user',
    handler: async ({ body, context, db, req, user }) => {
      const storeId = (user.isSystemAdmin ? Number(req.headers['x-store-id'] ?? 0) : 0) || user.organizationId || 0
      const created = createTodoTask(db, user, await body(), storeId)
      if (created.assigneeUserId > 0 && created.status !== 'DONE') {
        const storeName = getStore(context.shared.accountsDb, storeId)?.name ?? ''
        void notifyAssignedMemo(context.shared.accountsDb, created, storeName)
      }
      return created
    },
  },
  { method: 'PUT', path: '/api/todos/reorder', auth: 'user', handler: async ({ body, db, user }) => reorderTodoTasks(db, user, (await body())?.tasks) },
  { method: 'PUT', path: '/api/todos/mark-read', auth: 'user', handler: ({ db, user }) => markAllTodoTasksRead(db, user) },
  { method: 'PUT', path: '/api/todos/:id/read', auth: 'user', handler: ({ db, id, user }) => markTodoTaskRead(db, user, id()) },
  {
    method: 'PUT', path: '/api/todos/:id', auth: 'user',
    handler: async ({ body, context, db, id, req, user }) => {
      const taskId = id()
      const storeId = (user.isSystemAdmin ? Number(req.headers['x-store-id'] ?? 0) : 0) || user.organizationId || 0
      let previousAssigneeUserId = 0
      try {
        previousAssigneeUserId = getTodoTask(db, user, taskId).assigneeUserId
      } catch {
        previousAssigneeUserId = 0
      }
      const updated = updateTodoTask(db, user, taskId, await body(), storeId)
      if (updated.assigneeUserId > 0 && updated.assigneeUserId !== previousAssigneeUserId && updated.status !== 'DONE') {
        const storeName = getStore(context.shared.accountsDb, storeId)?.name ?? ''
        void notifyAssignedMemo(context.shared.accountsDb, updated, storeName)
      }
      return updated
    },
  },
  { method: 'DELETE', path: '/api/todos/:id', auth: 'user', handler: ({ db, id, user }) => deleteTodoTask(db, user, id()) },

  /* ── 考勤与工资 ──
     看 / 改工资要系统安全码；设置/修改系统安全码、编辑/删除员工只给管理员——
     以前谁先设谁说了算，任何账号都能抢先设一个只有自己知道的码 */
  { method: 'GET', path: '/api/attendance/employees', auth: 'user', handler: ({ db }) => getAttendanceEmployees(db) },
  { method: 'GET', path: '/api/attendance/salary/status', auth: 'user', handler: ({ db }) => getAttendanceSalaryAccessStatus(db) },
  {
    method: 'POST', path: '/api/attendance/salary/password', auth: 'admin',
    handler: async ({ body, db }) => { setAttendanceSalaryPassword(db, (await body())?.password) },
  },
  {
    method: 'PUT', path: '/api/attendance/salary/password', auth: 'admin',
    handler: async ({ body, db }) => {
      const data = await body()
      changeAttendanceSalaryPassword(db, data?.oldPassword, data?.newPassword)
    },
  },
  {
    method: 'POST', path: '/api/attendance/salary/access', auth: 'user',
    handler: async ({ body, db }) => {
      const data = await body()
      return getAttendanceSalaryConfigs(db, data?.month, data?.password)
    },
  },
  {
    method: 'PUT', path: '/api/attendance/salary', auth: 'user',
    handler: async ({ body, db }) => {
      const data = await body()
      return saveAttendanceSalaryConfig(db, data, data?.password)
    },
  },
  {
    method: 'POST', path: '/api/attendance/employees', auth: 'user',
    handler: async ({ body, db }) => createAttendanceEmployee(db, await body()),
  },
  {
    method: 'PUT', path: '/api/attendance/employees/:id', auth: 'admin',
    handler: async ({ body, db, id }) => {
      const employeeId = id()
      return updateAttendanceEmployee(db, employeeId, await body())
    },
  },
  { method: 'DELETE', path: '/api/attendance/employees/:id', auth: 'admin', handler: ({ db, id }) => deleteAttendanceEmployee(db, id()) },
  {
    method: 'GET', path: '/api/attendance/records', auth: 'user',
    handler: ({ db, query }) => getAttendanceRecords(db, query('month')),
  },
  { method: 'PUT', path: '/api/attendance/records', auth: 'user', handler: async ({ body, db }) => saveAttendanceRecord(db, await body()) },

  /* ── 数据库维护：全部只给管理员 ──
     备份目录能设成服务器上任意绝对路径（会写入整库副本），重建会清空业务数据 */
  { method: 'GET', path: '/api/settings/database-rebuild/status', auth: 'user', handler: ({ db }) => getDatabaseRebuildStatus(db) },
  {
    method: 'POST', path: '/api/settings/database-rebuild/password', auth: 'admin',
    handler: async ({ body, db }) => { setDatabaseRebuildPassword(db, (await body())?.password) },
  },
  {
    method: 'POST', path: '/api/settings/database-rebuild', auth: 'admin',
    handler: async ({ body, db }) => rebuildDatabase(db, (await body())?.password),
  },
  // 手动备份：所有门店 + 账号库（返回主库那一份的信息，界面照旧显示）
  {
    method: 'POST', path: '/api/settings/database-backup', auth: 'admin',
    handler: ({ context }) => backupAllStores(context.shared, 'manual', true),
  },
  // 备份目录、保留份数全服务一套，存在主库里
  {
    method: 'GET', path: '/api/settings/database-backup/config', auth: 'admin',
    handler: ({ context }) => {
      const primary = openStoreContext(context.shared, context.shared.primaryDbPath)
      return getDatabaseBackupConfig(primary.db, primary.dbPath)
    },
  },
  {
    method: 'POST', path: '/api/settings/database-backup/config', auth: 'admin',
    handler: async ({ body, context }) => {
      const data = await body()
      const primary = openStoreContext(context.shared, context.shared.primaryDbPath)
      return setDatabaseBackupConfig(primary.db, primary.dbPath, data ?? {})
    },
  },

  /* ── 升级数据核对快照：只给管理员，按当前门店独立保存与比对 ── */
  {
    method: 'GET', path: '/api/settings/upgrade-reconcile', auth: 'admin',
    handler: ({ db, query }) => getUpgradeReconcileOverview(db, {
      baselineId: query('baselineId') ?? undefined,
    }),
  },
  {
    method: 'POST', path: '/api/settings/upgrade-reconcile/snapshots', auth: 'admin',
    handler: async ({ body, db, user }) => {
      const data = (await body()) ?? {}
      const snapshot = createUpgradeSnapshot(db, {
        trigger: 'manual',
        note: data?.note,
        createdBy: user.displayName || user.username,
      })
      return {
        snapshot,
        overview: getUpgradeReconcileOverview(db, { baselineId: snapshot.id }),
      }
    },
  },
  {
    method: 'DELETE', path: '/api/settings/upgrade-reconcile/snapshots/:snapshotKey', auth: 'admin',
    handler: ({ db, params }) => {
      deleteUpgradeSnapshot(db, params.snapshotKey)
      return getUpgradeReconcileOverview(db)
    },
  },
  {
    method: 'POST', path: '/api/settings/upgrade-reconcile/reports/:reportKey/acknowledge', auth: 'admin',
    handler: ({ db, params }) => acknowledgeUpgradeReport(db, params.reportKey),
  },
]
