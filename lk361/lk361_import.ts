/**
 * lk361 预备商品 → 新系统：建商品（或并入已有）+ 生成一张带成本的期初建账草稿；过账后再设批次库位。
 *
 * 运行（在项目根目录）：
 *   node lk361/run-import.mjs                 试导：复制一份 procurement.db 到 lk361/.work/import-trial.db 再导，正式库不动
 *   node lk361/run-import.mjs --apply         正式导入 procurement.db（先自动备份到 backups/）
 *   node lk361/run-import.mjs --locations     期初单过账后：给导入的批次设库位（加 --apply 对正式库）
 *   --db 路径：要导入的数据库，默认项目根目录的 procurement.db；正式库装在
 *            %APPDATA%\procurement-management\procurement.db。试导 / 正式导入 / 设库位都对它
 *   其他参数：--date 2026-10-20（期初日期，默认今天） --warehouse 渝北仓库 --yes（预检里要新建的一律同意）
 *            --supplier-type 本地批发商（新建供货商的类型） --replace（删掉上次导入还没过账的草稿再导）
 *            --archive 路径（备份库，默认 lk361/lk361_archive.db）
 *
 * 规则（用户 2026-10-11 确认，见 lk361/新旧库存数据处理办法（待定）.txt 与 lk361_prep.py）：
 * · 只导「合规、没跳过、lk361 结存 > 0」的预备商品；不合规的列出来，不导；
 * · 新系统没有的供货商 / 单位 / 规格 / 规格档案（包装换算）先问再建；品牌直接挂到供货商名下，库位直接建；
 * · 一个合并组 = 新系统一个商品；组里同色号的结存相加，期初成本按数量加权平均；
 * · 走新系统后端的正式函数（createGoods / createStockCountOrder…），校验、日志和界面操作一致；
 *   整个导入放在一个事务里，任何一步出错全部回滚。
 * 运行期间请关掉进销存程序，免得它缓存的数据和这里写进去的对不上。
 */
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline/promises'
import Database from 'better-sqlite3'
import {
  addGoodsSpec,
  addGoodsUnit,
  addStorageLocation,
  createGoods,
  createSpecProfile,
  createStockCountOrder,
  createSupplier,
  deleteStockCountOrder,
  getStockCountOrder,
  getLocationSplits,
  getStorageLocations,
  moveBatchLocation,
  normalizeColorCode,
  openAppDatabase,
  updateSupplier,
  type AppDatabase,
} from '../backend/db'

const ROOT = process.cwd()
const TRIAL_DB = path.join(ROOT, 'lk361', '.work', 'import-trial.db')
/** 期初单备注的前缀：认出「上次导入的草稿」靠它 */
const REMARK_TAG = '[lk361]'

/* ── 参数 ── */
const argv = process.argv.slice(2)
const flag = (name: string) => argv.includes(`--${name}`)
const option = (name: string) => {
  const index = argv.indexOf(`--${name}`)
  return index >= 0 ? argv[index + 1] : undefined
}
/** 路径里的 %APPDATA% / $env:APPDATA 自己展开：PowerShell 不展开 %…%，原样传进来会被当成相对路径 */
const expandEnv = (text: string) => text
  .replace(/%([A-Za-z_][A-Za-z0-9_]*)%/g, (whole, name: string) => process.env[name] ?? whole)
  .replace(/\$env:([A-Za-z_][A-Za-z0-9_]*)/gi, (whole, name: string) => process.env[name] ?? whole)
const DB_OPTION = option('db')
/** 目标库：--db 指定，默认项目根目录的 procurement.db */
const LIVE_DB = path.resolve(DB_OPTION ? expandEnv(DB_OPTION) : path.join(ROOT, 'procurement.db'))
const APPLY = flag('apply')
const YES = flag('yes')
const MODE = flag('locations') ? 'locations' : 'import'
const WAREHOUSE_NAME = option('warehouse') ?? '渝北仓库'
const COUNT_DATE = option('date') ?? new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)
const TARGET_KIND = APPLY ? 'live' : 'trial'
/** 备份库；测试时可以用 --archive 指向一份副本 */
const ARCHIVE = path.resolve(option('archive') ?? path.join(ROOT, 'lk361', 'lk361_archive.db'))

