<script setup lang="ts">
/**
 * 盘点单录入。两条路径并存，不是二选一：
 *
 * · **Excel 导入** —— 期初那一张有几百行，手工录必然录错，导入是主力。
 * · **手工逐条** —— 日常盘点一般十几行，边走边录更顺手。
 *
 * 两条路径共用同一个后端匹配接口（import-preview），所以「导入认为的账面数」
 * 和「手工录入看到的账面数」不会出现分歧——分歧了就没人说得清该信哪个。
 *
 * 账面数在**录入时定格**写进明细行，过账时不再现取。盘点员核对过的差异
 * 必须就是最终落账的差异，否则中途别的单据动了库存，结果会和他看到的对不上。
 */
import { computed, reactive, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import Button from 'primevue/button'
import Select from 'primevue/select'
import {
  createStockCountOrder,
  previewStockCountImport,
  updateStockCountOrder,
} from '../../services/stockCountService'
import { getWarehouses } from '../../services/stockService'
import { readDelimitedRows } from '../../utils/excel'
import { useAppToast } from '../../composables/useAppToast'
import type {
  StockCountImportPreview,
  StockCountItemDto,
  StockCountOrder,
  StockCountType,
  Warehouse,
} from '../../types'

const props = defineProps<{
  visible: boolean
  editing: StockCountOrder | null
}>()

const emit = defineEmits<{ saved: []; close: [] }>()

const appToast = useAppToast()

interface DraftItem {
  goodsId: number
  code: string
  spec: string
  colorCode: string
  unit: string
  bookQty: number
  actualQty: number
  remark: string
}

const form = reactive({
  date: new Date().toISOString().slice(0, 10),
  countType: 'ROUTINE' as StockCountType,
  warehouseId: 0,
  remark: '',
})

const items = ref<DraftItem[]>([])
const warehouses = ref<Warehouse[]>([])
const mode = ref<'manual' | 'import'>('manual')
const saving = ref(false)

/** 已过账/已作废的单只读打开：看得到明细，但改不了 */
const readonly = computed(() => Boolean(props.editing && props.editing.status !== 'DRAFT'))

const typeOptions = [
  { label: '日常盘点（盘盈亏）', value: 'ROUTINE' as const },
  { label: '期初建账', value: 'OPENING' as const },
]

// ── 手工录入行 ──────────────────────────────────────────────
const entry = reactive({ code: '', colorCode: '', actualQty: '' })
const entryLoading = ref(false)

// ── 导入 ────────────────────────────────────────────────────
const importing = ref(false)
const preview = ref<StockCountImportPreview | null>(null)

const totals = computed(() => {
  let gain = 0
  let loss = 0
  for (const item of items.value) {
    const diff = round(item.actualQty - item.bookQty)
    if (diff > 0) gain += diff
    else loss += diff
  }
  return { gain: round(gain), loss: round(loss), net: round(gain + loss) }
})

function round(value: number) {
  return Math.round(value * 10000) / 10000
}

watch(() => props.visible, async (open) => {
  if (!open) return
  warehouses.value = await getWarehouses()
  preview.value = null
  mode.value = 'manual'
  entry.code = ''
  entry.colorCode = ''
  entry.actualQty = ''

  if (props.editing) {
    form.date = props.editing.date
    form.countType = props.editing.countType
    form.warehouseId = props.editing.warehouseId
    form.remark = props.editing.remark
    items.value = (props.editing.items ?? []).map(item => ({
      goodsId: item.goodsId,
      code: item.code,
      spec: item.spec,
      colorCode: item.colorCode,
      unit: item.unit,
      bookQty: item.bookQty,
      actualQty: item.actualQty,
      remark: item.remark,
    }))
  } else {
    form.date = new Date().toISOString().slice(0, 10)
    form.countType = 'ROUTINE'
    form.warehouseId = warehouses.value.find(w => w.isDefault)?.id ?? warehouses.value[0]?.id ?? 0
    form.remark = ''
    items.value = []
  }
})

/**
 * 手工加一行。走的是和导入完全相同的匹配接口——编号匹配、色号归一到 DF、
 * 账面数取当前结存，三件事只有一处实现。
 */
async function addEntry() {
  const code = entry.code.trim()
  if (!code) return
  const qty = entry.actualQty.trim()
  if (!qty) {
    appToast.warn('请填写实盘数量', undefined, 2000)
    return
  }

  entryLoading.value = true
  try {
    const result = await previewStockCountImport(
      [{ code, colorCode: entry.colorCode.trim(), actualQty: qty }],
      form.warehouseId,
    )
    if (result.invalidQty.length > 0) {
      appToast.warn('实盘数量无效', '需要是不小于 0 的数字', 2500)
      return
    }
    if (result.unknownCodes.length > 0) {
      appToast.warn('编号不存在', `商品档案里没有「${code}」，请先建档或核对编号`, 3000)
      return
    }
    const matched = result.matched[0]
    if (!matched) return

    const existing = items.value.findIndex(
      item => item.goodsId === matched.goodsId && item.colorCode === matched.colorCode,
    )
    if (existing >= 0) {
      // 同一 (编号, 色号) 覆盖而不是新增一行：后端有唯一约束，这里先挡一次并告知
      items.value[existing].actualQty = matched.actualQty
      appToast.info('已更新该行', `${matched.code} / 色号 ${matched.colorCode}`, 2000)
    } else {
      items.value.push({
        goodsId: matched.goodsId,
        code: matched.code,
        spec: matched.spec,
        colorCode: matched.colorCode,
        unit: matched.unit,
        bookQty: matched.bookQty,
        actualQty: matched.actualQty,
        remark: '',
      })
    }
    entry.code = ''
    entry.colorCode = ''
    entry.actualQty = ''
  } catch (err) {
    appToast.error('识别失败', err)
  } finally {
    entryLoading.value = false
  }
}

function removeItem(index: number) {
  items.value.splice(index, 1)
}

/** CSV/TSV 解析复用 readDelimitedRows（SupplierView / GoodsView 已在用） */
async function pickFile() {
  if (importing.value) return
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = '.csv,.tsv,.txt'
  input.onchange = async () => {
    const file = input.files?.[0]
    if (!file) return
    importing.value = true
    try {
      const { header, rows } = readDelimitedRows(await file.text())
      if (header.length === 0 || rows.length === 0) {
        appToast.warn('文件为空或格式不正确', '需要表头行 + 数据行', 3000)
        return
      }
      const col = {
        code: header.findIndex(h => /编号|货号|code/i.test(h)),
        colorCode: header.findIndex(h => /色号|批次|color|batch/i.test(h)),
        actualQty: header.findIndex(h => /实盘|数量|qty|quantity/i.test(h)),
      }
      if (col.code < 0 || col.actualQty < 0) {
        appToast.error('导入失败', new Error('未找到「编号」或「实盘数量」列，表头需包含：编号、色号（可选）、实盘数量'))
        return
      }
      const payload = rows.map(cells => ({
        code: cells[col.code] ?? '',
        colorCode: col.colorCode >= 0 ? (cells[col.colorCode] ?? '') : '',
        actualQty: cells[col.actualQty] ?? '',
      })).filter(row => row.code.trim())

      preview.value = await previewStockCountImport(payload, form.warehouseId)
    } catch (err) {
      appToast.error('导入失败', err)
    } finally {
      importing.value = false
    }
  }
  input.click()
}

/** 只把匹配上的行并进明细。不匹配的留在预检结果里继续显示，由用户处置 */
function applyPreview() {
  if (!preview.value) return
  let added = 0
  let replaced = 0
  for (const row of preview.value.matched) {
    const existing = items.value.findIndex(
      item => item.goodsId === row.goodsId && item.colorCode === row.colorCode,
    )
    if (existing >= 0) {
      items.value[existing].actualQty = row.actualQty
      replaced += 1
    } else {
      items.value.push({
        goodsId: row.goodsId,
        code: row.code,
        spec: row.spec,
        colorCode: row.colorCode,
        unit: row.unit,
        bookQty: row.bookQty,
        actualQty: row.actualQty,
        remark: '',
      })
      added += 1
    }
  }
  appToast.success(
    '已并入明细',
    `新增 ${added} 行${replaced > 0 ? `，覆盖 ${replaced} 行` : ''}`,
    2500,
  )
  preview.value = null
  mode.value = 'manual'
}

function downloadTemplate() {
  const csv = '﻿编号,色号,实盘数量\n84301,2605,700\n48006,,240\n'
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = '盘点导入模板.csv'
  a.click()
  URL.revokeObjectURL(url)
}

async function save() {
  if (saving.value || readonly.value) return
  if (items.value.length === 0) {
    appToast.warn('盘点单没有明细', '至少录入一行才能保存', 2500)
    return
  }
  saving.value = true
  try {
    const dto = {
      date: form.date,
      countType: form.countType,
      warehouseId: form.warehouseId,
      remark: form.remark,
      items: items.value.map<StockCountItemDto>(item => ({
        goodsId: item.goodsId,
        code: item.code,
        spec: item.spec,
        colorCode: item.colorCode,
        unit: item.unit,
        bookQty: item.bookQty,
        actualQty: item.actualQty,
        remark: item.remark,
      })),
    }
    if (props.editing) await updateStockCountOrder(props.editing.id, dto)
    else await createStockCountOrder(dto)
    appToast.success('已保存', `${items.value.length} 行明细`, 2000)
    emit('saved')
  } catch (err) {
    appToast.error('保存失败', err)
  } finally {
    saving.value = false
  }
}

function onUpdateVisible(v: boolean) {
  if (!v) emit('close')
}
</script>

<template>
  <Dialog
    :visible="visible"
    @update:visible="onUpdateVisible"
    modal
    :style="{ width: '980px' }"
    :draggable="false"
    :dismissable-mask="false"
  >
    <template #header>
      <div class="scf-head">
        <span class="scf-head-icon"><FluentIcon name="clipboard-task" :size="20" /></span>
        <div>
          <div class="scf-head-title">
            {{ editing ? (readonly ? '查看盘点单' : '编辑盘点单') : '新建盘点单' }}
            <span v-if="editing" class="scf-head-no">{{ editing.orderNo }}</span>
          </div>
          <div class="scf-head-sub">
            {{ readonly ? '已过账的单据只读，如需更正请另开一张反向盘点单' : '账面数在录入时定格，过账时不再现取' }}
          </div>
        </div>
      </div>
    </template>

    <div class="scf-body">
      <!-- 单头 -->
      <div class="scf-grid">
        <div class="scf-field">
          <label>盘点日期 <span class="req">*</span></label>
          <input v-model="form.date" type="date" class="scf-inp" :disabled="readonly" />
        </div>
        <div class="scf-field">
          <label>仓库 <span class="req">*</span></label>
          <Select
            v-model="form.warehouseId"
            :options="warehouses" option-label="name" option-value="id"
            :disabled="readonly" class="scf-full"
          />
        </div>
        <div class="scf-field">
          <label>类型</label>
          <Select
            v-model="form.countType"
            :options="typeOptions" option-label="label" option-value="value"
            :disabled="readonly" class="scf-full"
          />
        </div>
        <div class="scf-field">
          <label>备注</label>
          <input v-model="form.remark" class="scf-inp" :disabled="readonly" placeholder="选填" />
        </div>
      </div>

      <!-- 录入方式 -->
      <div v-if="!readonly" class="scf-modes">
        <button type="button" class="scf-mode" :class="{ active: mode === 'manual' }" @click="mode = 'manual'">
          <FluentIcon name="edit" :size="13" />
          <span>手工逐条</span>
        </button>
        <button type="button" class="scf-mode" :class="{ active: mode === 'import' }" @click="mode = 'import'">
          <FluentIcon name="arrow-download" :size="13" />
          <span>Excel / CSV 导入</span>
        </button>
        <span class="scf-mode-hint">
          {{ mode === 'manual' ? '日常盘点十几行，边走边录' : '期初几百行用导入，手工录必然录错' }}
        </span>
      </div>

      <!-- 手工录入 -->
      <div v-if="!readonly && mode === 'manual'" class="scf-entry">
        <div class="scf-field" style="flex: 1.3">
          <label>编号（回车加入）</label>
          <input
            v-model="entry.code" class="scf-inp" placeholder="输入编号后回车"
            @keydown.enter.prevent="addEntry"
          />
        </div>
        <div class="scf-field" style="flex: 1">
          <label>色号</label>
          <input
            v-model="entry.colorCode" class="scf-inp" placeholder="留空 = DF"
            @keydown.enter.prevent="addEntry"
          />
        </div>
        <div class="scf-field" style="width: 110px">
          <label>实盘量 <span class="req">*</span></label>
          <input
            v-model="entry.actualQty" class="scf-inp tnum" inputmode="decimal"
            @keydown.enter.prevent="addEntry"
          />
        </div>
        <Button size="small" class="scf-add-btn" :disabled="entryLoading" @click="addEntry">
          <FluentIcon :name="entryLoading ? 'sync' : 'add'" :size="14" :class="{ spin: entryLoading }" />
          <span>加入</span>
        </Button>
      </div>

      <!-- 导入 -->
      <div v-if="!readonly && mode === 'import'" class="scf-import">
        <div v-if="!preview" class="scf-dropzone">
          <div class="scf-dz-title">选择 CSV / TSV 文件</div>
          <div class="scf-dz-desc">
            需要列：<code>编号</code> · <code>色号</code>（可选） · <code>实盘数量</code><br>
            色号留空自动归入 <span class="batch batch--df">DF</span> 混池
          </div>
          <div class="scf-dz-actions">
            <Button size="small" :disabled="importing" @click="pickFile">
              <FluentIcon :name="importing ? 'sync' : 'folder-open'" :size="14" :class="{ spin: importing }" />
              <span>选择文件</span>
            </Button>
            <Button size="small" severity="secondary" outlined @click="downloadTemplate">
              <FluentIcon name="arrow-download" :size="14" />
              <span>下载模板</span>
            </Button>
          </div>
        </div>

        <!-- 预检结果：不匹配的绝不静默丢弃，丢掉就等于期初直接少货 -->
        <div v-else class="scf-preview">
          <div class="scf-preview-head">
            <strong>导入预检结果</strong>
            <Button size="small" severity="secondary" outlined @click="preview = null; pickFile()">
              <FluentIcon name="arrow-sync" :size="13" />
              <span>重选文件</span>
            </Button>
          </div>

          <table class="scf-table">
            <thead>
              <tr><th>校验项</th><th class="num" style="width: 80px">条数</th><th style="width: 100px" class="ctr">结果</th></tr>
            </thead>
            <tbody>
              <tr>
                <td>编号匹配成功</td>
                <td class="num strong">{{ preview.matched.length }}</td>
                <td class="ctr"><span class="pill pill--done">通过</span></td>
              </tr>
              <tr :class="{ 'is-problem': preview.unknownCodes.length > 0 }">
                <td>
                  编号在商品档案中不存在
                  <div v-if="preview.unknownCodes.length > 0" class="scf-detail">
                    {{ preview.unknownCodes.slice(0, 8).map(r => r.code).join('、') }}
                    <span v-if="preview.unknownCodes.length > 8">等 {{ preview.unknownCodes.length }} 个</span>
                    —— 这些行不会被导入，请先建档或核对编号后重新导入
                  </div>
                </td>
                <td class="num strong">{{ preview.unknownCodes.length }}</td>
                <td class="ctr">
                  <span class="pill" :class="preview.unknownCodes.length > 0 ? 'pill--reject' : 'pill--done'">
                    {{ preview.unknownCodes.length > 0 ? '需处理' : '通过' }}
                  </span>
                </td>
              </tr>
              <tr :class="{ 'is-problem': preview.invalidQty.length > 0 }">
                <td>
                  实盘数量无效（非数字或负数）
                  <div v-if="preview.invalidQty.length > 0" class="scf-detail">
                    {{ preview.invalidQty.slice(0, 8).map(r => `${r.code}=${r.raw || '空'}`).join('、') }}
                  </div>
                </td>
                <td class="num strong">{{ preview.invalidQty.length }}</td>
                <td class="ctr">
                  <span class="pill" :class="preview.invalidQty.length > 0 ? 'pill--reject' : 'pill--done'">
                    {{ preview.invalidQty.length > 0 ? '需处理' : '通过' }}
                  </span>
                </td>
              </tr>
              <tr :class="{ 'is-problem': preview.duplicates.length > 0 }">
                <td>
                  同一「编号 + 色号」重复出现
                  <div v-if="preview.duplicates.length > 0" class="scf-detail">
                    仅保留第一次出现的行，其余已忽略
                  </div>
                </td>
                <td class="num strong">{{ preview.duplicates.length }}</td>
                <td class="ctr">
                  <span class="pill" :class="preview.duplicates.length > 0 ? 'pill--pending' : 'pill--done'">
                    {{ preview.duplicates.length > 0 ? '已忽略' : '通过' }}
                  </span>
                </td>
              </tr>
              <tr>
                <td>色号留空 → 归入 DF 混池</td>
                <td class="num strong">{{ preview.defaultedColorCount }}</td>
                <td class="ctr"><span class="pill pill--info">提示</span></td>
              </tr>
            </tbody>
          </table>

          <div class="scf-preview-foot">
            <Button size="small" severity="secondary" outlined @click="preview = null">取消</Button>
            <Button size="small" :disabled="preview.matched.length === 0" @click="applyPreview">
              <FluentIcon name="checkmark" :size="14" />
              <span>并入明细（{{ preview.matched.length }} 行）</span>
            </Button>
          </div>
        </div>
      </div>

      <!-- 明细 -->
      <div class="scf-items">
        <div class="scf-items-head">
          <strong>盘点明细</strong>
          <span class="scf-items-sum">
            共 {{ items.length }} 行 ·
            盘盈 <span class="is-in tnum">+{{ totals.gain }}</span> ·
            盘亏 <span class="is-out tnum">{{ totals.loss }}</span> ·
            净变动 <span class="tnum strong" :class="totals.net < 0 ? 'is-out' : 'is-in'">
              {{ totals.net > 0 ? '+' : '' }}{{ totals.net }}
            </span>
          </span>
        </div>

        <div v-if="items.length === 0" class="scf-items-empty">
          还没有明细。{{ readonly ? '' : '用上面的手工录入或 CSV 导入加进来。' }}
        </div>

        <div v-else class="scf-items-scroll">
          <table class="scf-table">
            <thead>
              <tr>
                <th style="width: 40px" class="ctr">#</th>
                <th style="width: 110px">编号</th>
                <th style="width: 92px">规格</th>
                <th style="width: 80px" class="ctr">色号</th>
                <th style="width: 86px" class="num">账面</th>
                <th style="width: 100px" class="num">实盘</th>
                <th style="width: 86px" class="num">差异</th>
                <th style="width: 50px" class="ctr">单位</th>
                <th>备注</th>
                <th v-if="!readonly" style="width: 44px" class="ctr"></th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="(item, index) in items"
                :key="`${item.goodsId}-${item.colorCode}`"
                :class="{ 'is-diff': round(item.actualQty - item.bookQty) !== 0 }"
              >
                <td class="ctr muted">{{ index + 1 }}</td>
                <td class="strong">{{ item.code }}</td>
                <td class="muted">{{ item.spec }}</td>
                <td class="ctr">
                  <span class="batch" :class="{ 'batch--df': item.colorCode === 'DF' }">{{ item.colorCode }}</span>
                </td>
                <td class="num muted">{{ item.bookQty }}</td>
                <td class="num">
                  <input
                    v-if="!readonly"
                    v-model.number="item.actualQty"
                    class="scf-inp scf-inp--sm tnum" inputmode="decimal"
                  />
                  <span v-else>{{ item.actualQty }}</span>
                </td>
                <td
                  class="num strong"
                  :class="{
                    'is-in': round(item.actualQty - item.bookQty) > 0,
                    'is-out': round(item.actualQty - item.bookQty) < 0,
                    muted: round(item.actualQty - item.bookQty) === 0,
                  }"
                >
                  {{ round(item.actualQty - item.bookQty) > 0 ? '+' : '' }}{{ round(item.actualQty - item.bookQty) }}
                </td>
                <td class="ctr muted">{{ item.unit }}</td>
                <td>
                  <input v-if="!readonly" v-model="item.remark" class="scf-inp scf-inp--sm" placeholder="选填" />
                  <span v-else class="muted">{{ item.remark || '—' }}</span>
                </td>
                <td v-if="!readonly" class="ctr">
                  <Button text size="small" severity="danger" @click="removeItem(index)">
                    <FluentIcon name="dismiss" :size="12" />
                  </Button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div v-if="items.length > 0" class="scf-items-note">
          差异为 0 的行过账时会被跳过——没有变动就没有事实可记。
        </div>
      </div>
    </div>

    <template #footer>
      <div class="scf-footer">
        <Button label="关闭" severity="secondary" outlined size="small" @click="emit('close')" />
        <Button v-if="!readonly" size="small" :disabled="saving || items.length === 0" @click="save">
          <FluentIcon :name="saving ? 'sync' : 'save'" :size="14" :class="{ spin: saving }" />
          <span>保存草稿</span>
        </Button>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
