<script setup lang="ts">
/**
 * 销售单据的「送货地址」选择器（出库单、退货单共用）。原型见 specs/002-inventory/prototypes/sales-v3.html v3.3。
 *
 * 业务上是拿地址或电话找人，不是先想到客户名，所以**地址是主入口**：在全部地址里搜，
 * 每项两行——地址 / 客户 · 收货人 · 电话；地址、收货人、两个电话、客户名都能搜。
 * 选中后由父组件反推客户（地址只属于一个客户）。
 *
 * **不整表加载**：地址账本会有几百上千个。下拉展开和输入关键字时才向后端要前 30 条
 * （`/api/sales-orders/ledgers`），输入停 250ms 后发请求，过期的响应丢弃。
 *
 * 已经选了客户时默认只搜他名下的，顶上有「显示全部客户的地址」可以放开；客户一换，范围回到「只看他名下」。
 *
 * 已归档的地址：出库单不列（归档账本记不了欠款，库存却照扣，选中就是死局；后端建单也会拦），
 * 退货单列出来并标注（退货本身没问题，只是冲减欠款那一步会失败）。
 * 已经选中的地址由父组件传 `selected`，不受这条限制——草稿挂的账本后来被归档了，也得显示得出来。
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import FbSearchSelect from '../frappe/FbSearchSelect.vue'
import { searchSalesLedgers } from '../../services/salesService'
import type { SalesLedgerOption } from '../../types'

const PAGE_SIZE = 30
const DEBOUNCE_MS = 250

const props = withDefaults(defineProps<{
  /** 当前选中的地址（未选传 null） */
  selected: SalesLedgerOption | null
  /** 已选的客户 id，0 = 未选 */
  customerId: number
  /** 已选客户的名字，只用于下拉顶上的说明 */
  customerName?: string
  /** 是否列出已归档的地址（退货单 true，出库单 false） */
  includeArchived?: boolean
  /** 不列系统内置的「散客」地址（出库单有专门的散客入口，退货单要列出来） */
  excludeWalkIn?: boolean
  disabled?: boolean
}>(), {
  customerName: '',
  includeArchived: false,
  excludeWalkIn: false,
  disabled: false,
})

const emit = defineEmits<{ pick: [ledger: SalesLedgerOption | null] }>()

const selectRef = ref<InstanceType<typeof FbSearchSelect> | null>(null)
const results = ref<SalesLedgerOption[]>([])
const loading = ref(false)
const showAll = ref(false)
let query = ''
let timer: ReturnType<typeof setTimeout> | undefined
let requestSeq = 0

const scoped = computed(() => Boolean(props.customerId) && !showAll.value)
/** 取满一页说明后面可能还有 */
const maybeMore = computed(() => results.value.length >= PAGE_SIZE)

// 换客户：范围回到「只搜他名下」，上一个范围的结果作废（下次展开会重新取）
watch(() => props.customerId, () => {
  showAll.value = false
  results.value = []
})

function searchAll() {
  showAll.value = true
  void fetchNow()
}

async function fetchNow() {
  clearTimeout(timer)
  const seq = ++requestSeq
  loading.value = true
  const rows = await searchSalesLedgers({
    keyword: query,
    customerId: scoped.value ? props.customerId : undefined,
    includeArchived: props.includeArchived,
    excludeWalkIn: props.excludeWalkIn,
    limit: PAGE_SIZE,
  })
  if (seq !== requestSeq) return
  results.value = rows
  loading.value = false
}

function onSearch(next: string) {
  query = next
  clearTimeout(timer)
  // 展开下拉（或清空关键字）立刻取；打字则等停一下
  if (next === '') void fetchNow()
  else {
    loading.value = true
    timer = setTimeout(fetchNow, DEBOUNCE_MS)
  }
}

const options = computed(() => results.value.map(l => {
  const customer = l.customer?.trim() || ''
  const recipient = l.recipient?.trim() || ''
  // 已经限定在某位客户名下时，地址若有独立收货人就只显示收货人，不再重复列客户姓名；
  // 未选客户或切换为「搜全部客户的地址」时仍保留客户姓名以便区分归属。
  const personParts = scoped.value
    ? [recipient || customer]
    : [customer, recipient && recipient !== customer ? recipient : '']
  return {
    label: l.address,
    value: l.id,
    subtext: [
      l.status === 'ARCHIVED' ? '已归档' : '',
      ...personParts,
      l.recipientPhone || l.phone,
    ].filter(Boolean).join(' · '),
  }
}))

function onPick(value: unknown) {
  const id = Number(value) || 0
  emit('pick', id ? (results.value.find(l => l.id === id) ?? null) : null)
}

onBeforeUnmount(() => clearTimeout(timer))

defineExpose({ focus: () => selectRef.value?.focus() })
</script>

<template>
  <FbSearchSelect
    ref="selectRef"
    :model-value="selected?.id ?? null"
    :selected-label="selected?.address"
    :options="options"
    :allow-custom="false"
    :disabled="disabled"
    :loading="loading"
    remote
    stacked
    placeholder="输入地址、电话、收货人或客户名搜索…"
    search-placeholder="输入地址、电话、收货人或客户名…"
    @search="onSearch"
    @update:model-value="onPick"
  >
    <template #dropdown-header>
      <div v-if="scoped" class="sls-note">
        <span>只搜「{{ customerName }}」名下的地址</span>
        <button type="button" class="sls-link" @click="searchAll">搜全部客户的地址</button>
      </div>
      <div v-else-if="customerId" class="sls-note">已搜全部客户的地址；选别的客户的地址会一并切换客户</div>
      <div v-if="maybeMore" class="sls-note">只显示前 {{ PAGE_SIZE }} 个，继续输入缩小范围</div>
    </template>
  </FbSearchSelect>
</template>

<style scoped>
.sls-note {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 10px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  background: var(--fui-neutral-bg-2);
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}
.sls-link {
  padding: 0;
  border: none;
  background: transparent;
  color: var(--fui-brand);
  font: inherit;
  cursor: pointer;
}
.sls-link:hover { text-decoration: underline; }
</style>
