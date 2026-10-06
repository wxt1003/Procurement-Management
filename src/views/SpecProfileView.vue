<script setup lang="ts">
/**
 * 规格换算管理页。
 *
 * 一条规格 = (尺寸, N 个录入单位 = 1 个包装单位, kg/包装单位)。
 * **单位对由用户自己填**：瓷砖是 7 片 = 1 箱，腰线可能是 7 支 = 1 盒，辅料可能是 10 个 = 1 包。
 * 同一尺寸可以有多条规则（不同倍数，也可能是不同单位）。
 *
 * **表格的一行是一个尺寸，不是一条规则**（2026-09-08 返工）：补资料的工作单元就是尺寸，
 * 而且实测 90 个尺寸里只有 8 个配了换算——按规则平铺的话另外 82 个根本进不了表格，
 * 只能另开一张「待配置」卡片，页面被劈成两半。配了换算（≥1 条规则）的尺寸统一做成
 * 展开样式，主行显示默认那条，展开区逐条列出全部规则。
 *
 * 商品编号默认跟随「该尺寸 + 该录入单位」的默认规格，需要显式绑定的是个例。
 * 刻意**不做**合并 / 拆分 / 批量改挂，理由见备忘录结论 16/17。
 */
import { computed, onMounted, ref, watch } from 'vue'
import DataTable from 'primevue/datatable'
import Column from 'primevue/column'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import InputNumber from 'primevue/inputnumber'
import Menu from 'primevue/menu'
import FbComboboxInput from '../components/frappe/FbComboboxInput.vue'
import SearchBox from '../components/common/SearchBox.vue'
import {
  createSpecProfile,
  deleteGoodsSpec,
  deleteSpecProfile,
  getGoodsSpecs,
  getGoodsUnits,
  getSpecProfiles,
  getSpecSizeCoverage,
  previewRenameSpecSize,
  renameSpecSize,
  setDefaultSpecProfile,
  updateSpecProfile,
} from '../services/goodsService'
import { DEFAULT_BASE_UNIT, DEFAULT_SUB_UNIT, compareProfiles } from '../domain/specProfile'
import { useAppToast } from '../composables/useAppToast'
import { useConfirmDialog } from '../composables/useConfirmDialog'
import { useDataSyncRefresh } from '../composables/useDataSyncRefresh'
import { errMsg } from '../utils/errors'
import type { SpecProfile, SpecSizeCoverage, SpecSizeRenamePlan } from '../types'
import type { IconName, IconMenuItem } from '../components/common/icons'

const appToast = useAppToast()
const { confirmDanger } = useConfirmDialog()

const profiles = ref<SpecProfile[]>([])
const coverage = ref<SpecSizeCoverage[]>([])
const knownSizes = ref<string[]>([])
const knownUnits = ref<string[]>([])
const loading = ref(false)
const search = ref('')

/** 行操作二级菜单 */
const actionMenu = ref()
const actionRow = ref<SizeRow | null>(null)

/** 每个尺寸覆盖多少个编号，查表用 */
const goodsCountBySize = computed(() => {
  const map = new Map<string, number>()
  for (const item of coverage.value) map.set(item.sizeText, item.goodsCount)
  return map
})

/** 一行 = 一个尺寸；换算规则挂在 `profiles` 上，主行显示默认那条 */
type SizeRow = {
  sizeText: string
  specUnit: string
  goodsCount: number
  profiles: SpecProfile[]
  defaultProfile: SpecProfile | null
}

/**
 * 尺寸的全集要取**并集**，不能只用 coverage：
 * coverage 是按 `goods.spec` 分组统计的，只包含商品档案在用的尺寸。
 * 万一某条规则的尺寸文本没有任何商品在用（比如录的时候写错一个字），
 * 只认 coverage 会让这条规则整个从页面上消失——用户既看不见也删不掉。
 *
 * 规格字典（`goods_specs`）也要并进来：录错的文本会一直留在字典里，
 * 就算把商品改对了，错文本还会出现在每个规格下拉里。不并进来就没有地方清理它。
 */
const sizeRows = computed<SizeRow[]>(() => {
  const map = new Map<string, SizeRow>()
  const ensure = (sizeText: string) => {
    let row = map.get(sizeText)
    if (!row) {
      row = { sizeText, specUnit: '', goodsCount: 0, profiles: [], defaultProfile: null }
      map.set(sizeText, row)
    }
    return row
  }
  for (const item of coverage.value) ensure(item.sizeText).goodsCount = item.goodsCount
  for (const profile of profiles.value) ensure(profile.sizeText).profiles.push(profile)
  for (const size of knownSizes.value) if (size.trim()) ensure(size)

  const list = Array.from(map.values())
  for (const row of list) {
    row.profiles.sort(compareProfiles)
    // 后端保证每个「尺寸 + 录入单位」至多一条默认、且第一条自动成为默认，`??` 只是兜底
    // （同一尺寸下有两种录入单位时会有两条默认，主行显示排在最前的那条，其余在展开区）
    row.defaultProfile = row.profiles.find(item => item.isDefault) ?? row.profiles[0] ?? null
    row.specUnit = row.defaultProfile?.specUnit ?? ''
  }
  // 覆盖编号多的尺寸排前面：先录 600*1200（648 个编号）比先录只覆盖 1 个编号的尺寸收益大得多
  return list.sort((a, b) => {
    if (a.goodsCount !== b.goodsCount) return b.goodsCount - a.goodsCount
    return a.sizeText.localeCompare(b.sizeText, 'zh-CN')
  })
})

/** 「只看未配置」= 补资料时的工作队列，替代了原来页顶那张卡片 */
const onlyPending = ref(false)
const pendingCount = computed(() => sizeRows.value.filter(row => row.profiles.length === 0).length)

const rows = computed<SizeRow[]>(() => {
  const keyword = search.value.trim().toLowerCase()
  return sizeRows.value.filter(row => {
    if (onlyPending.value && row.profiles.length > 0) return false
    if (!keyword) return true
    return row.sizeText.toLowerCase().includes(keyword)
      || row.profiles.some(item => item.remark.toLowerCase().includes(keyword))
  })
})

/** 配了换算（≥1 条规则）的尺寸都能展开；主行显示默认那条，展开区逐条列出全部规则 */
const expandedRows = ref<Record<string, boolean>>({})