/* ── 小工具 ── */
const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
async function ask(question: string): Promise<boolean> {
  if (YES) {
    console.log(`${question} → --yes，同意`)
    return true
  }
  const answer = (await rl.question(`${question} [y/N] `)).trim().toLowerCase()
  return answer === 'y' || answer === 'yes'
}
async function choose(question: string, options: string[]): Promise<string> {
  const preset = option('supplier-type')
  if (preset) {
    if (!options.includes(preset)) throw new Error(`--supplier-type「${preset}」不存在，可选：${options.join('、')}`)
    return preset
  }
  console.log(question)
  options.forEach((name, i) => console.log(`  ${i + 1}. ${name}`))
  const answer = Number((await rl.question('输入序号：')).trim())
  if (!(answer >= 1 && answer <= options.length)) throw new Error('没有选择，已取消')
  return options[answer - 1]
}
const norm = (text: unknown) => String(text ?? '').trim()
const normSpec = (text: unknown) => norm(text).replace(/\s+/g, '').replace(/[×xX＊]/g, '*')
const round4 = (value: number) => Math.round(value * 10000) / 10000
/**
 * 规格 → [规格文字, 尺寸单位, 判断不了]，和 lk361_prep.py 的 split_spec 同一个规则（用户 2026-10-16 确认）：
 * 长*宽 → mm；数字后写了 mm/cm/m → 用写的、去掉单位；20kg / 混拼 等原样、无尺寸单位；光秃秃的数字判断不了
 */
function splitSpec(spec: string): [string, string, boolean] {
  const text = normSpec(spec)
  if (!text) return ['', '', false]
  if (/^\d+(?:\.\d+)?(?:\*\d+(?:\.\d+)?)+$/.test(text)) return [text, 'mm', false]
  const hit = text.match(/^(\d+(?:\.\d+)?(?:\*\d+(?:\.\d+)?)*)\s*(mm|cm|m)$/i)
  if (hit) return [hit[1], hit[2].toLowerCase(), false]
  if (/^\d+(?:\.\d+)?$/.test(text)) return [text, '', true]
  return [text, '', false]
}
const list = (items: string[], max = 20) => items.slice(0, max).join('、') + (items.length > max ? ` 等 ${items.length} 个` : '')

/* ── 读预备商品 ── */
interface PrepRow {
  gid: number; group_key: number
  code: string | null; supplier_name: string | null; spec: string | null; unit: string | null
  pack_unit: string | null; pack_qty: number | null; brand: string | null; target_goods_id: number | null
  color: string | null; location: string | null; price: number | null; status: string
  lk_code: string; fullname: string; stock_qty: number | null
}

function problemsOf(row: PrepRow): string[] {
  const found: string[] = []
  const merged = Boolean(row.target_goods_id)
  if (!norm(row.code)) found.push('缺编号')
  if (!merged && !norm(row.supplier_name)) found.push('缺供货商')
  if (!merged && !norm(row.spec)) found.push('缺规格')
  else if (!merged && splitSpec(norm(row.spec))[2]) found.push('规格缺单位')
  if (!merged && !norm(row.unit)) found.push('缺单位')
  if (!(Number(row.price) > 0)) found.push('缺进价')
  if (!norm(row.color)) found.push('缺色号')
  return found
}

function readPrep() {
  if (!fs.existsSync(ARCHIVE)) throw new Error(`找不到 ${ARCHIVE}`)
  const archive = new Database(ARCHIVE, { readonly: true })
  try {
    const rows = archive.prepare(`
      SELECT p.*, g.lk_code, g.fullname, g.stock_qty
      FROM lk_prep p JOIN lk_goods g ON g.gid = p.gid
      ORDER BY p.group_key, p.gid
    `).all() as PrepRow[]
    const listAt = (archive.prepare("SELECT value FROM lk_meta WHERE key = 'list_at'").get() as { value?: string } | undefined)?.value
    return { rows, listAt }
  } finally {
    archive.close()
  }
}

