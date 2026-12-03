<script setup lang="ts">
/**
 * 系统设置（Scheme 1 · ERPNext 风格左侧分组导航 + 右侧直展画布）：
 * - 左侧 220px 二级模块导航，按「主数据与业务规则」「系统与连接」分组直达；
 * - 右侧画布直接铺开当前分组配置，消除双列瀑布流跨列跳动与盲盒式手风琴折叠；
 * - 「基础字典与价位」采用方案 A1（统一面板 · 左标题右胶囊行），每行高度完全贴合自身胶囊数，零留白。
 */
import { onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import {
  getAllPaymentMethods, addPaymentMethod, deletePaymentMethod, getPaymentMethodUsage, reorderPaymentMethods, setPaymentMethodActive,
  getStorageLocations, addStorageLocation, deleteStorageLocation, reorderStorageLocations, getStorageLocationUsage,
  getSalesFeeNames, addSalesFeeName, deleteSalesFeeName, reorderSalesFeeNames, getSalesFeeNameUsage,
  getPurchaseFeeNames, addPurchaseFeeName, deletePurchaseFeeName, reorderPurchaseFeeNames, getPurchaseFeeNameUsage,
  getUpgradeReconcileOverview,
} from '../services/settingsService'
import { isSystemAdmin } from '../services/authSession'
import InventorySettingsPanel from '../components/stock/InventorySettingsPanel.vue'
import DotMatrixLayoutEditor from '../components/print/DotMatrixLayoutEditor.vue'
import RemoteConnectionSection from '../components/settings/RemoteConnectionSection.vue'
import ClientUpdateSection from '../components/settings/ClientUpdateSection.vue'
import SecurityCodeSection from '../components/settings/SecurityCodeSection.vue'
import Lk361SalesSection from '../components/settings/Lk361SalesSection.vue'
import AiSettingsSection from '../components/settings/AiSettingsSection.vue'
import DebtReviewSection from '../components/settings/DebtReviewSection.vue'
import DebtWriteOffSection from '../components/settings/DebtWriteOffSection.vue'
import DictionarySection, { type DictionaryApi } from '../components/settings/DictionarySection.vue'
import DatabaseBackupSection from '../components/settings/DatabaseBackupSection.vue'
import DatabaseMaintenanceSection from '../components/settings/DatabaseMaintenanceSection.vue'
import UpgradeReconcileSection from '../components/settings/UpgradeReconcileSection.vue'
import { sortStorageLocations } from '../domain/storageLocationOrder'

type SettingsPanelKey = 'dict' | 'rules' | 'print' | 'system' | 'ai' | 'db' | 'reconcile'

const VALID_PANELS: ReadonlySet<string> = new Set(['dict', 'rules', 'print', 'system', 'ai', 'db', 'reconcile'])
const ADMIN_PANELS: ReadonlySet<string> = new Set(['rules', 'ai', 'db', 'reconcile'])

const route = useRoute()
const isAdmin = isSystemAdmin()
const hasUnackedUpgradeDiff = ref(false)

function resolveInitialPanel(raw: unknown): SettingsPanelKey {
  const key = typeof raw === 'string' ? raw : ''
  if (VALID_PANELS.has(key) && (isAdmin || !ADMIN_PANELS.has(key))) {
    return key as SettingsPanelKey
  }
  return 'dict'
}

const activePanel = ref<SettingsPanelKey>(resolveInitialPanel(route.query.panel))

watch(() => route.query.panel, (next) => {
  if (typeof next === 'string') {
    activePanel.value = resolveInitialPanel(next)
  }
})

onMounted(() => {
  if (!isAdmin) return
  void getUpgradeReconcileOverview()
    .then(data => {
      const latest = data.latestAutoReport
      hasUnackedUpgradeDiff.value = Boolean(latest && latest.status === 'DIFF' && !latest.acknowledgedAt)
    })
    .catch(() => {})
})

const paymentMethodApi: DictionaryApi = {
  // 设置页要看到停用的，才能重新启用
  list: getAllPaymentMethods,
  usage: getPaymentMethodUsage,
  add: addPaymentMethod,
  remove: deletePaymentMethod,
  reorder: reorderPaymentMethods,
  setActive: setPaymentMethodActive,
}
const storageLocationApi: DictionaryApi = {
  list: getStorageLocations,
  usage: getStorageLocationUsage,
  add: addStorageLocation,
  remove: deleteStorageLocation,
  reorder: reorderStorageLocations,
}
/** 库位「按编号排序」：TMP 第一，A0、A1 … A10、B1 …，其他写法放最后 */
const storageLocationSort = {
  label: '按编号排序',
  rule: 'TMP 排第一，其余按字母分组、组内按数字从小到大（A1 … A9、A10、B1 …），其他写法的库位放最后。',
  sort: sortStorageLocations,
}
const feeNameApi: DictionaryApi = {
  list: getSalesFeeNames,
  usage: getSalesFeeNameUsage,
  add: addSalesFeeName,
  remove: deleteSalesFeeName,
  reorder: reorderSalesFeeNames,
}
const purchaseFeeNameApi: DictionaryApi = {
  list: getPurchaseFeeNames,
  usage: getPurchaseFeeNameUsage,
  add: addPurchaseFeeName,
  remove: deletePurchaseFeeName,
  reorder: reorderPurchaseFeeNames,
}
</script>

<template>
  <div class="settings-page">
    <div class="scheme1-layout">
      <!-- 左侧设置二级导航 (220px) -->
      <aside class="s1-sidebar">
        <div class="s1-sidebar-header">
          <div class="s1-sidebar-title">系统设置</div>
        </div>

        <div class="s1-nav-group">
          <div class="s1-nav-group-label">主数据与业务规则</div>
          <button
            type="button"
            class="s1-nav-item"
            :class="{ active: activePanel === 'dict' }"
            @click="activePanel = 'dict'"
          >
            <span class="s1-nav-item-main">
              <FluentIcon name="checklist" :size="15" />
              <span>基础字典与价位</span>
            </span>
            <span class="s1-nav-count">5 项</span>
          </button>

          <button
            v-if="isAdmin"
            type="button"
            class="s1-nav-item"
            :class="{ active: activePanel === 'rules' }"
            @click="activePanel = 'rules'"
          >
            <span class="s1-nav-item-main">
              <FluentIcon name="receipt" :size="15" />
              <span>对账与历史规则</span>
            </span>
            <span class="s1-nav-count">3 项</span>
          </button>

          <button
            type="button"
            class="s1-nav-item"
            :class="{ active: activePanel === 'print' }"
            @click="activePanel = 'print'"
          >
            <span class="s1-nav-item-main">
              <FluentIcon name="print" :size="15" />
              <span>单据打印排版</span>
            </span>
            <span class="s1-nav-count">针式/A4</span>
          </button>
        </div>

        <div class="s1-nav-group">
          <div class="s1-nav-group-label">系统与连接</div>
          <button
            type="button"
            class="s1-nav-item"
            :class="{ active: activePanel === 'system' }"
            @click="activePanel = 'system'"
          >
            <span class="s1-nav-item-main">
              <FluentIcon name="desktop" :size="15" />
              <span>本机连接与安全</span>
            </span>
            <span class="s1-nav-count">{{ isAdmin ? '3 项' : '本机' }}</span>
          </button>

          <button
            v-if="isAdmin"
            type="button"
            class="s1-nav-item"
            :class="{ active: activePanel === 'ai' }"
            @click="activePanel = 'ai'"
          >
            <span class="s1-nav-item-main">
              <FluentIcon name="chart" :size="15" />
              <span>AI 接口配置</span>
            </span>
            <span class="s1-nav-count">大模型</span>
          </button>

          <button
            v-if="isAdmin"
            type="button"
            class="s1-nav-item"
            :class="{ active: activePanel === 'db' }"
            @click="activePanel = 'db'"
          >
            <span class="s1-nav-item-main">
              <FluentIcon name="database" :size="15" />
              <span>数据库备份与维护</span>
            </span>
            <span class="s1-nav-count">备份</span>
          </button>

          <button
            v-if="isAdmin"
            type="button"
            class="s1-nav-item"
            :class="{ active: activePanel === 'reconcile' }"
            @click="activePanel = 'reconcile'"
          >
            <span class="s1-nav-item-main">
              <FluentIcon name="shield" :size="15" />
              <span>升级数据核对</span>
            </span>
            <span class="s1-nav-count" :class="{ 'is-danger': hasUnackedUpgradeDiff }">
              {{ hasUnackedUpgradeDiff ? '有差异' : '快照' }}
            </span>
          </button>
        </div>
      </aside>

      <!-- 右侧直展设置画布 -->
      <main class="s1-main">
        <!-- Panel 1: 基础字典与价位（方案 A1：统一面板 · 左标题右胶囊行） -->
        <div v-if="activePanel === 'dict'" class="s1-panel">
          <div class="s1-panel-header">
            <div>
              <h1 class="s1-panel-title">基础字典与价位</h1>
              <p class="s1-panel-desc">拖拽胶囊即可调整下拉候选顺序；已被历史单据引用的词条支持停用隐藏，不可物理删除。</p>
            </div>
            <span class="s1-status-badge">自动保存 · 即改即生效</span>
          </div>

          <section class="erp-panel-box">
            <div class="erp-panel-box-head">
              <h2 class="erp-panel-box-title">
                <span>业务单据与仓储字典</span>
                <span class="erp-panel-box-sub">悬停或点击「?」可查看引用与删除规则；点击右侧「+ 添加」可录入新词条</span>
              </h2>
            </div>

            <DictionarySection
              noun="付款方式"
              title="付款方式"
              rule-tag="首位默认"
              :first-is-default="true"
              desc="全系统共用的付款方式；拖动可调整各处显示顺序，已产生往来记录或期初余额的不能删除，不再使用可以停用"
              icon="payment"
              placeholder="新增付款方式..."
              unused-text="暂无往来记录，可以删除"
              delete-effect="删除后新记录不能再选择它。"
              :keep-open-after-add="false"
              :api="paymentMethodApi"
              :hints="[
                '这里的先后顺序会同步到每日流水、进货记录和地址账本里的付款方式选项，排在第一位的是新记录的默认付款方式。',
                '带锁的付款方式已被每日流水、定金、欠款流水或进货付款引用（或已记过期初余额），删除会让这些记录失去对应账户，因此不允许删除。',
                '不再使用的可以停用：新记录里不再出现，已有记录照旧显示原来的名字，随时可以重新启用。账上还有余额的要先在每日流水里转到别的账户再停用。',
                '抹零、优惠、折让不是付款方式，不要在这里新建；地址账本里请用「记减免」登记。',
              ]"
            />

            <DictionarySection
              noun="费用名称"
              title="销售单据费用"
              rule-tag="销售/退货"
              desc="销售出库单、退货单上可添加的费用（运费、搬运费等）；拖动可调整下拉里的顺序，已被单据用过的不能删除"
              icon="money"
              placeholder="如 运费、搬运费..."
              delete-effect="删除后开单时不能再选择它。"
              :keep-open-after-add="false"
              :api="feeNameApi"
              :hints="['费用金额可正可负，按单据方向计入金额合计：出库单上正数是向客户多收、负数是优惠；退货单上正数是多退给客户、负数是从退款里扣。']"
            />

            <DictionarySection
              noun="费用名称"
              title="采购整单费用"
              rule-tag="采购分摊"
              desc="采购单上整单收取的费用（送货费、卸车费等）；拖动可调整下拉里的顺序，已被采购单用过的不能删除"
              icon="money"
              placeholder="如 送货费、卸车费..."
              delete-effect="删除后开采购单时不能再选择它。"
              :keep-open-after-add="false"
              :api="purchaseFeeNameApi"
              :hints="['金额可正可负：正数计入应付，负数是抹零或优惠。按编号收的上车费不在这里，填在采购单明细里。']"
            />

            <DictionarySection
              noun="库位"
              title="库位管理"
              rule-tag="内置 TMP"
              desc="入库审核时选择货放在哪个库位；拖动可调整下拉里的顺序，已被入库单或批次用过的不能删除"
              icon="box"
              placeholder="如 A-01、二楼东..."
              delete-effect="删除后入库时不能再选择它。"
              :keep-open-after-add="false"
              :api="storageLocationApi"
              :auto-sort="storageLocationSort"
              :hints="['入库时库位选填；不选则沿用这批货现在的库位。入库后库存台账会显示每个批次放在哪。']"
            />
          </section>

          <InventorySettingsPanel />
        </div>

        <!-- Panel 2: 对账与历史规则 -->
        <div v-else-if="activePanel === 'rules' && isAdmin" class="s1-panel">
          <div class="s1-panel-header">
            <div>
              <h1 class="s1-panel-title">对账与历史规则</h1>
              <p class="s1-panel-desc">集中管理地址账本复核起止日、单笔减免审核阈值及 lk361 历史销售过渡期边界。</p>
            </div>
          </div>

          <DebtReviewSection />
          <DebtWriteOffSection />
          <Lk361SalesSection />
        </div>

        <!-- Panel 3: 单据打印排版 -->
        <div v-else-if="activePanel === 'print'" class="s1-panel s1-panel--print">
          <div class="s1-panel-header">
            <div>
              <h1 class="s1-panel-title">单据打印排版</h1>
              <p class="s1-panel-desc">可视化调整四联针式打印与 A4/A5 销售发货单版面字段。</p>
            </div>
          </div>

          <div class="settings-content--print">
            <DotMatrixLayoutEditor />
          </div>
        </div>

        <!-- Panel 4: 本机连接与安全 -->
        <div v-else-if="activePanel === 'system'" class="s1-panel">
          <div class="s1-panel-header">
            <div>
              <h1 class="s1-panel-title">本机连接与安全</h1>
              <p class="s1-panel-desc">配置客户端运行模式（本机服务端 / 局域网远程客户端）、软件安装包更新与管理员安全码。</p>
            </div>
          </div>

          <RemoteConnectionSection />
          <ClientUpdateSection />
          <SecurityCodeSection v-if="isAdmin" />
        </div>

        <!-- Panel 5: AI 接口配置 -->
        <div v-else-if="activePanel === 'ai' && isAdmin" class="s1-panel">
          <div class="s1-panel-header">
            <div>
              <h1 class="s1-panel-title">AI 接口配置</h1>
              <p class="s1-panel-desc">用于数据分析看板的经营简报与问数据，支持一键切换主流大模型预设。</p>
            </div>
          </div>

          <AiSettingsSection />
        </div>

        <!-- Panel 6: 数据库备份与维护 -->
        <div v-else-if="activePanel === 'db' && isAdmin" class="s1-panel">
          <div class="s1-panel-header">
            <div>
              <h1 class="s1-panel-title">数据库备份与维护</h1>
              <p class="s1-panel-desc">管理本地 SQLite 压缩快照备份、自动留存份数与高危数据库重建。</p>
            </div>
          </div>

          <DatabaseBackupSection />
          <DatabaseMaintenanceSection />
        </div>

        <!-- Panel 7: 升级数据核对 -->
        <div v-else-if="activePanel === 'reconcile' && isAdmin" class="s1-panel">
          <div class="s1-panel-header">
            <div>
              <h1 class="s1-panel-title">升级数据核对</h1>
              <p class="s1-panel-desc">自动留存升级前后的欠款总额、销售额、各账户余额与库存金额快照，新版本启动即自动比对，避免升级引入静默账目偏差。</p>
            </div>
            <span class="s1-status-badge">退出与备份前自动快照 · 升级后自动核对</span>
          </div>

          <UpgradeReconcileSection @status-change="hasUnackedUpgradeDiff = $event.hasUnackedDiff" />
        </div>
      </main>
    </div>
  </div>
