<script setup lang="ts">
/**
 * 考勤页的工资计算区：访问密码、每人工资卡片、统一保存、工资汇总预览 / 导出。
 * 状态与逻辑在 useAttendanceSalary；页面通过 defineExpose 的两个方法配合切换月份。
 */
import { onMounted, toRef } from 'vue'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import SalarySummaryPrintSheet from './SalarySummaryPrintSheet.vue'
import { formatMoney, formatRestDays, type AttendanceCounts } from './attendanceExport'
import { useAttendanceSalary } from '../../composables/attendance/useAttendanceSalary'
import type { AttendanceEmployee } from '../../types'

const props = defineProps<{
  employees: AttendanceEmployee[]
  month: string
  /** 本月每人的全勤 / 半天 / 休息天数 */
  summary: AttendanceCounts
  /** 考勤数据还在加载（解锁按钮跟着转圈） */
  loading: boolean
}>()

const {
  salaryPasswordSet, salaryUnlocked, salaryAccessDialogVisible, salaryPasswordInput, salaryPasswordConfirm,
  salaryAccessError, salaryAccessBusy, salaryStatusLoading, salarySaving, salaryDrafts,
  salaryExportDialogVisible, salaryExportingImage, salaryExportGeneratedAt,
  salaryRows, dirtyRows, salaryTotals, salaryExportRows, isDraftDirty,
  loadSalaryAccessStatus, openSalaryAccessDialog, submitSalaryAccess, discardSalaryChanges, saveAllSalaries,
  confirmLockSalary, openSalarySummaryExport, printSalarySummaryPdf, exportSalarySummaryImage,
  confirmDiscardForMonthChange, reloadForMonth,
} = useAttendanceSalary({
  employees: toRef(props, 'employees'),
  month: toRef(props, 'month'),
  summary: toRef(props, 'summary'),
})

defineExpose({ confirmDiscardForMonthChange, reloadForMonth })

onMounted(() => { void loadSalaryAccessStatus() })
</script>

