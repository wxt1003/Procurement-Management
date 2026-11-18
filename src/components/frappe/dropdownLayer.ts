const DEFAULT_DROPDOWN_LAYER = '12000'

/** 菜单传送到 body 后，与所属 PrimeVue 弹窗的遮罩在同一层比较。 */
export function dropdownLayer(trigger: HTMLElement): string {
  const mask = trigger.closest('.p-dialog-mask')
  if (!mask) return DEFAULT_DROPDOWN_LAYER

  const layer = Number.parseInt(getComputedStyle(mask).zIndex, 10)
  return Number.isFinite(layer) ? String(layer + 1) : DEFAULT_DROPDOWN_LAYER
}
