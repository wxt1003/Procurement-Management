<script setup lang="ts">
/**
 * 规格换算管理页。
 *
 * 一条规格 = (尺寸, 片/箱, kg/箱)，同一尺寸可以有多条箱规。
 *
 * **表格的一行是一个尺寸，不是一条箱规**（2026-09-08 返工）：补资料的工作单元就是尺寸，
 * 而且实测 90 个尺寸里只有 8 个配了换算——按箱规平铺的话另外 82 个根本进不了表格，
 * 只能另开一张「待配置」卡片，页面被劈成两半。同尺寸有 ≥2 条箱规时（实测 2 个尺寸）
 * 才多出一个展开箭头，主行永远显示默认那条，单箱规的尺寸不用点开就能看见换算。
 *
 * 商品编号默认跟随该尺寸的默认规格，需要显式绑定的是个例。
 * 刻意**不做**合并 / 拆分 / 批量改挂，理由见备忘录结论 16/17。
 */
import { computed, onMounted, ref } from 'vue'
import DataTable from 'primevue/datatable'
import Column from 'primevue/column'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import InputNumber from 'primevue/inputnumber'
import FbComboboxInput from '../components/frappe/FbComboboxInput.vue'
import SearchBox from '../components/common/SearchBox.vue'
import {
  createSpecProfile,
  deleteSpecProfile,
  getGoodsSpecs,
  getSpecProfiles,
  getSpecSizeCoverage,
  setDefaultSpecProfile,
  updateSpecProfile,
} from '../services/goodsService'
import { useAppToast } from '../composables/useAppToast'
import { useConfirmDialog } from '../composables/useConfirmDialog'
import { useDataSyncRefresh } from '../composables/useDataSyncRefresh'
import { errMsg } from '../utils/errors'
import type { SpecProfile, SpecSizeCoverage } from '../types'

const appToast = useAppToast()
const { confirmDanger } = useConfirmDialog()

const profiles = ref<SpecProfile[]>([])
const coverage = ref<SpecSizeCoverage[]>([])
const knownSizes = ref<string[]>([])
const loading = ref(false)
const search = ref('')

/** 每个尺寸覆盖多少个编号，查表用 */
const goodsCountBySize = computed(() => {
  const map = new Map<string, number>()
  for (const item of coverage.value) map.set(item.sizeText, item.goodsCount)
  return map
})

