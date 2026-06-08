export type SupplierType = string
export type StockStatus = 0 | 1 | 2  // 未入库 | 已入库 | 已打单
export type PayStatus = 0 | 1        // 未付款 | 已付款

export interface Supplier {
  id: number
  name: string
  type: SupplierType
  address: string
  phone: string
  remark: string
  goodsCount?: number
}

export interface Goods {
  id: number
  code: string
  spec: string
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
  date: string
  goodsId: number
  code: string
  spec: string
  unit: string
  qty: number
  supplierId: number
  supplierName: string
  supplierType?: SupplierType | null
  price: number
  subtotal: number
  stockStatus: StockStatus
  payStatus: PayStatus
  payAmount: number | null
  payDate: string | null
  payMethod: string | null
  address: string
  remark: string
}

export type AccountDirection = 'INCOME' | 'EXPENSE'
export type AccountEntryType = '费用' | '单据号' | '欠款入账' | '其他'

export interface AccountEntry {
  id: number | string
  date: string
  direction: AccountDirection
  entryType: AccountEntryType
  subject: string
  paymentMethod: string
  amount: number
  remark: string
  createdAt?: string
  updatedAt?: string
}

export type AccountEntryDraft = Omit<AccountEntry, 'id' | 'createdAt' | 'updatedAt'> & { id?: number | string }

export interface AccountEntrySummary {
  income: number
  expense: number
  balance: number
  count: number
}

export interface LogEntry {
  id: number
  datetime: string
  content: string
  category: LogCategory
}

export type LogCategory = 'supplier' | 'goods' | 'purchase' | 'system' | 'other'
export type LogAction = 'create' | 'update' | 'delete' | 'archive' | 'system' | 'other'

export interface DashboardStats {
  monthlyAmount: number
  unstockedCount: number
  uninvoicedCount: number
  unpaidAmount: number
  unpaidSupplierCount: number
  totalRecords: number
  monthlyRecords: number
}

export type CreateSupplierDto = Omit<Supplier, 'id'>
export type UpdateSupplierDto = Partial<CreateSupplierDto>

export type CreateGoodsDto = Omit<Goods, 'id'>
export type UpdateGoodsDto = Partial<CreateGoodsDto>

export type CreatePurchaseDto = Omit<PurchaseRecord, 'id' | 'subtotal'>
export type UpdatePurchaseDto = Partial<Omit<PurchaseRecord, 'id'>>

export type QtyDirection = 'in' | 'out'

export interface PurchaseFilters {
  dateFrom?: string
  dateTo?: string
  supplierId?: number
  stockStatus?: StockStatus
  payStatus?: PayStatus
  qtyDirection?: QtyDirection
  search?: string
  page?: number
  pageSize?: number
}

export interface SupplierFilters {
  type?: SupplierType | ''
  name?: string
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

// ── Debt Management ─────────────────────────────────────────────────────
export type CustomerType = 'COMPANY' | 'INDIVIDUAL' | 'RETAIL'
export type CustomerStatus = 'ACTIVE' | 'INACTIVE'
export type LedgerStatus = 'ACTIVE' | 'ARCHIVED'
export type DebtTxType = 'DEBT' | 'PAYMENT'

export interface Customer {
  id: number
  type: CustomerType
  name: string
  phone: string
  remark: string
  status: CustomerStatus
  activeLedgers: number
  totalDebt: number
  createdAt: string
  debtSince?: string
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
  type: DebtTxType
  amount: number
  date: string
  orderNo?: string
  method?: string
  remark?: string
  balance: number
  createdAt?: string
}

export type CreateCustomerDto = Omit<Customer, 'id' | 'status' | 'activeLedgers' | 'totalDebt' | 'createdAt'>
export type CreateLedgerDto   = Omit<Ledger,  'id' | 'total' | 'txCount' | 'status' | 'lastTx' | 'createdAt' | 'customer' | 'customerStatus' | 'type' | 'phone'> & { customerId: number }
export type CreateDebtTxDto   = Omit<DebtTransaction, 'id' | 'balance' | 'createdAt'>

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
