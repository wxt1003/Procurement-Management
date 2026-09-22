<script setup lang="ts">
/**
 * 待入库审核队列（方案 A：分组表格 + 行内录入 + 整组一键通过）。
 *
 * 为什么是分组表格而不是逐单抽屉——实测负载说了算：
 * 503 条直发记录按「日期 × 供应商」分成 341 组、分布在 71 天里，
 * 每天约 5 组 / 7 行，其中 **73% 的组只有 1 行**。为一行数据开一次抽屉，
 * 点击成本翻倍。一组就是一车货、一次点完，所以主路径是「扫一眼 → 整组通过」。
 *
 * 把每天的操作压到最少靠的是预填：实收量默认等于开单量、色号默认沿用录入时
 * 填的（没填就是 DF）、仓库默认主仓。常态下不用动手，只有实收 ≠ 开单时才录。
 */
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import Button from 'primevue/button'
import Select from 'primevue/select'
import SearchBox from '../components/common/SearchBox.vue'
import InboundRejectModal from '../components/stock/InboundRejectModal.vue'
import InboundLedgerBindModal from '../components/stock/InboundLedgerBindModal.vue'
import {
  approveInbound,
  getPendingInbound,
  getPendingInboundStats,
  rejectInbound,
} from '../services/stockInboundService'
import { getWarehouses } from '../services/stockService'
import { getAuthUser } from '../services/authSession'
import { useAppToast } from '../composables/useAppToast'
import { useDataSyncRefresh } from '../composables/useDataSyncRefresh'
import { usePermissions } from '../composables/usePermissions'
import type {
  PendingInboundGroup,
  PendingInboundLine,
  PendingInboundStats,
  StockInboundLineDto,
  Warehouse,
} from '../types'

const appToast = useAppToast()
const router = useRouter()
const { canApproveInbound } = usePermissions()
const currentUserId = computed(() => getAuthUser()?.id ?? 0)

const groups = ref<PendingInboundGroup[]>([])
const warehouses = ref<Warehouse[]>([])
const stats = ref<PendingInboundStats>({
  groupCount: 0, lineCount: 0, pendingQty: 0, rejectedLines: 0,
  draftLines: 0, legacyLines: 0, cutoverDate: '',
})

const cutoverDate = computed(() => stats.value.cutoverDate)
const legacyCount = computed(() => stats.value.legacyLines)
const loading = ref(false)
const busyKey = ref('')

const filters = reactive({ search: '', status: undefined as 'pending' | 'rejected' | undefined })

/** 行内编辑态，按 recordId 索引。不改 groups 本身，刷新时不会把用户录的值冲掉 */
interface LineDraft {
  receivedQty: string
  colorCode: string
  diffReason: string
}
const drafts = reactive<Record<number, LineDraft>>({})

const rejectVisible = ref(false)
const rejectTargets = ref<PendingInboundLine[]>([])
const bindVisible = ref(false)
const bindTarget = ref<PendingInboundLine | null>(null)

const warehouseId = ref(0)

const statusOptions = [
  { label: '待审核 + 已驳回', value: undefined },
  { label: '仅待审核', value: 'pending' as const },
  { label: '仅已驳回', value: 'rejected' as const },
]

const DIFF_REASONS = ['破损', '少发', '规格不符', '色号不符', '其他']

function draftOf(line: PendingInboundLine): LineDraft {
  if (!drafts[line.recordId]) {
    drafts[line.recordId] = {
      // 预填开单量：绝大多数情况直接就对，不用动
      receivedQty: String(line.remainingQty),
      colorCode: line.colorCode,
      diffReason: '',
    }
  }
  return drafts[line.recordId]
}

function diffOf(line: PendingInboundLine): number {
  const draft = draftOf(line)
  const actual = Number(draft.receivedQty)
  if (draft.receivedQty.trim() === '' || !Number.isFinite(actual)) return 0
  return Math.round((actual - line.remainingQty) * 10000) / 10000
}

/**
 * 提交人不得审核自己的单 —— 与「角色」无关，纯 id 比对。
 * 前端置灰只是别让人白点，真正的拦截在后端（返 403）。
 */
function isOwnSubmission(line: PendingInboundLine) {
  return line.submittedBy === currentUserId.value
}

