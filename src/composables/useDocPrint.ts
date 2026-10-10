/**
 * 进销存单据打印（销售出库 / 退货单、采购入库单）。
 *
 * 沿用项目里现成的打印链路：页面上挂一张打印版式 → window.print()，
 * 在 Electron 里直接出系统打印对话框（可选打印机，也可另存为 PDF）。
 *
 * 和报价单、账本打印的隔离：打印时给 <html> 加 `is-doc-printing`，只有带这个类时
 * 打印样式才把页面其他内容藏掉（见 components/print/doc-print.css）——不带类的打印
 * （报价单、账本）完全不受影响。纸张方向 / 大小写成一段临时的 @page，打完即删。
 *
 * 抬头与打印设置按模块缓存：一次会话里多次打印不重复请求；设置页保存后调 invalidate。
 */
import { ref } from 'vue'
import {
  defaultDocPrintSettings,
  defaultQuoteCompanyInfo,
  getDocPrintSettings,
  getQuoteCompanyInfo,
} from '../services/settingsService'
import type { DocPrintPaper, DocPrintSettings, QuoteCompanyInfo } from '../types'

const companyInfo = ref<QuoteCompanyInfo>({ ...defaultQuoteCompanyInfo })
const settings = ref<DocPrintSettings>({ ...defaultDocPrintSettings })
let loading: Promise<void> | null = null

const PAGE_RULES: Record<DocPrintPaper, string> = {
  A4: 'size: A4 portrait; margin: 12mm 12mm 10mm;',
  A4_LANDSCAPE: 'size: A4 landscape; margin: 10mm 12mm;',
  A5: 'size: A5 portrait; margin: 8mm 8mm 6mm;',
}

function load() {
  loading ??= Promise.all([getQuoteCompanyInfo(), getDocPrintSettings()]).then(([info, printSettings]) => {
    companyInfo.value = info
    settings.value = printSettings
  })
  return loading
}

/** 设置页保存后调用：下次打印重新取抬头和设置 */
export function invalidateDocPrintSettings() {
  loading = null
}

/**
 * 联名：一式一联不印联名；两联是客户 + 存根，三联再加一张。
 * 销售单第三联给送货司机，入库单的几联给供应商对账和仓库存档。
 */
export function copyLabels(kind: 'sales' | 'inbound', copies: number): string[] {
  const names = kind === 'sales' ? ['客户联', '存根联', '送货联'] : ['存根联', '供应商联', '仓库联']
  return copies > 1 ? names.slice(0, copies) : ['']
}

export function useDocPrint() {
  void load()

  /**
   * 打印当前挂在页面上的那张单据。等抬头和设置取回来、版式渲染完再调起打印；
   * window.print() 在对话框关掉之前不会返回，调用方可以接着做后续动作（比如问记不记欠款）。
   */
  /** 挂好打印样式（@page、只露出打印版式、文件名用标题）跑 action，跑完撤掉 */
  async function withPrintStyle(title: string, afterRender: () => Promise<void>, action: () => unknown) {
    await load()
    await afterRender()
    const pageStyle = document.createElement('style')
    pageStyle.dataset.docPrint = 'page'
    pageStyle.textContent = `@page { ${PAGE_RULES[settings.value.paper]} }`
    document.head.appendChild(pageStyle)
    const html = document.documentElement
    html.classList.add('is-doc-printing')
    const oldTitle = document.title
    // 另存为 PDF 时默认文件名取自页面标题
    document.title = title
    try {
      return await action()
    } finally {
      document.title = oldTitle
      html.classList.remove('is-doc-printing')
      pageStyle.remove()
    }
  }

  async function printDocument(title: string, afterRender: () => Promise<void>) {
    await withPrintStyle(title, afterRender, () => window.print())
  }

  /**
   * 导出 PDF（现有 A4 / A5 版式）：桌面版直接出文件、弹保存框，返回保存路径（取消返回 ''）；
   * 浏览器里没有这个能力，退回系统打印对话框（在里面选「另存为 PDF」），返回 null。
   */
  async function exportPdf(title: string, afterRender: () => Promise<void>): Promise<string | null> {
    const savePdf = window.desktop?.savePdf
    if (!savePdf) {
      await printDocument(title, afterRender)
      return null
    }
    return await withPrintStyle(title, afterRender, () => savePdf(title)) as string
  }

  return { companyInfo, settings, printDocument, exportPdf }
}
