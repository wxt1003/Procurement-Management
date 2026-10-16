/**
 * 带临时纸张设置调起打印。
 * @page 不受 scoped 限制、对整页生效，各页面代码又会被预取进来，
 * 写死在组件样式里会互相覆盖（比如工资汇总的横版把报价单也变成横版）。
 * 所以只在打印这一刻挂上，window.print() 返回（对话框关掉）后立刻撤掉。
 */
export function printWithPageRule(rule: string) {
  const pageStyle = document.createElement('style')
  pageStyle.textContent = `@page { ${rule} }`
  document.head.appendChild(pageStyle)
  try {
    window.print()
  } finally {
    pageStyle.remove()
  }
}