<template>
  <!-- 工资计算 -->
  <section class="fui-salary-section" aria-label="工资计算">
    <header class="fui-salary-header">
      <div class="salary-title-wrap">
        <h2 class="salary-title">工资计算</h2>
        <span class="salary-month-tag tnum">{{ month }}</span>
      </div>
      <div v-if="salaryUnlocked" class="salary-header-actions">
        <span v-if="dirtyRows.length > 0" class="salary-dirty-summary is-active tnum">
          {{ dirtyRows.length }} 名员工未保存
        </span>
        <Button
          v-if="dirtyRows.length > 0"
          size="small"
          severity="secondary"
          text
          :disabled="salarySaving"
          @click="discardSalaryChanges"
        >
          <FluentIcon name="dismiss" :size="14" />
          <span>放弃修改</span>
        </Button>
        <Button
          size="small"
          severity="secondary"
          outlined
          @click="openSalarySummaryExport"
        >
          <FluentIcon name="arrow-upload" :size="14" />
          <span>工资条汇总</span>
        </Button>
        <Button
          severity="secondary"
          outlined
          size="small"
          @click="confirmLockSalary"
        >
          <FluentIcon name="lock" :size="14" />
          <span>锁定</span>
        </Button>
        <Button
          size="small"
          :disabled="dirtyRows.length === 0 || salarySaving"
          @click="saveAllSalaries"
        >
          <FluentIcon :name="salarySaving ? 'sync' : 'save'" :size="14" :class="{ spin: salarySaving }" />
          <span>{{ salarySaving ? '正在保存…' : `保存修改${dirtyRows.length > 0 ? ` (${dirtyRows.length})` : ''}` }}</span>
        </Button>
      </div>
    </header>

    <!-- 未解锁态：单行紧凑锁定条 -->
    <div v-if="!salaryUnlocked" class="salary-locked-panel">
      <div class="salary-locked-left">
        <FluentIcon name="lock" :size="16" class="salary-lock-ic" />
        <span class="salary-locked-title">
          {{ salaryPasswordSet ? '工资数据已锁定' : '首次使用需设置工资访问密码' }}
        </span>
      </div>
      <Button
        size="small"
        severity="secondary"
        outlined
        :disabled="salaryStatusLoading || loading"
        @click="openSalaryAccessDialog"
      >
        <FluentIcon
          :name="salaryStatusLoading || loading ? 'sync' : salaryPasswordSet ? 'key' : 'lock'"
          :size="14"
          :class="{ spin: salaryStatusLoading || loading }"
        />
        <span>{{ salaryStatusLoading || loading ? '正在检查…' : salaryPasswordSet ? '解锁查看' : '设置访问密码' }}</span>
      </Button>
    </div>

    <!-- 已解锁态 -->
    <template v-else>
      <div class="salary-kpi-strip">
        <article class="salary-kpi-cell">
          <span class="kpi-label">已配置员工</span>
          <strong class="kpi-value tnum">{{ salaryTotals.configured }}<small> / {{ employees.length }} 人</small></strong>
        </article>
        <article class="salary-kpi-cell">
          <span class="kpi-label">预计应发合计</span>
          <strong class="kpi-value tnum is-payable">{{ formatMoney(salaryTotals.payable) }}</strong>
        </article>
        <article class="salary-kpi-cell">
          <span class="kpi-label">休息余额补发</span>
          <strong class="kpi-value tnum" :class="salaryTotals.supplement > 0 ? 'is-supplement' : 'is-zero'">
            +{{ formatMoney(salaryTotals.supplement) }}
          </strong>
        </article>
        <article class="salary-kpi-cell">
          <span class="kpi-label">超休扣除</span>
          <strong class="kpi-value tnum" :class="salaryTotals.deduction > 0 ? 'is-deduction' : 'is-zero'">
            -{{ formatMoney(salaryTotals.deduction) }}
          </strong>
        </article>
      </div>

      <div class="salary-formula-banner">
        <FluentIcon name="calculator" :size="14" class="formula-ic" />
        <span class="formula-text">本月应发 = 月到手 + 四舍五入(月到手 ÷ 30) × (应休 − 实休)</span>
        <span class="formula-tip">半天计 0.5 天休息</span>
      </div>

      <div v-if="employees.length === 0" class="salary-empty">
        <FluentIcon name="people-community" :size="28" class="salary-empty-ic" />
        <span>暂无员工</span>
      </div>

      <div v-else class="salary-cards-grid">
        <article
          v-for="row in salaryRows"
          :key="row.employee.id"
          class="salary-card"
          :class="{ 'is-dirty': isDraftDirty(row.employee.id) }"
        >
          <header class="salary-card-header">
            <div class="salary-card-id">
              <strong>{{ row.employee.name }}</strong>
              <small v-if="row.employee.employeeNo" class="tnum">{{ row.employee.employeeNo }}</small>
            </div>
            <span
              class="salary-balance-pill tnum"
              :class="{ supplement: row.restDayBalance > 0, deduction: row.restDayBalance < 0 }"
            >
              {{ row.restDayBalance > 0
                ? `补休 ${formatRestDays(row.restDayBalance)} 天`
                : row.restDayBalance < 0
                  ? `超休 ${formatRestDays(Math.abs(row.restDayBalance))} 天`
                  : '休假正常' }}
            </span>
          </header>

          <div class="salary-card-body">
            <div class="salary-inputs-row">
              <div class="salary-field">
                <label :for="`salary-base-${row.employee.id}`">月到手工资</label>
                <div class="salary-input-wrap">
                  <span class="input-prefix">¥</span>
                  <input
                    :id="`salary-base-${row.employee.id}`"
                    v-model.number="salaryDrafts[row.employee.id].monthlySalary"
                    type="number"
                    min="0"
                    step="100"
                    placeholder="0.00"
                    class="salary-num-input tnum"
                    @blur="salaryDrafts[row.employee.id].monthlySalary = Math.max(0, Number(salaryDrafts[row.employee.id].monthlySalary || 0))"
                  />
                </div>
              </div>

              <div class="salary-field">
                <label :for="`salary-rest-${row.employee.id}`">应休天数</label>
                <div class="salary-input-wrap">
                  <input
                    :id="`salary-rest-${row.employee.id}`"
                    v-model.number="salaryDrafts[row.employee.id].entitledRestDays"
                    type="number"
                    min="0"
                    max="31"
                    step="0.5"
                    placeholder="0"
                    class="salary-num-input tnum"
                    @blur="salaryDrafts[row.employee.id].entitledRestDays = Math.max(0, Number(salaryDrafts[row.employee.id].entitledRestDays || 0))"
                  />
                  <span class="input-suffix">天</span>
                </div>
              </div>
            </div>

            <div class="salary-details-grid">
              <div class="detail-item">
                <span class="detail-label">实休</span>
                <strong class="detail-val tnum">{{ formatRestDays(row.actualRestDays) }} 天</strong>
              </div>

              <div class="detail-item">
                <span class="detail-label">折算日薪</span>
                <strong class="detail-val tnum">¥{{ formatRestDays(row.dailySalary) }}</strong>
              </div>

              <div
                class="detail-item"
                :class="{ 'is-supplement': row.adjustment > 0, 'is-deduction': row.adjustment < 0 }"
              >
                <span class="detail-label">{{ row.adjustment >= 0 ? '补发' : '扣除' }}</span>
                <strong class="detail-val tnum">{{ row.adjustment >= 0 ? '+' : '-' }}¥{{ formatRestDays(Math.abs(row.adjustment)) }}</strong>
              </div>
            </div>
          </div>

          <footer class="salary-card-footer">
            <div class="payable-block">
              <span class="payable-label">本月应发</span>
              <strong class="payable-val tnum">{{ formatMoney(row.payableSalary) }}</strong>
            </div>
            <span v-if="isDraftDirty(row.employee.id)" class="salary-dirty-flag">
              <FluentIcon name="edit" :size="12" />
              <span>未保存</span>
            </span>
          </footer>
        </article>
      </div>
    </template>
  </section>

  <Dialog
    v-model:visible="salaryAccessDialogVisible"
    modal
    :draggable="false"
    :dismissable-mask="!salaryAccessBusy"
    :closable="!salaryAccessBusy"
    :style="{ width: '420px', maxWidth: 'calc(100vw - 28px)' }"
    class="fui-attendance-dialog salary-access-dialog"
  >
    <template #header>
      <div class="fui-dialog-title-row">
        <FluentIcon :name="salaryPasswordSet ? 'key' : 'lock'" :size="16" class="fui-dialog-icon" />
        <span>{{ salaryPasswordSet ? '解锁工资计算' : '设置工资访问密码' }}</span>
      </div>
    </template>
    <div class="fui-dialog-form salary-password-form">
      <p v-if="!salaryPasswordSet" class="salary-access-desc">
        密码长度至少 6 位，用于保护工资数据。
      </p>
      <label class="fui-form-label">
        <span>{{ salaryPasswordSet ? '访问密码' : '设置新密码' }} <b class="req">*</b></span>
        <InputText
          v-model="salaryPasswordInput"
          type="password"
          autofocus
          autocomplete="off"
          placeholder="请输入密码（至少 6 位）"
          class="fui-input-full"
          @keyup.enter="submitSalaryAccess"
        />
      </label>
      <label v-if="!salaryPasswordSet" class="fui-form-label">
        <span>确认新密码 <b class="req">*</b></span>
        <InputText
          v-model="salaryPasswordConfirm"
          type="password"
          autocomplete="off"
          placeholder="请再次输入新密码"
          class="fui-input-full"
          @keyup.enter="submitSalaryAccess"
        />
      </label>
      <div v-if="salaryAccessError" class="salary-access-error">
        <FluentIcon name="warning" :size="13" />
        <span>{{ salaryAccessError }}</span>
      </div>
    </div>
    <template #footer>
      <Button size="small" label="取消" severity="secondary" text :disabled="salaryAccessBusy" @click="salaryAccessDialogVisible = false" />
      <Button
        size="small"
        :disabled="salaryAccessBusy"
        @click="submitSalaryAccess"
      >
        <FluentIcon :name="salaryAccessBusy ? 'sync' : salaryPasswordSet ? 'lock-open' : 'checkmark'" :size="14" :class="{ spin: salaryAccessBusy }" />
        <span>{{ salaryPasswordSet ? '解锁查看' : '设置并进入' }}</span>
      </Button>
    </template>
  </Dialog>

  <Dialog
    v-model:visible="salaryExportDialogVisible"
    modal
    :draggable="false"
    :style="{ width: '94vw', maxWidth: '1400px' }"
    class="fui-attendance-dialog salary-export-dialog"
  >
    <template #header>
      <div class="salary-export-header-wrap">
        <FluentIcon name="money" :size="16" class="fui-dialog-icon" />
        <span class="export-header-title">工资条汇总预览</span>
        <span class="export-header-sub tnum">{{ month }} · {{ salaryExportRows.length }} 名员工</span>
      </div>
    </template>
    <div class="salary-export-stage">
      <SalarySummaryPrintSheet
        :month="month"
        :rows="salaryExportRows"
        :totals="salaryTotals"
        :generated-at="salaryExportGeneratedAt"
        preview
      />
    </div>
    <template #footer>
      <span class="salary-export-security-note">
        <FluentIcon name="lock" :size="12" />
        <span>内部工资资料，请妥善保管</span>
      </span>
      <Button size="small" label="关闭" severity="secondary" outlined @click="salaryExportDialogVisible = false" />
      <Button
        size="small"
        severity="secondary"
        outlined
        title="横版宽图，适合在电脑上查看"
        :disabled="!!salaryExportingImage"
        @click="exportSalarySummaryImage('desktop')"
      >
        <FluentIcon :name="salaryExportingImage === 'desktop' ? 'sync' : 'image'" :size="14" :class="{ spin: salaryExportingImage === 'desktop' }" />
        <span>导出图片（电脑）</span>
      </Button>
      <Button
        size="small"
        severity="secondary"
        outlined
        title="竖版长图，每人一张卡片，适合发到微信在手机上查看"
        :disabled="!!salaryExportingImage"
        @click="exportSalarySummaryImage('mobile')"
      >
        <FluentIcon :name="salaryExportingImage === 'mobile' ? 'sync' : 'phone'" :size="14" :class="{ spin: salaryExportingImage === 'mobile' }" />
        <span>导出长图（手机）</span>
      </Button>
      <Button size="small" @click="printSalarySummaryPdf">
        <FluentIcon name="document-pdf" :size="14" />
        <span>生成 PDF / 打印</span>
      </Button>
    </template>
  </Dialog>

  <SalarySummaryPrintSheet
    v-if="salaryUnlocked"
    :month="month"
    :rows="salaryExportRows"
    :totals="salaryTotals"
    :generated-at="salaryExportGeneratedAt"
    print-target
  />
