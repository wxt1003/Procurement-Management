/**
 * 车次费用分摊的计算（原型 specs/002-inventory/prototypes/freight-allocation.html，2026-10-13 用户确认）。
 *
 * 一车货可能拉了几家供货商、几张采购单的货。车上的运费、下车费付给物流 / 司机 / 装卸工，不付供货商，
 * 所以分摊结果不改采购单价、不动应付，只进入库成本：入库单价默认 = 进价 + 上车费 + 每单位分摊。
 *
 * 某编号分到的费用 = 公共费用按比例分到的份额 + 这个编号自己的费用（固定金额，或每件 × 单价）。
 * · 公共费用按分分配，除不尽的零头给最后一行，保证分出去的合计正好等于费用
 * · 负数费用（抹零、优惠）不分摊，直接报错
 * · 每单位分摊 = 费用合计 ÷ 本车数量（进货记录的单位），四舍五入到分——库存流水的成本是整数分，
 *   所以记进成本的合计和费用会差几毛钱尾差，界面上写明
 *
 * 纯函数，前端弹窗实时计算和后端保存时复算用同一份，两边不会算出两个数。
 * 比例依据（重量 / 件数 / 数量 / 货款）的数值由前端按规格换算算好、用户可改，传进来就用。
 */

export type FreightBasis = 'weight' | 'box' | 'qty' | 'amount'
export type FreightOwnMode = 'none' | 'fixed' | 'rate'

export const FREIGHT_BASIS_LABELS: Record<FreightBasis, string> = {
  weight: '重量',
  box: '件数',
  qty: '数量',
  amount: '货款',
}

export interface FreightFeeInput {
  name: string
  amount: number
}

export interface FreightLineInput {
  /** 进货记录 id */
  recordId: number
  /** 本车数量（进货记录的单位），每单位分摊按它除 */
  qty: number
  /** 公共费用按比例分时这一行的依据值：重量 kg / 件数 / 数量 / 货款。null = 没有（比如没录重量） */
  basisValue: number | null
  /** 件数，「每件 × 单价」用。没有换算时前端按数量传 */
  boxes: number
  ownMode: FreightOwnMode
  /** 固定金额（元），或每件单价（元） */
  ownValue: number
}

export interface FreightLineResult {
  recordId: number
  /** 占比 0~1 */
  ratio: number
  /** 公共费用分到的（元） */
  share: number
  /** 自己的费用（元） */
  own: number
  /** 合计（元） */
  total: number
  /** 每单位分摊（元），已到分 */
  unitFee: number
}

export interface FreightResult {
  /** 公共费用合计 */
  pool: number
  /** 各行自己的费用合计 */
  ownTotal: number
  /** 本车费用 = pool + ownTotal */
  total: number
  /** 分到各行的合计，正常等于 total */
  allocated: number
  /** 按每单位（到分）× 数量 记进成本的合计，和 total 差的是尾差 */
  booked: number
  lines: FreightLineResult[]
  /** 按比例分时缺依据值的行 */
  missing: number[]
  /** 不能保存的原因，空数组 = 可以 */
  errors: string[]
}

const toCents = (value: number) => Math.round(value * 100)
export const roundMoney = (value: number) => Math.round(value * 100) / 100

/** 自己的费用：固定金额，或每件 × 单价 */
export function ownAmountOf(line: Pick<FreightLineInput, 'ownMode' | 'ownValue' | 'boxes'>): number {
  const value = Number(line.ownValue) || 0
  if (line.ownMode === 'fixed') return roundMoney(value)
  if (line.ownMode === 'rate') return roundMoney(value * (Number(line.boxes) || 0))
  return 0
}

export function allocateFreight(fees: FreightFeeInput[], lines: FreightLineInput[]): FreightResult {
  const errors: string[] = []
  if (!lines.length) errors.push('还没有选货')

  let poolCents = 0
  for (const fee of fees) {
    const amount = Number(fee.amount)
    if (!fee.name?.trim()) errors.push('费用名称不能为空')
    if (!Number.isFinite(amount) || amount < 0) errors.push(`「${fee.name || '费用'}」不能是负数：抹零、优惠不进成本`)
    else poolCents += toCents(amount)
  }
  for (const line of lines) {
    const value = Number(line.ownValue)
    if (line.ownMode !== 'none' && (!Number.isFinite(value) || value < 0)) errors.push('单独费用不能是负数')
    if (!(Number(line.qty) > 0)) errors.push('本车数量必须大于 0')
  }

  const bases = lines.map(line => {
    const value = line.basisValue == null ? NaN : Number(line.basisValue)
    return Number.isFinite(value) && value > 0 ? value : null
  })
  const missing = poolCents > 0 ? lines.filter((_, index) => bases[index] == null).map(line => line.recordId) : []
  const sumBasis = bases.reduce<number>((sum, value) => sum + (value ?? 0), 0)

  let left = poolCents
  const canSplit = poolCents > 0 && sumBasis > 0 && missing.length === 0
  const results = lines.map((line, index) => {
    let shareCents = 0
    if (canSplit) {
      shareCents = index === lines.length - 1 ? left : Math.round(poolCents * ((bases[index] ?? 0) / sumBasis))
      left -= shareCents
    }
    const share = shareCents / 100
    const own = ownAmountOf(line)
    const total = roundMoney(share + own)
    const qty = Number(line.qty) || 0
    return {
      recordId: line.recordId,
      ratio: sumBasis > 0 ? (bases[index] ?? 0) / sumBasis : 0,
      share,
      own,
      total,
      unitFee: qty > 0 ? roundMoney(total / qty) : 0,
    }
  })

  const pool = poolCents / 100
  const ownTotal = roundMoney(results.reduce((sum, line) => sum + line.own, 0))
  const total = roundMoney(pool + ownTotal)
  if (lines.length && poolCents > 0 && missing.length) errors.push(`${missing.length} 个编号缺比例依据（如没录重量），填上才能分`)
  if (lines.length && poolCents > 0 && !missing.length && !(sumBasis > 0)) errors.push('比例依据合计为 0，换一种分法')
  if (lines.length && !errors.length && total <= 0) errors.push('还没录费用')

  return {
    pool,
    ownTotal,
    total,
    allocated: roundMoney(results.reduce((sum, line) => sum + line.total, 0)),
    booked: roundMoney(results.reduce((sum, line, index) => sum + line.unitFee * (Number(lines[index].qty) || 0), 0)),
    lines: results,
    missing,
    errors,
  }
}