.scf-head { display: flex; align-items: center; gap: 12px; }
.scf-head-icon {
  display: inline-flex; align-items: center; justify-content: center;
  width: 36px; height: 36px; flex-shrink: 0;
  border-radius: 10px; background: var(--fui-brand, #0F6CBD); color: #fff;
}
.scf-head-title { font-size: 16px; font-weight: 600; color: var(--fui-text-1); line-height: 24px; }
.scf-head-no {
  margin-left: 8px; font-family: var(--fui-font-number);
  font-size: 12px; font-weight: 500; color: var(--fui-text-3);
}
.scf-head-sub { font-size: 12px; color: var(--fui-text-3); line-height: 18px; }

.scf-body { display: flex; flex-direction: column; gap: 14px; }

.scf-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px 14px; }
.scf-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.scf-field > label { font-size: 12px; color: var(--fui-text-3); font-weight: 500; }
.req { color: var(--fui-danger-fg); }
.scf-full { width: 100%; }

.scf-inp {
  height: 32px; padding: 0 9px; width: 100%;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-1);
  font-family: inherit; font-size: 13px; outline: none;
  transition: border-color 0.12s ease;
}
.scf-inp:focus { border-color: var(--fui-stroke-focus-1); }
.scf-inp:disabled { background: var(--fui-neutral-bg-2); color: var(--fui-text-3); }
.scf-inp--sm { height: 26px; font-size: 12px; padding: 0 7px; }
.scf-inp.tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; text-align: right; }

