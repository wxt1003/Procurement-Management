<script setup lang="ts">
import Dialog from 'primevue/dialog'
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
        <table class="fb-table">
          <thead>
            <tr>
              <th style="width: 20%">供货商</th>
              <th style="width: 16%">编号</th>
              <th style="width: 22%">规格</th>
              <th style="width: 12%">色号</th>
              <th style="width: 10%">数量</th>
              <th style="width: 8%">单位</th>
              <th style="width: 12%">单价</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="row.id" :class="{ 'is-return-row': row.qty < 0 }">
              <td :title="row.supplierName || ''" style="font-weight: 500">{{ row.supplierName || '—' }}</td>
              <td class="tnum" style="font-weight: 600">{{ row.code }}</td>
              <td :title="formatSpec(row)" style="color: var(--fui-text-3)">{{ formatSpec(row) }}</td>
              <!-- 色号没录的显示占位符，空着分不清「没色号」和「漏录了」 -->
              <td
                class="tnum"
                :style="{ color: row.colorCode ? 'var(--fui-text-1)' : 'var(--fui-text-disabled)' }"
              >
                {{ colorLabel(row.colorCode) || '—' }}
              </td>
              <td
                class="num-cell"
                :style="{ fontWeight: 600, color: row.qty < 0 ? 'var(--fui-status-danger-fg)' : 'var(--fui-text-1)' }"
              >
                {{ formatQuantity(row.qty) }}
              </td>
              <td style="color: var(--fui-text-3)">{{ row.unit }}</td>
              <td class="num-cell">¥{{ Number(row.price || 0).toFixed(2) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <template #footer>
      <div class="fb-dialog-actions">
        <button
          type="button"
          class="fb-btn"
          @click="emit('update:visible', false)"
        >
          取消
        </button>
        <button
          type="button"
          class="fb-btn"
          title="快捷键 F3"
          @click="emit('copyText')"
        >
          <FluentIcon name="document-text" :size="14" />
          <span>复制为文本 (F3)</span>
        </button>
        <button
          type="button"
          class="fb-btn primary"
          @click="emit('copyImage')"
        >
          <FluentIcon name="image" :size="14" />
          <span>复制为图片</span>
        </button>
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

/* 预览表整列右对齐：复制出去的就是一张对账用的数字表，左对齐反而不好比 */
.fb-copy-table-wrap :deep(.fb-table) th,
.fb-copy-table-wrap :deep(.fb-table) td {
  text-align: right;
}

/* 供货商是这张表的行首标识，不是数字，左对齐才扫得下来 */
.fb-copy-table-wrap :deep(.fb-table) th:first-child,
.fb-copy-table-wrap :deep(.fb-table) td:first-child {
  text-align: left;
}

.fb-dialog-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  width: 100%;
}
</style>
