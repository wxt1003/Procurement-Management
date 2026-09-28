<script setup lang="ts">
/**
 * 出库单明细录入：顶部录入条 + 可编辑明细表。
 *
 * · **色号即批次**。库存维度是 (编号, 色号, 仓库)，选商品时连色号一起选，
 *   候选里直接显示每个色号的库位、单价和可用量，录单员不用另开库存页。
 * · **取价显示来源**。不做静默预填：单价旁边写着这个数是哪来的；全局最近价不标
 *   （只是兜底，标出来反而让人以为有依据）。手改单价只影响本单，来源转「手填」。
 * · 明细表不单列「可用」：超量时数量框标红、悬停看可用量，页头提示条统一列出。
 */
import { computed, nextTick, reactive, ref } from 'vue'
import Button from 'primevue/button'
import { searchSalesGoods } from '../../services/salesService'
import { useAppToast } from '../../composables/useAppToast'
import { priceChip } from '../../domain/salesPresentation'
import { formatMoney } from '../../utils/money'
import { lineCents, type SalesDraftItem } from './salesDraft'
import type { PriceSource, SalesGoodsOption } from '../../types'

const props = defineProps<{
  customerId: number
  warehouseId: number
}>()

const items = defineModel<SalesDraftItem[]>({ required: true })

const appToast = useAppToast()

const entry = reactive({ code: '', qty: '', price: '' })
const options = ref<SalesGoodsOption[]>([])
const picked = ref<SalesGoodsOption | null>(null)
const miss = ref(false)
const searching = ref(false)
/** 手改过单价：不再被取价覆盖，来源转 MANUAL */
const priceTouched = ref(false)
const codeRef = ref<HTMLInputElement | null>(null)
const qtyRef = ref<HTMLInputElement | null>(null)

const canAdd = computed(() => Boolean(picked.value) && Number(entry.qty) > 0)

function resetPick() {
  picked.value = null
  options.value = []
  miss.value = false
  priceTouched.value = false
}

function clearEntry() {
  entry.code = ''
  entry.qty = ''
  entry.price = ''
  resetPick()
}

/** 回车识别编号：唯一命中直接选中，多个色号列出来挑，一个都没有就地提示 */
async function recognize() {
  const code = entry.code.trim()
  resetPick()
  if (!code) return
  if (!props.customerId) {
    appToast.warn('请先选择客户', '单价要按客户取，先选客户再录商品', 2500)
    return
  }
  searching.value = true
  try {
    const results = await searchSalesGoods(code, props.customerId, props.warehouseId)
    if (results.length === 1) pick(results[0])
    else if (results.length > 1) options.value = results
    else miss.value = true
  } catch (err) {
    appToast.error('搜索失败', err)
  } finally {
    searching.value = false
  }
}

function pick(option: SalesGoodsOption) {
  picked.value = option
  options.value = []
  entry.code = option.code
  miss.value = false
  priceTouched.value = false
  // 取不到价就留空手填——**不兜底成 0**，0 是合法价格（赠品），得和「没查到价」分开
  entry.price = option.priceCents == null ? '' : (option.priceCents / 100).toFixed(2)
  void nextTick(() => qtyRef.value?.focus())
}

function add() {
  const option = picked.value
  if (!option) {
    void recognize()
    return
  }
  const qty = Number(entry.qty)
  if (!Number.isFinite(qty) || qty <= 0) {
    appToast.warn('数量无效', '需要是大于 0 的数字', 2500)
    void nextTick(() => qtyRef.value?.focus())
    return
  }
  if (entry.price.trim() === '') {
    appToast.warn('请填写单价', '系统没查到这个编号对该客户的价，需要手填', 3000)
    return
  }
  const price = Number(entry.price)
  if (!Number.isFinite(price) || price < 0) {
    appToast.warn('单价无效', '不能为负数', 2500)
    return
  }

  const manual = priceTouched.value || option.priceCents == null
  const source: PriceSource = manual ? 'MANUAL' : option.priceSource
  const note = manual ? '' : option.priceSourceNote
  const existing = items.value.find(item => item.goodsId === option.goodsId && item.colorCode === option.colorCode)
  if (existing) {
    // 同一 (编号, 色号) 覆盖而不是新增：后端有唯一约束
    Object.assign(existing, { qty, price, priceSource: source, priceSourceNote: note })
    appToast.info('已更新该行', `${option.code} / 色号 ${option.colorCode}`, 2000)
  } else {
    items.value.push({
      goodsId: option.goodsId,
      code: option.code,
      spec: [option.brand, option.spec].filter(Boolean).join(' '),
      colorCode: option.colorCode,
      unit: option.unit,
      qty,
      price,
      priceSource: source,
      priceSourceNote: note,
      remark: '',
      availableQty: option.availableQty,
      location: option.location,
    })
  }
  clearEntry()
  void nextTick(() => codeRef.value?.focus())
}

