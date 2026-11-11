<script setup lang="ts">
/**
 * 进销存参数：销售价位维护（Scheme 1 直展表格面板）。
 * - 新增价位的输入框默认隐藏，点击「+ 新增价位」后再展开。
 */
import { onMounted, ref } from 'vue'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import {
  createPriceTier,
  deletePriceTier,
  getPriceTiers,
  updatePriceTier,
} from '../../services/pricingService'
import { useAppToast } from '../../composables/useAppToast'
import { useConfirmDialog } from '../../composables/useConfirmDialog'
import type { PriceTier } from '../../types'

const appToast = useAppToast()
const { confirmDanger } = useConfirmDialog()

const tiers = ref<PriceTier[]>([])
const tiersLoading = ref(false)
const adding = ref(false)
const newTier = ref({ code: '', label: '' })
const busyCode = ref('')
const showRuleHint = ref(false)

/** 含停用的都要列出来——停用的还能改回启用，藏起来就没入口了 */
async function loadTiers() {
  tiersLoading.value = true
  try {
    tiers.value = await getPriceTiers(true)
  } finally {
    tiersLoading.value = false
  }
}

function cancelAddTier() {
  adding.value = false
  newTier.value = { code: '', label: '' }
}

async function doAddTier() {
  const code = newTier.value.code.trim().toUpperCase()
  const label = newTier.value.label.trim()
  if (!code || !label) {
    appToast.warn('请填写标识和名称', '标识用于内部标记，名称是界面上显示的文字', 2500)
    return
  }
  try {
    await createPriceTier({ code, label })
    appToast.success('已新增价位', `${label}（${code}）`, 2000)
    adding.value = false
    newTier.value = { code: '', label: '' }
    await loadTiers()
  } catch (err) {
    appToast.error('新增失败', err)
  }
}

async function renameTier(tier: PriceTier, label: string) {
  const clean = label.trim()
  if (!clean || clean === tier.label) return
  busyCode.value = tier.code
  try {
    await updatePriceTier(tier.code, { label: clean })
    await loadTiers()
  } catch (err) {
    appToast.error('改名失败', err)
    await loadTiers()
  } finally {
    busyCode.value = ''
  }
}

async function toggleActive(tier: PriceTier) {
  busyCode.value = tier.code
  try {
    await updatePriceTier(tier.code, { isActive: !tier.isActive })
    appToast.info(
      tier.isActive ? '已停用' : '已启用',
      tier.isActive ? `${tier.label} 不再参与开单取价，已有数据保持可查` : tier.label,
      2500,
    )
    await loadTiers()
  } catch (err) {
    appToast.error('操作失败', err)
  } finally {
    busyCode.value = ''
  }
}

function askDeleteTier(tier: PriceTier) {
  confirmDanger({
    header: '删除价位',
    message: `确认删除价位「${tier.label}」？删除后该档的历史售价一并消失。`,
    onAccept: async () => {
      try {
        await deletePriceTier(tier.code)
        appToast.info('已删除', tier.label, 2000)
        await loadTiers()
      } catch (err) {
        appToast.error('不能删除', err)
      }
    },
  })
}

onMounted(async () => {
  await loadTiers()
})
</script>