function groupApprovable(group: PendingInboundGroup) {
  if (!canApproveInbound.value) return false
  return group.lines.some(line => line.submitStatus === 1 && !isOwnSubmission(line))
}

function approvableLines(group: PendingInboundGroup) {
  return group.lines.filter(line => line.submitStatus === 1 && !isOwnSubmission(line))
}

async function load(silent = false) {
  if (!silent) loading.value = true
  try {
    const [list, s] = await Promise.all([
      getPendingInbound({ search: filters.search || undefined, status: filters.status }),
      getPendingInboundStats(),
    ])
    groups.value = list
    stats.value = s
  } finally {
    loading.value = false
  }
}

function buildLines(lines: PendingInboundLine[]): StockInboundLineDto[] | null {
  const payload: StockInboundLineDto[] = []
  for (const line of lines) {
    const draft = draftOf(line)
    const qty = Number(draft.receivedQty)
    if (draft.receivedQty.trim() === '' || !Number.isFinite(qty) || qty <= 0) {
      appToast.warn('实收数量无效', `编号 ${line.code} 的实收量必须大于 0`, 3000)
      return null
    }
    if (qty > line.remainingQty) {
      appToast.warn('实收超量', `编号 ${line.code} 实收 ${qty} 超过开单量 ${line.remainingQty}`, 3000)
      return null
    }
    // 差异是采购对账与供应商追责的唯一依据，事后补不回来，所以必填
    if (qty !== line.remainingQty && !draft.diffReason.trim()) {
      appToast.warn('缺少差异原因', `编号 ${line.code} 实收与开单量不符，必须选择差异原因`, 3500)
      return null
    }
    payload.push({
      recordId: line.recordId,
      receivedQty: qty,
      colorCode: draft.colorCode.trim(),
      diffReason: draft.diffReason.trim(),
    })
  }
  return payload
}

async function approve(group: PendingInboundGroup, only?: PendingInboundLine) {
  const target = only ? [only] : approvableLines(group)
  if (target.length === 0) return
  if (only && isOwnSubmission(only)) {
    appToast.warn('不能审核自己提交的单据', '请由其他账号审核', 3000)
    return
  }

  const lines = buildLines(target)
  if (!lines) return

  busyKey.value = group.key
  try {
    const order = await approveInbound({ warehouseId: warehouseId.value || undefined, lines })
    const diff = order.diffQty
    appToast.success(
      '已入库',
      `${order.orderNo} · ${order.itemCount} 行 · ${order.totalQty}`
      + (diff !== 0 ? `（差异 ${diff > 0 ? '+' : ''}${diff}）` : ''),
      3500,
    )
    for (const line of target) delete drafts[line.recordId]
    await load()
  } catch (err) {
    appToast.error('入库失败', err)
  } finally {
    busyKey.value = ''
  }
}

function openReject(lines: PendingInboundLine[]) {
  const target = lines.filter(line => line.submitStatus === 1 && !isOwnSubmission(line))
  if (target.length === 0) {
    appToast.warn('没有可驳回的明细', '已驳回的行或自己提交的行不能再驳回', 3000)
    return
  }
  rejectTargets.value = target
  rejectVisible.value = true
}

async function doReject(reason: string) {
  try {
    const result = await rejectInbound(rejectTargets.value.map(l => l.recordId), reason)
    appToast.info('已驳回', `${result.rejected} 条已退回录入人修改`, 3000)
    rejectVisible.value = false
    await load()
  } catch (err) {
    appToast.error('驳回失败', err)
  }
}

function openBind(line: PendingInboundLine) {
  bindTarget.value = line
  bindVisible.value = true
}

/**
 * 按「谁要的货」跳去开销售单。只传 ledgerId——客户由账本反查，
 * 这也是后端建单时的口径，两边保持一致就不会出现挂错客户的单。
 */
function openSalesFor(line: PendingInboundLine) {
  if (!line.intendedLedgerId) return
  void router.push({ path: '/sales-orders', query: { ledgerId: String(line.intendedLedgerId) } })
}

async function onBound() {
  bindVisible.value = false
  await load(true)
}