</template>

<style scoped src="./attendance-shared.css"></style>
<style scoped>
/* ── 工资计算区块（无阴影、细边框、克制用色） ── */
.fui-salary-section {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
}

.fui-salary-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.salary-title-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
}

.salary-title {
  margin: 0;
  font-size: var(--fui-fs-md);
  font-weight: 600;
  color: var(--fui-text-1);
}

.salary-month-tag {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 8px;
  border-radius: var(--fui-radius-full);
  background: var(--fui-neutral-bg-3);
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
  font-weight: 500;
}

.salary-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.salary-dirty-summary {
  margin-right: 4px;
  color: var(--fui-warning-fg);
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  white-space: nowrap;
}

/* 未解锁态：单行紧凑锁定条 */
.salary-locked-panel {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 16px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-2);
}

.salary-locked-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.salary-lock-ic {
  color: var(--fui-text-3);
  flex: none;
}

.salary-locked-title {
  font-size: var(--fui-fs-base);
  font-weight: 500;
  color: var(--fui-text-2);
}

/* 4 列细线分格 KPI 条（统一中性底，只给数字上语义色） */
.salary-kpi-strip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  overflow: hidden;
}

.salary-kpi-cell {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 16px;
  border-right: 1px solid var(--fui-stroke-2);
}

