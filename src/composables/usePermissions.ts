/**
 * 当前用户的业务权限。
 *
 * 模块级缓存，多个组件共用一次请求。**这只是界面提示，不是安全边界**——
 * 真正的拦截在后端（`assertPermission`、`maskCostFields`），前端隐藏只是
 * 别让用户点了才被拒、别在表格里留一列永远是空的成本。
 *
 * 权限变更后调 `refreshPermissions()` 重新拉取；后端每次校验都回查数据库，
 * 所以即使前端缓存过期，也只会出现「看得见但点不动」，不会出现越权。
 */
import { ref, computed } from 'vue'
import { getMyPermissions } from '../services/stockService'
import { getAuthUser } from '../services/authSession'
import type { PermissionKey } from '../types'

const permissions = ref<PermissionKey[]>([])
const loaded = ref(false)
/**
 * 缓存归属的账号 id。换人登录时旧缓存必须失效，否则下一个账号会短暂看到
 * 上一个账号的权限。
 *
 * 不在 authSession 的 clearAuthSession 里挂钩子，是因为那会形成
 * authSession → usePermissions → stockService → api → authSession 的环。
 * 由使用方自己比对 id 更简单，也不怕漏挂某个登出路径。
 */
let cachedForUserId: number | null = null
let inflight: Promise<void> | null = null

async function load(force = false) {
  const currentId = getAuthUser()?.id ?? null
  if (cachedForUserId !== currentId) {
    permissions.value = []
    loaded.value = false
    cachedForUserId = currentId
  }
  if (currentId == null) return
  if (loaded.value && !force) return

  // 并发调用共用同一次请求：多个组件同时 onMounted 时不该打出好几发
  if (!inflight) {
    inflight = getMyPermissions()
      .then(keys => { permissions.value = keys; loaded.value = true })
      .finally(() => { inflight = null })
  }
  return inflight
}

/** 能进进货管理的权限点，菜单和路由守卫共用 */
export const PURCHASE_PERMISSIONS: readonly PermissionKey[] = ['purchase.view', 'purchase.edit']

export function hasAnyPermission(granted: readonly PermissionKey[], keys: readonly PermissionKey[]) {
  return keys.some(key => granted.includes(key))
}

/** 路由守卫用：确保当前账号的权限已拉到，再返回权限列表 */
export async function ensurePermissions(): Promise<PermissionKey[]> {
  await load()
  return permissions.value
}

export function usePermissions() {
  void load()

  const has = (key: PermissionKey) => permissions.value.includes(key)

  return {
    permissions: computed(() => permissions.value),
    permissionsLoaded: computed(() => loaded.value),
    has,
    /**
     * 能否看成本价/进价。**并入了「审核采购入库」**（2026-09-23）：审核时要核对、
     * 修改入库成本，不看成本审不了。不能看时后端已把相关字段置 null，前端同步隐藏整列
     */
    canViewCost: computed(() => permissions.value.includes('stock.inbound.approve')),
    canApproveInbound: computed(() => permissions.value.includes('stock.inbound.approve')),
    canApproveCount: computed(() => permissions.value.includes('stock.count.approve')),
    canCreateOutbound: computed(() => permissions.value.includes('stock.outbound.create')),
    canAdjustStock: computed(() => permissions.value.includes('stock.adjust')),
    /** 每日流水 / 定金能否增删改；没有就只读（后端同样拦写接口） */
    canEditAccount: computed(() => permissions.value.includes('account.edit')),
    /** 复核账本里对不上资金流水的收款；删除 / 改小欠款也要它（后端同样拦） */
    canReviewDebt: computed(() => permissions.value.includes('debt.review')),
    /** 进货管理（调货记录 + 采购单）：编辑含查看；两个都没有时菜单不显示、路由进不去 */
    canViewPurchase: computed(() => hasAnyPermission(permissions.value, PURCHASE_PERMISSIONS)),
    canEditPurchase: computed(() => permissions.value.includes('purchase.edit')),
    /** 在进货管理中直接付款、退款与撤销需独立授权；每日流水货款沿用业务编辑权限。 */
    canPayPurchase: computed(() => permissions.value.includes('purchase.edit') && permissions.value.includes('purchase.payment')),
    refreshPermissions: () => load(true),
  }
}

/** 手工清空缓存。正常情况下按账号 id 自失效，这里留给测试与异常恢复用。 */
export function resetPermissions() {
  permissions.value = []
  loaded.value = false
  cachedForUserId = null
  inflight = null
}
