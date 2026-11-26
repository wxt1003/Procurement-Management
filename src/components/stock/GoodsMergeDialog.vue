<script setup lang="ts">
/**
 * 编号合并工具（2026-10-15，原型 specs/002-inventory/prototypes/goods-merge-v1.html）。
 * 同一个货录成了几个编号时合成一个。三步：① 选编号并校验 → ② 调整合并后的数据 → ③ 核对确认。
 *
 * 规则在后端（backend/db/goodsMerge.ts），这里只做预览和提示，提交时后端会全部再校验一遍：
 * · 规格、供货商相同；品牌相同或被合并的为空；有未完成单据先拦下；只有管理员。
 * · 色号相同（不分大小写、不分仓库）逐个选「数量合并」或「改为新色号」。
 * · 合并后单价 = 保留编号这个色号的全部历史入库 + 本次合并调入（被合并批次现结存 × 它的加权平均成本），
 *   和系统批次成本的口径一致。
 */
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import Dialog from 'primevue/dialog'
import Button from 'primevue/button'
import { getGoodsMergeCandidates, mergeGoods, previewGoodsMerge } from '../../services/goodsMergeService'
import { useAppToast } from '../../composables/useAppToast'
import { useColorLabel } from '../../composables/useColorLabel'
import type { GoodsMergeCandidate, GoodsMergeGoods, GoodsMergePreview, GoodsMergeResult } from '../../types'

const props = defineProps<{ visible: boolean }>()
const emit = defineEmits<{ close: []; merged: [result: GoodsMergeResult] }>()

const router = useRouter()
const appToast = useAppToast()
const { colorLabel } = useColorLabel()

/* ── 状态 ── */
const step = ref<1 | 2 | 3>(1)
const query = ref('')
const candidates = ref<GoodsMergeCandidate[]>([])
const loadingCandidates = ref(false)
const onlyCompat = ref(false)
/** 选中的编号，按选择顺序；第一个是基准（决定规格和供货商） */
const picked = ref<GoodsMergeCandidate[]>([])
const preview = ref<GoodsMergePreview | null>(null)
const previewLoading = ref(false)
const targetId = ref<number | null>(null)
const useCustom = ref(false)
const customCode = ref('')
const choices = ref<Record<string, { mode: 'merge' | 'new'; code: string }>>({})
const ack = ref(false)
const merging = ref(false)
const result = ref<GoodsMergeResult | null>(null)

function reset() {
  step.value = 1
  query.value = ''
  onlyCompat.value = false
  picked.value = []
  preview.value = null
  targetId.value = null
  useCustom.value = false
  customCode.value = ''
  choices.value = {}
  ack.value = false
  merging.value = false
  result.value = null
}

watch(() => props.visible, value => {
  if (!value) return
  reset()
  void loadCandidates()
})

/* ── 第 1 步：候选列表（后端搜索） ── */
let searchTimer: ReturnType<typeof setTimeout> | null = null
let candidateSeq = 0
async function loadCandidates() {
  const seq = ++candidateSeq
  loadingCandidates.value = true
  try {
    const rows = await getGoodsMergeCandidates(query.value.trim())
    if (seq === candidateSeq) candidates.value = rows
  } catch (err) {
    if (seq === candidateSeq) appToast.error('编号列表加载失败', err)
  } finally {
    if (seq === candidateSeq) loadingCandidates.value = false
  }
}
function onQueryInput() {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => void loadCandidates(), 300)
}
function clearQuery() {
  query.value = ''
  void loadCandidates()
}

const pickedIds = computed(() => picked.value.map(g => g.id))
const base = computed(() => picked.value[0] ?? null)

/** 规格 / 供货商 / 品牌对不上的灰掉，并写明原因 */
function reasonOff(g: GoodsMergeCandidate) {
  if (!base.value || pickedIds.value.includes(g.id)) return ''
  if (g.spec !== base.value.spec) return `规格不同（${g.spec || '空'}）`
  if (g.supplierId !== base.value.supplierId) return `供货商不同（${g.supplierName || '空'}）`
  const brands = new Set(picked.value.map(p => p.brand).filter(Boolean))
  if (g.brand && brands.size && !brands.has(g.brand)) return `品牌不同（${g.brand}）`
  return ''
}

const visibleCandidates = computed(() => (onlyCompat.value && picked.value.length
  ? candidates.value.filter(g => !reasonOff(g))
  : candidates.value))

function togglePick(g: GoodsMergeCandidate) {
  if (reasonOff(g)) return
  picked.value = pickedIds.value.includes(g.id) ? picked.value.filter(p => p.id !== g.id) : [...picked.value, g]
  if (!picked.value.length) onlyCompat.value = false
}
function removePick(id: number) {
  picked.value = picked.value.filter(p => p.id !== id)
  if (!picked.value.length) onlyCompat.value = false
}
function clearPicked() {
  picked.value = []
  onlyCompat.value = false
}

/* 选中编号变了就重取预览：批次明细、未完成单据、已发出的报价单 */
let previewSeq = 0
watch(pickedIds, async ids => {
  targetId.value = null
  choices.value = {}
  if (ids.length === 0) {
    preview.value = null
    return
  }
  const seq = ++previewSeq
  previewLoading.value = true
  try {
    const data = await previewGoodsMerge(ids)
    if (seq === previewSeq) preview.value = data
  } catch (err) {
    if (seq === previewSeq) appToast.error('读取编号明细失败', err)
  } finally {
    if (seq === previewSeq) previewLoading.value = false
  }
})

/** 选中的编号（带批次明细），按选择顺序 */
const goods = computed<GoodsMergeGoods[]>(() => {
  const list = preview.value?.goods ?? []
  return pickedIds.value.map(id => list.find(g => g.id === id)).filter((g): g is GoodsMergeGoods => g != null)
})
const previewReady = computed(() => !previewLoading.value && goods.value.length === picked.value.length)
const goodsById = computed(() => new Map(goods.value.map(g => [g.id, g])))

/* 已选列表的「色号 · 结存 · 库位」：只有 1 个批次直接显示；2 个及以上显示「多个色号」，悬停 tooltip 按同样顺序纵向列出 */
function escapeHtml(text: unknown) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')
}
function cellsTooltip(g: GoodsMergeGoods) {
  // 跨仓库时库位前面带上仓库名，不然同名库位分不清
  const multiWh = new Set(g.cells.map(cell => cell.warehouseId)).size > 1
  const rows = g.cells.map(cell => {
    const loc = [multiWh ? cell.warehouseName : '', cell.location].filter(Boolean).join(' · ') || '—'
    return `<span class="tt-val">${escapeHtml(colorLabel(cell.colorCode))}</span><span class="tt-val tnum tt-num">${escapeHtml(cell.qty)}</span><span>${escapeHtml(loc)}</span>`
  }).join('')
  return {
    value: `<div class="tt-card"><div class="tt-title">${g.cells.length} 个批次 · 结存 ${escapeHtml(g.qty)}</div>`
      + `<div class="tt-grid"><span class="tt-head">色号</span><span class="tt-head tt-num">结存</span><span class="tt-head">库位</span>${rows}</div></div>`,
    escape: false,
    class: 'rich-tooltip',
    showDelay: 120,
  }
}

