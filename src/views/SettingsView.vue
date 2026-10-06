<script setup lang="ts">
/**
 * 系统设置：三个标签页，每个区块一个组件（src/components/settings/）。
 * 以前 2100 多行全写在这一个文件里，三个名称字典（付款方式、库位、单据费用名称）
 * 各抄了一遍模板和逻辑；现在共用 DictionarySection。
 */
import { ref } from 'vue'
import {
  getPaymentMethods, addPaymentMethod, deletePaymentMethod, getPaymentMethodUsage, reorderPaymentMethods,
  getStorageLocations, addStorageLocation, deleteStorageLocation, reorderStorageLocations, getStorageLocationUsage,
  getSalesFeeNames, addSalesFeeName, deleteSalesFeeName, reorderSalesFeeNames, getSalesFeeNameUsage,
} from '../services/settingsService'
import { isSystemAdmin } from '../services/authSession'
import InventorySettingsPanel from '../components/stock/InventorySettingsPanel.vue'
import DocPrintSettingsPanel from '../components/print/DocPrintSettingsPanel.vue'
import RemoteConnectionSection from '../components/settings/RemoteConnectionSection.vue'
import SecurityCodeSection from '../components/settings/SecurityCodeSection.vue'
import DictionarySection, { type DictionaryApi } from '../components/settings/DictionarySection.vue'
import DatabaseBackupSection from '../components/settings/DatabaseBackupSection.vue'
import DatabaseMaintenanceSection from '../components/settings/DatabaseMaintenanceSection.vue'

const activeTab = ref<'general' | 'fields' | 'database'>('general')
/* 系统安全码、数据库备份 / 重建只给系统管理员（后端同样拦截）。
   远程连接是每台电脑自己的设置，字典是日常维护，所有人都能用 */
const isAdmin = isSystemAdmin()

const paymentMethodApi: DictionaryApi = {
  list: getPaymentMethods,
  usage: getPaymentMethodUsage,
  add: addPaymentMethod,
  remove: deletePaymentMethod,
  reorder: reorderPaymentMethods,
}
const storageLocationApi: DictionaryApi = {
  list: getStorageLocations,
  usage: getStorageLocationUsage,
  add: addStorageLocation,
  remove: deleteStorageLocation,
  reorder: reorderStorageLocations,
}
const feeNameApi: DictionaryApi = {
  list: getSalesFeeNames,
  usage: getSalesFeeNameUsage,
  add: addSalesFeeName,
  remove: deleteSalesFeeName,
  reorder: reorderSalesFeeNames,
}
</script>

<template>
  <div class="settings-page">
    <!-- Tabs Header -->
    <div class="settings-tabs-bar">
      <button
        type="button"
        class="tab-btn"
        :class="{ active: activeTab === 'general' }"
        @click="activeTab = 'general'"
      >
        <FluentIcon name="settings" :size="16" />
        <span>系统配置</span>
      </button>

      <button
        type="button"
        class="tab-btn"
        :class="{ active: activeTab === 'fields' }"
        @click="activeTab = 'fields'"
      >
        <FluentIcon name="checklist" :size="16" />
        <span>系统字段管理</span>
      </button>

      <button
        v-if="isAdmin"
        type="button"
        class="tab-btn"
        :class="{ active: activeTab === 'database' }"
        @click="activeTab = 'database'"
      >
        <FluentIcon name="database" :size="16" />
        <span>数据库管理</span>
      </button>
    </div>

    <!-- Tab 1: 系统设置 -->
    <div v-if="activeTab === 'general'" class="settings-content">
      <RemoteConnectionSection />
      <SecurityCodeSection v-if="isAdmin" />
    </div>

    <!-- Tab 2: 系统字段管理 -->
    <div v-else-if="activeTab === 'fields'" class="settings-content">
      <DictionarySection
        noun="付款方式"
        title="付款方式管理"
        desc="全系统共用的付款方式；拖动可调整各处显示顺序，已产生往来记录或期初余额的不能删除"
        icon="payment"
        placeholder="输入新付款方式"
        unused-text="暂无往来记录，可以删除"
        delete-effect="删除后新记录不能再选择它。"
        :keep-open-after-add="false"
        :api="paymentMethodApi"
        :hints="[
          '这里的先后顺序会同步到每日流水、进货记录和地址账本里的付款方式选项，排在第一位的是新记录的默认付款方式。',
          '带锁的付款方式已被每日流水、定金、欠款流水或进货付款引用（或已记过期初余额）， 删除会让这些记录失去对应账户，因此不允许删除。',
        ]"
      />

      <!-- 库位：入库审核时给每行选 -->
      <DictionarySection
        noun="库位"
        title="库位管理"
        desc="入库审核时选择货放在哪个库位；拖动可调整下拉里的顺序，已被入库单或批次用过的不能删除"
        icon="box"
        placeholder="如 A-01、二楼东"
        delete-effect="删除后入库时不能再选择它。"
        :api="storageLocationApi"
        :hints="['入库时库位选填；不选则沿用这批货现在的库位。入库后库存台账会显示每个批次放在哪。']"
      />

      <!-- 单据费用名称：销售出库单 / 退货单的「单据费用」从这里选 -->
      <DictionarySection
        noun="费用名称"
        title="单据费用名称"
        desc="销售出库单、退货单上可添加的费用（运费、搬运费等）；拖动可调整下拉里的顺序，已被单据用过的不能删除"
        icon="money"
        placeholder="如 运费、搬运费、上楼费"
        delete-effect="删除后开单时不能再选择它。"
        :api="feeNameApi"
        :hints="['费用金额可正可负，按单据方向计入金额合计：出库单上正数是向客户多收、负数是优惠； 退货单上正数是多退给客户、负数是从退款里扣。']"
      />

      <!-- 进销存参数：销售价位（负库存策略在 库存管理 › 库存预警 › 预警规则） -->
      <InventorySettingsPanel />

      <!-- 单据打印：抬头（与报价单共用）、纸张、联数等 -->
      <DocPrintSettingsPanel />
    </div>

    <!-- Tab 3: 数据库管理 -->
    <div v-else-if="activeTab === 'database' && isAdmin" class="settings-content settings-content--natural-height">
      <DatabaseBackupSection />
      <DatabaseMaintenanceSection />
    </div>
  </div>
