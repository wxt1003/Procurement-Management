<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import type { PurchaseOrderItem, PurchasePickup } from '../../types'

const props = defineProps<{
  target: PurchaseOrderItem | null
  pickups: PurchasePickup[]
  saving: boolean
}>()

const emit = defineEmits<{
  close: []
  confirm: [payload: { qty: number; date: string; remark: string }]
  undo: [pickupId: number]
}>()

function todayIso() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

const qty = ref<number | null>(null)
const date = ref(todayIso())
const remark = ref('')
const error = ref('')

const remaining = computed(() => props.target?.remainingQty ?? 0)
/** 已经提完的编号只能翻流水/撤销，录入区整块收起来 */
const readonlyMode = computed(() => !!props.target && remaining.value <= 0)
const unit = computed(() => props.target?.unit ?? '')
const entered = computed(() => Number(qty.value) || 0)
const exceeds = computed(() => entered.value > remaining.value)
/** 本次提完之后还剩多少 —— 确认前就把结果摆出来，省得心算 */
const afterRemaining = computed(() => Math.max(0, remaining.value - entered.value))
const willClear = computed(() => entered.value > 0 && !exceeds.value && afterRemaining.value === 0)

const pickedPercent = computed(() => {
  const total = props.target?.qty ?? 0
  if (!total) return 0
  return Math.min(100, ((props.target?.pickedQty ?? 0) / total) * 100)
})

/** 本次提货在进度条上的增量段，和已提部分拼成一整条 */
const pendingPercent = computed(() => {
  const total = props.target?.qty ?? 0
  if (!total || exceeds.value) return 0
  return Math.min(100 - pickedPercent.value, (entered.value / total) * 100)
})

const ownPickups = computed(() =>
  props.target ? props.pickups.filter(pickup => pickup.recordId === props.target!.id) : [])

// 每次打开都把默认值填满剩余量——绝大多数时候是一次提完。
// 撤销提货后父级会换上新的 item 对象，这里同样会跑一遍，剩余量即时跟上；
// 但换的还是同一个编号时就别清掉已经填好的日期和备注。
let lastTargetId: number | null = null
watch(() => props.target, target => {
  if (!target) {
    lastTargetId = null
    return
  }
  const sameItem = lastTargetId === target.id
  lastTargetId = target.id
  qty.value = target.remainingQty > 0 ? target.remainingQty : null
  if (!sameItem) {
    date.value = todayIso()
    remark.value = ''
  }
  error.value = ''
})

function fillRemaining() {
  qty.value = remaining.value > 0 ? remaining.value : null
  error.value = ''
}

function submit() {
  if (!(entered.value > 0)) {
    error.value = '提货数量必须大于 0'
    return
  }
  if (exceeds.value) {
    error.value = `本编号只剩 ${formatQty(remaining.value)} 未提`
    return
  }
  error.value = ''
  emit('confirm', { qty: entered.value, date: date.value, remark: remark.value.trim() })
}

function formatQty(value: number) {
  return Number(value ?? 0).toLocaleString('zh-CN', { maximumFractionDigits: 2 })
}
</script>