function setQty(item: SalesDraftItem, raw: string) {
  const qty = Number(raw)
  if (!Number.isFinite(qty) || qty <= 0) {
    appToast.warn('数量无效', `${item.code} 的数量需要大于 0，已恢复原值`, 2500)
    return
  }
  item.qty = qty
}

/** 行内改价同样把来源转成手填——事后查账要能看出这个数不是系统给的 */
function setPrice(item: SalesDraftItem, raw: string) {
  const price = Number(raw)
  if (raw.trim() === '' || !Number.isFinite(price) || price < 0) {
    appToast.warn('单价无效', `${item.code} 的单价不能为空或负数，已恢复原值`, 2500)
    return
  }
  if (price === item.price) return
  item.price = price
  item.priceSource = 'MANUAL'
  item.priceSourceNote = ''
}

function remove(index: number) {
  items.value.splice(index, 1)
}

function focusCode() {
  codeRef.value?.focus()
}

defineExpose({ focusCode })
</script>

<template>
  <section>
    <div class="sd-sec-head">
      <span>出库明细</span>
      <span class="sd-hint">扫码或输入编号回车 → 填数量回车，连续录入</span>
    </div>

    <div class="entry-strip">
      <div class="sd-field entry-code">
        <label>商品编号</label>
        <input
          ref="codeRef" v-model="entry.code" class="sd-input tnum" placeholder="扫码 / 输入编号回车"
          @keydown.enter.prevent="recognize" @keydown.esc="options = []"
        >
      </div>
      <div class="sd-field entry-result">
        <label>识别结果</label>
        <div class="entry-picked" :class="{ 'is-empty': !picked }">
          <template v-if="picked">
            <span class="strong tnum">{{ picked.code }}</span>
            <span class="sd-batch" :class="{ 'is-df': picked.colorCode === 'DF' }">{{ picked.colorCode }}</span>
            <span v-if="picked.location" class="sd-loc">{{ picked.location }}</span>
            <span :class="picked.availableQty > 0 ? 'muted' : 'is-err-text'">可用 {{ picked.availableQty }} {{ picked.unit }}</span>
            <span v-if="picked.priceSourceNote && picked.priceSource !== 'LAST_GLOBAL'" class="sd-chip" :class="{ 'is-tier': picked.priceSource === 'TIER' }">
              {{ picked.priceSourceNote }}
            </span>
          </template>
          <span v-else-if="searching"><FluentIcon name="sync" :size="12" class="spin" /> 查找中…</span>
          <span v-else-if="miss" class="is-err-text">没有匹配的编号</span>
          <span v-else>回车识别编号</span>
        </div>
      </div>
      <div class="sd-field entry-qty">
        <label>数量</label>
        <input
          ref="qtyRef" v-model="entry.qty" class="sd-input tnum" :disabled="!picked" placeholder="0"
          @keydown.enter.prevent="add"
        >
      </div>
      <div class="sd-field entry-price">
        <label>单价（元）</label>
        <input
          v-model="entry.price" class="sd-input tnum" :disabled="!picked" placeholder="0.00"
          @input="priceTouched = true" @keydown.enter.prevent="add"
        >
      </div>
      <div class="sd-field">
        <label>&nbsp;</label>
        <Button size="small" class="entry-add" :disabled="!canAdd" @click="add">
          <FluentIcon name="add" :size="13" />
          <span>加入明细</span>
        </Button>
      </div>

      <div v-if="options.length" class="entry-pop">
        <div class="entry-pop-head">
          <span>编号匹配到 {{ options.length }} 个色号，点选一个</span>
          <span>库位 · 单价 · 可用量</span>
        </div>
        <button
          v-for="option in options" :key="`${option.goodsId}|${option.colorCode}`"
          type="button" class="entry-opt" @click="pick(option)"
        >
          <span class="entry-opt-main">
            <span class="sd-batch" :class="{ 'is-df': option.colorCode === 'DF' }">{{ option.colorCode }}</span>
            <span class="strong tnum">{{ option.code }}</span>
            <span class="muted">{{ [option.brand, option.spec].filter(Boolean).join(' ') }}</span>
          </span>
          <span class="entry-opt-side">
            <span v-if="option.location" class="sd-loc">{{ option.location }}</span>
            <span v-else class="sd-loc-none">未记库位</span>
            <span class="tnum strong">{{ option.priceCents == null ? '无参考价' : `¥${formatMoney(option.priceCents / 100)}` }}</span>
            <span class="tnum" :class="option.availableQty > 0 ? 'muted' : 'is-err-text'">{{ option.availableQty }} {{ option.unit }}</span>
          </span>
        </button>
      </div>
    </div>

    <div class="sd-table-scroll"><table class="sd-table">
      <colgroup>
        <col style="width: 40px"><col style="width: 92px"><col><col style="width: 56px"><col style="width: 76px">
        <col style="width: 124px"><col style="width: 170px"><col style="width: 100px"><col style="width: 120px"><col style="width: 40px">
      </colgroup>
      <thead>
        <tr>
          <th class="num">#</th><th>编号</th><th>品牌 / 规格</th><th>色号</th><th>库位</th>
          <th class="num">数量</th><th class="num">单价</th><th class="num">金额</th><th>备注</th><th />
        </tr>
      </thead>
      <tbody>
        <tr v-for="(item, index) in items" :key="`${item.goodsId}|${item.colorCode}`">
          <td class="num muted">{{ index + 1 }}</td>
          <td class="strong tnum">{{ item.code }}</td>
          <td class="ellipsis" :title="item.spec">{{ item.spec || '—' }}</td>
          <td><span class="sd-batch" :class="{ 'is-df': item.colorCode === 'DF' }">{{ item.colorCode }}</span></td>
          <td>
            <span v-if="item.location" class="sd-loc">{{ item.location }}</span>
            <span v-else class="sd-loc-none">未记库位</span>
          </td>
          <td class="num">
            <input
              class="sd-cell-input" :class="{ 'is-err': item.qty > item.availableQty }"
              :value="item.qty" :title="item.qty > item.availableQty ? `超出可用库存（可用 ${item.availableQty}）` : undefined"
              @change="setQty(item, ($event.target as HTMLInputElement).value); ($event.target as HTMLInputElement).value = String(item.qty)"
            >
            <span class="muted unit">{{ item.unit }}</span>
          </td>
          <td class="num">
            <span class="sd-price">
              <input
                class="sd-cell-input" :value="item.price.toFixed(2)"
                @change="setPrice(item, ($event.target as HTMLInputElement).value); ($event.target as HTMLInputElement).value = item.price.toFixed(2)"
              >
              <span
                v-if="priceChip(item, 'OUT')" class="sd-chip"
                :class="`is-${priceChip(item, 'OUT')!.tone}`" :title="priceChip(item, 'OUT')!.title || undefined"
              >{{ priceChip(item, 'OUT')!.label }}</span>
            </span>
          </td>
          <td class="num strong">¥{{ formatMoney(lineCents(item) / 100) }}</td>
          <td>
            <input v-model.trim="item.remark" class="sd-cell-input is-text" placeholder="—" maxlength="100">
          </td>
          <td class="ctr">
            <button type="button" class="row-remove" title="删除这一行" @click="remove(index)">
              <FluentIcon name="dismiss" :size="12" />
            </button>
          </td>
        </tr>
        <tr v-if="!items.length" class="empty">
          <td colspan="10">还没有明细，在上方输入编号回车添加</td>
        </tr>
      </tbody>
    </table></div>
  </section>
