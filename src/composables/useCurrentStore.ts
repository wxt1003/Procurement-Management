/**
 * 当前门店（2026-10-05 多门店独立核算：每个门店一个库）。门店 id 本身存在 services/storeSession.ts，
 * 请求层直接读它；这里负责顶栏要用的门店列表和切换。
 *
 * · 普通用户只能在自己的门店，列表里只有一个，不能切。
 * · 系统管理员能切到任何启用中的门店。**切门店 = 记下选择后整页刷新**：几十个页面（KeepAlive 缓存、
 *   选中的客户 / 账本 / 单据 id）都是上一个门店的数据，整页刷新最稳。地址只留模块首页，
 *   免得新门店里打开同一个 id 的别的单据。单据有未保存内容时沿用仓库切换的保护拦下。
 */
import { computed, ref } from 'vue'
import { apiGet } from '../services/api'
import { getAuthUser } from '../services/authSession'
import { getCurrentStoreId, setCurrentStoreId } from '../services/storeSession'
import { findSwitchBlocker } from './useCurrentWarehouse'

export interface StoreOption {
  id: number
  name: string
}

const stores = ref<StoreOption[]>([])
const currentStoreId = ref(0)
let loadedForUserId: number | null = null
let inflight: Promise<void> | null = null

function reloadInStore(id: number) {
  setCurrentStoreId(id)
  const segment = window.location.hash.replace(/^#\/?/, '').split(/[/?]/)[0]
  window.location.hash = `#/${segment}`
  window.location.reload()
}

async function load(force = false) {
  const user = getAuthUser()
  if (!user) return
  if (loadedForUserId === user.id && !force) return
  if (!inflight) {
    inflight = apiGet<StoreOption[]>('/api/stores')
      .then(list => {
        stores.value = list
        currentStoreId.value = getCurrentStoreId()
        loadedForUserId = user.id
        // 管理员记着的门店被停用 / 删掉了：回到自己所在的门店
        if (user.isSystemAdmin && list.length && !list.some(s => s.id === currentStoreId.value)) {
          const fallback = list.find(s => s.id === user.organizationId) ?? list[0]
          reloadInStore(fallback.id)
        }
      })
      .catch(err => { console.error('[store] 取门店列表失败', err) })
      .finally(() => { inflight = null })
  }
  await inflight
}

/** 切门店。被拦下（有未保存内容 / 不是管理员）时返回原因；成功会整页刷新 */
export function switchCurrentStore(id: number): string | null {
  if (id === currentStoreId.value) return null
  if (!getAuthUser()?.isSystemAdmin) return '只有系统管理员可以切换门店'
  if (!stores.value.some(s => s.id === id)) return '没有这个门店'
  const blocked = findSwitchBlocker()
  if (blocked) return blocked
  reloadInStore(id)
  return null
}

export function useCurrentStore() {
  void load()
  const currentStore = computed(() => stores.value.find(s => s.id === currentStoreId.value) ?? null)
  return {
    stores,
    currentStoreId,
    currentStoreName: computed(() => currentStore.value?.name ?? ''),
    canSwitchStore: computed(() => Boolean(getAuthUser()?.isSystemAdmin) && stores.value.length > 1),
    refreshStores: () => load(true),
    switchCurrentStore,
  }
}