/* ── 打开目标库 ── */
async function openTarget(): Promise<{ db: AppDatabase; file: string }> {
  if (!fs.existsSync(LIVE_DB)) throw new Error(`找不到 ${LIVE_DB}`)
  if (APPLY) {
    if (MODE === 'import') {
      // 备份放在目标库旁边的 backups/，和程序自己的迁移备份、自动备份在一处
      const backupDir = path.join(path.dirname(LIVE_DB), 'backups')
      fs.mkdirSync(backupDir, { recursive: true })
      const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
      const backup = path.join(backupDir, `procurement-before-lk361-${stamp}.db`)
      const source = new Database(LIVE_DB, { readonly: true })
      await source.backup(backup)
      source.close()
      console.log(`已备份正式库 → ${backup}`)
    }
    return { db: openAppDatabase(LIVE_DB), file: LIVE_DB }
  }
  if (MODE === 'import') {
    // 试导每次都从正式库重新复制，保证看到的就是正式导入时会发生的事
    fs.mkdirSync(path.dirname(TRIAL_DB), { recursive: true })
    for (const suffix of ['', '-wal', '-shm']) fs.rmSync(TRIAL_DB + suffix, { force: true })
    const source = new Database(LIVE_DB, { readonly: true })
    await source.backup(TRIAL_DB)
    source.close()
    console.log(`试导：已复制正式库 → ${path.relative(ROOT, TRIAL_DB)}（正式库不动）`)
  } else if (!fs.existsSync(TRIAL_DB)) {
    throw new Error('还没有试导过，先运行一次不带 --locations 的试导')
  }
  return { db: openAppDatabase(TRIAL_DB), file: TRIAL_DB }
}

/* ── 导入 ── */
/** 一个批次 = 一个色号；members 记着各 lk361 货号自己的结存和库位，过账后按它们把数量分到各库位 */
interface Batch { colorCode: string; qty: number; cost: number; gids: number[]; lkCodes: string[]; members: Array<{ gid: number; qty: number; location: string }>; locations: Set<string> }
interface Group {
  key: number; leader: PrepRow; members: PrepRow[]
  code: string; supplierName: string; spec: string; specUnit: string; unit: string; packUnit: string; packQty: number
  brand: string; targetGoodsId: number
  goodsId?: number; action?: '并入指定商品' | '复用已有商品' | '新建商品'
  batches: Map<string, Batch>
}

