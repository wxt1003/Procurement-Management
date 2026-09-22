<script setup lang="ts">
/**
 * 进销存参数：负库存策略 + 销售价位维护。
 *
 * 两件事放一起，是因为它们都只在这一个地方能改，而且都会立刻影响开单：
 *
 * · **负库存策略是全局的**，针对所有编号，不是针对某个客户。设成「严格禁止」
 *   后，任何让结存变负的出库都会被后端拒绝——包括别人开的单。
 * · **价位是行数据**，加一档只是插一行，不动表结构。被商品或客户引用的档位
 *   不能删，只能停用：删掉会留下悬空引用，而取价会静默落回成交价链，
 *   谁也不会发现价位没了。
 */
import { onMounted, ref } from 'vue'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import { getStockNegativePolicy, setStockNegativePolicy } from '../../services/stockService'
import {
  createPriceTier,
  deletePriceTier,
  getPriceTiers,
  updatePriceTier,
} from '../../services/pricingService'
import { useAppToast } from '../../composables/useAppToast'
import { useConfirmDialog } from '../../composables/useConfirmDialog'
import type { PriceTier, StockNegativePolicy } from '../../types'

const appToast = useAppToast()
const { confirmDanger } = useConfirmDialog()

// ── 负库存策略 ────────────────────────────────────────────────
const policy = ref<StockNegativePolicy>('WARN')
const policySaving = ref(false)

const POLICY_OPTIONS: Array<{
  value: StockNegativePolicy
  label: string
  desc: string
  icon: string
}> = [
  {
    value: 'FORBID',
    label: '严格禁止',
    desc: '任何让结存变负的出库都会被拒绝。账实相符要求高、库存录入及时的情况下用这个',
    icon: 'shield',
  },
  {
    value: 'WARN',
    label: '警告放行',
    desc: '允许出库但会在过账后提示哪几行转负。货先发、单后补的实际节奏用这个',
    icon: 'warning',
  },
  {
    value: 'OFF',
    label: '不检查',
    desc: '完全不校验。只在批量补录历史数据时临时用，补完应当改回去',
    icon: 'dismiss-circle',
  },
]

async function loadPolicy() {
  policy.value = await getStockNegativePolicy()
}

async function choosePolicy(value: StockNegativePolicy) {
  if (policySaving.value || policy.value === value) return
  const previous = policy.value
  policySaving.value = true
  try {
    policy.value = await setStockNegativePolicy(value)
    appToast.success('已保存', `负库存策略：${POLICY_OPTIONS.find(o => o.value === value)?.label}`, 2000)
  } catch (err) {
    policy.value = previous
    appToast.error('保存失败', err)
  } finally {
    policySaving.value = false
  }
}

// ── 价位维护 ──────────────────────────────────────────────────
const tiers = ref<PriceTier[]>([])
const tiersLoading = ref(false)
const adding = ref(false)
const newTier = ref({ code: '', label: '' })
const busyCode = ref('')

/** 含停用的都要列出来——停用的还能改回启用，藏起来就没入口了 */
async function loadTiers() {
  tiersLoading.value = true
  try {
    tiers.value = await getPriceTiers(true)
  } finally {
    tiersLoading.value = false
  }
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
        // 被引用时后端会拒绝，并在消息里说清楚该改用停用
        appToast.error('不能删除', err)
      }
    },
  })
}

onMounted(async () => {
  await Promise.all([loadPolicy(), loadTiers()])
})
</script>

