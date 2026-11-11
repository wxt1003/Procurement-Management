<script setup lang="ts">
/**
 * 单据页点「打印」先弹的小窗：四联（针式）/ PDF / JPG 三选一，默认上次用的方式。
 * 原型 prototypes/print-dotmatrix.html 第 ② 屏。
 *
 * 四联要选打印机（记住）；勾「下次直接用这个方式」后点打印就直接走，
 * 要改回来到「设置 → 单据打印 → 四联针式排版」里把「打印前询问方式」打开。
 */
import { computed, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import Select from 'primevue/select'
import Button from 'primevue/button'
import { canExportJpg, canPrintSilently, listPrinters, type PrintChoice, type PrintMode } from '../../composables/useDotMatrixPrint'
import type { DesktopPrinter } from '../../../electron/remoteConfigContract'

const props = defineProps<{
  visible: boolean
  /** 单号，弹窗标题用 */
  orderNo: string
  /** 一行概况：类型 · 客户 · 几行 · 金额 */
  summary: string
  /** 四联要打几页 */
  pageCount: number
  choice: PrintChoice
  busy?: boolean
  /** Independent printing: choices live in memory, no persistence UI or placeholders. */
  ephemeral?: boolean
}>()

const emit = defineEmits<{
  'update:visible': [value: boolean]
  confirm: [choice: PrintChoice]
}>()

const draft = ref<PrintChoice>({ ...props.choice })
const printers = ref<DesktopPrinter[]>([])
const silent = canPrintSilently()
const jpgOk = canExportJpg()

watch(() => props.visible, async open => {
  if (!open) return
  draft.value = { ...props.choice }
  printers.value = await listPrinters()
  // 记住的打印机不在了（换了电脑 / 改了名）就落到系统默认的那台
  if (silent && !printers.value.some(p => p.name === draft.value.printer)) {
    draft.value.printer = printers.value.find(p => p.isDefault)?.name ?? printers.value[0]?.name ?? ''
  }
}, { immediate: true })

const printerOptions = computed(() => printers.value.map(p => ({ label: p.isDefault ? `${p.displayName}（默认）` : p.displayName, value: p.name })))

interface ModeCard { mode: PrintMode; title: string; desc: string; disabled?: boolean }
const cards = computed<ModeCard[]>(() => [
  {
    mode: 'dot',
    title: '四联（针式打印机）',
    desc: `241 × 93 mm 连续纸，按「四联针式排版」打，一次出四联 · 共 ${props.pageCount} 页`,
  },
  { mode: 'pdf', title: 'PDF', desc: props.ephemeral ? 'A4 单据，选择保存位置；浏览器中使用系统打印窗口' : '现在的 A4 / A5 样式（设置 → 单据打印），选保存位置' },
  {
    mode: 'jpg',
    title: 'JPG 图片',
    desc: jpgOk
      ? `四联版式，一页一张${props.pageCount > 1 ? `，共 ${props.pageCount} 张` : ''}，适合发微信给客户`
      : '浏览器里不能导出图片，请在桌面版里操作',
    disabled: !jpgOk,
  },
])

const confirmLabel = computed(() => (draft.value.mode === 'dot' ? '打印' : draft.value.mode === 'pdf' ? '导出 PDF' : '导出 JPG'))

function pick(card: ModeCard) {
  if (!card.disabled) draft.value.mode = card.mode
}

function confirm() {
  emit('confirm', { ...draft.value })
}
</script>

<template>
  <Dialog
    :visible="visible" modal :draggable="false" :dismissable-mask="!busy" :closable="!busy"
    :style="{ width: '480px', maxWidth: 'calc(100vw - 32px)' }"
    @update:visible="emit('update:visible', $event)"
  >
    <template #header>
      <div class="pm-header">
        <div class="pm-title">打印 {{ orderNo }}</div>
        <p class="pm-desc">{{ summary }}</p>
      </div>
    </template>

    <div class="pm-body" role="radiogroup" aria-label="打印方式">
      <div
        v-for="card in cards" :key="card.mode" role="radio" :aria-checked="draft.mode === card.mode" tabindex="0"
        class="pm-card" :class="{ on: draft.mode === card.mode, 'is-disabled': card.disabled }"
        @click="pick(card)" @keydown.enter.prevent="pick(card)" @keydown.space.prevent="pick(card)"
      >
        <span class="pm-radio" />
        <div class="pm-main">
          <div class="pm-card-title">{{ card.title }}</div>
          <div class="pm-card-desc">{{ card.desc }}</div>
          <div v-if="card.mode === 'dot' && draft.mode === 'dot'" class="pm-extra" @click.stop>
            <template v-if="silent">
              <label class="pm-row">
                <span>打印机</span>
                <Select v-model="draft.printer" :options="printerOptions" option-label="label" option-value="value" size="small" class="pm-select" :placeholder="ephemeral ? undefined : '选择打印机'" />
              </label>
              <span class="pm-hint">直接送到打印机，不再弹系统打印对话框</span>
            </template>
            <span v-else class="pm-hint">浏览器里会弹系统打印对话框：选针式打印机，纸张选 241 × 93 mm，边距选「无」</span>
          </div>
        </div>
      </div>
    </div>

    <template #footer>
      <div class="pm-footer">
        <label v-if="!ephemeral" class="pm-remember"><input v-model="draft.skipDialog" type="checkbox"> 下次直接用这个方式，不再询问</label>
        <span class="pm-gap" />
        <Button size="small" severity="secondary" outlined :disabled="busy" @click="emit('update:visible', false)">取消</Button>
        <Button size="small" :loading="busy" @click="confirm">{{ confirmLabel }}</Button>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
.pm-header { min-width: 0; }
.pm-title { font-size: var(--fui-fs-lg); font-weight: 600; color: var(--fui-text-1); }
.pm-desc { margin: 4px 0 0; font-size: var(--fui-fs-sm); color: var(--fui-text-3); }

.pm-body { display: flex; flex-direction: column; gap: 8px; }
.pm-card {
  display: grid;
  grid-template-columns: 20px 1fr;
  gap: 10px;
  padding: 12px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  cursor: pointer;
}
.pm-card:hover:not(.is-disabled) { background: var(--fui-neutral-hover); }
.pm-card.on { border-color: var(--fui-brand); background: var(--fui-brand-subtle); }
.pm-card.is-disabled { cursor: not-allowed; opacity: 0.6; }
.pm-card:focus-visible { outline: 2px solid var(--fui-brand); outline-offset: 2px; }
.pm-radio {
  width: 16px;
  height: 16px;
  margin-top: 2px;
  box-sizing: border-box;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-full);
  background: var(--fui-neutral-bg-1);
}
.pm-card.on .pm-radio { border: 5px solid var(--fui-brand); }
.pm-main { min-width: 0; }
.pm-card-title { font-size: var(--fui-fs-base); font-weight: 600; color: var(--fui-text-1); }
.pm-card-desc { margin-top: 2px; font-size: var(--fui-fs-sm); line-height: 1.6; color: var(--fui-text-3); }
.pm-extra { margin-top: 8px; display: flex; flex-direction: column; gap: 6px; cursor: default; }
.pm-row { display: flex; align-items: center; gap: 8px; font-size: var(--fui-fs-sm); color: var(--fui-text-2); }
.pm-select { flex: 1; min-width: 0; }
.pm-hint { font-size: var(--fui-fs-xs); color: var(--fui-text-3); }

.pm-footer { display: flex; align-items: center; gap: 8px; width: 100%; }
.pm-gap { flex: 1; }
.pm-remember { display: inline-flex; align-items: center; gap: 6px; font-size: var(--fui-fs-sm); color: var(--fui-text-2); cursor: pointer; }
</style>
