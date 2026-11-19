import assert from 'node:assert/strict'
import {
  buildPinnedLocations,
  filterLocations,
  gridColumnsFor,
  groupLocations,
  highlightLocationParts,
  moveNavIndex,
  pinyinInitials,
  resolveExactLocation,
  stripLeadingZeros,
  type NavSection,
} from './locationPicker'

/* ── 1. 去前导零 & 拼音首字母 ── */
assert.equal(stripLeadingZeros('A03'), 'A3')
assert.equal(stripLeadingZeros('01'), '1')
assert.equal(stripLeadingZeros('A10'), 'A10')
assert.equal(stripLeadingZeros('A0'), 'A0')
assert.equal(stripLeadingZeros('1区03'), '1区3')
assert.equal(pinyinInitials('东区-03'), 'DQ03')
assert.equal(pinyinInitials('南门2'), 'NM2')

/* ── 2. 模糊筛选与排序优先级 ── */
const sample = ['A-01', 'A-03', 'A-13', 'B-03', '东区-01', '东区-03', '西区-02', '展厅']
assert.deepEqual(filterLocations(sample, 'a03'), ['A-03'], '忽略大小写与横线精确命中')
assert.deepEqual(filterLocations(sample, 'a3'), ['A-03', 'A-13'], '去前导零精确匹配优先于子序列')
assert.deepEqual(filterLocations(sample, '03'), ['A-03', 'B-03', '东区-03'], '按尾号搜索命中所有区')
assert.deepEqual(filterLocations(sample, 'dq3'), ['东区-03'], '拼音首字母 + 去前导零命中中文库位')
assert.deepEqual(filterLocations(sample, 'zt'), ['展厅'], '纯中文库位支持拼音首字母')
assert.deepEqual(filterLocations(sample, '   '), sample, '空查询返回全部并保持原序')

/* ── 3. 失焦精确对齐 ── */
assert.equal(resolveExactLocation(sample, 'a-03'), 'A-03')
assert.equal(resolveExactLocation(sample, 'a03'), 'A-03')
assert.equal(resolveExactLocation(sample, 'a3'), 'A-03', '唯一去前导零命中自动对齐')
assert.equal(resolveExactLocation(sample, 'a'), null, '不唯一或只是前缀时不盲猜')
assert.equal(resolveExactLocation(['A-03', 'A-3'], 'a3'), 'A-3', '归一化精确命中优先')
assert.equal(resolveExactLocation(['A-03', 'A-003'], 'a3'), null, '去零后撞上多个时不盲猜')

/* ── 4. 命中高亮 ── */
assert.deepEqual(highlightLocationParts('A-03', '03'), { before: 'A-', hit: '03', after: '' })
assert.deepEqual(highlightLocationParts('东区-03', 'dq'), { before: '东区-03', hit: '', after: '' })

/* ── 5. 自动按前缀分组 ── */
const small = ['A-01', 'A-02', 'B-01', 'B-02']
assert.deepEqual(groupLocations(small), [{ title: '', items: small }], '少于 12 个直接平铺不分组')

const dashed = [
  'A-01', 'A-02', 'A-03', 'A-04',
  'B-01', 'B-02', 'B-03', 'B-04',
  'C-01', 'C-02', 'C-03', '临时位',
]
assert.deepEqual(
  groupLocations(dashed).map(g => [g.title, g.items.length]),
  [['A', 4], ['B', 4], ['C', 3], ['其他', 1]],
  '带横线前缀自动分组，孤立项归入其他',
)

const cnZones = [
  '东区1', '东区2', '东区3', '东区4',
  '西区1', '西区2', '西区3', '西区4',
  '南区1', '南区2', '南区3', '南区4',
]
assert.deepEqual(
  groupLocations(cnZones).map(g => g.title),
  ['东区', '西区', '南区'],
  '中文分区关键字自动分组',
)

const cnShort = [
  '东1', '东2', '东3', '东4',
  '西1', '西2', '西3', '西4',
  '南1', '南2', '南3', '南4',
]
assert.deepEqual(
  groupLocations(cnShort).map(g => g.title),
  ['东', '西', '南'],
  '短中文前缀 + 数字自动分组',
)

const unstructured = Array.from({ length: 14 }, (_, i) => `${101 + i}`)
assert.deepEqual(groupLocations(unstructured), [{ title: '', items: unstructured }], '纯数字无前缀时不硬拆分组')

/* ── 6. 智能置顶 ── */
const pinned = buildPinnedLocations(
  ['A-01', 'A-02', 'B-01', 'C-01'],
  [
    { name: 'A-01', tag: '同款' },
    { name: 'B-01', tag: '本车' },
    { name: 'A-01', tag: '最近' },
    { name: '已删除', tag: '最近' },
    { name: 'C-01', tag: '最近' },
  ],
  { exclude: ['B-01'], limit: 4 },
)
assert.deepEqual(pinned, [
  { name: 'A-01', tag: '同款' },
  { name: 'C-01', tag: '最近' },
], '去重保优先级、过滤无效项与排除项')

/* ── 7. 网格列数估算 ── */
assert.equal(gridColumnsFor(['A-01', 'B-02', '东区1']), 4)
assert.equal(gridColumnsFor(['成品二号库A区01', '成品二号库A区02', '成品二号库B区01']), 3)

/* ── 8. 二维网格键盘导航 ── */
// 布局：1 个动作行（0） + 4 列网格 6 项（1..6，第二行只有 5, 6） + 4 列网格 5 项（7..11）
const sections: NavSection[] = [
  { kind: 'row', count: 1 },
  { kind: 'grid', count: 6 },
  { kind: 'grid', count: 5 },
]
assert.equal(moveNavIndex(sections, 0, 'down', 4), 1, '动作行按 ↓ 进第一个网格第 0 列')
assert.equal(moveNavIndex(sections, 1, 'down', 4), 5, '网格第 0 列按 ↓ 落到下一行第 0 列')
assert.equal(moveNavIndex(sections, 3, 'down', 4), 6, '上方第 2 列按 ↓，下方最后一行不满则贴近末尾项')
assert.equal(moveNavIndex(sections, 5, 'down', 4), 7, '最后一行第 0 列按 ↓ 跨组落到下一组第 0 列')
assert.equal(moveNavIndex(sections, 6, 'down', 4), 8, '最后一行第 1 列按 ↓ 跨组保持第 1 列')
assert.equal(moveNavIndex(sections, 8, 'up', 4), 6, '下一组首行第 1 列按 ↑ 回到上一组末行第 1 列')
assert.equal(moveNavIndex(sections, 9, 'up', 4), 6, '下一组首行第 2 列按 ↑，上一组末行只有 2 项时贴近末尾')
assert.equal(moveNavIndex(sections, 2, 'up', 4), 0, '第一组首行按 ↑ 回到顶部动作行')
assert.equal(moveNavIndex(sections, 1, 'right', 4), 2)
assert.equal(moveNavIndex(sections, 1, 'left', 4), 0)

console.log('库位选择器纯逻辑测试通过')
