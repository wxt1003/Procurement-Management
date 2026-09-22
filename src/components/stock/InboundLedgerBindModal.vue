<script setup lang="ts">
/**
 * 把进货记录绑定到「要货客户」的地址账本。
 *
 * 进货记录上的 address 只是**字符串线索**——实测 447 条有地址的记录里只有
 * 147 条（33%）能精确匹配到现有账本。所以自动匹配不能是唯一路径：
 * 这里给出候选，人工确认一次写进 intended_ledger_id，此后以外键为准，
 * 不再依赖字符串重新匹配。
 *
 * 绑定之后，M3 开销售单时客户/地址/收货人/电话可以直接预填。
 */
import { ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import Button from 'primevue/button'
import { bindIntendedLedger, suggestLedgers } from '../../services/stockInboundService'
import { useAppToast } from '../../composables/useAppToast'
import type { LedgerSuggestion, PendingInboundLine } from '../../types'

const props = defineProps<{
  visible: boolean
  line: PendingInboundLine | null
}>()

const emit = defineEmits<{ bound: []; close: [] }>()

const appToast = useAppToast()
const keyword = ref('')
const suggestions = ref<LedgerSuggestion[]>([])
const loading = ref(false)
const saving = ref(false)

watch(() => props.visible, async (open) => {
  if (!open || !props.line) return
  keyword.value = props.line.address
  await search()
})

async function search() {
  loading.value = true
  try {
    suggestions.value = await suggestLedgers(keyword.value)
  } finally {
    loading.value = false
  }
}

async function bind(ledgerId: number | null) {
  if (!props.line || saving.value) return
  saving.value = true
  try {
    await bindIntendedLedger(props.line.recordId, ledgerId)
    appToast.success(ledgerId ? '已绑定要货客户' : '已解除绑定', props.line.code, 2000)
    emit('bound')
  } catch (err) {
    appToast.error('绑定失败', err)
  } finally {
    saving.value = false
  }
}

function onUpdateVisible(v: boolean) {
  if (!v) emit('close')
}
</script>

<template>
  <Dialog
    :visible="visible"
    @update:visible="onUpdateVisible"
    modal
    :style="{ width: '560px' }"
    :draggable="false"
    :dismissable-mask="true"
  >
    <template #header>
      <div class="ilb-head">
        <span class="ilb-head-icon"><FluentIcon name="link" :size="20" /></span>
        <div>
          <div class="ilb-head-title">绑定要货客户</div>
          <div class="ilb-head-sub" v-if="line">
            {{ line.code }} · {{ line.spec }} · {{ line.remainingQty }} {{ line.unit }}
          </div>
        </div>
      </div>
    </template>

    <div class="ilb-body" v-if="line">
      <div class="ilb-note">
        进货记录上的地址只是<strong>字符串线索</strong>，绑定后以账本外键为准。
        绑一次永久生效，M3 开销售单时可直接带出客户、地址、收货人与电话。
      </div>

      <div class="ilb-search">
        <input
          v-model="keyword" class="ilb-inp"
          placeholder="按地址搜索账本..."
          @keydown.enter.prevent="search"
        />
        <Button size="small" severity="secondary" outlined :disabled="loading" @click="search">
          <FluentIcon :name="loading ? 'sync' : 'search'" :size="13" :class="{ spin: loading }" />
          <span>搜索</span>
        </Button>
      </div>

      <div v-if="line.intendedLedgerId" class="ilb-current">
        <span class="ilb-current-label">当前绑定</span>
        <span class="ilb-current-text">
          {{ line.intendedCustomerName }} · {{ line.intendedLedgerAddress }}
        </span>
        <Button text size="small" severity="danger" :disabled="saving" @click="bind(null)">
          <FluentIcon name="dismiss" :size="12" />
          <span>解除</span>
        </Button>
      </div>

      <div class="ilb-list">
        <div v-if="loading" class="ilb-state">
          <FluentIcon name="sync" :size="18" class="spin" /><span>搜索中...</span>
        </div>

        <div v-else-if="suggestions.length === 0" class="ilb-state">
          <span>
            没有匹配的地址账本。可以改关键词再搜，或先到<strong>地址账本</strong>建一个。
          </span>
        </div>

        <button
          v-for="item in suggestions" :key="item.id"
          type="button" class="ilb-opt"
          :class="{ 'is-current': item.id === line.intendedLedgerId }"
          :disabled="saving"
          @click="bind(item.id)"
        >
          <div class="ilb-opt-main">
            <div class="ilb-opt-addr">
              {{ item.address }}
              <span v-if="item.exact" class="ilb-exact">完全一致</span>
            </div>
            <div class="ilb-opt-sub">
              {{ item.customerName || '未挂客户' }}
              <template v-if="item.recipient"> · 收货人 {{ item.recipient }}</template>
            </div>
          </div>
          <FluentIcon v-if="item.id === line.intendedLedgerId" name="checkmark" :size="14" />
        </button>
      </div>
    </div>

    <template #footer>
      <div class="ilb-footer">
        <Button label="关闭" severity="secondary" outlined size="small" @click="emit('close')" />
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
.ilb-head { display: flex; align-items: center; gap: 12px; }
.ilb-head-icon {
  display: inline-flex; align-items: center; justify-content: center;
  width: 36px; height: 36px; flex-shrink: 0;
  border-radius: 10px; background: var(--fui-brand, #0F6CBD); color: #fff;
}
.ilb-head-title { font-size: 16px; font-weight: 600; color: var(--fui-text-1); line-height: 24px; }
.ilb-head-sub { font-size: 12px; color: var(--fui-text-3); line-height: 18px; }

.ilb-body { display: flex; flex-direction: column; gap: 12px; }

.ilb-note {
  padding: 9px 12px;
  border-radius: var(--fui-radius-md, 6px);
  background: var(--fui-info-bg);
  border: 1px solid var(--fui-info-stroke);
  color: var(--fui-text-2);
  font-size: 11.5px; line-height: 1.65;
}

.ilb-search { display: flex; gap: 8px; align-items: center; }
.ilb-inp {
  flex: 1; height: 32px; padding: 0 9px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-1);
  font-family: inherit; font-size: 13px; outline: none;
}
.ilb-inp:focus { border-color: var(--fui-stroke-focus-1); }

.ilb-current {
  display: flex; align-items: center; gap: 8px;
  padding: 7px 10px;
  border: 1px solid var(--fui-success-stroke);
  border-radius: var(--fui-radius-md, 6px);
  background: var(--fui-success-bg);
  font-size: 12px;
}
.ilb-current-label {
  flex-shrink: 0; font-size: 11px; font-weight: 600; color: var(--fui-success-fg);
}
.ilb-current-text {
  flex: 1; min-width: 0; color: var(--fui-text-1);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}

.ilb-list {
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md, 6px);
  max-height: 280px; overflow: auto;
}
.ilb-state {
  display: flex; align-items: center; justify-content: center; gap: 8px;
  padding: 28px 16px; text-align: center;
  color: var(--fui-text-3); font-size: 12.5px; line-height: 1.6;
}

