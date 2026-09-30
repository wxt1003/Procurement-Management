/**
 * M5 单据打印：打印设置的读写口径 + 打印要用到的数据。
 *
 * · 没存过 / 存坏了都有默认值，打印不会因为设置而失败
 * · 非法值被纠正（纸张、联数只认列举值，最少行数夹在 0~30）
 * · 部分保存只改传了的字段，其余沿用当前值——不是回到默认值
 * · 销售单详情带出商品绑定的规格 id，打印的「折合」和库存台账同一口径
 * · HTTP 路由可读可写
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import packageJson from '../package.json'
import {
  DEFAULT_DOC_PRINT_SETTINGS,
  createDebtCustomer,
  createDebtLedger,
  createGoods,
  createSalesOrder,
  getDefaultWarehouseId,
  getDocPrintSettings,
  getSalesOrder,
  openAppDatabase,
  postStockMovement,
  setDocPrintSettings,
  type AppDatabase,
} from './db'
import { startApiServer, type ApiServerHandle } from './server'

const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-doc-print-'))
let db: AppDatabase | null = null
let server: ApiServerHandle | null = null

async function main() {
  try {
    console.log('--- M5 单据打印测试 ---')
    db = openAppDatabase(path.join(tempDir, 'doc-print.db'))
    const database = db

    /* ── 1. 默认值、纠正、部分保存 ─────────────────────────────── */
    assert.deepEqual(getDocPrintSettings(database), DEFAULT_DOC_PRINT_SETTINGS, '没存过就是默认值')

    const fixed = setDocPrintSettings(database, { paper: 'B5', minRows: 99, copies: 7, showAmountInWords: 'yes' })
    assert.equal(fixed.paper, 'A4', '不认识的纸张回到默认')
    assert.equal(fixed.minRows, 30, '最少行数上限 30')
    assert.equal(fixed.copies, 2, '联数只认 1~3')
    assert.equal(fixed.showAmountInWords, true, '不是布尔值就沿用')
    assert.equal(setDocPrintSettings(database, { minRows: -3 }).minRows, 0, '最少行数下限 0')

    const saved = setDocPrintSettings(database, { paper: 'A5', copies: 3, salesNotes: '只有一条' })
    assert.equal(saved.paper, 'A5')
    assert.equal(saved.copies, 3)
    const partial = setDocPrintSettings(database, { showAmountInWords: false })
    assert.equal(partial.paper, 'A5', '部分保存不动别的字段')
    assert.equal(partial.copies, 3)
    assert.equal(partial.salesNotes, '只有一条')
    assert.equal(partial.showAmountInWords, false)

    // 存坏了的 JSON 也能读出来
    database.prepare("UPDATE app_settings SET value = '{broken' WHERE key = 'doc_print_settings'").run()
    assert.deepEqual(getDocPrintSettings(database), DEFAULT_DOC_PRINT_SETTINGS, '存坏了按默认值打印')

    /* ── 2. 销售单详情带出规格 id（折合用） ─────────────────────── */
    const warehouseId = getDefaultWarehouseId(database)
    const tile = createGoods(database, { code: '84301', brand: '路易多拉', spec: '400*800', unit: '片', price: 4.6 })
    database.prepare('UPDATE goods SET spec_id = 7 WHERE id = ?').run(tile.id)
    postStockMovement(database, {
      date: '2026-09-20', type: 'PURCHASE_IN', goodsId: tile.id, colorCode: '2605', qty: 100, costCents: 400, warehouseId,
      sourceType: 'inbound_item', sourceLineId: 1,
    })
    const customer = createDebtCustomer(database, { name: '唐老师', type: 'INDIVIDUAL' })
    const ledger = createDebtLedger(database, { customerId: customer.id, address: '城东工地 3 号楼' })
    const order = createSalesOrder(database, {
      date: '2026-09-30', ledgerId: ledger.id, items: [{ goodsId: tile.id, colorCode: '2605', qty: 10, priceCents: 500 }],
    })
    assert.equal(getSalesOrder(database, order.id).items?.[0].specId, 7)
    database.close()
    db = null

    /* ── 3. HTTP 路由 ─────────────────────────────────────────── */
    server = await startApiServer({ dbPath: path.join(tempDir, 'doc-print.db'), host: '127.0.0.1', port: 0 })
    const base = server.baseUrl
    const setup = await (await fetch(`${base}/api/auth/setup`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', displayName: '系统管理员', password: 'AdminPassword123' }),
    })).json() as { data?: { token?: string } }
    const health = await (await fetch(`${base}/api/health`)).json() as { data?: { databaseGeneration?: string } }
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${String(setup.data?.token ?? '')}`,
      'X-Client-Version': packageJson.version,
      'X-Database-Generation': String(health.data?.databaseGeneration ?? ''),
    }
    const read = await (await fetch(`${base}/api/settings/doc-print`, { headers })).json() as { ok: boolean; data: { paper: string } }
    assert.equal(read.ok, true)
    assert.equal(read.data.paper, 'A4', '上面存坏的 JSON 读出来是默认值')
    const put = await (await fetch(`${base}/api/settings/doc-print`, {
      method: 'PUT', headers, body: JSON.stringify({ paper: 'A4_LANDSCAPE', minRows: 8 }),
    })).json() as { ok: boolean; data: { paper: string; minRows: number } }
    assert.equal(put.ok, true)
    assert.equal(put.data.paper, 'A4_LANDSCAPE')
    assert.equal(put.data.minRows, 8)

    console.log('M5 单据打印测试通过')
  } finally {
    db?.close()
    await server?.close()
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
}

void main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
