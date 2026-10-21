<script setup lang="ts">
import Button from 'primevue/button'
import InputNumber from 'primevue/inputnumber'
import Dialog from 'primevue/dialog'
import { paymentMethodIcon } from '../../domain/accountPresentation'
import { useAccountWorkspace } from '../../composables/useAccountWorkspace'

const {
  paymentMethods,
  balanceDraft,
  balanceDialogVisible,
  balanceDisplayDialogVisible,
  balanceSaving,
  visibleBalanceMethods,
  toggleVisibleBalanceMethod,
  saveInitialBalances,
} = useAccountWorkspace()
</script>

<template>
    <Dialog
      v-model:visible="balanceDisplayDialogVisible"
      header="余额栏显示设置"
      modal
      class="account-balance-dialog"
      :draggable="false"
      :style="{ width: '460px' }"
    >
      <div class="balance-display-editor">
        <button
          v-for="method in paymentMethods"
          :key="method"
          type="button"
          class="balance-display-option"
          :class="{ active: visibleBalanceMethods.includes(method) }"
          @click="toggleVisibleBalanceMethod(method)"
        >
          <FluentIcon :name="paymentMethodIcon(method)" :size="14" />
          <span>{{ method }}</span>
          <FluentIcon name="checkmark" :size="14" />
        </button>
      </div>
      <template #footer>
        <Button size="small" label="关闭" severity="secondary" outlined @click="balanceDisplayDialogVisible = false" />
      </template>
    </Dialog>

    <Dialog
      v-model:visible="balanceDialogVisible"
      header="支付方式初始金额"
      modal
      class="account-balance-dialog"
      :draggable="false"
      :style="{ width: '520px' }"
    >
      <div class="balance-editor">
        <p class="balance-editor-tip">初始金额仅用于开账，保存后不能再次修改；后续每日余额会自动继承前一天结余。</p>
        <div v-for="method in paymentMethods" :key="method" class="balance-row">
          <span>{{ method }}</span>
          <InputNumber
            v-model="balanceDraft[method]"
            mode="currency"
            currency="CNY"
            locale="zh-CN"
            :max-fraction-digits="2"
            class="balance-input"
          />
        </div>
      </div>
      <template #footer>
        <Button size="small" label="取消" severity="secondary" outlined @click="balanceDialogVisible = false" />
        <Button size="small" :loading="balanceSaving" @click="saveInitialBalances">
          <FluentIcon name="save" :size="14" />
          <span>保存</span>
        </Button>
      </template>
    </Dialog>
</template>