.ilb-opt {
  display: flex; align-items: center; gap: 10px; width: 100%;
  padding: 8px 11px; text-align: left;
  border: none; border-bottom: 1px solid var(--fui-stroke-subtle);
  background: transparent; color: var(--fui-text-1);
  font-family: inherit; cursor: pointer;
  transition: background-color 0.12s ease;
}
.ilb-opt:last-child { border-bottom: none; }
.ilb-opt:hover:not(:disabled) { background: var(--fui-neutral-hover); }
.ilb-opt.is-current { background: var(--fui-brand-subtle); color: var(--fui-brand); }
.ilb-opt:disabled { opacity: 0.55; cursor: not-allowed; }

.ilb-opt-main { flex: 1; min-width: 0; }
.ilb-opt-addr {
  font-size: 13px; font-weight: 500;
  display: flex; align-items: center; gap: 6px;
}
.ilb-exact {
  flex-shrink: 0; padding: 0 6px; border-radius: 3px;
  background: var(--fui-success-bg); color: var(--fui-success-fg);
  font-size: 10px; font-weight: 600;
}
.ilb-opt-sub { font-size: 11px; color: var(--fui-text-3); margin-top: 1px; }

.ilb-footer { display: flex; justify-content: flex-end; width: 100%; }
</style>