<template>
  <section class="erp-panel-box">
    <div class="erp-panel-box-head">
      <div class="erp-panel-box-title">
        <span>销售价位档位 (Price Tiers)</span>
        <span class="erp-panel-box-sub">定义商品可维护的多套销售价格档位，客户可绑定默认价位</span>
        <button
          type="button"
          class="tier-rule-tip"
          :class="{ 'is-open': showRuleHint }"
          title="客户没指定价位时，开单取该客户对该编号的最近成交价；指定了价位的客户，其成交记录不参与散客最近成交价计算。"
          @click="showRuleHint = !showRuleHint"
        >
          ? 取价规则
        </button>
      </div>

      <!-- 默认仅显示新增按钮，点击后才展开输入框 -->
      <Button
        v-if="!adding"
        size="small"
        severity="secondary"
        outlined
        @click="adding = true"
      >
        <FluentIcon name="add" :size="12" />
        <span>新增价位</span>
      </Button>
      <div v-else class="tier-inline-add">
        <InputText
          v-model="newTier.code"
          placeholder="编码 (如 C)"
          size="small"
          class="tier-add-code"
          autofocus
          @keyup.enter="doAddTier"
          @keyup.esc="cancelAddTier"
        />
        <InputText
          v-model="newTier.label"
          placeholder="档位名称 (如 工程价)"
          size="small"
          class="tier-add-label"
          @keyup.enter="doAddTier"
          @keyup.esc="cancelAddTier"
        />
        <Button label="确定" size="small" @click="doAddTier" />
        <Button
          text
          rounded
          size="small"
          severity="secondary"
          title="取消"
          @click="cancelAddTier"
        >
          <FluentIcon name="dismiss" :size="14" />
        </Button>
      </div>
    </div>

    <div v-if="showRuleHint" class="tier-hint">
      <FluentIcon name="info" :size="14" />
      <span>
        客户没指定价位时，开单取该客户对该编号的最近成交价；都没有就留空手填。
        指定了价位的客户，他们的成交记录不参与「最近成交价」的计算——否则一次手工改价会渗进散客的取价。
      </span>
    </div>

    <div v-if="tiersLoading" class="tier-loading">
      <FluentIcon name="sync" :size="16" class="spin" />
      <span>正在加载...</span>
    </div>

    <table v-else class="erp-mini-table">
      <thead>
        <tr>
          <th class="col-code">价位编码</th>
          <th>显示名称（点击可直接改名）</th>
          <th class="col-usage">引用统计</th>
          <th class="col-status">状态</th>
          <th class="col-actions">操作</th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="tier in tiers"
          :key="tier.code"
          :class="{ 'is-off': !tier.isActive }"
        >
          <td>
            <span class="code-badge tnum">{{ tier.code }}</span>
          </td>
          <td>
            <input
              class="tier-label"
              :value="tier.label"
              :disabled="busyCode === tier.code"
              @change="renameTier(tier, ($event.target as HTMLInputElement).value)"
            />
          </td>
          <td class="tnum tier-usage">
            {{ tier.pricedGoodsCount }} 个商品 · {{ tier.customerCount }} 个客户
          </td>
          <td>
            <span class="status-dot-badge" :class="tier.isActive ? 'ok' : 'neutral'">
              {{ tier.isActive ? '启用中' : '已停用' }}
            </span>
          </td>
          <td class="col-actions">
            <div class="tier-row-actions">
              <button
                type="button"
                class="tier-btn"
                :title="tier.isActive ? '停用后不再参与开单取价，已有数据保持可查' : '重新启用'"
                :disabled="busyCode === tier.code"
                @click="toggleActive(tier)"
              >
                <FluentIcon :name="tier.isActive ? 'eye-off' : 'eye'" :size="12" />
                <span>{{ tier.isActive ? '停用' : '启用' }}</span>
              </button>
              <button
                type="button"
                class="tier-btn tier-btn--danger"
                :disabled="busyCode === tier.code || tier.pricedGoodsCount > 0 || tier.customerCount > 0"
                :title="tier.pricedGoodsCount > 0 || tier.customerCount > 0
                  ? '已被商品或客户引用，不能删除；如需停止使用请改为停用'
                  : '删除'"
                @click="askDeleteTier(tier)"
              >
                <FluentIcon name="delete" :size="12" />
              </button>
            </div>
          </td>
        </tr>
      </tbody>
    </table>
  </section>
</template>

<style scoped src="../settings/settings-section.css"></style>
<style scoped>
.tier-rule-tip {
  appearance: none;
  background: transparent;
  border: none;
  border-bottom: 1px dashed var(--fui-stroke-1);
  padding: 0 2px;
  font-family: inherit;
  font-size: var(--fui-fs-xs);
  font-weight: 400;
  color: var(--fui-text-3);
  cursor: pointer;
}

.tier-rule-tip:hover,
.tier-rule-tip.is-open {
  color: var(--fui-brand);
  border-bottom-color: var(--fui-brand);
}

.tier-inline-add {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.tier-add-code {
  width: 96px;
}

.tier-add-label {
  width: 140px;
}

.tier-hint {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px 16px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  background: var(--fui-neutral-bg-2);
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
  line-height: 1.6;
}

.tier-loading {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 16px;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
}

.erp-mini-table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--fui-fs-sm);
}

.erp-mini-table th {
  text-align: left;
  font-weight: 600;
  color: var(--fui-text-2);
  padding: 8px 16px;
  background: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-2);
}

.erp-mini-table td {
  padding: 6px 16px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  color: var(--fui-text-1);
  vertical-align: middle;
}

.erp-mini-table tr:last-child td {
  border-bottom: none;
}

.erp-mini-table tr.is-off {
  opacity: 0.65;
}

.col-code {
  width: 120px;
}

.col-usage {
  width: 180px;
}

.col-status {
  width: 110px;
}

.col-actions {
  width: 140px;
  text-align: right;
}

.code-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 2px 6px;
  border-radius: var(--fui-radius-sm);
  background: var(--fui-neutral-bg-2);
  border: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-2);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
}

.tier-label {
  width: 100%;
  max-width: 240px;
  height: 28px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-1);
  font-family: inherit;
  font-size: var(--fui-fs-base);
  font-weight: 500;
  outline: none;
  transition: all 0.12s ease;
}

.tier-label:hover:not(:disabled) {
  background: var(--fui-neutral-bg-2);
  border-color: var(--fui-stroke-2);
}

.tier-label:focus {
  border-color: var(--fui-stroke-focus-1);
  background: var(--fui-neutral-bg-1);
}

.tier-usage {
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
  white-space: nowrap;
}

.tier-row-actions {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
}

.tier-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-2);
  font-family: inherit;
  font-size: var(--fui-fs-xs);
  cursor: pointer;
  transition: all 0.12s ease;
}

.tier-btn:hover:not(:disabled) {
  background: var(--fui-neutral-hover);
  color: var(--fui-brand);
}

.tier-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.tier-btn--danger:hover:not(:disabled) {
  color: var(--fui-danger-fg);
  border-color: var(--fui-danger-stroke);
}
</style>
