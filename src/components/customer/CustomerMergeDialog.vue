<script setup lang="ts">
/**
 * 客户合并弹窗：把同一客户的重复建档（被合并客户 B）归并到目标客户 A 名下。
 *
 * 两步流程：
 * ① 确认被合并客户并搜索选择目标保留客户（支持一键互换方向）；
 * ② 预览合并影响、核对/微调每个工地的地址与收货人/电话，确认后在单事务内执行合并。
 */
import { computed, nextTick, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import Button from 'primevue/button'
import { mergeCustomers, previewCustomerMerge } from '../../services/debtService'
import { errMsg } from '../../utils/errors'
import { moneyToCents } from '../../utils/money'
import type {
  Customer,
  CustomerMergeLedgerPlan,
  CustomerMergePreview,
  CustomerMergeResult,
  CustomerType,
  Ledger,
} from '../../types'

const props = defineProps<{
  visible: boolean
  initialSource: Customer | null
  customers: Customer[]
  ledgers: Ledger[]
}>()

const emit = defineEmits<{
  close: []
  merged: [result: CustomerMergeResult]
}>()

interface EditableLedgerPlan extends CustomerMergeLedgerPlan {
  address: string
  recipient: string
  recipientPhone: string
}

const step = ref<1 | 2>(1)
const sourceId = ref<number | null>(null)
const targetId = ref<number | null>(null)
const searchText = ref('')
const loadingPreview = ref(false)
const preview = ref<CustomerMergePreview | null>(null)
const editablePlans = ref<EditableLedgerPlan[]>([])
const appendSourceRemark = ref(true)
const activateTarget = ref(true)
const merging = ref(false)
const errorText = ref('')

const searchInputRef = ref<HTMLInputElement | null>(null)
const step2HeadingRef = ref<HTMLHeadingElement | null>(null)

const customerById = computed(() => {
  const map = new Map<number, Customer>()
  for (const c of props.customers) map.set(c.id, c)
  return map
})

const ledgersByCustomer = computed(() => {
  const map = new Map<number, Ledger[]>()
  for (const l of props.ledgers) {
    const list = map.get(l.customerId)
    if (list) list.push(l)
    else map.set(l.customerId, [l])
  }
  return map
})

const sourceCustomer = computed(() => (sourceId.value != null ? customerById.value.get(sourceId.value) ?? null : null))
const targetCustomer = computed(() => (targetId.value != null ? customerById.value.get(targetId.value) ?? null : null))

const candidateTargets = computed(() => {
  const q = searchText.value.trim().toLowerCase()
  const list = props.customers.filter((c) => {
    if (c.id === sourceId.value) return false
    if (!q) return true
    if (c.name.toLowerCase().includes(q) || (c.phone || '').toLowerCase().includes(q)) return true
    const sites = ledgersByCustomer.value.get(c.id) ?? []
    return sites.some(
      (s) =>
        s.address.toLowerCase().includes(q)
        || (s.recipient || '').toLowerCase().includes(q)
        || (s.recipientPhone || '').toLowerCase().includes(q),
    )
  })
  return list.slice().sort((a, b) => {
    const activeDiff = (a.status === 'INACTIVE' ? 1 : 0) - (b.status === 'INACTIVE' ? 1 : 0)
    if (activeDiff !== 0) return activeDiff
    const debtDiff = moneyToCents(b.totalDebt) - moneyToCents(a.totalDebt)
    if (debtDiff !== 0) return debtDiff
    return a.name.localeCompare(b.name, 'zh-CN')
  })
})

const targetAddressSet = computed(() => new Set((preview.value?.targetAddresses ?? []).map((addr) => addr.trim())))

const addressIssueByLedgerId = computed(() => {
  const counts = new Map<string, number>()
  for (const plan of editablePlans.value) {
    const trimmed = plan.address.trim()
    if (trimmed) counts.set(trimmed, (counts.get(trimmed) ?? 0) + 1)
  }
  const issues = new Map<number, string>()
  for (const plan of editablePlans.value) {
    const trimmed = plan.address.trim()
    if (!trimmed) {
      issues.set(plan.ledgerId, '送货地址不能为空')
    } else if (targetAddressSet.value.has(trimmed)) {
      issues.set(plan.ledgerId, '与目标客户已有工地重名，请修改区分')
    } else if ((counts.get(trimmed) ?? 0) > 1) {
      issues.set(plan.ledgerId, '与其他待迁入工地地址重复')
    }
  }
  return issues
})

const hasAddressIssues = computed(() => addressIssueByLedgerId.value.size > 0)

function resetState() {
  step.value = 1
  sourceId.value = props.initialSource?.id ?? null
  targetId.value = null
  searchText.value = ''
  loadingPreview.value = false
  preview.value = null
  editablePlans.value = []
  appendSourceRemark.value = true
  activateTarget.value = true
  merging.value = false
  errorText.value = ''
}

watch(
  () => [props.visible, props.initialSource?.id] as const,
  ([open]) => {
    if (!open) return
    resetState()
    void nextTick(() => searchInputRef.value?.focus())
  },
)

function sitePreviewText(customerId: number): string {
  const list = ledgersByCustomer.value.get(customerId) ?? []
  if (list.length === 0) return '暂无工地'
  const active = list.filter((l) => l.status === 'ACTIVE')
  const pool = active.length > 0 ? active : list
  const first = pool[0]?.address || ''
  return pool.length > 1 ? `${first} 等 ${list.length} 个工地` : first
}

function typeLabel(t: CustomerType | string): string {
  if (t === 'COMPANY') return '公司'
  if (t === 'RETAIL') return '零售'
  return '个人'
}

function fmtAmount(v: number): string {
  const num = Number(v || 0)
  const formatted = Math.abs(num).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
  return num < 0 ? `(¥${formatted})` : `¥${formatted}`
}

function amountClass(v: number) {
  const cents = moneyToCents(v)
  return {
    'is-debt': cents > 0,
    'is-settled': cents === 0,
    'is-credit': cents < 0,
  }
}

function pickTarget(customer: Customer) {
  targetId.value = customer.id
  errorText.value = ''
}

function swapDirection() {
  if (sourceId.value == null || targetId.value == null) return
  const prevSource = sourceId.value
  sourceId.value = targetId.value
  targetId.value = prevSource
  errorText.value = ''
  if (step.value === 2) {
    void loadPreviewAndEnterStep2()
  }
}

async function loadPreviewAndEnterStep2() {
  if (sourceId.value == null || targetId.value == null) {
    errorText.value = '请先选择要合并到的目标客户'
    return
  }
  if (sourceId.value === targetId.value) {
    errorText.value = '不能将客户合并到自己名下'
    return
  }
  loadingPreview.value = true
  errorText.value = ''
  try {
    const data = await previewCustomerMerge(sourceId.value, targetId.value)
    preview.value = data
    editablePlans.value = data.ledgerPlans.map((plan) => ({ ...plan }))
    appendSourceRemark.value = true
    activateTarget.value = true
    step.value = 2
    await nextTick()
    step2HeadingRef.value?.focus()
  } catch (error) {
    errorText.value = errMsg(error, '加载合并预览失败')
  } finally {
    loadingPreview.value = false
  }
}

function goBackStep1() {
  step.value = 1
  errorText.value = ''
  void nextTick(() => searchInputRef.value?.focus())
}

function applyConflictSuffix(plan: EditableLedgerPlan) {
  const sourceName = preview.value?.source.name || sourceCustomer.value?.name || '原客户'
  const base = plan.originalAddress || plan.address.trim()
  const existing = new Set<string>([
    ...targetAddressSet.value,
    ...editablePlans.value
      .filter((item) => item.ledgerId !== plan.ledgerId)
      .map((item) => item.address.trim()),
  ])
  let candidate = `${base}（原${sourceName}）`
  let index = 2
  while (existing.has(candidate)) {
    candidate = `${base}（原${sourceName}-${index}）`
    index += 1
  }
  plan.address = candidate
  errorText.value = ''
}

function clearInlineError() {
  if (errorText.value) errorText.value = ''
}

async function submitMerge() {
  if (merging.value || !preview.value) return
  if (hasAddressIssues.value) {
    const firstIssueEntry = [...addressIssueByLedgerId.value.entries()][0]
    errorText.value = firstIssueEntry ? firstIssueEntry[1] : '请先处理标红的送货工地地址'
    if (firstIssueEntry) {
      const inputEl = document.getElementById(`cm-addr-${firstIssueEntry[0]}`) as HTMLInputElement | null
      inputEl?.focus()
    }
    return
  }

  merging.value = true
  errorText.value = ''
  try {
    const result = await mergeCustomers({
      sourceId: preview.value.source.id,
      targetId: preview.value.target.id,
      ledgerOverrides: editablePlans.value.map((plan) => ({
        ledgerId: plan.ledgerId,
        address: plan.address.trim(),
        recipient: plan.recipient.trim(),
        recipientPhone: plan.recipientPhone.trim(),
      })),
      appendSourceRemark: appendSourceRemark.value,
      activateTarget: activateTarget.value,
    })
    emit('merged', result)
  } catch (error) {
    errorText.value = errMsg(error, '合并客户失败，请稍后重试')
  } finally {
    merging.value = false
  }
}

function handleHide() {
  if (merging.value) return
  emit('close')
}
</script>

<template>
  <Dialog
    :visible="visible"
    modal
    :draggable="false"
    :closable="!merging"
    header="合并重复客户"
    :style="{ width: '740px', maxWidth: '94vw' }"
    @update:visible="val => { if (!val) handleHide() }"
  >
    <div class="cm-body">
      <!-- 步骤进度条 -->
      <nav class="cm-stepper" aria-label="合并步骤">
        <ol class="cm-step-list">
          <li
            class="cm-step-item"
            :class="{ 'is-active': step === 1, 'is-done': step === 2 }"
            :aria-current="step === 1 ? 'step' : undefined"
          >
            <span class="cm-step-num tnum">1</span>
            <span>选择目标客户</span>
          </li>
          <li class="cm-step-sep" aria-hidden="true"></li>
          <li
            class="cm-step-item"
            :class="{ 'is-active': step === 2 }"
            :aria-current="step === 2 ? 'step' : undefined"
          >
            <span class="cm-step-num tnum">2</span>
            <span>核对工地与确认合并</span>
          </li>
        </ol>
      </nav>

      <!-- ── 第 1 步：选择目标客户 ── -->
      <div v-if="step === 1" class="cm-step-panel">
        <div class="cm-direction-bar">
          <div class="cm-endpoint is-source">
            <span class="cm-endpoint-tag">将被合并（删除档案）</span>
            <div class="cm-endpoint-name">
              <span>{{ sourceCustomer?.name || '未选择' }}</span>
              <span v-if="sourceCustomer" class="cm-type-chip">{{ typeLabel(sourceCustomer.type) }}</span>
            </div>
            <div v-if="sourceCustomer" class="cm-endpoint-meta tnum">
              <span>{{ sourceCustomer.phone || '无电话' }}</span>
              <span>·</span>
              <span>{{ sitePreviewText(sourceCustomer.id) }}</span>
              <span>·</span>
              <span :class="amountClass(sourceCustomer.totalDebt)">{{ fmtAmount(sourceCustomer.totalDebt) }}</span>
            </div>
          </div>

          <button
            type="button"
            class="cm-swap-btn"
            :disabled="!sourceCustomer || !targetCustomer"
            title="互换被合并客户与目标客户"
            aria-label="互换被合并客户与目标客户"
            @click="swapDirection"
          >
            <FluentIcon name="arrow-swap" :size="15" />
          </button>

          <div class="cm-endpoint is-target" :class="{ 'is-empty': !targetCustomer }">
            <span class="cm-endpoint-tag">保留目标客户</span>
            <div class="cm-endpoint-name">
              <span>{{ targetCustomer?.name || '请在下方选择目标客户' }}</span>
              <span v-if="targetCustomer" class="cm-type-chip">{{ typeLabel(targetCustomer.type) }}</span>
            </div>
            <div v-if="targetCustomer" class="cm-endpoint-meta tnum">
              <span>{{ targetCustomer.phone || '无电话' }}</span>
              <span>·</span>
              <span>{{ sitePreviewText(targetCustomer.id) }}</span>
              <span>·</span>
              <span :class="amountClass(targetCustomer.totalDebt)">{{ fmtAmount(targetCustomer.totalDebt) }}</span>
            </div>
            <div v-else class="cm-endpoint-meta">
              合并后，左侧客户的工地与历史单据都将归入右侧客户名下
            </div>
          </div>
        </div>

        <search class="cm-search-wrap">
          <label for="cm-target-search" class="cm-visually-hidden">搜索目标客户</label>
          <FluentIcon name="search" :size="14" class="cm-search-ic" />
          <input
            id="cm-target-search"
            ref="searchInputRef"
            v-model="searchText"
            type="search"
            class="cm-search-input"
            placeholder="搜索目标客户姓名、电话、工地地址或收货人…"
            autocorrect="off"
            autocapitalize="none"
            spellcheck="false"
            enterkeyhint="search"
          />
        </search>

        <div class="cm-candidate-list" role="listbox" aria-label="可选目标客户列表">
          <button
            v-for="c in candidateTargets"
            :key="c.id"
            type="button"
            role="option"
            :aria-selected="targetId === c.id"
            class="cm-candidate-row"
            :class="{ 'is-selected': targetId === c.id, 'is-inactive': c.status === 'INACTIVE' }"
            @click="pickTarget(c)"
            @dblclick="pickTarget(c); loadPreviewAndEnterStep2()"
          >
            <div class="cm-cand-main">
              <div class="cm-cand-title">
                <span class="cm-cand-name">{{ c.name }}</span>
                <span class="cm-type-chip">{{ typeLabel(c.type) }}</span>
                <span v-if="c.status === 'INACTIVE'" class="cm-status-chip is-muted">不活跃</span>
              </div>
              <div class="cm-cand-sub tnum">
                <span>{{ c.phone || '无电话' }}</span>
                <span>·</span>
                <span class="cm-cand-site">{{ sitePreviewText(c.id) }}</span>
              </div>
            </div>
            <div class="cm-cand-right">
              <span class="cm-cand-debt tnum" :class="amountClass(c.totalDebt)">
                {{ fmtAmount(c.totalDebt) }}
              </span>
              <FluentIcon v-if="targetId === c.id" name="checkmark-circle" :size="16" class="cm-cand-check" />
            </div>
          </button>

          <div v-if="candidateTargets.length === 0" class="cm-empty-state">
            没有匹配的目标客户
          </div>
        </div>

        <div v-if="errorText" class="cm-error-box" role="alert" aria-live="polite">
          <FluentIcon name="error-circle" :size="15" />
          <span>{{ errorText }}</span>
        </div>

        <div class="cm-footer">
          <Button type="button" size="small" severity="secondary" outlined @click="handleHide">
            取消
          </Button>
          <Button
            type="button"
            size="small"
            class="fui-btn-primary"
            :loading="loadingPreview"
            :disabled="!targetCustomer || loadingPreview"
            @click="loadPreviewAndEnterStep2"
          >
            <span>下一步：核对工地</span>
            <FluentIcon name="arrow-right" :size="14" />
          </Button>
        </div>
      </div>

      <!-- ── 第 2 步：核对工地与确认合并 ── -->
      <form v-else-if="preview" class="cm-step-panel" novalidate @submit.prevent="submitMerge">
        <div class="cm-step2-head">
          <h3 ref="step2HeadingRef" tabindex="-1" class="cm-step2-title">
            将「{{ preview.source.name }}」合并到「{{ preview.target.name }}」
          </h3>
          <button
            type="button"
            class="cm-inline-swap-btn"
            :disabled="loadingPreview || merging"
            @click="swapDirection"
          >
            <FluentIcon name="arrow-swap" :size="13" />
            <span>互换方向</span>
          </button>
        </div>

        <!-- 汇总指标条 -->
        <div class="cm-summary-grid">
          <div class="cm-summary-cell">
            <span class="cm-summary-label">迁入工地</span>
            <strong class="cm-summary-val tnum">{{ editablePlans.length }} 个</strong>
          </div>
          <div class="cm-summary-cell">
            <span class="cm-summary-label">归并销售单</span>
            <strong class="cm-summary-val tnum">
              {{ preview.source.salesOrderCount }} 张
              <span v-if="preview.source.draftSalesOrderCount > 0" class="cm-summary-sub">
                （含 {{ preview.source.draftSalesOrderCount }} 草稿）
              </span>
            </strong>
          </div>
          <div class="cm-summary-cell">
            <span class="cm-summary-label">合并后目标欠款</span>
            <strong class="cm-summary-val tnum" :class="amountClass(preview.combinedTotalDebt)">
              {{ fmtAmount(preview.combinedTotalDebt) }}
            </strong>
          </div>
        </div>

        <!-- 风险/差异提示 -->
        <div v-if="preview.warnings.length > 0" class="cm-warn-box" role="status">
          <FluentIcon name="warning" :size="15" class="cm-warn-ic" />
          <ul class="cm-warn-list">
            <li v-for="(msg, idx) in preview.warnings" :key="idx">{{ msg }}</li>
          </ul>
        </div>

        <!-- 工地迁移核对表 -->
        <div v-if="editablePlans.length > 0" class="cm-section">
          <div class="cm-section-head">
            <span class="cm-section-title">待迁入送货工地（默认为空的收货人 / 电话已带入原客户信息，可微调）</span>
          </div>
          <div tabindex="0" role="region" aria-label="待迁入送货工地明细" class="cm-table-wrap">
            <table class="cm-table">
              <thead>
                <tr>
                  <th class="col-addr">送货工地地址</th>
                  <th class="col-rec">收货人</th>
                  <th class="col-tel">收货电话</th>
                  <th class="col-bal">账本状态 / 欠款</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="plan in editablePlans"
                  :key="plan.ledgerId"
                  :class="{ 'is-conflict': addressIssueByLedgerId.has(plan.ledgerId) }"
                >
                  <td class="col-addr">
                    <input
                      :id="`cm-addr-${plan.ledgerId}`"
                      v-model="plan.address"
                      type="text"
                      class="cm-cell-input"
                      :class="{ 'is-invalid': addressIssueByLedgerId.has(plan.ledgerId) }"
                      :aria-label="`工地 #${plan.ledgerId} 送货地址`"
                      :aria-invalid="addressIssueByLedgerId.has(plan.ledgerId) ? 'true' : undefined"
                      :aria-describedby="addressIssueByLedgerId.has(plan.ledgerId) ? `cm-addr-err-${plan.ledgerId}` : undefined"
                      placeholder="请输入送货地址"
                      :disabled="merging"
                      @input="clearInlineError"
                    />
                    <div
                      v-if="addressIssueByLedgerId.has(plan.ledgerId)"
                      :id="`cm-addr-err-${plan.ledgerId}`"
                      class="cm-cell-err-row"
                    >
                      <span>{{ addressIssueByLedgerId.get(plan.ledgerId) }}</span>
                      <button
                        type="button"
                        class="cm-fix-btn"
                        :disabled="merging"
                        @click="applyConflictSuffix(plan)"
                      >
                        自动补后缀
                      </button>
                    </div>
                  </td>

                  <td class="col-rec">
                    <input
                      v-model="plan.recipient"
                      type="text"
                      class="cm-cell-input"
                      :aria-label="`工地 ${plan.originalAddress} 收货人`"
                      placeholder="选填"
                      :disabled="merging"
                      @input="clearInlineError"
                    />
                    <span v-if="plan.recipientFilledFromSource && plan.recipient === preview.source.name" class="cm-fill-hint">
                      由原客户名带入
                    </span>
                  </td>

                  <td class="col-tel">
                    <input
                      v-model="plan.recipientPhone"
                      type="text"
                      inputmode="tel"
                      autocorrect="off"
                      autocapitalize="none"
                      spellcheck="false"
                      class="cm-cell-input tnum"
                      :aria-label="`工地 ${plan.originalAddress} 收货电话`"
                      placeholder="选填"
                      :disabled="merging"
                      @input="clearInlineError"
                    />
                    <span v-if="plan.recipientPhoneFilledFromSource && plan.recipientPhone === preview.source.phone" class="cm-fill-hint">
                      由原电话带入
                    </span>
                  </td>

                  <td class="col-bal tnum">
                    <div class="cm-bal-stack">
                      <span class="cm-bal-amt" :class="amountClass(plan.totalDebt)">
                        {{ fmtAmount(plan.totalDebt) }}
                      </span>
                      <span class="cm-bal-sub">
                        {{ plan.status === 'ARCHIVED' ? '已归档' : '活跃' }} · {{ plan.txCount }} 笔流水
                      </span>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div v-else class="cm-empty-ledgers">
          <FluentIcon name="info" :size="15" />
          <span>「{{ preview.source.name }}」名下暂无送货工地，确认后将直接把关联记录归入「{{ preview.target.name }}」并清理该档案。</span>
        </div>

        <!-- 附加选项 -->
        <div
          v-if="preview.source.remark || (preview.target.status === 'INACTIVE' && preview.source.activeLedgers > 0)"
          class="cm-options-box"
        >
          <label v-if="preview.source.remark" class="cm-check-row">
            <input v-model="appendSourceRemark" type="checkbox" :disabled="merging" />
            <span>
              保留被合并客户备注并追加到目标客户
              <span class="cm-remark-preview">（{{ preview.source.remark }}）</span>
            </span>
          </label>
          <label v-if="preview.target.status === 'INACTIVE' && preview.source.activeLedgers > 0" class="cm-check-row">
            <input v-model="activateTarget" type="checkbox" :disabled="merging" />
            <span>将目标客户「{{ preview.target.name }}」恢复为活跃状态</span>
          </label>
        </div>

        <!-- 不可逆提醒 -->
        <div class="cm-danger-note">
          <FluentIcon name="info" :size="14" />
          <span>
            合并后原客户「<strong>{{ preview.source.name }}</strong>」档案将被删除（操作记录将保留在操作日志中），此操作不可撤销。
            已过账历史销售单将保留原单据打印名，统计与取价统一归入「<strong>{{ preview.target.name }}</strong>」。
          </span>
        </div>

        <div v-if="errorText" class="cm-error-box" role="alert" aria-live="polite">
          <FluentIcon name="error-circle" :size="15" />
          <span>{{ errorText }}</span>
        </div>

        <div class="cm-footer">
          <Button type="button" size="small" severity="secondary" outlined :disabled="merging" @click="goBackStep1">
            <FluentIcon name="arrow-left" :size="14" />
            <span>上一步</span>
          </Button>
          <div class="cm-footer-right">
            <Button type="button" size="small" severity="secondary" text :disabled="merging" @click="handleHide">
              取消
            </Button>
            <Button
              type="submit"
              size="small"
              class="fui-btn-primary"
              :loading="merging"
              :disabled="merging"
            >
              <span>确认合并到「{{ preview.target.name }}」</span>
            </Button>
          </div>
        </div>
      </form>
    </div>
  </Dialog>
</template>

<style scoped>
.cm-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  color: var(--fui-text-1);
}