interface CheckItem { cls: 'ok' | 'bad' | 'info'; text: string; desc?: string; docs?: Array<{ text: string; route: string }> }
const checks = computed<{ ok: boolean; items: CheckItem[] }>(() => {
  const list = goods.value
  if (picked.value.length < 2 || !previewReady.value) return { ok: false, items: [] }
  const items: CheckItem[] = []
  const specs = new Set(list.map(g => g.spec))
  const sups = new Set(list.map(g => g.supplierId))
  const brands = [...new Set(list.map(g => g.brand).filter(Boolean))]
  items.push(specs.size === 1 ? { cls: 'ok', text: `规格一致：${list[0].spec || '空'}` } : { cls: 'bad', text: '规格不一致' })
  items.push(sups.size === 1 ? { cls: 'ok', text: `供货商一致：${list[0].supplierName || '空'}` } : { cls: 'bad', text: '供货商不一致' })
  if (brands.length > 1) {
    items.push({ cls: 'bad', text: `品牌不一致：${brands.join('、')}`, desc: '品牌只能相同，或者被合并的品牌为空' })
  } else {
    const empty = list.filter(g => !g.brand).map(g => g.code)
    items.push({
      cls: 'ok',
      text: brands.length ? `品牌：${brands[0]}` : '品牌：都为空',
      desc: brands.length && empty.length ? `${empty.join('、')} 品牌为空，合并后自动补为「${brands[0]}」` : undefined,
    })
  }
  const pending = preview.value?.pending ?? []
  const codeOf = (id: number) => list.find(g => g.id === id)?.code ?? ''
  items.push(pending.length
    ? {
        cls: 'bad', text: `有 ${pending.length} 张未完成单据，处理完（审核 / 过账 / 删除）才能合并`,
        docs: pending.map(doc => ({ text: `${codeOf(doc.goodsId)}：${doc.text}`, route: doc.route })),
      }
    : { cls: 'ok', text: '没有未完成单据', desc: '待审核进货、未提完采购单、销售单 / 盘点单 / 报价单草稿都没有引用这些编号' })
  const quotes = list.reduce((n, g) => n + g.issuedQuotes, 0)
  if (quotes) items.push({ cls: 'info', text: `${quotes} 张已发出的报价单用过这些编号`, desc: '合并后关联改到保留的编号，单上印的编号不变' })
  return { ok: items.every(item => item.cls !== 'bad'), items }
})

function openDoc(route: string) {
  emit('close')
  void router.push(route)
}

/* ── 第 2 步：保留哪个、色号怎么处理 ── */
const keepGoods = computed<GoodsMergeGoods | null>(() => {
  const list = goods.value
  if (!list.length) return null
  return list.find(g => g.id === targetId.value) ?? list.find(g => g.brand) ?? list[0]
})
const others = computed(() => goods.value.filter(g => g.id !== keepGoods.value?.id))
const finalCode = computed(() => (useCustom.value ? customCode.value.trim() : keepGoods.value?.code ?? ''))
const finalBrand = computed(() => goods.value.find(g => g.brand)?.brand ?? '')

function pickTarget(id: number | 'custom') {
  if (id === 'custom') {
    useCustom.value = true
  } else {
    useCustom.value = false
    targetId.value = id
  }
  choices.value = {}
}
function pickKeepBase(id: number) {
  targetId.value = id
  choices.value = {}
}

const colorKey = (color: string) => color.trim().toUpperCase()
const choiceKey = (key: string, goodsId: number) => `${key}__${goodsId}`
/** 只读：计算属性里调用，不能顺手写状态。条目由下面的 watch 建好，模板里的 v-model 才有对象可绑 */
function choiceOf(key: string, goodsId: number) {
  return choices.value[choiceKey(key, goodsId)] ?? { mode: 'merge' as const, code: '' }
}

interface BatchRow { goods: GoodsMergeGoods; isKeep: boolean; cell: GoodsMergeGoods['cells'][number] }
interface BatchGroup { key: string; color: string; rows: BatchRow[]; conflict: boolean }
/** 按色号（不分大小写）归组，保留编号的批次排前面 */
const batchGroups = computed<BatchGroup[]>(() => {
  const keep = keepGoods.value
  if (!keep) return []
  const map = new Map<string, BatchGroup>()
  for (const g of [keep, ...others.value]) {
    for (const cell of g.cells) {
      const key = colorKey(cell.colorCode)
      const group = map.get(key) ?? { key, color: cell.colorCode, rows: [], conflict: false }
      group.rows.push({ goods: g, isKeep: g.id === keep.id, cell })
      map.set(key, group)
    }
  }
  return [...map.values()].map(group => ({ ...group, conflict: new Set(group.rows.map(r => r.goods.id)).size > 1 }))
})

// 色号相同的每个被合并批次一条选择，默认数量合并
watch(batchGroups, groups => {
  for (const group of groups) {
    if (!group.conflict) continue
    for (const row of group.rows) {
      const k = choiceKey(group.key, row.goods.id)
      if (!row.isKeep && !choices.value[k]) choices.value[k] = { mode: 'merge', code: '' }
    }
  }
}, { immediate: true })

/** 合并后每个色号的结存、单价、库位，按仓库拆行 */
interface ResultRow { color: string; warehouseName: string; qty: number; avg: number | null; locs: string[]; from: string[]; formula: string }
const resultRows = computed<ResultRow[]>(() => {
  const byColor = new Map<string, {
    color: string; iq: number; ic: number; parts: string[]; keepCounted: boolean
    wh: Map<string, { qty: number; locs: string[]; from: string[] }>
  }>()
  for (const group of batchGroups.value) {
    for (const row of group.rows) {
      let color = group.color
      if (!row.isKeep && group.conflict) {
        const choice = choiceOf(group.key, row.goods.id)
        if (choice.mode === 'new') color = choice.code.trim().toUpperCase() || '（未填）'
      }
      const entry = byColor.get(colorKey(color))
        ?? { color, iq: 0, ic: 0, parts: [] as string[], keepCounted: false, wh: new Map() }
      byColor.set(colorKey(color), entry)
      const cell = row.cell
      if (row.isKeep) {
        // 保留编号：这个色号全部历史入库（各仓库同一个批次，只算一次）
        if (!entry.keepCounted && cell.inboundQty > 0) {
          entry.iq += cell.inboundQty
          entry.ic += cell.inboundCostCents
          entry.parts.push(`${row.goods.code} 历史入库 ${cell.inboundQty}×${yuan(cell.avgCostCents)}`)
        }
        entry.keepCounted = true
      } else if (cell.avgCostCents != null && cell.qty > 0) {
        entry.iq += cell.qty
        entry.ic += cell.qty * cell.avgCostCents
        entry.parts.push(`${row.goods.code} 现结存 ${cell.qty}×${yuan(cell.avgCostCents)}`)
      }
      const slot = entry.wh.get(cell.warehouseName) ?? { qty: 0, locs: [] as string[], from: [] as string[] }
      slot.qty = round(slot.qty + cell.qty)
      if (cell.location && !slot.locs.includes(cell.location)) slot.locs.push(cell.location)
      slot.from.push(`${row.goods.code} (${cell.qty})`)
      entry.wh.set(cell.warehouseName, slot)
    }
  }
  const rows: ResultRow[] = []
  for (const entry of byColor.values()) {
    const avg = entry.iq > 0 ? entry.ic / entry.iq : null
    const formula = entry.parts.length > 1
      ? `加权平均：(${entry.parts.join(' + ')}) ÷ ${round(entry.iq)} = ${yuan(avg)}`
      : entry.parts[0] ? `沿用原批次成本：${entry.parts[0]}` : ''
    for (const [warehouseName, slot] of entry.wh) {
      rows.push({ color: entry.color, warehouseName, qty: slot.qty, avg, locs: slot.locs, from: slot.from, formula })
    }
  }
  return rows
})
const resultByColor = computed(() => {
  const map = new Map<string, { qty: number; avg: number | null }>()
  for (const row of resultRows.value) {
    const key = colorKey(row.color)
    const hit = map.get(key)
    map.set(key, { qty: round((hit?.qty ?? 0) + row.qty), avg: row.avg })
  }
  return map
})

