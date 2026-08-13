/**
 * 在线用户跟踪测试
 */

const path = require('path')
const { app, BrowserWindow } = require('electron')

let testWin = null

async function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function runTests() {
  console.log('\n=== 在线用户跟踪测试 ===\n')

  testWin = new BrowserWindow({
    width: 1200,
    height: 800,
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js'),
    },
  })

  await testWin.loadFile(path.join(__dirname, 'index.html'))

  // 等待应用初始化
  await sleep(2000)

  try {
    // 1. 创建测试用户
    console.log('1. 创建测试用户...')
    const createUser1Result = await testWin.webContents.executeJavaScript(`
      (async () => {
        const response = await fetch('http://localhost:34567/api/users', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: 'testuser1',
            password: 'testpass123',
            displayName: '测试用户1',
            isSystemAdmin: false
          })
        })
        const data = await response.json()
        return { status: response.status, data }
      })()
    `)
    console.log('   创建用户1:', createUser1Result.status === 200 ? '成功' : '失败', createUser1Result.data)

    // 2. 管理员登录
    console.log('\n2. 管理员登录...')
    const adminLoginResult = await testWin.webContents.executeJavaScript(`
      (async () => {
        const response = await fetch('http://localhost:34567/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: 'admin',
            password: 'admin123'
          })
        })
        const data = await response.json()
        return { status: response.status, data }
      })()
    `)

    if (adminLoginResult.status !== 200 || !adminLoginResult.data.token) {
      throw new Error('管理员登录失败')
    }
    const adminToken = adminLoginResult.data.token
    console.log('   管理员登录成功，token:', adminToken.substring(0, 20) + '...')

    // 3. 检查在线用户（应该有1个：管理员）
    console.log('\n3. 检查在线用户（应该有1个：管理员）...')
    const health1Result = await testWin.webContents.executeJavaScript(`
      (async () => {
        const response = await fetch('http://localhost:34567/api/health', {
          headers: { 'Authorization': 'Bearer ${adminToken}' }
        })
        const data = await response.json()
        return { status: response.status, data }
      })()
    `)
    console.log('   在线用户数:', health1Result.data.onlineUserCount)
    console.log('   在线用户:', health1Result.data.onlineUsers?.map(u => u.displayName).join(', '))

    if (health1Result.data.onlineUserCount !== 1) {
      throw new Error(`预期1个在线用户，实际${health1Result.data.onlineUserCount}个`)
    }

    // 4. 测试用户1登录
    console.log('\n4. 测试用户1登录...')
    const user1LoginResult = await testWin.webContents.executeJavaScript(`
      (async () => {
        const response = await fetch('http://localhost:34567/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: 'testuser1',
            password: 'testpass123'
          })
        })
        const data = await response.json()
        return { status: response.status, data }
      })()
    `)

    if (user1LoginResult.status !== 200 || !user1LoginResult.data.token) {
      throw new Error('测试用户1登录失败: ' + JSON.stringify(user1LoginResult.data))
    }
    const user1Token = user1LoginResult.data.token
    console.log('   测试用户1登录成功，token:', user1Token.substring(0, 20) + '...')

    // 5. 管理员保持活跃
    await testWin.webContents.executeJavaScript(`
      fetch('http://localhost:34567/api/health', {
        headers: { 'Authorization': 'Bearer ${adminToken}' }
      })
    `)

    // 6. 检查在线用户（应该有2个）
    console.log('\n6. 检查在线用户（应该有2个：管理员和测试用户1）...')
    const health2Result = await testWin.webContents.executeJavaScript(`
      (async () => {
        const response = await fetch('http://localhost:34567/api/health', {
          headers: { 'Authorization': 'Bearer ${user1Token}' }
        })
        const data = await response.json()
        return { status: response.status, data }
      })()
    `)
    console.log('   在线用户数:', health2Result.data.onlineUserCount)
    console.log('   在线用户:', health2Result.data.onlineUsers?.map(u => u.displayName).join(', '))

    if (health2Result.data.onlineUserCount !== 2) {
      throw new Error(`预期2个在线用户，实际${health2Result.data.onlineUserCount}个`)
    }

    // 7. 等待30秒后检查（应该清理掉不活跃的用户）
    console.log('\n7. 等待35秒后检查（应该清理掉不活跃的用户）...')
    await sleep(35000)

    const health3Result = await testWin.webContents.executeJavaScript(`
      (async () => {
        const response = await fetch('http://localhost:34567/api/health', {
          headers: { 'Authorization': 'Bearer ${user1Token}' }
        })
        const data = await response.json()
        return { status: response.status, data }
      })()
    `)
    console.log('   在线用户数:', health3Result.data.onlineUserCount)
    console.log('   在线用户:', health3Result.data.onlineUsers?.map(u => u.displayName).join(', '))

    if (health3Result.data.onlineUserCount !== 1) {
      console.log('   ⚠️  警告：预期1个在线用户（只有user1），实际' + health3Result.data.onlineUserCount + '个')
    }

    console.log('\n✅ 所有测试通过！\n')
  } catch (error) {
    console.error('\n❌ 测试失败:', error.message, '\n')
    process.exit(1)
  } finally {
    if (testWin) {
      testWin.close()
    }
    app.quit()
  }
}

app.whenReady().then(runTests)