/** 只要配了换算（≥1 条规则）就可以展开；没有规则的尺寸无展开箭头 */
function isExpandable(row: SizeRow) {
  return row.profiles.length >= 1
}

/** ≥2 条规则才算「多种换算」，需要人工确认跟随默认的编号到底用哪条 */
function isAmbiguous(row: SizeRow) {
  return row.profiles.length >= 2
}

function toggleExpand(row: SizeRow) {
  if (!isExpandable(row)) return
  const next = { ...expandedRows.value }
  // PrimeVue 判的是 key 存不存在（`!== undefined`），置 false 收不起来，必须 delete
  if (next[row.sizeText] !== undefined) delete next[row.sizeText]
  else next[row.sizeText] = true
  expandedRows.value = next
}

const configuredSizeCount = computed(() => sizeRows.value.filter(row => row.profiles.length > 0).length)
const coveredGoodsCount = computed(() =>
  sizeRows.value.filter(row => row.profiles.length > 0).reduce((sum, row) => sum + row.goodsCount, 0))
const totalGoodsCount = computed(() => sizeRows.value.reduce((sum, row) => sum + row.goodsCount, 0))
const ambiguousSizeCount = computed(() => sizeRows.value.filter(isAmbiguous).length)

async function load(silent = false) {
  if (!silent) loading.value = true
  try {
    const [list, sizes, units, cover] = await Promise.all([
      getSpecProfiles(),
      getGoodsSpecs(),
      getGoodsUnits(),
      getSpecSizeCoverage(),
    ])
    profiles.value = list
    knownSizes.value = sizes
    knownUnits.value = units
    coverage.value = cover
    pruneExpanded()
  } finally {
    if (!silent) loading.value = false
  }
}

/** 删到一条规则都不剩的尺寸不该继续留着展开状态 */
function pruneExpanded() {
  const keep: Record<string, boolean> = {}
  for (const row of sizeRows.value) {
    if (isExpandable(row) && expandedRows.value[row.sizeText] !== undefined) keep[row.sizeText] = true
  }
  expandedRows.value = keep
}

onMounted(load)
useDataSyncRefresh(['goods'], () => load(true))

// ── 新增 / 编辑 ───────────────────────────────────────────────────────────
const dialogVisible = ref(false)
const editingId = ref(0)
const saving = ref(false)
const formErr = ref('')
const form = ref({
  sizeText: '',
  specUnit: 'mm',
  subUnit: DEFAULT_SUB_UNIT,
  baseUnit: DEFAULT_BASE_UNIT,
  subPerBase: null as number | null,
  weightPerBase: null as number | null,
  remark: '',
})

/** 尺寸单位只在四个里选：mm / cm / m / 无，与商品档案弹窗的「规格单位」同一套控件 */
const SPEC_DIMENSION_UNITS = [
  { label: 'mm', value: 'mm' as const },
  { label: 'cm', value: 'cm' as const },
  { label: 'm', value: 'm' as const },
  { label: '无', value: '' as const },
]

/** 表单里现填的单位对，用来给输入框和提示写标签（「每箱片数」→「每盒支数」） */
const formSubUnit = computed(() => form.value.subUnit.trim() || DEFAULT_SUB_UNIT)
const formBaseUnit = computed(() => form.value.baseUnit.trim() || DEFAULT_BASE_UNIT)

const isEditing = computed(() => editingId.value > 0)
const isSizeLocked = ref(false)
const dialogSizeGoodsCount = computed(() => goodsCountBySize.value.get(form.value.sizeText.trim()) ?? 0)

function openCreate(sizeText = '') {
  editingId.value = 0
  isSizeLocked.value = Boolean(sizeText.trim())
  form.value = {
    sizeText,
    specUnit: 'mm',
    // 单位对预填瓷砖的 片/箱（3083 个商品里 3060 个按片录），非瓷砖的行改掉即可
    subUnit: DEFAULT_SUB_UNIT,
    baseUnit: DEFAULT_BASE_UNIT,
    subPerBase: null,
    weightPerBase: null,
    remark: '',
  }
  formErr.value = ''
  dialogVisible.value = true
}

function openEdit(profile: SpecProfile) {
  editingId.value = profile.id
  isSizeLocked.value = true
  form.value = {
    sizeText: profile.sizeText,
    specUnit: profile.specUnit,
    subUnit: profile.subUnit || DEFAULT_SUB_UNIT,
    baseUnit: profile.baseUnit || DEFAULT_BASE_UNIT,
    subPerBase: profile.subPerBase || null,
    weightPerBase: profile.weightPerBase || null,
    remark: profile.remark,
  }
  formErr.value = ''
  dialogVisible.value = true
}

async function doSave() {
  const sizeText = form.value.sizeText.trim()
  if (!sizeText) { formErr.value = '请填写尺寸'; return }
  const subUnit = form.value.subUnit.trim()
  const baseUnit = form.value.baseUnit.trim()
  // 单位对是规则的一部分：解析时要拿它跟商品的录入单位对，缺了就永远匹配不上
  if (!subUnit) { formErr.value = '请填写录入单位（如 片 / 支 / 个）'; return }
  if (!baseUnit) { formErr.value = '请填写包装单位（如 箱 / 盒 / 包）'; return }
  if (subUnit === baseUnit) { formErr.value = '录入单位和包装单位不能相同'; return }
  // 倍数必须一次填完：换算的核心就是它，留空的规格挂上去也算不出包装数
  if (!form.value.subPerBase || form.value.subPerBase <= 0) {
    formErr.value = `每${baseUnit}${subUnit}数必须大于 0`
    return
  }

  saving.value = true
  formErr.value = ''
  try {
    const payload = {
      sizeText,
      specUnit: form.value.specUnit.trim(),
      subUnit,
      baseUnit,
      subPerBase: form.value.subPerBase,
      weightPerBase: form.value.weightPerBase ?? 0,
      remark: form.value.remark.trim(),
    }
    if (isEditing.value) {
      await updateSpecProfile(editingId.value, payload)
      appToast.success('已保存', sizeText, 2000)
    } else {
      await createSpecProfile({ ...payload, isDefault: false })
      const affected = goodsCountBySize.value.get(sizeText) ?? 0
      appToast.success('已新增规格', affected > 0 ? `${sizeText}，覆盖 ${affected} 个编号` : sizeText, 2600)
    }
    dialogVisible.value = false
    await load()
    // 保存后自动展开这个尺寸，否则新加/改动的规则藏在折叠里，看着像没保存
    const saved = sizeRows.value.find(row => row.sizeText === sizeText)
    if (saved && isExpandable(saved)) expandedRows.value = { ...expandedRows.value, [sizeText]: true }
  } catch (error) {
    formErr.value = errMsg(error, '保存失败')
  } finally {
    saving.value = false
  }
}

