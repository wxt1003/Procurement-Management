/**
 * 库位选择器的纯逻辑：模糊搜索（支持去分隔符、去前导零、中文拼音首字母）、
 * 自动按前缀分组、智能推荐去重排序，以及多列网格的二维键盘导航。
 */

export interface LocationHint {
  name: string
  /** 来源标签，如「同款」「本车」「常用」 */
  tag?: string
}

export interface LocationGroup {
  title: string
  items: string[]
}

export interface HighlightParts {
  before: string
  hit: string
  after: string
}

export interface NavSection {
  kind: 'row' | 'grid'
  count: number
}

/** 分隔符归一化：去首尾空格、转大写、忽略空格 / 横线 / 下划线 / 斜杠 / 间隔号 */
export function normalizeLocationKey(value: string): string {
  return value.trim().toUpperCase().replace(/[\s\-_·/]+/g, '')
}

/** 去掉数字段前导零（A03 → A3、01 → 1、1区03 → 1区3；保留 0 和 10） */
export function stripLeadingZeros(key: string): string {
  return key.replace(/(\D|^)0+(?=\d)/g, '$1')
}

/* ── 中文拼音首字母（零外部依赖，基于 V8 / ICU zh-CN-u-co-pinyin 排序边界） ── */
const PINYIN_COLLATOR = new Intl.Collator('zh-CN-u-co-pinyin')
const PINYIN_BOUNDARIES = ['阿', '八', '擦', '哒', '妸', '发', '旮', '哈', '丌', '咔', '垃', '妈', '拿', '噢', '妑', '七', '呥', '仨', '他', '屲', '夕', '丫', '帀']
const PINYIN_LETTERS = 'ABCDEFGHJKLMNOPQRSTWXYZ'
const CJK_RE = /[\u4e00-\u9fa5]/
const pinyinCache = new Map<string, string>()

function charPinyinInitial(ch: string): string {
  if (!CJK_RE.test(ch)) return ch
  const cached = pinyinCache.get(ch)
  if (cached !== undefined) return cached
  let letter = ''
  for (let i = PINYIN_BOUNDARIES.length - 1; i >= 0; i -= 1) {
    if (PINYIN_COLLATOR.compare(ch, PINYIN_BOUNDARIES[i]) >= 0) {
      letter = PINYIN_LETTERS[i]
      break
    }
  }
  pinyinCache.set(ch, letter)
  return letter
}

/** 把名字里的汉字转为拼音首字母，保留英数字、去掉分隔符（例：「东区-03」→「DQ03」） */
export function pinyinInitials(value: string): string {
  const norm = normalizeLocationKey(value)
  let out = ''
  for (const ch of norm) out += charPinyinInitial(ch)
  return out
}

function isSubsequence(needle: string, haystack: string): boolean {
  if (!needle) return true
  let pos = 0
  for (let i = 0; i < haystack.length && pos < needle.length; i += 1) {
    if (haystack[i] === needle[pos]) pos += 1
  }
  return pos === needle.length
}

/**
 * 计算单个库位对查询词的匹配分档（越小越靠前，null = 不匹配）。
 * 0: 精确匹配（忽略大小写或分隔符）
 * 1: 去前导零精确匹配（a3 → A-03）或拼音首字母精确匹配（dq3 → 东区-03）
 * 2: 前缀匹配
 * 3: 包含匹配
 * 4: 按顺序子序列匹配（a12 → A区-1-2）
 */
function matchRank(name: string, rawQuery: string, normQuery: string, zeroQuery: string): number | null {
  const lowerName = name.toLowerCase()
  const normName = normalizeLocationKey(name)
  const zeroName = stripLeadingZeros(normName)
  const pyName = pinyinInitials(name)
  const pyZeroName = stripLeadingZeros(pyName)

  if (lowerName === rawQuery || normName === normQuery) return 0
  if (zeroName === zeroQuery || pyName === normQuery || pyZeroName === zeroQuery) return 1
  if (
    lowerName.startsWith(rawQuery)
    || normName.startsWith(normQuery)
    || zeroName.startsWith(normQuery)
    || pyName.startsWith(normQuery)
    || pyZeroName.startsWith(normQuery)
  ) return 2
  if (
    lowerName.includes(rawQuery)
    || normName.includes(normQuery)
    || zeroName.includes(normQuery)
    || pyName.includes(normQuery)
    || pyZeroName.includes(normQuery)
  ) return 3
  if (
    normQuery.length >= 2
    && (isSubsequence(normQuery, normName) || isSubsequence(normQuery, pyName))
  ) return 4
  return null
}

