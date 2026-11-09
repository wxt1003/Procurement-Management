<script setup lang="ts">
/**
 * 调货开单追踪清单（2026-10-29）：销售单列表页横幅「N 笔调货没找到对应的销售单」点进来。
 * 原型见 specs/002-inventory/prototypes/direct-track.html。
 *
 * 三个页签：超时未开单（默认）/ 追踪中（还没到天数）/ 已开单 · 已忽略（近 30 天，核对有没有被别的单误划）。
 * 只有「忽略」一个操作（用户定，不做「去开单」）：看过、确认已经开过（开在别的编号或数量上）或者不用开，就移出池子。
 * 忽略错了可以在「已开单 / 已忽略」里恢复追踪。
 */
import { ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import Button from 'primevue/button'
import { getTrackPool, ignoreTrack, restoreTrack } from '../../services/salesService'
import { usePermissions } from '../../composables/usePermissions'
import { useAppToast } from '../../composables/useAppToast'
import { useColorLabel } from '../../composables/useColorLabel'
import type { DirectTrackPool, DirectTrackRow, DirectTrackTab } from '../../types'

const props = defineProps<{ visible: boolean }>()
const emit = defineEmits<{ close: []; changed: [] }>()

const { canCreateOutbound } = usePermissions()
const appToast = useAppToast()
const { colorLabel } = useColorLabel()

const tab = ref<DirectTrackTab>('due')
const pool = ref<DirectTrackPool | null>(null)
const loading = ref(false)
const busyId = ref(0)

const TABS: Array<{ value: DirectTrackTab; label: string }> = [
  { value: 'due', label: '超时未开单' },
  { value: 'open', label: '追踪中' },
  { value: 'done', label: '已开单 / 已忽略' },
]

async function load() {
  loading.value = true
  try {
    pool.value = await getTrackPool(tab.value)
  } catch (err) {
    appToast.error('追踪清单加载失败', err)
  } finally {
    loading.value = false
  }
}

watch(() => props.visible, value => {
  if (!value) return
  tab.value = 'due'
  void load()
})

function pickTab(value: DirectTrackTab) {
  if (tab.value === value) return
  tab.value = value
  void load()
}

async function act(row: DirectTrackRow, action: 'ignore' | 'restore') {
  busyId.value = row.id
  try {
    if (action === 'ignore') await ignoreTrack(row.id)
    else await restoreTrack(row.id)
    appToast.success(action === 'ignore' ? '已忽略' : '已恢复追踪', `${row.code} × ${row.qty}${row.unit}`, 2000)
    await load()
    emit('changed')
  } catch (err) {
    appToast.error(action === 'ignore' ? '忽略失败' : '恢复失败', err)
  } finally {
    busyId.value = 0
  }
}

const md = (value: string) => value.slice(5, 10)
const qtyText = (value: number) => value.toLocaleString('zh-CN')
</script>

<template>
  <Dialog
    :visible="visible" modal :draggable="false" :dismissable-mask="true"
    :style="{ width: '1000px', maxWidth: 'calc(100vw - 32px)', height: '600px', maxHeight: 'calc(100dvh - 32px)' }"
    :pt="{ content: { style: { display: 'flex', flexDirection: 'column', flex: '1', minHeight: '0', overflow: 'hidden' } } }"
    @update:visible="value => { if (!value) emit('close') }"
  >
    <template #header>
      <div class="tk-header">
        <div class="tk-title">调货开单追踪</div>
        <p class="tk-desc">
          审核入库时标了「追踪」的货。开销售单时编号和数量对上会自动划掉；入库满 {{ pool?.trackDays ?? 3 }} 天还没对上的算超时
        </p>
      </div>
    </template>

    <div class="tk-seg" role="tablist" aria-label="追踪清单">
      <button
        v-for="item in TABS" :key="item.value" type="button" role="tab"
        :aria-selected="tab === item.value" :class="{ on: tab === item.value }" @click="pickTab(item.value)"
      >
        {{ item.label }}
        <span class="tk-n tnum" :class="{ 'is-warn': item.value === 'due' && (pool?.counts.due ?? 0) > 0 }">{{ pool?.counts[item.value] ?? 0 }}</span>
      </button>
    </div>

    <div class="tk-scroll">
      <div v-if="loading && !pool" class="tk-empty">
        <FluentIcon name="sync" :size="20" class="spin" />
        <span>正在加载…</span>
      </div>
      <div v-else-if="!pool?.rows.length" class="tk-empty">
        <span>{{ tab === 'due' ? '都处理完了，横幅会自己消失' : '没有记录' }}</span>
      </div>
      <table v-else class="tk-table">
        <thead>
          <tr>
            <th style="width: 64px">入库</th>
            <th style="width: 120px">供货商</th>
            <th>编号 / 规格</th>
            <th style="width: 72px">色号</th>
            <th style="width: 90px" class="num">数量</th>
            <th style="width: 200px">送货地址</th>
            <th :style="{ width: tab === 'done' && canCreateOutbound ? '206px' : '170px' }">{{ tab === 'done' ? '结果' : '已过' }}</th>
            <th v-if="canCreateOutbound" :style="{ width: tab === 'done' ? '48px' : '84px' }"></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in pool.rows" :key="row.id">
            <td class="tnum" :title="row.pooledAt">{{ md(row.pooledAt) }}</td>
            <td class="tk-ellipsis" :title="row.supplierName">{{ row.supplierName || '—' }}</td>
            <td class="tk-ellipsis" :title="`${row.code} ${row.spec}`">
              <b class="tnum">{{ row.code }}</b> <span class="muted">{{ row.spec }}</span>
            </td>
            <td class="tnum">{{ colorLabel(row.colorCode) }}</td>
            <td class="num tnum"><b>{{ qtyText(row.qty) }}</b> <span class="muted">{{ row.unit }}</span></td>
            <td class="tk-ellipsis" :class="{ muted: !row.address }" :title="row.address">{{ row.address || '—' }}</td>
            <td>
              <template v-if="tab === 'done'">
                <span v-if="row.status === 'MATCHED'" class="tk-st tk-st--hit" :title="row.matchedAt">{{ md(row.matchedAt) }} 开单 {{ row.matchedOrderNo }}</span>
                <span v-else class="tk-st tk-st--ign" :title="row.closedAt">{{ md(row.closedAt) }} {{ row.closedByName || '' }} 忽略</span>
              </template>
              <span v-else class="tnum" :class="row.due ? 'tk-due' : 'muted'">{{ row.ageDays }} 天</span>
            </td>
            <td v-if="canCreateOutbound" class="ctr">
              <Button
                v-if="tab !== 'done'" size="small" severity="secondary" outlined
                :disabled="busyId === row.id" @click="act(row, 'ignore')"
              >忽略</Button>
              <Button
                v-else-if="row.status === 'IGNORED'" size="small" severity="secondary" text
                v-tooltip.top="'恢复追踪'" aria-label="恢复追踪"
                :disabled="busyId === row.id" @click="act(row, 'restore')"
              >
                <template #icon><FluentIcon name="arrow-undo" :size="16" /></template>
              </Button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <p class="tk-foot">
      <template v-if="tab === 'done'">近 30 天被划掉或忽略的记录，用来核对有没有被别的单误划。</template>
      <template v-else>数量不一样（破损、多拿）或开在别的编号上，不会自动划掉；核对已经开过单、或者不用开，点「忽略」。</template>
    </p>
  </Dialog>
</template>

<style scoped>
.tk-header { min-width: 0; }
.tk-title { font-size: var(--fui-fs-lg); font-weight: 600; line-height: 22px; color: var(--fui-text-1); }
.tk-desc { margin: 2px 0 0; font-size: var(--fui-fs-sm); line-height: 18px; color: var(--fui-text-3); }

.tk-seg { display: inline-flex; align-self: flex-start; flex-shrink: 0; gap: 2px; padding: 2px; margin-bottom: 12px; border-radius: var(--fui-radius-md); background: var(--fui-neutral-bg-3); }
.tk-seg button {
  height: 24px; padding: 0 10px; border: 0; border-radius: var(--fui-radius-sm); background: transparent;
  color: var(--fui-text-2); font: inherit; font-size: var(--fui-fs-sm); cursor: pointer; white-space: nowrap;
}
.tk-seg button.on { background: var(--fui-neutral-bg-1); color: var(--fui-text-1); font-weight: 600; }
.tk-n { margin-left: 4px; color: var(--fui-text-3); font-weight: 400; }
.tk-n.is-warn { color: var(--fui-warning-fg); font-weight: 600; }

.tk-scroll { flex: 1; min-height: 0; overflow-y: auto; border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-md); }
.tk-table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: var(--fui-fs-sm); }
.tk-table th {
  position: sticky; top: 0; z-index: 1; height: 28px; padding: 0 8px; text-align: left;
  background: var(--fui-neutral-bg-2); border-bottom: 1px solid var(--fui-stroke-2);
  font-size: var(--fui-fs-xs); font-weight: 500; color: var(--fui-text-3); white-space: nowrap;
}
.tk-table td { height: 40px; padding: 0 8px; border-bottom: 1px solid var(--fui-stroke-subtle); color: var(--fui-text-1); }
.tk-table tbody tr:last-child td { border-bottom: none; }
.tk-table tbody tr:hover td { background: var(--fui-neutral-hover); }
.tk-table .num { text-align: right; }
.tk-table .ctr { text-align: center; }
.tk-ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.muted { color: var(--fui-text-3); }
.tk-due { color: var(--fui-warning-fg); font-weight: 600; }
.tk-st {
  display: inline-flex; align-items: center; max-width: 100%; height: 20px; padding: 0 6px; border-radius: var(--fui-radius-sm);
  font-size: var(--fui-fs-xs); font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.tk-st--hit { background: var(--fui-success-bg); color: var(--fui-success-fg); }
.tk-st--ign { background: var(--fui-neutral-bg-3); color: var(--fui-text-3); }
.tk-empty {
  display: flex; align-items: center; justify-content: center; gap: 8px; height: 100%;
  font-size: var(--fui-fs-sm); color: var(--fui-text-3);
}
.tk-foot { flex-shrink: 0; margin: 10px 0 0; font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
</style>
