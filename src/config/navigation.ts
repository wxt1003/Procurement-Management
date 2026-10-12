import type { IconName } from '../components/common/icons'
/**
 * 左侧导航的分组与页面，同时也是顶部标题栏路径（面包屑）的数据来源。
 * 两处共用一份，页面名和分组调整后侧边栏与标题栏的「分组 > 页面」一起变。
 */
export interface NavItem {
  path: string
  label: string
  icon: IconName
  adminOnly?: boolean
}

export interface NavSection {
  title: string
  items: NavItem[]
}

export const NAV_SECTIONS: NavSection[] = [
  {
    title: '核心业务',
    items: [
      // 登录后的首页
      { path: '/analytics', label: '数据分析', icon: 'chart' },
      { path: '/purchase', label: '进货管理', icon: 'receipt' },
      { path: '/account', label: '每日流水', icon: 'table' },
      { path: '/todo', label: '待办事项', icon: 'checklist' },
      { path: '/quote', label: '客户报价', icon: 'document-pdf' },
    ],
  },
  {
    // 进销存各页按业务流向排：入库 → 出库 → 库存
    title: '进销存',
    items: [
      { path: '/stock-inbound', label: '采购入库', icon: 'clipboard-list' },
      { path: '/sales-orders', label: '销售业务', icon: 'cart' },
      // 结存台账与盘点单是同一页的两个页签
      { path: '/stock', label: '库存管理', icon: 'box' },
    ],
  },
  {
    title: '财务往来',
    items: [
      { path: '/debt/ledger', label: '地址账本', icon: 'book' },
      { path: '/debt/customer', label: '客户档案', icon: 'people' },
    ],
  },
  {
    title: '基础档案',
    items: [
      { path: '/supplier', label: '供货商档案', icon: 'building-shop' },
      { path: '/goods', label: '商品资料库', icon: 'box' },
      { path: '/spec-profiles', label: '规格换算', icon: 'ruler' },
      { path: '/attendance', label: '考勤打卡', icon: 'calendar-check' },
    ],
  },
  {
    title: '系统监控',
    items: [
      { path: '/log', label: '审计日志', icon: 'document-text' },
      { path: '/users', label: '操作员管理', icon: 'person-settings', adminOnly: true },
    ],
  },
]

/** 侧边栏底部单独放的设置入口，不属于上面任何一组 */
export const SETTINGS_NAV: NavSection = {
  title: '系统',
  items: [{ path: '/settings', label: '参数设置', icon: 'settings' }],
}

export function visibleNavSections(isAdmin: boolean): NavSection[] {
  return NAV_SECTIONS
    .map(section => ({ ...section, items: section.items.filter(item => isAdmin || !item.adminOnly) }))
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
