<script setup lang="ts">
/**
 * 规格换算管理页。
 *
 * 一条规格 = (尺寸, 片/箱, kg/箱)，同一尺寸可以有多条箱规，所以表格里每行显示的是换算而不是尺寸——
 * 只显示尺寸的话用户分不清该选哪条。商品编号默认跟随该尺寸的默认规格，需要显式绑定的是个例。
 *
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

/** 同尺寸有 ≥2 条箱规 = 有歧义，跟随默认的编号可能需要人工确认（备忘录 5.2） */
const profileCountBySize = computed(() => {
  const map = new Map<string, number>()
  for (const item of profiles.value) {
    map.set(item.sizeText, (map.get(item.sizeText) ?? 0) + 1)
  }
  return map
})

type Row = SpecProfile & { goodsCount: number; siblingCount: number }

const rows = computed<Row[]>(() => {
  const keyword = search.value.trim().toLowerCase()
  return profiles.value
    .filter(item => !keyword
      || item.sizeText.toLowerCase().includes(keyword)
      || item.remark.toLowerCase().includes(keyword))
    .map(item => ({
      ...item,
      goodsCount: goodsCountBySize.value.get(item.sizeText) ?? 0,
      siblingCount: profileCountBySize.value.get(item.sizeText) ?? 1,
    }))
    .sort((a, b) => {
      // 覆盖编号多的尺寸排前面，同尺寸内默认的那条排前面
      if (a.sizeText !== b.sizeText) {
        if (a.goodsCount !== b.goodsCount) return b.goodsCount - a.goodsCount
        return a.sizeText.localeCompare(b.sizeText, 'zh-CN')
      }
      if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1
      return a.piecesPerBox - b.piecesPerBox
    })
})

/** 还没配换算的尺寸，按覆盖的编号数降序——这就是补资料的工作队列 */
const pendingSizes = computed(() => coverage.value.filter(item => item.profileCount === 0))

const configuredSizeCount = computed(() => profileCountBySize.value.size)
const coveredGoodsCount = computed(() =>
  coverage.value.filter(item => item.profileCount > 0).reduce((sum, item) => sum + item.goodsCount, 0))
const totalGoodsCount = computed(() => coverage.value.reduce((sum, item) => sum + item.goodsCount, 0))
const ambiguousSizeCount = computed(() =>
  Array.from(profileCountBySize.value.values()).filter(count => count >= 2).length)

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
  } finally {
    loading.value = false
  }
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

