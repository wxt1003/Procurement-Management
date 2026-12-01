import { useSpecProfiles } from './useSpecProfiles'
import { weightOf, type ConversionDisplay, type ConvertibleRow } from '../domain/specConversion'

/**
 * 销售单 / 退货单明细的换算：数量后面一个图标，悬停提示里给折合（`33箱1片`）和换算规则，表格不单列。
 * 出库单编辑、退货单编辑、单据查看页三处共用。
 *
 * · 只是展示，不参与任何金额、库存计算；录入口径还是原单位（片）。
 * · 除不尽（`33箱1片`）是正常情况，零头照实列出来，不当成异常标记。
 * · 没有换算资料就返回 null，调用方什么都不显示——规格资料还没补齐，不挂「无换算」占位。
 * · 提示用全局的 rich-tooltip 版式（styles/stat-tooltip.css），规格文字是用户录的，拼进 HTML 前要转义。
 */
export function useSalesConversion() {
  const { describeRow } = useSpecProfiles()

  function conversionOf(row: ConvertibleRow): ConversionDisplay | null {
    return describeRow(row)
  }

  /** withResult = false：还没填数量（退货编辑页），只给规则，不显示「0箱」 */
  function conversionTip(conversion: ConversionDisplay | null, withResult = true) {
    if (!conversion) return undefined
    const { profile, baseUnit, weightText, source } = conversion
    const rows: Array<[string, string]> = []
    if (withResult) rows.push(['折合', conversion.boxText])
    if (profile.sizeText) rows.push(['规格', profile.sizeText])
    rows.push(['换算', `${trimNumber(profile.subPerBase)}${profile.subUnit}/${baseUnit}`])
    if (profile.weightPerBase > 0) rows.push([`每${baseUnit}重量`, `${trimNumber(profile.weightPerBase)}kg`])
    if (withResult && weightText) rows.push(['本行重量', `约 ${weightText}`])
    const body = [
      '<div class="tt-title">换算</div>',
      ...rows.map(([label, value]) => `<div class="tt-row"><span class="tt-label">${escapeHtml(label)}</span><span class="tt-val tnum">${escapeHtml(value)}</span></div>`),
      source === 'bound' ? '<div class="tt-hint">该编号单独指定的换算规则</div>' : '',
    ].join('')
    return { value: `<div class="tt-card">${body}</div>`, escape: false, class: 'rich-tooltip', showDelay: 120 }
  }

  /**
   * 整单总重量（kg），只算有重量资料的行；数量为 0 的行不算。
   * missing = 有数量但没有重量资料（没有换算规格、或规格没录每箱重量）的行数，界面上要说清楚没算进去。
   */
  function totalWeightOf(rows: ConvertibleRow[]) {
    let kg = 0
    let counted = 0
    let missing = 0
    for (const row of rows) {
      if (!(Number(row.qty) > 0)) continue
      const conversion = describeRow(row)
      const weight = conversion ? weightOf(row.qty, row.unit, conversion.profile) : null
      if (weight === null) {
        missing += 1
      } else {
        kg += weight
        counted += 1
      }
    }
    return { kg: Math.round(kg * 10) / 10, counted, missing }
  }

  /** 统计区「总重量」那一行的显示：`约 1,234.5kg`，部分行没资料时注明几行没算 */
  function totalWeightView(rows: ConvertibleRow[]) {
    const { kg, counted, missing } = totalWeightOf(rows)
    if (!counted) {
      return { text: '—', title: missing ? '这些编号还没有录重量资料（商品资料库 → 规格换算）' : '' }
    }
    const text = `约 ${kg.toLocaleString('zh-CN', { maximumFractionDigits: 1 })}kg`
    return missing
      ? { text: `${text}（${missing} 行未计）`, title: `${missing} 行没有重量资料，没算进总重量（商品资料库 → 规格换算）` }
      : { text, title: '按规格换算里的每箱重量估算，仅供参考' }
  }

  return { conversionOf, conversionTip, totalWeightView }
}

function trimNumber(value: number) {
  return Number.isFinite(value) ? String(Math.round(value * 1000) / 1000) : '0'
}

function escapeHtml(text: string) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;')
}