.salary-kpi-cell:last-child {
  border-right: none;
}

.kpi-label {
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  color: var(--fui-text-3);
}

.kpi-value {
  font-size: var(--fui-fs-xl);
  font-weight: 600;
  color: var(--fui-text-1);
  line-height: 1.2;
}

.kpi-value small {
  font-size: var(--fui-fs-xs);
  font-weight: 400;
  color: var(--fui-text-3);
}

.kpi-value.is-payable { color: var(--fui-brand); }
.kpi-value.is-supplement { color: var(--fui-success-fg); }
.kpi-value.is-deduction { color: var(--fui-danger-fg); }
.kpi-value.is-zero { color: var(--fui-text-disabled); font-weight: 500; }

/* 公式条：克制中性底 */
.salary-formula-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 6px 12px;
  border: 1px solid var(--fui-stroke-subtle);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-2);
  color: var(--fui-text-2);
  font-size: var(--fui-fs-xs);
}

.formula-ic {
  color: var(--fui-text-3);
  flex: none;
}

.formula-text {
  font-weight: 500;
}

.formula-tip {
  margin-left: auto;
  color: var(--fui-text-3);
}

.salary-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 32px 16px;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-base);
}

.salary-empty-ic {
  opacity: 0.4;
}

/* 员工工资卡片：auto-fill 防止人少时单张卡片被横拉过宽 */
.salary-cards-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
  gap: 12px;
}