onMounted(async () => {
  warehouses.value = await getWarehouses()
  warehouseId.value = warehouses.value.find(w => w.isDefault)?.id ?? warehouses.value[0]?.id ?? 0
  await load()
})

useDataSyncRefresh(['purchases', 'stock'], async () => { await load(true) })
</script>

<template>
  <div class="fui-inbound-workspace">
    <header class="page-bar">
      <div class="page-heading">
        <h1>待入库审核</h1>
        <p class="heading-desc">核对实收数量与色号后过账，过账即影响库存</p>
      </div>
      <div class="stat-chips">
        <div class="stat-chip">
          <span class="stat-label">待审</span>
          <span class="stat-value tnum" :class="{ 'is-warn': stats.groupCount > 0 }">{{ stats.groupCount }}</span>
          <span class="stat-label">组 / {{ stats.lineCount }} 行</span>
        </div>
        <div class="stat-chip">
          <span class="stat-label">待入库量</span>
          <span class="stat-value tnum">{{ stats.pendingQty.toLocaleString() }}</span>
        </div>
        <div v-if="stats.rejectedLines > 0" class="stat-chip">
          <span class="stat-label">已驳回</span>
          <span class="stat-value tnum is-danger">{{ stats.rejectedLines }}</span>
          <span class="stat-label">行</span>
        </div>
      </div>
    </header>

    <div class="fui-toolbar-row">
      <section class="fui-filter-card">
        <SearchBox v-model="filters.search" placeholder="搜索编号、供应商..." :debounce="300" @search="load()" />
        <Select
          v-model="filters.status" :options="statusOptions"
          option-label="label" option-value="value"
          placeholder="全部" class="fui-narrow-select" @change="load()"
        />
        <Select
          v-model="warehouseId" :options="warehouses"
          option-label="name" option-value="id"
          class="fui-narrow-select" :disabled="warehouses.length <= 1"
        />
      </section>
      <section class="fui-action-card">
        <Button size="small" severity="secondary" outlined @click="$router.push('/stock')">
          <FluentIcon name="box" :size="14" />
          <span>库存台账</span>
        </Button>
        <Button size="small" severity="secondary" outlined @click="$router.push('/purchase')">
          <FluentIcon name="receipt" :size="14" />
          <span>进货管理</span>
        </Button>
      </section>
    </div>

    <!-- 没有审核权时说明白，而不是给一堆点不动的按钮 -->
    <div v-if="!canApproveInbound" class="fui-notice">
      <FluentIcon name="shield" :size="14" />
      <span>
        你没有「<strong>审核采购入库</strong>」权限，只能查看队列。
        需要权限请让管理员在<strong>用户管理</strong>里授予。
      </span>
    </div>

    <section class="fui-list-card">
      <div class="fui-table-scroll">
        <div v-if="loading" class="fui-empty-state">
          <FluentIcon name="sync" :size="24" class="spin" />
          <span>正在加载待审队列...</span>
        </div>

        <!-- 空队列要把「为什么空」说清楚。冻结上线后存量记录全是「历史」，
             勾多少条都提交不了——不解释的话用户只会以为功能坏了 -->
        <div v-else-if="groups.length === 0" class="fui-empty-state">
          <FluentIcon name="checkmark-circle" :size="32" />
          <strong>没有待审核的入库申请</strong>

          <div class="fui-empty-flow">
            <div class="flow-step">
              <span class="flow-no">1</span>
              <div>
                <div class="flow-title">到<strong>进货管理</strong>勾选记录，点「提交入库」</div>
                <div class="flow-desc">只有<strong>草稿</strong>和<strong>已驳回</strong>、且数量为正的记录能提交</div>
              </div>
            </div>
            <div class="flow-arrow">↓</div>
            <div class="flow-step">
              <span class="flow-no">2</span>
              <div>
                <div class="flow-title">在这里核对实收量与色号，过账入库</div>
                <div class="flow-desc">
                  必须由<strong>其他账号</strong>审核——提交人不得审核自己提交的单据
                </div>
              </div>
            </div>
          </div>

          <div v-if="stats.draftLines > 0" class="fui-empty-draft">
            <FluentIcon name="arrow-upload" :size="13" />
            <span>
              进货管理里还有 <strong>{{ stats.draftLines }}</strong> 条草稿可以提交
            </span>
            <Button size="small" class="fui-btn-primary" @click="$router.push('/purchase')">
              去提交
            </Button>
          </div>

          <div class="fui-empty-note">
            <FluentIcon name="info" :size="13" />
            <span v-if="cutoverDate">
              进销存上线前（<strong>{{ cutoverDate }}</strong> 之前）的 <strong>{{ legacyCount }}</strong> 条进货记录
              已标记为「<strong>历史</strong>」，不进入库流程——它们的入库状态是人工标记的，
              没有实收量与色号，回填库存会造成账实不符。<strong>库存的起点是盘点建账。</strong>
            </span>
            <span v-else>
              进销存上线前的存量进货记录已标记为「历史」，不进入库流程。库存的起点是盘点建账。
            </span>
          </div>
        </div>

        <table v-else class="fui-inbound-table">
          <thead>
            <tr>
              <th style="width: 104px">编号</th>
              <th style="width: 88px">规格</th>
              <th class="num" style="width: 80px">开单量</th>
              <th class="num" style="width: 104px">实收量 <span class="req">*</span></th>
              <th style="width: 96px">色号</th>
              <th class="num" style="width: 76px">差异</th>
              <th style="width: 130px">差异原因</th>
              <th>要货客户</th>
              <th class="ctr" style="width: 132px">操作</th>
            </tr>
          </thead>
          <tbody>
            <template v-for="group in groups" :key="group.key">
              <!-- 组头 = 一车货 -->
              <tr class="is-group">
                <td colspan="8">
                  <span class="grp-date tnum">{{ group.date }}</span>
                  <span class="grp-supplier">{{ group.supplierName || '未填供应商' }}</span>
                  <span class="grp-meta">
                    · {{ group.lineCount }} 行 · 合计 {{ group.totalQty.toLocaleString() }}
                    <template v-if="group.lines[0]?.submittedByName">
                      · 提交人 {{ group.lines[0].submittedByName }}
                    </template>
                  </span>
                </td>
                <td class="ctr">
                  <Button
                    v-if="groupApprovable(group)"
                    size="small" class="fui-btn-primary"
                    :disabled="busyKey === group.key"
                    @click="approve(group)"
                  >
                    <FluentIcon :name="busyKey === group.key ? 'sync' : 'checkmark'" :size="13" :class="{ spin: busyKey === group.key }" />
                    <span>整组通过</span>
                  </Button>
                  <span
                    v-else-if="canApproveInbound"
                    class="grp-blocked" title="提交人不得审核自己提交的单据，请由其他账号审核"
                  >不可自审</span>
                </td>
              </tr>

              <template v-for="line in group.lines" :key="line.recordId">
                <tr :class="{ 'is-rejected': line.submitStatus === 3 }">
                  <td class="strong">{{ line.code }}</td>
                  <td class="muted">{{ line.spec }}</td>
                  <td class="num muted">{{ line.remainingQty }}</td>
                  <td class="num">
                    <input
                      v-model="draftOf(line).receivedQty"
                      class="fui-inp fui-inp--sm tnum"
                      :class="{ 'is-diff': diffOf(line) !== 0 }"
                      inputmode="decimal"
                      :disabled="line.submitStatus !== 1"
                    />
                  </td>
                  <td>
                    <input
                      v-model="draftOf(line).colorCode"
                      class="fui-inp fui-inp--sm"
                      placeholder="DF"
                      :disabled="line.submitStatus !== 1"
                    />
                  </td>
                  <td class="num" :class="diffOf(line) < 0 ? 'is-out' : (diffOf(line) > 0 ? 'is-in' : 'muted')">
                    {{ diffOf(line) === 0 ? '—' : (diffOf(line) > 0 ? `+${diffOf(line)}` : diffOf(line)) }}
                  </td>
                  <td>
                    <select
                      v-if="diffOf(line) !== 0"
                      v-model="draftOf(line).diffReason"
                      class="fui-inp fui-inp--sm"
                      :disabled="line.submitStatus !== 1"
                    >
                      <option value="">选择原因…</option>
                      <option v-for="r in DIFF_REASONS" :key="r" :value="r">{{ r }}</option>
                    </select>
                    <span v-else class="muted">—</span>
                  </td>
                  <td class="cell-ledger">
                    <button type="button" class="ledger-btn" @click="openBind(line)">
                      <template v-if="line.intendedLedgerId">
                        <FluentIcon name="link" :size="11" />
                        <span class="ledger-text">
                          {{ line.intendedCustomerName }} · {{ line.intendedLedgerAddress }}
                        </span>
                      </template>
                      <template v-else-if="line.address">
                        <FluentIcon name="location" :size="11" />
                        <span class="ledger-text is-unbound">{{ line.address }}</span>
                        <span class="ledger-tag">未绑定</span>
                      </template>
                      <template v-else>
                        <span class="ledger-text muted">未填地址</span>
                      </template>
                    </button>
                  </td>
                  <td class="ctr">
                    <div class="row-actions">
                      <Button
                        v-if="line.submitStatus === 1 && canApproveInbound && !isOwnSubmission(line)"
                        text size="small" :disabled="busyKey === group.key"
                        @click="approve(group, line)"
                      >
                        <FluentIcon name="checkmark" :size="12" />
                        <span>通过</span>
                      </Button>
                      <Button
                        v-if="line.submitStatus === 1 && canApproveInbound && !isOwnSubmission(line)"
                        text size="small" severity="danger"
                        @click="openReject([line])"
                      >
                        <FluentIcon name="dismiss" :size="12" />
                        <span>驳回</span>
                      </Button>
                      <span v-else-if="line.submitStatus === 3" class="pill pill--reject">已驳回</span>
                      <!-- 入库时登记过「这批货是谁要的」，开销售单时直接把
                           客户+地址带过去，不用录单员再翻一遍地址账本 -->
                      <Button
                        v-if="line.intendedLedgerId"
                        text size="small"
                        title="按「谁要的货」开销售单，客户与地址自动带出"
                        @click="openSalesFor(line)"
                      >
                        <FluentIcon name="cart" :size="12" />
                        <span>开单</span>
                      </Button>
                    </div>
                  </td>
                </tr>

                <tr v-if="line.submitStatus === 3 && line.rejectReason" class="is-reject-note">
                  <td colspan="9">
                    <FluentIcon name="warning" :size="12" />
                    驳回原因：{{ line.rejectReason }} —— 等待录入人修改后重新提交
                  </td>
                </tr>
              </template>
            </template>
          </tbody>
        </table>
      </div>
    </section>

    <div class="fui-footnote">
      实收量默认等于开单量、色号沿用录入时填的、仓库默认主仓——常态下扫一眼点「整组通过」即可。
      <strong>实收与开单量不符时必须选差异原因</strong>，差异是采购对账与供应商追责的唯一依据，事后补不回来。
    </div>
  </div>

  <InboundRejectModal
    :visible="rejectVisible"
    :lines="rejectTargets"
    @confirm="doReject"
    @close="rejectVisible = false"
  />

  <InboundLedgerBindModal
    :visible="bindVisible"
    :line="bindTarget"
    @bound="onBound"
    @close="bindVisible = false"
  />