</template>

<style scoped src="./sales-doc.css"></style>
<style scoped>
.entry-strip {
  position: relative;
  padding: 12px 24px;
  display: flex;
  align-items: flex-end;
  gap: 10px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
}
.entry-code { width: 170px; }
.entry-result { flex: 1; }
.entry-qty { width: 100px; }
.entry-price { width: 110px; }
.entry-add { height: 32px; }
.entry-picked {
  height: 32px;
  min-width: 240px;
  padding: 0 10px;
  display: flex;
  align-items: center;
  gap: 8px;
  overflow: hidden;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-2);
  font-size: 12.5px;
  white-space: nowrap;
}
.entry-picked.is-empty { border-style: dashed; color: var(--fui-text-disabled); }

.entry-pop {
  position: absolute;
  top: 64px;
  left: 24px;
  z-index: 20;
  width: 540px;
  overflow: hidden;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-flyout);
}
.entry-pop-head {
  padding: 8px 12px;
  display: flex;
  justify-content: space-between;
  border-bottom: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-2);
  color: var(--fui-text-3);
  font-size: 11.5px;
  font-weight: 600;
}
.entry-opt {
  width: 100%;
  padding: 8px 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  border: none;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  background: transparent;
  color: var(--fui-text-2);
  font: inherit;
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
}
.entry-opt:last-child { border-bottom: none; }
.entry-opt:hover, .entry-opt:focus-visible { background: var(--fui-neutral-hover); outline: none; }
.entry-opt-main, .entry-opt-side { display: flex; align-items: center; gap: 10px; }

.unit { margin-left: 4px; }
.row-remove {
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--fui-danger-stroke);
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-danger-fg);
  cursor: pointer;
}
.row-remove:hover { background: var(--fui-danger-bg); }
</style>
