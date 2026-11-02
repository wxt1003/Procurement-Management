// 仅用于视觉验证的样例，合计始终从各行计算。
const rows = [
  {code:'HM8812A',brand:'宏盛陶瓷',spec:'800 × 800mm 全瓷通体砖',colorCode:'26A',location:'A-01',qty:'120',unit:'箱',qtyFrom:null,qtyReason:'',price:'68.50',priceFrom:null,priceNote:''},
  {code:'BS12680',brand:'柏森',spec:'600 × 1200mm 柔光砖',colorCode:'B03',location:'B-02  60箱\nC-01  26箱',qty:'86',unit:'箱',qtyFrom:'90',qtyReason:'运输破损 4 箱',price:'52.80',priceFrom:'50.00',priceNote:'费用分摊'},
  {code:'YH6060',brand:'远航建材',spec:'600 × 600mm 防滑地砖',colorCode:'A12',location:'未指定',qty:'200',unit:'箱',qtyFrom:null,qtyReason:'',price:'12.60',priceFrom:'12.00',priceNote:'手动调整'},
]
const totalQty = rows.reduce((sum,row)=>sum+Number(row.qty),0)
const totalCents = rows.reduce((sum,row)=>sum+Number(row.qty)*Math.round(Number(row.price)*100),0)
console.assert(totalQty===406 && totalCents===1528080,'预览样例合计不一致')
export const payload = {
  header:'确认审核入库',supplier:'佛山市南海区宏盛陶瓷建材有限公司',date:'2026-11-02',rows,
  showPrice:true,totalQty:totalQty.toLocaleString('zh-CN')+' 箱',totalCost:(totalCents/100).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2}),
  changes:{text:'1 行实收与应收不同（合计 -4箱），1 行单价手动调整，1 行单价含费用分摊，划线的是原值',tone:'warn'},
  footnote:'审核入库后立即计入库存，撤回只能红冲',acceptLabel:'审核入库',
}
