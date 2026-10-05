export interface MoneyFormatOptions {
  digits?: number
  emptyText?: string
  negativeStyle?: 'minus' | 'parentheses'
}

const MONEY_SCALE = 2
const MAX_POWER = 1000

export class MoneyValueError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MoneyValueError'
  }
}

/**
 * Convert a decimal yuan value to integer cents without binary floating-point
 * tolerance checks. Values exactly on a half-cent are rounded away from zero.
 */
export function moneyToCents(value: unknown) {
  if (value === undefined || value === null || value === '') return 0
  const text = String(value).trim()
  if (!text) return 0
  const match = text.match(/^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/)
  if (!match) throw new MoneyValueError('金额格式无效')

  const sign = match[1] === '-' ? -1n : 1n
  const integerPart = match[2] ?? '0'
  const fractionPart = match[3] ?? match[4] ?? ''
  const exponent = Number(match[5] ?? 0)
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > MAX_POWER) {
    throw new MoneyValueError('金额超出允许范围')
  }

  const coefficientText = `${integerPart}${fractionPart}`.replace(/^0+(?=\d)/, '') || '0'
  let coefficient = BigInt(coefficientText)
  if (coefficient === 0n) return 0
  const decimalPlaces = fractionPart.length - exponent
  const shift = MONEY_SCALE - decimalPlaces

  if (shift >= 0) {
    if (shift > MAX_POWER) throw new MoneyValueError('金额超出允许范围')
    coefficient *= 10n ** BigInt(shift)
  } else {
    const divisorPower = -shift
    if (divisorPower > MAX_POWER) throw new MoneyValueError('金额超出允许范围')
    const divisor = 10n ** BigInt(divisorPower)
    const quotient = coefficient / divisor
    const remainder = coefficient % divisor
    coefficient = quotient + (remainder * 2n >= divisor ? 1n : 0n)
  }

  const signed = sign * coefficient
  const cents = Number(signed)
  if (!Number.isSafeInteger(cents)) throw new MoneyValueError('金额超出允许范围')
  return cents
}

/**
 * 和 moneyToCents 一样按十进制换算，但非法输入（空串除外）返回 null 而不是抛错，
 * 给输入框这类「先算预览、提交时再校验」的场景用。
 * 不要用 Math.round(Number(x) * 100)：1.005 * 100 = 100.49999…，会少 1 分。
 */
export function tryMoneyToCents(value: unknown): number | null {
  try {
    return moneyToCents(value)
  } catch {
    return null
  }
}

export function centsToMoney(cents: number) {
  if (!Number.isSafeInteger(cents)) throw new MoneyValueError('分值必须是安全整数')
  return cents / 100
}

export function roundMoney(value: unknown) {
  return centsToMoney(moneyToCents(value))
}

export function sumMoney(values: Iterable<unknown>) {
  let totalCents = 0
  for (const value of values) {
    totalCents += moneyToCents(value)
    if (!Number.isSafeInteger(totalCents)) throw new MoneyValueError('金额合计超出允许范围')
  }
  return centsToMoney(totalCents)
}

export function compareMoney(left: unknown, right: unknown) {
  return Math.sign(moneyToCents(left) - moneyToCents(right))
}

export function isZeroMoney(value: unknown) {
  return moneyToCents(value) === 0
}

export function formatMoney(value: unknown, options: MoneyFormatOptions = {}) {
  const digits = options.digits ?? 2
  const rawAmount = Number(value ?? 0)
  if (!Number.isFinite(rawAmount)) return options.emptyText ?? '0.00'
  const amount = roundMoney(rawAmount)
  const abs = Math.abs(amount).toLocaleString('zh-CN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
  if (amount < 0) return options.negativeStyle === 'parentheses' ? `(${abs})` : `-${abs}`
  return abs
}

export function formatSignedMoney(value: unknown, options: MoneyFormatOptions = {}) {
  const amount = Number(value ?? 0)
  if (!Number.isFinite(amount)) return options.emptyText ?? '0.00'
  if (amount > 0) return `+${formatMoney(amount, options)}`
  return formatMoney(amount, options)
}

/** 人民币大写（单据合计栏用），整数分输入。负数前面加「负」 */
export function rmbUpper(cents: number): string {
  const D = '零壹贰叁肆伍陆柒捌玖'
  const U = ['', '拾', '佰', '仟']
  const B = ['', '万', '亿']
  const neg = cents < 0
  const abs = Math.abs(Math.round(cents))
  const yuan = Math.floor(abs / 100)
  const jiao = Math.floor((abs % 100) / 10)
  const fen = abs % 10
  const str = String(yuan)
  let text = ''
  let zero = false
  for (let i = 0; i < str.length; i += 1) {
    const digit = Number(str[i])
    const pos = str.length - 1 - i
    const unit = pos % 4
    if (digit === 0) zero = true
    else {
      if (zero && text) text += '零'
      zero = false
      text += D[digit] + U[unit]
    }
    // 万、亿段整段为 0 时不写段名（壹亿零伍元，而不是壹亿万零伍元）
    if (unit === 0 && pos > 0 && Number(str.slice(Math.max(0, i - 3), i + 1)) > 0) {
      text += B[pos / 4]
      zero = false
    }
  }
  if (!text) text = '零'
  text += '元'
  if (!jiao && !fen) text += '整'
  else {
    text += jiao ? `${D[jiao]}角` : '零'
    text += fen ? `${D[fen]}分` : '整'
  }
  return (neg ? '负' : '') + text
}
