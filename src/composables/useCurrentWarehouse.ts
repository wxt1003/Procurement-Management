/**
 * 当前仓库。2026-10-05 用户定：**一个门店对应一个仓库**（渝北店 = 渝北仓库），切门店就是切仓库，
 * 当前仓库永远是门店仓库（门店库里的默认仓库），不用也不能另选。所有作业（盘点、销售出库 / 退货、
 * 采购入库审核）和查看（库存台账、进销存汇总、库存预警）都针对它。
 *
 * · 模块级单例：所有组件共用同一份。单据页的仓库只读显示；打开历史单据以单据上的仓库为准。
 * · 过渡：门店库里还留着以前多建、没停用的仓库时，**只有系统管理员**能在顶栏临时切过去处理
 *   （红冲、清结存），处理完到「仓库管理」停用；不记本机，刷新后回到门店仓库。
 * · 切换保护：新建单据里已经录了明细时，`useWarehouseSwitchGuard` 登记的页面会拦下切换。
 *   切门店（整页刷新）也走同一套保护。
 * · 一个可用仓库都没有时 `noWarehouse` 为真，顶栏提示。仓库改名 / 停用后顶栏收到 stock 同步，
 *   调 `refreshWarehouses()`：当前仓库还能用就不动，不能用了回到门店仓库。
 */
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref } from 'vue'
import { apiGet } from '../services/api'
import { getAuthUser } from '../services/authSession'
import type { Warehouse } from '../types'

const warehouses = ref<Warehouse[]>([])
const currentWarehouseId = ref(0)
/** 已经成功问过后端（列表可能为空） */
const loaded = ref(false)
let loadedForUserId: number | null = null
let inflight: Promise<void> | null = null

/** 返回非空字符串 = 现在不能切换，字符串就是原因 */
type SwitchGuard = () => string | false
const guards = new Set<SwitchGuard>()

/** 门店仓库：默认仓库，没有就第一个 */
function storeWarehouseId(list: Warehouse[]): number {
  return list.find(w => w.isDefault)?.id ?? list[0]?.id ?? 0
}

async function load(force = false) {
  const userId = getAuthUser()?.id ?? null
  if (userId == null) return
  if (loadedForUserId === userId && !force) return
  if (!inflight) {
    inflight = apiGet<Warehouse[]>('/api/warehouses')
      .then(list => {
        warehouses.value = list
        // 刷新时当前仓库还能用就不动（管理员正在处理多余仓库）；换了用户、或它被停用了才回到门店仓库
        const keep = loadedForUserId === userId && list.some(w => w.id === currentWarehouseId.value)
        if (!keep) currentWarehouseId.value = storeWarehouseId(list)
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

/** 重新问后端能用哪些仓库（管理员改名 / 停用仓库之后） */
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

/** 管理员临时切到多余仓库处理（见文件头）。被拦下时返回原因，成功返回 null */
export function switchCurrentWarehouse(id: number): string | null {
  if (id === currentWarehouseId.value) return null
  if (!getAuthUser()?.isSystemAdmin) return '一个门店对应一个仓库，不能切换'
  if (!warehouses.value.some(w => w.id === id)) return '没有这个仓库'
  const blocked = findSwitchBlocker()
  if (blocked) return blocked
  currentWarehouseId.value = id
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

export function useCurrentWarehouse(autoload = true) {
  if (autoload) void load()
  const currentWarehouse = computed(() => warehouses.value.find(w => w.id === currentWarehouseId.value) ?? null)
  return {
    warehouses,
    currentWarehouseId,
    currentWarehouse,
    currentWarehouseName: computed(() => currentWarehouse.value?.name ?? ''),
    /** 门店里还留着多余的启用仓库，管理员可以临时切过去处理 */
    canSwitchWarehouse: computed(() => Boolean(getAuthUser()?.isSystemAdmin) && warehouses.value.length > 1),
    /** 后端答复过了，但当前门店一个可用仓库都没有 */
    noWarehouse: computed(() => loaded.value && warehouses.value.length === 0),
    refreshWarehouses,
    ensureCurrentWarehouse,
    switchCurrentWarehouse,
  }
}
