import type { SalesOrder } from '../types'

/** The printable fields only; a manual document has no database identity or posting state. */
export type SalesPrintData = Pick<SalesOrder,
  'orderNo' | 'date' | 'isWalkIn' | 'customerName' | 'recipient' | 'recipientPhone' |
  'address' | 'reason' | 'returnSourceNos' | 'totalCents' | 'paymentMethods' |
  'paymentMethod' | 'remark' | 'createdByName' | 'items' | 'fees'>
