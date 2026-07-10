export type DepositStatus = 'PENDING_DEDUCTION' | 'DEDUCTED' | 'REFUNDED'
export type TodoStatus = 'TODO' | 'IN_PROGRESS' | 'DONE'
export type TodoPriority = 'HIGH' | 'MEDIUM' | 'LOW'
export type AttendanceStatus = 'FULL' | 'HALF' | 'REST'

export interface SupplierFilters {
  type?: string
  name?: string
  page?: number
  pageSize?: number
}

export interface SupplierInput {
  name?: unknown
  type?: unknown
  address?: unknown
  phone?: unknown
  remark?: unknown
}

export interface GoodsFilters {
  supplierId?: number | string
  code?: string
  spec?: string
  page?: number
  pageSize?: number
}

export interface GoodsInput {
  code?: unknown
  spec?: unknown
  specUnit?: unknown
  unit?: unknown
  supplierId?: unknown
  price?: unknown
  remark?: unknown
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
  dateFrom?: string
  dateTo?: string
  supplierId?: number | string
  stockStatus?: number | string
  payStatus?: number | string
  search?: string
  qtyDirection?: 'in' | 'out' | string
  page?: number
  pageSize?: number
}

export interface AccountEntryInput {
  id?: unknown
  date?: unknown
  direction?: unknown
  entryType?: unknown
  subject?: unknown
  paymentMethod?: unknown
  depositId?: unknown
  amount?: unknown
  remark?: unknown
}

export interface LinkedDebtOrderRef {
  orderNo: string
  date: string
  entryId: number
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

export interface TodoTaskInput {
  title?: unknown
  description?: unknown
  status?: unknown
  priority?: unknown
  assignee?: unknown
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

export interface PurchaseInput {
  date?: unknown
  goodsId?: unknown
  code?: unknown
  spec?: unknown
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

export interface DebtCustomerInput {
  type?: unknown
  name?: unknown
  phone?: unknown
  remark?: unknown
}

export interface DebtLedgerInput {
  customerId?: unknown
  address?: unknown
  recipient?: unknown
  recipientPhone?: unknown
  remark?: unknown
}

export interface DebtTransactionInput {
  ledgerId?: unknown
  type?: unknown
  amount?: unknown
  date?: unknown
  orderNo?: unknown
  method?: unknown
  depositOrderNo?: unknown
  remark?: unknown
}