// ── 设默认 / 删除 ─────────────────────────────────────────────────────────
async function doSetDefault(profile: SpecProfile) {
  try {
    await setDefaultSpecProfile(profile.id)
    await load()
    appToast.success('已设为默认', profile.sizeText, 2000)
  } catch (error) {
    appToast.error('设为默认失败', error)
  }
}

function doDelete(profile: SpecProfile, goodsCount: number) {
  confirmDanger({
    message: goodsCount > 0
      ? `确认删除「${profile.sizeText}」的这条换算？该尺寸下 ${goodsCount} 个编号会退回跟随默认。`
      : `确认删除「${profile.sizeText}」的这条换算？`,
    onAccept: async () => {
      try {
        await deleteSpecProfile(profile.id)
        await load()
        appToast.success('已删除', profile.sizeText, 2000)
      } catch (error) {
        appToast.error('删除失败', error)
      }
    },
  })
}

// ── 尺寸改名 / 合并 ───────────────────────────────────────────────────────
// 规格文本在四个入口都能自由输入，录错字是持续会发生的（库里就有 3000*600、200*000、40*800）。
// 光在商品档案里改一个编号不够：错文本还留在字典里，之后每个规格下拉都还看得见。
// 所以改名一次性改「商品 + 字典 + 换算规则」，目标尺寸已存在时就是合并。
const renameVisible = ref(false)
const renameFrom = ref('')
const renameTo = ref('')
const renameErr = ref('')
const renaming = ref(false)
const renamePlan = ref<SpecSizeRenamePlan | null>(null)
const renamePlanLoading = ref(false)
/** 预览是异步的，用序号丢弃过期结果，免得快速改字时旧结果盖掉新的 */
let renamePreviewSeq = 0

/**
 * 两步：第一步填目标 + 看影响面；影响的编号超过 10 个时才有第二步——
 * 重述一遍影响面并要求输入系统安全码。改名是批量改主数据且**没有撤销**，
 * 改错只能靠备份回滚，所以大范围的要停一下手。
 * 正常修错字的尺寸通常只挂 1~2 个编号，走不到第二步。
 */
const renameStep = ref<1 | 2>(1)
const renameCode = ref('')

function openRename(row: SizeRow) {
  renameFrom.value = row.sizeText
  renameTo.value = ''
  renameErr.value = ''
  renamePlan.value = null
  renameStep.value = 1
  renameCode.value = ''
  renameVisible.value = true
}

/** 改了目标就退回第一步：影响面变了，之前那次确认不作数 */
watch(renameTo, () => {
  renameStep.value = 1
  renameCode.value = ''
})

/** 目标可以是任意文本；给的候选是已有尺寸，方便「合并到正确的那个」这种主路径 */
const renameTargetOptions = computed(() =>
  sizeRows.value.map(row => row.sizeText).filter(size => size && size !== renameFrom.value))

watch([renameTo, renameVisible], async () => {
  const from = renameFrom.value.trim()
  const to = renameTo.value.trim()
  renamePlan.value = null
  if (!renameVisible.value || !to || to === from) return
  const seq = ++renamePreviewSeq
  renamePlanLoading.value = true
  try {
    const plan = await previewRenameSpecSize(from, to)
    if (seq === renamePreviewSeq) renamePlan.value = plan
  } catch {
    // 预览失败不打断输入，真正的校验在保存时由后端把关
    if (seq === renamePreviewSeq) renamePlan.value = null
  } finally {
    if (seq === renamePreviewSeq) renamePlanLoading.value = false
  }
})

/** 需要安全码，但还停在第一步 → 底部按钮是「下一步」而不是「确认改名」 */
const renameNeedsSecondStep = computed(() =>
  renameStep.value === 1 && renamePlan.value?.requiresSecurityCode === true)

const renameConfirmLabel = computed(() => {
  if (renaming.value) return '处理中…'
  if (renameNeedsSecondStep.value) return '下一步'
  return renamePlan.value?.targetGoodsCount ? '确认合并' : '确认改名'
})

const renameConfirmDisabled = computed(() => {
  if (renaming.value || !renameTo.value.trim()) return true
  // 安全码没设过就没法验，这一步只能先去设置页设一个
  if (renameStep.value === 2 && !renamePlan.value?.securityCodeSet) return true
  return false
})

async function doRename() {
  const from = renameFrom.value.trim()
  const to = renameTo.value.trim()
  if (!to) { renameErr.value = '请填写新的尺寸'; return }
  if (to === from) { renameErr.value = '新尺寸和原尺寸相同'; return }

  // 影响面大的先进第二步，不在这一次点击里执行
  if (renameNeedsSecondStep.value) {
    renameErr.value = ''
    renameStep.value = 2
    return
  }
  if (renamePlan.value?.requiresSecurityCode && !renameCode.value.trim()) {
    renameErr.value = '请输入系统安全码'
    return
  }

  renaming.value = true
  renameErr.value = ''
  try {
    const plan = await renameSpecSize(from, to, renameCode.value.trim() || undefined)
    renameVisible.value = false
    await load()
    const detail = [
      plan.goodsCount > 0 ? `${plan.goodsCount} 个编号` : '',
      plan.mergedProfileCount > 0 ? `合并 ${plan.mergedProfileCount} 条重复换算` : '',
    ].filter(Boolean).join('，')
    appToast.success('已改名', `${from} → ${to}${detail ? `（${detail}）` : ''}`, 3000)
  } catch (error) {
    renameErr.value = errMsg(error, '改名失败')
  } finally {
    renaming.value = false
  }
}

/**
 * 字典里的孤儿条目：没有商品在用、也没配换算，只是当初录错留下的一行。
 * 它不影响算账，但会一直出现在规格下拉里被人再选中一次，所以给个直接删除。
 */
function isDictionaryOrphan(row: SizeRow) {
  return row.goodsCount === 0 && row.profiles.length === 0
}

