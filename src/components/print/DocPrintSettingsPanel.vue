<script setup lang="ts">
/**
 * 「设置 → 单据打印」页签里的「单据打印」卡片（原型 m5-print.html「打印设置」），全局生效，
 * 不在每次打印时再问一遍。
 *
 * 抬头名称、联系方式、公司地址就是报价单的公司信息（quote_company_info），这里改了报价单也跟着变——
 * 一家店一个抬头，不维护两份。报价单另有的页脚联系人这里不动，原样带回去。
 */
import { computed, onMounted, ref } from 'vue'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import InputNumber from 'primevue/inputnumber'
import ToggleSwitch from 'primevue/toggleswitch'
import {
  defaultDocPrintSettings,
  defaultQuoteCompanyInfo,
  getDocPrintSettings,
  getQuoteCompanyInfo,
  setDocPrintSettings,
  setQuoteCompanyInfo,
} from '../../services/settingsService'
import { invalidateDocPrintSettings } from '../../composables/useDocPrint'
import { useAppToast } from '../../composables/useAppToast'
import type { DocPrintPaper, DocPrintSettings, QuoteCompanyInfo } from '../../types'

/** embedded：放进「四联针式排版」右侧设置卡片的「单据打印」页签里，不要自己的卡片外壳和标题，标签放在控件上面 */
const props = withDefaults(defineProps<{ embedded?: boolean }>(), { embedded: false })
/** 保存后把新的抬头交出去：四联排版的画布要跟着换抬头 */
const emit = defineEmits<{ saved: [company: QuoteCompanyInfo] }>()

const appToast = useAppToast()

const PAPERS: Array<{ label: string; value: DocPrintPaper }> = [
  { label: 'A4 纵向', value: 'A4' },
  { label: 'A4 横向', value: 'A4_LANDSCAPE' },
  { label: 'A5 纵向', value: 'A5' },
]
const COPIES: Array<{ label: string; value: DocPrintSettings['copies'] }> = [
  { label: '一式一联', value: 1 },
  { label: '一式两联', value: 2 },
  { label: '一式三联', value: 3 },
]

const loading = ref(true)
const saving = ref(false)
const company = ref<QuoteCompanyInfo>({ ...defaultQuoteCompanyInfo })
const form = ref<DocPrintSettings>({ ...defaultDocPrintSettings })
const snapshot = ref('')

const serialize = () => JSON.stringify({ name: company.value.name, contact: company.value.contact, address: company.value.address, form: form.value })
const dirty = computed(() => !loading.value && serialize() !== snapshot.value)
const copiesHint = computed(() => ({ 1: '只打一张', 2: '客户联 + 存根联', 3: '客户联 + 存根联 + 送货联' }[form.value.copies]))

onMounted(async () => {
  const [info, settings] = await Promise.all([getQuoteCompanyInfo(), getDocPrintSettings()])
  company.value = info
  form.value = settings
  snapshot.value = serialize()
  loading.value = false
})

