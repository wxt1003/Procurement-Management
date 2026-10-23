import type { IconName } from '../components/common/icons'
import type { PermissionKey } from '../types'
/**
 * 左侧导航的分组与页面，同时也是顶部标题栏路径（面包屑）的数据来源。
 * 两处共用一份，页面名和分组调整后侧边栏与标题栏的「分组 > 页面」一起变。
 */
export interface NavItem {
  path: string
  label: string
  icon: IconName
  adminOnly?: boolean
  /** 持有其中任一业务权限才显示（管理员总是显示） */
  permissions?: readonly PermissionKey[]
  /** 只在本门店有老系统（lk361）数据时显示 */
  needsLegacy?: boolean
}

export interface NavSection {
  title: string
  items: NavItem[]
}

// 分组方案见 specs/002-inventory/prototypes/Sidebar-v2.html
export const NAV_SECTIONS: NavSection[] = [
  {
    title: '工作台',
    items: [
      // 登录后的首页
      { path: '/analytics', label: '数据分析', icon: 'chart' },
      { path: '/todo', label: '待办事项', icon: 'checklist' },
      { path: '/quote', label: '客户报价', icon: 'document-pdf' },
    ],
  },
  {
    // 2026-10-23 用户定：销售与采购库存并成一组，按业务发生顺序：销售 → 开采购单 → 审核入库 → 结存盘点
    title: '销售与采购',
    items: [
      { path: '/sales-orders', label: '销售业务', icon: 'cart' },
      { path: '/purchase', label: '进货管理', icon: 'receipt', permissions: ['purchase.view', 'purchase.edit'] },
      { path: '/stock-inbound', label: '采购入库', icon: 'clipboard-list' },
      // 结存台账与盘点单是同一页的两个页签
      { path: '/stock', label: '库存管理', icon: 'box' },
    ],
  },
  {
    // 客户档案页实为客户往来（欠款账本、定金），与地址账本同一套欠款数据
    title: '资金往来',
    items: [
      { path: '/account', label: '每日流水', icon: 'table' },
      { path: '/debt/ledger', label: '地址账本', icon: 'book' },
      { path: '/debt/customer', label: '客户档案', icon: 'people' },
    ],
  },
  {
    title: '基础资料',
    items: [
      { path: '/goods', label: '商品资料库', icon: 'tag' },
      { path: '/spec-profiles', label: '规格换算', icon: 'ruler' },
      { path: '/supplier', label: '供货商档案', icon: 'building-shop' },
    ],
  },
  {
    // 考勤页是管理员登记出勤、算工资，不是员工每日打卡
    title: '人员与系统',
    items: [
      { path: '/attendance', label: '考勤打卡', icon: 'calendar-check' },
      { path: '/users', label: '操作员管理', icon: 'person-settings', adminOnly: true },
      { path: '/log', label: '审计日志', icon: 'document-text' },
    ],
  },
  {
    // 老系统（lk361 来肯云商）的单据，只读；只有渝北店有，其他门店整组不显示
    title: '历史数据',
    items: [
      { path: '/legacy-bills', label: '老系统单据', icon: 'history', needsLegacy: true },
    ],
  },
]

/** 侧边栏底部单独放的设置入口，不属于上面任何一组 */
export const SETTINGS_NAV: NavSection = {
  title: '系统',
  items: [{ path: '/settings', label: '参数设置', icon: 'settings' }],
}

export function visibleNavSections(
  isAdmin: boolean,
  hasLegacy = false,
  granted: readonly PermissionKey[] = [],
): NavSection[] {
  const permitted = (item: NavItem) =>
    isAdmin || !item.permissions || item.permissions.some(key => granted.includes(key))
  return NAV_SECTIONS
    .map(section => ({
      ...section,
      items: section.items.filter(item =>
        (isAdmin || !item.adminOnly) && (hasLegacy || !item.needsLegacy) && permitted(item)),
    }))
    .filter(section => section.items.length > 0)
}

export interface Breadcrumb {
  label: string
  /** 有值表示可点击回到该页；当前页为 undefined */
  path?: string
}

export interface NavLocation {
  crumbs: Breadcrumb[]
  icon: IconName
}

/**
 * 路由路径 → 标题栏路径。取最长前缀匹配的导航项，
 * 子页面（如 /quote/new、/debt/customer/12）挂在它下面，末级名称取路由 meta.title。
 */
export function resolveNavLocation(path: string, routeTitle?: string): NavLocation {
  let best: { section: NavSection, item: NavItem } | null = null
  for (const section of [...NAV_SECTIONS, SETTINGS_NAV]) {
    for (const item of section.items) {
      const hit = path === item.path || path.startsWith(`${item.path}/`)
      if (hit && (!best || item.path.length > best.item.path.length)) best = { section, item }
    }
  }

  if (!best) {
    return { crumbs: [{ label: routeTitle || '工作台' }], icon: 'grid' }
  }

  const { section, item } = best
  const pageName = item.label
  if (path === item.path) {
    return { crumbs: [{ label: section.title }, { label: pageName }], icon: item.icon }
  }
  return {
    crumbs: [
      { label: section.title },
      { label: pageName, path: item.path },
      { label: routeTitle || pageName },
    ],
    icon: item.icon,
  }
}