function doDeleteSize(row: SizeRow) {
  confirmDanger({
    message: `确认从规格字典删除「${row.sizeText}」？没有商品在用它，删掉后规格下拉里不再出现。`,
    onAccept: async () => {
      try {
        await deleteGoodsSpec(row.sizeText)
        await load()
        appToast.success('已删除', row.sizeText, 2000)
      } catch (error) {
        appToast.error('删除失败', error)
      }
    },
  })
}

function openActionMenu(event: MouseEvent, row: SizeRow) {
  actionRow.value = row
  actionMenu.value?.toggle(event)
}

/** 每行的「更多」菜单：改名/合并、删除放进二级菜单 */
const actionItems = computed<IconMenuItem[]>(() => {
  const row = actionRow.value
  if (!row) return []
  const items: IconMenuItem[] = []
  items.push({ label: '修改/合并尺寸', icon: 'arrow-swap', command: () => openRename(row) })
  if (row.defaultProfile || isDictionaryOrphan(row)) items.push({ separator: true })
  if (row.defaultProfile) {
    items.push({ label: '删除换算规则', icon: 'delete', command: () => doDelete(row.defaultProfile!, row.goodsCount) })
  } else if (isDictionaryOrphan(row)) {
    items.push({ label: '从字典删除', icon: 'delete', command: () => doDeleteSize(row) })
  }
  return items
})

function conversionText(profile: SpecProfile) {
  const parts: string[] = []
  if (profile.subPerBase > 0) parts.push(`${profile.subPerBase} ${profile.subUnit}/${profile.baseUnit}`)
  if (profile.weightPerBase > 0) parts.push(`${profile.weightPerBase} kg/${profile.baseUnit}`)
  return parts.join(' · ') || '未填写换算'
}
</script>

