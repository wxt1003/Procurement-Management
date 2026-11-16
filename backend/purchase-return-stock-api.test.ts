import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import packageJson from '../package.json'
import { startApiServer, type ApiServerHandle } from './server'
import { createGoods, getDefaultWarehouseId, postStockMovement, setStockNegativePolicy } from './db'

async function main() {
  const root = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'purchase-return-stock-api-'))
  const file = path.join(root, 'procurement.db')
  let server: ApiServerHandle | undefined
  let seed: Database.Database | undefined
  try {
    server = await startApiServer({ dbPath: file, host: '127.0.0.1', port: 0 })
    const setup = await fetch(server.baseUrl + '/api/auth/setup', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', displayName: '管理员', password: 'AdminPassword123' }),
    }).then(response => response.json()) as any
    seed = new Database(file)
    const goods = createGoods(seed, { code: 'RETURN-API', spec: '600*600', unit: '片', price: 8 })
    const warehouseId = getDefaultWarehouseId(seed)
    postStockMovement(seed, { date: '2026-11-16', type: 'MANUAL_ADJUST', goodsId: goods.id, qty: 5, warehouseId })
    const health = await fetch(server.baseUrl + '/api/health').then(response => response.json()) as any
    const headers = {
      'Content-Type': 'application/json', Authorization: 'Bearer ' + setup.data.token,
      'X-Client-Version': packageJson.version, 'X-Database-Generation': health.data.databaseGeneration,
    }
    const input = { date: '2026-11-16', goodsId: goods.id, code: goods.code, spec: goods.spec, unit: goods.unit, supplierName: '供货商', qty: -6, price: 8, warehouseId }
    const create = (extra = {}) => fetch(server!.baseUrl + '/api/purchases', { method: 'POST', headers, body: JSON.stringify({ ...input, ...extra }) })
    const count = () => (seed!.prepare('SELECT COUNT(*) AS n FROM purchase_records').get() as { n: number }).n

    setStockNegativePolicy(seed, 'FORBID')
    const blocked = await create({ confirmStockShortage: true })
    assert.equal(blocked.status, 422)
    assert.equal((await blocked.json() as any).error.code, 'PURCHASE_RETURN_STOCK_INSUFFICIENT')
    assert.equal(count(), 0)

    setStockNegativePolicy(seed, 'WARN')
    const warning = await create()
    assert.equal(warning.status, 409)
    const body = await warning.json() as any
    assert.equal(body.error.code, 'PURCHASE_RETURN_STOCK_CONFIRM_REQUIRED')
    assert.equal(body.error.details.availableQty, 5)
    assert.equal(body.error.details.returnQty, 6)
    assert.equal(count(), 0)
    const accepted = await create({ confirmStockShortage: true })
    assert.equal(accepted.status, 200)
    assert.equal((await accepted.json() as any).data.qty, -6)
    assert.equal(count(), 1)
    assert.equal((seed.prepare('SELECT SUM(qty) AS n FROM stock_balances WHERE goods_id = ?').get(goods.id) as { n: number }).n, 5)
    console.log('✅ 调货退货 HTTP 接口：库存不足错误码、确认重试及事务零写入通过')
  } finally { seed?.close(); await server?.close(); fs.rmSync(root, { recursive: true, force: true }) }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
