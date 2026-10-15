<script setup lang="ts">
/**
 * 定金抵扣：挑一笔「待抵扣」的定金（2026-10-15）。出库单在「添加费用」里选「定金抵扣」时弹出。
 *
 * 界面复用欠款台账的「选择待抵扣定金」弹窗（common/DepositPickerDialog），这里只管数据：
 * · 载入待抵扣定金，去掉同一张单其他行已经选了的；
 * · 按本单地址、收货人、电话匹配排序（和台账同一套打分，domain/depositMatch.ts），对得上的标「匹配」；
 * · 整笔抵扣：比本单可抵金额（货款 + 其余费用）大的灰掉不能选。
 * 选定后存草稿时定金就被占用（状态改成已抵扣），占用在后端做（db/salesDeposit.ts）。
 *
 * 用弹窗不用 Popover：Popover 遇到页面滚动、外部点击都会自己关，从费用名称下拉选中后由代码打开时会一闪就关。
 */
import { computed, ref } from 'vue'
import DepositPickerDialog from '../common/DepositPickerDialog.vue'
import { getDeposits } from '../../services/depositService'
import { depositMatchScore, depositMatchesSearch } from '../../domain/depositMatch'
import { formatMoney, tryMoneyToCents } from '../../utils/money'
import { useAppToast } from '../../composables/useAppToast'
import type { DepositRecord } from '../../types'

const props = defineProps<{
  /** 本单可抵金额（分）：货款 + 其余费用，定金不能超过它 */
  limitCents: number
  /** 同一张单其他行已经选了的定金，不再列出 */
  excludeIds: number[]
  /** 用来排序的本单地址、收货人、电话 */
  match: { address: string; recipient: string; phone: string }
}>()

const emit = defineEmits<{ pick: [deposit: DepositRecord]; close: [] }>()

const appToast = useAppToast()
const visible = ref(false)
const loading = ref(false)
const search = ref('')
const selected = ref<DepositRecord | null>(null)
const deposits = ref<DepositRecord[]>([])

const yuan = (cents: number) => `¥${formatMoney(cents / 100)}`
const centsOf = (record: DepositRecord) => tryMoneyToCents(record.depositAmount) ?? 0
const target = computed(() => ({ address: props.match.address, contact: props.match.recipient, phone: props.match.phone }))
const tooBig = (record: DepositRecord) => centsOf(record) > props.limitCents

const rows = computed(() => {
  const excluded = new Set(props.excludeIds)
  return deposits.value
    .filter(record => !excluded.has(record.id) && depositMatchesSearch(record, search.value))
    .map(record => ({ record, score: depositMatchScore(record, target.value) }))
    // 匹配度高的在前；同分里能用的在前；再保持接口的日期倒序
    .sort((x, y) => y.score - x.score || Number(tooBig(x.record)) - Number(tooBig(y.record)))
    .map(row => row.record)
})

const subtitle = computed(() =>
  `本单最多可抵 ${yuan(Math.max(0, props.limitCents))}。定金只能整笔抵扣，保存草稿后即被本单占用`)
const disabledReason = (record: DepositRecord) => (tooBig(record) ? '超过本单金额，不能整笔抵扣' : '')
const isMatched = (record: DepositRecord) => depositMatchScore(record, target.value) > 0

async function show() {
  search.value = ''
  selected.value = null
  visible.value = true
  loading.value = true
  try {
    deposits.value = await getDeposits('', 'PENDING_DEDUCTION')
  } catch (err) {
    appToast.error('定金列表加载失败', err)
  } finally {
    loading.value = false
  }
}

/** 收起弹窗，不算「没挑就关」（删行时用） */
function hide() {
  visible.value = false
}

defineExpose({ show, hide })

function apply(row = selected.value) {
  if (!row || tooBig(row)) return
  visible.value = false
  emit('pick', row)
}

function cancel() {
  visible.value = false
  // 没挑就关掉：交给父组件决定要不要撤回刚选的「定金抵扣」
  emit('close')
}
</script>

<template>
  <DepositPickerDialog
    v-model:search="search" v-model:selected="selected"
    :visible="visible" :loading="loading" :rows="rows"
    :subtitle="subtitle" apply-label="抵扣到本单"
    :disabled-reason="disabledReason" :is-matched="isMatched"
    @close="cancel" @apply="apply"
  />
</template>
