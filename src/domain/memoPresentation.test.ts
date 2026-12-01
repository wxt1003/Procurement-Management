import assert from 'node:assert/strict'
import {
  buildMemoDueDateTime,
  buildQuickRemindPreset,
  computeMemoCounts,
  formatMemoDue,
  groupInboxMemos,
  isMemoOverdue,
  parseMemoDueParts,
  parseMemoNotificationTag,
} from './memoPresentation'
import { sanitizeDesktopNotificationPayload } from '../../electron/remoteConfigContract'
import type { TodoTask } from '../types'

const now = new Date(2026, 10, 29, 15, 30, 0) // 2026-11-29 15:30

function mkTask(patch: Partial<TodoTask>): TodoTask {
  return {
    id: 1,
    title: '测试备忘',
    description: '',
    status: 'TODO',
    priority: 'MEDIUM',
    assignee: '',
    assigneeUserId: 0,
    assigneeReadAt: '',
    createdBy: 10,
    createdByName: '张三',
    dueDate: null,
    sortOrder: 1000,
    createdAt: '2026-11-29 09:00:00',
    updatedAt: '2026-11-29 09:00:00',
    completedAt: null,
    ...patch,
  }
}

// 1. 提醒时间拆解与组装
assert.deepEqual(parseMemoDueParts('2026-12-01 09:30'), { date: '2026-12-01', time: '09:30' })
assert.deepEqual(parseMemoDueParts('2026-12-01'), { date: '2026-12-01', time: '' })
assert.equal(parseMemoDueParts(null), null)
assert.equal(buildMemoDueDateTime('2026-12-01', '14:15'), '2026-12-01 14:15')
assert.equal(buildMemoDueDateTime('2026-12-01', ''), '2026-12-01 09:00')
assert.equal(buildMemoDueDateTime('', '14:15'), null)

// 2. 快捷预设
assert.deepEqual(buildQuickRemindPreset('today', now), { date: '2026-11-29', time: '16:00' })
assert.deepEqual(buildQuickRemindPreset('tomorrow', now), { date: '2026-11-30', time: '09:00' })
assert.deepEqual(buildQuickRemindPreset('dayAfter', now), { date: '2026-12-01', time: '09:00' })

// 3. 精确到时分的到期判断与文案
assert.equal(isMemoOverdue(mkTask({ dueDate: '2026-11-29 15:30' }), now), true, '刚好到点算已到期')
assert.equal(isMemoOverdue(mkTask({ dueDate: '2026-11-29 15:31' }), now), false, '差一分钟不算到期')
assert.equal(isMemoOverdue(mkTask({ dueDate: '2026-11-29 10:00', status: 'DONE' }), now), false, '已完成不算逾期')
assert.deepEqual(formatMemoDue('2026-11-29 14:00', 'TODO', now), { text: '今天 14:00 · 已到点', tone: 'overdue' })
assert.deepEqual(formatMemoDue('2026-11-29 17:00', 'TODO', now), { text: '今天 17:00', tone: 'today' })
assert.deepEqual(formatMemoDue('2026-11-30 09:00', 'TODO', now), { text: '明天 09:00', tone: 'upcoming' })
assert.deepEqual(formatMemoDue('2026-12-01 14:30', 'TODO', now), { text: '后天 14:30', tone: 'upcoming' })
assert.deepEqual(formatMemoDue('2026-11-26 09:00', 'TODO', now), { text: '11-26 09:00 · 逾期3天', tone: 'overdue' })

// 4. 分组与角标统计（顶栏角标统计我的待处理全部未完成数，不含我发给别人的）
const list: TodoTask[] = [
  mkTask({ id: 1, title: '已到点', dueDate: '2026-11-29 14:00' }),
  mkTask({ id: 2, title: '今天稍晚', dueDate: '2026-11-29 18:00' }),
  mkTask({ id: 3, title: '后天发货', dueDate: '2026-12-01 09:00', createdBy: 20, createdByName: '李四', assigneeUserId: 10, assigneeReadAt: '' }),
  mkTask({ id: 4, title: '随时记', dueDate: null }),
  mkTask({ id: 5, title: '推给同事', dueDate: '2026-11-30 10:00', createdBy: 10, assigneeUserId: 20, assignee: '李四' }),
  mkTask({ id: 6, title: '已完成的', status: 'DONE', dueDate: '2026-11-28 09:00' }),
]

const sections = groupInboxMemos(list, 10, false, now)
assert.deepEqual(sections.map(s => [s.key, s.items.map(i => i.id)]), [
  ['overdue', [1]],
  ['today', [2]],
  ['upcoming', [3]],
  ['someday', [4]],
])

const counts = computeMemoCounts(list, 10, false, now)
assert.deepEqual(counts, {
  openCount: 4,
  unreadPushCount: 1,
  overdueCount: 1,
  todayCount: 1,
  sentPendingCount: 1,
  doneCount: 1,
})

// 5. 桌面通知点击 tag 解析与载荷清洗
assert.deepEqual(parseMemoNotificationTag('memo:42'), { tab: 'inbox', highlightId: 42 })
assert.deepEqual(parseMemoNotificationTag('memo:inbox'), { tab: 'inbox' })
assert.deepEqual(parseMemoNotificationTag('memo:sent'), { tab: 'sent' })
assert.deepEqual(parseMemoNotificationTag('memo:done'), { tab: 'done' })
assert.equal(parseMemoNotificationTag('memo:0'), null)
assert.equal(parseMemoNotificationTag('other:12'), null)
assert.equal(parseMemoNotificationTag(''), null)

assert.equal(sanitizeDesktopNotificationPayload(null), null)
assert.equal(sanitizeDesktopNotificationPayload({ title: '   ', body: '内容' }), null)
assert.deepEqual(
  sanitizeDesktopNotificationPayload({ title: ' 备忘到期提醒 ', body: ' 安排发货 ', tag: 'memo:9', urgency: 'critical' }),
  {
    title: '备忘到期提醒',
    body: '安排发货',
    tag: 'memo:9',
    flashTaskbar: true,
    silent: false,
    urgency: 'critical',
  },
)
assert.deepEqual(
  sanitizeDesktopNotificationPayload({ title: '收到备忘', body: '确认收款', flashTaskbar: false, silent: true }),
  {
    title: '收到备忘',
    body: '确认收款',
    tag: '',
    flashTaskbar: false,
    silent: true,
    urgency: 'normal',
  },
)

console.log('✅ 备忘录时间格式化、分区、角标与桌面通知测试通过')