</template>

<style scoped src="../components/settings/settings-section.css"></style>
<style scoped>
.settings-page {
  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--fui-page-bg);
  overflow: hidden;
  font-family: var(--fui-font-base);
}

.scheme1-layout {
  flex: 1;
  display: flex;
  min-height: 0;
  overflow: hidden;
}

/* ── 左侧二级导航栏 (220px) ─────────────────────────────────────────── */

.s1-sidebar {
  width: 220px;
  background: var(--fui-neutral-bg-1);
  border-right: 1px solid var(--fui-stroke-2);
  display: flex;
  flex-direction: column;
  padding: 16px 10px;
  gap: 16px;
  flex-shrink: 0;
  overflow-y: auto;
}

.s1-sidebar-header {
  padding: 0 8px 10px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
}

.s1-sidebar-title {
  font-size: var(--fui-fs-md);
  font-weight: 600;
  color: var(--fui-text-1);
}

.s1-sidebar-sub {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  margin-top: 2px;
}

.s1-nav-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.s1-nav-group-label {
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  color: var(--fui-text-3);
  padding: 0 8px 4px;
}

.s1-nav-item {
  appearance: none;
  border: none;
  background: transparent;
  width: 100%;
  text-align: left;
  padding: 8px 10px;
  border-radius: var(--fui-radius-md);
  font-family: inherit;
  font-size: var(--fui-fs-base);
  color: var(--fui-text-2);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.s1-nav-item:hover {
  background: var(--fui-neutral-bg-2);
  color: var(--fui-text-1);
}

.s1-nav-item.active {
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
  font-weight: 600;
}

.s1-nav-item-main {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.s1-nav-count {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.s1-nav-item.active .s1-nav-count {
  color: var(--fui-brand);
}

.s1-nav-count.is-danger {
  padding: 2px 6px;
  border-radius: var(--fui-radius-full);
  background: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
  font-weight: 600;
}

/* ── 右侧直展设置画布 ───────────────────────────────────────────────── */

.s1-main {
  flex: 1;
  overflow-y: auto;
  padding: 20px 24px 32px;
  min-width: 0;
}

.s1-panel {
  display: flex;
  flex-direction: column;
  gap: 16px;
  max-width: 1040px;
}

.s1-panel--print {
  max-width: 1600px;
}

.s1-panel-header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--fui-stroke-2);
  flex-wrap: wrap;
}

.s1-panel-title {
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-text-1);
  margin: 0;
}

.s1-panel-desc {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  margin: 2px 0 0;
}

.s1-status-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fui-fs-sm);
  padding: 2px 8px;
  border-radius: var(--fui-radius-full);
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
  font-weight: 500;
}

.s1-status-badge::before {
  content: "";
  width: 6px;
  height: 6px;
  border-radius: var(--fui-radius-full);
  background: var(--fui-brand);
}

/* 单据打印：左边排版画布要宽，右边属性卡片定宽 360px */
.settings-content--print {
  display: grid;
  gap: 16px;
  grid-template-columns: minmax(0, 1fr) 360px;
  align-items: start;
}
</style>
