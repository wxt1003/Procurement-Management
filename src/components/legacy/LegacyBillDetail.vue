<script setup lang="ts">
/**
 * 老系统单据详情：单据头 + 明细（换货单分换出 / 换入两段）。只读。
 * 查询页放在列表右侧（宽版）；浮窗里替换列表（窄版，货号 / 规格并进编号下面一行）。
 * 成本价、毛利只有能看成本的账号才有（后端已裁掉）。
 * 最后一列是老系统明细的备注。以前放「新系统编号」，导入时记的商品对照在库重建后对不上了，全是错的（2026-10-21 用户定撤掉）。
 */
import { computed, ref, watch } from 'vue'
import { getLegacyBill, type LegacyBillDetail, type LegacyBillLine } from '../../services/legacyService'
import { errMsg } from '../../utils/errors'
import { RED_LABEL, legacyMoney, legacyQty, legacyTypeTone } from './legacyFormat'

const props = defineProps<{ billId: number; compact?: boolean }>()
const emit = defineEmits<{ close: [] }>()

const bill = ref<LegacyBillDetail | null>(null)
const loading = ref(false)
const error = ref('')

async function load(id: number) {
  loading.value = true
  error.value = ''
  try {
    const detail = await getLegacyBill(id)
    if (props.billId === id) bill.value = detail
  } catch (err) {
    if (props.billId === id) { bill.value = null; error.value = errMsg(err, '老单据读取失败') }
  } finally {
    if (props.billId === id) loading.value = false
  }
}
watch(() => props.billId, load, { immediate: true })

const isSale = computed(() => bill.value != null && [601, 602].includes(bill.value.type))
const showCost = computed(() => bill.value?.canViewCost === true)
const isPurchase = computed(() => bill.value != null && [501, 502].includes(bill.value.type))

interface LineSection { title: string; lines: LegacyBillLine[]; qty: number; money: number; profit: number | null }
const sections = computed<LineSection[]>(() => {
  if (!bill.value) return []
  const exchange = bill.value.type === 603
  return [0, 1].map((body) => {
    const lines = bill.value!.lines.filter(line => line.body === body)
    const money = lines.reduce((sum, line) => sum + (line.money ?? 0), 0)
    const cost = lines.reduce((sum, line) => sum + (line.costMoney ?? 0), 0)
    return {
      title: exchange ? (body === 0 ? '换出明细' : '换入明细') : '',
      lines,
      qty: lines.reduce((sum, line) => sum + (line.qty ?? 0), 0),
      money,
      profit: showCost.value && isSale.value ? money - cost : null,
    }
  }).filter(section => section.lines.length > 0)
})

const profitOf = (line: LegacyBillLine) =>
  showCost.value && isSale.value && line.money != null && line.costMoney != null ? line.money - line.costMoney : null
const subLine = (line: LegacyBillLine) => [line.gcode, line.spec, line.brand].filter(Boolean).join(' · ')
</script>

