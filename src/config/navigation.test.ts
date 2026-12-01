import assert from 'node:assert/strict'
import { NAV_SECTIONS, resolveNavLocation, visibleNavSections } from './navigation'

const labels = (path: string, title?: string) => resolveNavLocation(path, title).crumbs.map(c => c.label)

// 一级页面：分组 > 页面
assert.deepEqual(labels('/purchase', '进货记录'), ['销售与采购', '进货管理'])
assert.deepEqual(labels('/debt/ledger', '地址账本'), ['资金往来', '地址账本'])
assert.deepEqual(labels('/settings', '系统设置'), ['系统', '参数设置'])
assert.equal(resolveNavLocation('/purchase').icon, 'receipt')

// 销售与采购按业务顺序排；盘点单并进了「库存管理」，不再单独占一个入口
assert.deepEqual(labels('/stock-inbound', '采购入库'), ['销售与采购', '采购入库'])
assert.deepEqual(labels('/stock', '库存管理'), ['销售与采购', '库存管理'])
// 库存的子页面挂在「库存管理」下
assert.deepEqual(labels('/stock/ledger', '出入库流水'), ['销售与采购', '库存管理', '出入库流水'])
assert.deepEqual(labels('/stock/counts/12', '盘点单'), ['销售与采购', '库存管理', '盘点单'])
assert.deepEqual(
  NAV_SECTIONS.find(s => s.title === '销售与采购')?.items.map(i => i.path),
  ['/sales-orders', '/purchase', '/stock-inbound', '/stock'],
)

// 客户报价放在工作台；备忘录已移至顶栏右侧抽屉，不再占侧边栏一级入口
assert.deepEqual(NAV_SECTIONS.find(s => s.title === '工作台')?.items.map(i => i.path), ['/analytics', '/quote'])
assert.equal(NAV_SECTIONS.some(s => s.title === '采购与库存' || s.title === '销售与报价'), false)

// 子页面：挂在最长前缀匹配的页面下，父级可点回去，末级取路由标题
const newQuote = resolveNavLocation('/quote/new', '新建报价单')
assert.deepEqual(newQuote.crumbs, [
  { label: '工作台' },
  { label: '客户报价', path: '/quote' },
  { label: '新建报价单' },
])
assert.deepEqual(labels('/debt/customer/12', '客户账本'), ['资金往来', '客户档案', '客户账本'])

// 前缀要按路径段匹配，/debt/ledger 不能被 /debt/ledgerX 之类误命中
assert.deepEqual(labels('/purchasex', '别的页面'), ['别的页面'])

// 导航之外的页面只显示自身标题
assert.deepEqual(labels('/some-page', '别的页面'), ['别的页面'])
assert.deepEqual(labels('/nowhere'), ['工作台'])

// 仅管理员可见的入口
const hasUsers = (sections: typeof NAV_SECTIONS) => sections.some(s => s.items.some(i => i.path === '/users'))
assert.equal(hasUsers(visibleNavSections(false)), false)
assert.equal(hasUsers(visibleNavSections(true)), true)
// 非管理员时不改动共享配置本身
assert.equal(hasUsers(NAV_SECTIONS), true)

// 进货管理：持有查看或编辑权限才显示，管理员总是显示
const hasPurchase = (sections: typeof NAV_SECTIONS) => sections.some(s => s.items.some(i => i.path === '/purchase'))
assert.equal(hasPurchase(visibleNavSections(false)), false)
assert.equal(hasPurchase(visibleNavSections(false, false, ['purchase.view'])), true)
assert.equal(hasPurchase(visibleNavSections(false, false, ['purchase.edit'])), true)
assert.equal(hasPurchase(visibleNavSections(false, false, ['account.edit'])), false)
assert.equal(hasPurchase(visibleNavSections(true)), true)

// 老系统单据：本门店没有 lk361 数据时整组「历史数据」不显示
const hasLegacy = (sections: typeof NAV_SECTIONS) => sections.some(s => s.title === '历史数据')
assert.equal(hasLegacy(visibleNavSections(true)), false)
assert.equal(hasLegacy(visibleNavSections(false, true)), true)
assert.deepEqual(labels('/legacy-bills'), ['历史数据', '老系统单据'])

console.log('导航分组与标题栏路径测试通过')
