<script setup lang="ts">
import Dialog from 'primevue/dialog'
import type { PurchaseRecord } from '../../types'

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
      <div class="fb-copy-table-wrap">
        <table class="fb-table">
          <thead>
            <tr>
              <th style="width: 22%">供货商</th>
              <th style="width: 18%">编号</th>
              <th style="width: 24%">规格</th>
              <th style="width: 12%; text-align: right">数量</th>
              <th style="width: 10%; text-align: center">单位</th>
              <th style="width: 14%; text-align: right">单价</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="row.id" :class="{ 'is-return-row': row.qty < 0 }">
              <td :title="row.supplierName || ''" style="font-weight: 500">{{ row.supplierName || '—' }}</td>
              <td class="tnum" style="font-weight: 600">{{ row.code }}</td>
              <td :title="formatSpec(row)" style="color: var(--fui-text-3, #616161)">{{ formatSpec(row) }}</td>
              <td
                class="num-cell"
                :style="{ fontWeight: 600, color: row.qty < 0 ? 'var(--fui-status-danger-fg, #BC1010)' : 'var(--fui-text-1, #242424)' }"
              >
                {{ formatQuantity(row.qty) }}
              </td>
              <td style="text-align: center; color: var(--fui-text-3, #616161)">{{ row.unit }}</td>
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
          <i class="ti ti-file-text"></i>
          <span>复制为文本 (F3)</span>
        </button>
        <button
          type="button"
          class="fb-btn primary"
          @click="emit('copyImage')"
        >
          <i class="ti ti-photo"></i>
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
  font-size: 16px;
  font-weight: 600;
  line-height: 24px;
  color: var(--fui-text-1, #242424);
}

.fb-dialog-desc {
  font-size: 12.5px;
  font-weight: 400;
  line-height: 18px;
  color: var(--fui-text-3, #616161);
  margin-top: 2px;
}

.fb-dialog-body {
  padding-top: 4px;
}

.fb-copy-table-wrap {
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-md, 4px);
  max-height: 380px;
  overflow-y: auto;
  background: var(--fui-neutral-bg-1, #FFFFFF);
}

.fb-dialog-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  width: 100%;
}
</style>