async function save() {
  if (!company.value.name.trim()) {
    appToast.warn('抬头名称不能为空', '打印单据最上面印的就是它', 2500)
    return
  }
  saving.value = true
  try {
    const [info, settings] = await Promise.all([
      setQuoteCompanyInfo({ ...company.value, name: company.value.name.trim(), contact: company.value.contact.trim(), address: company.value.address.trim() }),
      setDocPrintSettings({ ...form.value, minRows: Number(form.value.minRows) || 0 }),
    ])
    company.value = info
    form.value = settings
    snapshot.value = serialize()
    invalidateDocPrintSettings()
    emit('saved', info)
    appToast.success('打印设置已保存', '下次打印即按新设置', 2000)
  } catch (err) {
    appToast.error('保存失败', err)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <section :class="props.embedded ? 'dps-embedded' : 'settings-section narrow-card'">
    <p v-if="props.embedded" class="dps-intro">A4 / A5 打印和导出 PDF 用；抬头也用在四联上。销售出库 / 退货单、采购入库单共用，全局生效</p>
    <div v-else class="section-header">
      <div class="section-icon"><FluentIcon name="print" :size="20" /></div>
      <div class="section-info">
        <h2 class="section-title">单据打印</h2>
        <p class="section-desc">销售出库 / 退货单、采购入库单的抬头与版式，全局生效</p>
      </div>
    </div>

    <div v-if="loading" class="dps-loading">
      <FluentIcon name="sync" :size="16" class="spin" />
      <span>正在加载...</span>
    </div>

    <div v-else class="dps-form">
      <div class="dps-row">
        <label class="dps-label" for="dps-name">抬头名称</label>
        <InputText id="dps-name" v-model="company.name" size="small" class="dps-input" maxlength="60" />
      </div>
      <div class="dps-row">
        <label class="dps-label" for="dps-contact">联系方式</label>
        <InputText id="dps-contact" v-model="company.contact" size="small" class="dps-input" maxlength="120" />
      </div>
      <div class="dps-row">
        <label class="dps-label" for="dps-address">公司地址</label>
        <InputText id="dps-address" v-model="company.address" size="small" class="dps-input" maxlength="120" />
      </div>
      <div class="dps-row">
        <span class="dps-label">纸张</span>
        <div class="dps-seg" role="radiogroup" aria-label="纸张">
          <button
            v-for="paper in PAPERS" :key="paper.value" type="button" role="radio"
            :aria-checked="form.paper === paper.value" :class="{ on: form.paper === paper.value }"
            @click="form.paper = paper.value"
          >{{ paper.label }}</button>
        </div>
      </div>
      <div class="dps-row">
        <label class="dps-label" for="dps-rows">明细最少行数</label>
        <div class="dps-inline">
          <InputNumber
            v-model="form.minRows" input-id="dps-rows" :min="0" :max="30" :use-grouping="false"
            size="small" class="dps-number" show-buttons button-layout="horizontal"
          />
          <span class="dps-hint">不满时补空行，签名区位置固定；0 = 不补</span>
        </div>
      </div>
      <div class="dps-row">
        <span class="dps-label">联数</span>
        <div class="dps-inline">
          <div class="dps-seg" role="radiogroup" aria-label="联数">
            <button
              v-for="option in COPIES" :key="option.value" type="button" role="radio"
              :aria-checked="form.copies === option.value" :class="{ on: form.copies === option.value }"
              @click="form.copies = option.value"
            >{{ option.label }}</button>
          </div>
          <span class="dps-hint">{{ copiesHint }}</span>
        </div>
      </div>
      <div class="dps-row">
        <label class="dps-label" for="dps-words">金额大写</label>
        <div class="dps-inline">
          <ToggleSwitch v-model="form.showAmountInWords" input-id="dps-words" />
          <span class="dps-hint">{{ form.showAmountInWords ? '打印' : '不打印' }}</span>
        </div>
      </div>
      <div class="dps-row is-top">
        <label class="dps-label" for="dps-notes">销售单注意事项</label>
        <div class="dps-notes-wrap">
          <textarea id="dps-notes" v-model="form.salesNotes" class="dps-textarea" rows="3" maxlength="500"></textarea>
          <span class="dps-hint">一行一条，印在销售出库单页脚；多联时会自动加一句「各联内容一致」</span>
        </div>
      </div>

      <div class="dps-actions">
        <Button size="small" :disabled="!dirty || saving" :loading="saving" @click="save">
          <FluentIcon name="checkmark" :size="14" />
          <span>保存</span>
        </Button>
      </div>
    </div>
  </section>
</template>

<style scoped>
/* 卡片外壳照抄 InventorySettingsPanel：scoped 样式拿不到父组件的 .section-header 等嵌套类 */
.settings-section {
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  box-shadow: var(--fui-shadow-card);
  transition: box-shadow 0.2s ease, border-color 0.2s ease;
}
.settings-section:hover {
  box-shadow: 0 4px 14px rgba(32, 21, 21, 0.08);
  border-color: var(--fui-brand);
}
.settings-section.narrow-card { max-width: 580px; }
.section-header {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--fui-stroke-2);
}
.section-icon {
  width: 34px;
  height: 34px;
  background: var(--fui-brand-subtle);
  border-radius: var(--fui-radius-lg);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  color: var(--fui-brand);
}
.section-info { display: flex; flex-direction: column; gap: 2px; }
.section-title { font-size: var(--fui-fs-lg); font-weight: 600; color: var(--fui-text-1); margin: 0; }
.section-desc { font-size: var(--fui-fs-sm); color: var(--fui-text-3); margin: 0; }

.dps-embedded { display: flex; flex-direction: column; gap: 12px; }
.dps-intro { margin: 0; font-size: var(--fui-fs-sm); line-height: 1.6; color: var(--fui-text-3); }
/* 嵌进窄栏：标签放到控件上面 */
.dps-embedded .dps-row { grid-template-columns: minmax(0, 1fr); gap: 4px; }
.dps-embedded .dps-row.is-top .dps-label { padding-top: 0; }
.dps-loading { display: flex; align-items: center; gap: 8px; padding: 12px 0; color: var(--fui-text-3); font-size: var(--fui-fs-sm); }
.dps-form { display: flex; flex-direction: column; gap: 12px; }
.dps-row { display: grid; grid-template-columns: 96px minmax(0, 1fr); align-items: center; gap: 12px; }
.dps-row.is-top { align-items: start; }
.dps-row.is-top .dps-label { padding-top: 6px; }
.dps-label { font-size: var(--fui-fs-sm); color: var(--fui-text-2); }
.dps-input { width: 100%; }
.dps-inline { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.dps-hint { font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.dps-number { width: 120px; }
.dps-number :deep(input) { width: 48px; text-align: center; }

.dps-seg {
  display: inline-flex;
  padding: 2px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-2);
}
.dps-seg button {
  height: 26px;
  padding: 0 12px;
  border: none;
  border-radius: calc(var(--fui-radius-md) - 1px);
  background: transparent;
  color: var(--fui-text-2);
  font: inherit;
  font-size: var(--fui-fs-sm);
  cursor: pointer;
  white-space: nowrap;
}
.dps-seg button:hover { color: var(--fui-text-1); }
.dps-seg button.on { background: var(--fui-neutral-bg-1); color: var(--fui-brand); font-weight: 600; box-shadow: var(--fui-shadow-subtle); }

.dps-notes-wrap { display: flex; flex-direction: column; gap: 4px; }
.dps-textarea {
  width: 100%;
  box-sizing: border-box;
  padding: 6px 9px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  font: inherit;
  font-size: var(--fui-fs-sm);
  line-height: 1.6;
  resize: vertical;
  outline: none;
}
.dps-textarea:focus { border-color: var(--fui-stroke-focus-1); }
.dps-actions { display: flex; justify-content: flex-end; padding-top: 4px; border-top: 1px solid var(--fui-stroke-subtle); margin-top: 2px; }
.dps-actions :deep(.p-button) { gap: 6px; margin-top: 10px; }
.spin { animation: spin 1s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
</style>