/** 新色号校验：不能为空、不能撞上已有色号（那等于数量合并）、不能和别的新色号重复 */
const colorErrors = computed(() => {
  const errs: Record<string, string> = {}
  const existing = new Set(batchGroups.value.map(group => group.key))
  const used = new Map<string, string>()
  for (const group of batchGroups.value) {
    if (!group.conflict) continue
    for (const row of group.rows) {
      if (row.isKeep) continue
      const choice = choiceOf(group.key, row.goods.id)
      if (choice.mode !== 'new') continue
      const key = choiceKey(group.key, row.goods.id)
      const code = choice.code.trim().toUpperCase()
      if (!code) errs[key] = '请填写新色号'
      else if (existing.has(code)) errs[key] = `色号 ${code} 已存在，相同色号请选「数量合并」`
      else if (used.has(code)) errs[key] = `和 ${used.get(code)} 改的新色号重复`
      else used.set(code, row.goods.code)
    }
  }
  return errs
})
const codeError = computed(() => (useCustom.value && !customCode.value.trim() ? '请填写自定义新编号' : ''))
const step2Blocked = computed(() => Object.keys(colorErrors.value).length > 0 || Boolean(codeError.value))

/** 同一个色号原来在不同库位：合并后提醒去核对库位 */
const multiLocColors = computed(() => resultRows.value.filter(row => row.locs.length > 1))

/* ── 第 3 步 ── */
const movedCells = computed(() => others.value.reduce((n, g) => n + g.cells.length, 0))
const renamedColors = computed(() => {
  const list: string[] = []
  for (const group of batchGroups.value) {
    if (!group.conflict) continue
    for (const row of group.rows) {
      if (row.isKeep) continue
      const choice = choiceOf(group.key, row.goods.id)
      if (choice.mode === 'new') list.push(`${row.goods.code} 的色号 ${colorLabel(group.color)} → ${choice.code.trim().toUpperCase()}`)
    }
  }
  return [...new Set(list)]
})
const issuedQuotes = computed(() => others.value.reduce((n, g) => n + g.issuedQuotes, 0))
const totalQty = computed(() => round(resultRows.value.reduce((n, row) => n + row.qty, 0)))

async function submit() {
  const keep = keepGoods.value
  if (!keep || merging.value) return
  merging.value = true
  try {
    const payload = {
      goodsIds: pickedIds.value,
      targetId: keep.id,
      newCode: useCustom.value ? customCode.value.trim() : undefined,
      choices: batchGroups.value.flatMap(group => group.conflict
        ? group.rows.filter(row => !row.isKeep).map(row => {
          const choice = choiceOf(group.key, row.goods.id)
          return { goodsId: row.goods.id, colorCode: row.cell.colorCode, mode: choice.mode, newColor: choice.mode === 'new' ? choice.code.trim() : undefined }
        })
        : []),
    }
    result.value = await mergeGoods(payload)
    emit('merged', result.value)
  } catch (err) {
    appToast.error('合并失败', err)
  } finally {
    merging.value = false
  }
}

function goStep(next: 1 | 2 | 3) {
  step.value = next
  ack.value = false
}

/* ── 显示 ── */
function round(value: number) {
  return Math.round(value * 10000) / 10000
}
function yuan(cents: number | null | undefined) {
  return cents == null ? '—' : `¥${(cents / 100).toFixed(2)}`
}
const STEP_NAMES = ['选择编号', '调整数据', '确认合并'] as const
</script>

