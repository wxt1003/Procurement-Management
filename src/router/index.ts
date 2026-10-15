import { createRouter, createWebHashHistory, type RouteLocation } from 'vue-router'
import { getAuthStatus } from '../services/authService'
import { isAuthenticated, isSystemAdmin } from '../services/authSession'

/*
 * 页面全部按需加载：以前 20 多个页面（含 2000+ 行的考勤、设置、报价编辑）同步打进首包。
 * 只拆 JS；CSS 仍合成一个文件随首屏加载（vite.config.ts 的 cssCodeSplit: false 说明了原因）。
 */
const AnalyticsView = () => import('../views/AnalyticsView.vue')
const SupplierView = () => import('../views/SupplierView.vue')
const GoodsView = () => import('../views/GoodsView.vue')
const SpecProfileView = () => import('../views/SpecProfileView.vue')
const StockView = () => import('../views/StockView.vue')
const StockLedgerView = () => import('../views/StockLedgerView.vue')
const StockCountView = () => import('../views/StockCountView.vue')
const StockInboundView = () => import('../views/StockInboundView.vue')
const SalesOrderView = () => import('../views/SalesOrderView.vue')
const PurchaseView = () => import('../views/PurchaseView.vue')
const AccountView = () => import('../views/AccountView.vue')
const LogView = () => import('../views/LogView.vue')
const SettingsView = () => import('../views/SettingsView.vue')
const TodoView = () => import('../views/TodoView.vue')
const AttendanceView = () => import('../views/AttendanceView.vue')
const QuoteView = () => import('../views/QuoteView.vue')
const QuoteEditorView = () => import('../views/QuoteEditorView.vue')
const DebtLedgerView = () => import('../views/debt/LedgerView.vue')
const DebtCustomerView = () => import('../views/debt/CustomerView.vue')
const DebtCustomerLedgersView = () => import('../views/debt/CustomerLedgersView.vue')
const DebtCustomerProfileView = () => import('../views/debt/CustomerProfileView.vue')

const LoginView = () => import('../views/LoginView.vue')
const SetupView = () => import('../views/SetupView.vue')
const UserManagementView = () => import('../views/UserManagementView.vue')
const StylePreviewView = () => import('../views/StylePreviewView.vue')

