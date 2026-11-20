<script setup lang="ts">
/**
 * 数据分析（登录后首页）。原型 specs/002-inventory/prototypes/analytics-dashboard.html v3。
 * 三个页签：经营总览 / 销售分析 / 库存健康；时间段对前两个页签生效，库存看当前时点。
 * 第四个页签「AI 助手」：经营简报 + 问数据（第二期）；AI 接口在参数设置里配，没配时只有规则洞察。
 */
import { computed, onActivated, ref, watch } from 'vue'
import Button from 'primevue/button'
import PageTabs, { type PageTab } from '../components/layout/PageTabs.vue'
import AnalyticsOverview from '../components/analytics/AnalyticsOverview.vue'
import AnalyticsSales from '../components/analytics/AnalyticsSales.vue'
import AnalyticsPurchase from '../components/analytics/AnalyticsPurchase.vue'
import AnalyticsStock from '../components/analytics/AnalyticsStock.vue'
import AnalyticsAi from '../components/analytics/AnalyticsAi.vue'
import { useCurrentWarehouse } from '../composables/useCurrentWarehouse'
import { useDataSyncRefresh } from '../composables/useDataSyncRefresh'
import { usePermissions } from '../composables/usePermissions'
import { useRouteTab } from '../composables/useRouteTab'
import { isSystemAdmin } from '../services/authSession'
import { PERIOD_OPTIONS, periodOf, type PeriodKey } from '../domain/analyticsPresentation'

type AnalyticsTab = 'overview' | 'sales' | 'purchase' | 'stock' | 'ai'
const tab = useRouteTab('/analytics', ['overview', 'sales', 'purchase', 'stock', 'ai'] as const, 'overview')
const { canViewPurchase, permissionsLoaded } = usePermissions()
const canShowPurchase = computed(() => isSystemAdmin() || canViewPurchase.value)

const tabs = computed<PageTab<AnalyticsTab>[]>(() => [
  { value: 'overview', label: '经营总览' },
  { value: 'sales', label: '销售分析' },
  ...(canShowPurchase.value ? [{ value: 'purchase' as const, label: '采购分析' }] : []),
  { value: 'stock', label: '库存健康' },
  { value: 'ai', label: 'AI 助手' },
])

// 无进货查看权限的账号带着 ?tab=purchase 进来时，权限就绪后退回经营总览
watch([permissionsLoaded, canShowPurchase, tab], ([loaded, allowed, current]) => {
  if (loaded && !allowed && current === 'purchase') tab.value = 'overview'
}, { immediate: true })

const { currentWarehouseId, ensureCurrentWarehouse } = useCurrentWarehouse()
void ensureCurrentWarehouse()

function localToday() {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}
/* 跨过零点再回来时日期要跟着变：页面 keepAlive，回到页面时重算 */
const today = ref(localToday())
const periodKey = ref<PeriodKey>('d30')
const period = computed(() => periodOf(periodKey.value, today.value))

const reloadKey = ref(0)
function reload() {
  today.value = localToday()
  reloadKey.value += 1
}
onActivated(() => {
  if (today.value !== localToday()) reload()
})
useDataSyncRefresh(['stock', 'goods', 'purchases', 'suppliers', 'debt-customers', 'settings'], async () => { reloadKey.value += 1 })
</script>

<template>
  <div class="sk-page is-scroll">
    <header class="sk-bar has-tabs" role="region" aria-label="数据分析">
      <div class="sk-bar-row">
        <div class="sk-heading">
          <div class="sk-title"><h1>数据分析</h1></div>
          <p v-if="tab === 'purchase'" class="sk-desc">截至 {{ today }} · 采购成本含调货、已开单采购单（含费用）及已入库运费分摊</p>
          <p v-else class="sk-desc">截至 {{ today }} · 金额含单据费用，毛利只算货款</p>
        </div>
        <span class="sk-spacer" />
        <div class="sk-actions">
          <Button size="small" severity="secondary" outlined @click="reload">
            <FluentIcon name="arrow-clockwise" :size="14" />
            <span>刷新</span>
          </Button>
        </div>
      </div>
      <PageTabs v-model="tab" :tabs="tabs" aria-label="数据分析页签" />
    </header>

    <div v-if="tab === 'overview' || tab === 'sales' || tab === 'purchase'" class="an-filters">
      <div class="an-seg" role="group" aria-label="时间段">
        <button
          v-for="item in PERIOD_OPTIONS" :key="item.value" type="button"
          :class="{ 'is-on': periodKey === item.value }" @click="periodKey = item.value"
        >{{ item.label }}</button>
      </div>
      <span class="an-range tnum">{{ period.range.from }} ~ {{ period.range.to }}</span>
      <span class="sk-spacer" />
      <span v-if="tab === 'overview' || tab === 'purchase'" class="an-range tnum">
        环比 {{ period.previous.from }} ~ {{ period.previous.to }}
      </span>
    </div>

    <AnalyticsOverview
      v-if="tab === 'overview'" :period="period" :warehouse-id="currentWarehouseId" :reload-key="reloadKey"
      @go="value => (tab = value)"
    />
    <AnalyticsSales v-else-if="tab === 'sales'" :period="period" :warehouse-id="currentWarehouseId" :reload-key="reloadKey" />
    <AnalyticsPurchase
      v-else-if="tab === 'purchase' && canShowPurchase"
      :period="period" :warehouse-id="currentWarehouseId" :reload-key="reloadKey"
    />
    <AnalyticsStock v-else-if="tab === 'stock'" :warehouse-id="currentWarehouseId" :reload-key="reloadKey" />
    <AnalyticsAi v-else :warehouse-id="currentWarehouseId" :reload-key="reloadKey" />
  </div>
</template>

<style scoped src="../components/stock/stock-page.css"></style>
<style scoped src="../components/analytics/analytics.css"></style>
<style scoped>
.an-filters { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.an-range { font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
</style>