/* 录入方式切换 */
.scf-modes { display: flex; align-items: center; gap: 6px; }
.scf-mode {
  display: inline-flex; align-items: center; gap: 5px;
  height: 28px; padding: 0 12px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-3);
  font-family: inherit; font-size: 12px; cursor: pointer;
  transition: all 0.12s ease;
}
.scf-mode:hover { background: var(--fui-neutral-hover); }
.scf-mode.active {
  background: var(--fui-brand-subtle);
  border-color: var(--fui-brand-border);
  color: var(--fui-brand); font-weight: 600;
}
.scf-mode-hint { font-size: 11.5px; color: var(--fui-text-3); margin-left: 4px; }

.scf-entry {
  display: flex; gap: 8px; align-items: flex-end;
  padding: 10px 12px;
  background: var(--fui-neutral-bg-2);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md, 6px);
}
.scf-add-btn { height: 32px !important; }

/* 导入 */
.scf-dropzone {
  padding: 26px; text-align: center;
  border: 2px dashed var(--fui-stroke-1);
  border-radius: var(--fui-radius-lg, 8px);
  background: var(--fui-neutral-bg-2);
}
.scf-dz-title { font-size: 13px; font-weight: 600; color: var(--fui-text-1); margin-bottom: 5px; }
.scf-dz-desc { font-size: 11.5px; color: var(--fui-text-3); line-height: 1.8; }
.scf-dz-desc code {
  font-family: ui-monospace, Consolas, monospace; font-size: 11px;
  padding: 1px 5px; border-radius: 3px; background: var(--fui-neutral-bg-3);
}
.scf-dz-actions { display: flex; justify-content: center; gap: 8px; margin-top: 12px; }

