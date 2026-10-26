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
        <span class="salary-header-icon">
          <FluentIcon name="money" :size="18" />
        </span>
        <div>
          <h2 class="salary-title">工资计算</h2>
          <p class="salary-subtitle">{{ month }} · 根据本月考勤中的休息与半天记录实时计算</p>
        </div>
      </div>
      <div v-if="salaryUnlocked" class="salary-header-actions">
        <span class="salary-dirty-summary" :class="{ 'is-active': dirtyRows.length > 0 }">
          {{ dirtyRows.length > 0 ? `${dirtyRows.length} 名员工待保存` : '全部修改已保存' }}
        </span>
        <Button
          size="small"
          severity="secondary"
          text
          :disabled="dirtyRows.length === 0 || salarySaving"
          @click="discardSalaryChanges"
        >
          <FluentIcon name="dismiss" :size="14" />
          <span>放弃修改</span>
        </Button>
        <Button
          size="small"
          :loading="salarySaving"
          :disabled="dirtyRows.length === 0 || salarySaving"
          @click="saveAllSalaries"
        >
          <FluentIcon :name="salarySaving ? 'sync' : 'save'" :size="14" :class="{ spin: salarySaving }" />
          <span>{{ salarySaving ? '正在保存…' : `保存修改${dirtyRows.length > 0 ? ` (${dirtyRows.length})` : ''}` }}</span>
        </Button>
        <Button
          size="small"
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
          <span>锁定工资</span>
        </Button>
      </div>
    </header>

    <!-- Locked State Card -->
    <div v-if="!salaryUnlocked" class="salary-locked-panel">
      <span class="salary-lock-icon">
        <FluentIcon name="lock" :size="24" />
      </span>
      <div class="salary-locked-text">
        <strong>工资数据已启用访问保护</strong>
        <p>{{ salaryPasswordSet ? '输入工资访问密码后，才能查看和修改员工工资数据。' : '首次使用请设置工资访问密码，密码设置后方可进入。' }}</p>
      </div>
      <Button size="small"
        class="salary-unlock-btn"
        :loading="salaryStatusLoading || loading"
        :disabled="salaryStatusLoading || loading"
        @click="openSalaryAccessDialog"
      >
        <FluentIcon
          :name="salaryStatusLoading || loading ? 'sync' : salaryPasswordSet ? 'key' : 'lock'"
          :size="14"
          :class="{ spin: salaryStatusLoading || loading }"
        />
        <span>{{ salaryStatusLoading || loading ? '正在检查…' : salaryPasswordSet ? '输入密码解锁' : '设置访问密码' }}</span>
      </Button>
    </div>

    <!-- Unlocked State Grid -->
    <template v-else>
      <div class="salary-formula-banner">
        <FluentIcon name="calculator" :size="15" />
        <span class="formula-text">本月应发工资 = 月到手工资 + 四舍五入（月工资 ÷ 30）×（应休天数 − 实际休息天数）</span>
        <small class="formula-tip">半天按 0.5 个休息日统计</small>
      </div>

      <div class="salary-kpi-grid">
        <article class="salary-kpi-card">
          <span class="kpi-label">已配置员工</span>
          <strong class="kpi-value tnum">{{ salaryTotals.configured }}<small> / {{ employees.length }} 人</small></strong>
        </article>
        <article class="salary-kpi-card tone-payable">
          <span class="kpi-label">预计应发合计</span>
          <strong class="kpi-value tnum">{{ formatMoney(salaryTotals.payable) }}</strong>
        </article>
        <article class="salary-kpi-card tone-supplement">
          <span class="kpi-label">休息余额补发</span>
          <strong class="kpi-value tnum">+{{ formatMoney(salaryTotals.supplement) }}</strong>
        </article>
        <article class="salary-kpi-card tone-deduction">
          <span class="kpi-label">超休扣除</span>
          <strong class="kpi-value tnum">-{{ formatMoney(salaryTotals.deduction) }}</strong>
        </article>
      </div>

      <div v-if="employees.length === 0" class="salary-empty">
        <FluentIcon name="people-community" :size="32" />
        <span>暂无员工，请先在上方新增员工</span>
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
              <small>{{ row.employee.employeeNo || `${month} 工资` }}</small>
            </div>
            <span
              class="salary-balance-pill"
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
                <span class="detail-label">实休天数</span>
                <strong class="detail-val tnum">{{ formatRestDays(row.actualRestDays) }} 天</strong>
                <small class="detail-tip">考勤统计</small>
              </div>

              <div class="detail-item">
                <span class="detail-label">日工资折算</span>
                <strong class="detail-val tnum">¥{{ formatRestDays(row.dailySalary) }}</strong>
                <small class="detail-tip">月工资 ÷ 30</small>
              </div>

              <div
                class="detail-item"
                :class="{ 'is-supplement': row.adjustment > 0, 'is-deduction': row.adjustment < 0 }"
              >
                <span class="detail-label">{{ row.adjustment >= 0 ? '补发金额' : '扣除金额' }}</span>
                <strong class="detail-val tnum">{{ row.adjustment >= 0 ? '+' : '-' }}¥{{ formatRestDays(Math.abs(row.adjustment)) }}</strong>
                <small class="detail-tip">{{ formatRestDays(Math.abs(row.restDayBalance)) }} 天差额</small>
              </div>
            </div>
          </div>

          <footer class="salary-card-footer">
            <div class="payable-block">
              <span class="payable-label">本月应发工资</span>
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
        <span>{{ salaryPasswordSet ? '访问工资计算' : '设置工资访问密码' }}</span>
      </div>
    </template>
    <div class="fui-dialog-form salary-password-form">
      <p class="salary-access-desc">
        {{ salaryPasswordSet
          ? '工资属于敏感隐私数据，请输入访问密码。关闭页面或点击“锁定工资”后需重新输入。'
          : '首次使用需要设置独立的工资访问密码，密码长度至少 6 位。' }}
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
      <Button size="small"
        :loading="salaryAccessBusy"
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
        <FluentIcon name="money" :size="18" class="fui-dialog-icon" />
        <div>
          <div class="export-header-title">工资条汇总预览</div>
          <small class="export-header-sub">{{ month }} · {{ salaryExportRows.length }} 名员工 · 依据当前计算结果生成</small>
        </div>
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
        <span>工资属于内部资料，请妥善保管导出文件</span>
      </span>
      <Button size="small" label="关闭" severity="secondary" outlined @click="salaryExportDialogVisible = false" />
      <Button size="small"
        severity="secondary"
        outlined
        title="横版宽图，适合在电脑上查看"
        :disabled="!!salaryExportingImage"
        @click="exportSalarySummaryImage('desktop')"
      >
        <FluentIcon :name="salaryExportingImage === 'desktop' ? 'sync' : 'image'" :size="14" :class="{ spin: salaryExportingImage === 'desktop' }" />
        <span>导出图片（电脑）</span>
      </Button>
      <Button size="small"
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
/* ── 4. Salary Calculator Section ── */
.fui-salary-section {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-card);
}