<template>
  <Dialog
    :visible="visible" modal :draggable="false" :dismissable-mask="false"
    :style="{ width: '920px', maxWidth: 'calc(100vw - 32px)' }"
    class="gm-dialog"
    :pt="{ header: { class: 'gm-dlg-hd' }, content: { class: 'gm-dlg-ct' }, footer: { class: 'gm-dlg-ft' } }"
    @update:visible="(value: boolean) => { if (!value) emit('close') }"
  >
    <template #header>
      <div class="gm-hd">
        <span class="gm-title">编号合并工具</span>
        <span class="gm-steps">
          <template v-for="(name, index) in STEP_NAMES" :key="name">
            <span v-if="index" class="gm-step-bar" />
            <button
              type="button" class="gm-step"
              :class="{ on: !result && step === index + 1, done: result || step > index + 1 }"
              :disabled="Boolean(result) || step <= index + 1"
              :title="!result && step > index + 1 ? `返回第 ${index + 1} 步` : undefined"
              @click="goStep((index + 1) as 1 | 2 | 3)"
            >
              <i><FluentIcon v-if="result || step > index + 1" name="checkmark" :size="10" /><template v-else>{{ index + 1 }}</template></i>{{ name }}
            </button>
          </template>
        </span>
      </div>
    </template>

    <!-- ── 完成 ── -->
    <div v-if="result" class="gm-finish">
      <div class="gm-finish-icon"><FluentIcon name="checkmark" :size="24" /></div>
      <b>已合并为 {{ result.code }}</b>
      <div>共合并 {{ picked.length }} 个编号，转移 {{ result.movedCells }} 个批次。</div>
      <div class="muted gm-xs">库存台账已刷新；出入库流水里可以看到这次的合并调出 / 合并调入。</div>
    </div>

    <!-- ── 第 1 步：选编号 ── -->
    <div v-else-if="step === 1" class="gm-body">
      <section>
        <div class="gm-sec-head">
          <p class="gm-sec-title">选择要合并的编号 <small>至少 2 个 · 第 1 个选中的作为基准（决定规格和供货商）</small></p>
          <label v-if="picked.length" class="gm-toggle"><input v-model="onlyCompat" type="checkbox">仅看可合并项</label>
        </div>
        <div class="gm-search">
          <FluentIcon name="search" :size="14" class="gm-search-icon" />
          <input v-model="query" class="gm-input" placeholder="搜索编号 / 品牌 / 规格 / 供货商" @input="onQueryInput">
          <button v-if="query" type="button" class="gm-search-clear" title="清空搜索" @click="clearQuery">×</button>
        </div>
        <div class="gm-list">
          <table class="gm-tbl">
            <thead>
              <tr><th class="gm-col-chk"></th><th>编号</th><th>规格</th><th>品牌</th><th>供货商</th><th class="num gm-col-batch">批次</th><th class="num">结存</th><th class="gm-col-state">状态</th></tr>
            </thead>
            <tbody>
              <tr v-if="loadingCandidates && !candidates.length"><td colspan="8" class="gm-empty-cell">正在加载…</td></tr>
              <tr v-else-if="!visibleCandidates.length">
                <td colspan="8" class="gm-empty-cell">{{ query ? '没有匹配的编号' : '没有在库的编号，可以输入编号查找' }}</td>
              </tr>
              <tr
                v-for="g in visibleCandidates" :key="g.id" class="gm-pick"
                :class="{ 'is-sel': pickedIds.includes(g.id), 'is-off': reasonOff(g) }"
                :title="reasonOff(g) || undefined" @click="togglePick(g)"
              >
                <td><input type="checkbox" :checked="pickedIds.includes(g.id)" :disabled="Boolean(reasonOff(g))" @click.stop="togglePick(g)"></td>
                <td class="gm-code">{{ g.code }} <span v-if="base?.id === g.id" class="gm-tag is-brand">基准</span></td>
                <td>{{ g.spec || '—' }}</td>
                <td :class="{ muted: !g.brand }">{{ g.brand || '—' }}</td>
                <td>{{ g.supplierName || '—' }}</td>
                <td class="num" :class="{ muted: !g.batches }">{{ g.batches }}</td>
                <td class="num">{{ g.qty }}</td>
                <td>
                  <span v-if="reasonOff(g)" class="gm-tag is-off">{{ reasonOff(g) }}</span>
                  <span v-else-if="picked.length && !pickedIds.includes(g.id)" class="gm-tag is-ok">可合并</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <div class="gm-sec-head">
          <p class="gm-sec-title">已选 {{ picked.length }} 个编号</p>
          <Button v-if="picked.length" size="small" severity="secondary" text @click="clearPicked">清空已选</Button>
        </div>
        <div v-if="!picked.length" class="gm-empty-box">在上面的列表里点选至少 2 个要合并的编号</div>
        <table v-else class="gm-tbl gm-boxed">
          <thead><tr><th>编号</th><th>规格</th><th>品牌</th><th>供货商</th><th>色号 · 结存 · 库位</th><th class="gm-col-act">操作</th></tr></thead>
          <tbody>
            <tr v-for="(g, index) in picked" :key="g.id">
              <td class="gm-code">{{ g.code }} <span v-if="index === 0" class="gm-tag is-brand" title="规格与供货商以此编号为准">基准</span></td>
              <td>{{ g.spec || '—' }}</td>
              <td :class="{ muted: !g.brand }">{{ g.brand || '—' }}</td>
              <td>{{ g.supplierName || '—' }}</td>
              <td>
                <template v-if="goodsById.get(g.id)">
                  <span v-if="!goodsById.get(g.id)!.cells.length" class="muted">没有结存</span>
                  <span v-else-if="goodsById.get(g.id)!.cells.length === 1" class="gm-cell">
                    <span class="gm-badge" :class="{ 'is-df': goodsById.get(g.id)!.cells[0].colorCode === 'DF' }">{{ colorLabel(goodsById.get(g.id)!.cells[0].colorCode) }}</span>
                    <b class="tnum">{{ goodsById.get(g.id)!.cells[0].qty }}</b><span v-if="goodsById.get(g.id)!.cells[0].location" class="muted">({{ goodsById.get(g.id)!.cells[0].location }})</span>
                  </span>
                  <span v-else v-tooltip.top="cellsTooltip(goodsById.get(g.id)!)" class="gm-multi">
                    多个色号<FluentIcon name="error-circle" :size="14" class="gm-multi-ic" />
                  </span>
                </template>
                <span v-else class="muted">…</span>
              </td>
              <td>
                <button type="button" class="gm-icon-btn" title="移除" aria-label="移除" @click="removePick(g.id)">
                  <FluentIcon name="delete" :size="14" />
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </section>

      <section v-if="checks.items.length">
        <p class="gm-sec-title gm-mb8">合并条件校验</p>
        <div class="gm-checks">
          <div v-for="item in checks.items" :key="item.text" class="gm-chk" :class="`is-${item.cls}`">
            <span class="gm-chk-ic">{{ item.cls === 'ok' ? '✓' : item.cls === 'bad' ? '!' : 'i' }}</span>
            <span class="gm-chk-t">
              <span class="gm-chk-text">{{ item.text }}</span>
              <span v-if="item.desc" class="gm-chk-d">{{ item.desc }}</span>
              <ul v-if="item.docs" class="gm-docs">
                <li v-for="doc in item.docs" :key="doc.text">
                  <span>{{ doc.text }}</span>
                  <Button size="small" severity="secondary" outlined @click="openDoc(doc.route)">去处理</Button>
                </li>
              </ul>
            </span>
          </div>
        </div>
      </section>
    </div>

    <!-- ── 第 2 步：调整数据 ── -->
    <div v-else-if="step === 2 && keepGoods" class="gm-body">
      <section>
        <p class="gm-sec-title gm-mb8">1. 合并后的编号</p>
        <div class="gm-targets">
          <label v-for="g in goods" :key="g.id" class="gm-opt" :class="{ on: !useCustom && keepGoods.id === g.id }">
            <span class="gm-opt-top">
              <input type="radio" name="gm-target" :checked="!useCustom && keepGoods.id === g.id" @change="pickTarget(g.id)">
              <span class="gm-code">{{ g.code }}</span>
              <span v-if="!useCustom && keepGoods.id === g.id" class="gm-tag is-brand gm-ml-auto">保留档案</span>
            </span>
            <span class="gm-opt-sub">品牌：{{ g.brand || '空' }} · 现结存 {{ g.qty }}</span>
          </label>
          <label class="gm-opt" :class="{ on: useCustom }">
            <span class="gm-opt-top">
              <input type="radio" name="gm-target" :checked="useCustom" @change="pickTarget('custom')">
              <span>自定义新编号</span>
              <input v-model="customCode" class="gm-opt-input" placeholder="输入新编号" @focus="useCustom = true">
            </span>
            <span class="gm-opt-sub">把保留的那条档案改成这个编号</span>
          </label>
        </div>
        <div v-if="useCustom" class="gm-keep-picker">
          <span class="muted">以哪个原编号的商品档案（售价、规格换算、备注）为准？</span>
          <label v-for="g in goods" :key="g.id">
            <input type="radio" name="gm-keep" :checked="keepGoods.id === g.id" @change="pickKeepBase(g.id)">{{ g.code }}<template v-if="g.brand">（{{ g.brand }}）</template>
          </label>
        </div>
        <div v-if="codeError" class="gm-err">{{ codeError }}</div>
        <div class="gm-hint">
          保留 <b>{{ keepGoods.code }}</b> 的商品档案（各价位售价、规格换算、备注都以它为准）<template v-if="useCustom && finalCode">，编号改为 <b>{{ finalCode }}</b></template>；
          其余编号（<b>{{ others.map(g => g.code).join('、') }}</b>）的库存转进来后档案删除。<br>
          合并后：品牌 <b>{{ finalBrand || '为空' }}</b> · 规格 <b>{{ keepGoods.spec || '空' }}</b> · 供货商 <b>{{ keepGoods.supplierName || '空' }}</b>
        </div>
      </section>

      <section>
        <p class="gm-sec-title gm-mb8">2. 批次（色号）处理 <small>色号相同的选「数量合并」（单价加权平均）或「改为新色号」</small></p>
        <div v-if="!batchGroups.length" class="gm-empty-box">这些编号都没有结存，合并时不用转移库存</div>
        <div v-for="group in batchGroups" :key="group.key" class="gm-grp" :class="{ 'has-conflict': group.conflict }">
          <div class="gm-grp-head">
            <span class="gm-badge" :class="{ 'is-df': group.color === 'DF' }">{{ colorLabel(group.color) }}</span>
            <span v-if="group.conflict" class="gm-tag is-warn">色号相同 · 选择处理方式</span>
            <span v-else class="muted">只有 {{ group.rows[0].goods.code }} 有这个色号，直接{{ group.rows[0].isKeep ? '保留' : '转入' }}</span>
            <span class="gm-grp-res">
              <template v-if="resultByColor.get(group.key)">
                合并后 结存 <b class="tnum">{{ resultByColor.get(group.key)!.qty }}</b> · 单价 <b class="tnum">{{ yuan(resultByColor.get(group.key)!.avg) }}</b>
              </template>
              <span v-else class="muted">都改成了新色号</span>
            </span>
          </div>
          <table class="gm-tbl">
            <thead><tr><th>来源编号</th><th>仓库</th><th>库位</th><th class="num">现结存</th><th class="num">原加权单价</th><th class="gm-col-how">处理方式</th></tr></thead>
            <tbody>
              <tr v-for="row in group.rows" :key="`${row.goods.id}-${row.cell.warehouseId}`">
                <td class="gm-code">{{ row.goods.code }} <span v-if="row.isKeep" class="gm-tag is-brand">保留</span></td>
                <td>{{ row.cell.warehouseName }}</td>
                <td :class="{ muted: !row.cell.location }">{{ row.cell.location || '—' }}</td>
                <td class="num">{{ row.cell.qty }}</td>
                <td class="num">{{ yuan(row.cell.avgCostCents) }}</td>
                <td>
                  <span v-if="row.isKeep" class="muted">保留原批次</span>
                  <span v-else-if="!group.conflict" class="muted">直接转入</span>
                  <template v-else>
                    <span class="gm-how">
                      <label><input v-model="choiceOf(group.key, row.goods.id).mode" type="radio" value="merge">数量合并</label>
                      <label><input v-model="choiceOf(group.key, row.goods.id).mode" type="radio" value="new">改为新色号</label>
                      <input
                        v-if="choiceOf(group.key, row.goods.id).mode === 'new'"
                        v-model="choiceOf(group.key, row.goods.id).code"
                        class="gm-newc" :class="{ 'is-bad': colorErrors[choiceKey(group.key, row.goods.id)] }"
                        placeholder="新色号"
                      >
                    </span>
                    <div v-if="colorErrors[choiceKey(group.key, row.goods.id)]" class="gm-err">{{ colorErrors[choiceKey(group.key, row.goods.id)] }}</div>
                  </template>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section v-if="resultRows.length">
        <p class="gm-sec-title gm-mb8">3. 合并后的库存预览 <small>鼠标悬停单价可看算式</small></p>
        <table class="gm-tbl gm-boxed">
          <thead><tr><th>合并后编号</th><th>色号</th><th>仓库</th><th>库位</th><th class="num">合并后结存</th><th class="num">单价（加权平均）</th><th>来源</th></tr></thead>
          <tbody>
            <tr v-for="row in resultRows" :key="`${row.color}-${row.warehouseName}`">
              <td class="gm-code">{{ finalCode || '（待输入）' }}</td>
              <td><span class="gm-badge" :class="{ 'is-df': row.color === 'DF' }">{{ colorLabel(row.color) }}</span></td>
              <td>{{ row.warehouseName }}</td>
              <td :class="{ muted: !row.locs.length }">
                {{ row.locs.join(' / ') || '—' }}
                <span v-if="row.locs.length > 1" class="gm-tag is-warn" title="原批次放在不同库位，合并后去台账核对、统一库位">多库位</span>
              </td>
              <td class="num"><b>{{ row.qty }}</b></td>
              <td class="num"><span :class="{ 'gm-formula': row.formula }" :title="row.formula || undefined">{{ yuan(row.avg) }}</span></td>
              <td class="muted">{{ row.from.join(' + ') }}</td>
            </tr>
          </tbody>
        </table>
      </section>
    </div>

    <!-- ── 第 3 步：核对确认 ── -->
    <div v-else-if="step === 3 && keepGoods" class="gm-body">
      <section>
        <p class="gm-sec-title gm-mb8">合并变更总览</p>
        <div class="gm-flow">
          <div class="gm-flow-col">
            <div class="gm-flow-card">
              <div class="gm-flow-row"><span class="gm-code">{{ keepGoods.code }}</span><span class="gm-tag is-brand">保留档案</span></div>
              <div class="muted gm-xs">原结存 {{ keepGoods.qty }} · 售价与规格换算以它为准</div>
            </div>
            <div v-for="g in others" :key="g.id" class="gm-flow-card is-del">
              <div class="gm-flow-row"><span class="gm-code gm-strike">{{ g.code }}</span><span class="gm-tag is-off">转出后删除档案</span></div>
              <div class="muted gm-xs">调出结存 {{ g.qty }}（{{ g.cells.length }} 个批次）</div>
            </div>
          </div>
          <div class="gm-flow-arrow"><FluentIcon name="arrow-right" :size="20" /></div>
          <div class="gm-flow-card is-final">
            <div class="gm-flow-row"><span class="gm-code gm-final-code">{{ finalCode }}</span><span class="gm-tag is-ok">合并后的编号</span></div>
            <div class="gm-xs gm-final-meta">
              <div>品牌 / 规格：<b>{{ finalBrand || '—' }}</b> · <b>{{ keepGoods.spec || '—' }}</b></div>
              <div>供货商：<b>{{ keepGoods.supplierName || '—' }}</b></div>
              <div class="gm-final-batches">
                合并后批次（共 <b>{{ totalQty }}</b>）：<br>
                <span v-for="row in resultRows" :key="`${row.color}-${row.warehouseName}`" class="gm-final-batch">
                  <span class="gm-badge" :class="{ 'is-df': row.color === 'DF' }">{{ colorLabel(row.color) }}</span>
                  <b>{{ row.qty }}</b> @{{ yuan(row.avg) }}
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section>
        <p class="gm-sec-title gm-mb8">合并时会</p>
        <ul class="gm-will">
          <li>今天记 <b>{{ movedCells }}</b> 笔「合并调出」（{{ others.map(g => g.code).join('、') }}）和 <b>{{ movedCells }}</b> 笔「合并调入」（<b>{{ finalCode }}</b>），带原批次的加权成本，不算盘盈亏、不影响毛利</li>
          <li v-if="renamedColors.length">改色号：<b>{{ renamedColors.join('；') }}</b>，库位跟着带过去</li>
          <li v-if="multiLocColors.length">多库位提醒：色号 <b>{{ multiLocColors.map(row => `${colorLabel(row.color)}（${row.locs.join(' / ')}）`).join('、') }}</b> 原来放在不同库位，合并后去台账核对库位</li>
          <li v-if="useCustom">商品档案改名：<b>{{ keepGoods.code }}</b> → <b>{{ finalCode }}</b></li>
          <li v-if="finalBrand && !keepGoods.brand">补品牌：商品档案 <b>{{ keepGoods.code }}</b> 的品牌补为「<b>{{ finalBrand }}</b>」</li>
          <li>删除商品档案：<b>{{ others.map(g => g.code).join('、') }}</b>（各价位售价以保留档案为准）</li>
          <li v-if="issuedQuotes">已发出的 <b>{{ issuedQuotes }}</b> 张报价单改挂到 <b>{{ finalCode }}</b>，单上印的编号不变</li>
          <li>过去的进货记录、销售单、出入库流水都保留原编号；在流水页点「来自 / 并入」可以互相跳转</li>
        </ul>
      </section>

      <div class="gm-danger">
        <div><b>合并后不能撤销</b>：被合并的商品档案会被删除，库存并入 <b>{{ finalCode }}</b>。</div>
        <label><input v-model="ack" type="checkbox"> 我已核对以上编号、色号和单价，确认合并</label>
      </div>
    </div>

    <template #footer>
      <div class="gm-foot">
        <template v-if="result">
          <span class="gm-sp" />
          <Button size="small" @click="emit('close')">完成</Button>
        </template>
        <template v-else-if="step === 1">
          <span class="gm-msg" :class="{ 'is-ok': picked.length >= 2 && checks.ok, 'is-err': picked.length >= 2 && previewReady && !checks.ok }">
            <template v-if="picked.length < 2">至少选 2 个编号</template>
            <template v-else-if="!previewReady">正在读取编号明细…</template>
            <template v-else-if="checks.ok">✓ 合并条件都满足</template>
            <template v-else>有条件不满足，暂时不能合并</template>
          </span>
          <span class="gm-sp" />
          <Button size="small" severity="secondary" outlined @click="emit('close')">取消</Button>
          <Button size="small" :disabled="picked.length < 2 || !checks.ok" @click="goStep(2)">下一步：调整数据</Button>
        </template>
        <template v-else-if="step === 2">
          <span class="gm-msg" :class="{ 'is-err': step2Blocked }">{{ step2Blocked ? '先改好标红的编号或色号' : '' }}</span>
          <span class="gm-sp" />
          <Button size="small" severity="secondary" outlined @click="goStep(1)">上一步</Button>
          <Button size="small" :disabled="step2Blocked" @click="goStep(3)">下一步：核对确认</Button>
        </template>
        <template v-else>
          <span class="gm-sp" />
          <Button size="small" severity="secondary" outlined :disabled="merging" @click="goStep(2)">上一步</Button>
          <Button size="small" severity="danger" :disabled="!ack" :loading="merging" @click="submit">确认合并</Button>
        </template>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
