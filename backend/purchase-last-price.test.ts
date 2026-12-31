import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import packageJson from '../package.json'
import {
  createGoods,
  createPurchase,
  createPurchaseOrder,
  createSupplier,
  deleteGoods,
  getLastPurchasePrice,
  openAppDatabase,
  type AppDatabase,
} from './db'
import { startApiServer, type ApiServerHandle } from './server'

async function readJson(response: Response) {
  return await response.json() as { ok?: boolean; data?: any; error?: { code?: string; message?: string } }
}

async function main() {
  fs.mkdirSync(path.join(process.cwd(), '.tmp'), { recursive: true })
  const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-last-price-'))
  let db: AppDatabase | null = null
  let server: ApiServerHandle | null = null

  try {
    db = openAppDatabase(path.join(tempDir, 'unit.db'))
    const supA = createSupplier(db, { name: '供货商甲', type: '厂家' })
    const supB = createSupplier(db, { name: '供货商乙', type: '代理商' })

    const g1 = createGoods(db, { code: 'M-801', spec: '800*800', unit: '片', supplierId: supA.id, price: 99 })
    // 同编号不同供货商的在用档案，验证不会互相串价
    const g1OtherSupplier = createGoods(db, { code: 'M-801', spec: '800*800', unit: '片', supplierId: supB.id, price: 88 })
    const g2 = createGoods(db, { code: 'M-802', spec: '600*1200', unit: '片', supplierId: supA.id, price: 66 })

    // 1. 从未录过调货记录：必须返回 null，绝不回退到商品资料单价（99）
    assert.deepEqual(getLastPurchasePrice(db, { goodsId: g1.id, code: g1.code }), {
      price: null, date: null, recordId: null,
    })

    // 2. 只有备货采购单（order_id 非空），没有调货记录：仍返回 null
    createPurchaseOrder(db, {
      date: '2026-10-01',
      supplierId: supA.id,
      supplierName: supA.name,
      items: [{ goodsId: g1.id, code: g1.code, spec: g1.spec, unit: g1.unit, qty: 100, price: 30 }],
    })
    assert.deepEqual(getLastPurchasePrice(db, { goodsId: g1.id, code: g1.code }), {
      price: null, date: null, recordId: null,
    })

    // 3. 录多笔调货记录：按 date DESC, id DESC 取最新一笔，且忽略商品资料单价
    const p1 = createPurchase(db, {
      date: '2026-10-02', goodsId: g1.id, code: g1.code, spec: g1.spec, unit: g1.unit,
      qty: 20, supplierId: supA.id, supplierName: supA.name, price: 41.5,
    })
    const p2 = createPurchase(db, {
      date: '2026-10-05', goodsId: g1.id, code: g1.code, spec: g1.spec, unit: g1.unit,
      qty: 10, supplierId: supA.id, supplierName: supA.name, price: 43.2,
    })
    // 补录一条更早日期的记录：不影响最新日期的 43.2
    createPurchase(db, {
      date: '2026-10-03', goodsId: g1.id, code: g1.code, spec: g1.spec, unit: g1.unit,
      qty: 15, supplierId: supA.id, supplierName: supA.name, price: 39,
    })
    assert.deepEqual(getLastPurchasePrice(db, { goodsId: g1.id, code: g1.code }), {
      price: 43.2, date: '2026-10-05', recordId: p2.id,
    })

    // 同一天再录一笔：id 更大者胜出
    const p3 = createPurchase(db, {
      date: '2026-10-05', goodsId: g1.id, code: g1.code, spec: g1.spec, unit: g1.unit,
      qty: 8, supplierId: supA.id, supplierName: supA.name, price: 44.8,
    })
    assert.deepEqual(getLastPurchasePrice(db, { goodsId: g1.id, code: g1.code }), {
      price: 44.8, date: '2026-10-05', recordId: p3.id,
    })

    // 4. 退货行（qty < 0）不覆盖正向调货单价
    db.prepare(`
      INSERT INTO purchase_records (date, goods_id, code, spec, unit, qty, supplier_id, supplier_name, price, subtotal, warehouse_id)
      VALUES ('2026-10-08', ?, ?, ?, ?, -5, ?, ?, 35, -175, 1)
    `).run(g1.id, g1.code, g1.spec, g1.unit, supA.id, supA.name)
    assert.deepEqual(getLastPurchasePrice(db, { goodsId: g1.id, code: g1.code }), {
      price: 44.8, date: '2026-10-05', recordId: p3.id,
    })

    // 5. excludeId 生效（编辑记录本身时跳过自身）
    assert.deepEqual(getLastPurchasePrice(db, { goodsId: g1.id, code: g1.code, excludeId: p3.id }), {
      price: 43.2, date: '2026-10-05', recordId: p2.id,
    })
    assert.equal(p1.price, 41.5)

    // 6. 同编号不同供货商的另一条在用档案：不会串用供货商甲的 44.8，也不会用自己的档案价 88
    assert.deepEqual(getLastPurchasePrice(db, { goodsId: g1OtherSupplier.id, code: g1OtherSupplier.code }), {
      price: null, date: null, recordId: null,
    })

    // 7. 历史未挂 goods_id（goods_id = 0）的记录：仅在同供货商（或未指定供货商）时按编号回退命中
    db.prepare(`
      INSERT INTO purchase_records (date, goods_id, code, spec, unit, qty, supplier_id, supplier_name, price, subtotal, warehouse_id)
      VALUES ('2026-09-10', 0, 'm-802', '600*1200', '片', 12, ?, ?, 52.5, 630, 1)
    `).run(supA.id, supA.name)
    assert.equal(getLastPurchasePrice(db, { goodsId: g2.id, code: g2.code }).price, 52.5)

    // 原商品档案已删除后重录同编号同供货商新档案：也能从原档案已删的历史调货行找回上次单价
    const gTemp = createGoods(db, { code: 'M-900', spec: '600*600', unit: '片', supplierId: supA.id, price: 77 })
    db.prepare(`
      INSERT INTO purchase_records (date, goods_id, code, spec, unit, qty, supplier_id, supplier_name, price, subtotal, submit_status, warehouse_id)
      VALUES ('2026-09-01', ?, 'M-900', '600*600', '片', 10, ?, ?, 33.3, 333, 9, 1)
    `).run(gTemp.id, supA.id, supA.name)
    deleteGoods(db, gTemp.id)
    const gRecreated = createGoods(db, { code: 'M-900', spec: '600*600', unit: '片', supplierId: supA.id, price: 88 })
    assert.equal(getLastPurchasePrice(db, { goodsId: gRecreated.id, code: gRecreated.code }).price, 33.3)

    db.close()
    db = null

    // 8. HTTP 接口与权限验收
    server = await startApiServer({ dbPath: path.join(tempDir, 'api.db'), host: '127.0.0.1', port: 0 })
    const base = server.baseUrl
    const setup = await readJson(await fetch(`${base}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', displayName: '管理员', password: 'AdminPassword123' }),
    }))
    const generation = String((await readJson(await fetch(`${base}/api/health`))).data?.databaseGeneration ?? '')
    const headersFor = (token: string) => ({
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'X-Client-Version': packageJson.version,
      'X-Database-Generation': generation,
    })
    const admin = headersFor(String(setup.data?.token ?? ''))

    const createdUser = await readJson(await fetch(`${base}/api/users`, {
      method: 'POST', headers: admin,
      body: JSON.stringify({ username: 'clerk', displayName: '店员', password: 'ClerkPassword123' }),
    }))
    const clerkLogin = await readJson(await fetch(`${base}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'clerk', password: 'ClerkPassword123' }),
    }))
    const clerk = headersFor(String(clerkLogin.data?.token ?? ''))

    const apiGoods = (await readJson(await fetch(`${base}/api/goods`, {
      method: 'POST', headers: admin,
      body: JSON.stringify({ code: 'HTTP-01', spec: '800*800', unit: '片', supplierId: 0, price: 120 }),
    }))).data

    // 无权限应返回 403
    assert.equal((await fetch(`${base}/api/purchases/last-price?goodsId=${apiGoods.id}`, { headers: clerk })).status, 403)

    // 授予 purchase.view 后可查；暂无历史记录时返回 null（不用商品单价 120）
    await fetch(`${base}/api/users/${createdUser.data.id}/permissions`, {
      method: 'PUT', headers: admin, body: JSON.stringify({ permissions: ['purchase.view'] }),
    })
    const emptyRes = await readJson(await fetch(`${base}/api/purchases/last-price?goodsId=${apiGoods.id}`, { headers: clerk }))
    assert.equal(emptyRes.ok, true)
    assert.equal(emptyRes.data.price, null)

    // 录一笔调货单价 58.6 后接口返回 58.6
    const createdPurchase = await readJson(await fetch(`${base}/api/purchases`, {
      method: 'POST', headers: admin,
      body: JSON.stringify({
        date: '2026-10-12', goodsId: apiGoods.id, code: apiGoods.code, spec: apiGoods.spec,
        unit: apiGoods.unit, qty: 10, supplierId: 0, supplierName: '测试供货商', price: 58.6,
      }),
    }))
    assert.equal(createdPurchase.ok, true)
    const filledRes = await readJson(await fetch(`${base}/api/purchases/last-price?goodsId=${apiGoods.id}&code=${apiGoods.code}`, { headers: clerk }))
    assert.equal(filledRes.ok, true)
    assert.equal(filledRes.data.price, 58.6)
    assert.equal(filledRes.data.recordId, createdPurchase.data.id)

    console.log('✅ 调货上次录入单价查询（数据库逻辑与 HTTP 权限）通过')
  } finally {
    await server?.close()
    db?.close()
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