.fui-salary-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.salary-title-wrap {
  display: flex;
  align-items: center;
  gap: 10px;
}

.salary-header-icon {
  width: 36px;
  height: 36px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--fui-radius-md);
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
}

.salary-title {
  margin: 0;
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-text-1);
}

.salary-subtitle {
  margin: 2px 0 0;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}

.salary-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.salary-dirty-summary {
  margin-right: 2px;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
  white-space: nowrap;
}

.salary-dirty-summary.is-active {
  color: var(--fui-warning-fg);
  font-weight: 600;
}

/* Salary Locked Card */
.salary-locked-panel {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 16px;
  padding: 20px;
  border: 1px dashed var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-2);
}

.salary-lock-icon {
  width: 44px;
  height: 44px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-2);
  box-shadow: var(--fui-shadow-card);
}

.salary-locked-text strong {
  display: block;
  font-size: var(--fui-fs-base);
  font-weight: 600;
  color: var(--fui-text-1);
}

.salary-locked-text p {
  margin: 4px 0 0;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  line-height: 1.5;
}

/* Salary Unlocked Content */
.salary-formula-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border: 1px solid var(--fui-info-stroke);
  border-radius: var(--fui-radius-md);
  background: var(--fui-info-bg);
  color: var(--fui-info-fg);
  font-size: var(--fui-fs-sm);
}