</template>

<style scoped>
.fui-inbound-workspace {
  flex: 1; min-height: 0;
  display: flex; flex-direction: column; gap: 14px;
  padding: 0 20px 24px; overflow: hidden;
  background-color: var(--bg-app, #F8F8F8);
  color: var(--fui-text-2);
  font-family: var(--fui-font-base);
  -webkit-font-smoothing: antialiased;
}

.page-bar {
  min-height: 52px; margin: 0 -20px; padding: 0 20px;
  background-color: var(--fui-neutral-bg-1);
  border-bottom: 1px solid var(--fui-stroke-2);
  display: flex; align-items: center; justify-content: space-between; gap: 16px;
  flex: 0 0 auto;
}
.page-heading { display: flex; flex-direction: column; justify-content: center; gap: 2px; }
.page-heading h1 {
  margin: 0; font-size: 16px; font-weight: 600; color: var(--fui-text-1);
  line-height: 1.25; letter-spacing: -0.2px; white-space: nowrap;
}
.heading-desc { margin: 0; font-size: 11.5px; color: var(--fui-text-3); white-space: nowrap; }

.stat-chips {
  flex: 1 1 auto; display: flex; align-items: center; gap: 18px;
  padding-left: 20px; margin-left: 4px;
  border-left: 1px solid var(--fui-stroke-2);
  font-size: 12.5px; overflow: hidden; min-width: 0;
}
.stat-chip { display: flex; align-items: baseline; gap: 4px; white-space: nowrap; }
.stat-label { font-size: 11.5px; font-weight: 500; color: var(--fui-text-3); }
.stat-value {
  font-family: var(--fui-font-number); font-variant-numeric: tabular-nums;
  font-size: 13px; font-weight: 700; color: var(--fui-text-1);
}
.stat-value.is-warn { color: var(--fui-warning-fg); }
.stat-value.is-danger { color: var(--fui-danger-fg); }
.tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }

