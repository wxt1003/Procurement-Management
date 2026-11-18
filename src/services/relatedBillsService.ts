import { apiGet, toQueryString } from './api'
import type { RelatedBillPage, RelatedBillQuery } from '../../backend/db/relatedBills'
export type { RelatedBillPage, RelatedBillQuery, RelatedBillRow, RelatedHit } from '../../backend/db/relatedBills'

export function listRelatedBills(query: RelatedBillQuery) {
  return apiGet<RelatedBillPage>(`/api/related-bills${toQueryString({ ...query,
    isWalkIn: query.isWalkIn ? 1 : undefined, manual: query.manual ? 1 : undefined,
    showRed: query.showRed ? 1 : undefined, includeInactive: query.includeInactive ? 1 : undefined,
  })}`)
}