.salary-card {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  overflow: hidden;
  transition: border-color 0.12s ease;
}

.salary-card:hover {
  border-color: var(--fui-brand-border);
}

.salary-card.is-dirty {
  border-color: var(--fui-warning-fg);
}

.salary-card-header {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  background: var(--fui-neutral-bg-2);
}

.salary-card-id {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}

.salary-card-id strong {
  font-size: var(--fui-fs-md);
  font-weight: 600;
  color: var(--fui-text-1);
}

.salary-card-id small {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.salary-balance-pill {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 20px;
  padding: 0 8px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-full);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
}

.salary-balance-pill.supplement {
  border-color: var(--fui-success-stroke);
  background: var(--fui-success-bg);
  color: var(--fui-success-fg);
  font-weight: 600;
}

.salary-balance-pill.deduction {
  border-color: var(--fui-danger-stroke);
  background: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
  font-weight: 600;
}

.salary-card-body {
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.salary-inputs-row {
  display: grid;
  grid-template-columns: 1.2fr 0.8fr;
  gap: 10px;
}

.salary-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.salary-field label {
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  color: var(--fui-text-3);
}

.salary-input-wrap {
  position: relative;
  display: flex;
  align-items: center;
}

.input-prefix {
  position: absolute;
  left: 8px;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
  pointer-events: none;
}

.input-suffix {
  position: absolute;
  right: 8px;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
  pointer-events: none;
}

.salary-num-input {
  width: 100%;
  height: 32px;
  padding: 0 8px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  font-size: var(--fui-fs-base);
  font-weight: 600;
  outline: none;
  transition: border-color 0.12s ease;
}

.salary-inputs-row .salary-field:first-child .salary-num-input {
  padding-left: 20px;
}

.salary-inputs-row .salary-field:last-child .salary-num-input {
  padding-right: 24px;
}

.salary-num-input:hover {
  border-color: var(--fui-text-3);
}

.salary-num-input:focus {
  border-color: var(--fui-brand);
}

.salary-details-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  padding: 8px 10px;
  border: 1px solid var(--fui-stroke-subtle);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-2);
}

.detail-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.detail-label {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.detail-val {
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  color: var(--fui-text-1);
}

.detail-item.is-supplement .detail-val { color: var(--fui-success-fg); }
.detail-item.is-deduction .detail-val { color: var(--fui-danger-fg); }

.salary-card-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 12px;
  border-top: 1px solid var(--fui-stroke-subtle);
  background: var(--fui-neutral-bg-1);
}

.payable-block {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.payable-label {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.payable-val {
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-brand);
}

.salary-dirty-flag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 20px;
  padding: 0 8px;
  border: 1px solid var(--fui-warning-stroke);
  border-radius: var(--fui-radius-full);
  background: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  white-space: nowrap;
}

.salary-password-form .salary-access-desc {
  margin: 0;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  line-height: 1.5;
}

.salary-access-error {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--fui-danger-fg);
  font-size: var(--fui-fs-sm);
}

.salary-export-header-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
}

.export-header-title {
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-text-1);
}

.export-header-sub {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}

.salary-export-stage {
  min-height: 100%;
  padding: 8px 0 20px;
}

.salary-export-security-note {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-right: auto;
  color: var(--fui-warning-fg);
  font-size: var(--fui-fs-xs);
  font-weight: 500;
}

.spin {
  animation: salary-spin 1s linear infinite;
}

@keyframes salary-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 820px) {
  .salary-kpi-strip {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .salary-kpi-cell:nth-child(2n) {
    border-right: none;
  }
  .salary-kpi-cell:nth-child(-n+2) {
    border-bottom: 1px solid var(--fui-stroke-2);
  }
  .salary-cards-grid {
    grid-template-columns: 1fr;
  }
}
</style>

<style>
/* 弹窗被 Teleport 到 body，不在本组件作用域里，这些规则不能 scoped */
.salary-export-dialog.p-dialog {
  height: 92vh;
}

/* 两个类都写上：要压过考勤页 .fui-attendance-dialog .p-dialog-content 的白底，不靠样式加载顺序 */
.fui-attendance-dialog.salary-export-dialog .p-dialog-content {
  background: var(--fui-neutral-bg-3);
  overflow-y: auto;
}
</style>
