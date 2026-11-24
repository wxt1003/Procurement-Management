import type {
  DepositRecordFilters,
  GoodsFilters,
  LogFilters,
  PurchaseFilters,
  PurchaseOrderFilters,
  QuoteFilters,
  SalesOrderFilters,
  StockBalanceFilters,
  StockCountFilters,
  StockInboundFilters,
  StockMovementFilters,
  SupplierFilters,
  TodoFilters,
} from './models'
import { readOptionalNumber } from './http'

export function readStockBalanceFilters(url: URL): StockBalanceFilters {
  return {
    includeValue: url.searchParams.get('includeValue') ?? undefined,
    code: url.searchParams.get('code') || undefined,
    search: url.searchParams.get('search') || undefined,
    goodsId: readOptionalNumber(url.searchParams.get('goodsId')),
    brand: url.searchParams.get('brand') || undefined,
    spec: url.searchParams.get('spec') || undefined,
    colorCode: url.searchParams.get('colorCode') || undefined,
    warehouseId: readOptionalNumber(url.searchParams.get('warehouseId')),
    colorScope: url.searchParams.get('colorScope') || undefined,
    // 原样透传字符串，由 db 层的 readBoolean 归一——'false' 直接 Boolean() 会是 true
    onlyNonZero: url.searchParams.get('onlyNonZero') ?? undefined,
    onlyNegative: url.searchParams.get('onlyNegative') ?? undefined,
    onlyStale: url.searchParams.get('onlyStale') ?? undefined,
    onlyLowCover: url.searchParams.get('onlyLowCover') ?? undefined,
    onlyRemnant: url.searchParams.get('onlyRemnant') ?? undefined,
    soldOut: url.searchParams.get('soldOut') || undefined,
    groupBy: url.searchParams.get('groupBy') || undefined,
    sort: url.searchParams.get('sort') || undefined,
    page: readOptionalNumber(url.searchParams.get('page')),
    pageSize: readOptionalNumber(url.searchParams.get('pageSize')),
  }
}

export function readSalesOrderFilters(url: URL): SalesOrderFilters {
  return {
    search: url.searchParams.get('search') || undefined,
    docType: url.searchParams.get('docType') || undefined,
    status: url.searchParams.get('status') || undefined,
    debt: url.searchParams.get('debt') || undefined,
    warehouseId: readOptionalNumber(url.searchParams.get('warehouseId')),
    sort: url.searchParams.get('sort') || undefined,
    customerId: readOptionalNumber(url.searchParams.get('customerId')),
    ledgerId: readOptionalNumber(url.searchParams.get('ledgerId')),
    dateFrom: url.searchParams.get('dateFrom') || undefined,
    dateTo: url.searchParams.get('dateTo') || undefined,
    untracked: url.searchParams.get('untracked') || undefined,
    page: readOptionalNumber(url.searchParams.get('page')),
    pageSize: readOptionalNumber(url.searchParams.get('pageSize')),
  }
}

export function readStockInboundFilters(url: URL): StockInboundFilters {
  return {
    search: url.searchParams.get('search') || undefined,
    docType: url.searchParams.get('docType') || undefined,
    supplierId: readOptionalNumber(url.searchParams.get('supplierId')),
    warehouseId: readOptionalNumber(url.searchParams.get('warehouseId')),
    dateFrom: url.searchParams.get('dateFrom') || undefined,
    dateTo: url.searchParams.get('dateTo') || undefined,
    approvedDate: url.searchParams.get('approvedDate') || undefined,
    approvedFrom: url.searchParams.get('approvedFrom') || undefined,
    approvedTo: url.searchParams.get('approvedTo') || undefined,
    onlyDiff: url.searchParams.get('onlyDiff') ?? undefined,
    page: readOptionalNumber(url.searchParams.get('page')),
    pageSize: readOptionalNumber(url.searchParams.get('pageSize')),
  }
}

export function readStockCountFilters(url: URL): StockCountFilters {
  return {
    search: url.searchParams.get('search') || undefined,
    status: url.searchParams.get('status') || undefined,
    countType: url.searchParams.get('countType') || undefined,
    warehouseId: readOptionalNumber(url.searchParams.get('warehouseId')),
    dateFrom: url.searchParams.get('dateFrom') || undefined,
    dateTo: url.searchParams.get('dateTo') || undefined,
    page: readOptionalNumber(url.searchParams.get('page')),
    pageSize: readOptionalNumber(url.searchParams.get('pageSize')),
  }
}

