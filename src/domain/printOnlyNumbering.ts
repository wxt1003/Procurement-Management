type ManualKind = 'OUT' | 'RETURN'

/** Same format as buildSalesNo, with a separate, memory-only sequence for manual printing. */
export function createPrintOnlyNumbering() {
  const sequences = new Map<string, number>()
  const draftNumbers = new Map<string, string>()

  function numberFor(kind: ManualKind, date: string): string {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return ''
    const prefix = `${kind === 'RETURN' ? 'XSTHD' : 'XSCKD'}-${date.replace(/-/g, '')}-`
    const existing = draftNumbers.get(prefix)
    if (existing) return existing
    const next = (sequences.get(prefix) ?? 0) + 1
    const number = prefix + String(next).padStart(4, '0')
    sequences.set(prefix, next)
    draftNumbers.set(prefix, number)
    return number
  }

  return { numberFor, newDocument: () => draftNumbers.clear() }
}
