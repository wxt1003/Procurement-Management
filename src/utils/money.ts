export interface MoneyFormatOptions {
  digits?: number
  emptyText?: string
  negativeStyle?: 'minus' | 'parentheses'
}

export function formatMoney(value: unknown, options: MoneyFormatOptions = {}) {
  const digits = options.digits ?? 2
  const amount = Number(value ?? 0)
  if (!Number.isFinite(amount)) return options.emptyText ?? '0.00'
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
