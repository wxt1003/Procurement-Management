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