.tnum {
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
}

.cm-visually-hidden {
  position: absolute;
  clip-path: inset(50%);
  overflow: hidden;
  width: 1px;
  height: 1px;
  margin: 0;
  padding: 0;
  border: 0;
  white-space: nowrap;
}

/* ── 步骤指示条 ── */
.cm-stepper {
  padding-bottom: 10px;
  border-bottom: 1px solid var(--fui-stroke-2);
}

.cm-step-list {
  display: flex;
  align-items: center;
  gap: 10px;
  list-style: none;
  margin: 0;
  padding: 0;
}

.cm-step-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  font-weight: 500;
}

.cm-step-item.is-active {
  color: var(--fui-brand);
  font-weight: 600;
}

.cm-step-item.is-done {
  color: var(--fui-text-2);
}

.cm-step-num {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: var(--fui-radius-full);
  border: 1px solid var(--fui-stroke-1);
  background: var(--fui-neutral-bg-2);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
}

.cm-step-item.is-active .cm-step-num {
  border-color: var(--fui-brand);
  background: var(--fui-brand);
  color: var(--fui-on-brand);
}

.cm-step-item.is-done .cm-step-num {
  border-color: var(--fui-brand-border);
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
}

.cm-step-sep {
  flex: 1;
  max-width: 48px;
  height: 1px;
  background: var(--fui-stroke-2);
}