.scf-preview {
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg, 8px);
  overflow: hidden;
}
.scf-preview-head {
  display: flex; align-items: center; justify-content: space-between;
  padding: 9px 12px; background: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-2); font-size: 13px;
}
.scf-preview-foot {
  display: flex; justify-content: flex-end; gap: 8px;
  padding: 9px 12px; background: var(--fui-neutral-bg-2);
  border-top: 1px solid var(--fui-stroke-2);
}
.scf-detail { margin-top: 3px; font-size: 11px; color: var(--fui-text-3); line-height: 1.6; }

/* 明细 */
.scf-items {
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg, 8px);
  overflow: hidden;
}
.scf-items-head {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 9px 12px; background: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-2); font-size: 13px;
}
.scf-items-sum { font-size: 12px; color: var(--fui-text-3); }
.scf-items-empty { padding: 30px; text-align: center; color: var(--fui-text-3); font-size: 12.5px; }
.scf-items-scroll { max-height: 300px; overflow: auto; }
.scf-items-note {
  padding: 7px 12px; font-size: 11px; color: var(--fui-text-3);
  background: var(--fui-neutral-bg-2); border-top: 1px solid var(--fui-stroke-subtle);
}

.scf-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
.scf-table thead th {
  position: sticky; top: 0; z-index: 1;
  padding: 6px 9px; background: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-3); font-size: 11px; font-weight: 600;
  text-align: left; white-space: nowrap;
}
.scf-table tbody td { padding: 5px 9px; border-bottom: 1px solid var(--fui-stroke-subtle); }
.scf-table tbody tr.is-diff { background: var(--fui-warning-bg); }
.scf-table tbody tr.is-problem { background: var(--fui-danger-bg); }
.scf-table .num, .scf-table th.num {
  text-align: right; font-family: var(--fui-font-number); font-variant-numeric: tabular-nums;
}
.scf-table .ctr, .scf-table th.ctr { text-align: center; }
.scf-table .muted { color: var(--fui-text-3); }
.scf-table .strong { font-weight: 600; color: var(--fui-text-1); }
.scf-table .is-in { color: var(--fui-success-fg); }
.scf-table .is-out { color: var(--fui-danger-fg); }

.tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
.is-in { color: var(--fui-success-fg); }
.is-out { color: var(--fui-danger-fg); }

.pill {
  display: inline-flex; align-items: center; height: 19px; padding: 0 8px;
  border-radius: var(--fui-radius-circular, 9999px);
  font-size: 11px; font-weight: 600; white-space: nowrap; border: 1px solid transparent;
}
.pill--done { background: var(--fui-success-bg); color: var(--fui-success-fg); border-color: var(--fui-success-stroke); }
.pill--info { background: var(--fui-info-bg); color: var(--fui-info-fg); border-color: var(--fui-info-stroke); }
.pill--pending { background: var(--fui-warning-bg); color: var(--fui-warning-fg); border-color: var(--fui-warning-stroke); }
.pill--reject { background: var(--fui-danger-bg); color: var(--fui-danger-fg); border-color: var(--fui-danger-stroke); }

.batch {
  display: inline-flex; align-items: center; height: 18px; padding: 0 6px;
  border-radius: var(--fui-radius-md, 4px);
  font-family: var(--fui-font-number); font-size: 10.5px; font-weight: 600;
  border: 1px solid var(--fui-brand-border);
  background: var(--fui-brand-subtle); color: var(--fui-brand);
}
.batch--df { border-color: var(--fui-stroke-2); background: var(--fui-neutral-bg-3); color: var(--fui-text-3); }

.scf-footer { display: flex; justify-content: flex-end; gap: 8px; width: 100%; }
</style>
