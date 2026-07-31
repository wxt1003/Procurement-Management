import { computed, ref, watch, type Ref } from 'vue'

type RowId = string | number
type RowWithId = { id: RowId }

export function useTableSelection<T extends RowWithId>(rows: Ref<T[]>) {
  const selectedIds = ref<RowId[]>([])

  const visibleIds = computed(() => rows.value.map(row => row.id))
  const selectedCount = computed(() => selectedIds.value.length)
  const allVisibleSelected = computed(() =>
    visibleIds.value.length > 0 && visibleIds.value.every(id => selectedIds.value.includes(id))
  )
  const someVisibleSelected = computed(() =>
    visibleIds.value.some(id => selectedIds.value.includes(id)) && !allVisibleSelected.value
  )

  function toggleAllVisible(event: Event) {
    const checked = (event.target as HTMLInputElement).checked
    if (checked) {
      selectedIds.value = Array.from(new Set([...selectedIds.value, ...visibleIds.value]))
      return
    }
    const visible = new Set(visibleIds.value)
    selectedIds.value = selectedIds.value.filter(id => !visible.has(id))
  }

  watch(rows, nextRows => {
    const ids = new Set(nextRows.map(row => row.id))
    selectedIds.value = selectedIds.value.filter(id => ids.has(id))
  })

  return {
    selectedIds,
    selectedCount,
    allVisibleSelected,
    someVisibleSelected,
    toggleAllVisible,
  }
}
