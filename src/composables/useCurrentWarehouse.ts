/**
 * 当前仓库（2026-10-04 用户定）：仓库在顶栏**固定选定一次**，之后所有作业（盘点、销售出库 / 退货、
 * 采购入库审核）和查看（库存台账、进销存汇总、库存预警）都针对它，不再各页各选一个。
 *
 * · 选择记在本机、按登录用户分开（localStorage）；没记过 / 记的仓库已停用 → 默认仓库 → 第一个。
 * · 模块级单例：所有组件共用同一份，顶栏切换后各页 watch `currentWarehouseId` 自己重载。
 * · 单据页的仓库只读显示。单据上已存的仓库（打开历史单据）以单据为准，不跟着当前仓库变。
 * · 切换保护：新建单据里已经录了明细时账面数 / 可用库存是按旧仓库取的，切过去就对不上了。
 *   这类页面用 `useWarehouseSwitchGuard` 登记，有未保存内容时顶栏拒绝切换并说明原因。
 * · 能切哪些仓库由后端决定（2026-10-05）：普通用户只有自己组织绑定的仓库，管理员是全部。
 *   一个都没有时 `noWarehouse` 为真，顶栏提示「未分配仓库」。管理员改了授权 / 停用了仓库，
 *   顶栏收到 stock 同步后调 `refreshWarehouses()`：当前仓库还能用就不动，不能用了才换。
 */
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref } from 'vue'
import { apiGet } from '../services/api'
import { getAuthUser } from '../services/authSession'
import { storeScopedKey } from '../services/storeSession'
import type { Warehouse } from '../types'

const warehouses = ref<Warehouse[]>([])
const currentWarehouseId = ref(0)
/** 已经成功问过后端（列表可能为空：组织没分配仓库） */
const loaded = ref(false)
let loadedForUserId: number | null = null
let inflight: Promise<void> | null = null

/** 返回非空字符串 = 现在不能切换，字符串就是原因 */
type SwitchGuard = () => string | false
const guards = new Set<SwitchGuard>()

// 仓库 id 各门店各一套（每个门店一个库），按「用户 + 门店」记
const storageKey = (userId: number) => storeScopedKey(`pm.currentWarehouse.${userId}`)

function readStored(userId: number): number {
  try { return Number(localStorage.getItem(storageKey(userId))) || 0 } catch { return 0 }
}

function writeStored(userId: number, id: number) {
  try { localStorage.setItem(storageKey(userId), String(id)) } catch { /* 存不下就下次回到默认仓库 */ }
}

function pickInitial(list: Warehouse[], userId: number): number {
  const usable = list.filter(w => w.isActive)
  const pool = usable.length ? usable : list
  const stored = readStored(userId)
  return pool.find(w => w.id === stored)?.id
    ?? pool.find(w => w.isDefault)?.id
    ?? pool[0]?.id
    ?? 0
}

async function load(force = false) {
  const userId = getAuthUser()?.id ?? null
  if (userId == null) return
  if (loadedForUserId === userId && !force) return
  if (!inflight) {
    inflight = apiGet<Warehouse[]>('/api/warehouses')
      .then(list => {
        warehouses.value = list
        // 刷新时当前仓库还能用就不动；换了用户、或当前仓库被停用 / 取消授权才重新挑
        const keep = loadedForUserId === userId && list.some(w => w.id === currentWarehouseId.value)
        if (!keep) currentWarehouseId.value = pickInitial(list, userId)
        loadedForUserId = userId
        loaded.value = true
      })
      .catch(err => { console.error('[warehouse] 取仓库列表失败，下次再取', err) })
      .finally(() => { inflight = null })
  }
  await inflight
}

/** 等当前仓库就绪并返回它的 id；取不到（没登录 / 没有仓库）返回 0 */
export async function ensureCurrentWarehouse(): Promise<number> {
  await load()
  return currentWarehouseId.value
}

/**
 * 接口查询 / 新建时带的仓库参数：服务层统一调它（进货、采购单、销售列表、待审统计），
 * 页面不用各自传，也就不会漏。等仓库就绪再返回，免得第一次请求不带仓库、看到全部仓库的数据
 */
export async function currentWarehouseParam(): Promise<number | undefined> {
  return (await ensureCurrentWarehouse()) || undefined
}

/** 重新问后端能用哪些仓库（管理员改了仓库 / 授权之后） */
export async function refreshWarehouses() {
  await load(true)
}

/** 有页面登记了「现在不能切」（单据里有未保存内容）时返回原因。切门店也用它 */
export function findSwitchBlocker(): string | null {
  for (const guard of guards) {
    const reason = guard()
    if (reason) return reason
  }
  return null
}

/** 切换当前仓库。被拦下时返回原因，成功返回 null */
export function switchCurrentWarehouse(id: number): string | null {
  if (id === currentWarehouseId.value) return null
  if (!warehouses.value.some(w => w.id === id)) return '没有这个仓库'
  const blocked = findSwitchBlocker()
  if (blocked) return blocked
  currentWarehouseId.value = id
  const userId = getAuthUser()?.id
  if (userId != null) writeStored(userId, id)
  return null
}

/**
 * 登记切换保护：`blocked()` 返回原因字符串就拦下切换。
 * 页面被 keepAlive 缓存（失活）时自动撤销，激活时恢复，免得隐藏的页面拦住别处的切换。
 */
export function useWarehouseSwitchGuard(blocked: SwitchGuard) {
  const add = () => guards.add(blocked)
  const remove = () => guards.delete(blocked)
  onMounted(add)
  onActivated(add)
  onDeactivated(remove)
  onBeforeUnmount(remove)
}

export function useCurrentWarehouse() {
  void load()
  const currentWarehouse = computed(() => warehouses.value.find(w => w.id === currentWarehouseId.value) ?? null)
  return {
    warehouses,
    currentWarehouseId,
    currentWarehouse,
    currentWarehouseName: computed(() => currentWarehouse.value?.name ?? ''),
    /** 后端答复过了，但这个账号一个仓库都不能用（组织没分配仓库） */
    noWarehouse: computed(() => loaded.value && warehouses.value.length === 0),
    refreshWarehouses,
    ensureCurrentWarehouse,
    switchCurrentWarehouse,
  }
}