.cm-step-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* ── 方向预览卡 ── */
.cm-direction-bar {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  gap: 8px;
}

.cm-endpoint {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 12px;
  border-radius: var(--fui-radius-md);
  border: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-2);
  min-width: 0;
}

.cm-endpoint.is-source {
  border-color: var(--fui-warning-stroke);
  background: var(--fui-warning-bg);
}

.cm-endpoint.is-target {
  border-color: var(--fui-brand-border);
  background: var(--fui-brand-subtle);
}

.cm-endpoint.is-target.is-empty {
  border-style: dashed;
  border-color: var(--fui-stroke-1);
  background: var(--fui-neutral-bg-2);
}

.cm-endpoint-tag {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  font-weight: 500;
}

.cm-endpoint.is-source .cm-endpoint-tag {
  color: var(--fui-warning-fg);
}

.cm-endpoint.is-target:not(.is-empty) .cm-endpoint-tag {
  color: var(--fui-brand);
}

.cm-endpoint-name {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fui-fs-base);
  font-weight: 600;
  color: var(--fui-text-1);
  min-width: 0;
}

.cm-endpoint-name > span:first-child {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cm-endpoint-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-2);
}

.cm-swap-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: var(--fui-radius-md);
  border: 1px solid var(--fui-stroke-1);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-2);
  cursor: pointer;
}