.fui-toolbar-row { display: flex; align-items: center; gap: 12px; flex-shrink: 0; }
.fui-filter-card { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.fui-action-card { flex-shrink: 0; display: flex; align-items: center; gap: 8px; }
.fui-narrow-select { width: 150px; flex-shrink: 0; }

.fui-notice {
  display: flex; align-items: flex-start; gap: 8px;
  padding: 9px 14px;
  border: 1px solid var(--fui-warning-stroke);
  border-radius: var(--fui-radius-lg, 8px);
  background: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
  font-size: 12px; line-height: 1.6; flex-shrink: 0;
}

.fui-list-card {
  flex: 1; min-height: 0;
  display: flex; flex-direction: column; overflow: hidden;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background-color: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-subtle);
}
.fui-table-scroll { flex: 1; min-height: 0; overflow: auto; }

.fui-inbound-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.fui-inbound-table thead th {
  position: sticky; top: 0; z-index: 2; padding: 7px 10px;
  background-color: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-3); font-size: 11px; font-weight: 600;
  text-align: left; white-space: nowrap;
}
.fui-inbound-table tbody td { padding: 5px 10px; border-bottom: 1px solid var(--fui-stroke-subtle); }
.fui-inbound-table .num, .fui-inbound-table th.num {
  text-align: right; font-family: var(--fui-font-number); font-variant-numeric: tabular-nums;
}
.fui-inbound-table .ctr, .fui-inbound-table th.ctr { text-align: center; }
.fui-inbound-table .muted { color: var(--fui-text-3); }
.fui-inbound-table .strong { font-weight: 600; color: var(--fui-text-1); }
.fui-inbound-table .is-in { color: var(--fui-success-fg); font-weight: 600; }
.fui-inbound-table .is-out { color: var(--fui-danger-fg); font-weight: 600; }
.req { color: var(--fui-danger-fg); }

