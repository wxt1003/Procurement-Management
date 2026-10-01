/**
 * DF 的显示名称（2026-10-01，方案 A：只改显示）。
 *
 * 库里没有色号的混池批次一律存 `DF`；显示名称在「库存管理 › 库存预警 › 预警规则」里配，
 * 界面、打印、导出凡是要给人看色号的地方都走 `colorLabel()`，录入框里填的值提交前走 `toColorCode()`。
 * 后端落库时也会把显示名称换回 DF（stock.ts normalizeColorCode / stockAlertRules.ts storedColorCode），
 * 这里换一遍只是让界面上的比较（比如「并入现有批次」的提示）和后端一致。
 *
 * **判断是不是 DF 一律比较原始值 `=== DF_CODE`，不要比显示名称**——显示名称随时会被改。
 *
 * 模块级缓存，所有组件共用一次请求；改了规则后调 `refreshColorLabel()`。
 * 取不到时退回 DF：显示原始值不会出错，只是没换名字。
 */
import { ref } from 'vue'
import { getStockAlertRules } from '../services/stockService'
import { getAuthUser } from '../services/authSession'

export const DF_CODE = 'DF'

const dfLabel = ref(DF_CODE)
let cachedForUserId: number | null = null
let inflight: Promise<void> | null = null

async function load(force = false) {
  const currentId = getAuthUser()?.id ?? null
  if (currentId == null) return
  if (cachedForUserId === currentId && !force) return
  if (!inflight) {
    inflight = getStockAlertRules()
      .then(rules => {
        dfLabel.value = rules.dfLabel || DF_CODE
        cachedForUserId = currentId
      })
      .catch(() => { /* 退回 DF，下次再取 */ })
      .finally(() => { inflight = null })
  }
  await inflight
}

/** 给人看的色号：DF 换成显示名称，其余原样；空值原样（各页面自己决定空值显示「—」还是留空） */
export function colorLabel(code: string | null | undefined): string {
  const text = String(code ?? '')
  return text === DF_CODE ? dfLabel.value : text
}

/** 录入框里填的色号：填的是显示名称（不分大小写）就换回 DF，其余去掉首尾空格原样返回，空值仍是空 */
export function toColorCode(input: string | null | undefined): string {
  const text = String(input ?? '').trim()
  if (text && text.toLowerCase() === dfLabel.value.toLowerCase()) return DF_CODE
  return text
}

export function useColorLabel() {
  void load()
  return {
    dfLabel,
    colorLabel,
    toColorCode,
    refreshColorLabel: () => load(true),
  }
}