/* pt 挂的类在 Dialog 内部，scoped 够不着，用 :global；两层类名才压得住 PrimeVue 运行时样式 */
:global(.gm-dialog .gm-dlg-hd) { border-bottom: 1px solid var(--fui-stroke-2); }
:global(.gm-dialog .gm-dlg-ct) { padding: 0; }
:global(.gm-dialog .gm-dlg-ft) { border-top: 1px solid var(--fui-stroke-2); padding-top: 12px; background: var(--fui-neutral-bg-2); }

.muted { color: var(--fui-text-3); }
.tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
.gm-xs { font-size: var(--fui-fs-xs); }
.gm-mb8 { margin-bottom: 8px; }
.gm-ml-auto { margin-left: auto; }

/* ── 页头：标题 + 步骤 ── */
.gm-hd { flex: 1; display: flex; align-items: center; gap: 16px; min-width: 0; }
.gm-title { font-size: var(--fui-fs-lg); font-weight: 600; color: var(--fui-text-1); }
.gm-steps { display: inline-flex; align-items: center; gap: 6px; }
.gm-step {
  display: inline-flex; align-items: center; gap: 6px; padding: 4px 8px;
  border: 0; border-radius: var(--fui-radius-md); background: none;
  color: var(--fui-text-3); font: inherit; font-size: var(--fui-fs-sm);
}
.gm-step:disabled { cursor: default; }
.gm-step i {
  width: 20px; height: 20px; display: inline-flex; align-items: center; justify-content: center;
  border: 1px solid var(--fui-stroke-1); border-radius: var(--fui-radius-full); font-style: normal;
  font-family: var(--fui-font-number); font-size: var(--fui-fs-xs);
}
.gm-step.on { color: var(--fui-brand); font-weight: 600; background: var(--fui-brand-subtle); }
.gm-step.on i { border-color: var(--fui-brand); background: var(--fui-brand); color: var(--fui-on-brand); }
.gm-step.done { color: var(--fui-text-2); }
.gm-step.done:not(:disabled) { cursor: pointer; }
.gm-step.done:not(:disabled):hover { background: var(--fui-neutral-hover); color: var(--fui-text-1); }
.gm-step.done i { border-color: var(--fui-brand); background: var(--fui-brand-subtle); color: var(--fui-brand); }
.gm-step-bar { width: 20px; height: 1px; background: var(--fui-stroke-2); }

