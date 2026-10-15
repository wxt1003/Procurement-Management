<script setup lang="ts">
import Dialog from 'primevue/dialog'
import Button from 'primevue/button'
import type { PurchaseRecord } from '../../types'
import { useColorLabel } from '../../composables/useColorLabel'

const { colorLabel } = useColorLabel()

defineProps<{
  visible: boolean
  rows: PurchaseRecord[]
  formatSpec: (row: PurchaseRecord) => string
  formatQuantity: (value: number) => string
}>()

const emit = defineEmits<{
  'update:visible': [value: boolean]
  copyText: []
  copyImage: []
}>()
</script>

<template>
  <Dialog
    :visible="visible"
    modal
    :draggable="false"
    :style="{ width: '720px', maxWidth: 'calc(100vw - 32px)' }"
    class="fb-copy-dialog"
    @update:visible="emit('update:visible', $event)"
  >
    <template #header>
      <div class="fb-dialog-header-text">
        <div class="fb-dialog-title">复制进货记录</div>
        <div class="fb-dialog-desc">已选择 {{ rows.length }} 条记录，可直接复制为纯文本表格或生成图片</div>
      </div>
    </template>

    <div class="fb-dialog-body">
      <div class="fb-copy-table-wrap" tabindex="0" role="region" aria-label="待复制记录表格预览">
        <table class="pc-table">
          <colgroup>
            <col style="width: 20%"><col style="width: 16%"><col style="width: 22%"><col style="width: 12%">
            <col style="width: 10%"><col style="width: 8%"><col style="width: 12%">
          </colgroup>
          <thead>
            <tr>
              <th>供货商</th><th>编号</th><th>规格</th><th>色号</th><th>数量</th><th>单位</th><th>单价</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="row.id" :class="{ 'is-return': row.qty < 0 }">
              <td class="pc-supplier" :title="row.supplierName || ''">{{ row.supplierName || '—' }}</td>
              <td class="tnum pc-strong">{{ row.code }}</td>
              <td class="pc-muted" :title="formatSpec(row)">{{ formatSpec(row) }}</td>
              <!-- 色号没录的显示占位符，空着分不清「没色号」和「漏录了」 -->
              <td class="tnum" :class="{ 'pc-placeholder': !row.colorCode }">{{ colorLabel(row.colorCode) || '—' }}</td>
              <td class="tnum pc-strong" :class="{ 'pc-negative': row.qty < 0 }">{{ formatQuantity(row.qty) }}</td>
              <td class="pc-muted">{{ row.unit }}</td>
              <td class="tnum">¥{{ Number(row.price || 0).toFixed(2) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <template #footer>
      <div class="fb-dialog-actions">
        <Button size="small" severity="secondary" outlined @click="emit('update:visible', false)">取消</Button>
        <Button size="small" severity="secondary" outlined title="快捷键 F3" @click="emit('copyText')">
          <FluentIcon name="document-text" :size="14" />
          <span>复制为文本 (F3)</span>
        </Button>
        <Button size="small" @click="emit('copyImage')">
          <FluentIcon name="image" :size="14" />
          <span>复制为图片</span>
        </Button>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
.fb-dialog-header-text {
  display: flex;
  flex-direction: column;
}

.fb-dialog-title {
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  line-height: 24px;
  color: var(--fui-text-1);
}

.fb-dialog-desc {
  font-size: var(--fui-fs-sm);
  font-weight: 400;
  line-height: 18px;
  color: var(--fui-text-3);
  margin-top: 2px;
}

.fb-dialog-body {
  padding-top: 4px;
}

.fb-copy-table-wrap {
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  max-height: 380px;
  overflow-y: auto;
  background: var(--fui-neutral-bg-1);
}

.pc-table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: var(--fui-fs-base); }
.pc-table th {
  position: sticky; top: 0; z-index: 1;
  padding: 8px 12px; border-bottom: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-2); color: var(--fui-text-3);
  font-size: var(--fui-fs-xs); font-weight: 600; white-space: nowrap;
}
.pc-table td {
  padding: 8px 12px; border-bottom: 1px solid var(--fui-stroke-subtle);
  color: var(--fui-text-1); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.pc-table tr.is-return td { background: var(--fui-danger-bg); }
/* 预览表整列右对齐：复制出去的就是一张对账用的数字表，左对齐反而不好比 */
.pc-table th,
.pc-table td { text-align: right; }
/* 供货商是这张表的行首标识，不是数字，左对齐才扫得下来 */
.pc-table th:first-child,
.pc-table td:first-child { text-align: left; }
.pc-supplier { font-weight: 500; }
.pc-strong { font-weight: 600; }
.pc-muted { color: var(--fui-text-3); }
.pc-table td.pc-placeholder { color: var(--fui-text-disabled); }
.pc-table td.pc-negative { color: var(--fui-danger-fg); }

.fb-dialog-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  width: 100%;
}
</style>
