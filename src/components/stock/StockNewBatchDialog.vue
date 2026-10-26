<script setup lang="ts">
/**
 * 库存台账「新增色号」（2026-10-25）：给现有编号先登记一个库存为 0 的色号，入库、开单、退货、盘点都能选到它。
 *
 * · 新增：从台账商品行尾的「操作」菜单进来，编号由 goods 带进来 → 填色号、选库位、核对参考进价。仓库是顶栏的当前仓库。
 * · 修改（editing 传了台账上一个「新色号」格子）：编号、色号固定，只改库位和参考进价，也可以删掉；
 *   有了任何进出就不再是新色号，台账上不会给这个入口（后端同样拦）。
 * · 参考进价：默认取这个编号其他批次最近一笔入库成本，没有就是档案进价；货没到先卖出去时按它算销售成本。
 *   看不到成本的人不显示这一项，后端按默认值记。
 * 权限：「库存调整」（台账上没有这个权限不出入口，后端同样拦）。
 */
import { computed, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import InputNumber from 'primevue/inputnumber'
import Select from 'primevue/select'
import { deleteRegisteredBatch, getNewBatchDefaults, registerBatch, updateRegisteredBatch } from '../../services/stockService'
import { useAppToast } from '../../composables/useAppToast'
import { useConfirmDialog } from '../../composables/useConfirmDialog'
import { useColorLabel } from '../../composables/useColorLabel'
import type { RegisteredBatch, StockBalance } from '../../types'

/** 要加色号的编号（台账商品行上的那几项） */
export interface NewBatchGoods {
  goodsId: number
  code: string
  spec: string
  brand: string
  supplierName: string
}

const props = defineProps<{
  visible: boolean
  warehouseId: number
  warehouseName: string
  /** 库位字典 */
  locations: string[]
  canViewCost: boolean
  /** 新增：给哪个编号加 */
  goods?: NewBatchGoods | null
  /** 修改台账上的一个新色号格子；传了就是修改 */
  editing?: StockBalance | null
}>()
const emit = defineEmits<{ close: []; saved: [batch: RegisteredBatch]; deleted: [] }>()

const appToast = useAppToast()
const { confirmDanger } = useConfirmDialog()
const { colorLabel, toColorCode } = useColorLabel()

const isEdit = computed(() => Boolean(props.editing))
const goods = ref<NewBatchGoods | null>(null)
const existingColors = ref<string[]>([])
const colorCode = ref('')
const location = ref('')
/** 元；null = 没有可参考的 */
const refCost = ref<number | null>(null)
const saving = ref(false)
const errors = ref({ color: '', location: '' })

watch(() => props.visible, async (open) => {
  if (!open) return
  errors.value = { color: '', location: '' }
  existingColors.value = []
  const cell = props.editing
  if (cell) {
    goods.value = { goodsId: cell.goodsId, code: cell.code, spec: cell.spec, brand: cell.brand, supplierName: cell.supplierName }
    colorCode.value = cell.colorCode
    location.value = cell.location
    refCost.value = cell.lastCostCents == null ? null : cell.lastCostCents / 100
    return
  }
  goods.value = props.goods ?? null
  colorCode.value = ''
  location.value = ''
  refCost.value = null
  if (!goods.value) return
  // 这个编号在本仓库已有的色号（提示别重复）、默认参考进价
  try {
    const defaults = await getNewBatchDefaults(goods.value.goodsId, props.warehouseId)
    existingColors.value = defaults.colors
    refCost.value = defaults.refCostCents == null ? null : defaults.refCostCents / 100
  } catch (err) {
    appToast.error('取不到这个编号的色号', err)
  }
})

const locationOptions = computed(() => [
  ...props.locations.map(name => ({ label: name, value: name })),
  // 改的时候原来的库位已经从字典里删了：留着它，不然下拉显示成空的
  ...(location.value && !props.locations.includes(location.value) ? [{ label: location.value, value: location.value }] : []),
])

/** 色号不分大小写不能和这个编号在本仓库已有的重复（后端同样拦） */
const duplicate = computed(() => {
  const typed = toColorCode(colorCode.value).trim().toUpperCase()
  return typed ? existingColors.value.find(color => color.toUpperCase() === typed) : undefined
})

function validate() {
  errors.value = { color: '', location: '' }
  if (!isEdit.value) {
    if (!colorCode.value.trim()) errors.value.color = '请填写色号'
    else if (duplicate.value) errors.value.color = `已经有色号 ${colorLabel(duplicate.value)} 了`
  }
  if (props.locations.length && !location.value) errors.value.location = '请选择库位'
  return !Object.values(errors.value).some(Boolean)
}

async function save() {
  if (saving.value || !validate() || !goods.value) return
  saving.value = true
  try {
    const input = {
      goodsId: goods.value.goodsId,
      colorCode: isEdit.value ? colorCode.value : toColorCode(colorCode.value).trim(),
      warehouseId: props.warehouseId,
      location: location.value,
      ...(props.canViewCost && refCost.value != null ? { refCostCents: Math.round(refCost.value * 100) } : {}),
    }
    const saved = isEdit.value ? await updateRegisteredBatch(input) : await registerBatch(input)
    appToast.success(isEdit.value ? '新色号已修改' : '色号已新增', `${saved.code} · ${colorLabel(saved.colorCode)} · 库存 0`, 2500)
    emit('saved', saved)
  } catch (err) {
    appToast.error(isEdit.value ? '修改失败' : '新增失败', err)
  } finally {
    saving.value = false
  }
}

function remove() {
  const cell = props.editing
  if (!cell) return
  confirmDanger({
    header: '删除新色号',
    message: `删除 ${cell.code} 的色号 ${colorLabel(cell.colorCode)}？它还没有任何进出，删掉后入库、开单时就选不到了。`,
    acceptLabel: '删除',
    onAccept: async () => {
      try {
        await deleteRegisteredBatch({ goodsId: cell.goodsId, colorCode: cell.colorCode, warehouseId: cell.warehouseId })
        appToast.info('新色号已删除', `${cell.code} · ${colorLabel(cell.colorCode)}`, 2000)
        emit('deleted')
      } catch (err) {
        appToast.error('删除失败', err)
      }
    },
  })
}
</script>

<template>
  <!-- 版式按原型 specs/002-inventory/prototypes/addcolor.html 方案一（460px 紧凑版，2026-10-25 用户选定） -->
  <Dialog
    :visible="visible" modal :header="isEdit ? '修改新色号' : '新增色号'" :draggable="false"
    :style="{ width: '460px', maxWidth: 'calc(100vw - 32px)' }"
    @update:visible="value => { if (!value) emit('close') }"
  >
    <div class="nb-body">
      <!-- 业务提示：这是干什么用的、加到哪个仓库 -->
      <div class="nb-tip">
        <FluentIcon name="info" :size="16" class="nb-tip-icon" />
        <div>
          给现有编号先建一个<strong>库存为 0</strong> 的色号，采购入库、销售开单、退货、盘点都能选到它。
          <div class="nb-tip-wh">所属仓库：<span class="nb-tip-badge">{{ warehouseName }}</span></div>
        </div>
      </div>

      <!-- 当前商品概览 -->
      <div v-if="goods" class="nb-goods">
        <span class="nb-goods-key">编号</span>
        <span class="nb-goods-code tnum">{{ goods.code }}</span>
        <span class="nb-goods-meta">
          <span v-if="goods.spec" class="tnum">{{ goods.spec }}</span>
          <template v-if="goods.spec && (goods.supplierName || goods.brand)"><span class="nb-dot" aria-hidden="true" /></template>
          <span v-if="goods.supplierName || goods.brand" class="nb-goods-tag" :title="goods.supplierName ? '供货商' : '品牌'">{{ goods.supplierName || goods.brand }}</span>
        </span>
      </div>

      <div class="nb-field">
        <div class="nb-label-row">
          <label class="nb-label" for="nb-color">色号 <span v-if="!isEdit" class="nb-req">*</span></label>
          <span v-if="!isEdit && existingColors.length" class="nb-count" :title="existingColors.map(colorLabel).join('、')">
            已有色号：<b class="tnum">{{ existingColors.length }}</b>
          </span>
        </div>
        <div v-if="isEdit" class="nb-fixed"><span class="batch">{{ colorLabel(colorCode) }}</span></div>
        <template v-else>
          <InputText
            id="nb-color" v-model="colorCode" maxlength="30" autofocus fluid placeholder="请输入色号（如：01、A01、珍珠白）"
            :invalid="!!errors.color || !!duplicate" @input="errors.color = ''"
          />
          <small v-if="errors.color" class="nb-err">{{ errors.color }}</small>
        </template>
      </div>

      <div class="nb-field">
        <label class="nb-label">库位 <span v-if="locations.length" class="nb-req">*</span></label>
        <!-- 库位多，可以打字过滤；不分大小写、含这段文字就留下 -->
        <Select
          v-model="location" fluid :options="locationOptions" option-label="label" option-value="value"
          filter filter-match-mode="contains" filter-placeholder="搜索库位" empty-filter-message="没有匹配的库位"
          reset-filter-on-hide auto-filter-focus
          :placeholder="locations.length ? '选择库位' : '还没有库位字典'" :disabled="!locations.length"
          :invalid="!!errors.location" @change="errors.location = ''"
        />
        <small v-if="errors.location" class="nb-err">{{ errors.location }}</small>
        <small v-else-if="!locations.length" class="nb-hint">库位在「参数设置 → 系统字段管理」里添加；不选就是未指定库位</small>
        <small v-else class="nb-hint">货到了入库时不选库位，就放进这里</small>
      </div>

      <div v-if="canViewCost" class="nb-field">
        <label class="nb-label" for="nb-cost">参考进价</label>
        <InputNumber
          input-id="nb-cost" v-model="refCost" mode="decimal" :min="0" :min-fraction-digits="2" :max-fraction-digits="2"
          prefix="¥" placeholder="无参考价" fluid
        />
        <small class="nb-hint">默认取这个编号其他批次最近一笔入库成本；货没到先卖出时，按它算销售成本</small>
      </div>
    </div>

    <template #footer>
      <Button v-if="isEdit" size="small" severity="danger" text class="nb-delete" @click="remove">删除</Button>
      <Button size="small" severity="secondary" outlined :disabled="saving" @click="emit('close')">取消</Button>
      <Button size="small" :loading="saving" @click="save">{{ isEdit ? '保存' : '新增' }}</Button>
    </template>
  </Dialog>
</template>

<style scoped>
.nb-body { display: flex; flex-direction: column; gap: 16px; }

/* 业务提示条：信息色浅底 */
.nb-tip {
  display: flex; align-items: flex-start; gap: 10px; padding: 12px;
  border: 1px solid var(--fui-info-stroke); border-radius: var(--fui-radius-lg); background: var(--fui-info-bg);
  font-size: var(--fui-fs-sm); line-height: 1.6; color: var(--fui-text-2);
}
.nb-tip strong { font-weight: 600; color: var(--fui-text-1); }
.nb-tip-icon { flex-shrink: 0; margin-top: 2px; color: var(--fui-info-fg); }
.nb-tip-wh { margin-top: 4px; display: flex; align-items: center; gap: 6px; font-size: var(--fui-fs-xs); color: var(--fui-info-fg); }
.nb-tip-badge {
  padding: 0 6px; border-radius: var(--fui-radius-sm);
  background: var(--fui-brand-subtle); color: var(--fui-brand); font-weight: 500;
}

/* 当前商品概览：编号在左，规格、供货商在右 */
.nb-goods {
  display: flex; align-items: center; gap: 8px; padding: 10px 12px;
  border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-lg); background: var(--fui-neutral-bg-2);
  font-size: var(--fui-fs-sm);
}
.nb-goods-key { font-weight: 500; color: var(--fui-text-3); }
.nb-goods-code { font-size: var(--fui-fs-base); font-weight: 600; color: var(--fui-text-1); }
.nb-goods-meta { margin-left: auto; min-width: 0; display: flex; align-items: center; gap: 8px; color: var(--fui-text-2); }
.nb-dot { width: 4px; height: 4px; flex-shrink: 0; border-radius: var(--fui-radius-full); background: var(--fui-stroke-1); }
.nb-goods-tag {
  max-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  padding: 0 6px; border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1); font-size: var(--fui-fs-xs); font-weight: 500; color: var(--fui-text-2);
}

.nb-field { display: flex; flex-direction: column; gap: 6px; }
.nb-label-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.nb-label { font-size: var(--fui-fs-sm); font-weight: 600; color: var(--fui-text-2); }
.nb-req { font-weight: 400; color: var(--fui-danger-fg); }
/* 已有几个色号；悬停看全部，别重复 */
.nb-count { font-size: var(--fui-fs-xs); color: var(--fui-text-3); cursor: default; }
.nb-count b { font-weight: 600; color: var(--fui-text-1); }
.nb-hint { font-size: var(--fui-fs-xs); color: var(--fui-text-3); }
.nb-err { font-size: var(--fui-fs-xs); color: var(--fui-danger-fg); }
.nb-fixed { display: flex; align-items: center; min-height: 32px; }
.tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
.batch {
  display: inline-flex; align-items: center; height: 20px; padding: 0 6px;
  border-radius: var(--fui-radius-sm); background: var(--fui-neutral-bg-3); color: var(--fui-text-1);
  font-family: var(--fui-font-number); font-size: var(--fui-fs-sm); font-weight: 600;
}
.nb-delete { margin-right: auto; }
</style>
