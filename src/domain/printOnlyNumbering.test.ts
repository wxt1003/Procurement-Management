import assert from 'node:assert/strict'
import { createPrintOnlyNumbering } from './printOnlyNumbering'

const numbering = createPrintOnlyNumbering()
assert.equal(numbering.numberFor('OUT', '2026-11-11'), 'XSCKD-20261111-0001')
assert.equal(numbering.numberFor('RETURN', '2026-11-11'), 'XSTHD-20261111-0001')
// Switching back, previewing and reprinting must preserve this document's number.
assert.equal(numbering.numberFor('OUT', '2026-11-11'), 'XSCKD-20261111-0001')
assert.equal(numbering.numberFor('OUT', '2026-11-12'), 'XSCKD-20261112-0001')
assert.equal(numbering.numberFor('OUT', ''), '')
assert.equal(numbering.numberFor('OUT', '2026-11-11'), 'XSCKD-20261111-0001')
numbering.newDocument()
assert.equal(numbering.numberFor('OUT', '2026-11-11'), 'XSCKD-20261111-0002')
assert.equal(numbering.numberFor('RETURN', '2026-11-11'), 'XSTHD-20261111-0002')
assert.equal(numbering.numberFor('OUT', '2026-11-12'), 'XSCKD-20261112-0002')
// A reopened workspace starts clean; neither the document nor counters are stored.
assert.equal(createPrintOnlyNumbering().numberFor('OUT', '2026-11-11'), 'XSCKD-20261111-0001')
for (let n = 3; n <= 10000; n++) {
  numbering.newDocument()
  assert.equal(numbering.numberFor('OUT', '2026-11-11'), `XSCKD-20261111-${String(n).padStart(4, '0')}`)
}
console.log('printOnlyNumbering: type/date sequences, stable reprints and memory-only reset passed')