.formula-text {
  font-weight: 600;
}

.formula-tip {
  margin-left: auto;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
}

.salary-kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}

.salary-kpi-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 12px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-2);
}

.kpi-label {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.kpi-value {
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-text-1);
  font-family: var(--fui-font-number);
}

.kpi-value small {
  font-size: var(--fui-fs-xs);
  font-weight: 400;
  color: var(--fui-text-3);
}

.salary-kpi-card.tone-payable {
  border-color: var(--fui-info-stroke);
  background: var(--fui-info-bg);
}
.salary-kpi-card.tone-payable .kpi-value { color: var(--fui-info-fg); }

.salary-kpi-card.tone-supplement {
  border-color: var(--fui-success-stroke);
  background: var(--fui-success-bg);
}
.salary-kpi-card.tone-supplement .kpi-value { color: var(--fui-success-fg); }

.salary-kpi-card.tone-deduction {
  border-color: var(--fui-danger-stroke);
  background: var(--fui-danger-bg);
}
.salary-kpi-card.tone-deduction .kpi-value { color: var(--fui-danger-fg); }

.salary-cards-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(380px, 1fr));
  gap: 12px;
}

.salary-card {
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-card);
  transition: border-color 0.12s ease, box-shadow 0.12s ease;
}

.salary-card:hover {
  border-color: var(--fui-brand-border);
  box-shadow: var(--fui-shadow-flyout);
}

.salary-card.is-dirty {
  border-color: var(--fui-warning-fg);
  box-shadow: 0 0 0 1px var(--fui-warning-fg), var(--fui-shadow-card);
}

.salary-card-header {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-2);
}

.salary-card-id {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.salary-card-id strong {
  font-size: var(--fui-fs-base);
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
  height: 22px;
  padding: 0 10px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-circular);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-2);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
}

.salary-balance-pill.supplement {
  border-color: var(--fui-success-stroke);
  background: var(--fui-success-bg);
  color: var(--fui-success-fg);
}

.salary-balance-pill.deduction {
  border-color: var(--fui-danger-stroke);
  background: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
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
  font-family: var(--fui-font-number);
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
  box-shadow: 0 0 0 1px var(--fui-brand);
}

.salary-details-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
  padding: 8px 10px;
  border: 1px solid var(--fui-stroke-subtle);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-2);
}

.detail-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.detail-label {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.detail-val {
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  color: var(--fui-text-1);
  font-family: var(--fui-font-number);
}

.detail-tip {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-disabled);
}

.detail-item.is-supplement .detail-val { color: var(--fui-success-fg); }
.detail-item.is-deduction .detail-val { color: var(--fui-danger-fg); }

.salary-card-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border-top: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-2);
}

.payable-block {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.payable-label {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.payable-val {
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-brand);
  font-family: var(--fui-font-number);
}

/* 未保存标记：卡片右下角，与顶部统一保存按钮呼应 */
.salary-dirty-flag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--fui-warning-stroke);
  border-radius: var(--fui-radius-circular, 999px);
  background: var(--fui-warning-bg, var(--fui-neutral-bg-4));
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
  gap: 10px;
}

.export-header-title {
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-text-1);
}

.export-header-sub {
  font-size: var(--fui-fs-xs);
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

@media (max-width: 820px) {
  .salary-kpi-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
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