<template>
  <div class="lbd" :class="{ 'is-compact': compact }">
    <div class="lbd-top">
      <button v-if="compact" type="button" class="lbd-back" @click="emit('close')">
        <FluentIcon name="arrow-left" :size="14" />
        <span>返回列表</span>
      </button>
      <template v-if="bill">
        <h3 class="lbd-code">{{ bill.code }}</h3>
        <span class="lg-type" :class="legacyTypeTone(bill.type)">{{ bill.typeLabel }}</span>
        <span v-if="bill.red" class="lg-red">{{ RED_LABEL[bill.red] }}</span>
      </template>
      <span class="lbd-spacer" />
      <button v-if="!compact" type="button" class="lbd-close" aria-label="收起详情" title="收起详情" @click="emit('close')">
        <FluentIcon name="dismiss" :size="14" />
      </button>
    </div>

    <div v-if="loading && !bill" class="lbd-empty">正在读取…</div>
    <div v-else-if="error" class="lbd-empty is-error">{{ error }}</div>

    <template v-else-if="bill">
      <dl class="lbd-kv">
        <div><dt>单据日期</dt><dd>{{ bill.date }}</dd></div>
        <div><dt>过账时间</dt><dd>{{ bill.postTime || '—' }}</dd></div>
        <div><dt>结算</dt><dd>{{ bill.settled || '—' }}</dd></div>
        <div><dt>{{ isPurchase ? '供货方' : '客户' }}</dt><dd>{{ bill.partner || '—' }}</dd></div>
        <div><dt>联系人</dt><dd>{{ bill.contact || '—' }}</dd></div>
        <div><dt>电话</dt><dd>{{ bill.phone || '—' }}</dd></div>
        <div class="is-wide"><dt>地址</dt><dd>{{ bill.addr || '—' }}</dd></div>
        <div><dt>经手人</dt><dd>{{ bill.employee || '—' }}</dd></div>
        <div><dt>制单</dt><dd>{{ bill.creator || '—' }}</dd></div>
        <div><dt>仓库</dt><dd>{{ bill.store || '—' }}</dd></div>
        <div v-if="bill.remark" class="is-wide"><dt>备注</dt><dd>{{ bill.remark }}</dd></div>
      </dl>

      <section v-for="section in sections" :key="section.title" class="lbd-section">
        <h4 v-if="section.title" class="lbd-section-title">{{ section.title }}</h4>
        <div class="lbd-scroll">
          <table class="lbd-table">
            <thead>
              <tr>
                <th>编号</th>
                <th v-if="!compact">货号</th>
                <th>色号</th>
                <th v-if="!compact">规格</th>
                <th class="lg-num">数量</th>
                <th class="lg-num">单价</th>
                <th class="lg-num">金额</th>
                <template v-if="showCost">
                  <th class="lg-num">成本价</th>
                  <th v-if="isSale" class="lg-num">毛利</th>
                </template>
                <th>备注</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="line in section.lines" :key="`${line.body}-${line.lineNo}`">
                <td>
                  <div>{{ line.name }}</div>
                  <div v-if="compact ? subLine(line) : line.brand" class="lg-muted lbd-sub">{{ compact ? subLine(line) : line.brand }}</div>
                </td>
                <td v-if="!compact" class="lg-muted tnum">{{ line.gcode }}</td>
                <td>{{ line.pattern }}</td>
                <td v-if="!compact" class="lg-muted">{{ line.spec }}</td>
                <td class="lg-num">{{ legacyQty(line.qty) }} <span class="lg-muted">{{ line.unit }}</span></td>
                <td class="lg-num">{{ legacyMoney(line.price) }}</td>
                <td class="lg-num" :class="{ 'lg-neg': (line.money ?? 0) < 0 }">{{ legacyMoney(line.money) }}</td>
                <template v-if="showCost">
                  <td class="lg-num lg-muted">{{ legacyMoney(line.cost) }}</td>
                  <td v-if="isSale" class="lg-num" :class="{ 'lg-neg': (profitOf(line) ?? 0) < 0 }">{{ legacyMoney(profitOf(line)) }}</td>
                </template>
                <td class="lbd-remark">{{ line.remark }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="lbd-sum">
          <span>数量 <b>{{ legacyQty(section.qty) }}</b></span>
          <span>金额 <b>{{ legacyMoney(section.money) }}</b></span>
          <span v-if="section.profit != null">毛利 <b :class="{ 'lg-neg': section.profit < 0 }">{{ legacyMoney(section.profit) }}</b></span>
        </div>
      </section>
    </template>
  </div>
</template>

<style scoped src="./legacy.css"></style>
<style scoped>
.lbd { padding: 16px 20px 24px; }
.lbd.is-compact { padding: 12px; }
.lbd-top { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; }
.lbd-code { margin: 0; font-size: var(--fui-fs-lg); font-weight: 600; color: var(--fui-text-1); font-family: var(--fui-font-number); }
.lbd-spacer { flex: 1; }
.lbd-back, .lbd-close {
  display: inline-flex; align-items: center; gap: 4px; height: 28px; padding: 0 8px;
  border: 1px solid var(--fui-stroke-1); border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-2);
  font: inherit; font-size: var(--fui-fs-sm); cursor: pointer;
}
.lbd-close { width: 28px; padding: 0; justify-content: center; }
.lbd-back:hover, .lbd-close:hover { background: var(--fui-neutral-hover); color: var(--fui-text-1); }
.lbd-empty { padding: 48px 0; text-align: center; color: var(--fui-text-3); font-size: var(--fui-fs-sm); }
.lbd-empty.is-error { color: var(--fui-danger-fg); }

.lbd-kv {
  display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px 16px; margin: 0 0 12px;
  padding: 12px 0; border-top: 1px solid var(--fui-stroke-2); border-bottom: 1px solid var(--fui-stroke-2);
}
.is-compact .lbd-kv { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.lbd-kv div { min-width: 0; }
.lbd-kv .is-wide { grid-column: 1 / -1; }
.lbd-kv dt { font-size: var(--fui-fs-xs); color: var(--fui-text-3); }
.lbd-kv dd { margin: 0; font-size: var(--fui-fs-sm); color: var(--fui-text-1); overflow-wrap: anywhere; }

.lbd-section + .lbd-section { margin-top: 16px; }
.lbd-section-title { margin: 0 0 6px; font-size: var(--fui-fs-sm); font-weight: 600; color: var(--fui-text-1); }
.lbd-scroll { overflow-x: auto; }
.lbd-table { width: 100%; border-collapse: collapse; font-size: var(--fui-fs-sm); }
.lbd-table th {
  padding: 6px 8px; background: var(--fui-neutral-bg-2); border-bottom: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-3); font-size: var(--fui-fs-xs); font-weight: 600; text-align: left; white-space: nowrap;
}
.lbd-table th.lg-num { text-align: right; }
.lbd-table td { padding: 8px; border-bottom: 1px solid var(--fui-stroke-subtle); vertical-align: top; color: var(--fui-text-1); }
.is-compact .lbd-table th, .is-compact .lbd-table td { padding: 6px; }
.lbd-sub { font-size: var(--fui-fs-xs); }
.lbd-remark { min-width: 80px; color: var(--fui-text-2); overflow-wrap: anywhere; }
.lbd-sum { display: flex; justify-content: flex-end; gap: 24px; padding: 10px 8px 0; font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.lbd-sum b { color: var(--fui-text-1); font-family: var(--fui-font-number); font-size: var(--fui-fs-md); }
.lbd-sum b.lg-neg { color: var(--fui-danger-fg); }
</style>