</template>

<style scoped>
.settings-page {
  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--color-canvas, #f8f6f0);
  overflow-y: auto;
  font-family: var(--font-sans);
}

/* Tabs Bar */

.settings-tabs-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 24px;
  background: var(--color-canvas-card, #ffffff);
  border-bottom: 1px solid var(--color-mute, #d8d3c5);
  flex-shrink: 0;
}

.tab-btn {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 13px 18px;
  border: none;
  background: transparent;
  border-bottom: 2px solid transparent;
  font-family: var(--font-sans);
  font-size: var(--fui-fs-md);
  font-weight: 600;
  color: var(--color-body-mid, #525252);
  cursor: pointer;
  transition: all 0.18s ease;
  margin-bottom: -1px;
}

.tab-btn i {
  font-size: var(--fui-fs-lg);
  color: var(--color-ink-faint, #64748B);
  transition: color 0.18s ease;
}

.tab-btn:hover {
  color: var(--color-ink, #201515);
}

.tab-btn:hover i {
  color: var(--color-body, #383838);
}

.tab-btn.active {
  color: var(--color-primary, #ff4f00);
  border-bottom-color: var(--color-primary, #ff4f00);
  font-weight: 600;
}

.tab-btn.active i {
  color: var(--color-primary, #ff4f00);
}

.settings-content {
  padding: 24px;
  max-width: 1200px;
  width: 100%;
  box-sizing: border-box;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(440px, 1fr));
  gap: 20px;
  align-items: stretch;
}

/*
 * 默认让同一行的卡片等高：系统配置那一屏的两张卡片靠 margin-top:auto 把底部操作条
 * 对齐，等高是前提。数据库这一屏没有底部操作条，两张卡片内容量又差很多，
 * 等高只会让「数据库维护」下半截空着，所以这一屏让卡片各按自身高度排。
 */

.settings-content--natural-height {
  align-items: start;
}

/* ═══════════════════════════════════════════════════
   DARK THEME
   这一屏的配色全部走 variables.css 的 --color-* / --status-* 兼容层，表面色和
   文字色在 .dark 下已有暗色取值（上面几处写死的 #fff 已换成 --color-canvas-card），
   剩下两类得单独收拾。都只在暗色下覆盖，浅色外观一行不动。

   .password-form 一起列出来：三个 Dialog 被 teleport 到 body，跑到 .settings-page
   外面去了，只挂在 .settings-page 上的变量够不着它们。
═══════════════════════════════════════════════════ */

.dark .settings-page {
  /* 1) --color-primary 在暗色下被映射成近白（--primary-bg: #EDEDED，那是全局暗色
        主按钮底色）。标签页下划线、区块图标、卡片与胶囊的 hover 描边都用它，
        在深色面板上会刷出一道道白线。换成站内暗色品牌蓝，取值对齐 fluent-tokens。 */
  --color-primary: var(--fui-brand, #479EF5);
  --color-primary-hover: var(--fui-brand-hover, #62ABF5);
  --color-primary-soft: var(--fui-brand-subtle, #0E2942);

  /* 2) --status-*-text 在 variables.css 的 .dark 里没有重定义，仍是浅色模式的深色
        文字（如 --red-600 #C72525）；而 --status-*-bg 靠 --red-50 等已经被调暗，
        深红字压在深红底上基本看不清（数据库维护卡片、连接测试结果、重建警告）。 */
  --status-danger-text: var(--fui-danger-fg, #F8727E);
  --status-success-text: var(--fui-success-fg, #54B054);
  --status-warning-text: var(--fui-warning-fg, #FCE183);
  --status-info-text: var(--fui-info-fg, #6EB3F7);
}
</style>
