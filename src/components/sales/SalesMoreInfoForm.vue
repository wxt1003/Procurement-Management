<script setup lang="ts">
/**
 * 单据的「更多信息」页签：业务员、业务备注 + 送货信息（原型 sales-workbench.html S2 的 Transport + More Info）。
 * 出库单、退货单共用；显示文字按 kind 取，见 domain/salesMoreInfo.ts。
 * 只管录入，存不存由页面决定：草稿随单据一起保存，已过账的单走单独的「保存」。
 */
import { computed } from 'vue'
import FbSearchSelect from '../frappe/FbSearchSelect.vue'
import { MORE_INFO_TEXT, type MoreInfoKind } from '../../domain/salesMoreInfo'
import type { AttendanceEmployee, SalesDeliveryMethod, SalesMoreInfoDto, SalesUnloading } from '../../types'

const props = defineProps<{
  kind: MoreInfoKind
  /** 考勤打卡里的人员（未删除的） */
  employees: AttendanceEmployee[]
  /** 单据上记的业务员名字快照：人员已删除时下拉里没有他，靠这个显示 */
  salespersonName?: string
  disabled?: boolean
}>()

const info = defineModel<SalesMoreInfoDto>({ required: true })

const text = computed(() => MORE_INFO_TEXT[props.kind])

const salespersonOptions = computed(() => props.employees.map(employee => ({
  label: employee.name,
  value: employee.id,
  subtext: employee.employeeNo,
  keywords: employee.employeeNo,
})))
/** 已从考勤人员里删除的业务员：下拉里找不到，按单据上记的名字显示 */
const salespersonLabel = computed(() => {
  const id = info.value.salespersonId
  if (!id || props.employees.some(employee => employee.id === id)) return ''
  return props.salespersonName ? `${props.salespersonName}（已删除）` : ''
})
const methodOptions = computed(() => (Object.entries(text.value.methods) as Array<[SalesDeliveryMethod, string]>)
  .map(([value, label]) => ({ label, value })))
const unloadingOptions = computed(() => (Object.entries(text.value.unloadings) as Array<[SalesUnloading, string]>)
  .map(([value, label]) => ({ label, value })))

function setSalesperson(value: unknown) {
  info.value.salespersonId = Number(value) || 0
}
function setMethod(value: unknown) {
  info.value.deliveryMethod = (value || '') as SalesDeliveryMethod | ''
}
function setUnloading(value: unknown) {
  info.value.unloading = (value || '') as SalesUnloading | ''
}
</script>

<template>
  <div class="mi-body">
    <section class="mi-group">
      <h3 class="mi-title">业务</h3>
      <div class="sd-grid">
        <div class="sd-field">
          <label>业务员</label>
          <!-- 0 = 未选：下拉只把 null / 空串当「没选」，直接传 0 会显示成「0」 -->
          <FbSearchSelect
            :model-value="info.salespersonId || null" :options="salespersonOptions" :allow-custom="false"
            :selected-label="salespersonLabel" :disabled="disabled"
            placeholder="选择业务员…" search-placeholder="输入姓名或工号…"
            @update:model-value="setSalesperson"
          />
        </div>
        <!-- 业务备注只在系统里看；明细里那个「备注」才打印在单据上 -->
        <div class="sd-field sd-span-2">
          <label>备注</label>
          <textarea v-model="info.bizRemark" class="sd-input mi-textarea" rows="3" maxlength="200" :disabled="disabled" />
        </div>
      </div>
    </section>

    <section class="mi-group">
      <h3 class="mi-title">{{ text.section }}</h3>
      <div class="sd-grid">
        <div class="sd-field">
          <label>{{ text.method }}</label>
          <FbSearchSelect
            :model-value="info.deliveryMethod || null" :options="methodOptions" :allow-custom="false"
            :disabled="disabled" placeholder="选择…" search-placeholder="搜索…"
            @update:model-value="setMethod"
          />
        </div>
        <div class="sd-field">
          <label>{{ text.date }}</label>
          <input v-model="info.deliveryDate" type="date" class="sd-input tnum" :disabled="disabled">
        </div>
        <div class="sd-field">
          <label>{{ text.unloading }}</label>
          <FbSearchSelect
            :model-value="info.unloading || null" :options="unloadingOptions" :allow-custom="false"
            :disabled="disabled" placeholder="选择…" search-placeholder="搜索…"
            @update:model-value="setUnloading"
          />
        </div>
        <div class="sd-field">
          <label>司机</label>
          <input v-model="info.driver" class="sd-input" maxlength="30" :disabled="disabled">
        </div>
        <div class="sd-field">
          <label>车牌</label>
          <input v-model="info.vehicleNo" class="sd-input tnum" maxlength="30" :disabled="disabled">
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped src="./sales-doc.css"></style>
<style scoped>
.mi-body { padding: 20px 24px; display: flex; flex-direction: column; gap: 24px; }
.mi-title { margin: 0 0 12px; font-size: var(--fui-fs-sm); font-weight: 600; color: var(--fui-text-2); }
/* .sd-input 是单行 32px 高，多行文本框放开高度、可以往下拉 */
.mi-textarea { height: auto; min-height: 72px; padding: 6px 10px; line-height: 1.5; resize: vertical; }
</style>