<template>
  <div class="fui-spec-workspace">
    <!-- ── 顶部标题与极简统计条（骨架与 GoodsView / SupplierView 一致：通栏、不做成卡片） ── -->
    <header class="page-bar" role="region" aria-label="规格换算概览">
      <div class="page-heading">
        <h1>规格换算规则管理</h1>
        <p class="heading-desc">维护每种规格的换算规则，包含【N片=1箱/重量】等信息</p>
      </div>

      <div class="stat-chips">
        <div class="stat-chip" title="已经配了换算资料的尺寸数 / 全部尺寸">
          <span class="stat-label">已配置尺寸</span>
          <span class="stat-value tnum">{{ configuredSizeCount }}</span>
          <span class="stat-label">/ {{ sizeRows.length }}</span>
        </div>

        <div class="stat-divider"></div>

        <div class="stat-chip" title="这些编号已经能算出包装数">
          <span class="stat-label">已覆盖编号</span>
          <span class="stat-value tnum">{{ coveredGoodsCount }}</span>
          <span class="stat-label">/ {{ totalGoodsCount }}</span>
        </div>

        <template v-if="ambiguousSizeCount > 0">
          <div class="stat-divider"></div>
          <div class="stat-chip is-warn" title="这些尺寸有多条换算规则，跟随默认的编号可能需要人工确认">
            <span class="stat-label">多种换算</span>
            <span class="stat-value tnum">{{ ambiguousSizeCount }}</span>
            <span class="stat-label">个尺寸</span>
          </div>
        </template>
      </div>
    </header>

    <div class="fui-toolbar-row">
      <section class="fui-filter-card" aria-label="搜索与筛选">
        <SearchBox v-model="search" placeholder="按尺寸或备注搜索..." :debounce="200" />
        <!--
          未配置的尺寸就在表里（按覆盖编号数排在前面），这里只是把视野收窄成工作队列，
          紧随搜索框放置，不再被撑到最右边。
        -->
        <button
          v-if="pendingCount > 0"
          type="button"
          class="sp-filter-chip"
          :class="{ 'is-on': onlyPending }"
          :aria-pressed="onlyPending"
          title="只看还没有换算资料的尺寸。没有换算不影响开单，只是算不出包装数"
          @click="onlyPending = !onlyPending"
        >
          <FluentIcon :name="onlyPending ? 'checkmark' : 'filter'" :size="13" />
          <span>只看未配置</span>
          <span class="sp-filter-count tnum">{{ pendingCount }}</span>
        </button>
      </section>

      <section class="fui-action-card" aria-label="操作">
        <Button size="small" class="fui-btn-primary" @click="openCreate()">
          <FluentIcon name="add" :size="14" />
          <span>新增规格</span>
        </Button>
      </section>
    </div>

    <section class="fui-table-card" aria-label="规格换算列表">
      <DataTable
        v-model:expanded-rows="expandedRows"
        :value="rows"
        :loading="loading"
        data-key="sizeText"
        scrollable
        scroll-height="flex"
        size="small"
        class="fui-spec-table"
      >
        <template #empty>
          <div class="sp-empty">
            <template v-if="onlyPending">所有尺寸都配了换算资料</template>
            <template v-else-if="search.trim()">没有匹配的尺寸</template>
            <template v-else>
              商品档案里还没有任何尺寸。规格表从空表开始由人工建——<strong>宁可没有换算，也不要有错的换算</strong>，
              录错了会安静地算错钱。
            </template>
          </div>
        </template>

        <Column field="sizeText" header="尺寸" style="min-width: 230px">
          <template #body="{ data }">
            <div class="sp-size-cell">
              <button
                v-if="isExpandable(data)"
                type="button"
                class="sp-expander"
                :aria-expanded="expandedRows[data.sizeText] !== undefined"
                :title="`该尺寸有 ${data.profiles.length} 条换算规则，展开逐条查看`"
                @click="toggleExpand(data)"
              >
                <FluentIcon :name="expandedRows[data.sizeText] !== undefined ? 'chevron-down' : 'chevron-right'" :size="12" />
              </button>
              <span v-else class="sp-expander-hole" aria-hidden="true" />
              <span class="sp-size-name">{{ data.sizeText }}</span>
              <span v-if="data.specUnit" class="sp-size-unit">{{ data.specUnit }}</span>
              <span
                v-if="isAmbiguous(data)"
                class="sp-ambiguous"
                title="该尺寸有多条换算规则：跟随默认的编号需要人工确认到底是哪一条"
              >{{ data.profiles.length }} 种规则</span>
            </div>
          </template>
        </Column>

        <Column header="覆盖编号" style="width: 110px">
          <template #body="{ data }">
            <span class="sp-goods-count tnum" :class="{ 'fui-muted': data.goodsCount === 0 }">{{ data.goodsCount }}</span>
          </template>
        </Column>

        <Column header="换算" style="min-width: 240px">
          <template #body="{ data }">
            <div v-if="data.defaultProfile" class="sp-conv-cell">
              <span class="sp-conv-text">{{ conversionText(data.defaultProfile) }}</span>
              <span v-if="isAmbiguous(data)" class="sp-default-badge">默认</span>
              <button
                v-if="isAmbiguous(data)"
                type="button"
                class="sp-link"
                @click="toggleExpand(data)"
              >另有 {{ data.profiles.length - 1 }} 种</button>
            </div>
            <div v-else class="sp-conv-cell">
              <span class="fui-muted">还没有配置换算规则</span>
            </div>
          </template>
        </Column>

        <Column header="备注" style="min-width: 140px">
          <template #body="{ data }">
            <span class="sp-remark-text" :class="{ 'fui-muted': !data.defaultProfile?.remark }">{{ data.defaultProfile?.remark || '—' }}</span>
          </template>
        </Column>

        <Column header="操作" style="width: 120px; text-align: right" header-style="text-align: right">
          <template #body="{ data }">
            <div class="sp-row-actions">
              <button
                type="button"
                class="sp-icon-btn"
                :class="{ 'is-cta': !data.defaultProfile }"
                :title="data.defaultProfile ? `为「${data.sizeText}」新增换算规则` : `为「${data.sizeText}」录入换算`"
                @click="openCreate(data.sizeText)"
              >
                <FluentIcon name="add" :size="14" />
              </button>
              <button
                type="button"
                class="sp-icon-btn"
                title="更多操作"
                aria-haspopup="true"
                @click.stop="openActionMenu($event, data)"
              >
                <FluentIcon name="more-vertical" :size="14" />
              </button>
            </div>
          </template>
        </Column>

        <!-- 展开区在 ≥1 条规则时出现；默认那条也列出来，否则展开后看到的和主行对不上 -->
        <template #expansion="{ data }">
          <div class="sp-expansion">
            <div v-for="profile in data.profiles" :key="profile.id" class="sp-expansion-row">
              <span class="sp-expansion-conv">{{ conversionText(profile) }}</span>
              <span v-if="profile.remark" class="sp-expansion-remark">{{ profile.remark }}</span>
              <span class="sp-expansion-gap" />
              <span v-if="profile.isDefault" class="sp-default-badge">默认</span>
              <button
                v-else
                type="button"
                class="sp-link"
                title="设为该尺寸 + 该录入单位的默认；跟随默认的编号会立刻改用这条"
                @click="doSetDefault(profile)"
              >设为默认</button>
              <button type="button" class="sp-icon-btn" title="编辑这条换算" @click="openEdit(profile)">
                <FluentIcon name="edit" :size="13" />
              </button>
              <button
                type="button"
                class="sp-icon-btn is-danger"
                title="删除这条换算"
                @click="doDelete(profile, data.goodsCount)"
              >
                <FluentIcon name="delete" :size="13" />
              </button>
            </div>
          </div>
        </template>
      </DataTable>
    </section>

    <Menu ref="actionMenu" :model="actionItems" popup class="spec-action-menu">
      <template #item="{ item, props }">
        <a
          v-bind="props.action"
          class="p-menu-item-link spec-action-menu-link"
          :class="{ 'is-danger': item.icon === 'delete' }"
        >
          <FluentIcon v-if="item.icon" :name="(item.icon as IconName)" :size="14" class="p-menu-item-icon" />
          <span class="p-menu-item-label">{{ item.label }}</span>
        </a>
      </template>
    </Menu>

    <p class="sp-foot">
      尺寸按覆盖的编号数排序，从上往下补收益最大。没有换算不影响开单，只是算不出包装数；
      删除规格时，显式绑定它的编号会退回「跟随默认」，同样不会挡住开单。
    </p>

    <Dialog
      v-model:visible="dialogVisible"
      modal
      :draggable="false"
      :style="{ width: '440px', maxWidth: 'calc(100vw - 32px)' }"
    >
      <!-- 主副标题布局对齐新增商品弹窗；不带图标徽章 -->
      <template #header>
        <div class="sp-dialog-head">
          <div class="sp-dialog-title">{{ isEditing ? '编辑规格' : '新增规格' }}</div>
          <p class="sp-dialog-desc">{{ isEditing ? '编辑规格信息（N片=1箱，重量等）' : '新增规格及规则信息（N片=1箱，重量等）' }}</p>
        </div>
      </template>
      <div class="sp-form">
        <!-- 分割线：标题与尺寸之间 -->
        <div class="sp-divider" role="separator"></div>

        <!-- ── Section 1: 尺寸与尺寸单位 ── -->
        <div class="sp-section">
          <div class="sp-field-row">
            <div class="sp-field">
              <label class="sp-label">尺寸 <span class="sp-req">*</span></label>
              <FbComboboxInput
                v-model="form.sizeText"
                :options="knownSizes"
                :disabled="isSizeLocked"
                :readonly="isSizeLocked"
                placeholder="输入或选择尺寸"
              />
              <small v-if="dialogSizeGoodsCount > 0" class="sp-hint">
                商品档案里有 <strong>{{ dialogSizeGoodsCount }}</strong> 个编号用这个尺寸
              </small>
            </div>
            <div class="sp-field">
              <label class="sp-label">尺寸单位</label>
              <div class="sp-dim-seg" role="radiogroup" aria-label="尺寸单位">
                <button
                  v-for="opt in SPEC_DIMENSION_UNITS"
                  :key="opt.label"
                  type="button"
                  role="radio"
                  :aria-checked="form.specUnit === opt.value"
                  :class="{ active: form.specUnit === opt.value }"
                  @click="form.specUnit = opt.value"
                >{{ opt.label }}</button>
              </div>
            </div>
          </div>
        </div>

        <div class="sp-divider" role="separator"></div>

        <!-- ── Section 2: 换算规则 ──
             单位对：换算规则的一半。写死「片/箱」是这一版之前最大的错——
             腰线是 7 支 = 1 盒，辅料是 10 个 = 1 包，都得录得进来 -->
        <div class="sp-section">
          <div class="sp-field-row">
            <div class="sp-field">
              <label class="sp-label">录入单位 <span class="sp-req">*</span></label>
              <FbComboboxInput v-model="form.subUnit" :options="knownUnits" placeholder="片 / 支 / 个" />
            </div>
            <div class="sp-field">
              <label class="sp-label">包装单位 <span class="sp-req">*</span></label>
              <FbComboboxInput v-model="form.baseUnit" :options="knownUnits" placeholder="箱 / 盒 / 包" />
            </div>
          </div>

          <div class="sp-field-row">
            <div class="sp-field">
              <label class="sp-label">每{{ formBaseUnit }}{{ formSubUnit }}数 <span class="sp-req">*</span></label>
              <InputNumber v-model="form.subPerBase" :min="0" :max-fraction-digits="3" placeholder="7" />
            </div>
            <div class="sp-field">
              <label class="sp-label">每{{ formBaseUnit }}重量 (kg)</label>
              <InputNumber v-model="form.weightPerBase" :min="0" :max-fraction-digits="3" placeholder="可留空" />
            </div>
          </div>

          <small class="sp-hint sp-rule-preview">
            换算规则：<strong>{{ form.subPerBase || '?' }} {{ formSubUnit }} = 1 {{ formBaseUnit }}</strong>
            <template v-if="form.weightPerBase"> = {{ form.weightPerBase }} kg</template>
            （商品单位是「{{ formSubUnit }}」的时候将会使用此规则换算）
          </small>
        </div>

        <div class="sp-divider" role="separator"></div>

        <!-- ── Section 3: 备注 ── -->
        <div class="sp-section">
          <div class="sp-field">
            <label class="sp-label"></label>
            <InputText v-model="form.remark" placeholder="选填" />
          </div>
        </div>

        <small v-if="formErr" class="sp-err">{{ formErr }}</small>
      </div>

      <template #footer>
        <Button label="取消" text severity="secondary" @click="dialogVisible = false" />
        <Button :label="saving ? '保存中…' : '保存'" :disabled="saving" @click="doSave" />
      </template>
    </Dialog>

    <!-- ── 尺寸改名 / 合并 ──────────────────────────────────────────────
         录错字（3000*600 应为 300*600）以前只能一个个改商品，而且错文本还留在字典里。
         这里一次改完，目标已存在就是合并。执行前必须把影响面摆出来让人确认。 -->
    <Dialog
      v-model:visible="renameVisible"
      modal
      :draggable="false"
      :style="{ width: '460px', maxWidth: 'calc(100vw - 32px)' }"
    >
      <!-- 副标题说清楚会动到哪三处。这句是执行前最该看见的，压在表单最底下等于没写；
           PrimeVue 的 header 属性只放得下一行文本，要副标题只能走 #header 插槽 -->
      <template #header>
        <div class="sp-dialog-head">
          <div class="sp-dialog-title">尺寸改名 / 合并</div>
          <p class="sp-dialog-desc">会同时改商品档案、规格字典和换算规则</p>
        </div>
      </template>

      <div class="sp-form">
        <template v-if="renameStep === 1">
          <div class="sp-field">
            <label class="sp-label">原尺寸</label>
            <div class="sp-rename-from">{{ renameFrom }}</div>
          </div>

          <div class="sp-field">
            <label class="sp-label">新的尺寸 <span class="sp-req">*</span></label>
            <FbComboboxInput
              v-model="renameTo"
              :options="renameTargetOptions"
              placeholder="输入正确的尺寸，或选一个已有的合并过去"
            />
          </div>
        </template>

        <!-- 第二步：改动大到要停一下手。这里不再让改目标，只重述一遍要做什么 -->
        <div v-else class="sp-rename-warn">
          <FluentIcon name="warning" :size="16" class="sp-rename-warn-icon" />
          <div>
            <div class="sp-rename-warn-title">这是一次大范围改动，改完无法撤销</div>
            <p class="sp-rename-warn-text">
              <strong>{{ renameFrom }}</strong> → <strong>{{ renameTo.trim() }}</strong>，
              影响 <strong>{{ renamePlan?.goodsCount ?? 0 }}</strong> 个编号。
              改错只能从备份恢复，请确认无误后输入系统安全码。
            </p>
          </div>
        </div>

        <div v-if="renamePlanLoading" class="sp-hint">正在计算影响范围…</div>
        <div v-else-if="renamePlan" class="sp-rename-plan">
          <div class="sp-rename-row">
            <FluentIcon name="tag" :size="13" />
            <span>
              <strong>{{ renamePlan.goodsCount }}</strong> 个编号将会受到影响
              <!--<strong>{{ renamePlan.toSizeText }}</strong>-->
            </span>
          </div>
          <!--<div v-if="renamePlan.targetGoodsCount > 0" class="sp-rename-row is-merge">
            <FluentIcon name="arrow-swap" :size="13" />
            <span>
              目标尺寸已有 <strong>{{ renamePlan.targetGoodsCount }}</strong> 个编号，
              <strong>这是一次合并</strong>，不是单纯改名
            </span>
          </div>-->
          <div v-if="renamePlan.movedProfileCount > 0" class="sp-rename-row">
            <FluentIcon name="ruler" :size="13" />
            <span>
              <strong>{{ renamePlan.movedProfileCount }}</strong> 条换算规则会挪过去<template
                v-if="renamePlan.mergedProfileCount > 0"
              >，其中 <strong>{{ renamePlan.mergedProfileCount }}</strong> 条与目标已有的完全相同，
                会合并掉（<strong>{{ renamePlan.rebindGoodsCount }}</strong> 个显式绑定的编号改绑到保留的那条）</template>
            </span>
          </div>
          <div v-if="renamePlan.documentCount > 0" class="sp-rename-row is-note">
            <FluentIcon name="info" :size="13" />
            <span>
              有 <strong>{{ renamePlan.documentCount }}</strong> 条进货记录用到这个尺寸，
              <strong>不会被改动</strong>
            </span>
          </div>
        </div>

        <div v-if="renameStep === 2" class="sp-field">
          <label class="sp-label">系统安全码 <span class="sp-req">*</span></label>
          <InputText
            v-if="renamePlan?.securityCodeSet"
            v-model="renameCode"
            type="password"
            autocomplete="off"
            placeholder="请输入系统安全码"
            @keyup.enter="doRename"
          />
          <small v-if="renamePlan?.securityCodeSet" class="sp-hint">
            与「清空日志 / 工资管理」用的是同一个安全码，在「设置 → 系统安全码管理」里维护。
          </small>
          <small v-else class="sp-err">
            系统还没有设置安全码，请先到「设置 → 系统安全码管理」设置后再来改名。
          </small>
        </div>

        <small v-if="renameErr" class="sp-err">{{ renameErr }}</small>
      </div>

      <template #footer>
        <Button label="取消" text severity="secondary" @click="renameVisible = false" />
        <Button
          v-if="renameStep === 2"
          label="上一步"
          text
          severity="secondary"
          :disabled="renaming"
          @click="renameStep = 1"
        />
        <Button
          :label="renameConfirmLabel"
          :disabled="renameConfirmDisabled"
          :severity="renameStep === 2 ? 'danger' : undefined"
          @click="doRename"
        />
      </template>
    </Dialog>
  </div>