<template>
  <!-- ── 负库存策略 ── -->
  <section class="settings-section narrow-card">
    <div class="section-header">
      <div class="section-icon"><FluentIcon name="box" :size="20" /></div>
      <div class="section-info">
        <h2 class="section-title">负库存策略</h2>
        <p class="section-desc">
          全局生效，针对所有编号，不区分客户；销售出库、采购退货等所有减少库存的过账都受它管
        </p>
      </div>
    </div>

    <div class="policy-list">
      <button
        v-for="option in POLICY_OPTIONS"
        :key="option.value"
        type="button"
        class="policy-item"
        :class="{ active: policy === option.value }"
        :disabled="policySaving"
        @click="choosePolicy(option.value)"
      >
        <span class="policy-radio" :class="{ on: policy === option.value }"></span>
        <span class="policy-icon"><FluentIcon :name="option.icon" :size="15" /></span>
        <span class="policy-text">
          <span class="policy-label">{{ option.label }}</span>
          <span class="policy-desc">{{ option.desc }}</span>
        </span>
      </button>
    </div>

    <div class="tier-hint">
      <FluentIcon name="info" :size="14" />
      <span>
        这只是出库时的闸门，不会去修正已经是负数的结存。已经为负的编号可以靠
        入库或盘点单补平——一笔让结存变好的入库任何时候都不会被拦。
      </span>
    </div>
  </section>

  <!-- ── 销售价位 ── -->
  <section class="settings-section narrow-card">
    <div class="section-header">
      <div class="section-icon"><FluentIcon name="tag" :size="20" /></div>
      <div class="section-info">
        <h2 class="section-title">销售价位</h2>
        <p class="section-desc">
          档数不限，加一档只是插一行数据；在商品档案里给各档填售价，在客户档案里给客户指定用哪一档
        </p>
      </div>
    </div>

    <div v-if="tiersLoading" class="tier-loading">
      <FluentIcon name="sync" :size="16" class="spin" />
      <span>正在加载...</span>
    </div>

    <div v-else class="tier-list">
      <div
        v-for="tier in tiers"
        :key="tier.code"
        class="tier-item"
        :class="{ 'is-off': !tier.isActive }"
      >
        <span class="tier-code tnum">{{ tier.code }}</span>
        <input
          class="tier-label"
          :value="tier.label"
          :disabled="busyCode === tier.code"
          @change="renameTier(tier, ($event.target as HTMLInputElement).value)"
        />
        <span class="tier-usage">
          {{ tier.pricedGoodsCount }} 个商品 · {{ tier.customerCount }} 个客户
        </span>
        <span v-if="!tier.isActive" class="tier-off-pill">已停用</span>
        <button
          type="button" class="tier-btn"
          :title="tier.isActive ? '停用后不再参与开单取价，已有数据保持可查' : '重新启用'"
          :disabled="busyCode === tier.code"
          @click="toggleActive(tier)"
        >
          <FluentIcon :name="tier.isActive ? 'eye-off' : 'eye'" :size="13" />
          <span>{{ tier.isActive ? '停用' : '启用' }}</span>
        </button>
        <button
          type="button" class="tier-btn tier-btn--danger"
          :disabled="busyCode === tier.code || tier.pricedGoodsCount > 0 || tier.customerCount > 0"
          :title="tier.pricedGoodsCount > 0 || tier.customerCount > 0
            ? '已被商品或客户引用，不能删除；如需停止使用请改为停用'
            : '删除'"
          @click="askDeleteTier(tier)"
        >
          <FluentIcon name="delete" :size="13" />
        </button>
      </div>

      <div v-if="!adding" class="tier-add" @click="adding = true">
        <FluentIcon name="add" :size="14" />
        <span>添加价位</span>
      </div>
      <div v-else class="tier-add-row">
        <InputText
          v-model="newTier.code"
          placeholder="标识 如 C"
          size="small"
          class="tier-add-code"
          autofocus
          @keyup.enter="doAddTier"
        />
        <InputText
          v-model="newTier.label"
          placeholder="显示名 如 工程价"
          size="small"
          class="tier-add-label"
          @keyup.enter="doAddTier"
        />
        <Button label="添加" size="small" @click="doAddTier" />
        <Button
          text rounded size="small" severity="secondary"
          @click="adding = false; newTier = { code: '', label: '' }"
        >
          <FluentIcon name="dismiss" :size="14" />
        </Button>
      </div>
    </div>

    <div class="tier-hint">
      <FluentIcon name="info" :size="14" />
      <span>
        客户没指定价位时，开单取该客户对该编号的最近成交价；都没有就留空手填。
        指定了价位的客户，他们的成交记录不参与「最近成交价」的计算——
        否则一次手工改价会渗进散客的取价。
      </span>
    </div>
  </section>
</template>

<style scoped>
/* 卡片外壳。
   照抄 SettingsView 的 .settings-section 一族，而不是指望继承——
   scoped 样式只会作用到子组件的根节点，`.section-header` 这些嵌套类
   拿不到父组件的 scope id，不在这里写一份就会整段没样式。 */