/* ── 主体 ── */
.gm-body { height: min(600px, calc(100vh - 220px)); box-sizing: border-box; overflow-y: auto; padding: 16px 20px; display: flex; flex-direction: column; gap: 20px; }
.gm-sec-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; min-height: 28px; }
.gm-sec-title { margin: 0; display: flex; align-items: center; gap: 8px; font-size: var(--fui-fs-base); font-weight: 600; color: var(--fui-text-1); }
.gm-sec-title small { font-weight: 400; font-size: var(--fui-fs-xs); color: var(--fui-text-3); }
.gm-toggle { display: inline-flex; align-items: center; gap: 6px; font-size: var(--fui-fs-xs); color: var(--fui-text-2); cursor: pointer; user-select: none; white-space: nowrap; }
.gm-toggle input { margin: 0; accent-color: var(--fui-brand); }

.gm-search { position: relative; display: flex; align-items: center; }
.gm-search-icon { position: absolute; left: 10px; color: var(--fui-text-3); pointer-events: none; }
.gm-input {
  width: 100%; height: 32px; padding: 0 32px; box-sizing: border-box;
  border: 1px solid var(--fui-stroke-1); border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-1); font: inherit; font-size: var(--fui-fs-sm); outline: none;
}
.gm-input:focus { border-color: var(--fui-stroke-focus-1); }
.gm-search-clear {
  position: absolute; right: 6px; width: 20px; height: 20px; border: none; border-radius: var(--fui-radius-full);
  background: transparent; color: var(--fui-text-3); font-size: var(--fui-fs-base); cursor: pointer;
}
.gm-search-clear:hover { background: var(--fui-neutral-bg-3); color: var(--fui-text-1); }

