<script setup lang="ts">
import Button from 'primevue/button'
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
    header="复制进货记录"
    :draggable="false"
    :style="{ width: '820px', maxWidth: 'calc(100vw - 32px)' }"
    class="purchase-copy-dialog"
    @update:visible="emit('update:visible', $event)"
  >
    <div class="purchase-copy-body">
      <div class="purchase-copy-summary">
        <span>已选 {{ rows.length }} 条记录</span>
      </div>
      <div class="purchase-copy-table-wrap">
        <table class="purchase-copy-table">
          <thead>
            <tr>
              <th>供货商</th>
              <th>编号</th>
              <th>规格</th>
              <th>数量</th>
              <th>单位</th>
              <th>单价</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="row.id">
              <td :title="row.supplierName || ''">{{ row.supplierName || '-' }}</td>
              <td>{{ row.code }}</td>
              <td>{{ formatSpec(row) }}</td>
              <td>{{ formatQuantity(row.qty) }}</td>
              <td>{{ row.unit }}</td>
              <td>{{ Number(row.price || 0).toFixed(2) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <template #footer>
      <div class="purchase-copy-actions">
        <Button label="复制为文本" icon="ti ti-copy" severity="secondary" outlined @click="emit('copyText')" />
        <Button label="复制为图片" icon="ti ti-photo" @click="emit('copyImage')" />
      </div>
    </template>
  </Dialog>
</template>
