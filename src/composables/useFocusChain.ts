import type { Ref } from 'vue'

type FocusTarget = { focus?: () => void; $el?: HTMLElement } | HTMLElement | null | undefined

function focusTarget(target: FocusTarget) {
  if (!target) return false
  if (typeof (target as { focus?: () => void }).focus === 'function') {
    ;(target as { focus: () => void }).focus()
    return true
  }
  const el = (target as { $el?: HTMLElement }).$el
  const input = el?.querySelector<HTMLElement>('input,textarea,button,[tabindex]:not([tabindex="-1"])')
  if (!input) return false
  input.focus()
  return true
}

export function useFocusChain(targets: Ref<FocusTarget>[]) {
  function focusAt(index: number) {
    return focusTarget(targets[index]?.value)
  }

  function focusNext(currentIndex: number) {
    for (let index = currentIndex + 1; index < targets.length; index++) {
      if (focusAt(index)) return true
    }
    return false
  }

  return { focusAt, focusNext }
}