const routes = [
  // 登录后的首页是数据分析看板（2026-10-12 用户定）
  { path: '/', redirect: '/analytics' },
  {
    path: '/analytics',
    component: AnalyticsView,
    meta: { title: '数据分析', navKey: 'analytics', keepAlive: true },
  },
  {
    path: '/login',
    component: LoginView,
    meta: { title: '用户登录', navKey: 'login', public: true },
  },
  {
    path: '/setup',
    component: SetupView,
    meta: { title: '系统初始化', navKey: 'setup', public: true },
  },
  // 视觉对比预览是开发用的页面，正式包里不注册（以前不登录也能打开）
  ...(import.meta.env.DEV
    ? [{ path: '/style-preview', component: StylePreviewView, meta: { title: '视觉对比预览', public: true } }]
    : []),
  {
    path: '/users',
    component: UserManagementView,
    meta: { title: '用户管理', navKey: 'users', adminOnly: true },
  },
  {
    path: '/purchase',
    component: PurchaseView,
    meta: { title: '进货记录', navKey: 'purchase', keepAlive: true },
  },
  {
    // 采购单据页：id = new 为新建（2026-10-11 替换新建 / 编辑采购单弹窗和列表展开详情）
    path: '/purchase/orders/:id',
    component: () => import('../views/PurchaseOrderDocView.vue'),
    meta: { title: '采购单', navKey: 'purchase' },
  },
  {
    path: '/account',
    component: AccountView,
    meta: { title: '每日流水', navKey: 'account', keepAlive: true },
  },
  {
    path: '/todo',
    component: TodoView,
    meta: { title: '待办事项', navKey: 'todo' },
  },
  {
    path: '/attendance',
    component: AttendanceView,
    meta: { title: '考勤管理', navKey: 'attendance' },
  },
  {
    path: '/supplier',
    component: SupplierView,
    meta: { title: '供应商管理', navKey: 'supplier', keepAlive: true },
  },
  {
    path: '/goods',
    component: GoodsView,
    meta: { title: '商品管理', navKey: 'goods', keepAlive: true },
  },
  {
    path: '/spec-profiles',
    component: SpecProfileView,
    meta: { title: '规格换算管理', navKey: 'spec-profiles', keepAlive: true },
  },
  {
    path: '/stock',
    component: StockView,
    meta: { title: '库存管理', navKey: 'stock', keepAlive: true },
  },
  {
    // 出入库流水：筛选条件全在地址栏，从台账下钻进来（2026-09-25 替换流水抽屉）
    path: '/stock/ledger',
    component: StockLedgerView,
    meta: { title: '出入库流水', navKey: 'stock' },
  },
  {
    // 盘点单页面，id = new 为新建（2026-09-25 替换新建 / 编辑弹窗）
    path: '/stock/counts/:id',
    component: StockCountView,
    meta: { title: '盘点单', navKey: 'stock' },
  },
  {
    path: '/stock-counts',
    // 盘点单 2026-09-24 并入「库存管理」的「盘点单」页签；旧链接照旧能用
    redirect: (to: RouteLocation) => ({ path: '/stock', query: { ...to.query, tab: 'counts' } }),
  },
  {
    path: '/stock-inbound',
    component: StockInboundView,
    meta: { title: '采购入库', navKey: 'stock-inbound', keepAlive: true },
  },
  {
    // 采购单据详情页面（采购入库单 / 采购退货单 / 红冲单，替换抽屉展示）
    path: '/stock-inbound/orders/:id',
    component: () => import('../views/StockInboundOrderDetailView.vue'),
    meta: { title: '采购单据详情', navKey: 'stock-inbound' },
  },
  {
    path: '/sales-orders',
    component: SalesOrderView,
    meta: { title: '销售业务', navKey: 'sales-orders', keepAlive: true },
  },
  {
    // 销售单据页：出库单（id = new 为新建）/ 退货单 / 红冲单（2026-09-30 替换开单与查看弹窗）
    path: '/sales-orders/:id',
    component: () => import('../views/SalesDocView.vue'),
    meta: { title: '销售单据', navKey: 'sales-orders' },
  },
  {
    // 按地址退货（2026-09-30 替换退货弹窗）；…/returns/:id/edit 改退货草稿。
    // 挂在 /sales-orders/ 下面，侧边栏高亮和标题栏路径才能归到「销售业务」
    path: '/sales-orders/returns/new',
    component: () => import('../views/SalesReturnView.vue'),
    meta: { title: '新建销售退货单', navKey: 'sales-orders' },
  },
  {
    path: '/sales-orders/returns/:id/edit',
    component: () => import('../views/SalesReturnView.vue'),
    meta: { title: '编辑销售退货单', navKey: 'sales-orders' },
  },
  {
    path: '/inbound-orders/:id',
    redirect: (to: RouteLocation) => ({ path: `/stock-inbound/orders/${to.params.id}` }),
  },
  {
    path: '/inbound-orders',
    // 入库单台账 2026-09-23 并入「采购入库」的「已入库」页签；旧链接（含 ?open=）照旧能用
    redirect: (to: RouteLocation) => ({ path: '/stock-inbound', query: { ...to.query, tab: 'orders' } }),
  },
  {
    path: '/quote',
    component: QuoteView,
    meta: { title: '客户报价', navKey: 'quote', keepAlive: true },
  },
  {
    path: '/quote/new',
    component: QuoteEditorView,
    meta: { title: '新建报价单', navKey: 'quote' },
  },
  {
    path: '/quote/:id/edit',
    component: QuoteEditorView,
    meta: { title: '编辑报价单', navKey: 'quote' },
  },
  {
    path: '/debt/ledger',
    component: DebtLedgerView,
    meta: { title: '地址账本', navKey: 'debt-ledger' },
  },
  {
    path: '/debt/customer',
    component: DebtCustomerView,
    meta: { title: '客户档案', navKey: 'debt-customer', keepAlive: true },
  },
  {
    // 详细建档页：新建客户 / 编辑老客户资料 / 给老客户新增送货地址
    path: '/debt/customer-profile/:id?',
    component: DebtCustomerProfileView,
    meta: { title: '详细建档', navKey: 'debt-customer' },
  },
  {
    path: '/debt/customer/:id',
    component: DebtCustomerLedgersView,
    meta: { title: '客户账本', navKey: 'debt-customer' },
  },
  {
    path: '/log',
    component: LogView,
    meta: { title: '操作日志', navKey: 'log' },
  },
  {
    path: '/settings',
    component: SettingsView,
    meta: { title: '系统设置', navKey: 'settings' },
  },
  // 不认识的地址（含正式包里已不注册的 /style-preview）回首页，不再显示空白页
  { path: '/:pathMatch(.*)*', redirect: '/analytics' },
]

