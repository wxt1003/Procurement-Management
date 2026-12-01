/**
 * 备忘录权限与推送语义测试：
 * · 个人备忘只给创建人自己看（系统管理员看自己的 + created_by = 0 的老数据）；
 * · 推送给指定负责人后：创建人 + 负责人可见，无关第三人（含管理员）不可见；
 * · 负责人仅可标已读、勾选完成/恢复，不能修改原文/提醒时间/转派或删除；
 * · 创建人可全字段编辑、转派（重置未读）、删除；
 * · 提醒时间支持精确到时分（YYYY-MM-DD HH:mm）与历史纯日期（YYYY-MM-DD）；
 * · 不能推送给停用账号或跨门店普通操作员。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  createTodoTask,
  deleteTodoTask,
  getTodoAssignees,
  getTodoTasks,
  markAllTodoTasksRead,
  markTodoTaskRead,
  openAppDatabase,
  reorderTodoTasks,
  updateTodoTask,
  type AppDatabase,
} from './db'

fs.mkdirSync(path.join(process.cwd(), '.tmp'), { recursive: true })
const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-todo-owner-'))
let db: AppDatabase | null = null
try {
  db = openAppDatabase(path.join(tempDir, 'todo.db'))
  const now = '2026-11-29 10:00:00'
  db.prepare(`
    INSERT OR IGNORE INTO organizations (id, name, created_at, updated_at)
    VALUES (1, '总店', ?, ?), (2, '分店', ?, ?)
  `).run(now, now, now, now)
  db.prepare(`
    INSERT INTO users (id, username, display_name, password_hash, organization_id, is_active, is_system_admin, created_at, updated_at)
    VALUES
      (1, 'admin', '管理员', 'x', 1, 1, 1, ?, ?),
      (11, 'alice', '张三', 'x', 1, 1, 0, ?, ?),
      (12, 'bob', '李四', 'x', 1, 1, 0, ?, ?),
      (13, 'charlie', '王五', 'x', 1, 1, 0, ?, ?),
      (14, 'disabled_u', '离职员工', 'x', 1, 0, 0, ?, ?),
      (15, 'other_store', '分店店员', 'x', 2, 1, 0, ?, ?)
  `).run(now, now, now, now, now, now, now, now, now, now, now, now)

  const admin = { id: 1, isSystemAdmin: true, organizationId: 1 }
  const alice = { id: 11, isSystemAdmin: false, organizationId: 1 }
  const bob = { id: 12, isSystemAdmin: false, organizationId: 1 }
  const charlie = { id: 13, isSystemAdmin: false, organizationId: 1 }

  // 1. 可选负责人列表：只含当前门店活跃操作员 + 管理员，不含停用账号与其他门店操作员
  const store1Assignees = getTodoAssignees(db, 1).map(u => u.id)
  assert.deepEqual(store1Assignees, [1, 11, 12, 13])

  // 2. 老待办（created_by = 0）只给管理员看，个人备忘完全隔离
  db.prepare(`
    INSERT INTO todo_tasks (title, status, priority, sort_order, created_at, updated_at, deleted_at)
    VALUES ('老待办', 'TODO', 'MEDIUM', 1000, '2026-01-01 00:00:00', '2026-01-01 00:00:00', '')
  `).run()

  const a = createTodoTask(db, alice, { title: 'Alice 的私密备忘', dueDate: '2026-12-01 09:30' }, 1)
  assert.equal(a.dueDate, '2026-12-01 09:30', '支持精确到时分的提醒时间')
  assert.equal(a.assigneeUserId, 0)
  const b = createTodoTask(db, bob, { title: 'Bob 的', dueDate: '2026-12-02' }, 1)
  assert.equal(b.dueDate, '2026-12-02', '兼容历史纯日期')
  const m = createTodoTask(db, admin, { title: '管理员的' }, 1)

  const titles = (owner: typeof alice) => getTodoTasks(db!, owner).map(task => task.title).sort()
  assert.deepEqual(titles(alice), ['Alice 的私密备忘'])
  assert.deepEqual(titles(bob), ['Bob 的'])
  assert.deepEqual(titles(admin), ['管理员的', '老待办'].sort(), '管理员看自己的 + 老待办，看不到别人的私密备忘')

  assert.throws(() => updateTodoTask(db!, bob, a.id, { title: '改别人的' }), /不存在/)
  assert.throws(() => deleteTodoTask(db!, bob, a.id), /不存在/)
  assert.throws(() => updateTodoTask(db!, admin, a.id, { title: '管理员也不行' }), /不存在/)

  // 3. 推送给同门店负责人：创建人与负责人可见，第三人（含管理员）不可见
  const pushed = createTodoTask(db, alice, {
    title: '后天安排万科工地发货',
    dueDate: '2026-12-01T14:15',
    assigneeUserId: bob.id,
    priority: 'HIGH',
  }, 1)
  assert.equal(pushed.dueDate, '2026-12-01 14:15', 'ISO T 分隔规范化为空格 HH:mm')
  assert.equal(pushed.assigneeUserId, bob.id)
  assert.equal(pushed.assignee, '李四')
  assert.equal(pushed.createdByName, '张三')
  assert.equal(pushed.assigneeReadAt, '', '新建推送默认为未读')

  assert.ok(titles(bob).includes('后天安排万科工地发货'), '负责人可见被推送备忘')
  assert.ok(titles(alice).includes('后天安排万科工地发货'), '创建人可见发出的备忘')
  assert.equal(titles(charlie).includes('后天安排万科工地发货'), false, '无关第三人不可见')
  assert.equal(titles(admin).includes('后天安排万科工地发货'), false, '管理员也不可见他人之间的推送')

  // 4. 负责人权限：可标已读、可完成/恢复，不能改内容、转派或删除
  const readOne = markTodoTaskRead(db, bob, pushed.id)
  assert.ok(readOne.assigneeReadAt, '负责人标已读应写入时间')
  assert.throws(() => updateTodoTask(db!, bob, pushed.id, { title: '篡改标题' }, 1), /仅创建人/)
  assert.throws(() => updateTodoTask(db!, bob, pushed.id, { dueDate: '2026-12-05 09:00' }, 1), /仅创建人/)
  assert.throws(() => updateTodoTask(db!, bob, pushed.id, { assigneeUserId: charlie.id }, 1), /仅创建人/)
  assert.throws(() => deleteTodoTask(db!, bob, pushed.id), /仅创建人/)

  const completedByBob = updateTodoTask(db, bob, pushed.id, { status: 'DONE' }, 1)
  assert.equal(completedByBob.status, 'DONE')
  assert.ok(completedByBob.completedAt)
  const reopenedByBob = updateTodoTask(db, bob, pushed.id, { status: 'TODO' }, 1)
  assert.equal(reopenedByBob.status, 'TODO')
  assert.equal(reopenedByBob.completedAt, null)

  // 5. 创建人转派新负责人会重置未读；批量已读只更新当前负责人的未读
  const reassigned = updateTodoTask(db, alice, pushed.id, { assigneeUserId: charlie.id }, 1)
  assert.equal(reassigned.assigneeUserId, charlie.id)
  assert.equal(reassigned.assignee, '王五')
  assert.equal(reassigned.assigneeReadAt, '', '转派后未读状态重置')
  assert.equal(titles(bob).includes('后天安排万科工地发货'), false, '原负责人不再看到已转派备忘')
  assert.ok(titles(charlie).includes('后天安排万科工地发货'), '新负责人可见')
  const batchRead = markAllTodoTasksRead(db, charlie)
  assert.equal(batchRead.updated, 1)

  // 6. 推给自己自动归一为个人备忘；不能推给停用账号或跨门店普通员工；非法时分被拦截
  const selfMemo = createTodoTask(db, alice, { title: '给自己', assigneeUserId: alice.id }, 1)
  assert.equal(selfMemo.assigneeUserId, 0)
  assert.throws(() => createTodoTask(db!, alice, { title: '推给离职', assigneeUserId: 14 }, 1), /不存在或已停用/)
  assert.throws(() => createTodoTask(db!, alice, { title: '跨店推送', assigneeUserId: 15 }, 1), /其他门店/)
  assert.throws(() => createTodoTask(db!, alice, { title: '非法时间', dueDate: '2026-12-01 25:99' }, 1), /提醒时间无效/)

  // 7. 拖动排序只影响自己创建的备忘
  reorderTodoTasks(db, bob, [{ id: b.id, status: 'DONE', sortOrder: 1000 }, { id: a.id, status: 'DONE', sortOrder: 2000 }])
  assert.equal(getTodoTasks(db, alice).find(t => t.id === a.id)?.status, 'TODO')
  assert.equal(getTodoTasks(db, bob).find(t => t.id === b.id)?.status, 'DONE')

  // 8. 自己的照常能改、能删
  assert.equal(updateTodoTask(db, alice, a.id, { title: 'Alice 改过' }, 1).title, 'Alice 改过')
  deleteTodoTask(db, admin, m.id)
  assert.deepEqual(titles(admin), ['老待办'])

  console.log('todo-owner tests passed')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