.cm-swap-btn:hover:not(:disabled) {
  border-color: var(--fui-brand);
  color: var(--fui-brand);
  background: var(--fui-brand-subtle);
}

.cm-swap-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.cm-type-chip,
.cm-status-chip {
  flex-shrink: 0;
  padding: 0 6px;
  border-radius: var(--fui-radius-sm);
  border: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  line-height: 1.5;
}

.cm-status-chip.is-muted {
  background: var(--fui-neutral-bg-3);
}

/* ── 搜索框与候选列表 ── */
.cm-search-wrap {
  position: relative;
  display: flex;
  align-items: center;
}

.cm-search-ic {
  position: absolute;
  left: 10px;
  color: var(--fui-text-3);
  pointer-events: none;
}

.cm-search-input {
  width: 100%;
  height: 34px;
  padding: 0 10px 0 32px;
  border-radius: var(--fui-radius-md);
  border: 1px solid var(--fui-stroke-1);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
}

.cm-search-input:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: -1px;
  border-color: var(--fui-stroke-focus-1);
}

.cm-candidate-list {
  display: flex;
  flex-direction: column;
  max-height: 296px;
  overflow-y: auto;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
}

.cm-candidate-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  padding: 8px 12px;
  border: 0;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  background: transparent;
  color: var(--fui-text-1);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
}