</template>

<style scoped>
.fui-spec-workspace {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 0 20px 24px;
  overflow: hidden;
  background-color: var(--bg-app, #F8F8F8);
  color: var(--fui-text-1);
  font-family: var(--fui-font-base);
  -webkit-font-smoothing: antialiased;
}

/* ── 页头 ──
   与 GoodsView / SupplierView 同一套：通栏白条 + 底边线，抵消 workspace 的左右内边距；
   统计不做成小卡片，只用一条竖线跟标题分开。改这里时三个页面要一起改。 */
.page-bar {
  min-height: 52px;
  margin: 0 -20px;
  padding: 0 20px;
  background-color: var(--fui-neutral-bg-1);
  border-bottom: 1px solid var(--fui-stroke-2);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex: 0 0 auto;
}

.page-heading {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
  min-width: 0;
}

.page-heading h1 {
  margin: 0;
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-text-1);
  line-height: 1.25;
  letter-spacing: -0.2px;
  white-space: nowrap;
}

.heading-desc {
  margin: 0;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  line-height: 1.2;
  white-space: nowrap;
}

.stat-chips {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  gap: 16px;
  padding-left: 20px;
  margin-left: 4px;
  border-left: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-2);
  font-size: var(--fui-fs-sm);
  overflow: hidden;
  min-width: 0;
}