.settings-section {
  background: var(--color-canvas-card, #fff);
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-lg, 12px);
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  box-shadow: var(--shadow-card, 0 1px 3px rgba(32, 21, 21, .06));
  transition: box-shadow 0.2s ease, border-color 0.2s ease;
}
.settings-section:hover {
  box-shadow: 0 4px 14px rgba(32, 21, 21, 0.08);
  border-color: var(--color-primary, #ff4f00);
}
.settings-section.narrow-card { max-width: 580px; }

.section-header {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--color-border-subtle, #eae5d9);
}
.section-icon {
  width: 34px;
  height: 34px;
  background: var(--color-primary-soft, #fff3ec);
  border-radius: var(--radius-md, 8px);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  color: var(--color-primary, #ff4f00);
}
.section-info { display: flex; flex-direction: column; gap: 2px; }
.section-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--color-ink, #201515);
  margin: 0;
}
.section-desc {
  font-size: 12px;
  color: var(--color-body-mid, #525252);
  margin: 0;
}

/* 负库存策略 */
.policy-list { display: flex; flex-direction: column; gap: 8px; }
.policy-item {
  display: flex; align-items: flex-start; gap: 10px;
  padding: 10px 12px; width: 100%; text-align: left;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md, 6px);
  background: var(--fui-neutral-bg-1);
  font-family: inherit; cursor: pointer;
  transition: all 0.12s ease;
}
.policy-item:hover:not(:disabled) { background: var(--fui-neutral-hover); }
.policy-item:disabled { opacity: 0.6; cursor: not-allowed; }
.policy-item.active {
  border-color: var(--fui-brand-border);
  background: var(--fui-brand-subtle);
}

.policy-radio {
  flex-shrink: 0; margin-top: 3px;
  width: 14px; height: 14px; border-radius: 50%;
  border: 1.5px solid var(--fui-stroke-1);
  background: var(--fui-neutral-bg-1);
  transition: all 0.12s ease;
}
.policy-radio.on {
  border-color: var(--fui-brand);
  border-width: 4px;
}
.policy-icon { flex-shrink: 0; margin-top: 1px; color: var(--fui-text-3); }
.policy-item.active .policy-icon { color: var(--fui-brand); }
.policy-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.policy-label { font-size: 13px; font-weight: 600; color: var(--fui-text-1); }
.policy-item.active .policy-label { color: var(--fui-brand); }
.policy-desc { font-size: 11.5px; line-height: 1.6; color: var(--fui-text-3); }

/* 价位 */
.tier-loading {
  display: flex; align-items: center; gap: 6px;
  padding: 16px; color: var(--fui-text-3); font-size: 12.5px;
}
.tier-list { display: flex; flex-direction: column; gap: 6px; }
.tier-item {
  display: flex; align-items: center; gap: 8px;
  padding: 6px 10px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md, 6px);
  background: var(--fui-neutral-bg-1);
}
.tier-item.is-off { opacity: 0.66; }

.tier-code {
  flex-shrink: 0; width: 42px;
  display: inline-flex; align-items: center; justify-content: center;
  height: 20px; border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-brand-subtle); color: var(--fui-brand);
  border: 1px solid var(--fui-brand-border);
  font-size: 11px; font-weight: 600;
}
.tier-label {
  flex: 1; min-width: 0; height: 28px; padding: 0 8px;
  border: 1px solid transparent; border-radius: var(--fui-radius-md, 4px);
  background: transparent; color: var(--fui-text-1);
  font-family: inherit; font-size: 13px; outline: none;
  transition: all 0.12s ease;
}
.tier-label:hover:not(:disabled) { background: var(--fui-neutral-bg-2); }
.tier-label:focus { border-color: var(--fui-stroke-focus-1); background: var(--fui-neutral-bg-1); }

.tier-usage { flex-shrink: 0; font-size: 11px; color: var(--fui-text-3); white-space: nowrap; }
.tier-off-pill {
  flex-shrink: 0;
  display: inline-flex; align-items: center; height: 18px; padding: 0 7px;
  border-radius: var(--fui-radius-circular, 9999px);
  background: var(--fui-neutral-bg-3); color: var(--fui-text-3);
  border: 1px solid var(--fui-stroke-2);
  font-size: 10.5px; font-weight: 600;
}

.tier-btn {
  display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0;
  height: 24px; padding: 0 8px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-2);
  font-family: inherit; font-size: 11px; cursor: pointer;
  transition: all 0.12s ease;
}
.tier-btn:hover:not(:disabled) { background: var(--fui-neutral-hover); color: var(--fui-brand); }
.tier-btn:disabled { opacity: 0.4; cursor: not-allowed; }
.tier-btn--danger:hover:not(:disabled) { color: var(--fui-danger-fg); border-color: var(--fui-danger-stroke); }

.tier-add {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 7px 10px; width: fit-content;
  border: 1px dashed var(--fui-stroke-1);
  border-radius: var(--fui-radius-md, 6px);
  color: var(--fui-text-3); font-size: 12.5px; cursor: pointer;
  transition: all 0.12s ease;
}
.tier-add:hover { color: var(--fui-brand); border-color: var(--fui-brand-border); background: var(--fui-brand-subtle); }
.tier-add-row { display: flex; align-items: center; gap: 6px; }
.tier-add-code { width: 90px; }
.tier-add-label { width: 160px; }

.tier-hint {
  display: flex; align-items: flex-start; gap: 7px;
  margin-top: 12px; padding: 9px 11px;
  border-radius: var(--fui-radius-md, 6px);
  background: var(--fui-neutral-bg-2);
  color: var(--fui-text-3); font-size: 11.5px; line-height: 1.7;
}
.tier-hint :deep(svg) { flex-shrink: 0; margin-top: 2px; }

.tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
</style>
