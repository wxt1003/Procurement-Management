import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { startApiServer, type ApiServerHandle } from './server'

async function readResponse(response: Response) {
  return (await response.json()) as {
    ok?: boolean
    data?: any
    error?: { code?: string; message?: string; details?: unknown }
  }
}

async function main() {
  console.log('--- 运行 Auth API 集成测试 ---')
  const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-auth-api-test-'))
  const dbPath = path.join(tempDir, 'api_auth.db')
  let server: ApiServerHandle | null = null

  try {
    server = await startApiServer({
      dbPath,
      host: '127.0.0.1',
      port: 0,
    })

    const baseUrl = server.baseUrl

    // 1. 公开接口检查
    const healthRes = await fetch(`${baseUrl}/api/health`)
    const healthData = await readResponse(healthRes)
    assert.equal(healthRes.status, 200)
    assert.equal(healthData.ok, true)

    const statusRes = await fetch(`${baseUrl}/api/auth/status`)
    const statusData = await readResponse(statusRes)
    assert.equal(statusRes.status, 200)
    assert.equal(statusData.data?.setupRequired, true, '新库应提示需要初始化')

    // 2. 未登录访问保护业务接口应返回 401
    const protectedRes = await fetch(`${baseUrl}/api/goods`)
    assert.equal(protectedRes.status, 401)
    const protectedData = await readResponse(protectedRes)
    assert.equal(protectedData.error?.code, 'AUTH_REQUIRED')

    // 3. 首次初始化 Admin
    const setupRes = await fetch(`${baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'admin',
        displayName: '超级管理员',
        password: 'AdminPassword123',
        organizationName: '总部',
      }),
    })
    const setupData = await readResponse(setupRes)
    assert.equal(setupRes.status, 200)
    assert.equal(setupData.ok, true)
    assert.equal(setupData.data?.user?.username, 'admin')
    const adminToken = setupData.data?.token
    assert.ok(adminToken, '初始化成功应返回 Token')

    // 4. 重复初始化应触发 409
    const repeatSetupRes = await fetch(`${baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'admin2',
        displayName: '管理员2',
        password: 'AdminPassword123',
      }),
    })
    assert.equal(repeatSetupRes.status, 409)
    const repeatSetupData = await readResponse(repeatSetupRes)
    assert.equal(repeatSetupData.error?.code, 'SETUP_NOT_ALLOWED')

    // 5. 登录测试
    // 错误密码
    const wrongLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'WrongPassword' }),
    })
    assert.equal(wrongLoginRes.status, 401)

    // 正确登录
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'AdminPassword123' }),
    })
    assert.equal(loginRes.status, 200)
    const loginData = await readResponse(loginRes)
    assert.equal(loginData.ok, true)

    // 6. 带 Token 访问业务接口
    const authedGoodsRes = await fetch(`${baseUrl}/api/goods`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
    assert.equal(authedGoodsRes.status, 200)

    // 7. 管理员创建普通用户
    const createUserRes = await fetch(`${baseUrl}/api/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        username: 'staff1',
        displayName: '员工一号',
        password: 'StaffPassword123',
        isSystemAdmin: false,
      }),
    })
    assert.equal(createUserRes.status, 200)
    const createUserData = await readResponse(createUserRes)
    const staffUser = createUserData.data
    assert.equal(staffUser.username, 'staff1')

    // 普通用户登录
    const staffLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'staff1', password: 'StaffPassword123' }),
    })
    assert.equal(staffLoginRes.status, 200)
    const staffLoginData = await readResponse(staffLoginRes)
    const staffToken = staffLoginData.data?.token

    // 普通用户访问 /api/users 应被拒绝 (403 FORBIDDEN)
    const forbiddenUsersRes = await fetch(`${baseUrl}/api/users`, {
      headers: { Authorization: `Bearer ${staffToken}` },
    })
    assert.equal(forbiddenUsersRes.status, 403)
    const forbiddenData = await readResponse(forbiddenUsersRes)
    assert.equal(forbiddenData.error?.code, 'FORBIDDEN')

    // 普通用户访问业务接口成功
    const staffGoodsRes = await fetch(`${baseUrl}/api/goods`, {
      headers: { Authorization: `Bearer ${staffToken}` },
    })
    assert.equal(staffGoodsRes.status, 200)

    // 8. 管理员禁用普通用户
    const disableUserRes = await fetch(`${baseUrl}/api/users/${staffUser.id}/status`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ isActive: false }),
    })
    assert.equal(disableUserRes.status, 200)

    // 禁用后普通用户原有 Token 访问业务接口应失败
    const disabledAccessRes = await fetch(`${baseUrl}/api/goods`, {
      headers: { Authorization: `Bearer ${staffToken}` },
    })
    assert.equal(disabledAccessRes.status, 401) // Token session has been revoked

    // 9. Logout 退出登录
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    })
    assert.equal(logoutRes.status, 200)

    const postLogoutRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
    assert.equal(postLogoutRes.status, 401)

    console.log('✅ Auth API 集成测试全数通过！')
  } finally {
    if (server) await server.close()
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
}

main().catch(err => {
  console.error('❌ Auth API 集成测试失败:', err)
  process.exit(1)
})
