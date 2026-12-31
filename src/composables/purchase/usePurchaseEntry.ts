import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import type { ToastMessageOptions } from 'primevue/toast'
import type { PurchaseEntryPanelExpose } from '../../components/purchase/PurchaseEntryPanel.vue'
import type { FbComboboxOption } from '../../components/frappe/FbComboboxInput.vue'
import { createPurchaseRecord, getLastPurchasePrice, getPurchaseAddresses, updatePurchaseRecord } from '../../services/purchaseService'
import { getDeposits } from '../../services/depositService'
import { createGoods, getGoodsSpecs, getGoodsUnits, searchByCode } from '../../services/goodsService'
import { errMsg } from '../../utils/errors'
import { ApiError } from '../../services/api'
import { currentWarehouseParam } from '../useCurrentWarehouse'
import { useConfirmDialog } from '../useConfirmDialog'
import {
  isPurchaseRecordEditable as isRecordEditable,
  type PurchaseEntryForm,
} from '../../domain/purchasePresentation'
import type { CreatePurchaseDto, Goods, PurchaseRecord } from '../../types'

type Options = {
  loadRecords: () => Promise<void>
  showToast: (message: ToastMessageOptions) => void
}

export function usePurchaseEntry({ loadRecords, showToast }: Options) {
  const { askConfirm } = useConfirmDialog()
  const saving = ref(false)
  // ─── Address autocomplete (form input) ─────────────────────────────────────
  const DEFAULT_ADDRESSES = [
    '1号总库 A区-08',
    '2号五金库 B-12',
    '危险品专用库-02',
    '电气设备分库',
    '3号钢材库 C-01',
    '成品暂存区 D-05',
    '华东保税中转仓',
  ]
  const addressSuggestions = ref<FbComboboxOption[]>(DEFAULT_ADDRESSES.map(value => ({ value })))
  let addressRequestId = 0
  let addressSearchTimer: ReturnType<typeof setTimeout> | undefined

  function clearAddressSearchTimer() {
    clearTimeout(addressSearchTimer)
    addressSearchTimer = undefined
  }

  onBeforeUnmount(() => {
    clearAddressSearchTimer()
    addressRequestId++
    resetPriceAutofillState()
  })

  async function fetchPendingDepositAddresses(query = ''): Promise<string[]> {
    try {
      const records = await getDeposits(query, 'PENDING_DEDUCTION')
      const needle = query.trim().toLowerCase()
      return records
        .filter(record => record.status === 'PENDING_DEDUCTION')
        .map(record => record.address?.trim() ?? '')
        .filter(address => Boolean(address) && (!needle || address.toLowerCase().includes(needle)))
    } catch {
      return []
    }
  }

  function mergeAddressSuggestions(
    purchaseAddresses: string[],
    depositAddresses: string[],
    defaultAddresses: string[],
  ): FbComboboxOption[] {
    const merged: FbComboboxOption[] = []
    const seen = new Set<string>()
    for (const raw of depositAddresses) {
      const address = raw.trim()
      if (!address || seen.has(address)) continue
      seen.add(address)
      merged.push({
        value: address,
        badge: '来自定金',
        badgeTone: 'neutral',
        badgeTitle: '来自定金管理（待抵扣）',
      })
    }
    for (const raw of [...purchaseAddresses, ...defaultAddresses]) {
      const address = raw.trim()
      if (!address || seen.has(address)) continue
      seen.add(address)
      merged.push({ value: address })
    }
    return merged
  }

  async function loadAddressSuggestions() {
    clearAddressSearchTimer()
    const requestId = ++addressRequestId
    try {
      const [addresses, depositAddresses] = await Promise.all([
        getPurchaseAddresses().catch(() => [] as string[]),
        fetchPendingDepositAddresses(),
      ])
      if (requestId !== addressRequestId) return
      addressSuggestions.value = mergeAddressSuggestions(addresses, depositAddresses, DEFAULT_ADDRESSES)
    } catch {
      if (requestId !== addressRequestId) return
      addressSuggestions.value = DEFAULT_ADDRESSES.map(value => ({ value }))
    }
  }

  function searchAddresses(event: { query: string }) {
    clearAddressSearchTimer()
    // Invalidate in-flight responses immediately, including during the debounce delay.
    const requestId = ++addressRequestId
    // Pull matching distinct addresses from existing purchase records and pending deposits.
    const query = event.query?.trim()
    if (!query) {
      return loadAddressSuggestions()
    }
    addressSearchTimer = setTimeout(async () => {
      addressSearchTimer = undefined
      const [dbAddresses, depositAddresses] = await Promise.all([
        getPurchaseAddresses(query).catch(() => [] as string[]),
        fetchPendingDepositAddresses(query),
      ])
      if (requestId !== addressRequestId) return
      const matchedDefaults = DEFAULT_ADDRESSES.filter(a => a.toLowerCase().includes(query.toLowerCase()))
      addressSuggestions.value = mergeAddressSuggestions(dbAddresses, depositAddresses, matchedDefaults)
    }, 300)
  }

  // ─── Form ──────────────────────────────────────────────────────────────────
  const form = reactive<PurchaseEntryForm>({
    date: new Date(),
    code: '',
    goodsId: null,
    spec: '',
    specUnit: '',
    specId: 0,
    colorCode: '',
    unit: '',
    supplierName: '',
    supplierId: null,
    qty: null,
    price: null,
    address: '',
    remark: '',
  })

  const supplierErr = ref(false)
  const codeErr = ref(false)
  const specErr = ref(false)
  const unitErr = ref(false)
  const priceErr = ref(false)
  const editingRecord = ref<PurchaseRecord | null>(null)
  /** 已入库或已付款记录进入编辑时，仅允许修改收货地址和备注说明 */
  const isAddressRemarkOnly = computed(() =>
    editingRecord.value !== null && !isRecordEditable(editingRecord.value),
  )
  const entryPanel = ref<PurchaseEntryPanelExpose | null>(null)
  const subtotal = computed(() =>
    form.qty != null && form.price != null ? Number((form.qty * form.price).toFixed(2)) : null
  )

  function focusCodeInput() {
    nextTick(() => entryPanel.value?.focusCodeInput())
  }

  async function onCodeEnter() {
    if (isAddressRemarkOnly.value) return
    const trimmed = form.code.trim()
    if (trimmed && form.goodsId && trimmed === verifiedCode.value) {
      entryPanel.value?.focusNextEntryInput('code')
      return
    }
    await onCodeInput()
    await nextTick()
    if (!pickerVisible.value && form.goodsId) {
      entryPanel.value?.focusNextEntryInput('code')
    }
  }

  // Autofill strip is shown once a goods item has been resolved
  const hasAutofill = computed(() =>
    Boolean(form.supplierName || form.spec || form.specUnit || form.unit)
  )

  function formatSpecDisplay(spec: string, specUnit?: string | null) {
    const cleanSpec = String(spec ?? '').trim()
    const cleanUnit = String(specUnit ?? '').trim()
    if (!cleanSpec || !cleanUnit) return cleanSpec
    const escapedUnit = cleanUnit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    if (new RegExp(`\\d+(?:\\.\\d+)?\\s*${escapedUnit}\\b`, 'i').test(cleanSpec)) return cleanSpec
    return cleanSpec.replace(/\d+(?:\.\d+)?/g, value => `${value}${cleanUnit}`)
  }

  // Tracks the last code that was successfully resolved against the goods catalog.
  // Used to detect when the user types a code that hasn't been verified yet.
  const verifiedCode = ref('')
  const goodsLookupMiss = ref(false)
  // Tracks whether form.price currently holds an auto-filled default price and invalidates stale async lookups.
  let priceLookupSeq = 0
  let priceAutofilled = false
  let autofilledPrice: number | null = null

  function isPriceEmpty(value: unknown): boolean {
    return value == null || value === ''
  }

  function resetPriceAutofillState(invalidatePending = true) {
    if (invalidatePending) priceLookupSeq++
    priceAutofilled = false
    autofilledPrice = null
  }

  // Auto-clear field errors when user (or autofill) updates the value
  watch(() => form.code, (newCode) => {
    codeErr.value = false
    goodsLookupMiss.value = false
    if (newCode.trim() !== verifiedCode.value) {
      // User is editing the code away from the last verified value —
      // drop the autofilled goods info so a fresh lookup is required before save.
      const hadVerified = verifiedCode.value !== ''
      const shouldClearAutofilledPrice = hadVerified && priceAutofilled && form.price === autofilledPrice
      resetPriceAutofillState()
      form.goodsId = null
      form.spec = ''
      form.specUnit = ''
      form.unit = ''
      form.supplierId = null
      form.supplierName = ''
      if (shouldClearAutofilledPrice) {
        form.price = null
      }
      verifiedCode.value = ''
    }
  })
  watch(() => form.spec,         () => { specErr.value     = false })
  watch(() => form.unit,         () => { unitErr.value     = false })
  watch(() => form.supplierName, () => { supplierErr.value = false })
  watch(() => form.price,        () => { priceErr.value    = false })

  // ─── Goods picker modal ────────────────────────────────────────────────────
  const pickerVisible = ref(false)
  const pickerGoods = ref<Goods[]>([])

  /**
   * 上一次真正识别到的商品 id。**不能用 form.goodsId 代替**——编辑编号时
   * form.code 的 watcher 会把 goodsId 清成 null，那时就分不清「换了个商品」和「首次识别」了。
   */
  const lastFilledGoodsId = ref(0)

  async function fillGoods(g: Goods, options?: { preservePrice?: boolean }) {
    const isSameGoods = lastFilledGoodsId.value > 0 && lastFilledGoodsId.value === g.id
    // 识别到的是**另一个**商品 = 换货了，色号属于上一个编号的批次，留着会安静地记错批次。
    // 只在换商品时清：首次识别不清（用户可能先填了色号），同一个商品重复识别也不清
    // （doSave 保存前还会静默补一次识别，那时清就把刚填的色号抹了）。
    if (lastFilledGoodsId.value && !isSameGoods) {
      form.colorCode = ''
    }
    lastFilledGoodsId.value = g.id
    // Set verifiedCode first so the form.code watcher does not wipe the autofill
    verifiedCode.value = g.code.trim()
    form.goodsId = g.id
    form.code = g.code
    form.spec = g.spec
    form.specUnit = g.specUnit
    form.specId = g.specId ?? 0
    form.unit = g.unit
    form.supplierId = g.supplierId
    form.supplierName = g.supplierName
    goodsLookupMiss.value = false
    supplierErr.value = false

    if (options?.preservePrice) {
      resetPriceAutofillState()
      return
    }

    // 新增调货记录时不再带入商品资料单价，改为取该型号上一次实际录入的调货单价；无历史记录则留空手填
    resetPriceAutofillState()
    form.price = null
    const seq = ++priceLookupSeq
    const last = await getLastPurchasePrice({
      goodsId: g.id,
      code: g.code,
      excludeId: editingRecord.value?.id,
    })
    if (seq !== priceLookupSeq || form.goodsId !== g.id || !isPriceEmpty(form.price)) return
    if (last.price != null && last.price > 0) {
      form.price = last.price
      priceAutofilled = true
      autofilledPrice = last.price
    }
  }

  function clearAutoFill() {
    resetPriceAutofillState()
    form.goodsId = null
    form.spec = ''
    form.specUnit = ''
    form.specId = 0
    form.unit = ''
    form.supplierId = null
    form.supplierName = ''
    form.price = null
    verifiedCode.value = ''
  }

  async function onCodeInput() {
    if (isAddressRemarkOnly.value) return
    const code = form.code.trim()
    goodsLookupMiss.value = false
    if (!code) { clearAutoFill(); return }
    const results = await searchByCode(code)
    if (form.code.trim() !== code) return
    if (results.length === 1) {
      const preserveEditPrice = editingRecord.value !== null && results[0].id === lastFilledGoodsId.value
      await fillGoods(results[0], { preservePrice: preserveEditPrice })
    } else if (results.length > 1) {
      goodsLookupMiss.value = false
      pickerGoods.value = results
      pickerVisible.value = true
    } else {
      clearAutoFill()
      goodsLookupMiss.value = true
    }
  }

  async function onPickerSelect(g: Goods) {
    pickerVisible.value = false
    const preserveEditPrice = editingRecord.value !== null && g.id === lastFilledGoodsId.value
    await fillGoods(g, { preservePrice: preserveEditPrice })
    if (form.goodsId !== g.id) return
    setTimeout(() => {
      if (form.goodsId === g.id) entryPanel.value?.focusNextEntryInput('code')
    }, 50)
  }

  // ─── Reset / Save form ─────────────────────────────────────────────────────
  function resetForm() {
    resetPriceAutofillState()
    editingRecord.value = null
    form.date = new Date()
    form.supplierName = ''
    form.supplierId = null
    form.code = ''
    form.goodsId = null
    form.spec = ''
    form.specUnit = ''
    form.specId = 0
    form.colorCode = ''
    lastFilledGoodsId.value = 0
    form.unit = ''
    form.price = null
    form.qty = null
    form.address = ''
    form.remark = ''
    verifiedCode.value = ''
    goodsLookupMiss.value = false
    supplierErr.value = false
    codeErr.value = false
    specErr.value = false
    unitErr.value = false
    priceErr.value = false
    focusCodeInput()
  }

  function dateToIso(d: Date) {
    const y = d.getFullYear()
    const m = String(d.getMonth() + 1).padStart(2, '0')
    const day = String(d.getDate()).padStart(2, '0')
    return `${y}-${m}-${day}`
  }

  function isoToDate(value: string) {
    const [y, m, d] = value.split('-').map(Number)
    const date = new Date(y, (m || 1) - 1, d || 1)
    return Number.isNaN(date.getTime()) ? new Date() : date
  }

  function applyRecordFieldsToForm(r: PurchaseRecord, keepAddressAndRemark = false) {
    resetPriceAutofillState()
    form.date = isoToDate(r.date)
    // Mark the existing code as verified so editing other fields does not
    // accidentally invalidate the autofilled goods info.
    verifiedCode.value = r.code.trim()
    form.goodsId = r.goodsId
    form.code = r.code
    form.spec = r.spec
    form.specUnit = r.specUnit || ''
    form.specId = r.goodsSpecId ?? 0
    form.colorCode = r.colorCode ?? ''
    // 编辑已有记录时把基准设成这条记录的商品：之后改成别的编号才算「换货」
    lastFilledGoodsId.value = r.goodsId
    form.unit = r.unit
    form.supplierId = r.supplierId
    form.supplierName = r.supplierName
    form.qty = r.qty
    form.price = r.price
    if (!keepAddressAndRemark) {
      form.address = r.address
      form.remark = r.remark
    }
    supplierErr.value = false
    codeErr.value = false
    specErr.value = false
    unitErr.value = false
    priceErr.value = false
    goodsLookupMiss.value = false
  }

  function openEdit(r: PurchaseRecord) {
    editingRecord.value = r
    applyRecordFieldsToForm(r, false)
    if (typeof window !== 'undefined') {
      const panelEl = document.querySelector('.pe-panel')
      panelEl?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }
    setTimeout(() => {
      if (isRecordEditable(r)) entryPanel.value?.focusNextEntryInput('code')
      else entryPanel.value?.focusAddressInput?.()
    }, 50)
  }

  function syncEditingRecord(fresh: PurchaseRecord) {
    if (editingRecord.value?.id !== fresh.id) return
    const wasEditable = isRecordEditable(editingRecord.value)
    editingRecord.value = fresh
    // 编辑过程中记录在外部变为已入库/已付款：将锁定字段对齐到最新数据，保留当前编辑中的地址和备注
    if (wasEditable && !isRecordEditable(fresh)) {
      applyRecordFieldsToForm(fresh, true)
    }
  }

  async function doSave() {
    if (saving.value) return
    saving.value = true
    try { await saveEntry() }
    finally { saving.value = false }
  }

  async function saveEntry() {
    // 已入库或已付款记录仅提交收货地址和备注说明，避免触发商品/数量/结算等锁定字段校验
    if (editingRecord.value && isAddressRemarkOnly.value) {
      try {
        await updatePurchaseRecord(editingRecord.value.id, {
          address: form.address,
          remark: form.remark,
        })
        showToast({ severity: 'success', summary: '已更新收货地址和备注', detail: editingRecord.value.code, life: 2000 })
        resetForm()
        await loadRecords()
        void loadAddressSuggestions()
        focusCodeInput()
      } catch (error) {
        showToast({ severity: 'error', summary: '保存失败', detail: errMsg(error), life: 4000 })
      }
      return
    }

    // ── Validate required fields ──────────────────────────────────────────
    let hasError = false
    let codeUnverified = false

    const trimmedCode = form.code.trim()
    if (!trimmedCode) {
      codeErr.value = true
      hasError = true
    } else if (trimmedCode !== verifiedCode.value || !form.goodsId) {
      // The typed code has not been confirmed against the goods catalog.
      // Try a final silent lookup so users do not have to press Enter explicitly.
      const results = await searchByCode(trimmedCode)
      if (results.length === 1) {
        const hasEnteredPrice = !isPriceEmpty(form.price) && Number(form.price) > 0
        await fillGoods(results[0], { preservePrice: hasEnteredPrice })
      } else if (results.length > 1) {
        pickerGoods.value = results
        pickerVisible.value = true
        showToast({ severity: 'warn', summary: '请先选择商品', detail: '存在多个匹配编号，请在弹窗中选择', life: 3000 })
        return
      } else {
        codeErr.value = true
        codeUnverified = true
        hasError = true
      }
    }
    if (!form.spec.trim()) {
      specErr.value = true
      hasError = true
    }
    if (!form.unit.trim()) {
      unitErr.value = true
      hasError = true
    }
    if (!form.supplierName.trim()) {
      supplierErr.value = true
      hasError = true
    }
    if (form.qty == null || form.qty === 0) {
      hasError = true
    }
    if (form.price == null || form.price <= 0) {
      priceErr.value = true
      hasError = true
    }

    if (hasError) {
      if (codeUnverified) {
        showToast({
          severity: 'warn',
          summary: '编号未匹配到商品',
          detail: `「${trimmedCode}」不在商品库中，请检查编号或先在商品管理中创建`,
          life: 4000,
        })
        return
      }
      // Show a single toast pointing to the root cause
      const missing = [
        codeErr.value && '编号',
        specErr.value && '规格',
        unitErr.value && '单位',
        supplierErr.value && '供货商',
        (form.qty == null || form.qty === 0) && '数量（不能为0）',
        priceErr.value && '单价（必须大于0）',
      ].filter(Boolean).join('、')
      showToast({ severity: 'warn', summary: '请补全必填项', detail: `缺少：${missing}`, life: 3000 })
      return
    }

    // ── Build payload & save ──────────────────────────────────────────────
    const payload = {
      date: dateToIso(form.date),
      goodsId: form.goodsId ?? 0,
      code: form.code,
      spec: form.spec,
      colorCode: form.colorCode.trim(),
      unit: form.unit,
      qty: form.qty ?? 0,
      supplierId: form.supplierId ?? 0,
      supplierName: form.supplierName,
      price: form.price ?? 0,
      address: form.address,
      remark: form.remark,
    }
    try {
      if (editingRecord.value) {
        await updatePurchaseRecord(editingRecord.value.id, payload)
        showToast({ severity: 'success', summary: '已更新进货记录', detail: form.code, life: 2000 })
      } else {
        const isReturn = (payload.qty ?? 0) < 0
        const input: CreatePurchaseDto = {
          ...payload,
          warehouseId: await currentWarehouseParam(),
          stockStatus: isReturn ? 1 : 0,
          payStatus: 0,
          payAmount: null,
          payDate: null,
          payMethod: null,
        }
        const snapshot = JSON.stringify(form)
        try {
          await createPurchaseRecord(input)
        } catch (error) {
          if (!(error instanceof ApiError) || error.code !== 'PURCHASE_RETURN_STOCK_CONFIRM_REQUIRED') throw error
          const accepted = await askConfirm({
            header: '退货数量超过库存',
            message: error.message,
            acceptLabel: '仍然保存',
            rejectLabel: '返回修改',
            defaultFocus: 'reject',
          })
          if (!accepted) return
          if (JSON.stringify(form) !== snapshot) {
            showToast({ severity: 'warn', summary: '录入内容已变化', detail: '请重新核对后保存退货记录', life: 3500 })
            return
          }
          // The server checks the current policy and stock again; FORBID always wins.
          await createPurchaseRecord({ ...input, confirmStockShortage: true })
        }
        showToast({
          severity: 'success',
          summary: isReturn ? '已新增退货记录' : '已新增进货记录',
          detail: form.code,
          life: 2000,
        })
      }
      resetForm()
      await loadRecords()
      void loadAddressSuggestions()
      focusCodeInput()
    } catch (error) {
      const insufficient = error instanceof ApiError && error.code === 'PURCHASE_RETURN_STOCK_INSUFFICIENT'
      showToast({ severity: 'error', summary: insufficient ? '库存不足，已阻止保存' : '保存失败', detail: errMsg(error), life: 4000 })
      if (insufficient) entryPanel.value?.focusNextEntryInput('code')
    }
  }


  // ─── Quick-add goods modal ─────────────────────────────────────────────────
  const quickAddVisible = ref(false)
  const goodsUnits = ref<string[]>([])
  const goodsSpecs = ref<string[]>([])
  const quickAddPrefill = ref<Goods | null>(null)

  function openQuickAddGoods() {
    if (isAddressRemarkOnly.value) return
    // Pre-fill with current code so the user doesn't have to re-type it
    const code = form.code.trim()
    if (code) {
      quickAddPrefill.value = { id: 0, code, brand: '', spec: '', specUnit: '', specId: 0, unit: '', supplierId: 0, supplierName: '', price: 0, remark: '' }
    } else {
      quickAddPrefill.value = null
    }
    quickAddVisible.value = true
  }

  async function loadGoodsMeta() {
    const [units, specs] = await Promise.all([getGoodsUnits(), getGoodsSpecs()])
    goodsUnits.value = units
    goodsSpecs.value = specs
  }

  async function onQuickAddSave(data: { code: string; brand: string; spec: string; specUnit: string; specId: number; unit: string; supplierId: number; supplierName: string; price: number; remark: string }) {
    try {
      const created = await createGoods({
        code: data.code,
        brand: data.brand,
        spec: data.spec,
        specUnit: data.specUnit,
        specId: data.specId,
        unit: data.unit,
        supplierId: data.supplierId,
        supplierName: data.supplierName,
        price: data.price,
        remark: data.remark,
      })
      quickAddVisible.value = false
      // Auto-fill the purchase form with the newly created goods
      await fillGoods(created)
      showToast({ severity: 'success', summary: '商品已创建', detail: `${created.code} ${created.spec}`, life: 2500 })
      setTimeout(() => {
        if (form.goodsId === created.id) entryPanel.value?.focusNextEntryInput('code')
      }, 50)
    } catch (error) {
      showToast({ severity: 'error', summary: '创建商品失败', detail: errMsg(error), life: 4000 })
    }
  }


  return {
    saving,
    addressSuggestions,
    form,
    supplierErr,
    codeErr,
    specErr,
    unitErr,
    priceErr,
    editingRecord,
    isAddressRemarkOnly,
    entryPanel,
    subtotal,
    hasAutofill,
    goodsLookupMiss,
    formatSpecDisplay,
    pickerVisible,
    pickerGoods,
    quickAddVisible,
    goodsUnits,
    goodsSpecs,
    quickAddPrefill,
    focusCodeInput,
    onCodeEnter,
    onCodeInput,
    onPickerSelect,
    openQuickAddGoods,
    searchAddresses,
    doSave,
    resetForm,
    openEdit,
    syncEditingRecord,
    loadGoodsMeta,
    loadAddressSuggestions,
    onQuickAddSave,
  }
}
