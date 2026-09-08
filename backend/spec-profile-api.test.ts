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
      body: JSON.stringify({
        sizeText: '600x600', specUnit: 'mm', subUnit: '片', baseUnit: '箱', subPerBase: 4, weightPerBase: 28,
      }),
    }), '新增规格')
    assert.equal(created.data.sizeText, '600x600')
    assert.equal(created.data.isDefault, true)

    const second = await readOk(await fetch(`${server.baseUrl}/api/spec-profiles`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        sizeText: '600x600', specUnit: 'mm', subUnit: '片', baseUnit: '箱', subPerBase: 5, weightPerBase: 30,
      }),
    }), '同尺寸第二条')
    assert.equal(second.data.isDefault, false)

    // 校验失败要走统一的错误响应，而不是 500
    const invalid = await fetch(`${server.baseUrl}/api/spec-profiles`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ sizeText: '600x600', subUnit: '片', baseUnit: '箱', subPerBase: 0 }),
    })
    const invalidBody = await readResponse(invalid)
    assert.equal(invalidBody.ok, false)
    assert.match(String(invalidBody.error?.message ?? ''), /换算倍数/)

    // 单位对是规则的一部分，缺一个就不该落库
    const missingUnit = await readResponse(await fetch(`${server.baseUrl}/api/spec-profiles`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ sizeText: '600x600', baseUnit: '箱', subPerBase: 4 }),
    }))
    assert.equal(missingUnit.ok, false)
    assert.match(String(missingUnit.error?.message ?? ''), /录入单位/)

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
      body: JSON.stringify({ remark: '厂家标准箱', weightPerBase: 29 }),
    }), '修改规格')
    assert.equal(updated.data.remark, '厂家标准箱')
    assert.equal(updated.data.weightPerBase, 29)
    // 没传的字段保持原样，单位对不会被清空
    assert.equal(updated.data.subUnit, '片')
    assert.equal(updated.data.baseUnit, '箱')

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

    // ── 改名 / 合并：两条新路由都排在 /:id 之前，否则 'rename' 会被当成 id ──
    const typo = await readOk(await fetch(`${server.baseUrl}/api/goods`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ code: 'TYPO-1', spec: '3000x600', specUnit: 'mm', unit: '片', price: 10 }),
    }), '建录错尺寸的商品')
    assert.equal(typo.data.spec, '3000x600')

    const preview = await readOk(await fetch(
      `${server.baseUrl}/api/spec-profiles/rename-preview?from=3000x600&to=300x600`,
      { headers },
    ), '改名预览')
    assert.equal(preview.data.goodsCount, 1)
    assert.equal(preview.data.targetGoodsCount, 0)
    // 预览只读：算完之后商品没变
    const stillTypo = await readOk(await fetch(`${server.baseUrl}/api/goods?code=TYPO-1`, { headers }), '预览后重读')
    assert.equal(stillTypo.data[0].spec, '3000x600')

    await readOk(await fetch(`${server.baseUrl}/api/spec-profiles/rename`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ fromSizeText: '3000x600', toSizeText: '300x600' }),
    }), '改名')
    const fixed = await readOk(await fetch(`${server.baseUrl}/api/goods?code=TYPO-1`, { headers }), '改名后重读')
    assert.equal(fixed.data[0].spec, '300x600')
    // 字典里的错文本一并清掉，不然它会一直出现在规格下拉里
    const specs = await readOk(await fetch(`${server.baseUrl}/api/goods-specs`, { headers }), '读规格字典')
    assert.equal(specs.data.includes('3000x600'), false)
    assert.equal(specs.data.includes('300x600'), true)

    // 校验失败走统一错误响应，不是 500
    const badRename = await readResponse(await fetch(`${server.baseUrl}/api/spec-profiles/rename`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ fromSizeText: '300x600', toSizeText: '300x600' }),
    }))
    assert.equal(badRename.ok, false)
    assert.match(String(badRename.error?.message ?? ''), /相同/)

    // ── 防误操作的闸门在后端：绕过 UI 直接打接口也要被拦住 ──
    for (let i = 0; i < 11; i++) {
      await readOk(await fetch(`${server.baseUrl}/api/goods`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ code: `BULK-${i}`, spec: '111x111', unit: '片', price: 1 }),
      }), `批量建商品 ${i}`)
    }

    const bulkPreview = await readOk(await fetch(
      `${server.baseUrl}/api/spec-profiles/rename-preview?from=111x111&to=110x110`,
      { headers },
    ), '大范围改名预览')
    assert.equal(bulkPreview.data.goodsCount, 11)
    assert.equal(bulkPreview.data.requiresSecurityCode, true)
    assert.equal(bulkPreview.data.securityCodeSet, false)

    const noCode = await readResponse(await fetch(`${server.baseUrl}/api/spec-profiles/rename`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ fromSizeText: '111x111', toSizeText: '110x110' }),
    }))
    assert.equal(noCode.ok, false)
    assert.match(String(noCode.error?.message ?? ''), /尚未设置系统安全码/)

    await readOk(await fetch(`${server.baseUrl}/api/attendance/salary/password`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ password: 'code-123456' }),
    }), '设置系统安全码')

    const wrongCode = await readResponse(await fetch(`${server.baseUrl}/api/spec-profiles/rename`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ fromSizeText: '111x111', toSizeText: '110x110', securityCode: 'nope' }),
    }))
    assert.equal(wrongCode.ok, false)
    assert.match(String(wrongCode.error?.message ?? ''), /系统安全码不正确/)
    // 被拦住时数据一点没动
    const untouched = await readOk(await fetch(`${server.baseUrl}/api/goods?code=BULK-0`, { headers }), '拦截后重读')
    assert.equal(untouched.data[0].spec, '111x111')

    await readOk(await fetch(`${server.baseUrl}/api/spec-profiles/rename`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ fromSizeText: '111x111', toSizeText: '110x110', securityCode: 'code-123456' }),
    }), '带安全码改名')
    const bulkFixed = await readOk(await fetch(`${server.baseUrl}/api/goods?code=BULK-0`, { headers }), '改名后重读')
    assert.equal(bulkFixed.data[0].spec, '110x110')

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