.stat-chip {
  display: flex;
  align-items: baseline;
  gap: 4px;
  white-space: nowrap;
}

.stat-label {
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  color: var(--fui-text-3);
  white-space: nowrap;
}

.stat-value {
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-base);
  font-weight: 700;
  color: var(--fui-text-1);
  white-space: nowrap;
}

/* 多箱规是要人工确认的信号，留一点警示色；没有底色框，跟其他统计项同一密度 */
.stat-chip.is-warn .stat-value { color: var(--fui-warning-fg, #b45309); }

.stat-divider {
  width: 1px;
  height: 14px;
  background-color: var(--fui-stroke-1);
  flex-shrink: 0;
}

/* ── 工具栏 ── */
.sp-filter-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  cursor: pointer;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-1);
  flex-shrink: 0;
  white-space: nowrap;
}
.sp-filter-chip:hover { border-color: var(--fui-brand); }
.sp-filter-chip.is-on {
  border-color: var(--fui-brand);
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
}
.sp-filter-count {
  font-size: var(--fui-fs-xs);
  padding: 0 6px;
  border-radius: 999px;
  background: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
}

/* ── 工具栏布局 ── */
.fui-toolbar-row {
  display: flex;
  gap: 12px;
  align-items: center;
  flex-wrap: wrap;
}
.fui-filter-card {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10px;
}
.fui-filter-card :deep(.pm-search-box) {
  width: 100%;
  max-width: 380px;
}
.fui-action-card {
  display: flex;
  align-items: center;
  flex-shrink: 0;
}

.tnum {
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum";
}

/* ── 表格 ── */
/* 表格卡片同样对齐 GoodsView：同一套描边 / 圆角 / 阴影 token */
.fui-table-card {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-card);
}
.fui-spec-table { flex: 1; min-height: 0; }

/* 行高放宽与字体实化：设定 13px、主文字色 --fui-text-1，消除 400 细体在灰阶平滑下的发虚感 */
.fui-spec-table :deep(.p-datatable-tbody > tr > td) {
  height: 48px;
  padding: 10px 14px;
  font-size: var(--fui-fs-base);
  color: var(--fui-text-1);
}
.fui-spec-table :deep(.p-datatable-thead > tr > th) {
  height: 40px;
  padding: 10px 14px;
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  color: var(--fui-text-2);
}

.sp-size-cell { display: flex; align-items: center; gap: 8px; }
.sp-size-name {
  font-size: var(--fui-fs-base);
  font-weight: 600;
  color: var(--fui-text-1);
  letter-spacing: -0.1px;
}
.sp-size-unit { font-size: var(--fui-fs-xs); color: var(--fui-text-3); font-weight: 500; }

.sp-goods-count {
  font-size: var(--fui-fs-base);
  font-weight: 600;
  color: var(--fui-text-1);
}
.sp-goods-count.fui-muted {
  font-weight: 400;
  color: var(--fui-text-disabled);
}

.sp-conv-cell { display: flex; align-items: center; gap: 8px; }
.sp-conv-text {
  font-size: var(--fui-fs-base);
  font-weight: 500;
  color: var(--fui-text-1);
}

.sp-remark-text {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-2);
}
.sp-remark-text.fui-muted {
  color: var(--fui-text-disabled);
}

/* 展开箭头在配了换算（≥1 条规则）的行出现；未配置的行留同宽占位，尺寸文本才对得齐 */
.sp-expander,
.sp-expander-hole {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
}
.sp-expander {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 4px;
  background: transparent;
  cursor: pointer;
  color: var(--fui-text-3);
  padding: 0;
}
.sp-expander:hover { background: var(--fui-neutral-hover); color: var(--fui-text-1); }
.sp-expander-hole { display: inline-block; }

.sp-conv-cell { display: flex; align-items: center; gap: 8px; }

