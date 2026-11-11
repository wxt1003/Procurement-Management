<script setup lang="ts">
/**
 * 地址账本「减免」的审核金额（Scheme 1 设置行面板）。只给系统管理员（父组件控制显示，后端同样拦截）。
 *
 * 减免（抹零 / 优惠 / 折让）没有资金进账却让欠款变少：单笔超过这个金额的，要有「复核地址账本」
 * 权限的人在地址账本页放行；不超过的视为抹个尾数，不打扰人。0 = 每笔都要复核。
 */
import { onMounted, ref } from 'vue'
import { useToast } from 'primevue/usetoast'
import Button from 'primevue/button'
import InputNumber from 'primevue/inputnumber'
import { getDebtWriteOffSettings, setDebtWriteOffThreshold } from '../../services/debtService'
import { errMsg } from '../../utils/errors'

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
  <form class="erp-panel-box" @submit.prevent="save">
    <div class="erp-panel-box-head">
      <h2 class="erp-panel-box-title">
        <span>地址账本减免审核规则</span>
        <span class="erp-panel-box-sub">抹零、优惠、折让在账本里记为「减免」，不计入每日流水</span>
      </h2>
      <span class="status-dot-badge neutral">
        固定原因：{{ reasons.length ? reasons.join(' / ') : '抹零 / 优惠 / 折让 / 其他' }}
      </span>
    </div>

    <div class="setting-row">
      <div class="setting-row-info">
        <label class="setting-row-title" for="debt-write-off-threshold">单笔减免审核金额阈值</label>
        <div class="setting-row-desc">
          单笔减免超过该金额时需有「复核地址账本」权限的人员复核放行；不超过的直接生效（填 0 表示每笔均需复核）
        </div>
      </div>
      <div class="setting-row-control">
        <span class="dwo-unit">超过</span>
        <InputNumber
          v-model="threshold"
          input-id="debt-write-off-threshold"
          :min="0"
          :max-fraction-digits="2"
          :use-grouping="false"
          size="small"
          class="dwo-amount"
        />
        <span class="dwo-unit">元需复核</span>
        <Button type="submit" size="small" :loading="saving" :disabled="threshold == null">
          <FluentIcon name="checkmark" :size="14" />
          <span>保存</span>
        </Button>
      </div>
    </div>
  </form>
</template>

<style scoped src="./settings-section.css"></style>
<style scoped>
.dwo-amount {
  flex: 0 0 108px;
  width: 108px;
  min-width: 0;
}

.dwo-amount :deep(.p-inputnumber-input) {
  width: 100%;
  min-width: 0;
}

.dwo-unit {
  flex-shrink: 0;
  white-space: nowrap;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-2);
}
</style>