.cm-candidate-row:last-child {
  border-bottom: 0;
}

.cm-candidate-row:hover {
  background: var(--fui-neutral-bg-2);
}

.cm-candidate-row.is-selected {
  background: var(--fui-brand-subtle);
}

.cm-candidate-row.is-inactive {
  opacity: 0.78;
}

.cm-cand-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.cm-cand-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fui-fs-sm);
  font-weight: 600;
}

.cm-cand-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cm-cand-sub {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  min-width: 0;
}

.cm-cand-site {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cm-cand-right {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.cm-cand-debt {
  font-size: var(--fui-fs-sm);
  font-weight: 600;
}

.cm-cand-check {
  color: var(--fui-brand);
}

.cm-empty-state {
  padding: 24px 12px;
  text-align: center;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}

/* ── 第 2 步头部与指标条 ── */
.cm-step2-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.cm-step2-title {
  margin: 0;
  font-size: var(--fui-fs-base);
  font-weight: 600;
  color: var(--fui-text-1);
}

.cm-step2-title:focus {
  outline: none;
}

.cm-inline-swap-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 26px;
  padding: 0 8px;
  border-radius: var(--fui-radius-md);
  border: 1px solid var(--fui-stroke-1);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-2);
  font-family: inherit;
  font-size: var(--fui-fs-xs);
  cursor: pointer;
}

