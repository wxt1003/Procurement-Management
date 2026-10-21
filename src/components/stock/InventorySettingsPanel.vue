<script setup lang="ts">
/**
 * 进销存参数：销售价位维护。
 *
 * 负库存策略 2026-10-01 搬到了「库存管理 › 库存预警 › 预警规则」，和负库存提醒放在一起。
 *
 * · **价位是行数据**，加一档只是插一行，不动表结构。被商品或客户引用的档位
 *   不能删，只能停用：删掉会留下悬空引用，而取价会静默落回成交价链，
 *   谁也不会发现价位没了。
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
import { useSectionCollapse } from '../settings/useSectionCollapse'

const { sectionOpen, toggleSection } = useSectionCollapse()
const appToast = useAppToast()
const { confirmDanger } = useConfirmDialog()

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
  await loadTiers()
})
</script>

<template>
  <!-- ── 销售价位 ── -->
  <section class="settings-section" :class="{ 'is-collapsed': !sectionOpen }">
    <div class="section-header section-header--toggle" role="button" tabindex="0" :aria-expanded="sectionOpen" @click="toggleSection" @keydown.enter.prevent="toggleSection" @keydown.space.prevent="toggleSection">
      <div class="section-icon"><FluentIcon name="tag" :size="20" /></div>
      <div class="section-info">
        <h2 class="section-title">销售价位</h2>
        <p class="section-desc">
          档数不限，加一档只是插一行数据；在商品档案里给各档填售价，在客户档案里给客户指定用哪一档
        </p>
      </div>
      <FluentIcon :name="sectionOpen ? 'chevron-down' : 'chevron-right'" :size="16" class="section-chevron" />
    </div>
    <!-- display: contents：展开时版面和没有这层一样；收起时 v-show 整块藏掉 -->
    <div v-show="sectionOpen" class="section-body">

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
    </div>
  </section>
</template>

<style scoped>
/* 卡片外壳（2026-10-14 按 DESIGN.md 统一：无阴影、不做悬停变色、不限宽，同 settings/settings-section.css）。
   照抄 SettingsView 的 .settings-section 一族，而不是指望继承——
   scoped 样式只会作用到子组件的根节点，`.section-header` 这些嵌套类
   拿不到父组件的 scope id，不在这里写一份就会整段没样式。 */
.settings-section {
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  padding: 16px;
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.section-header {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--fui-stroke-2);
}
.section-icon {
  width: 32px;
  height: 32px;
  background: var(--fui-brand-subtle);
  border-radius: var(--fui-radius-md);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  color: var(--fui-brand);
}
.section-info { display: flex; flex-direction: column; gap: 2px; }
.section-title {
  font-size: var(--fui-fs-md);
  font-weight: 600;
  color: var(--fui-text-1);
  margin: 0;
}
.section-desc {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  margin: 0;
}


/* 价位 */
.tier-loading {
  display: flex; align-items: center; gap: 6px;
  padding: 16px; color: var(--fui-text-3); font-size: var(--fui-fs-sm);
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
  font-size: var(--fui-fs-xs); font-weight: 600;
}
.tier-label {
  flex: 1; min-width: 0; height: 28px; padding: 0 8px;
  border: 1px solid transparent; border-radius: var(--fui-radius-md, 4px);
  background: transparent; color: var(--fui-text-1);
  font-family: inherit; font-size: var(--fui-fs-base); outline: none;
  transition: all 0.12s ease;
}
.tier-label:hover:not(:disabled) { background: var(--fui-neutral-bg-2); }
.tier-label:focus { border-color: var(--fui-stroke-focus-1); background: var(--fui-neutral-bg-1); }

.tier-usage { flex-shrink: 0; font-size: var(--fui-fs-xs); color: var(--fui-text-3); white-space: nowrap; }
.tier-off-pill {
  flex-shrink: 0;
  display: inline-flex; align-items: center; height: 18px; padding: 0 8px;
  border-radius: var(--fui-radius-circular, 9999px);
  background: var(--fui-neutral-bg-3); color: var(--fui-text-3);
  border: 1px solid var(--fui-stroke-2);
  font-size: var(--fui-fs-xs); font-weight: 600;
}

