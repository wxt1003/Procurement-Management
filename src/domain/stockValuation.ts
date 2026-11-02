import type { StockBalance, StockValueSummary } from '../types'

/** 库位拆行只用于展示，金额使用后端已分配的整数分，不能再次乘单价。 */
export function splitStockByLocation(rows: StockBalance[]): StockBalance[] {
  return rows.flatMap(row => {
    if (row.locations.length <= 1) {
      const only = row.locations[0]
      return [{ ...row, location: only?.location ?? '', locations: only ? [only] : [] }]
    }
    return row.locations.map(split => ({
      ...row,
      qty: split.qty,
      location: split.location,
      locations: [split],
      valueCents: row.locationValues?.find(value => value.location === split.location)?.valueCents ?? null,
    }))
  })
}

/** 编号金额只累加库位明细；缺成本数按原批次去重。 */
export function summarizeStockValues(rows: StockBalance[]): StockValueSummary {
  let valueCents = 0
  const missing = new Set<string>()
  const costed = new Set<string>()
  const negative = new Set<string>()
  for (const row of rows) {
    const key = `${row.goodsId}|${row.colorCode}|${row.warehouseId}`
    if (row.qty < 0) negative.add(key)
    if (row.qty === 0) continue
    if (row.valueCents == null) missing.add(key)
    else {
      valueCents += row.valueCents
      costed.add(key)
    }
  }
  return {
    valueCents: missing.size > 0 && costed.size === 0 ? null : valueCents,
    costMissingRows: missing.size,
    costedRows: costed.size,
    negativeRows: negative.size,
  }
}
