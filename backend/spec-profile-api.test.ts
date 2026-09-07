import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import packageJson from '../package.json'
import { startApiServer, type ApiServerHandle } from './server'

async function readResponse(response: Response) {
  return await response.json() as {
    ok?: boolean
    data?: any
    error?: { code?: string, message?: string }
  }
}

/** 断言失败时把后端返回的错误带出来，否则只能看到 false !== true。 */
async function readOk(response: Response, label: string) {
  const body = await readResponse(response)
  assert.equal(body.ok, true, `${label} 失败 (${response.status}): ${JSON.stringify(body.error ?? body)}`)
  return body
}

async function main() {
  const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-spec-profile-api-'))
  let server: ApiServerHandle | null = null
  try {
    server = await startApiServer({ dbPath: path.join(tempDir, 'api.db'), host: '127.0.0.1', port: 0 })

    const setup = await readResponse(await fetch(`${server.baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', displayName: 'Admin', password: 'AdminPassword123' }),
    }))
    const health = await readResponse(await fetch(`${server.baseUrl}/api/health`))
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${String(setup.data?.token ?? '')}`,
      'X-Client-Version': packageJson.version,
      'X-Database-Generation': String(health.data?.databaseGeneration ?? ''),
    }

    const empty = await readOk(await fetch(`${server.baseUrl}/api/spec-profiles`, { headers }), '空列表')
    assert.deepEqual(empty.data, [])

    const created = await readOk(await fetch(`${server.baseUrl}/api/spec-profiles`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ sizeText: '600x600', specUnit: 'mm', piecesPerBox: 4, weightPerBox: 28 }),
    }), '新增规格')
    assert.equal(created.data.sizeText, '600x600')
    assert.equal(created.data.isDefault, true)

    const second = await readOk(await fetch(`${server.baseUrl}/api/spec-profiles`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ sizeText: '600x600', specUnit: 'mm', piecesPerBox: 5, weightPerBox: 30 }),
    }), '同尺寸第二条')
    assert.equal(second.data.isDefault, false)

    // 校验失败要走统一的错误响应，而不是 500
    const invalid = await fetch(`${server.baseUrl}/api/spec-profiles`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ sizeText: '600x600', piecesPerBox: 0 }),
    })
    const invalidBody = await readResponse(invalid)
    assert.equal(invalidBody.ok, false)
    assert.match(String(invalidBody.error?.message ?? ''), /每箱片数/)

    // ── /:id/default 必须排在 /:id 之前，否则会被当成普通 id 路由 ──
    await readOk(await fetch(`${server.baseUrl}/api/spec-profiles/${second.data.id}/default`, {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    }), '设默认')
    const afterDefault = await readOk(
      await fetch(`${server.baseUrl}/api/spec-profiles?sizeText=600x600`, { headers }),
      '按尺寸筛选',
    )
    assert.equal(afterDefault.data.length, 2)
    assert.deepEqual(
      afterDefault.data.filter((p: { isDefault: boolean }) => p.isDefault).map((p: { id: number }) => p.id),
      [second.data.id],
    )

    const updated = await readOk(await fetch(`${server.baseUrl}/api/spec-profiles/${created.data.id}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ remark: '厂家标准箱', weightPerBox: 29 }),
    }), '修改规格')
    assert.equal(updated.data.remark, '厂家标准箱')
    assert.equal(updated.data.weightPerBox, 29)

    // 绑定后删除规格，编号退回「跟随默认」而不是留下悬空引用
    const goods = await readOk(await fetch(`${server.baseUrl}/api/goods`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ code: 'A-1', spec: '600x600', specUnit: 'mm', unit: '箱', price: 50, specId: created.data.id }),
    }), '建商品')
    assert.equal(goods.data.specId, created.data.id)

    const deleted = await fetch(`${server.baseUrl}/api/spec-profiles/${created.data.id}`, { method: 'DELETE', headers })
    await readOk(deleted, '删除规格')
    const goodsAfter = await readOk(await fetch(`${server.baseUrl}/api/goods?code=A-1`, { headers }), '重新读商品')
    assert.equal(goodsAfter.data[0].specId, 0)

    console.log('规格实体 API 路由与冒烟测试通过')
  } finally {
    await server?.close()
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
}

main().catch(error => {
  console.error(error)
  process.exit(1)
})
