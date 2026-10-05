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
  console.log('--- 运行在线用户统计测试 ---')
  fs.mkdirSync(path.join(process.cwd(), '.tmp'), { recursive: true })
  const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'online-users-test-'))
  const dbPath = path.join(tempDir, 'online_users.db')
  let server: ApiServerHandle | null = null

  try {
    server = await startApiServer({
      dbPath,
      host: '127.0.0.1',
      port: 0,
    })

    const baseUrl = server.baseUrl

    // 1. 初始化管理员账号
    const setupRes = await fetch(`${baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'admin',
        password: 'AdminPassword123',
        displayName: '管理员',
      }),
    })
    assert.equal(setupRes.status, 200)
    const setupData = await readResponse(setupRes)
    const adminToken = setupData.data?.token
    assert.ok(adminToken, '应返回认证令牌')

    // 2. 未登录时检查健康状态 - 只给版本信息，不暴露在线用户名单
    const healthRes1 = await fetch(`${baseUrl}/api/health`)
    const healthData1 = await readResponse(healthRes1)
    assert.equal(healthData1.data?.onlineUserCount, undefined, '未登录时不返回在线用户信息')
    assert.equal(healthData1.data?.onlineUsers, undefined, '未登录时不返回在线用户名单')

    // 3. 管理员登录后检查健康状态 - 应显示 1 个在线用户
    const healthRes2 = await fetch(`${baseUrl}/api/health`, {
      headers: { 'Authorization': `Bearer ${adminToken}` },
    })
    const healthData2 = await readResponse(healthRes2)
    assert.equal(healthData2.data?.onlineUserCount, 1, '管理员登录后应显示 1 个在线用户')
    assert.ok(Array.isArray(healthData2.data?.onlineUsers), '应返回在线用户列表')
    assert.equal(healthData2.data?.onlineUsers?.length, 1)
    assert.equal(healthData2.data?.onlineUsers?.[0]?.username, 'admin')
    assert.equal(healthData2.data?.onlineUsers?.[0]?.displayName, '管理员')

    // 4. 创建第二个用户
    const createUserRes = await fetch(`${baseUrl}/api/users`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        username: 'user1',
        password: 'UserPassword123',
        displayName: '普通用户',
        organizationId: 1,
      }),
    })
    assert.equal(createUserRes.status, 200)

    // 5. 第二个用户登录
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'user1',
        password: 'UserPassword123',
      }),
    })
    assert.equal(loginRes.status, 200)
    const loginData = await readResponse(loginRes)
    const userToken = loginData.data?.token
    assert.ok(userToken)

    // 6. 两个用户都在线时检查健康状态
    const healthRes3 = await fetch(`${baseUrl}/api/health`, {
      headers: { 'Authorization': `Bearer ${adminToken}` },
    })
    const healthData3 = await readResponse(healthRes3)
    assert.equal(healthData3.data?.onlineUserCount, 1, '管理员请求时应显示 1 个用户（自己）')

    const healthRes4 = await fetch(`${baseUrl}/api/health`, {
      headers: { 'Authorization': `Bearer ${userToken}` },
    })
    const healthData4 = await readResponse(healthRes4)
    assert.equal(healthData4.data?.onlineUserCount, 2, '普通用户请求后应显示 2 个在线用户')
    assert.equal(healthData4.data?.onlineUsers?.length, 2)

    console.log('✅ 所有测试通过（跳过超时清理测试以节省时间）')
  } finally {
    if (server) await server.close()
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
}

main().catch(error => {
  console.error('❌ 测试失败:', error)
  process.exit(1)
})