.cm-inline-swap-btn:hover:not(:disabled) {
  border-color: var(--fui-brand);
  color: var(--fui-brand);
}

.cm-summary-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

.cm-summary-cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px 12px;
  border-radius: var(--fui-radius-md);
  border: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-2);
}

.cm-summary-label {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.cm-summary-val {
  font-size: var(--fui-fs-base);
  font-weight: 600;
  color: var(--fui-text-1);
}

.cm-summary-sub {
  font-size: var(--fui-fs-xs);
  font-weight: 400;
  color: var(--fui-text-3);
}

/* ── 风险提醒 ── */
.cm-warn-box {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px 12px;
  border-radius: var(--fui-radius-md);
  border: 1px solid var(--fui-warning-stroke);
  background: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
  font-size: var(--fui-fs-xs);
  line-height: 1.5;
}

.cm-warn-ic {
  flex-shrink: 0;
  margin-top: 2px;
}

.cm-warn-list {
  margin: 0;
  padding-left: 16px;
}

/* ── 工地迁移表格 ── */
.cm-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.cm-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.cm-section-title {
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  color: var(--fui-text-2);
}

.cm-table-wrap {
  max-height: 240px;
  overflow: auto;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
}

.cm-table {
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  font-size: var(--fui-fs-sm);
}

.cm-table thead {
  position: sticky;
  inset-block-start: 0;
  z-index: 1;
}

.cm-table th {
  padding: 8px 10px;
  text-align: left;
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  color: var(--fui-text-3);
  background: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-2);
  white-space: nowrap;
}

