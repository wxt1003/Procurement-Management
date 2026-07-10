import { ref } from 'vue'
import type { Ref } from 'vue'

export function useCrudModal<T>() {
  const visible = ref(false)
  const editing = ref<T | null>(null) as Ref<T | null>

  function openAdd() {
    editing.value = null
    visible.value = true
  }

  function openEdit(item: T) {
    editing.value = item
    visible.value = true
  }

  function close() {
    visible.value = false
  }

  return { visible, editing, openAdd, openEdit, close }
}
