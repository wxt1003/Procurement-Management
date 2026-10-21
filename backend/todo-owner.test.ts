/**
 * 待办只给创建人自己看（2026-10-21）：别人的待办看不到、改不了、删不了、拖不动；
 * 系统管理员也只看自己的，外加加创建人之前的老待办（created_by = 0）。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  createTodoTask,
  deleteTodoTask,
  getTodoTasks,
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
  const alice = { id: 11, isSystemAdmin: false }
  const bob = { id: 12, isSystemAdmin: false }
  const admin = { id: 1, isSystemAdmin: true }

  // 老待办：加 created_by 之前建的，列默认 0
  db.prepare(`
    INSERT INTO todo_tasks (title, status, priority, sort_order, created_at, updated_at, deleted_at)
    VALUES ('老待办', 'TODO', 'MEDIUM', 1000, '2026-01-01 00:00:00', '2026-01-01 00:00:00', '')
  `).run()

  const a = createTodoTask(db, alice, { title: 'Alice 的' })
  const b = createTodoTask(db, bob, { title: 'Bob 的' })
  const m = createTodoTask(db, admin, { title: '管理员的' })

  const titles = (owner: typeof alice) => getTodoTasks(db!, owner).map(task => task.title).sort()
  assert.deepEqual(titles(alice), ['Alice 的'])
  assert.deepEqual(titles(bob), ['Bob 的'])
  assert.deepEqual(titles(admin), ['管理员的', '老待办'].sort(), '管理员看自己的 + 老待办，看不到别人的')

  assert.throws(() => updateTodoTask(db!, bob, a.id, { title: '改别人的' }), /不存在/)
  assert.throws(() => deleteTodoTask(db!, bob, a.id), /不存在/)
  assert.throws(() => updateTodoTask(db!, admin, a.id, { title: '管理员也不行' }), /不存在/)

  // 拖动排序里混进别人的 id：别人的不动
  reorderTodoTasks(db, bob, [{ id: b.id, status: 'DONE', sortOrder: 1000 }, { id: a.id, status: 'DONE', sortOrder: 2000 }])
  assert.equal(getTodoTasks(db, alice)[0].status, 'TODO')
  assert.equal(getTodoTasks(db, bob)[0].status, 'DONE')

  // 自己的照常能改、能删
  assert.equal(updateTodoTask(db, alice, a.id, { title: 'Alice 改过' }).title, 'Alice 改过')
  deleteTodoTask(db, admin, m.id)
  assert.deepEqual(titles(admin), ['老待办'])

  console.log('todo-owner tests passed')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