<template>
  <Dialog
    :visible="!!props.target"
    modal
    :style="{ width: '520px', maxWidth: 'calc(100vw - 32px)' }"
    :draggable="false"
    :dismissable-mask="!props.saving"
    :closable="!props.saving"
    class="fui-payment-dialog pickup-dialog"
    @update:visible="(visible: boolean) => { if (!visible) emit('close') }"
  >
    <template #header>
      <div class="fui-dialog-header">
        <div class="fui-header-badge">
          <FluentIcon name="box" :size="18" />
        </div>
        <div class="fui-header-text">
          <div class="fui-title">{{ readonlyMode ? '提货记录' : '登记提货' }}</div>
          <p class="fui-desc">
            {{ readonlyMode
              ? '本编号已全部提完，可在下方流水里撤销某次提货'
              : '记录本次从供货商实际拉走的数量，剩余量自动结转' }}
          </p>
        </div>
      </div>
    </template>

    <div v-if="props.target" class="fui-dialog-body pickup-body">
      <!-- ① 主视觉：这个编号还剩多少 -->
      <section class="pickup-hero">
        <div class="pickup-hero-top">
          <div class="pickup-ident">
            <span class="pickup-code tnum">{{ props.target.code }}</span>
            <span class="pickup-spec">
              {{ props.target.spec || '未填规格' }}<template v-if="unit"> · {{ unit }}</template>
            </span>
          </div>
          <div class="pickup-remaining">
            <span class="pickup-remaining-num tnum">{{ formatQty(remaining) }}</span>
            <span class="pickup-remaining-label">未提 {{ unit }}</span>
          </div>
        </div>

        <div class="pickup-track">
          <div class="pickup-track-picked" :style="{ width: `${pickedPercent}%` }"></div>
          <div class="pickup-track-pending" :style="{ width: `${pendingPercent}%` }"></div>
        </div>

        <div class="pickup-legend">
          <span><i class="dot is-picked"></i>已提 <strong class="tnum">{{ formatQty(props.target.pickedQty) }}</strong></span>
          <span v-if="pendingPercent > 0"><i class="dot is-pending"></i>本次 <strong class="tnum">{{ formatQty(entered) }}</strong></span>
          <span class="pickup-legend-total">开单 <strong class="tnum">{{ formatQty(props.target.qty) }}</strong></span>
        </div>
      </section>

      <!-- ② 本次提货（提完了就不再显示录入区） -->
      <section v-if="!readonlyMode" class="pickup-form">
        <label class="pickup-qty-field" for="pickup-qty">
          <span class="pickup-qty-label">
            <span class="po-field-label required">本次提货数量</span>
            <button
              type="button"
              class="po-inline-link"
              :disabled="props.saving || remaining <= 0"
              @click.prevent="fillRemaining"
            >
              全部提货
            </button>
          </span>
          <div class="pickup-qty-box" :class="{ 'is-invalid': exceeds }">
            <input
              id="pickup-qty"
              v-model.number="qty"
              type="number"
              min="0"
              step="any"
              class="tnum"
              :disabled="props.saving"
              autofocus
              @keydown.enter.prevent="submit"
            />
            <span class="pickup-qty-unit">{{ unit || '件' }}</span>
          </div>
        </label>

        <p v-if="exceeds" class="po-field-error" role="alert">
          超出剩余量 {{ formatQty(entered - remaining) }}，本编号只剩 {{ formatQty(remaining) }} 未提
        </p>
        <p v-else-if="willClear" class="pickup-result is-clear" role="status">
          <FluentIcon name="checkmark" :size="13" /> 提完后本编号结清
        </p>
        <p v-else-if="entered > 0" class="pickup-result" role="status">
          提完后还剩 <strong class="tnum">{{ formatQty(afterRemaining) }}</strong> {{ unit }} 存在供货商处
        </p>

        <div class="pickup-field-row">
          <label class="po-field" for="pickup-date">
            <span class="po-field-label">提货日期</span>
            <input id="pickup-date" v-model="date" type="date" class="fb-input" :disabled="props.saving" />
          </label>
          <label class="po-field is-grow" for="pickup-remark">
            <span class="po-field-label">备注</span>
            <input
              id="pickup-remark"
              v-model="remark"
              type="text"
              class="fb-input"
              placeholder=""
              :disabled="props.saving"
              @keydown.enter.prevent="submit"
            />
          </label>
        </div>

        <p v-if="error" class="po-field-error" role="alert">{{ error }}</p>
      </section>

      <!-- ③ 提货流水 -->
      <p v-if="readonlyMode && !ownPickups.length" class="pickup-result" role="status">
        没有找到这个编号的提货流水
      </p>
      <section v-if="ownPickups.length" class="pickup-history">
        <div class="pickup-history-hd">
          <FluentIcon name="history" :size="13" />
          <span>提货流水</span>
          <span class="pickup-history-count">{{ ownPickups.length }} 次</span>
        </div>
        <ul class="pickup-timeline">
          <li v-for="pickup in ownPickups" :key="pickup.id" class="pickup-timeline-item">
            <span class="pickup-timeline-dot"></span>
            <span class="pickup-timeline-date tnum">{{ pickup.date }}</span>
            <span class="pickup-timeline-qty tnum">{{ formatQty(pickup.qty) }} {{ unit }}</span>
            <span class="pickup-timeline-remark" :title="pickup.remark">{{ pickup.remark || '—' }}</span>
            <button
              type="button"
              class="pickup-timeline-undo"
              title="撤销这次提货"
              :aria-label="`撤销 ${pickup.date} 提货 ${pickup.qty}`"
              :disabled="props.saving"
              @click="emit('undo', pickup.id)"
            >
              <FluentIcon name="arrow-undo" :size="12" />
            </button>
          </li>
        </ul>
      </section>
    </div>

    <template #footer>
      <button type="button" class="fb-btn" :disabled="props.saving" @click="emit('close')">
        {{ readonlyMode ? '关闭' : '取消' }}
      </button>
      <button
        v-if="!readonlyMode"
        type="button"
        class="fb-btn primary"
        :disabled="props.saving || remaining <= 0 || exceeds"
        @click="submit"
      >
        <FluentIcon v-if="props.saving" name="sync" :size="14" class="spin" />
        确认提货
      </button>
    </template>
  </Dialog>
</template>