/** 一行 = 一个尺寸；箱规挂在 `profiles` 上，主行显示默认那条 */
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
 * 万一某条箱规的尺寸文本没有任何商品在用（比如录的时候写错一个字），
 * 只认 coverage 会让这条箱规整个从页面上消失——用户既看不见也删不掉。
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

  const list = Array.from(map.values())
  for (const row of list) {
    row.profiles.sort((a, b) => {
      if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1
      if (a.piecesPerBox !== b.piecesPerBox) return a.piecesPerBox - b.piecesPerBox
      return a.id - b.id
    })
    // 后端保证每个尺寸至多一条默认、且第一条自动成为默认，`??` 只是兜底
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

/** 只有 ≥2 条箱规的尺寸能展开；主行已经显示了默认那条，单箱规展开没有任何新信息 */
const expandedRows = ref<Record<string, boolean>>({})

function isExpandable(row: SizeRow) {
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
const ambiguousSizeCount = computed(() => sizeRows.value.filter(isExpandable).length)

async function load() {
  loading.value = true
  try {
    const [list, sizes, cover] = await Promise.all([
      getSpecProfiles(),
      getGoodsSpecs(),
      getSpecSizeCoverage(),
    ])
    profiles.value = list
    knownSizes.value = sizes
    coverage.value = cover
    pruneExpanded()
  } finally {
    loading.value = false
  }
}

/** 删到只剩一条箱规的尺寸不该继续留着展开状态，否则会展开出一行重复信息 */
function pruneExpanded() {
  const keep: Record<string, boolean> = {}
  for (const row of sizeRows.value) {
    if (isExpandable(row) && expandedRows.value[row.sizeText] !== undefined) keep[row.sizeText] = true
  }
  expandedRows.value = keep
}

onMounted(load)
useDataSyncRefresh(['goods'], load)

// ── 新增 / 编辑 ───────────────────────────────────────────────────────────
const dialogVisible = ref(false)
const editingId = ref(0)
const saving = ref(false)
const formErr = ref('')
const form = ref({
  sizeText: '',
  specUnit: 'mm',
  piecesPerBox: null as number | null,
  weightPerBox: null as number | null,
  remark: '',
})

const isEditing = computed(() => editingId.value > 0)
const dialogSizeGoodsCount = computed(() => goodsCountBySize.value.get(form.value.sizeText.trim()) ?? 0)

function openCreate(sizeText = '') {
  editingId.value = 0
  form.value = { sizeText, specUnit: 'mm', piecesPerBox: null, weightPerBox: null, remark: '' }
  formErr.value = ''
  dialogVisible.value = true
}

function openEdit(profile: SpecProfile) {
  editingId.value = profile.id
  form.value = {
    sizeText: profile.sizeText,
    specUnit: profile.specUnit,
    piecesPerBox: profile.piecesPerBox || null,
    weightPerBox: profile.weightPerBox || null,
    remark: profile.remark,
  }
  formErr.value = ''
  dialogVisible.value = true
}

async function doSave() {
  const sizeText = form.value.sizeText.trim()
  if (!sizeText) { formErr.value = '请填写尺寸'; return }
  // 片/箱必须一次填完：换算的核心就是它，留空的规格挂上去也算不出箱数
  if (!form.value.piecesPerBox || form.value.piecesPerBox <= 0) {
    formErr.value = '每箱片数必须大于 0'
    return
  }

  saving.value = true
  formErr.value = ''
  try {
    const payload = {
      sizeText,
      specUnit: form.value.specUnit.trim(),
      piecesPerBox: form.value.piecesPerBox,
      weightPerBox: form.value.weightPerBox ?? 0,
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
    // 刚给某个尺寸加了第二条箱规：自动展开，否则新加的那条藏在折叠里，看着像没保存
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

function conversionText(profile: SpecProfile) {
  const parts: string[] = []
  if (profile.piecesPerBox > 0) parts.push(`${profile.piecesPerBox} 片/箱`)
  if (profile.weightPerBox > 0) parts.push(`${profile.weightPerBox} kg/箱`)
  return parts.join(' · ') || '未填写换算'
}
</script>

<template>
  <div class="fui-spec-workspace">
    <!-- ── 顶部标题与极简统计条（骨架与 GoodsView / SupplierView 一致：通栏、不做成卡片） ── -->
    <header class="page-bar" role="region" aria-label="规格换算概览">
      <div class="page-heading">
        <h1>规格换算管理</h1>
        <p class="heading-desc">维护「1 箱 = 几片 / 多少公斤」，编号默认跟随该尺寸的默认规格</p>
      </div>

      <div class="stat-chips">
        <div class="stat-chip" title="已经配了换算资料的尺寸数 / 全部尺寸">
          <span class="stat-label">已配置尺寸</span>
          <span class="stat-value tnum">{{ configuredSizeCount }}</span>
          <span class="stat-label">/ {{ sizeRows.length }}</span>
        </div>

        <div class="stat-divider"></div>

        <div class="stat-chip" title="这些编号已经能算出箱数">
          <span class="stat-label">已覆盖编号</span>
          <span class="stat-value tnum">{{ coveredGoodsCount }}</span>
          <span class="stat-label">/ {{ totalGoodsCount }}</span>
        </div>

        <template v-if="ambiguousSizeCount > 0">
          <div class="stat-divider"></div>
          <div class="stat-chip is-warn" title="这些尺寸有多种箱规，跟随默认的编号可能需要人工确认">
            <span class="stat-label">多种箱规</span>
            <span class="stat-value tnum">{{ ambiguousSizeCount }}</span>
            <span class="stat-label">个尺寸</span>
          </div>
        </template>
      </div>
    </header>

    <div class="fui-toolbar-row">
      <section class="fui-filter-card" aria-label="搜索">
        <SearchBox v-model="search" placeholder="按尺寸或备注搜索..." :debounce="200" />
      </section>
      <!--
        未配置的尺寸就在表里（按覆盖编号数排在前面），这里只是把视野收窄成工作队列，
        不再像上一版那样单独挂一张卡片——那会把页面劈成「表格」和「表格外的尺寸」两半。
      -->
      <button
        v-if="pendingCount > 0"
        type="button"
        class="sp-filter-chip"
        :class="{ 'is-on': onlyPending }"
        :aria-pressed="onlyPending"
        title="只看还没有换算资料的尺寸。没有换算不影响开单，只是算不出箱数"
        @click="onlyPending = !onlyPending"
      >
        <FluentIcon :name="onlyPending ? 'checkmark' : 'filter'" :size="13" />
        <span>只看未配置</span>
        <span class="sp-filter-count tnum">{{ pendingCount }}</span>
      </button>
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
                :title="`该尺寸有 ${data.profiles.length} 种箱规，展开逐条查看`"
                @click="toggleExpand(data)"
              >
                <FluentIcon :name="expandedRows[data.sizeText] !== undefined ? 'chevron-down' : 'chevron-right'" :size="12" />
              </button>
              <span v-else class="sp-expander-hole" aria-hidden="true" />
              <strong>{{ data.sizeText }}</strong>
              <span v-if="data.specUnit" class="sp-size-unit">{{ data.specUnit }}</span>
              <span
                v-if="isExpandable(data)"
                class="sp-ambiguous"
                title="该尺寸有多种箱规：跟随默认的编号需要人工确认到底是哪一种"
              >{{ data.profiles.length }} 种箱规</span>
            </div>
          </template>
        </Column>

        <Column header="覆盖编号" style="width: 110px">
          <template #body="{ data }">
            <span class="tnum" :class="{ 'fui-muted': data.goodsCount === 0 }">{{ data.goodsCount }}</span>
          </template>
        </Column>

        <Column header="换算" style="min-width: 240px">
          <template #body="{ data }">
            <div v-if="data.defaultProfile" class="sp-conv-cell">
              <span>{{ conversionText(data.defaultProfile) }}</span>
              <span v-if="isExpandable(data)" class="sp-default-badge">默认</span>
              <button
                v-if="isExpandable(data)"
                type="button"
                class="sp-link"
                @click="toggleExpand(data)"
              >另有 {{ data.profiles.length - 1 }} 种</button>
            </div>
            <div v-else class="sp-conv-cell">
              <span class="fui-muted">未配置</span>
              <button
                type="button"
                class="sp-link is-cta"
                :title="`为 ${data.sizeText} 录入换算，影响 ${data.goodsCount} 个编号`"
                @click="openCreate(data.sizeText)"
              >去录入</button>
            </div>
          </template>
        </Column>

        <Column header="备注" style="min-width: 140px">
          <template #body="{ data }">
            <span :class="{ 'fui-muted': !data.defaultProfile?.remark }">{{ data.defaultProfile?.remark || '—' }}</span>
          </template>
        </Column>

        <Column header="操作" style="width: 108px; text-align: right" header-style="text-align: right">
          <template #body="{ data }">
            <div v-if="data.defaultProfile" class="sp-row-actions">
              <button type="button" class="sp-icon-btn" title="编辑这条换算" @click="openEdit(data.defaultProfile)">
                <FluentIcon name="edit" :size="13" />
              </button>
              <button
                type="button"
                class="sp-icon-btn is-danger"
                title="删除这条换算"
                @click="doDelete(data.defaultProfile, data.goodsCount)"
              >
                <FluentIcon name="delete" :size="13" />
              </button>
            </div>
          </template>
        </Column>

        <!-- 展开区只在 ≥2 条箱规时出现；默认那条也列出来，否则展开后看到的和主行对不上 -->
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
                title="设为该尺寸的默认；跟随默认的编号会立刻改用这条"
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

    <p class="sp-foot">
      尺寸按覆盖的编号数排序，从上往下补收益最大。没有换算不影响开单，只是算不出箱数；
      删除规格时，显式绑定它的编号会退回「跟随默认」，同样不会挡住开单。
    </p>

    <Dialog
      v-model:visible="dialogVisible"
      modal
      :draggable="false"
      :style="{ width: '440px', maxWidth: 'calc(100vw - 32px)' }"
      :header="isEditing ? '编辑规格' : '新增规格'"
    >
      <div class="sp-form">
        <div class="sp-field">
          <label class="sp-label">尺寸 <span class="sp-req">*</span></label>
          <FbComboboxInput
            v-model="form.sizeText"
            :options="knownSizes"
            placeholder="输入或选择尺寸，如 600*1200"
          />
          <small v-if="dialogSizeGoodsCount > 0" class="sp-hint">
            商品档案里有 <strong>{{ dialogSizeGoodsCount }}</strong> 个编号用这个尺寸
          </small>
        </div>

        <div class="sp-field-row">
          <div class="sp-field">
            <label class="sp-label">每箱片数 <span class="sp-req">*</span></label>
            <InputNumber v-model="form.piecesPerBox" :min="0" :max-fraction-digits="3" placeholder="4" />
          </div>
          <div class="sp-field">
            <label class="sp-label">每箱重量 (kg)</label>
            <InputNumber v-model="form.weightPerBox" :min="0" :max-fraction-digits="3" placeholder="可留空" />
          </div>
        </div>

        <div class="sp-field-row">
          <div class="sp-field">
            <label class="sp-label">尺寸单位</label>
            <InputText v-model="form.specUnit" placeholder="mm" />
          </div>
          <div class="sp-field">
            <label class="sp-label">备注</label>
            <InputText v-model="form.remark" placeholder="选填，如「陶美标准箱」" />
          </div>
        </div>

        <small v-if="formErr" class="sp-err">{{ formErr }}</small>
        <small class="sp-hint">重量当前只做展示，不参与任何金额计算，可以先留空慢慢补。</small>
      </div>

      <template #footer>
        <Button label="取消" text severity="secondary" @click="dialogVisible = false" />
        <Button :label="saving ? '保存中…' : '保存'" :disabled="saving" @click="doSave" />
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
  background-color: var(--fui-neutral-bg-3);
  color: var(--fui-text-2);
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
  font-size: 16px;
  font-weight: 600;
  color: var(--fui-text-1);
  line-height: 1.25;
  letter-spacing: -0.2px;
  white-space: nowrap;
}

.heading-desc {
  margin: 0;
  font-size: 11.5px;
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
  font-size: 12.5px;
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
  font-size: 11.5px;
  font-weight: 500;
  color: var(--fui-text-3);
  white-space: nowrap;
}

.stat-value {
  font-family: var(--fui-font-number);
  font-size: 13px;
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
  font-size: 12.5px;
  color: var(--fui-text-1);
}
.sp-filter-chip:hover { border-color: var(--fui-brand); }
.sp-filter-chip.is-on {
  border-color: var(--fui-brand);
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
}
.sp-filter-count {
  font-size: 11px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
}

/* ── 工具栏布局 ── */
.fui-toolbar-row { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
/*
 * 搜索框给 460px 上限，不拉满：工具栏没有卡片兜边界，满宽的输入框在画布上像个表单字段；
 * 留出右边的空白，筛选与「新增规格」靠右，视觉上更稳。
 */
.fui-filter-card { flex: 1; min-width: 240px; }
.fui-filter-card :deep(.pm-search-box) { width: 100%; max-width: 460px; }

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

.sp-size-cell { display: flex; align-items: center; gap: 8px; }
.sp-size-unit { font-size: 11px; color: var(--fui-text-3); }

/* 展开箭头只在多箱规的行出现；单箱规的行留同宽占位，尺寸文本才对得齐 */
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
  font-size: 12.5px;
  color: var(--fui-text-1);
}
.sp-expansion-conv { min-width: 190px; }
.sp-expansion-remark { font-size: 11.5px; color: var(--fui-text-3); }
.sp-expansion-gap { flex: 1; }
.sp-ambiguous {
  font-size: 10.5px;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
}
.sp-default-badge {
  font-size: 11px;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
}
.sp-link {
  border: 0;
  background: transparent;
  cursor: pointer;
  font-size: 11.5px;
  color: var(--fui-text-3);
  padding: 2px 6px;
  border-radius: 4px;
}
.sp-link:hover { color: var(--fui-brand); background: var(--fui-brand-subtle); }
/* 「去录入」是这个页面在补资料期间最该被点的东西，给它常驻的主色 */
.sp-link.is-cta { color: var(--fui-brand); font-weight: 600; }

.sp-row-actions { display: flex; gap: 4px; justify-content: flex-end; }
.sp-icon-btn {
  border: 0;
  background: transparent;
  cursor: pointer;
  color: var(--fui-text-3);
  padding: 4px 6px;
  border-radius: 4px;
  display: inline-flex;
}
.sp-icon-btn:hover { background: var(--fui-neutral-hover); color: var(--fui-text-1); }
.sp-icon-btn.is-danger:hover {
  background: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
}

.sp-empty {
  padding: 32px 16px;
  text-align: center;
  color: var(--fui-text-3);
  font-size: 12.5px;
  line-height: 1.8;
}
.fui-muted { color: var(--fui-text-3); }
.sp-foot { margin: 0; font-size: 11.5px; color: var(--fui-text-3); }

/* ── 弹窗 ── */
.sp-form { display: flex; flex-direction: column; gap: 12px; }
.sp-field { display: flex; flex-direction: column; gap: 4px; flex: 1; min-width: 0; }
.sp-field-row { display: flex; gap: 10px; }
.sp-label { font-size: 12px; font-weight: 600; color: var(--fui-text-1); }
.sp-req { color: var(--fui-danger-fg); }
.sp-hint { font-size: 11px; color: var(--fui-text-3); line-height: 1.6; }
.sp-err { font-size: 11.5px; color: var(--fui-danger-fg); }
</style>