.cm-table th.col-bal {
  text-align: right;
}

.cm-table td {
  padding: 8px 10px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  vertical-align: top;
}

.cm-table tbody tr:last-child td {
  border-bottom: 0;
}

.cm-table tbody tr.is-conflict {
  background: var(--fui-danger-bg);
}

.cm-table .col-addr {
  width: 36%;
}

.cm-table .col-rec {
  width: 19%;
}

.cm-table .col-tel {
  width: 23%;
}

.cm-table .col-bal {
  width: 22%;
  text-align: right;
  white-space: nowrap;
}

.cm-cell-input {
  width: 100%;
  height: 30px;
  padding: 0 8px;
  border-radius: var(--fui-radius-sm);
  border: 1px solid var(--fui-stroke-1);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
}

.cm-cell-input:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: -1px;
  border-color: var(--fui-stroke-focus-1);
}

.cm-cell-input.is-invalid {
  border-color: var(--fui-danger-fg);
}

.cm-cell-err-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  margin-top: 4px;
  font-size: var(--fui-fs-xs);
  color: var(--fui-danger-fg);
}

.cm-fix-btn {
  flex-shrink: 0;
  padding: 0 6px;
  height: 20px;
  border-radius: var(--fui-radius-sm);
  border: 1px solid var(--fui-danger-stroke);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-danger-fg);
  font-family: inherit;
  font-size: var(--fui-fs-xs);
  cursor: pointer;
}

