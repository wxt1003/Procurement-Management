import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  createTodoTask,
  createUser,
  deleteTodoTask,
  getTodoAssignees,
  getUserById,
  getUserPushConfig,
  normalizePushPlusChannel,
  normalizePushPlusToken,
  openAppDatabase,
  setUserPushConfig,
  setupInitialAdmin,
  updateTodoTask,
} from './db'
import { hashPassword } from './auth'
import {
  PUSHPLUS_SEND_URL,
  effectiveDueMinuteOf,
  formatAssignedMemoPush,
  formatDueMemoPush,
  isDueForWeChatPush,
  notifyAssignedMemo,
  scanAndPushDueMemosForStore,
  sendPushPlusMessage,
  type DueRetryEntry,
  type FetchLike,
} from './pushplus'

const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-pushplus-'))
const db = openAppDatabase(path.join(tempDir, 'test.db'))

async function main() {
  try {
  // 1. Token / Channel 规范化与校验
  assert.equal(normalizePushPlusToken('  abc123  '), 'abc123')
  assert.equal(normalizePushPlusToken(''), '')
  assert.throws(() => normalizePushPlusToken('bad token with space'), /空格/)
  assert.equal(normalizePushPlusChannel(''), 'clawbot')
  assert.equal(normalizePushPlusChannel(' ClawBot '), 'clawbot')
  assert.equal(normalizePushPlusChannel('wechat'), 'wechat')
  assert.throws(() => normalizePushPlusChannel('bad channel!'), /仅支持/)

  // 2. 到期时间窗口判断
  const now = new Date(2026, 10, 30, 14, 30, 0) // 2026-11-30 14:30
  assert.equal(effectiveDueMinuteOf('2026-11-30 14:30'), '2026-11-30 14:30')
  assert.equal(effectiveDueMinuteOf('2026-11-30'), '2026-11-30 09:00')
  assert.equal(isDueForWeChatPush('2026-11-30 14:30', now), true, '刚好到点应触发')
  assert.equal(isDueForWeChatPush('2026-11-30 14:31', now), false, '差一分钟不触发')
  assert.equal(isDueForWeChatPush('2026-11-30 10:00', now), true, '当天几小时内错过重启应补推')
  assert.equal(isDueForWeChatPush('2026-10-01 09:00', now), false, '超过 24 小时的陈旧逾期不刷屏')

  // 3. sendPushPlusMessage 请求载荷与错误处理（Mock fetch，不触发外网请求）
  const sentRequests: Array<{ url: string; body: Record<string, unknown> }> = []
  const okFetch: FetchLike = async (url, init) => {
    sentRequests.push({ url, body: JSON.parse(String(init?.body ?? '{}')) })
    return { ok: true, status: 200, text: async () => JSON.stringify({ code: 200, data: 'msg-001', msg: 'Success' }) }
  }
  const resOk = await sendPushPlusMessage(
    { token: 'tok_demo', channel: 'clawbot' },
    { title: '测试标题', content: '测试内容' },
    okFetch,
  )
  assert.deepEqual(resOk, { ok: true, messageId: 'msg-001' })
  assert.equal(sentRequests.length, 1)
  assert.equal(sentRequests[0].url, PUSHPLUS_SEND_URL)
  assert.deepEqual(sentRequests[0].body, {
    token: 'tok_demo',
    channel: 'clawbot',
    title: '测试标题',
    content: '测试内容',
    template: 'txt',
  })

  const failFetch: FetchLike = async () => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ code: 900, msg: '无效的用户token' }),
  })
  const resFail = await sendPushPlusMessage({ token: 'bad_tok', channel: 'clawbot' }, { title: 't', content: 'c' }, failFetch)
  assert.equal(resFail.ok, false)
  assert.match(resFail.error || '', /无效的用户token/)

  // 4. 账号配置读写与安全隔离（Token 不泄漏到 User 与 /api/todos/assignees）
  const admin = setupInitialAdmin(db, { username: 'admin', displayName: '店长', organizationName: '渝北店' }, hashPassword('AdminPass123'))
  const clerk = createUser(db, { username: 'clerk', displayName: '小王', organizationId: admin.organizationId }, hashPassword('ClerkPass123'))

  assert.deepEqual(getUserPushConfig(db, clerk.id), { token: '', channel: 'clawbot', enabled: true })
  assert.equal(getUserById(db, clerk.id)?.pushplusConfigured, false)

  const savedCfg = setUserPushConfig(db, clerk.id, { token: 'token_clerk_123', channel: 'clawbot', enabled: true })
  assert.deepEqual(savedCfg, { token: 'token_clerk_123', channel: 'clawbot', enabled: true })
  assert.equal(getUserById(db, clerk.id)?.pushplusConfigured, true)
  // User 对象和 assignees 都不应包含明文 token
  assert.equal('pushplusToken' in (getUserById(db, clerk.id) as unknown as Record<string, unknown>), false)
  assert.equal(JSON.stringify(getTodoAssignees(db, admin.organizationId)).includes('token_clerk_123'), false)

  // 5. 同事推送备忘立即触发微信提醒（启用时发送、暂停/未配置时跳过）
  sentRequests.length = 0
  const assignedTask = createTodoTask(db, admin, {
    title: '给万科客户安排发货',
    description: '带两箱补砖',
    priority: 'HIGH',
    dueDate: '2026-11-30 14:30',
    assigneeUserId: clerk.id,
  }, admin.organizationId)

  const assignRes = await notifyAssignedMemo(db, assignedTask, '渝北店', okFetch)
  assert.equal(assignRes.result?.ok, true)
  assert.equal(sentRequests.length, 1)
  assert.equal(sentRequests[0].body.token, 'token_clerk_123')
  assert.match(String(sentRequests[0].body.title), /店长/)
  assert.match(String(sentRequests[0].body.content), /给万科客户安排发货/)
  assert.match(String(sentRequests[0].body.content), /渝北店/)

  // 暂停推送时跳过
  setUserPushConfig(db, clerk.id, { enabled: false })
  assert.equal(getUserById(db, clerk.id)?.pushplusConfigured, false)
  const pausedRes = await notifyAssignedMemo(db, assignedTask, '渝北店', okFetch)
  assert.equal(pausedRes.skipped, true)
  assert.equal(sentRequests.length, 1)
  // 恢复开启
  setUserPushConfig(db, clerk.id, { enabled: true })

  // 6. 后端到期定时巡检：个人备忘推创建人，推送备忘推负责人；推过一次不重复；改时间会重推；失败有冷却不丢标
  setUserPushConfig(db, admin.id, { token: 'token_admin_999', channel: 'wechat', enabled: true })
  const personalDue = createTodoTask(db, admin, { title: '核对对账单', dueDate: '2026-11-30 14:00' }, admin.organizationId)
  const futureTask = createTodoTask(db, admin, { title: '明天收款', dueDate: '2026-12-01 09:00' }, admin.organizationId)
  const staleTask = createTodoTask(db, admin, { title: '上月陈旧备忘', dueDate: '2026-10-15 09:00' }, admin.organizationId)
  const deletedTask = createTodoTask(db, admin, { title: '已删备忘', dueDate: '2026-11-30 14:10' }, admin.organizationId)
  deleteTodoTask(db, admin, deletedTask.id)
  const doneTask = createTodoTask(db, admin, { title: '已完成备忘', status: 'DONE', dueDate: '2026-11-30 14:10' }, admin.organizationId)
  assert.ok(futureTask.id && staleTask.id && doneTask.id)

  // 先测一次网络失败：不标记 due_pushed_for，且进入冷却期
  const retryMap = new Map<string, DueRetryEntry>()
  const firstFail = await scanAndPushDueMemosForStore(db, db, 'store-1', '渝北店', now, retryMap, failFetch)
  assert.equal(firstFail.sent, 0)
  assert.equal(firstFail.failed, 2) // assignedTask (给 clerk) + personalDue (给 admin)
  const inCooldown = await scanAndPushDueMemosForStore(db, db, 'store-1', '渝北店', new Date(now.getTime() + 60_000), retryMap, okFetch)
  assert.equal(inCooldown.sent, 0, '5 分钟冷却期内不重复打扰接口')

  // 冷却过后成功推送
  sentRequests.length = 0
  const afterCooldown = new Date(now.getTime() + 6 * 60_000)
  const scanOk = await scanAndPushDueMemosForStore(db, db, 'store-1', '渝北店', afterCooldown, retryMap, okFetch)
  assert.equal(scanOk.sent, 2)
  assert.equal(sentRequests.length, 2)
  const tokensSent = sentRequests.map(r => r.body.token).sort()
  assert.deepEqual(tokensSent, ['token_admin_999', 'token_clerk_123'])
  const adminReq = sentRequests.find(r => r.body.token === 'token_admin_999')!
  assert.equal(adminReq.body.channel, 'wechat')
  assert.match(String(adminReq.body.content), /核对对账单/)

  // 再扫一次：两条都已记 due_pushed_for，不会重复发
  sentRequests.length = 0
  const scanAgain = await scanAndPushDueMemosForStore(db, db, 'store-1', '渝北店', afterCooldown, retryMap, okFetch)
  assert.equal(scanAgain.sent, 0)
  assert.equal(sentRequests.length, 0)

  // 修改个人备忘的新提醒时间到 14:35 → 到 14:36 时会自动重推
  updateTodoTask(db, admin, personalDue.id, { dueDate: '2026-11-30 14:35' }, admin.organizationId)
  const scanAfterEdit = await scanAndPushDueMemosForStore(db, db, 'store-1', '渝北店', new Date(2026, 10, 30, 14, 36, 0), retryMap, okFetch)
  assert.equal(scanAfterEdit.sent, 1)
  assert.equal(sentRequests[0].body.token, 'token_admin_999')

  // 纯格式化函数抽查
  const assignMsg = formatAssignedMemoPush(assignedTask, '渝北店')
  assert.equal(assignMsg.template, 'txt')
  const dueMsg = formatDueMemoPush({
    id: assignedTask.id,
    title: assignedTask.title,
    description: assignedTask.description,
    priority: 'HIGH',
    dueDate: '2026-11-30 14:30',
    createdBy: admin.id,
    createdByName: '店长',
    assigneeUserId: clerk.id,
    assigneeName: '小王',
  }, '渝北店')
  assert.match(dueMsg.title, /备忘到期提醒（来自 店长）/)

  console.log('✅ PushPlus 微信备忘推送与到期巡检测试通过')
  } finally {
    db.close()
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
}

main().catch(error => {
  console.error(error)
  process.exit(1)
})