async function runImport() {
  const { rows, listAt } = readPrep()
  console.log(`\nlk361 单据头 / 商品档案拉取时间：${listAt ?? '未知'}。lk361 停用前请重新拉一次档案，结存才是最终的`)
  const active = rows.filter(row => row.status !== 'skip')
  const bad = active.map(row => ({ row, problems: problemsOf(row) })).filter(item => item.problems.length > 0)
  const badGroups = new Set(bad.map(item => item.row.group_key))
  // 组里有一个字段不全，整组都不导：合并组是一个商品，导一半会让结存对不上
  const complete = active.filter(row => !badGroups.has(row.group_key))
  // 结存为 0 的批次只是没货了，不是数据有问题：单独去掉，不拖累组里有结存的（2026-10-16）
  const good = complete.filter(row => Number(row.stock_qty) > 0)
  const zero = complete.length - good.length
  console.log(`预备商品 ${rows.length} 个：跳过 ${rows.length - active.length}，字段不全 ${bad.length}（连同所在组共 ${active.length - complete.length} 个不导），`
    + `结存为 0 不导 ${zero}，可导入 ${good.length}`)
  if (bad.length) {
    const byProblem = new Map<string, string[]>()
    for (const item of bad) for (const p of item.problems) byProblem.set(p, [...(byProblem.get(p) ?? []), norm(item.row.code) || item.row.lk_code])
    for (const [p, codes] of byProblem) console.log(`  · ${p} ${codes.length}：${list(codes, 10)}`)
  }
  if (good.length === 0) throw new Error('没有可导入的商品，先在查看器「预备商品」里整理')

  const { db, file } = await openTarget()
  const warehouse = db.prepare('SELECT id FROM warehouses WHERE name = ?').get(WAREHOUSE_NAME) as { id: number } | undefined
  if (!warehouse) throw new Error(`新系统没有仓库「${WAREHOUSE_NAME}」`)
  const warehouseId = warehouse.id

  // 分组
  const groups = new Map<number, Group>()
  for (const row of good) {
    let group = groups.get(row.group_key)
    if (!group) {
      // 组级字段整组一样；组长结存为 0 被去掉时取组里别的成员也一样
      const leader = good.find(r => r.gid === row.group_key) ?? row
      group = {
        key: row.group_key, leader, members: [],
        code: norm(leader.code), supplierName: norm(leader.supplier_name),
        spec: splitSpec(norm(leader.spec))[0], specUnit: splitSpec(norm(leader.spec))[1], unit: norm(leader.unit),
        packUnit: norm(leader.pack_unit), packQty: Number(leader.pack_qty) || 0, brand: norm(leader.brand),
        targetGoodsId: Number(leader.target_goods_id) || 0, batches: new Map(),
      }
      groups.set(row.group_key, group)
    }
    group.members.push(row)
    const colorCode = normalizeColorCode(norm(row.color), db)
    const qty = Number(row.stock_qty)
    const batch = group.batches.get(colorCode) ?? { colorCode, qty: 0, cost: 0, gids: [], lkCodes: [], members: [], locations: new Set<string>() }
    // 成本先累计 Σ数量 × 进价，最后除以总数量
    batch.cost += qty * Number(row.price)
    batch.qty = round4(batch.qty + qty)
    batch.gids.push(row.gid)
    batch.lkCodes.push(row.lk_code)
    const location = norm(row.location)
    batch.members.push({ gid: row.gid, qty, location })
    if (location) batch.locations.add(location)
    group.batches.set(colorCode, batch)
  }
  for (const group of groups.values()) for (const batch of group.batches.values()) batch.cost = round4(batch.cost / batch.qty)
  // 包装单位和单位相同（1根=1根）等于没有换算，新系统也不允许：忽略这条包装换算，不拦导入
  const samePack = [...groups.values()].filter(g => g.packUnit && g.packUnit === g.unit)
  for (const g of samePack) { g.packUnit = ''; g.packQty = 0 }

  /* ── 预检 ── */
  console.log(`\n── 预检（目标：${file} · 仓库 ${WAREHOUSE_NAME}）──`)
  const supplierRows = db.prepare('SELECT id, name, brands FROM suppliers').all() as Array<{ id: number; name: string; brands: string }>
  const supplierByName = new Map(supplierRows.map(s => [s.name.trim().toLowerCase(), s]))
  const units = new Set((db.prepare('SELECT name FROM goods_units').all() as Array<{ name: string }>).map(r => r.name))
  const specs = new Set((db.prepare('SELECT name FROM goods_specs').all() as Array<{ name: string }>).map(r => r.name))
  const profiles = db.prepare('SELECT id, size_text, sub_unit, base_unit, sub_per_base, is_default FROM goods_spec_profiles')
    .all() as Array<{ id: number; size_text: string; sub_unit: string; base_unit: string; sub_per_base: number; is_default: number }>
  const findProfile = (g: Group) => profiles.find(p => p.size_text === g.spec && p.sub_unit === g.unit && p.base_unit === g.packUnit && Number(p.sub_per_base) === g.packQty)
  const existingLocations = new Set(getStorageLocations(db))

  const fresh = [...groups.values()].filter(g => !g.targetGoodsId)
  const missingTargets = [...groups.values()].filter(g => g.targetGoodsId && !db.prepare('SELECT 1 FROM goods WHERE id = ?').get(g.targetGoodsId))
  if (missingTargets.length) throw new Error(`「并入」的新系统商品不存在：${missingTargets.map(g => `${g.code} → #${g.targetGoodsId}`).join('、')}`)

  const missingSuppliers = [...new Set(fresh.map(g => g.supplierName).filter(name => !supplierByName.has(name.toLowerCase())))]
  const missingUnits = [...new Set(fresh.map(g => g.unit).filter(u => !units.has(u)))]
  const missingSpecs = [...new Set(fresh.map(g => g.spec).filter(s => !specs.has(s)))]
  const missingProfiles = [...new Map(fresh.filter(g => g.packUnit && g.packQty > 0 && !findProfile(g))
    .map(g => [`${g.spec}|${g.unit}|${g.packUnit}|${g.packQty}`, g])).values()]
  const newLocations = [...new Set([...groups.values()].flatMap(g => [...g.batches.values()].flatMap(b => [...b.locations])).filter(l => !existingLocations.has(l)))]
  const locationConflicts = [...groups.values()].flatMap(g => [...g.batches.values()].filter(b => b.locations.size > 1)
    .map(b => `${g.code}/${b.colorCode}（${b.members.map(m => `${m.location || '未指定'} ${m.qty}`).join('、')}）`))

  const stockLeft = db.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(qty), 0) AS qty FROM stock_balances WHERE warehouse_id = ? AND qty <> 0')
    .get(warehouseId) as { n: number; qty: number }
  const previous = db.prepare(`SELECT id, order_no, status FROM stock_count_orders WHERE remark LIKE ? AND status <> 'VOID'`)
    .all(`${REMARK_TAG}%`) as Array<{ id: number; order_no: string; status: string }>

  console.log(`商品组 ${groups.size} 个（指定并入 ${groups.size - fresh.length}），批次 ${[...groups.values()].reduce((n, g) => n + g.batches.size, 0)} 个`)
  if (stockLeft.n > 0) console.log(`⚠ ${WAREHOUSE_NAME}现在还有 ${stockLeft.n} 个批次有结存（合计 ${stockLeft.qty}）。测试数据清掉以前，期初单的账面数不是 0`)
  if (missingSuppliers.length) console.log(`· 新系统没有的供货商 ${missingSuppliers.length}：${list(missingSuppliers)}`)
  if (missingUnits.length) console.log(`· 新系统没有的单位 ${missingUnits.length}：${list(missingUnits)}`)
  if (missingSpecs.length) console.log(`· 新系统没有的规格 ${missingSpecs.length}：${list(missingSpecs)}`)
  if (missingProfiles.length) console.log(`· 新系统没有的包装换算 ${missingProfiles.length}：${list(missingProfiles.map(g => `${g.spec} 1${g.packUnit}=${g.packQty}${g.unit}`))}`)
  if (samePack.length) console.log(`· 包装单位和单位相同，忽略包装换算 ${samePack.length}：${list(samePack.map(g => `${g.code}（1${g.unit}=1${g.unit}）`))}`)
  if (newLocations.length) console.log(`· 将直接新建的库位 ${newLocations.length}：${list(newLocations)}`)
  if (locationConflicts.length) console.log(`· 合并后同一批次分在几处库位（过账后按各货号的数量分开记）${locationConflicts.length}：${list(locationConflicts, 8)}`)

  if (previous.some(o => o.status === 'POSTED')) {
    throw new Error(`已经导入并过账过：${previous.filter(o => o.status === 'POSTED').map(o => o.order_no).join('、')}。不能重复导入`)
  }
  if (previous.length && !flag('replace')) {
    throw new Error(`上次导入的期初草稿还在：${previous.map(o => o.order_no).join('、')}。要重导请加 --replace（会先删掉这张草稿）`)
  }

  // 要新建的先问；任何一类不同意就整体取消（缺了它们这些商品建不起来）
  let supplierType = ''
  if (missingSuppliers.length) {
    if (!await ask(`新建这 ${missingSuppliers.length} 个供货商？`)) throw new Error('已取消：供货商不新建就导不了这些商品，可在查看器里改成已有的供货商')
    const types = (db.prepare('SELECT name FROM supplier_types ORDER BY rowid').all() as Array<{ name: string }>).map(r => r.name)
    supplierType = await choose('新建供货商的类型：', types)
  }
  if (missingUnits.length && !await ask(`新建这 ${missingUnits.length} 个单位？`)) throw new Error('已取消')
  if (missingSpecs.length && !await ask(`新建这 ${missingSpecs.length} 个规格？`)) throw new Error('已取消')
  if (missingProfiles.length && !await ask(`新建这 ${missingProfiles.length} 条包装换算（规格档案）？`)) throw new Error('已取消')
  if (APPLY && !await ask(`确认写入正式库 ${file}？`)) throw new Error('已取消')

  /* ── 写入（一个事务） ── */
  const result = db.transaction(() => {
    for (const order of previous) deleteStockCountOrder(db, order.id)
    for (const name of missingSuppliers) {
      const created = createSupplier(db, { name, type: supplierType, remark: 'lk361 迁移时新建' })
      supplierByName.set(name.toLowerCase(), { id: created.id, name: created.name, brands: '[]' })
    }
    for (const unit of missingUnits) addGoodsUnit(db, unit)
    for (const spec of missingSpecs) addGoodsSpec(db, spec)
    for (const g of missingProfiles) {
      const created = createSpecProfile(db, { sizeText: g.spec, specUnit: g.specUnit, subUnit: g.unit, baseUnit: g.packUnit, subPerBase: g.packQty })
      profiles.push({ id: created.id, size_text: created.sizeText, sub_unit: created.subUnit, base_unit: created.baseUnit, sub_per_base: created.subPerBase, is_default: created.isDefault ? 1 : 0 })
    }
    for (const location of newLocations) addStorageLocation(db, location)

    // 品牌直接挂到供货商名下（用户 2026-10-11：品牌是人工确认过的）
    const brandsToAdd = new Map<number, Set<string>>()
    for (const g of fresh) {
      if (!g.brand) continue
      const supplier = supplierByName.get(g.supplierName.toLowerCase())!
      const set = brandsToAdd.get(supplier.id) ?? new Set<string>()
      set.add(g.brand)
      brandsToAdd.set(supplier.id, set)
    }
    let brandsAdded = 0
    for (const [supplierId, brands] of brandsToAdd) {
      const row = db.prepare('SELECT brands FROM suppliers WHERE id = ?').get(supplierId) as { brands: string }
      let current: string[] = []
      try { current = JSON.parse(row.brands || '[]') } catch { current = [] }
      const next = [...new Set([...current, ...brands])]
      if (next.length !== current.length) {
        brandsAdded += next.length - current.length
        updateSupplier(db, supplierId, { brands: next })
      }
    }

    // 商品：指定并入 → 用它；新系统已有 编号 + 供货商 + 规格 都相同的 → 复用；否则新建
    const findSame = db.prepare(`
      SELECT id FROM goods WHERE TRIM(code) = ? COLLATE NOCASE AND supplier_id = ?
        AND REPLACE(REPLACE(REPLACE(spec, ' ', ''), '×', '*'), 'x', '*') = ?
      ORDER BY id LIMIT 1`)
    for (const g of groups.values()) {
      if (g.targetGoodsId) {
        g.goodsId = g.targetGoodsId
        g.action = '并入指定商品'
        continue
      }
      const supplier = supplierByName.get(g.supplierName.toLowerCase())!
      const same = findSame.get(g.code, supplier.id, g.spec) as { id: number } | undefined
      if (same) {
        g.goodsId = same.id
        g.action = '复用已有商品'
        continue
      }
      const profile = g.packUnit && g.packQty > 0 ? findProfile(g) : undefined
      const totalQty = [...g.batches.values()].reduce((n, b) => n + b.qty, 0)
      const avgPrice = round4([...g.batches.values()].reduce((n, b) => n + b.qty * b.cost, 0) / totalQty)
      const created = createGoods(db, {
        code: g.code, brand: g.brand, spec: g.spec, specUnit: g.specUnit,
        // 默认规格档案跟随即可（0）；不是默认的那条要显式绑定
        specId: profile && !profile.is_default ? profile.id : 0,
        unit: g.unit, supplierId: supplier.id, price: avgPrice,
        remark: `lk361 迁移：货号 ${g.members.map(m => m.lk_code).join('、')}`.slice(0, 200),
      })
      g.goodsId = created.id
      g.action = '新建商品'
    }

    // 期初建账草稿。两个没合并的组也可能落到同一个新系统商品（编号 + 供货商 + 规格都相同，
    // 或都并入同一件）——那就是同一个商品，按「商品 × 色号」再汇总一次：数量相加、成本按数量加权
    const lines = new Map<string, { goodsId: number; colorCode: string; qty: number; costSum: number; lkCodes: string[] }>()
    for (const g of groups.values()) for (const b of g.batches.values()) {
      const key = `${g.goodsId}|${b.colorCode}`
      const line = lines.get(key) ?? { goodsId: g.goodsId!, colorCode: b.colorCode, qty: 0, costSum: 0, lkCodes: [] }
      line.qty = round4(line.qty + b.qty)
      line.costSum += b.qty * b.cost
      line.lkCodes.push(...b.lkCodes)
      lines.set(key, line)
    }
    const sharedGoods = new Set([...groups.values()].map(g => g.goodsId)).size
    const items = [...lines.values()].map(line => ({
      goodsId: line.goodsId, colorCode: line.colorCode, actualQty: line.qty, costPrice: round4(line.costSum / line.qty),
      remark: `lk361 货号 ${line.lkCodes.join('、')}`.slice(0, 200),
    }))
    const order = createStockCountOrder(db, {
      date: COUNT_DATE, countType: 'OPENING', warehouseId,
      remark: `${REMARK_TAG} 从 lk361 迁移的期初库存（${groups.size} 个商品）`,
      items,
    })
    return { order, brandsAdded, sharedGoods }
  })()

  /* ── 记录导入结果（库位要等过账后按它设） ── */
  const archive = new Database(ARCHIVE)
  try {
    archive.exec(`
      CREATE TABLE IF NOT EXISTS lk_import_map (
        target TEXT NOT NULL, gid INTEGER NOT NULL, goods_id INTEGER NOT NULL, color_code TEXT NOT NULL,
        location TEXT, order_no TEXT NOT NULL, action TEXT, imported_at TEXT NOT NULL,
        PRIMARY KEY (target, gid)
      )`)
    // 每个货号导入的数量（2026-10-24）：同色号分在几处库位时，过账后按它把数量挪到各处
    const columns = (archive.prepare('PRAGMA table_info(lk_import_map)').all() as Array<{ name: string }>).map(c => c.name)
    if (!columns.includes('qty')) archive.exec('ALTER TABLE lk_import_map ADD COLUMN qty REAL')
    const now = new Date().toISOString()
    const write = archive.transaction(() => {
      archive.prepare('DELETE FROM lk_import_map WHERE target = ?').run(TARGET_KIND)
      const insert = archive.prepare(`INSERT INTO lk_import_map (target, gid, goods_id, color_code, location, order_no, action, imported_at, qty)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      for (const g of groups.values()) for (const b of g.batches.values()) for (const m of b.members) {
        insert.run(TARGET_KIND, m.gid, g.goodsId, b.colorCode, m.location || null, result.order.orderNo, g.action, now, m.qty)
      }
      // 正式导入才更新对照表（lk361 商品 → 新系统商品）。整张按本次重写：
      // 对着开发库预演过的 --apply 会留下别的库的商品 id，只覆盖本次的货号就会把它们留成脏记录（2026-10-24）
      if (TARGET_KIND === 'live') {
        archive.prepare(`DELETE FROM lk_goods_map WHERE status = 'imported'`).run()
        const map = archive.prepare(`INSERT INTO lk_goods_map(gid, goods_id, status, note, updated_at) VALUES (?, ?, 'imported', ?, ?)
          ON CONFLICT(gid) DO UPDATE SET goods_id = excluded.goods_id, status = excluded.status, note = excluded.note, updated_at = excluded.updated_at`)
        for (const g of groups.values()) for (const b of g.batches.values()) for (const gid of b.gids) {
          map.run(gid, g.goodsId, `色号 ${b.colorCode} · ${result.order.orderNo}`, now)
        }
      }
    })
    write()
  } finally {
    archive.close()
  }

  const order = getStockCountOrder(db, result.order.id)
  const count = (action: string) => [...groups.values()].filter(g => g.action === action).length
  const totalCost = order.items!.reduce((sum, item) => sum + item.actualQty * (item.costPrice ?? 0), 0)
  console.log(`\n── 完成 ──`)
  console.log(`商品组 ${groups.size} 个 → 新系统商品 ${result.sharedGoods} 个：新建 ${count('新建商品')}，复用已有 ${count('复用已有商品')}，并入指定 ${count('并入指定商品')}`
    + (groups.size > result.sharedGoods ? `（${groups.size - result.sharedGoods} 个组和别的组编号、供货商、规格都相同，并成了同一个商品）` : ''))
  console.log(`新建供货商 ${missingSuppliers.length}、单位 ${missingUnits.length}、规格 ${missingSpecs.length}、包装换算 ${missingProfiles.length}、库位 ${newLocations.length}；供货商名下新增品牌 ${result.brandsAdded}`)
  console.log(`期初建账草稿 ${order.orderNo}（${COUNT_DATE}）：${order.items!.length} 行，合计成本 ¥${totalCost.toFixed(2)}`)
  console.log(APPLY
    ? `下一步：在进销存「库存管理 → 盘点单」打开这张草稿，核对后过账；过账后运行 node lk361/run-import.mjs --locations --apply${option('db') ? ` --db "${LIVE_DB}"` : ''} 设库位`
    : '这是试导。要在界面里看结果，可以临时把 lk361/.work/import-trial.db 当数据库打开；确认无误后加 --apply 正式导入')
  db.close()
}

/* ── 过账后设库位 ── */
/**
 * 盘点单不选库位，过账后期初数量都在「未指定库位」。这里按每个 lk361 货号导入的数量，
 * 从「未指定」挪到它写的库位；同色号的几个货号写了不同库位，就分在几处各记各的（2026-10-24）。
 */
async function runLocations() {
  const { db, file } = await openTarget()
  const archive = new Database(ARCHIVE, { readonly: true })
  const rows = archive.prepare(`
    SELECT goods_id, color_code, location, ROUND(SUM(qty), 4) AS qty, MAX(order_no) AS order_no FROM lk_import_map
    WHERE target = ? AND location IS NOT NULL AND qty > 0 GROUP BY goods_id, color_code, location
  `).all(TARGET_KIND) as Array<{ goods_id: number; color_code: string; location: string; qty: number; order_no: string }>
  archive.close()
  if (rows.length === 0) throw new Error('没有要设库位的批次（还没导入、导入时还没记数量，或者都没写库位）')
  const order = db.prepare('SELECT status, warehouse_id FROM stock_count_orders WHERE order_no = ?').get(rows[0].order_no) as { status: string; warehouse_id: number } | undefined
  if (!order) throw new Error(`期初单 ${rows[0].order_no} 不在 ${file} 里`)
  if (order.status !== 'POSTED') throw new Error(`期初单 ${rows[0].order_no} 还没过账（${order.status}），过账后再设库位`)
  // 只挪还差的部分：那一处已经有这么多了就跳过，重复运行（或跑到一半中断后再跑）不会再挪一遍（2026-10-24）
  let changed = 0
  let done = 0
  const failed: string[] = []
  for (const row of rows) {
    const there = getLocationSplits(db, row.goods_id, row.color_code, order.warehouse_id)
      .find(split => split.location === row.location)?.qty ?? 0
    const missing = round4(row.qty - there)
    if (missing <= 0) {
      done += 1
      continue
    }
    try {
      moveBatchLocation(db, {
        goodsId: row.goods_id, colorCode: row.color_code, warehouseId: order.warehouse_id,
        from: '', to: row.location, qty: missing, merge: true,
      })
      changed += 1
    } catch (err) {
      failed.push(`#${row.goods_id}/${row.color_code} → ${row.location} ${missing}：${(err as Error).message}`)
    }
  }
  console.log(`已设库位 ${changed} 处${done ? `，已经在库位上 ${done} 处（跳过）` : ''}${failed.length ? `，失败 ${failed.length}：\n  ${failed.join('\n  ')}` : ''}`)
  db.close()
}

;(async () => {
  try {
    if (MODE === 'locations') await runLocations()
    else await runImport()
  } catch (err) {
    console.error(`\n✗ ${(err as Error).message}`)
    process.exitCode = 1
  } finally {
    rl.close()
  }
})()
