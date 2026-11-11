<script setup lang="ts">
/**
 * 地址账本复核的起始日期（Scheme 1 设置行面板）。只给系统管理员（父组件控制显示，后端同样拦截）。
 *
 * 只管「功能上线前」的老数据从哪天的流水开始查；上线之后录入、或改过金额的流水
 * 不论流水日期一律进复核 —— 那条线不开放修改，否则倒填日期就能绕过去。
 *
 * 进销存启用日期只管退货冲减：那之前的单号来自外部进销存，本系统里没有退货单可对。
 */
import { onMounted, ref } from 'vue'
import { useToast } from 'primevue/usetoast'
import Button from 'primevue/button'
import DatePicker from 'primevue/datepicker'
import { getDebtReviewWindow, setDebtReviewDates, type DebtReviewWindow } from '../../services/debtService'
import { errMsg } from '../../utils/errors'

const toast = useToast()
const reviewWindow = ref<DebtReviewWindow | null>(null)
const startDate = ref<Date | null>(null)
const salesStartDate = ref<Date | null>(null)
const saving = ref(false)

function toIsoDate(date: Date) {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function applyWindow(value: DebtReviewWindow) {
  reviewWindow.value = value
  startDate.value = new Date(`${value.startDate}T00:00:00`)
  salesStartDate.value = new Date(`${value.salesStartDate}T00:00:00`)
}

async function load() {
  try {
    applyWindow(await getDebtReviewWindow())
  } catch (error) {
    toast.add({ severity: 'error', summary: '复核设置加载失败', detail: errMsg(error), life: 3500 })
  }
}

async function save() {
  if (!startDate.value || !salesStartDate.value || saving.value) return
  saving.value = true
  try {
    applyWindow(await setDebtReviewDates({
      startDate: toIsoDate(startDate.value),
      salesStartDate: toIsoDate(salesStartDate.value),
    }))
    toast.add({ severity: 'success', summary: '已保存', detail: '地址账本复核日期已更新', life: 3000 })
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
        <span>地址账本对账复核范围</span>
        <span class="erp-panel-box-sub">控制历史旧账与外部进销存单据的待复核扫描边界</span>
      </h2>
      <span v-if="reviewWindow" class="status-dot-badge neutral tnum">
        复核机制启用日：{{ reviewWindow.enabledAt }}
      </span>
    </div>

    <div class="setting-row">
      <div class="setting-row-info">
        <label class="setting-row-title" for="debt-review-start">历史数据起始日期</label>
        <div class="setting-row-desc">
          功能启用前录入的旧账本流水，仅复核 / 提醒流水日期在此日及之后的记录；启用后新录入或改过金额的流水一律纳入复核
        </div>
      </div>
      <div class="setting-row-control">
        <DatePicker
          v-model="startDate"
          input-id="debt-review-start"
          date-format="yy-mm-dd"
          size="small"
          show-icon
          class="drs-date"
        />
      </div>
    </div>

    <div class="setting-row">
      <div class="setting-row-info">
        <label class="setting-row-title" for="debt-review-sales-start">进销存启用日期</label>
        <div class="setting-row-desc">
          此日之前的退货冲减单号来自外部进销存，免复核；此日及之后的需与本系统销售退货单（同单号、同地址、金额一致）核对
        </div>
      </div>
      <div class="setting-row-control">
        <DatePicker
          v-model="salesStartDate"
          input-id="debt-review-sales-start"
          date-format="yy-mm-dd"
          size="small"
          show-icon
          class="drs-date"
        />
        <Button type="submit" size="small" :loading="saving" :disabled="!startDate || !salesStartDate">
          <FluentIcon name="checkmark" :size="14" />
          <span>保存日期</span>
        </Button>
      </div>
    </div>
  </form>
</template>

<style scoped src="./settings-section.css"></style>
<style scoped>
.drs-date {
  width: 168px;
}
</style>
