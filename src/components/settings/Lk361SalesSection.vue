<script setup lang="ts">
/**
 * lk361 销售汇总：数据分析看板的同比、停用日前的数字从这里来。只给系统管理员（父组件控制，后端同样拦截）。
 * 导入走命令行（node lk361/run-import.mjs sales --apply，晚上跑），这里只看状态、改停用日。
 * 停用日这一天及以前取 lk361，之后取新系统；不填 = 取已导入数据的最后一天。
 */
import { onMounted, ref } from 'vue'
import InputText from 'primevue/inputtext'
import Button from 'primevue/button'
import { getLk361SalesStatus, setLk361Cutoff, type Lk361SalesStatus } from '../../services/analyticsService'
import { useAppToast } from '../../composables/useAppToast'
import { errMsg } from '../../utils/errors'
import { useSectionCollapse } from './useSectionCollapse'

const { sectionOpen, toggleSection } = useSectionCollapse()
const appToast = useAppToast()
const status = ref<Lk361SalesStatus | null>(null)
const cutoff = ref('')
const busy = ref(false)
const error = ref('')

async function load() {
  try {
    status.value = await getLk361SalesStatus()
    cutoff.value = status.value.cutoffSetting
  } catch (err) {
    error.value = errMsg(err, '读取 lk361 导入状态失败')
  }
}

async function save() {
  const value = cutoff.value.trim()
  if (value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    error.value = '停用日格式应为 YYYY-MM-DD，例如 2026-10-15'
    return
  }
  busy.value = true
  error.value = ''
  try {
    status.value = await setLk361Cutoff(value)
    appToast.success('已保存', value ? `lk361 停用日：${value}` : '已清除，按导入数据的最后一天', 2500)
  } catch (err) {
    error.value = errMsg(err, '保存失败')
  } finally {
    busy.value = false
  }
}

onMounted(load)
</script>

<template>
  <section class="settings-section" :class="{ 'is-collapsed': !sectionOpen }">
    <div class="section-header section-header--toggle" role="button" tabindex="0" :aria-expanded="sectionOpen" @click="toggleSection" @keydown.enter.prevent="toggleSection" @keydown.space.prevent="toggleSection">
      <div class="section-icon"><FluentIcon name="history" :size="20" /></div>
      <div class="section-info">
        <h2 class="section-title">lk361 历史销售</h2>
        <p class="section-desc">数据分析看板的往年同比、停用日前的销售数字来自 lk361 销售汇总</p>
      </div>
      <FluentIcon :name="sectionOpen ? 'chevron-down' : 'chevron-right'" :size="16" class="section-chevron" />
    </div>
    <!-- display: contents：展开时版面和没有这层一样；收起时 v-show 整块藏掉 -->
    <div v-show="sectionOpen" class="section-body">

      <form class="settings-body" @submit.prevent="save">
        <div v-if="status && !status.days" class="lk-hint">
          本门店还没有导入 lk361 销售汇总，看板只显示新系统的数据。
          导入在项目目录下运行 <code>node lk361/run-import.mjs sales --apply</code>（晚上跑，运行前关掉进销存程序）。
        </div>
        <dl v-else-if="status" class="lk-status">
          <dt>已导入</dt><dd class="tnum">{{ status.firstDate }} ~ {{ status.lastDate }}（{{ status.days }} 天）</dd>
          <dt>导入时间</dt><dd class="tnum">{{ status.importedAt || '—' }}</dd>
          <dt>生效的停用日</dt><dd class="tnum">{{ status.effectiveCutoff }}{{ status.cutoffSetting ? '' : '（没填，取导入数据的最后一天）' }}</dd>
        </dl>

        <div class="field">
          <label class="field-label" for="lk361-cutoff">lk361 停用日</label>
          <InputText id="lk361-cutoff" v-model="cutoff" size="small" class="lk-input" placeholder="例如 2026-10-15，不填按导入数据的最后一天" />
        </div>
        <small class="lk-note">这一天及以前的销售取 lk361，之后取新系统。lk361 的毛利按它自己的成本价计算。</small>
        <small v-if="error" class="form-err">{{ error }}</small>
        <div>
          <Button type="submit" size="small" :loading="busy">
            <FluentIcon name="checkmark" :size="14" />
            <span>保存</span>
          </Button>
        </div>
      </form>
    </div>
  </section>
</template>

<style scoped src="./settings-section.css"></style>
<style scoped>
.lk-hint {
  padding: 8px 12px;
  border: 1px solid var(--fui-brand-border);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-brand-subtle);
  font-size: var(--fui-fs-sm);
  line-height: 1.6;
  color: var(--fui-text-2);
}
.lk-status { display: grid; grid-template-columns: 96px minmax(0, 1fr); gap: 6px 12px; margin: 0; font-size: var(--fui-fs-sm); }
.lk-status dt { color: var(--fui-text-3); }
.lk-status dd { margin: 0; color: var(--fui-text-1); }
.lk-input { width: 100%; max-width: 320px; }
.lk-note { font-size: var(--fui-fs-xs); color: var(--fui-text-3); }
.tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
</style>