const router = createRouter({
  history: createWebHashHistory(),
  routes,
})

let checkedSetupStatus = false
let isSetupRequired = false

router.beforeEach(async (to, _from, next) => {
  try {
    if (!checkedSetupStatus) {
      const status = await getAuthStatus()
      isSetupRequired = Boolean(status?.setupRequired)
      checkedSetupStatus = true
    }
  } catch (err) {
    console.error('获取系统初始化状态失败:', err)
  }

  if (isSetupRequired) {
    if (to.path !== '/setup') {
      return next({ path: '/setup' })
    }
    return next()
  }

  if (to.path === '/setup') {
    return next({ path: isAuthenticated() ? '/analytics' : '/login' })
  }

  const authed = isAuthenticated()

  if (!authed && !to.meta.public) {
    return next({ path: '/login', query: { redirect: to.fullPath } })
  }

  if (authed && to.path === '/login') {
    return next({ path: '/analytics' })
  }

  if (to.meta.adminOnly && !isSystemAdmin()) {
    return next({ path: '/analytics' })
  }

  next()
})

let prefetchStarted = false

/**
 * 进主界面后趁空闲把各页面的懒加载 chunk 逐个预取下来。
 * 不预取的话，首次点导航要现下载 + 解析整页代码，路由会等它完才切过去，看着像卡了一下。
 * 每次空闲只拉一个，免得一口气解析十几个大页面反过来卡住当前页。
 */
export function prefetchRouteComponents() {
  if (prefetchStarted) return
  prefetchStarted = true

  const loaders = new Set<() => Promise<unknown>>()
  for (const record of router.getRoutes()) {
    if (record.meta.public) continue
    const comp = record.components?.default
    // 还没加载过的懒加载组件是 () => import(...)；加载过的会被 vue-router 换成组件对象
    if (typeof comp === 'function') loaders.add(comp as () => Promise<unknown>)
  }
  const queue = [...loaders]
  const idle = (cb: () => void) =>
    'requestIdleCallback' in window ? window.requestIdleCallback(cb, { timeout: 2000 }) : setTimeout(cb, 200)

  const next = () => {
    const load = queue.shift()
    if (!load) return
    load().catch(() => {}).finally(() => idle(next))
  }
  // 先让当前页把首屏数据跑完再开始
  setTimeout(() => idle(next), 1500)
}

import { stopDataSync } from '../services/dataSync'

if (typeof window !== 'undefined') {
  window.addEventListener('auth:unauthorized', () => {
    stopDataSync()
    if (router.currentRoute.value.path !== '/login' && router.currentRoute.value.path !== '/setup') {
      router.push({ path: '/login' })
    }
  })
}

export default router
