<script setup lang="ts">
/**
 * 老商品详情（「老系统单据 → 商品」页签右侧）：档案 + 按色号汇总 + 最近的单据明细。只读。
 * 照 lk361/lk361_viewer.py 商品页的抽屉，去掉清洗用的字段（origin 原值、候选供货商、原始档案 JSON）。
 * 点一行明细 → open-bill，由列表页在同一块面板里打开那张单。
 * 最近进价、进货日期、色号的净进货、进货明细只有能看成本的账号才有（后端已裁掉）。
 */
import { ref, watch } from 'vue'
import { getLegacyGoodsDetail, type LegacyGoodsDetail } from '../../services/legacyService'
import { errMsg } from '../../utils/errors'
import { RED_LABEL, legacyMoney, legacyQty, legacyTypeTone, legacyWho } from './legacyFormat'

const props = defineProps<{ gid: number }>()
const emit = defineEmits<{ close: []; 'open-bill': [billId: number] }>()

const goods = ref<LegacyGoodsDetail | null>(null)
const loading = ref(false)
const error = ref('')

async function load(gid: number) {
  loading.value = true
  error.value = ''
  try {
    const detail = await getLegacyGoodsDetail(gid)
    if (props.gid === gid) goods.value = detail
  } catch (err) {
    if (props.gid === gid) { goods.value = null; error.value = errMsg(err, '老商品读取失败') }
  } finally {
    if (props.gid === gid) loading.value = false
  }
}
watch(() => props.gid, load, { immediate: true })

const dash = (value: string | number | null | undefined) => (value == null || value === '' ? '—' : String(value))
</script>

<template>
  <div class="lgd">
    <div class="lgd-top">
      <template v-if="goods">
        <h3 class="lgd-code">{{ goods.name }}</h3>
        <span v-if="goods.spec" class="lgd-spec">{{ goods.spec }}</span>
        <span v-if="goods.stopped" class="lgd-tag">停用</span>
      </template>
      <span class="lgd-spacer" />
      <button type="button" class="lgd-close" aria-label="收起详情" title="收起详情" @click="emit('close')">
        <FluentIcon name="dismiss" :size="14" />
      </button>
    </div>

    <div v-if="loading && !goods" class="lgd-empty">正在读取…</div>
    <div v-else-if="error" class="lgd-empty is-error">{{ error }}</div>

    <template v-else-if="goods">
      <dl class="lgd-kv">
        <div><dt>货号</dt><dd class="tnum">{{ dash(goods.gcode) }}</dd></div>
        <div><dt>简名</dt><dd>{{ dash(goods.brief) }}</dd></div>
        <div><dt>分类</dt><dd>{{ dash(goods.category) }}</dd></div>
        <div><dt>单位</dt><dd>{{ dash(goods.unit) }}</dd></div>
        <div><dt>包装</dt><dd>{{ dash(goods.packText) }}</dd></div>
        <div><dt>库位</dt><dd>{{ dash(goods.location) }}</dd></div>
        <div><dt>品牌</dt><dd>{{ dash(goods.brand) }}</dd></div>
        <div><dt>lk 结存</dt><dd class="tnum" :class="{ 'lg-neg': (goods.stockQty ?? 0) < 0 }">{{ goods.stockQty ? legacyQty(goods.stockQty) : '—' }}</dd></div>
        <div><dt>建档</dt><dd class="tnum">{{ dash(goods.createdAt) }}</dd></div>
        <template v-if="goods.canViewCost">
          <div><dt>首次进货</dt><dd class="tnum">{{ dash(goods.firstInDate) }}</dd></div>
          <div><dt>最近进货</dt><dd class="tnum">{{ dash(goods.lastInDate) }}</dd></div>
          <div><dt>最近进价</dt><dd class="tnum">{{ goods.lastInPrice != null ? legacyMoney(goods.lastInPrice) : '—' }}</dd></div>
        </template>
        <div><dt>最近售价</dt><dd class="tnum">{{ goods.lastSalePrice != null ? legacyMoney(goods.lastSalePrice) : '—' }}</dd></div>
        <div><dt>最近销售</dt><dd class="tnum">{{ dash(goods.lastSaleDate) }}</dd></div>
        <div><dt>净销量</dt><dd class="tnum">{{ goods.saleQty ? legacyQty(goods.saleQty) : '—' }}</dd></div>
        <div><dt>单据</dt><dd class="tnum">{{ goods.billCount ? `${goods.billCount} 张` : '—' }}</dd></div>
        <div><dt>最近业务</dt><dd class="tnum">{{ dash(goods.lastBillDate) }}</dd></div>
        <div v-if="goods.memo" class="is-wide"><dt>备注</dt><dd>{{ goods.memo }}</dd></div>
      </dl>

      <section class="lgd-section">
        <h4 class="lgd-section-title">色号 <span class="lg-muted">单据明细里的色号 · 只算正常单</span></h4>
        <div v-if="!goods.colorStats.length" class="lgd-none">单据里没有这个商品</div>
        <table v-else class="lgd-table">
          <thead>
            <tr>
              <th>色号</th>
              <th class="lg-num">明细行</th>
              <th v-if="goods.canViewCost" class="lg-num">净进货</th>
              <th class="lg-num">净销售</th>
              <th>最近一次</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="color in goods.colorStats" :key="color.color">
              <td>
                <span v-if="color.color" class="batch">{{ color.color }}</span>
                <span v-else class="lg-muted">（未填）</span>
              </td>
              <td class="lg-num">{{ color.lines }}</td>
              <td v-if="goods.canViewCost" class="lg-num">{{ legacyQty(color.inQty) }}</td>
              <td class="lg-num">{{ legacyQty(color.saleQty) }}</td>
              <td class="tnum lg-muted">{{ color.lastDate }}</td>
            </tr>
          </tbody>
        </table>
      </section>

      <section class="lgd-section">
        <h4 class="lgd-section-title">单据明细 <span class="lg-muted">最近 {{ goods.lines.length }} 行 · 点一行看整张单</span></h4>
        <div v-if="!goods.lines.length" class="lgd-none">没有</div>
        <div v-else class="lgd-scroll">
          <table class="lgd-table">
            <thead>
              <tr>
                <th>日期</th>
                <th>单号</th>
                <th>客户 / 联系人</th>
                <th>色号</th>
                <th class="lg-num">数量</th>
                <th class="lg-num">单价</th>
                <th class="lg-num">金额</th>
                <th>备注</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="(line, index) in goods.lines" :key="`${line.billId}-${index}`"
                class="is-row" :class="{ 'is-red': line.red }" tabindex="0"
                @click="emit('open-bill', line.billId)" @keydown.enter="emit('open-bill', line.billId)"
              >
                <td class="tnum nowrap">{{ line.date }}</td>
                <td>
                  <div class="tnum nowrap">{{ line.code }}</div>
                  <div class="lgd-sub">
                    <span class="lg-type" :class="legacyTypeTone(line.type)">{{ line.typeLabel }}</span>
                    <span v-if="line.red" class="lg-red">{{ RED_LABEL[line.red] }}</span>
                  </div>
                </td>
                <td>
                  <div>{{ legacyWho(line) || '—' }}</div>
                  <div v-if="line.addr" class="lg-muted lgd-addr">{{ line.addr }}</div>
                </td>
                <td><span v-if="line.pattern" class="batch">{{ line.pattern }}</span></td>
                <td class="lg-num">{{ legacyQty(line.qty) }} <span class="lg-muted">{{ line.unit }}</span></td>
                <td class="lg-num">{{ legacyMoney(line.price) }}</td>
                <td class="lg-num" :class="{ 'lg-neg': (line.money ?? 0) < 0 }">{{ legacyMoney(line.money) }}</td>
                <td class="lgd-remark">{{ line.remark }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </template>
  </div>
</template>

<style scoped src="../stock/stock-page.css"></style>
<style scoped src="./legacy.css"></style>
<style scoped>
.lgd { padding: 16px 20px 24px; }
.lgd-top { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; }
.lgd-code { margin: 0; font-size: var(--fui-fs-lg); font-weight: 600; color: var(--fui-text-1); font-family: var(--fui-font-number); }
.lgd-spec { font-size: var(--fui-fs-sm); color: var(--fui-text-2); font-family: var(--fui-font-number); }
.lgd-tag {
  display: inline-flex; align-items: center; height: 20px; padding: 0 6px; border-radius: var(--fui-radius-sm);
  background: var(--fui-neutral-bg-3); color: var(--fui-text-3); font-size: var(--fui-fs-xs); font-weight: 500;
}
.lgd-spacer { flex: 1; }
.lgd-close {
  display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px;
  border: 1px solid var(--fui-stroke-1); border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-2); cursor: pointer;
}
.lgd-close:hover { background: var(--fui-neutral-hover); color: var(--fui-text-1); }
.lgd-empty { padding: 48px 0; text-align: center; color: var(--fui-text-3); font-size: var(--fui-fs-sm); }
.lgd-empty.is-error { color: var(--fui-danger-fg); }

