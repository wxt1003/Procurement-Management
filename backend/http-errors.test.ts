/**
 * 错误响应：状态码要能区分「你传错了」和「服务器坏了」。
 *
 * 以前 db 层的校验错误都是普通 Error，一律按 500 返回——记账页的自动保存把 5xx 当成
 * 「服务端暂时故障」反复重试，一条校验失败的流水会被无限重发。未预料的错误又把原始
 * 信息（可能带 SQL 片段、文件路径）原样回传给客户端。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import packageJson from '../package.json'
import { startApiServer, toClientError, type ApiServerHandle } from './server'
import { MAX_JSON_BODY_BYTES } from './http'

async function main() {
  // 1. 错误分类
  assert.equal(toClientError(Object.assign(new Error('x'), { statusCode: 422, code: 'VALIDATION_ERROR' }), 'r1').statusCode, 422)
  const constraint = toClientError(Object.assign(new Error('UNIQUE constraint failed: goods.code'), { code: 'SQLITE_CONSTRAINT_UNIQUE' }), 'r2')
  assert.equal(constraint.statusCode, 409)
  assert.ok(!constraint.message.includes('goods.code'), '约束冲突不能把表名列名回传给客户端')
  const money = new Error('金额格式无效'); money.name = 'MoneyValueError'
  assert.equal(toClientError(money, 'r3').statusCode, 422)
  const originalConsoleError = console.error
  console.error = () => {}
  const unknown = toClientError(new Error('SELECT * FROM secret_table'), 'abcdef123456')
  console.error = originalConsoleError
  assert.equal(unknown.statusCode, 500)
  assert.ok(!unknown.message.includes('secret_table'), '未知错误不回传原始信息')
  assert.match(unknown.message, /abcdef12/, '给出请求编号方便排查')

  // 2. HTTP 层
  fs.mkdirSync(path.join(process.cwd(), '.tmp'), { recursive: true })
  const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-http-errors-'))
  let server: ApiServerHandle | null = null
  try {
    server = await startApiServer({ dbPath: path.join(tempDir, 'api.db'), host: '127.0.0.1', port: 0 })
    const base = server.baseUrl
    const setup = await (await fetch(`${base}/api/auth/setup`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', displayName: '管理员', password: 'AdminPassword123' }),
    })).json() as any
    const generation = String(((await (await fetch(`${base}/api/health`)).json()) as any).data?.databaseGeneration ?? '')
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${setup.data.token}`,
      'X-Client-Version': packageJson.version,
      'X-Database-Generation': generation,
    }

    const badJson = await fetch(`${base}/api/goods`, { method: 'POST', headers, body: '{ not json' })
    assert.equal(badJson.status, 400)
    assert.equal(((await badJson.json()) as any).error.code, 'INVALID_JSON')

    const huge = await fetch(`${base}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'x'.repeat(MAX_JSON_BODY_BYTES + 10), password: 'y' }),
    }).catch(() => null)
    // 服务端可能在读完前就回 413 并断开；只要不是成功、不是 500 即可
    if (huge) assert.equal(huge.status, 413)

    const invalid = await fetch(`${base}/api/goods`, { method: 'POST', headers, body: JSON.stringify({ code: '' }) })
    assert.equal(invalid.status, 422, '校验失败应为 422，不是 500')
    assert.equal(((await invalid.json()) as any).error.code, 'VALIDATION_ERROR')

    const missing = await fetch(`${base}/api/quotes/99999`, { headers })
    assert.equal(missing.status, 422)

    const zeroId = await fetch(`${base}/api/goods/0`, { method: 'PUT', headers, body: '{}' })
    assert.equal(zeroId.status, 400)

    const duplicateUser = await fetch(`${base}/api/users`, {
      method: 'POST', headers, body: JSON.stringify({ username: 'admin', displayName: '重复', password: 'Password12345' }),
    })
    assert.equal(duplicateUser.status, 422)
    assert.equal(((await duplicateUser.json()) as any).error.code, 'VALIDATION_ERROR')
  } finally {
    await server?.close()
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
  console.log('✅ http error tests passed')
}

main().catch(error => {
  console.error('❌ http error tests failed:', error)
  process.exit(1)
})
