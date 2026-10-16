<script setup lang="ts">
/**
 * 地址账本复核的起始日期。只给系统管理员（父组件控制显示，后端同样拦截）。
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
import { useSectionCollapse } from './useSectionCollapse'

const { sectionOpen, toggleSection } = useSectionCollapse()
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
  <section class="settings-section" :class="{ 'is-collapsed': !sectionOpen }">
    <div class="section-header section-header--toggle" role="button" tabindex="0" :aria-expanded="sectionOpen" @click="toggleSection" @keydown.enter.prevent="toggleSection" @keydown.space.prevent="toggleSection">
      <div class="section-icon"><FluentIcon name="receipt" :size="20" /></div>
      <div class="section-info">
        <h2 class="section-title">地址账本复核</h2>
        <p class="section-desc">对不上销售退货单金额的退货冲减，需要有「复核地址账本」权限的人确认；账本收款在每日流水里没有对应进账的，在每日流水页提醒补记</p>
      </div>
      <FluentIcon :name="sectionOpen ? 'chevron-down' : 'chevron-right'" :size="16" class="section-chevron" />
    </div>
    <!-- display: contents：展开时版面和没有这层一样；收起时 v-show 整块藏掉 -->
    <div v-show="sectionOpen" class="section-body">

      <form class="settings-body" @submit.prevent="save">
        <div class="field">
          <label class="field-label" for="debt-review-start">历史数据起始日期</label>
          <DatePicker
            v-model="startDate"
            input-id="debt-review-start"
            date-format="yy-mm-dd"
            size="small"
            show-icon
            class="drs-date"
          />
          <small class="drs-hint">
            功能启用前录入的账本流水，只复核 / 提醒流水日期在这天及之后的。
            <template v-if="reviewWindow">
              {{ reviewWindow.enabledAt }} 启用之后新录入、或改过金额的流水，不论日期一律纳入。
            </template>
          </small>
        </div>
        <div class="field">
          <label class="field-label" for="debt-review-sales-start">进销存启用日期</label>
          <DatePicker
            v-model="salesStartDate"
            input-id="debt-review-sales-start"
            date-format="yy-mm-dd"
            size="small"
            show-icon
            class="drs-date"
          />
          <small class="drs-hint">
            这天之前的退货冲减，单号来自外部进销存，本系统里没有退货单可对，不进复核。
            这天及之后的，要和销售业务里的退货单（同单号、同地址、金额一致）对上才免复核。
          </small>
        </div>
        <div class="drs-actions">
          <Button type="submit" size="small" :loading="saving" :disabled="!startDate || !salesStartDate">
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
.drs-date { width: 200px; }

.drs-hint {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  line-height: 1.6;
}

.drs-actions {
  display: flex;
  justify-content: flex-end;
  margin-top: auto;
  padding-top: 10px;
  border-top: 1px solid var(--fui-stroke-2);
}
</style>
