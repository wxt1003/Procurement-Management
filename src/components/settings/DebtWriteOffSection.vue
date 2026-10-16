<script setup lang="ts">
/**
 * 地址账本「减免」的审核金额。只给系统管理员（父组件控制显示，后端同样拦截）。
 *
 * 减免（抹零 / 优惠 / 折让）没有资金进账却让欠款变少：单笔超过这个金额的，要有「复核地址账本」
 * 权限的人在地址账本页放行；不超过的视为抹个尾数，不打扰人。0 = 每笔都要复核。
 * 减免原因是固定选项，这里只展示，不开放增删 —— 原因要能拿来统计，随手加会越加越乱。
 */
import { onMounted, ref } from 'vue'
import { useToast } from 'primevue/usetoast'
import Button from 'primevue/button'
import InputNumber from 'primevue/inputnumber'
import { getDebtWriteOffSettings, setDebtWriteOffThreshold } from '../../services/debtService'
import { errMsg } from '../../utils/errors'
import { useSectionCollapse } from './useSectionCollapse'

const { sectionOpen, toggleSection } = useSectionCollapse()
const toast = useToast()
const threshold = ref<number | null>(null)
const reasons = ref<string[]>([])
const saving = ref(false)

async function load() {
  try {
    const settings = await getDebtWriteOffSettings()
    threshold.value = settings.reviewThreshold
    reasons.value = settings.reasons
  } catch (error) {
    toast.add({ severity: 'error', summary: '减免设置加载失败', detail: errMsg(error), life: 3500 })
  }
}

async function save() {
  if (threshold.value == null || saving.value) return
  saving.value = true
  try {
    const settings = await setDebtWriteOffThreshold(threshold.value)
    threshold.value = settings.reviewThreshold
    toast.add({ severity: 'success', summary: '已保存', detail: `单笔减免超过 ¥${settings.reviewThreshold.toLocaleString()} 要复核`, life: 3000 })
  } catch (error) {
    toast.add({ severity: 'error', summary: '保存失败', detail: errMsg(error), life: 3500 })
  } finally {
    saving.value = false
  }
}

onMounted(load)
</script>

<template>
  <section class="settings-section" :class="{ 'is-collapsed': !sectionOpen }">
    <div class="section-header section-header--toggle" role="button" tabindex="0" :aria-expanded="sectionOpen" @click="toggleSection" @keydown.enter.prevent="toggleSection" @keydown.space.prevent="toggleSection">
      <div class="section-icon"><FluentIcon name="tag" :size="20" /></div>
      <div class="section-info">
        <h2 class="section-title">地址账本减免</h2>
        <p class="section-desc">抹零、优惠、折让在地址账本里记成「减免」，不算收款、不进每日流水；单笔超过审核金额的要管理员复核</p>
      </div>
      <FluentIcon :name="sectionOpen ? 'chevron-down' : 'chevron-right'" :size="16" class="section-chevron" />
    </div>
    <!-- display: contents：展开时版面和没有这层一样；收起时 v-show 整块藏掉 -->
    <div v-show="sectionOpen" class="section-body">

      <form class="settings-body" @submit.prevent="save">
        <div class="field">
          <label class="field-label" for="debt-write-off-threshold">审核金额（元）</label>
          <InputNumber
            v-model="threshold"
            input-id="debt-write-off-threshold"
            :min="0"
            :max-fraction-digits="2"
            :use-grouping="false"
            size="small"
            class="dwo-amount"
          />
          <small class="dwo-hint">
            单笔减免超过这个金额，要有「复核地址账本」权限的人在地址账本页复核后放行；不超过的直接生效。填 0 表示每笔都要复核。
          </small>
        </div>
        <div class="field">
          <span class="field-label">减免原因（固定选项）</span>
          <div class="dwo-reasons">
            <span v-for="reason in reasons" :key="reason" class="dwo-reason">{{ reason }}</span>
          </div>
          <small class="dwo-hint">记减免时从这几个里选；选「其他」必须在备注里写明。</small>
        </div>
        <div class="dwo-actions">
          <Button type="submit" size="small" :loading="saving" :disabled="threshold == null">
            <FluentIcon name="checkmark" :size="14" />
            <span>保存</span>
          </Button>
        </div>
      </form>
    </div>
  </section>
</template>

<style scoped src="./settings-section.css"></style>
<style scoped>
.dwo-amount { width: 200px; }

.dwo-hint {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  line-height: 1.6;
}

.dwo-reasons {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.dwo-reason {
  display: inline-flex;
  align-items: center;
  height: 24px;
  padding: 0 10px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-full);
  background: var(--fui-neutral-bg-2);
  color: var(--fui-text-2);
  font-size: var(--fui-fs-sm);
}

.dwo-actions {
  display: flex;
  justify-content: flex-end;
  margin-top: auto;
  padding-top: 10px;
  border-top: 1px solid var(--fui-stroke-2);
}
</style>
