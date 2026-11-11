import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { readPrintOnlyInfoFile, savePrintOnlyInfoFile } from '../../electron/printOnlyInfoFile'

const testRoot = path.resolve('.tmp')
fs.mkdirSync(testRoot, { recursive: true })
const directory = fs.mkdtempSync(path.join(testRoot, 'print-only-info-'))
try {
  const empty = readPrintOnlyInfoFile(directory)
  assert.equal(empty.configPath, path.join(directory, 'print-only-info.txt'))
  assert.deepEqual(empty.info, { company: '', contact: '', companyAddress: '' })
  assert.equal(fs.existsSync(empty.configPath), false) // Reading never creates files.

  const info = { company: ' 渝北建材门店 ', contact: '023-12345678', companyAddress: '重庆市渝北区一号' }
  const saved = savePrintOnlyInfoFile(directory, { ...info, customer: '不能保存的客户', orderNo: 'XSCKD-PRIVATE', items: [{ code: 'PRIVATE' }] })
  const text = fs.readFileSync(saved.configPath, 'utf8')
  assert.deepEqual(JSON.parse(text), { ...info, company: info.company.trim() })
  assert.equal(text.includes('PRIVATE'), false)
  assert.equal(text.includes('不能保存的客户'), false)
  // A new read restores from disk, independently of the renderer's memory.
  assert.deepEqual(readPrintOnlyInfoFile(directory).info, saved.info)
  assert.deepEqual(fs.readdirSync(directory), ['print-only-info.txt'])

  assert.throws(() => savePrintOnlyInfoFile(directory, { company: 123 }), /格式不正确/)
  assert.equal(fs.readFileSync(saved.configPath, 'utf8'), text)
  savePrintOnlyInfoFile(directory, { company: '更新抬头', contact: '', companyAddress: '' })
  assert.equal(readPrintOnlyInfoFile(directory).info.company, '更新抬头')

  // Hand-edited UTF-8 text with a BOM is accepted; bad JSON is reported without overwriting it.
  fs.writeFileSync(saved.configPath, '\uFEFF' + JSON.stringify({ company: '手动编辑的抬头' }), 'utf8')
  assert.deepEqual(readPrintOnlyInfoFile(directory).info, { company: '手动编辑的抬头', contact: '', companyAddress: '' })
  fs.writeFileSync(saved.configPath, 'broken text', 'utf8')
  assert.throws(() => readPrintOnlyInfoFile(directory), /无法读取打印信息文件/)
  assert.equal(fs.readFileSync(saved.configPath, 'utf8'), 'broken text')

  // A failed write must leave the existing file untouched.
  fs.mkdirSync(`${saved.configPath}.${process.pid}.tmp`)
  assert.throws(() => savePrintOnlyInfoFile(directory, info), /无法保存打印信息文件/)
  assert.equal(fs.readFileSync(saved.configPath, 'utf8'), 'broken text')
  console.log('printOnlyInfoFile: UTF-8 persistence, whitelist, reload and failure preservation passed')
} finally {
  fs.rmSync(directory, { recursive: true, force: true })
}