.gm-list { margin-top: 8px; max-height: 224px; overflow-y: auto; border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-md); }
.gm-tbl { width: 100%; border-collapse: collapse; font-size: var(--fui-fs-sm); }
.gm-tbl th {
  position: sticky; top: 0; z-index: 1; padding: 6px 10px; text-align: left; white-space: nowrap;
  background: var(--fui-neutral-bg-2); border-bottom: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-3); font-size: var(--fui-fs-xs); font-weight: 600;
}
.gm-tbl td { padding: 6px 10px; border-bottom: 1px solid var(--fui-stroke-subtle); white-space: nowrap; vertical-align: middle; }
.gm-tbl tr:last-child td { border-bottom: none; }
.gm-tbl .num { text-align: right; font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
.gm-boxed { border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-md); border-collapse: separate; border-spacing: 0; overflow: hidden; }
.gm-code { font-family: var(--fui-font-number); font-weight: 600; font-size: var(--fui-fs-base); color: var(--fui-text-1); }
.gm-col-chk { width: 32px; }
.gm-col-state { width: 150px; }
.gm-col-batch { width: 56px; }
.gm-col-act { width: 48px; }
.gm-col-how { width: 300px; }
.gm-empty-cell { padding: 20px; text-align: center; color: var(--fui-text-3); }
.gm-pick { cursor: pointer; }
.gm-pick:hover td { background: var(--fui-neutral-hover); }
.gm-pick.is-sel td { background: var(--fui-brand-subtle); }
.gm-pick.is-off td { color: var(--fui-text-disabled); background: var(--fui-neutral-bg-2); cursor: not-allowed; }
.gm-pick.is-off .gm-code { color: var(--fui-text-disabled); }
.gm-pick input { width: 14px; height: 14px; margin: 0; accent-color: var(--fui-brand); cursor: inherit; vertical-align: middle; }

.gm-tag {
  display: inline-flex; align-items: center; height: 18px; padding: 0 6px; vertical-align: middle;
  border: none; border-radius: var(--fui-radius-full);
  font-family: var(--fui-font-base); font-size: var(--fui-fs-xs); font-weight: 500; white-space: nowrap;
}
.gm-tag.is-ok { background: var(--fui-success-bg); color: var(--fui-success-fg); }
.gm-tag.is-off { background: var(--fui-neutral-bg-3); color: var(--fui-text-3); }
.gm-tag.is-brand { background: var(--fui-brand-subtle); color: var(--fui-brand); }
.gm-tag.is-warn { background: var(--fui-warning-bg); color: var(--fui-warning-fg); }
.gm-pick.is-sel .gm-tag.is-brand,
.gm-opt.on .gm-tag.is-brand { background: var(--fui-brand-subtle-hover); }
.gm-grp.has-conflict .gm-grp-head .gm-tag.is-warn {
  background: color-mix(in srgb, var(--fui-warning-fg) 16%, var(--fui-warning-bg));
}

.gm-badge {
  display: inline-flex; align-items: center; height: 20px; padding: 0 6px;
  border: none; border-radius: var(--fui-radius-md);
  background: var(--fui-brand-subtle); color: var(--fui-brand);
  font-family: var(--fui-font-number); font-size: var(--fui-fs-xs); font-weight: 600;
}
.gm-badge.is-df { background: var(--fui-neutral-bg-3); color: var(--fui-text-2); }
.gm-flow-card.is-final .gm-badge:not(.is-df) { background: var(--fui-brand-subtle-hover); }
.gm-cell { display: inline-flex; align-items: center; gap: 4px; }
.gm-multi { display: inline-flex; align-items: center; gap: 4px; color: var(--fui-text-1); cursor: help; }
.gm-multi-ic { color: var(--fui-warning-fg); }
/* 只有图标的按钮：平时无边框，悬停才出边框 */
.gm-icon-btn {
  width: 24px; height: 24px; padding: 0; display: inline-flex; align-items: center; justify-content: center;
  border: 1px solid transparent; border-radius: var(--fui-radius-md); background: transparent;
  color: var(--fui-text-3); cursor: pointer;
}
.gm-icon-btn:hover { border-color: var(--fui-stroke-1); background: var(--fui-neutral-bg-1); color: var(--fui-danger-fg); }
.gm-icon-btn:focus-visible { outline: 2px solid var(--fui-stroke-focus-1); outline-offset: 1px; }

.gm-empty-box {
  padding: 16px; border: 1px dashed var(--fui-stroke-1); border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-2); color: var(--fui-text-3); font-size: var(--fui-fs-sm); text-align: center;
}

/* 校验清单 */
.gm-checks { display: flex; flex-direction: column; gap: 8px; padding: 12px 16px; border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-md); background: var(--fui-neutral-bg-2); }
.gm-chk { display: flex; align-items: flex-start; gap: 8px; font-size: var(--fui-fs-sm); line-height: 1.5; }
.gm-chk-ic {
  flex: none; width: 18px; height: 18px; margin-top: 2px; display: inline-flex; align-items: center; justify-content: center;
  border: 1px solid transparent; border-radius: var(--fui-radius-full); font-size: var(--fui-fs-xs); font-weight: 600;
}
.gm-chk.is-ok .gm-chk-ic { background: var(--fui-success-bg); color: var(--fui-success-fg); border-color: var(--fui-success-stroke); }
.gm-chk.is-bad .gm-chk-ic { background: var(--fui-danger-bg); color: var(--fui-danger-fg); border-color: var(--fui-danger-stroke); }
.gm-chk.is-info .gm-chk-ic { background: var(--fui-info-bg); color: var(--fui-info-fg); border-color: var(--fui-brand-border); }
.gm-chk-t { flex: 1; min-width: 0; }
.gm-chk.is-bad .gm-chk-text { color: var(--fui-danger-fg); font-weight: 600; }
.gm-chk-d { display: block; margin-top: 2px; font-size: var(--fui-fs-xs); color: var(--fui-text-3); }
.gm-docs { margin: 6px 0 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 4px; }
.gm-docs li {
  display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 4px 10px;
  border: 1px solid var(--fui-danger-stroke); border-radius: var(--fui-radius-sm); background: var(--fui-neutral-bg-1);
  font-size: var(--fui-fs-xs);
}