/** 按匹配度过滤并排序库位；同分档保持字典原有顺序 */
export function filterLocations(locations: string[], query: string): string[] {
  const rawQuery = query.trim().toLowerCase()
  if (!rawQuery) return [...locations]
  const normQuery = normalizeLocationKey(query)
  const zeroQuery = stripLeadingZeros(normQuery)
  if (!normQuery) return [...locations]

  const hits: Array<{ name: string; rank: number; index: number }> = []
  for (let i = 0; i < locations.length; i += 1) {
    const name = locations[i]
    const rank = matchRank(name, rawQuery, normQuery, zeroQuery)
    if (rank != null) hits.push({ name, rank, index: i })
  }
  hits.sort((a, b) => a.rank - b.rank || a.index - b.index)
  return hits.map(item => item.name)
}

/**
 * 失焦或直接提交时的精确对齐：只认唯一确定的写法（大小写、去分隔符、去前导零），
 * 不做模糊猜选，避免把半截输入误存成别的库位。
 */
export function resolveExactLocation(locations: string[], query: string): string | null {
  const raw = query.trim()
  if (!raw) return null
  const lower = raw.toLowerCase()
  const rawHit = locations.find(name => name.toLowerCase() === lower)
  if (rawHit) return rawHit

  const norm = normalizeLocationKey(raw)
  if (!norm) return null
  const normHits = locations.filter(name => normalizeLocationKey(name) === norm)
  if (normHits.length === 1) return normHits[0]

  const zero = stripLeadingZeros(norm)
  const zeroHits = locations.filter(name => stripLeadingZeros(normalizeLocationKey(name)) === zero)
  if (zeroHits.length === 1) return zeroHits[0]
  return null
}

/** 高亮直接命中的子串（忽略大小写）；靠拼音 / 去零命中的不高亮错字 */
export function highlightLocationParts(name: string, query: string): HighlightParts {
  const q = query.trim()
  if (!q) return { before: name, hit: '', after: '' }
  const at = name.toLowerCase().indexOf(q.toLowerCase())
  if (at < 0) return { before: name, hit: '', after: '' }
  return {
    before: name.slice(0, at),
    hit: name.slice(at, at + q.length),
    after: name.slice(at + q.length),
  }
}

/* ── 自动按前缀分组 ─────────────────────────────────────────── */

/** 触发自动分组的最少库位数：库位很少时直接平铺更清爽 */
const GROUP_MIN_TOTAL = 12

function extractPrefix(name: string): string {
  const clean = name.trim()
  if (!clean) return ''
  // 1. 显式分隔符：A-01 / 1区-02 / 北 12
  const sep = clean.match(/^([^\s\-_·/]+)[\s\-_·/]+.+/)
  if (sep) return sep[1]
  // 2. 分区关键字：A区01 / 东区1 / 1排02 / 二层3号
  const zone = clean.match(/^(.+?[区排架层栋库厅巷道]).+/)
  if (zone) return zone[1]
  // 3. 字母开头接数字：A01 / B12
  const alpha = clean.match(/^([A-Za-z]+)\d/)
  if (alpha) return alpha[1].toUpperCase()
  // 4. 短中文前缀接数字：东1 / 北门2
  const cn = clean.match(/^([\u4e00-\u9fa5]{1,3})\d/)
  if (cn) return cn[1]
  return ''
}

/**
 * 库位较多且命名有明显前缀规律时自动分组（保持首次出现顺序与字典内部顺序）；
 * 否则原样平铺成一组，不硬凑假分组。
 */