function doDelete(row: Row) {
  confirmDanger({
    message: row.goodsCount > 0
      ? `确认删除「${row.sizeText}」的这条换算？该尺寸下 ${row.goodsCount} 个编号会退回跟随默认。`
      : `确认删除「${row.sizeText}」的这条换算？`,
    onAccept: async () => {
      try {
        await deleteSpecProfile(row.id)
        await load()
        appToast.success('已删除', row.sizeText, 2000)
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
    <header class="page-bar" role="region" aria-label="规格换算概览">
      <div class="page-heading">
        <h1>规格换算管理</h1>
        <p class="heading-desc">
          维护「1 箱 = 几片 / 多少公斤」。商品编号默认跟随该尺寸的默认规格，个别编号箱规不同时在商品档案里单独指定
        </p>
      </div>

      <div class="stat-chips">
        <div class="stat-chip">
          <span class="stat-label">已配置尺寸</span>
          <span class="stat-value tnum">{{ configuredSizeCount }}</span>
          <span class="stat-label">/ {{ coverage.length }}</span>
        </div>
        <div class="stat-chip">
          <span class="stat-label">已覆盖编号</span>
          <span class="stat-value tnum">{{ coveredGoodsCount }}</span>
          <span class="stat-label">/ {{ totalGoodsCount }}</span>
        </div>
        <div v-if="ambiguousSizeCount > 0" class="stat-chip is-warn" title="这些尺寸有多种箱规，跟随默认的编号可能需要人工确认">
          <span class="stat-label">多种箱规</span>
          <span class="stat-value tnum">{{ ambiguousSizeCount }}</span>
          <span class="stat-label">个尺寸</span>
        </div>
      </div>
    </header>

    <!-- 待配置队列：尺寸只有几十个但编号有几千个，先录覆盖最多的收益最大 -->
    <section v-if="pendingSizes.length > 0" class="sp-pending" aria-label="待配置换算的尺寸">
      <div class="sp-pending-head">
        <strong>还有 {{ pendingSizes.length }} 个尺寸没有换算资料</strong>
        <span class="sp-pending-hint">按覆盖的编号数排序，点一下直接录入。没有换算不影响开单，只是算不出箱数</span>
      </div>
      <div class="sp-pending-list">
        <button
          v-for="item in pendingSizes"
          :key="item.sizeText"
          type="button"
          class="sp-pending-chip"
          :title="`为 ${item.sizeText} 录入换算，影响 ${item.goodsCount} 个编号`"
          @click="openCreate(item.sizeText)"
        >
          <span class="sp-pending-size">{{ item.sizeText }}</span>
          <span class="sp-pending-count tnum">{{ item.goodsCount }}</span>
        </button>
      </div>
    </section>

    <div class="fui-toolbar-row">
      <section class="fui-filter-card" aria-label="搜索">
        <SearchBox v-model="search" placeholder="按尺寸或备注搜索..." :debounce="200" />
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
        :value="rows"
        :loading="loading"
        data-key="id"
        scrollable
        scroll-height="flex"
        size="small"
        class="fui-spec-table"
      >
        <template #empty>
          <div class="sp-empty">
            <template v-if="search.trim()">没有匹配的规格</template>
            <template v-else>
              还没有任何换算资料。规格表从空表开始由人工建——<strong>宁可没有换算，也不要有错的换算</strong>，
              录错了会安静地算错钱。
            </template>
          </div>
        </template>

        <Column field="sizeText" header="尺寸" style="min-width: 160px">
          <template #body="{ data }">
            <div class="sp-size-cell">
              <strong>{{ data.sizeText }}</strong>
              <span v-if="data.specUnit" class="sp-size-unit">{{ data.specUnit }}</span>
              <span
                v-if="data.siblingCount >= 2"
                class="sp-ambiguous"
                title="该尺寸有多种箱规：跟随默认的编号需要人工确认到底是哪一种"
              >{{ data.siblingCount }} 种箱规</span>
            </div>
          </template>
        </Column>

        <Column header="换算" style="min-width: 190px">
          <template #body="{ data }">{{ conversionText(data) }}</template>
        </Column>

        <Column header="覆盖编号" style="width: 110px; text-align: right" header-style="text-align: right">
          <template #body="{ data }">
            <span class="tnum" :class="{ 'fui-muted': data.goodsCount === 0 }">{{ data.goodsCount }}</span>
          </template>
        </Column>

        <Column header="默认" style="width: 116px; text-align: center" header-style="text-align: center">
          <template #body="{ data }">
            <span v-if="data.isDefault" class="sp-default-badge">默认</span>
            <button
              v-else
              type="button"
              class="sp-link"
              title="设为该尺寸的默认；跟随默认的编号会立刻改用这条"
              @click="doSetDefault(data)"
            >设为默认</button>
          </template>
        </Column>

        <Column field="remark" header="备注" style="min-width: 140px">
          <template #body="{ data }">
            <span :class="{ 'fui-muted': !data.remark }">{{ data.remark || '—' }}</span>
          </template>
        </Column>

        <Column header="操作" style="width: 108px; text-align: right" header-style="text-align: right">
          <template #body="{ data }">
            <div class="sp-row-actions">
              <button type="button" class="sp-icon-btn" title="编辑换算" @click="openEdit(data)">
                <FluentIcon name="edit" :size="13" />
              </button>
              <button type="button" class="sp-icon-btn is-danger" title="删除" @click="doDelete(data)">
                <FluentIcon name="delete" :size="13" />
              </button>
            </div>
          </template>
        </Column>
      </DataTable>
    </section>

    <p class="sp-foot">
      删除规格时，显式绑定它的编号会退回「跟随默认」，不会挡住开单。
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
          <small class="sp-hint">要和商品档案里的规格文本完全一致才能匹配上，系统不做模糊匹配</small>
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
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 20px 24px 24px;
  height: 100%;
  box-sizing: border-box;
  min-height: 0;
}

/* ── 页头 ── */
.page-bar {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 20px;
  flex-wrap: wrap;
}
.page-heading h1 {
  margin: 0;
  font-size: 19px;
  font-weight: 600;
  color: var(--color-ink, #201515);
}
.heading-desc {
  margin: 4px 0 0;
  font-size: 12.5px;
  color: var(--color-body-mid, #525252);
  max-width: 620px;
  line-height: 1.6;
}
.stat-chips { display: flex; gap: 10px; flex-wrap: wrap; }
.stat-chip {
  display: flex;
  align-items: baseline;
  gap: 5px;
  padding: 7px 12px;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-md, 8px);
  background: #fff;
}
.stat-chip.is-warn {
  border-color: var(--status-warning-border, #fcd34d);
  background: var(--status-warning-bg, #fffbeb);
}
.stat-label { font-size: 11.5px; color: var(--color-text-muted, #8a8378); }
.stat-value { font-size: 16px; font-weight: 600; color: var(--color-ink, #201515); }
.stat-chip.is-warn .stat-value { color: var(--status-warning-solid, #b45309); }

/* ── 待配置队列 ── */
.sp-pending {
  border: 1px solid var(--status-warning-border, #fcd34d);
  background: var(--status-warning-bg, #fffbeb);
  border-radius: var(--radius-lg, 12px);
  padding: 12px 14px;
}
.sp-pending-head {
  display: flex;
  align-items: baseline;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 8px;
}
.sp-pending-head strong { font-size: 13px; color: var(--status-warning-solid, #b45309); }
.sp-pending-hint { font-size: 11.5px; color: var(--color-text-muted, #8a8378); }
.sp-pending-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  max-height: 116px;
  overflow-y: auto;
}
.sp-pending-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 9px;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: 999px;
  background: #fff;
  cursor: pointer;
  font-size: 12px;
  color: var(--color-ink, #201515);
}
.sp-pending-chip:hover {
  border-color: var(--color-primary, #ff4f00);
  color: var(--color-primary, #ff4f00);
}
.sp-pending-count {
  font-size: 11px;
  color: var(--color-text-muted, #8a8378);
  background: var(--color-surface-subtle, #faf8f4);
  border-radius: 999px;
  padding: 0 6px;
}

/* ── 工具栏 ── */
.fui-toolbar-row { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
.fui-filter-card { flex: 1; min-width: 240px; max-width: 420px; }
.fui-action-card { margin-left: auto; }

/* ── 表格 ── */
.fui-table-card {
  flex: 1;
  min-height: 0;
  background: #fff;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-lg, 12px);
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
.fui-spec-table { flex: 1; min-height: 0; }

.sp-size-cell { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.sp-size-unit { font-size: 11px; color: var(--color-text-muted, #8a8378); }
.sp-ambiguous {
  font-size: 10.5px;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--status-warning-bg, #fffbeb);
  color: var(--status-warning-solid, #b45309);
}
.sp-default-badge {
  font-size: 11px;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--color-primary-soft, #fff3ec);
  color: var(--color-primary, #ff4f00);
}
.sp-link {
  border: 0;
  background: transparent;
  cursor: pointer;
  font-size: 11.5px;
  color: var(--color-text-muted, #8a8378);
  padding: 2px 6px;
  border-radius: 4px;
}
.sp-link:hover { color: var(--color-primary, #ff4f00); background: var(--color-primary-soft, #fff3ec); }

.sp-row-actions { display: flex; gap: 4px; justify-content: flex-end; }
.sp-icon-btn {
  border: 0;
  background: transparent;
  cursor: pointer;
  color: var(--color-text-muted, #8a8378);
  padding: 4px 6px;
  border-radius: 4px;
  display: inline-flex;
}
.sp-icon-btn:hover { background: var(--color-mute, #ece7dc); color: var(--color-ink, #201515); }
.sp-icon-btn.is-danger:hover {
  background: var(--status-danger-bg, #fef2f2);
  color: var(--status-danger-solid, #dc2626);
}

.sp-empty {
  padding: 32px 16px;
  text-align: center;
  color: var(--color-text-muted, #8a8378);
  font-size: 12.5px;
  line-height: 1.8;
}
.fui-muted { color: var(--color-text-muted, #8a8378); }
.sp-foot { margin: 0; font-size: 11.5px; color: var(--color-text-muted, #8a8378); }

/* ── 弹窗 ── */
.sp-form { display: flex; flex-direction: column; gap: 12px; }
.sp-field { display: flex; flex-direction: column; gap: 4px; flex: 1; min-width: 0; }
.sp-field-row { display: flex; gap: 10px; }
.sp-label { font-size: 12px; font-weight: 600; color: var(--color-ink, #201515); }
.sp-req { color: var(--status-danger-solid, #dc2626); }
.sp-hint { font-size: 11px; color: var(--color-text-muted, #8a8378); line-height: 1.6; }
.sp-err { font-size: 11.5px; color: var(--status-danger-solid, #dc2626); }
</style>