/* 第 2 步：目标编号卡片 */
.gm-targets { display: flex; flex-wrap: wrap; gap: 10px; }
.gm-opt {
  flex: 1; min-width: 180px; padding: 10px 12px; display: flex; flex-direction: column; gap: 4px;
  border: 1px solid var(--fui-stroke-1); border-radius: var(--fui-radius-md); background: var(--fui-neutral-bg-1); cursor: pointer;
}
.gm-opt:hover { border-color: var(--fui-brand-border); background: var(--fui-neutral-hover); }
.gm-opt.on { border-color: var(--fui-brand); background: var(--fui-brand-subtle); box-shadow: inset 0 0 0 1px var(--fui-brand); }
.gm-opt-top { display: flex; align-items: center; gap: 6px; }
.gm-opt input[type=radio] { margin: 0; accent-color: var(--fui-brand); }
.gm-opt-sub { padding-left: 20px; font-size: var(--fui-fs-xs); color: var(--fui-text-3); }
.gm-opt-input {
  width: 140px; height: 24px; padding: 0 6px; box-sizing: border-box;
  border: 1px solid var(--fui-stroke-1); border-radius: var(--fui-radius-sm);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-1); font: inherit; font-family: var(--fui-font-number); font-size: var(--fui-fs-sm); outline: none;
}
.gm-opt-input:focus { border-color: var(--fui-brand); }
.gm-keep-picker {
  margin-top: 8px; padding: 8px 12px; display: flex; align-items: center; gap: 12px; flex-wrap: wrap;
  border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-md); background: var(--fui-neutral-bg-2); font-size: var(--fui-fs-xs);
}
.gm-keep-picker label { display: inline-flex; align-items: center; gap: 4px; cursor: pointer; font-weight: 500; color: var(--fui-text-1); }
.gm-keep-picker input { margin: 0; accent-color: var(--fui-brand); }
.gm-hint {
  margin-top: 8px; padding: 8px 12px; border-left: 2px solid var(--fui-brand); border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-2); font-size: var(--fui-fs-xs); color: var(--fui-text-2); line-height: 1.6;
}
.gm-hint b { color: var(--fui-text-1); }
.gm-err { margin-top: 4px; color: var(--fui-danger-fg); font-size: var(--fui-fs-xs); }

/* 批次分组 */
.gm-grp { border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-md); overflow: hidden; }
.gm-grp + .gm-grp { margin-top: 10px; }
.gm-grp.has-conflict { border-color: var(--fui-warning-stroke); }
.gm-grp-head {
  display: flex; align-items: center; gap: 8px; padding: 6px 12px; font-size: var(--fui-fs-xs);
  background: var(--fui-neutral-bg-2); border-bottom: 1px solid var(--fui-stroke-2);
}
.gm-grp.has-conflict .gm-grp-head { background: var(--fui-warning-bg); border-bottom-color: var(--fui-warning-stroke); }
.gm-grp-res { margin-left: auto; color: var(--fui-text-2); }
.gm-grp-res b { color: var(--fui-text-1); }
.gm-how { display: inline-flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: var(--fui-fs-xs); }
.gm-how label { display: inline-flex; align-items: center; gap: 4px; padding: 2px 6px; border-radius: var(--fui-radius-sm); cursor: pointer; }
.gm-how label:hover { background: var(--fui-neutral-hover); }
.gm-how input[type=radio] { margin: 0; accent-color: var(--fui-brand); }
.gm-newc {
  width: 96px; height: 24px; padding: 0 6px; box-sizing: border-box;
  border: 1px solid var(--fui-stroke-1); border-radius: var(--fui-radius-sm);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-1); font: inherit; font-family: var(--fui-font-number); font-size: var(--fui-fs-xs);
  text-transform: uppercase; outline: none;
}
.gm-newc:focus { border-color: var(--fui-brand); }
.gm-newc.is-bad { border-color: var(--fui-danger-fg); background: var(--fui-danger-bg); }
.gm-formula { border-bottom: 1px dashed var(--fui-text-3); cursor: help; }

/* 第 3 步：变更总览 */
.gm-flow {
  display: grid; grid-template-columns: 1fr 32px 1.2fr; align-items: center; gap: 12px;
  padding: 12px; border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-md); background: var(--fui-neutral-bg-2);
}
.gm-flow-col { display: flex; flex-direction: column; gap: 8px; }
.gm-flow-card { padding: 10px 12px; border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-md); background: var(--fui-neutral-bg-1); }
.gm-flow-card.is-del { border-left: 2px solid var(--fui-danger-fg); }
.gm-flow-card.is-final { border: 1px solid var(--fui-brand); border-left: 4px solid var(--fui-brand); background: var(--fui-brand-subtle); padding: 12px 16px; }
.gm-flow-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 4px; }
.gm-flow-arrow { display: flex; justify-content: center; color: var(--fui-brand); }
.gm-strike { text-decoration: line-through; color: var(--fui-text-3); }
.gm-final-code { font-size: var(--fui-fs-lg); }
.gm-final-meta { color: var(--fui-text-2); line-height: 1.7; }
.gm-final-batches { margin-top: 6px; padding-top: 6px; border-top: 1px solid var(--fui-brand-border); }
.gm-final-batch { display: inline-flex; align-items: center; gap: 4px; margin: 4px 8px 0 0; }
.gm-will { margin: 0; padding-left: 20px; line-height: 1.9; font-size: var(--fui-fs-sm); color: var(--fui-text-2); }
.gm-will b { color: var(--fui-text-1); }
.gm-danger {
  padding: 12px 16px; border: 1px solid var(--fui-warning-stroke); border-radius: var(--fui-radius-md);
  background: var(--fui-warning-bg); font-size: var(--fui-fs-sm); color: var(--fui-text-2);
}
.gm-danger label { display: inline-flex; align-items: center; gap: 8px; margin-top: 8px; color: var(--fui-text-1); font-weight: 600; cursor: pointer; user-select: none; }
.gm-danger input { margin: 0; accent-color: var(--fui-danger-fg); }

/* 完成 */
.gm-finish {
  height: min(600px, calc(100vh - 220px)); box-sizing: border-box; padding: 32px 20px;
  display: flex; flex-direction: column; justify-content: center; text-align: center; color: var(--fui-text-2);
}
.gm-finish-icon {
  width: 48px; height: 48px; margin: 0 auto 12px; display: flex; align-items: center; justify-content: center;
  border: 1px solid var(--fui-success-stroke); border-radius: var(--fui-radius-full);
  background: var(--fui-success-bg); color: var(--fui-success-fg);
}
.gm-finish b { display: block; margin-bottom: 6px; font-size: var(--fui-fs-lg); color: var(--fui-text-1); }

/* 底栏 */
.gm-foot { flex: 1; display: flex; align-items: center; gap: 8px; }
.gm-sp { flex: 1; }
.gm-msg { font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.gm-msg.is-ok { color: var(--fui-success-fg); }
.gm-msg.is-err { color: var(--fui-danger-fg); font-weight: 500; }
</style>
