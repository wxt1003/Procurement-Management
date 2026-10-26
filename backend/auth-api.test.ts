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

    // 7b. 普通用户改自己的个人信息（左下角「个人信息」）：只认显示名称、头像
    const staffJson = { 'Content-Type': 'application/json', Authorization: `Bearer ${staffToken}` }
    const putProfile = (body: Record<string, unknown>) => fetch(`${baseUrl}/api/auth/profile`, {
      method: 'PUT', headers: staffJson, body: JSON.stringify(body),
    })
    const avatar = 'data:image/jpeg;base64,AAAA'
    const profileRes = await putProfile({ displayName: '  小王  ', avatar, isSystemAdmin: true, organizationId: 999 })
    assert.equal(profileRes.status, 200)
    const profile = (await readResponse(profileRes)).data
    assert.equal(profile.displayName, '小王', '显示名称去掉首尾空格')
    assert.equal(profile.avatar, avatar)
    assert.equal(profile.isSystemAdmin, false, '自己改资料不能顺手把自己设成管理员')
    assert.equal(profile.organizationId, staffUser.organizationId, '也不能换门店')
    assert.equal((await putProfile({ displayName: '   ' })).status, 422, '显示名称不能为空')
    assert.equal((await putProfile({ displayName: '小王', avatar: 'javascript:alert(1)' })).status, 422, '头像只收图片')
    assert.equal((await putProfile({ displayName: '小王', avatar: `data:image/png;base64,${'A'.repeat(200_001)}` })).status, 422, '头像太大')
    assert.equal(((await readResponse(await putProfile({ displayName: '小王', avatar: '' }))).data).avatar, '', '空串 = 移除头像')

    // 改密码：原密码错了拒绝；对了就改，新密码能登录，旧密码不能
    const putPassword = (body: Record<string, unknown>) => fetch(`${baseUrl}/api/auth/password`, {
      method: 'PUT', headers: staffJson, body: JSON.stringify(body),
    })
    const wrongOld = await putPassword({ oldPassword: 'Wrong', newPassword: 'NewStaffPass456' })
    assert.equal(wrongOld.status, 422, '原密码填错是参数错误，不是登录失效（401 会被前端踢回登录页）')
    assert.equal((await readResponse(wrongOld)).error?.code, 'INVALID_CREDENTIALS')
    assert.equal((await fetch(`${baseUrl}/api/goods`, { headers: { Authorization: `Bearer ${staffToken}` } })).status, 200,
      '填错原密码不影响当前登录')
    assert.equal((await putPassword({ oldPassword: 'StaffPassword123', newPassword: 'short' })).status, 422)
    assert.equal((await putPassword({ oldPassword: 'StaffPassword123', newPassword: 'NewStaffPass456' })).status, 200)
    const login = (password: string) => fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'staff1', password }),
    })
    assert.equal((await login('StaffPassword123')).status, 401, '旧密码不能再登录')
    assert.equal((await login('NewStaffPass456')).status, 200, '新密码能登录')
    assert.equal((await fetch(`${baseUrl}/api/goods`, { headers: { Authorization: `Bearer ${staffToken}` } })).status, 401,
      '改完密码，这个账号原来的登录全部失效（前端随后跳回登录页）')
    const relogin = await readResponse(await login('NewStaffPass456'))
    const staffToken2 = relogin.data?.token
    assert.equal((await fetch(`${baseUrl}/api/goods`, { headers: { Authorization: `Bearer ${staffToken2}` } })).status, 200)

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

    // 禁用后普通用户原有 Token 访问业务接口应失败（用改密码后重新登录拿到的令牌，旧的那个已经失效了）
    const disabledAccessRes = await fetch(`${baseUrl}/api/goods`, {
      headers: { Authorization: `Bearer ${staffToken2}` },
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
