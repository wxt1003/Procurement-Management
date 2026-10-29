<script setup lang="ts">
/**
 * 系统设置：三个标签页，每个区块一个组件（src/components/settings/）。
 * 以前 2100 多行全写在这一个文件里，三个名称字典（付款方式、库位、单据费用名称）
 * 各抄了一遍模板和逻辑；现在共用 DictionarySection。
 */
import { ref } from 'vue'
import {
  getAllPaymentMethods, addPaymentMethod, deletePaymentMethod, getPaymentMethodUsage, reorderPaymentMethods, setPaymentMethodActive,
  getStorageLocations, addStorageLocation, deleteStorageLocation, reorderStorageLocations, getStorageLocationUsage,
  getSalesFeeNames, addSalesFeeName, deleteSalesFeeName, reorderSalesFeeNames, getSalesFeeNameUsage,
  getPurchaseFeeNames, addPurchaseFeeName, deletePurchaseFeeName, reorderPurchaseFeeNames, getPurchaseFeeNameUsage,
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
import { sortStorageLocations } from '../domain/storageLocationOrder'

const activeTab = ref<'general' | 'fields' | 'print' | 'database'>('general')
/* 系统安全码、数据库备份 / 重建只给系统管理员（后端同样拦截）。
   远程连接是每台电脑自己的设置，版本升级只在主机显示，字典是日常维护，这些所有人都能用 */
const isAdmin = isSystemAdmin()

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
        type="button"
        class="tab-btn"
        :class="{ active: activeTab === 'print' }"
        @click="activeTab = 'print'"
      >
        <FluentIcon name="print" :size="16" />
        <span>单据打印</span>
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
      <!-- 只在主机上显示（组件自己判断）；不限管理员，主机上登录的往往是普通账号 -->
      <ClientUpdateSection />
      <SecurityCodeSection v-if="isAdmin" />
      <DebtReviewSection v-if="isAdmin" />
      <Lk361SalesSection v-if="isAdmin" />
      <AiSettingsSection v-if="isAdmin" />
    </div>

    <!-- Tab 2: 系统字段管理 -->
    <div v-else-if="activeTab === 'fields'" class="settings-content">
      <DictionarySection
        noun="付款方式"
        title="付款方式管理"
        desc="全系统共用的付款方式；拖动可调整各处显示顺序，已产生往来记录或期初余额的不能删除，不再使用可以停用"
        icon="payment"
        placeholder="输入新付款方式"
        unused-text="暂无往来记录，可以删除"
        delete-effect="删除后新记录不能再选择它。"
        :keep-open-after-add="false"
        :api="paymentMethodApi"
        :hints="[
          '这里的先后顺序会同步到每日流水、进货记录和地址账本里的付款方式选项，排在第一位的是新记录的默认付款方式。',
          '带锁的付款方式已被每日流水、定金、欠款流水或进货付款引用（或已记过期初余额）， 删除会让这些记录失去对应账户，因此不允许删除。',
          '不再使用的可以停用：新记录里不再出现，已有记录照旧显示原来的名字，随时可以重新启用。账上还有余额的要先在每日流水里转到别的账户再停用。',
          '抹零、优惠、折让不是付款方式，不要在这里新建；地址账本里请用「记减免」登记。',
        ]"
      />

      <!-- 地址账本减免的审核金额：只给管理员 -->
      <DebtWriteOffSection v-if="isAdmin" />

      <!-- 库位：入库审核时给每行选 -->
      <DictionarySection
        noun="库位"
        title="库位管理"
        desc="入库审核时选择货放在哪个库位；拖动可调整下拉里的顺序，已被入库单或批次用过的不能删除"
        icon="box"
        placeholder="如 A-01、二楼东"
        delete-effect="删除后入库时不能再选择它。"
        :api="storageLocationApi"
        :auto-sort="storageLocationSort"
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

      <!-- 采购单费用名称：采购单「整单费用」从这里选，和销售的单据费用分开 -->
      <DictionarySection
        noun="费用名称"
        title="采购单费用名称"
        desc="采购单上整单收取的费用（送货费、卸车费等）；拖动可调整下拉里的顺序，已被采购单用过的不能删除"
        icon="money"
        placeholder="如 送货费、卸车费、抹零"
        delete-effect="删除后开采购单时不能再选择它。"
        :api="purchaseFeeNameApi"
        :hints="['金额可正可负：正数计入应付，负数是抹零或优惠。按编号收的上车费不在这里，填在采购单明细里。']"
      />

      <!-- 进销存参数：销售价位（负库存策略在 库存管理 › 库存预警 › 预警规则） -->
      <InventorySettingsPanel />
    </div>

    <!-- Tab 3: 单据打印：左边四联针式排版，右边设置卡片（字段 / 选中字段 / 单据打印 A4、A5 三个页签） -->
    <div v-else-if="activeTab === 'print'" class="settings-content settings-content--print">
      <DotMatrixLayoutEditor />
    </div>

    <!-- Tab 4: 数据库管理 -->
    <div v-else-if="activeTab === 'database' && isAdmin" class="settings-content">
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
  background: var(--fui-page-bg);
  overflow-y: auto;
  font-family: var(--fui-font-base);
}

/* Tabs Bar */

.settings-tabs-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 24px;
  background: var(--fui-neutral-bg-1);
  /* 底线用内阴影画在背景层，选中页签的 2px 下划线直接盖在上面，不用负边距 */
  box-shadow: inset 0 -1px 0 var(--fui-stroke-2);
  flex-shrink: 0;
}

.tab-btn {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 12px 16px;
  border: none;
  background: transparent;
  border-bottom: 2px solid transparent;
  font-family: var(--fui-font-base);
  font-size: var(--fui-fs-md);
  font-weight: 600;
  color: var(--fui-text-3);
  cursor: pointer;
  transition: all 0.18s ease;
}

.tab-btn i {
  font-size: var(--fui-fs-lg);
  color: var(--fui-text-3);
  transition: color 0.18s ease;
}

.tab-btn:hover {
  color: var(--fui-text-1);
}

.tab-btn:hover i {
  color: var(--fui-text-2);
}

.tab-btn.active {
  color: var(--fui-brand);
  border-bottom-color: var(--fui-brand);
  font-weight: 600;
}

.tab-btn.active i {
  color: var(--fui-brand);
}

.settings-content {
  width: 100%;
  max-width: 1120px;
  padding: 20px 24px 32px;
  box-sizing: border-box;
}

/*
 * 版面（2026-10-14 重排）：两列瀑布流，卡片按各自内容高度从上往下排。
 * 以前用 auto-fit 网格：一个页签只有一张卡片时它会撑满整行（看着像样式失效），
 * 同一行又被拉成等高，矮的卡片下面空一大截。现在每张卡片永远只占一列宽、高度跟内容走；
 * 窗口窄到放不下两列（每列至少 400px）时自动变成一列。
 * 需要整行宽的卡片（如 AI 接口带调用记录表）在自己组件里写 column-span: all。
 */
.settings-content:not(.settings-content--print) {
  columns: 2 400px;
  column-gap: 16px;
}

.settings-content:not(.settings-content--print) > * {
  break-inside: avoid;
  margin-bottom: 16px;
}

/* 单据打印：左边排版画布要宽（7 pt 的字放大了才看得清），右边设置卡片定宽；这一页放宽到 1600 */
.settings-content--print {
  max-width: 1600px;
  display: grid;
  gap: 16px;
  grid-template-columns: minmax(0, 1fr) 360px;
  align-items: start;
}

</style>