.lgd-kv {
  display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px 16px; margin: 0 0 16px;
  padding: 12px 0; border-top: 1px solid var(--fui-stroke-2); border-bottom: 1px solid var(--fui-stroke-2);
}
.lgd-kv div { min-width: 0; }
.lgd-kv .is-wide { grid-column: 1 / -1; }
.lgd-kv dt { font-size: var(--fui-fs-xs); color: var(--fui-text-3); }
.lgd-kv dd { margin: 0; font-size: var(--fui-fs-sm); color: var(--fui-text-1); overflow-wrap: anywhere; }

.lgd-section + .lgd-section { margin-top: 16px; }
.lgd-section-title { margin: 0 0 6px; font-size: var(--fui-fs-sm); font-weight: 600; color: var(--fui-text-1); }
.lgd-section-title .lg-muted { margin-left: 6px; font-size: var(--fui-fs-xs); font-weight: 400; }
.lgd-none { padding: 8px 0; font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.lgd-scroll { overflow-x: auto; }
.lgd-table { width: 100%; border-collapse: collapse; font-size: var(--fui-fs-sm); }
.lgd-table th {
  padding: 6px 8px; background: var(--fui-neutral-bg-2); border-bottom: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-3); font-size: var(--fui-fs-xs); font-weight: 600; text-align: left; white-space: nowrap;
}
.lgd-table th.lg-num { text-align: right; }
.lgd-table td { padding: 8px; border-bottom: 1px solid var(--fui-stroke-subtle); vertical-align: top; color: var(--fui-text-1); }
.lgd-table tr.is-row { cursor: pointer; }
.lgd-table tr.is-row:hover td { background: var(--fui-neutral-hover); }
.lgd-table tr.is-row:focus-visible { outline: 1px solid var(--fui-stroke-focus-1); outline-offset: -1px; }
.lgd-table tr.is-red td { color: var(--fui-text-3); }
.lgd-sub { display: flex; align-items: center; margin-top: 2px; }
.lgd-addr { font-size: var(--fui-fs-xs); overflow-wrap: anywhere; }
.lgd-remark { min-width: 80px; color: var(--fui-text-2); overflow-wrap: anywhere; }
.nowrap { white-space: nowrap; }

</style>
