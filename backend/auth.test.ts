import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  hashPassword,
  verifyPassword,
  validatePassword,
  generateToken,
  hashToken,
} from './auth'
import {
  openAppDatabase,
  countUsers,
  setupInitialAdmin,
  createUser,
  getUserById,
  setUserStatus,
  setUserPassword,
  createUserSession,
  findValidSessionByTokenHash,
  revokeSession,
} from './db'

async function main() {
  console.log('--- 运行 Auth 基础算法与 DB 单元测试 ---')

  // 1. 测试密码 Hash & 校验
  const pwd = 'AdminPassword123'
  const hash1 = hashPassword(pwd)
  const hash2 = hashPassword(pwd)

  assert.ok(hash1.startsWith('scrypt$'), 'Hash 应为 scrypt 格式')
  assert.notEqual(hash1, hash2, '两次生成的 Salt 应该不同')
  assert.equal(verifyPassword(pwd, hash1), true, '正确密码应该通过校验')
  assert.equal(verifyPassword('WrongPassword', hash1), false, '错误密码应该校验失败')

  // 篡改 Hash 应该失败
  const tamperedHash = hash1.slice(0, -5) + 'XXXXX'
  assert.equal(verifyPassword(pwd, tamperedHash), false, '篡改 Hash 字符串应校验失败')

  // 2. 密码强度校验规则
  assert.equal(validatePassword('1234567').valid, false, '小于 8 位应不通过')
  assert.equal(validatePassword('        ').valid, false, '全空格应不通过')
  assert.equal(validatePassword('12345678').valid, true, '8 位以上应通过')

  // 3. Token 生成 & SHA256
  const token = generateToken()
  assert.equal(token.length, 64, 'Token 应为 64 位 Hex 字符')
  const tokenHash = hashToken(token)
  assert.equal(tokenHash.length, 64, 'SHA256 应为 64 位 Hex 字符')

  // 4. 数据库测试
  const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-auth-test-'))
  const dbPath = path.join(tempDir, 'auth_test.db')

  try {
    const db = openAppDatabase(dbPath)

    // 初始用户数量应为 0
    assert.equal(countUsers(db), 0, '新数据库初始用户数应为 0')

    // 首次初始化管理员
    const admin = setupInitialAdmin(db, {
      username: 'admin',
      displayName: '系统管理员',
      organizationName: '总部',
    }, hashPassword('AdminPassword123'))

    assert.equal(admin.username, 'admin')
    assert.equal(admin.displayName, '系统管理员')
    assert.equal(admin.isSystemAdmin, true)
    assert.equal(admin.organizationName, '总部')
    assert.equal(countUsers(db), 1)

    // 二次初始化应触发 409
    assert.throws(() => {
      setupInitialAdmin(db, { username: 'admin2', displayName: '管理员2' }, hashPassword('12345678'))
    }, (err: any) => err.statusCode === 409, '二次初始化应被拒绝')

    // 创建普通用户
    const user1 = createUser(db, {
      username: 'user1',
      displayName: '普通用户1',
      isSystemAdmin: false,
    }, hashPassword('User1Password'))

    assert.equal(user1.username, 'user1')
    assert.equal(user1.isSystemAdmin, false)
    assert.equal(countUsers(db), 2)

    // 用户名不区分大小写且不能重复
    assert.throws(() => {
      createUser(db, { username: 'USER1', displayName: '重复用户' }, hashPassword('12345678'))
    }, /用户名已存在/)

    // 创建 Session & 检索
    const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString()
    const session = createUserSession(db, user1.id, tokenHash, expiresAt, 'TestAgent', '127.0.0.1')
    assert.ok(session.id > 0)

    const validSession = findValidSessionByTokenHash(db, tokenHash)
    assert.ok(validSession)
    assert.equal(validSession?.user.username, 'user1')

    // 撤销 Session
    revokeSession(db, tokenHash)
    assert.equal(findValidSessionByTokenHash(db, tokenHash), null, '撤销后 Session 应无效')

    // 禁用用户与安全检查
    assert.throws(() => {
      setUserStatus(db, admin.id, false, admin.id)
    }, /不能禁用自己/, '管理员不能禁用自己')

    // 创建第二个管理员并测试禁用唯一管理员防护
    const admin2 = createUser(db, {
      username: 'admin2',
      displayName: '管理员2',
      isSystemAdmin: true,
    }, hashPassword('Admin2Password'))

    // 此时有两个管理员，admin 可以禁用 admin2
    setUserStatus(db, admin2.id, false, admin.id)
    assert.equal(getUserById(db, admin2.id)?.isActive, false)

    // 重置密码撤销 Session 测试
    const token2 = generateToken()
    const tokenHash2 = hashToken(token2)
    createUserSession(db, user1.id, tokenHash2, expiresAt)
    assert.ok(findValidSessionByTokenHash(db, tokenHash2))

    setUserPassword(db, user1.id, hashPassword('NewPassword888'))
    assert.equal(findValidSessionByTokenHash(db, tokenHash2), null, '重置密码后 Session 应全撤销')

    db.close()
    console.log('✅ Auth 基础算法与 DB 单元测试全数通过！')
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
}

main().catch(err => {
  console.error('❌ Auth 单元测试失败:', err)
  process.exit(1)
})
