/**
 * 库位「按编号排序」（设置 › 系统字段管理 › 库位管理）。
 *
 * 1. TMP 排第一（临时库位，最常选；不分大小写）；
 * 2. 「字母 + 数字」的（A1、B12，也认 A-01、a 3）按字母分组，组内按数字大小排：
 *    A0、A1 … A9、A10、A11、B1 …——按数值比，A10 在 A9 后面，不会挤到 A1 后面；
 * 3. 其他写法（二楼东、门口）放最后，按名称排。
 */
const collator = new Intl.Collator('zh-CN', { numeric: true })

type SortKey = [group: number, letters: string, num: number]

function sortKey(name: string): SortKey {
  const clean = name.trim()
  if (clean.toUpperCase() === 'TMP') return [0, '', 0]
  const match = /^([A-Za-z]+)\s*-?\s*(\d+)$/.exec(clean)
  if (match) return [1, match[1].toUpperCase(), Number(match[2])]
  return [2, '', 0]
}

export function compareStorageLocations(a: string, b: string): number {
  const ka = sortKey(a)
  const kb = sortKey(b)
  return ka[0] - kb[0]
    || (ka[1] < kb[1] ? -1 : ka[1] > kb[1] ? 1 : 0)
    || ka[2] - kb[2]
    || collator.compare(a, b)
}

/** 返回排好的新数组，不改入参 */
export function sortStorageLocations(names: readonly string[]): string[] {
  return [...names].sort(compareStorageLocations)
}