export function groupLocations(locations: string[]): LocationGroup[] {
  if (locations.length === 0) return []
  if (locations.length < GROUP_MIN_TOTAL) return [{ title: '', items: [...locations] }]

  const buckets = new Map<string, string[]>()
  for (const name of locations) {
    const prefix = extractPrefix(name)
    const list = buckets.get(prefix)
    if (list) list.push(name)
    else buckets.set(prefix, [name])
  }

  const validKeys = [...buckets.entries()]
    .filter(([key, items]) => key !== '' && items.length >= 2)
    .map(([key]) => key)

  if (validKeys.length < 2) return [{ title: '', items: [...locations] }]

  const validSet = new Set(validKeys)
  const groups: LocationGroup[] = validKeys.map(key => ({ title: key, items: buckets.get(key)! }))
  const leftovers = locations.filter(name => !validSet.has(extractPrefix(name)))
  if (leftovers.length) groups.push({ title: '其他', items: leftovers })
  return groups
}

/* ── 智能置顶（同款 / 本车 / 常用） ──────────────────────────── */

export function buildPinnedLocations(
  locations: string[],
  hints: LocationHint[],
  options: { exclude?: string[]; limit?: number } = {},
): LocationHint[] {
  const valid = new Set(locations)
  const skip = new Set(options.exclude ?? [])
  const limit = options.limit ?? 8
  const seen = new Set<string>()
  const result: LocationHint[] = []
  for (const hint of hints) {
    const name = hint.name.trim()
    if (!name || !valid.has(name) || skip.has(name) || seen.has(name)) continue
    seen.add(name)
    result.push({ name, tag: hint.tag })
    if (result.length >= limit) break
  }
  return result
}

/* ── 网格列数估算与二维键盘导航 ──────────────────────────────── */

function visualLength(text: string): number {
  let len = 0
  for (const ch of text) len += ch.charCodeAt(0) <= 0x7f ? 0.6 : 1
  return len
}

/** 绝大多数库位名较短时用 4 列提高信息密度，名字普遍偏长时改 3 列避免截断 */
export function gridColumnsFor(locations: string[]): 3 | 4 {
  if (locations.length === 0) return 4
  const sorted = locations.map(visualLength).sort((a, b) => a - b)
  const p85 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.85))]
  return p85 > 6.5 ? 3 : 4
}

/**
 * 在混合了「整行动作（row）」与「多列网格（grid）」的扁平列表中，
 * 按 ↑↓←→ 计算下一个高亮下标，支持跨分组保持列对齐。
 */
export function moveNavIndex(
  sections: NavSection[],
  current: number,
  direction: 'up' | 'down' | 'left' | 'right',
  cols: number,
): number {
  const nonEmpty: Array<{ kind: 'row' | 'grid'; start: number; count: number }> = []
  let cursor = 0
  for (const section of sections) {
    if (section.count > 0) {
      nonEmpty.push({ kind: section.kind, start: cursor, count: section.count })
      cursor += section.count
    }
  }
  const total = cursor
  if (total === 0) return -1
  if (current < 0 || current >= total) return 0

  if (direction === 'left') return Math.max(0, current - 1)
  if (direction === 'right') return Math.min(total - 1, current + 1)

  const si = nonEmpty.findIndex(s => current >= s.start && current < s.start + s.count)
  if (si < 0) return 0
  const sec = nonEmpty[si]
  const off = current - sec.start
  const step = Math.max(1, cols)

  if (direction === 'down') {
    if (sec.kind === 'row') return Math.min(total - 1, current + 1)
    const col = off % step
    if (off + step < sec.count) return sec.start + off + step
    const curRow = Math.floor(off / step)
    const lastRow = Math.floor((sec.count - 1) / step)
    if (curRow < lastRow) return sec.start + sec.count - 1
    const next = nonEmpty[si + 1]
    if (!next) return current
    return next.kind === 'grid' ? next.start + Math.min(col, next.count - 1) : next.start
  }

  // direction === 'up'
  if (sec.kind === 'row') return Math.max(0, current - 1)
  const col = off % step
  if (off - step >= 0) return sec.start + off - step
  const prev = nonEmpty[si - 1]
  if (!prev) return current
  if (prev.kind === 'row') return prev.start + prev.count - 1
  const prevLastRowStart = Math.floor((prev.count - 1) / step) * step
  return prev.start + Math.min(prevLastRowStart + col, prev.count - 1)
}