.cm-fix-btn:hover:not(:disabled) {
  background: var(--fui-danger-bg);
}

.cm-fill-hint {
  display: block;
  margin-top: 2px;
  font-size: var(--fui-fs-xs);
  color: var(--fui-brand);
}

.cm-bal-stack {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
}

.cm-bal-amt {
  font-size: var(--fui-fs-sm);
  font-weight: 600;
}

.cm-bal-sub {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

/* ── 无工地提示与附加选项 ── */
.cm-empty-ledgers {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--fui-radius-md);
  border: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-2);
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-2);
}

.cm-options-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 12px;
  border-radius: var(--fui-radius-md);
  border: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-2);
}

.cm-check-row {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-1);
  cursor: pointer;
}

.cm-check-row input[type='checkbox'] {
  accent-color: var(--fui-brand);
}

.cm-remark-preview {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.cm-danger-note {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px 12px;
  border-radius: var(--fui-radius-md);
  border: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-2);
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-2);
  line-height: 1.5;
}

.cm-danger-note :deep(svg) {
  flex-shrink: 0;
  margin-top: 2px;
  color: var(--fui-text-3);
}

.cm-error-box {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-radius: var(--fui-radius-md);
  border: 1px solid var(--fui-danger-stroke);
  background: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
  font-size: var(--fui-fs-sm);
}

/* ── 金额语义色 ── */
.is-debt {
  color: var(--fui-danger-fg);
}

.is-settled {
  color: var(--fui-text-3);
}

.is-credit {
  color: var(--fui-brand);
}

/* ── 底部按钮条 ── */
.cm-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--fui-stroke-2);
}

.cm-footer-right {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
</style>