/* 组头 = 一车货，视觉上要和明细分开 */
.fui-inbound-table tr.is-group td {
  background-color: var(--fui-neutral-bg-2);
  border-top: 1px solid var(--fui-stroke-2);
  padding: 7px 10px;
}
.grp-date { font-weight: 600; color: var(--fui-text-1); margin-right: 8px; }
.grp-supplier { font-weight: 600; color: var(--fui-text-1); }
.grp-meta { font-size: 11.5px; color: var(--fui-text-3); font-weight: 400; margin-left: 4px; }
.grp-blocked { font-size: 11px; color: var(--fui-text-3); cursor: help; }

.fui-inbound-table tr.is-rejected td { background-color: var(--fui-danger-bg); }
.fui-inbound-table tr.is-reject-note td {
  padding: 4px 10px 6px 20px;
  background-color: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
  font-size: 11.5px;
  border-bottom: 1px solid var(--fui-danger-stroke);
}

.fui-inp {
  height: 32px; padding: 0 8px; width: 100%;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-1);
  font-family: inherit; font-size: 13px; outline: none;
  transition: border-color 0.12s ease;
}
.fui-inp:focus { border-color: var(--fui-stroke-focus-1); }
.fui-inp:disabled { background: var(--fui-neutral-bg-2); color: var(--fui-text-3); }
.fui-inp--sm { height: 26px; font-size: 12px; padding: 0 6px; }
.fui-inp.tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; text-align: right; }
/* 实收 ≠ 开单时把这一格标出来，不用等提交才知道 */
.fui-inp.is-diff { border-color: var(--fui-warning-fg); background: var(--fui-warning-bg); }