.tier-btn {
  display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0;
  height: 24px; padding: 0 8px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-2);
  font-family: inherit; font-size: var(--fui-fs-xs); cursor: pointer;
  transition: all 0.12s ease;
}
.tier-btn:hover:not(:disabled) { background: var(--fui-neutral-hover); color: var(--fui-brand); }
.tier-btn:disabled { opacity: 0.4; cursor: not-allowed; }
.tier-btn--danger:hover:not(:disabled) { color: var(--fui-danger-fg); border-color: var(--fui-danger-stroke); }

.tier-add {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 6px 10px; width: fit-content;
  border: 1px dashed var(--fui-stroke-1);
  border-radius: var(--fui-radius-md, 6px);
  color: var(--fui-text-3); font-size: var(--fui-fs-sm); cursor: pointer;
  transition: all 0.12s ease;
}
.tier-add:hover { color: var(--fui-brand); border-color: var(--fui-brand-border); background: var(--fui-brand-subtle); }
.tier-add-row { display: flex; align-items: center; gap: 6px; }
.tier-add-code { width: 90px; }
.tier-add-label { width: 160px; }

.tier-hint {
  display: flex; align-items: flex-start; gap: 8px;
  margin-top: 12px; padding: 8px 12px;
  border-radius: var(--fui-radius-md, 6px);
  background: var(--fui-neutral-bg-2);
  color: var(--fui-text-3); font-size: var(--fui-fs-sm); line-height: 1.7;
}
.tier-hint :deep(svg) { flex-shrink: 0; margin-top: 2px; }

.tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
/* 折叠（useSectionCollapse）：默认收起，点标题行展开。
 * 收起时只剩标题行，去掉它下面的分隔线和留白；内容层 display: contents，展开时版面不变。 */
.section-header--toggle {
  cursor: pointer;
  user-select: none;
  border-radius: var(--fui-radius-md);
}

.section-header--toggle:focus-visible {
  outline: 1px solid var(--fui-stroke-focus-1);
  outline-offset: 4px;
}

.section-header--toggle:hover .section-title { color: var(--fui-brand); }

.section-chevron {
  flex-shrink: 0;
  margin-left: auto;
  color: var(--fui-text-3);
}

.section-header--toggle:hover .section-chevron { color: var(--fui-text-1); }

.settings-section.is-collapsed .section-header {
  margin-bottom: 0;
  padding-bottom: 0;
  border-bottom: 0;
}

.section-body { display: contents; }

/* 展开即「选中」（2026-10-21）：卡片一多，光看折叠箭头分不清当下开着哪张。
 * 展开的卡片换品牌色边框、左侧加一道色条，图标填满品牌色，标题 / 箭头变蓝，内容淡入。
 * 只认带折叠标题行的卡片（:has），数据库管理等不折叠的卡片不受影响。
 * 左侧色条用 inset 描边画，不是投影，不违反「卡片不加阴影」。 */
.settings-section {
  transition: border-color 0.18s ease, box-shadow 0.18s ease;
}

.settings-section:has(> .section-header--toggle):not(.is-collapsed) {
  border-color: var(--fui-brand);
  box-shadow: inset 3px 0 0 var(--fui-brand);
}

.settings-section:not(.is-collapsed) > .section-header--toggle {
  border-bottom-color: var(--fui-brand-border);
}

.settings-section:not(.is-collapsed) > .section-header--toggle .section-icon {
  background: var(--fui-brand);
  color: var(--fui-on-brand);
}

.settings-section:not(.is-collapsed) > .section-header--toggle .section-icon i {
  color: var(--fui-on-brand);
}

.settings-section:not(.is-collapsed) > .section-header--toggle .section-title,
.settings-section:not(.is-collapsed) > .section-header--toggle .section-chevron {
  color: var(--fui-brand);
}

.section-icon,
.section-title,
.section-chevron {
  transition: background-color 0.18s ease, color 0.18s ease;
}

.settings-section:not(.is-collapsed) > .section-body > * {
  animation: section-open-in 0.2s ease;
}

@keyframes section-open-in {
  from { opacity: 0; transform: translateY(-4px); }
  to { opacity: 1; transform: none; }
}
</style>
