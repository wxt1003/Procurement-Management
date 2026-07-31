export function normalizeText(value: string | undefined) {
  return (value || '').trim().toLowerCase()
}
