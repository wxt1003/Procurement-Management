import { createRouter, createWebHashHistory } from 'vue-router'
import SupplierView from '../views/SupplierView.vue'
import GoodsView from '../views/GoodsView.vue'
import PurchaseView from '../views/PurchaseView.vue'
import AccountView from '../views/AccountView.vue'
import LogView from '../views/LogView.vue'
import SettingsView from '../views/SettingsView.vue'
import TodoView from '../views/TodoView.vue'
import AttendanceView from '../views/AttendanceView.vue'
import QuoteView from '../views/QuoteView.vue'
import QuoteEditorView from '../views/QuoteEditorView.vue'
import DebtLedgerView from '../views/debt/LedgerView.vue'
import DebtCustomerView from '../views/debt/CustomerView.vue'
import DebtCustomerLedgersView from '../views/debt/CustomerLedgersView.vue'

const routes = [
  { path: '/', redirect: '/purchase' },
  
  {
    path: '/purchase',
    component: PurchaseView,
    meta: { title: '进货记录', navKey: 'purchase', keepAlive: true },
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
]

export default createRouter({
  history: createWebHashHistory(),
  routes,
})