/* 展开区：同尺寸的每条箱规一行，默认那条也列出来 */
.sp-expansion {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 4px 0 4px 26px;
  background: var(--fui-neutral-bg-2);
}
.sp-expansion-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 12px 4px 0;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-1);
}
.sp-expansion-conv { min-width: 190px; font-weight: 500; }
.sp-expansion-remark { font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.sp-expansion-gap { flex: 1; }
.sp-ambiguous {
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
}
.sp-default-badge {
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
}
.sp-link {
  border: 0;
  background: transparent;
  cursor: pointer;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  padding: 2px 6px;
  border-radius: 4px;
}
.sp-link:hover { color: var(--fui-brand); background: var(--fui-brand-subtle); }
.sp-row-actions { display: flex; align-items: center; gap: 4px; justify-content: flex-end; }
.sp-icon-btn {
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: var(--fui-radius-sm, 4px);
  background: transparent;
  cursor: pointer;
  color: var(--fui-text-2);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  transition: all 0.12s ease;
}
.sp-icon-btn:hover:not(:disabled) {
  background: var(--fui-neutral-hover);
  color: var(--fui-text-1);
}
.sp-icon-btn:disabled {
  opacity: 0.28;
  cursor: not-allowed;
}
.sp-icon-btn.is-cta {
  color: var(--fui-brand);
}
.sp-icon-btn.is-cta:hover:not(:disabled) {
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
}
.sp-icon-btn.is-danger:hover:not(:disabled) {
  background: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
}

/* 行操作二级菜单 */
.spec-action-menu { min-width: 150px; }
.spec-action-menu-link.is-danger,
.spec-action-menu-link.is-danger .p-menu-item-icon,
.spec-action-menu-link.is-danger .p-menu-item-label {
  color: var(--fui-danger-fg) !important;
}

.sp-empty {
  padding: 32px 16px;
  text-align: center;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
  line-height: 1.8;
}
.fui-muted { color: var(--fui-text-3); }
.sp-foot { margin: 0; font-size: var(--fui-fs-sm); color: var(--fui-text-3); }

/* ── 弹窗 ── */
.sp-form { display: flex; flex-direction: column; gap: 12px; }
/* 表单按「尺寸 / 换算规则 / 备注」分成三节，节与节之间用通栏分割线隔开（对齐 GoodsFormModal） */
.sp-section { display: flex; flex-direction: column; gap: 10px; }
.sp-divider {
  height: 1px;
  background-color: var(--fui-stroke-2);
  margin: 2px -16px;
  width: calc(100% + 32px);
  border: none;
  flex-shrink: 0;
}
.sp-field { display: flex; flex-direction: column; gap: 4px; flex: 1; min-width: 0; }
.sp-field-row { display: flex; gap: 10px; }
/* 尺寸单位分段控件：与商品档案弹窗的「规格单位」同一套观感 */
.sp-dim-seg {
  display: flex;
  align-items: center;
  width: 100%;
  padding: 2px;
  gap: 2px;
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-2, #FAFAFA);
  height: 32px;
  box-sizing: border-box;
}
.sp-dim-seg button {
  flex: 1;
  min-width: 0;
  height: 26px;
  padding: 0 4px;
  border: 0;
  border-radius: var(--fui-radius-sm, 2px);
  background: transparent;
  color: var(--fui-text-2, #424242);
  font: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: all 80ms ease;
}
.sp-dim-seg button:hover {
  color: var(--fui-text-1, #242424);
  background: var(--fui-neutral-hover, rgba(0, 0, 0, 0.04));
}
.sp-dim-seg button.active {
  background: var(--fui-neutral-bg-1, #FFFFFF);
  color: var(--fui-brand, #0F6CBD);
  font-weight: 650;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}
.sp-label { font-size: var(--fui-fs-sm); font-weight: 600; color: var(--fui-text-1); }
.sp-req { color: var(--fui-danger-fg); }
.sp-hint { font-size: var(--fui-fs-xs); color: var(--fui-text-3); line-height: 1.6; }
/* 规则预览：把四个输入框拼成一句人话，录完一眼就能核对是不是「7支=1盒」 */
.sp-rule-preview {
  padding: 6px 10px;
  border-radius: var(--fui-radius-sm, 4px);
  background: var(--fui-neutral-bg-3);
}
.sp-rule-preview strong { color: var(--fui-text-1); }
.sp-err { font-size: var(--fui-fs-sm); color: var(--fui-danger-fg); }

/* 改名弹窗的标题 + 副标题 */
.sp-dialog-head { min-width: 0; }
.sp-dialog-title {
  font-size: var(--fui-fs-lg);
  font-weight: 650;
  line-height: 22px;
  color: var(--fui-text-1);
}
.sp-dialog-desc {
  margin: 2px 0 0;
  font-size: var(--fui-fs-sm);
  line-height: 17px;
  color: var(--fui-text-3);
}

/* 第二步的警示块：影响面超过 10 个编号才出现，用来把「无法撤销」摆在眼前 */
.sp-rename-warn {
  display: flex;
  gap: 8px;
  align-items: flex-start;
  padding: 10px;
  border-radius: var(--fui-radius-sm, 4px);
  border: 1px solid var(--fui-danger-stroke);
  background: var(--fui-danger-bg);
}
.sp-rename-warn-icon { color: var(--fui-danger-fg); flex-shrink: 0; margin-top: 1px; }
.sp-rename-warn-title {
  font-size: var(--fui-fs-sm);
  font-weight: 650;
  color: var(--fui-danger-fg);
  line-height: 18px;
}
.sp-rename-warn-text {
  margin: 3px 0 0;
  font-size: var(--fui-fs-sm);
  line-height: 1.6;
  color: var(--fui-text-2);
}
.sp-rename-warn-text strong { color: var(--fui-text-1); }

/* 改名影响面：执行前必须让人看清动了什么，尤其「这是一次合并」和「单据不动」两条 */
.sp-rename-from {
  padding: 6px 10px;
  border-radius: var(--fui-radius-sm, 4px);
  background: var(--fui-neutral-bg-3);
  font-weight: 600;
  color: var(--fui-text-1);
}
.sp-rename-plan {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border-radius: var(--fui-radius-sm, 4px);
  background: var(--fui-neutral-bg-3);
}
.sp-rename-row {
  display: flex;
  gap: 6px;
  align-items: flex-start;
  font-size: var(--fui-fs-sm);
  line-height: 1.6;
  color: var(--fui-text-2);
}
.sp-rename-row strong { color: var(--fui-text-1); }
.sp-rename-row.is-merge { color: var(--fui-warning-fg, #8a6100); }
.sp-rename-row.is-merge strong { color: inherit; }
.sp-rename-row.is-note { color: var(--fui-text-3); }
</style>
