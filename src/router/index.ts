import { createRouter, createWebHashHistory } from 'vue-router'
import SupplierView from '../views/SupplierView.vue'
import GoodsView from '../views/GoodsView.vue'
import PurchaseView from '../views/PurchaseView.vue'
import AccountView from '../views/AccountView.vue'
import LogView from '../views/LogView.vue'
import SettingsView from '../views/SettingsView.vue'
import DebtLedgerView from '../views/debt/LedgerView.vue'
import DebtCustomerView from '../views/debt/CustomerView.vue'
import DebtCustomerLedgersView from '../views/debt/CustomerLedgersView.vue'

const routes = [
  { path: '/', redirect: '/purchase' },
  
  {
    path: '/purchase',
    component: PurchaseView,
    meta: { title: '进货记录', navKey: 'purchase' },
  },
  {
    path: '/account',
    component: AccountView,
    meta: { title: '每日流水', navKey: 'account' },
  },
  {
    path: '/supplier',
    component: SupplierView,
    meta: { title: '供应商管理', navKey: 'supplier' },
  },
  {
    path: '/goods',
    component: GoodsView,
    meta: { title: '商品管理', navKey: 'goods' },
  },
  {
    path: '/debt/ledger',
    component: DebtLedgerView,
    meta: { title: '地址账本', navKey: 'debt-ledger' },
  },
  {
    path: '/debt/customer',
    component: DebtCustomerView,
    meta: { title: '客户档案', navKey: 'debt-customer' },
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