.cell-ledger { max-width: 0; }
.ledger-btn {
  display: inline-flex; align-items: center; gap: 4px;
  max-width: 100%; padding: 2px 6px;
  border: none; border-radius: var(--fui-radius-md, 4px);
  background: transparent; color: var(--fui-text-2);
  font-family: inherit; font-size: 11.5px; cursor: pointer;
  overflow: hidden;
}
.ledger-btn:hover { background: var(--fui-neutral-hover); color: var(--fui-brand); }
.ledger-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ledger-text.is-unbound { color: var(--fui-text-3); }
.ledger-tag {
  flex-shrink: 0; padding: 0 5px; border-radius: 3px;
  background: var(--fui-warning-bg); color: var(--fui-warning-fg);
  font-size: 10px; font-weight: 600;
}

.row-actions { display: flex; align-items: center; justify-content: center; gap: 2px; }
.row-actions :deep(.p-button) { height: 24px; padding: 0 6px; font-size: 11px; }

.pill {
  display: inline-flex; align-items: center; height: 19px; padding: 0 8px;
  border-radius: var(--fui-radius-circular, 9999px);
  font-size: 11px; font-weight: 600; white-space: nowrap; border: 1px solid transparent;
}
.pill--reject { background: var(--fui-danger-bg); color: var(--fui-danger-fg); border-color: var(--fui-danger-stroke); }

.fui-empty-state {
  min-height: 260px; display: flex; flex-direction: column;
  align-items: center; justify-content: center; gap: 8px;
  color: var(--fui-text-3); font-size: 13px;
}
.fui-empty-state strong { color: var(--fui-text-1); font-size: 14px; }

/* 空队列的引导：把两步走画出来，比一句「暂无数据」有用得多 */
.fui-empty-flow {
  display: flex; flex-direction: column; align-items: stretch; gap: 2px;
  margin-top: 6px; max-width: 470px; width: 100%;
}
.flow-step {
  display: flex; align-items: flex-start; gap: 10px;
  padding: 9px 12px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md, 6px);
  background: var(--fui-neutral-bg-1);
  text-align: left;
}
.flow-no {
  flex-shrink: 0;
  display: inline-flex; align-items: center; justify-content: center;
  width: 20px; height: 20px; border-radius: 50%;
  background: var(--fui-brand-subtle); color: var(--fui-brand);
  font-family: var(--fui-font-number); font-size: 11px; font-weight: 700;
}
.flow-title { font-size: 12.5px; color: var(--fui-text-1); }
.flow-desc { font-size: 11px; color: var(--fui-text-3); margin-top: 2px; line-height: 1.55; }
.flow-arrow { text-align: center; color: var(--fui-text-3); font-size: 12px; line-height: 1; }

.fui-empty-draft {
  display: flex; align-items: center; gap: 8px;
  margin-top: 10px; padding: 7px 10px 7px 12px;
  border: 1px solid var(--fui-brand-border);
  border-radius: var(--fui-radius-md, 6px);
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
  font-size: 12px;
}

.fui-empty-note {
  display: flex; align-items: flex-start; gap: 7px;
  margin-top: 10px; padding: 9px 12px;
  max-width: 560px; text-align: left;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md, 6px);
  background: var(--fui-neutral-bg-2);
  color: var(--fui-text-3);
  font-size: 11.5px; line-height: 1.7;
}
.fui-empty-note strong { color: var(--fui-text-2); font-size: 11.5px; }

.fui-footnote {
  flex-shrink: 0; font-size: 11.5px; line-height: 1.7; color: var(--fui-text-3);
}

.dark .page-bar,
.dark .fui-list-card { background-color: var(--fui-neutral-bg-2); border-color: var(--fui-stroke-2); }
.dark .fui-inbound-table thead th,
.dark .fui-inbound-table tr.is-group td { background-color: var(--fui-neutral-bg-2); }

@media (max-width: 1050px) {
  .fui-inbound-workspace { overflow-y: auto; }
  .stat-chips { display: none; }
  .fui-list-card { min-height: 520px; }
}
</style>