export function readStockMovementFilters(url: URL): StockMovementFilters {
  return {
    goodsId: readOptionalNumber(url.searchParams.get('goodsId')),
    code: url.searchParams.get('code') || undefined,
    colorCode: url.searchParams.get('colorCode') || undefined,
    warehouseId: readOptionalNumber(url.searchParams.get('warehouseId')),
    type: url.searchParams.get('type') || undefined,
    sourceType: url.searchParams.get('sourceType') || undefined,
    location: url.searchParams.get('location') || undefined,
    dateFrom: url.searchParams.get('dateFrom') || undefined,
    dateTo: url.searchParams.get('dateTo') || undefined,
    order: url.searchParams.get('order') || undefined,
    withSummary: url.searchParams.get('withSummary') ?? undefined,
    page: readOptionalNumber(url.searchParams.get('page')),
    pageSize: readOptionalNumber(url.searchParams.get('pageSize')),
  }
}

export function readSupplierFilters(url: URL): SupplierFilters {
  return {
    type: url.searchParams.get('type') || undefined,
    name: url.searchParams.get('name') || undefined,
    contact: url.searchParams.get('contact') || undefined,
    page: readOptionalNumber(url.searchParams.get('page')),
    pageSize: readOptionalNumber(url.searchParams.get('pageSize')),
  }
}

export function readGoodsFilters(url: URL): GoodsFilters {
  return {
    supplierId: readOptionalNumber(url.searchParams.get('supplierId')),
    code: url.searchParams.get('code') || undefined,
    spec: url.searchParams.get('spec') || undefined,
    page: readOptionalNumber(url.searchParams.get('page')),
    pageSize: readOptionalNumber(url.searchParams.get('pageSize')),
  }
}

export function readLogFilters(url: URL): LogFilters {
  return {
    dateFrom: url.searchParams.get('dateFrom') || undefined,
    dateTo: url.searchParams.get('dateTo') || undefined,
    search: url.searchParams.get('search') || undefined,
    category: url.searchParams.get('category') || undefined,
    action: url.searchParams.get('action') || undefined,
    page: readOptionalNumber(url.searchParams.get('page')),
    pageSize: readOptionalNumber(url.searchParams.get('pageSize')),
  }
}

export function readTodoFilters(url: URL): TodoFilters {
  return {
    search: url.searchParams.get('search') || undefined,
    status: url.searchParams.get('status') || undefined,
    priority: url.searchParams.get('priority') || undefined,
    assignee: url.searchParams.get('assignee') || undefined,
    dueFrom: url.searchParams.get('dueFrom') || undefined,
    dueTo: url.searchParams.get('dueTo') || undefined,
  }
}

export function readPurchaseFilters(url: URL): PurchaseFilters {
  return {
    warehouseId: readOptionalNumber(url.searchParams.get('warehouseId')),
    dateFrom: url.searchParams.get('dateFrom') || undefined,
    dateTo: url.searchParams.get('dateTo') || undefined,
    supplierId: readOptionalNumber(url.searchParams.get('supplierId')),
    stockStatus: readOptionalNumber(url.searchParams.get('stockStatus')),
    submitStatus: readOptionalNumber(url.searchParams.get('submitStatus')),
    payStatus: readOptionalNumber(url.searchParams.get('payStatus')),
    search: url.searchParams.get('search') || undefined,
    qtyDirection: url.searchParams.get('qtyDirection') || undefined,
    page: readOptionalNumber(url.searchParams.get('page')),
    pageSize: readOptionalNumber(url.searchParams.get('pageSize')),
  }
}

export function readPurchaseOrderFilters(url: URL): PurchaseOrderFilters {
  return {
    warehouseId: readOptionalNumber(url.searchParams.get('warehouseId')),
    dateFrom: url.searchParams.get('dateFrom') || undefined,
    dateTo: url.searchParams.get('dateTo') || undefined,
    supplierId: readOptionalNumber(url.searchParams.get('supplierId')),
    payStatus: readOptionalNumber(url.searchParams.get('payStatus')),
    pickState: url.searchParams.get('pickState') || undefined,
    status: url.searchParams.get('status') || undefined,
    search: url.searchParams.get('search') || undefined,
    page: readOptionalNumber(url.searchParams.get('page')),
    pageSize: readOptionalNumber(url.searchParams.get('pageSize')),
  }
}

export function readQuoteFilters(url: URL): QuoteFilters {
  return {
    search: url.searchParams.get('search') || undefined,
    status: url.searchParams.get('status') || undefined,
    dateFrom: url.searchParams.get('dateFrom') || undefined,
    dateTo: url.searchParams.get('dateTo') || undefined,
    page: readOptionalNumber(url.searchParams.get('page')),
    pageSize: readOptionalNumber(url.searchParams.get('pageSize')),
  }
}

export function readDepositFilters(url: URL): DepositRecordFilters {
  return {
    search: url.searchParams.get('search') || undefined,
    status: url.searchParams.get('status') || undefined,
  }
}
