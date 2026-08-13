/**
 * 在线用户跟踪测试 - 简化版
 * 假设应用已经在运行
 */

const http = require('http')

function request(options, body) {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      let data = ''
      res.on('data', (chunk) => { data += chunk })
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(data) })
        } catch (e) {
          resolve({ status: res.statusCode, data })
        }
      })
    })
    req.on('error', reject)
    if (body) req.write(JSON.stringify(body))
    req.end()
  })
}

async function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function runTests() {
  console.log('\n=== 在线用户跟踪测试 ===\n')

  try {
    // 1. 创建测试用户
    console.log('1. 创建测试用户...')
    const createUser1Result = await request({
      hostname: 'localhost',
      port: 34567,
      path: '/api/users',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    }, {
      username: 'testuser1',
      password: 'testpass123',
      displayName: '测试用户1',
      isSystemAdmin: false
    })
    console.log('   创建用户1:', createUser1Result.status === 200 ? '成功' : '失败')

    // 2. 管理员登录
    console.log('\n2. 管理员登录...')
    const adminLoginResult = await request({
      hostname: 'localhost',
      port: 34567,
      path: '/api/auth/login',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    }, {
      username: 'admin',
      password: 'admin123'
    })

    if (adminLoginResult.status !== 200 || !adminLoginResult.data.token) {
      throw new Error('管理员登录失败: ' + JSON.stringify(adminLoginResult.data))
    }
    const adminToken = adminLoginResult.data.token
    console.log('   管理员登录成功')

    // 3. 检查在线用户（应该有1个：管理员）
    console.log('\n3. 检查在线用户（应该有1个：管理员）...')
    const health1Result = await request({
      hostname: 'localhost',
      port: 34567,
      path: '/api/health',
      method: 'GET',
      headers: { 'Authorization': 'Bearer ' + adminToken }
    })
    console.log('   在线用户数:', health1Result.data.onlineUserCount)
    console.log('   在线用户:', health1Result.data.onlineUsers?.map(u => u.displayName).join(', '))

    if (health1Result.data.onlineUserCount !== 1) {
      throw new Error(`预期1个在线用户，实际${health1Result.data.onlineUserCount}个`)
    }

    // 4. 测试用户1登录
    console.log('\n4. 测试用户1登录...')
    const user1LoginResult = await request({
      hostname: 'localhost',
      port: 34567,
      path: '/api/auth/login',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    }, {
      username: 'testuser1',
      password: 'testpass123'
    })

    if (user1LoginResult.status !== 200 || !user1LoginResult.data.token) {
      throw new Error('测试用户1登录失败: ' + JSON.stringify(user1LoginResult.data))
    }
    const user1Token = user1LoginResult.data.token
    console.log('   测试用户1登录成功')

    // 5. 管理员保持活跃
    await request({
      hostname: 'localhost',
      port: 34567,
      path: '/api/health',
      method: 'GET',
      headers: { 'Authorization': 'Bearer ' + adminToken }
    })

    // 6. 检查在线用户（应该有2个）
    console.log('\n6. 检查在线用户（应该有2个：管理员和测试用户1）...')
    const health2Result = await request({
      hostname: 'localhost',
      port: 34567,
      path: '/api/health',
      method: 'GET',
      headers: { 'Authorization': 'Bearer ' + user1Token }
    })
    console.log('   在线用户数:', health2Result.data.onlineUserCount)
    console.log('   在线用户:', health2Result.data.onlineUsers?.map(u => u.displayName).join(', '))

    if (health2Result.data.onlineUserCount !== 2) {
      throw new Error(`预期2个在线用户，实际${health2Result.data.onlineUserCount}个`)
    }

    console.log('\n✅ 所有测试通过！\n')
  } catch (error) {
    console.error('\n❌ 测试失败:', error.message, '\n')
    process.exit(1)
  }
}

runTests()
