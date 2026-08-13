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
  console.log('--- 在线用户统计快速验证 ---\n')
  const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'online-users-quick-'))
  const dbPath = path.join(tempDir, 'test.db')
  let server: ApiServerHandle | null = null

  try {
    server = await startApiServer({
      dbPath,
      host: '127.0.0.1',
      port: 0,
    })

    const baseUrl = server.baseUrl
    console.log(`✓ 服务器启动: ${baseUrl}\n`)

    // 初始化管理员
    console.log('1. 创建管理员账号...')
    const setupRes = await fetch(`${baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'admin',
        password: 'admin123',
        displayName: '管理员',
      }),
    })
    const setupData = await readResponse(setupRes)
    const adminToken = setupData.data?.token
    console.log('   ✓ 管理员创建成功\n')

    // 未登录检查
    console.log('2. 检查未登录状态...')
    const health1 = await fetch(`${baseUrl}/api/health`)
    const data1 = await readResponse(health1)
    console.log(`   在线用户数: ${data1.data?.onlineUserCount ?? 0}`)
    console.log(`   在线用户列表: ${JSON.stringify(data1.data?.onlineUsers ?? [])}`)
    assert.equal(data1.data?.onlineUserCount, 0, '未登录时应显示 0 个在线用户')
    console.log('   ✓ 未登录状态正确\n')

    // 管理员登录后检查
    console.log('3. 管理员登录后检查...')
    const health2 = await fetch(`${baseUrl}/api/health`, {
      headers: { 'Authorization': `Bearer ${adminToken}` },
    })
    const data2 = await readResponse(health2)
    console.log(`   在线用户数: ${data2.data?.onlineUserCount ?? 0}`)
    console.log(`   在线用户列表: ${JSON.stringify(data2.data?.onlineUsers ?? [], null, 2)}`)
    assert.equal(data2.data?.onlineUserCount, 1, '管理员登录后应显示 1 个在线用户')
    assert.equal(data2.data?.onlineUsers?.[0]?.username, 'admin')
    assert.equal(data2.data?.onlineUsers?.[0]?.displayName, '管理员')
    console.log('   ✓ 管理员在线状态正确\n')

    // 创建第二个用户
    console.log('4. 创建第二个用户...')
    const createUserRes = await fetch(`${baseUrl}/api/users`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        username: 'user1',
        password: 'user1234',
        displayName: '张三',
        organizationId: 1,
      }),
    })
    const createUserData = await readResponse(createUserRes)
    console.log('   创建用户响应:', JSON.stringify(createUserData, null, 2))
    console.log('   ✓ 用户创建成功\n')

    // 第二个用户登录
    console.log('5. 第二个用户登录...')
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'user1',
        password: 'user1234',
      }),
    })
    const loginData = await readResponse(loginRes)
    console.log('   登录响应:', JSON.stringify(loginData, null, 2))
    const userToken = loginData.data?.token
    console.log(`   ✓ 登录成功，token: ${userToken?.substring(0, 20)}...\n`)

    // 两个用户都在线
    console.log('6. 检查两个用户都在线的状态...')
    // 先让管理员也发一个请求保持活跃
    const healthAdmin = await fetch(`${baseUrl}/api/health`, {
      headers: { 'Authorization': `Bearer ${adminToken}` },
    })
    const dataAdmin = await readResponse(healthAdmin)
    console.log(`   [管理员请求] 在线用户数: ${dataAdmin.data?.onlineUserCount ?? 0}`)
    console.log(`   [管理员请求] 在线用户列表: ${JSON.stringify(dataAdmin.data?.onlineUsers ?? [])}`)

    // 然后用普通用户检查
    const health3 = await fetch(`${baseUrl}/api/health`, {
      headers: { 'Authorization': `Bearer ${userToken}` },
    })
    const data3 = await readResponse(health3)
    console.log(`   在线用户数: ${data3.data?.onlineUserCount ?? 0}`)
    console.log(`   在线用户列表: ${JSON.stringify(data3.data?.onlineUsers ?? [], null, 2)}`)
    assert.equal(data3.data?.onlineUserCount, 2, '两个用户登录后应显示 2 个在线用户')
    assert.equal(data3.data?.onlineUsers?.length, 2)

    const usernames = data3.data?.onlineUsers?.map((u: any) => u.username).sort()
    assert.deepEqual(usernames, ['admin', 'user1'])
    console.log('   ✓ 两个用户在线状态正确\n')

    console.log('✅ 所有验证通过！在线用户统计功能正常工作。')
  } finally {
    if (server) await server.close()
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
}

main().catch(error => {
  console.error('\n❌ 测试失败:', error)
  process.exit(1)
})
