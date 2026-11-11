<script setup lang="ts">
/**
 * lk361 销售汇总（Scheme 1 设置行面板）：数据分析看板的同比、停用日前的数字从这里来。只给系统管理员。
 * 导入走命令行（node lk361/run-import.mjs sales --apply，晚上跑），这里只看状态、改停用日。
 * 停用日这一天及以前取 lk361，之后取新系统；不填 = 取已导入数据的最后一天。
 */
import { onMounted, ref } from 'vue'
import InputText from 'primevue/inputtext'
import Button from 'primevue/button'
import { getLk361SalesStatus, setLk361Cutoff, type Lk361SalesStatus } from '../../services/analyticsService'
import { useAppToast } from '../../composables/useAppToast'
import { errMsg } from '../../utils/errors'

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
  <form class="erp-panel-box" @submit.prevent="save">
    <div class="erp-panel-box-head">
      <h2 class="erp-panel-box-title">
        <span>lk361 历史销售衔接</span>
        <span class="erp-panel-box-sub">数据分析看板的往年同比、停用日前的销售数字来自 lk361 销售汇总</span>
      </h2>
      <span v-if="status && status.days" class="status-dot-badge ok tnum">
        已导入 {{ status.days }} 天 ({{ status.firstDate }} ~ {{ status.lastDate }})
      </span>
      <span v-else-if="status" class="status-dot-badge neutral">
        尚未导入历史汇总
      </span>
    </div>

    <div v-if="status && !status.days" class="lk-empty-banner">
      本门店还没有导入 lk361 销售汇总，看板只显示新系统的数据。导入在项目目录下运行
      <code>node lk361/run-import.mjs sales --apply</code>（晚上跑，运行前关掉进销存程序）。
    </div>

    <div class="setting-row">
      <div class="setting-row-info">
        <label class="setting-row-title" for="lk361-cutoff">
          <span>lk361 停用切换日</span>
          <span v-if="status?.effectiveCutoff" class="status-dot-badge brand tnum">
            当前生效：{{ status.effectiveCutoff }}{{ status.cutoffSetting ? '' : '（默认末日）' }}
          </span>
        </label>
        <div class="setting-row-desc">
          这一天及以前的销售与毛利取 lk361 导入快照，之后取新系统实时销售明细；留空则按已导入数据的最后一天
        </div>
        <small v-if="error" class="form-err">{{ error }}</small>
      </div>
      <div class="setting-row-control">
        <InputText
          id="lk361-cutoff"
          v-model="cutoff"
          size="small"
          class="lk-input tnum"
          placeholder="YYYY-MM-DD（留空取最后一天）"
        />
        <Button type="submit" size="small" :loading="busy">
          <FluentIcon name="checkmark" :size="14" />
          <span>保存</span>
        </Button>
      </div>
    </div>
  </form>
</template>

<style scoped src="./settings-section.css"></style>
<style scoped>
.lk-empty-banner {
  padding: 8px 16px;
  border-bottom: 1px solid var(--fui-brand-border);
  background: var(--fui-brand-subtle);
  font-size: var(--fui-fs-sm);
  line-height: 1.6;
  color: var(--fui-text-2);
}

.lk-input {
  width: 210px;
}
</style>
