import { ref, shallowRef } from 'vue'
import { getSpecProfiles } from '../services/goodsService'
import { describeConversion, type ConversionDisplay, type ConvertibleRow } from '../domain/specConversion'
import { useDataSyncRefresh } from './useDataSyncRefresh'
import type { SpecProfile } from '../types'

/**
 * 换算资料的共享缓存。
 *
 * 规格表条数很少（量级是几十个尺寸，不是几千个编号），而消费方很多——采购列表、
 * 采购单、详情抽屉、录入面板都要用，所以全量拉一次放模块级共享，别每个组件各拉一遍。
 *
 * 单据行只带 `goodsSpecId`，前端手里没有全量 goods（商品是分页拉的），
 * 所以「跟随默认」的回落必须在这里按 spec 文本做，详见备忘录 4.3 结论 12。
 */

const profiles = shallowRef<SpecProfile[]>([])
const loaded = ref(false)
let inflight: Promise<void> | null = null

async function refresh() {
  // 多个组件同时挂载时只发一次请求
  if (inflight) return inflight
  inflight = (async () => {
    try {
      profiles.value = await getSpecProfiles()
      loaded.value = true
    } finally {
      inflight = null
    }
  })()
  return inflight
}

export function useSpecProfiles() {
  void refresh()

  // 规格 CRUD 复用 'goods' 这个 topic（后端 /api/spec-profiles 的写操作会广播它）
  useDataSyncRefresh(['goods'], () => refresh())

  /**
   * 单据行 / 商品行 → 换算展示。资料没到齐或这一行不可换算时返回 null，
   * 调用方直接不显示，**不要显示「无换算」占位**：规格资料要几周才补得齐。
   */
  function describeRow(row: ConvertibleRow | null | undefined): ConversionDisplay | null {
    if (!loaded.value) return null
    return describeConversion(profiles.value, row)
  }

  return { specProfiles: profiles, specProfilesLoaded: loaded, describeRow, refreshSpecProfiles: refresh }
}
