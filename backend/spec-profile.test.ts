import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import {
  addGoodsSpec,
  createGoods,
  createPurchase,
  createPurchaseOrder,
  createSpecProfile,
  deleteSpecProfile,
  getGoods,
  getPurchaseOrder,
  getPurchases,
  getGoodsSpecs,
  getSpecProfiles,
  getSpecSizeCoverage,
  openAppDatabase,
  previewRenameSpecSize,
  renameSpecSize,
  setAttendanceSalaryPassword,
  SPEC_RENAME_SECURITY_THRESHOLD,
  setDefaultSpecProfile,
  updateGoods,
  updatePurchase,
  updatePurchaseOrder,
  updateSpecProfile,
  type AppDatabase,
} from './db'

const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-spec-profile-'))
let db: AppDatabase | null = null

/** getGoods 的返回类型是「数组 | 分页结果」的联合，不传分页时拿到的是数组。 */
function goodsByCode(database: AppDatabase, code: string) {
  const result = getGoods(database, { code })
  assert.ok(Array.isArray(result), 'getGoods 不带分页参数时应返回数组')
  assert.ok(result.length > 0, `没有找到编号 ${code}`)
  return result[0]
}

function expectValidationError(action: () => unknown, fragment: string) {
  assert.throws(action, error => {
    assert.match((error as Error).message, new RegExp(fragment))
    return true
  })
}

try {
  db = openAppDatabase(path.join(tempDir, 'test.db'))

  // ── 建表与加列 ──────────────────────────────────────────────────────
  const profileColumns = new Set(
    (db.prepare('PRAGMA table_info(goods_spec_profiles)').all() as Array<{ name: string }>).map(c => c.name),
  )
  for (const column of [
    'size_text', 'spec_unit', 'sub_unit', 'base_unit', 'sub_per_base', 'weight_per_base', 'is_default', 'remark',
  ]) {
    assert.ok(profileColumns.has(column), `goods_spec_profiles 缺列：${column}`)
  }
  const goodsColumns = new Set(
    (db.prepare('PRAGMA table_info(goods)').all() as Array<{ name: string }>).map(c => c.name),
  )
  assert.ok(goodsColumns.has('spec_id'))
  const purchaseColumns = new Set(
    (db.prepare('PRAGMA table_info(purchase_records)').all() as Array<{ name: string }>).map(c => c.name),
  )
  assert.ok(purchaseColumns.has('spec_unit'))

  // 新列的索引不能沿用已被 goods(spec, id DESC) 占掉的 idx_goods_spec_id
  const specRefIndex = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_goods_spec_ref'")
    .get() as { sql?: string } | undefined
  assert.match(String(specRefIndex?.sql ?? ''), /goods\s*\(\s*spec_id\s*\)/)

  // ── 规格 CRUD ───────────────────────────────────────────────────────
  const fourPiece = createSpecProfile(db, {
    sizeText: '600x600', specUnit: 'mm', subUnit: '片', baseUnit: '箱', subPerBase: 4, weightPerBase: 28,
  })
  // 该尺寸的第一条自动成为默认，否则 spec_id = 0 的编号会全部解析不到规格
  assert.equal(fourPiece.isDefault, true)

  const fivePiece = createSpecProfile(db, {
    sizeText: '600x600', specUnit: 'mm', subUnit: '片', baseUnit: '箱', subPerBase: 5, weightPerBase: 30,
  })
  // 同尺寸的第二条不抢默认
  assert.equal(fivePiece.isDefault, false)

  // 单位对不是写死的片/箱：同一尺寸下按支论、按盒装的规则要能并存
  const stripBox = createSpecProfile(db, {
    sizeText: '600x600', subUnit: '支', baseUnit: '盒', subPerBase: 7, weightPerBase: 5,
  })
  // 默认按「尺寸 + 录入单位」分组，所以这条是「支」这一组的第一条 → 自动成为默认，
  // 而且不会抢走「片」那一组已有的默认
  assert.equal(stripBox.isDefault, true)
  assert.equal(getSpecProfiles(db, { sizeText: '600x600' }).filter(p => p.isDefault).length, 2)

  // 规则重复要被拦下，而不是撞唯一索引报 SQLite 错
  expectValidationError(
    () => createSpecProfile(db!, {
      sizeText: '600x600', subUnit: '片', baseUnit: '箱', subPerBase: 4, weightPerBase: 28,
    }),
    '规格已存在',
  )
  // 只是单位不同就不算重复：7支/盒 和 7片/箱 是两条规则
  const sevenPiece = createSpecProfile(db, {
    sizeText: '600x600', subUnit: '片', baseUnit: '箱', subPerBase: 7, weightPerBase: 5,
  })
  assert.equal(sevenPiece.subPerBase, 7)

  // 倍数必须一次填完：DEFAULT 0 的空壳记录会撞 idx_spec_profile_rule
  expectValidationError(
    () => createSpecProfile(db!, { sizeText: '800x800', subUnit: '片', baseUnit: '箱' }),
    '换算倍数必须大于 0',
  )
  expectValidationError(
    () => createSpecProfile(db!, { sizeText: '', subUnit: '片', baseUnit: '箱', subPerBase: 4 }),
    '规格尺寸不能为空',
  )
  // 单位是规则的一部分，缺了就永远匹配不上任何编号
  expectValidationError(
    () => createSpecProfile(db!, { sizeText: '800x800', baseUnit: '箱', subPerBase: 4 }),
    '录入单位不能为空',
  )
  expectValidationError(
    () => createSpecProfile(db!, { sizeText: '800x800', subUnit: '片', subPerBase: 4 }),
    '包装单位不能为空',
  )
  expectValidationError(
    () => createSpecProfile(db!, { sizeText: '800x800', subUnit: '片', baseUnit: '片', subPerBase: 4 }),
    '不能相同',
  )
  // 重量可以留空（当前只展示）
  const noWeight = createSpecProfile(db, {
    sizeText: '800x800', subUnit: '片', baseUnit: '箱', subPerBase: 3,
  })
  assert.equal(noWeight.weightPerBase, 0)

  // 设默认要在事务里先清后置，否则部分唯一索引会在中间态抛错
  setDefaultSpecProfile(db, fivePiece.id)
  const afterSetDefault = getSpecProfiles(db, { sizeText: '600x600' })
  assert.deepEqual(
    afterSetDefault.filter(p => p.isDefault && p.subUnit === '片').map(p => p.id),
    [fivePiece.id],
  )
  // 默认的作用域是「尺寸 + 录入单位」，所以「支」那一组的默认不受影响
  assert.equal(
    (db.prepare(`SELECT COUNT(*) AS n FROM goods_spec_profiles
       WHERE size_text = '600x600' AND sub_unit = '片' AND is_default = 1`)
      .get() as { n: number }).n,
    1,
  )
  assert.equal(getSpecProfiles(db, { sizeText: '600x600' }).find(p => p.id === stripBox.id)?.isDefault, true)

  updateSpecProfile(db, fourPiece.id, { weightPerBase: 29 })
  assert.equal(getSpecProfiles(db, { sizeText: '600x600' }).find(p => p.id === fourPiece.id)?.weightPerBase, 29)
  // 改成和同尺寸另一条完全相同的规则，也要被拦下
  expectValidationError(
    () => updateSpecProfile(db!, fourPiece.id, { subPerBase: 5, weightPerBase: 30 }),
    '规格已存在',
  )
  // 把某组的默认改到别的单位下：原来那组不能留下一堆没有默认的悬空规则
  {
    const movedAway = createSpecProfile(db, {
      sizeText: '999x999', subUnit: '块', baseUnit: '托', subPerBase: 12,
    })
    assert.equal(movedAway.isDefault, true)
    const staying = createSpecProfile(db, {
      sizeText: '999x999', subUnit: '块', baseUnit: '托', subPerBase: 20,
    })
    assert.equal(staying.isDefault, false)

    updateSpecProfile(db, movedAway.id, { subUnit: '袋', baseUnit: '箱' })
    const after = getSpecProfiles(db, { sizeText: '999x999' })
    // 搬过去的那条是新组的第一条 → 自动成为默认
    assert.equal(after.find(p => p.id === movedAway.id)?.isDefault, true)
    // 原来那组剩下的一条顶上，不会整组失去默认
    assert.equal(after.find(p => p.id === staying.id)?.isDefault, true)

    deleteSpecProfile(db, movedAway.id)
    deleteSpecProfile(db, staying.id)
  }
  deleteSpecProfile(db, sevenPiece.id)
  deleteSpecProfile(db, stripBox.id)

  // ── goods.spec_id 的绑定与释放 ──────────────────────────────────────
  const followsDefault = createGoods(db, { code: 'A-1', spec: '600x600', specUnit: 'mm', unit: '箱', price: 50 })
  // 不传 specId 就是 0 —— 跟随该尺寸的默认规格，没有一次性回填
  assert.equal(followsDefault.specId, 0)

  const boundGoods = updateGoods(db, followsDefault.id, { specId: fourPiece.id })
  assert.equal(boundGoods.specId, fourPiece.id)
  // 改默认不影响人工显式绑定
  setDefaultSpecProfile(db, fourPiece.id)
  setDefaultSpecProfile(db, fivePiece.id)
  assert.equal(goodsByCode(db, 'A-1').specId, fourPiece.id)

  // 删规格：绑定它的编号退回「跟随默认」，不留悬空引用
  deleteSpecProfile(db, fourPiece.id)
  assert.equal(goodsByCode(db, 'A-1').specId, 0)
  // 删掉的是默认时，同尺寸剩下的一条顶上来，尺寸不会失去默认
  deleteSpecProfile(db, fivePiece.id)
  const rebuilt = createSpecProfile(db, {
    sizeText: '600x600', subUnit: '片', baseUnit: '箱', subPerBase: 4, weightPerBase: 28,
  })
  const second = createSpecProfile(db, {
    sizeText: '600x600', subUnit: '片', baseUnit: '箱', subPerBase: 6, weightPerBase: 33,
  })
  setDefaultSpecProfile(db, second.id)
  deleteSpecProfile(db, second.id)
  assert.equal(getSpecProfiles(db, { sizeText: '600x600' }).find(p => p.id === rebuilt.id)?.isDefault, true)

  // ── 补资料工作队列：每个尺寸覆盖多少编号、配了几条换算规则 ──────────
  createGoods(db, { code: 'COV-1', spec: '600x600', unit: '箱', price: 1 })
  createGoods(db, { code: 'COV-2', spec: '600x600', unit: '箱', price: 1 })
  createGoods(db, { code: 'COV-3', spec: '900x900', unit: '箱', price: 1 })
  createGoods(db, { code: 'COV-4', spec: '   ', unit: '箱', price: 1 })
  {
    const cover = getSpecSizeCoverage(db)
    const bySize = new Map(cover.map(item => [item.sizeText, item]))
    // 600x600 有 A-1 + COV-1 + COV-2 三个编号，且已经配了一条换算规则
    assert.equal(bySize.get('600x600')?.goodsCount, 3)
    assert.equal(bySize.get('600x600')?.profileCount, 1)
    // 900x900 还没配换算——这类尺寸就是待办队列
    assert.equal(bySize.get('900x900')?.goodsCount, 1)
    assert.equal(bySize.get('900x900')?.profileCount, 0)
    // 空白规格不进队列，否则队列里会挂一条没法处理的空行
    assert.equal(bySize.has('   '), false)
    assert.equal(bySize.has(''), false)
    // 覆盖编号多的排前面，补资料先从收益最大的做
    assert.ok((cover[0]?.goodsCount ?? 0) >= (cover[cover.length - 1]?.goodsCount ?? 0))
  }

  // ── purchase_records.spec_unit 快照 ─────────────────────────────────
  const snapGoods = createGoods(db, { code: 'B-1', spec: '800x800', specUnit: 'mm', unit: '箱', price: 60 })
  const direct = createPurchase(db, {
    date: '2026-09-07', goodsId: snapGoods.id, code: 'B-1', spec: '800x800', unit: '箱',
    qty: 10, supplierId: 0, supplierName: '李老板', price: 60,
  })
  assert.equal(direct.specUnit, 'mm')

  const order = createPurchaseOrder(db, {
    date: '2026-09-07', supplierId: 0, supplierName: '李老板',
    items: [{ goodsId: snapGoods.id, code: 'B-1', spec: '800x800', unit: '箱', qty: 20, price: 60 }],
  })
  assert.equal(order.items[0].specUnit, 'mm')

  // 改商品档案后，历史单据的规格单位不再跟着变
  updateGoods(db, snapGoods.id, { specUnit: 'cm' })
  assert.equal(getPurchases(db, {}).rows.find(r => r.id === direct.id)?.specUnit, 'mm')
  assert.equal(getPurchaseOrder(db, order.id).items[0].specUnit, 'mm')
  // 但商品档案自己是新值，说明快照没有反向污染主数据
  assert.equal(goodsByCode(db, 'B-1').specUnit, 'cm')

  // 编辑单据时换了编号，快照跟着新商品重取
  const otherGoods = createGoods(db, { code: 'C-1', spec: '300x600', specUnit: 'inch', unit: '箱', price: 20 })
  const moved = updatePurchase(db, direct.id, { goodsId: otherGoods.id, code: 'C-1' })
  assert.equal(moved.specUnit, 'inch')
  // 编号查不到商品（goodsId = 0）时存空串，与这一列上线前 LEFT JOIN 取到 NULL 的表现一致
  assert.equal(updatePurchase(db, direct.id, { goodsId: 0, code: '手填' }).specUnit, '')

  const editedOrder = updatePurchaseOrder(db, order.id, {
    date: '2026-09-07', supplierId: 0, supplierName: '李老板',
    items: [{
      id: order.items[0].id, goodsId: otherGoods.id, code: 'C-1', spec: '300x600', unit: '箱', qty: 20, price: 60,
    }],
  })
  assert.equal(editedOrder.items[0].specUnit, 'inch')

  // 阶段 4a 要用的解析入口：单据带出编号当前绑定的规格 id，而不是按 spec 文本猜
  updateGoods(db, otherGoods.id, { specId: rebuilt.id })
  assert.equal(getPurchaseOrder(db, order.id).items[0].goodsSpecId, rebuilt.id)

  // ── 尺寸改名 / 合并 ─────────────────────────────────────────────────
  // 规格文本四个入口都能自由输入，录错字是持续会发生的（实测库里就有 3000*600 应为 300*600）。
  // 光改商品档案不够：错文本还留在 goods_specs 字典里，之后每个下拉都还看得见。
  {
    // 录错的尺寸：一个编号 + 一条换算 + 一条历史单据
    const typoGoods = createGoods(db, { code: 'TYPO-1', spec: '3000x900', specUnit: 'mm', unit: '片', price: 10 })
    createPurchase(db, {
      date: '2026-09-08', goodsId: typoGoods.id, code: 'TYPO-1', spec: '3000x900', unit: '片',
      qty: 5, supplierId: 0, supplierName: '陶美', price: 10,
    })
    const typoProfile = createSpecProfile(db, {
      sizeText: '3000x900', subUnit: '片', baseUnit: '箱', subPerBase: 8, weightPerBase: 28,
    })
    updateGoods(db, typoGoods.id, { specId: typoProfile.id })

    // 正确的尺寸：已经有一个编号，而且有一条**完全相同**的换算规则 → 合并时这条要被去重
    createGoods(db, { code: 'RIGHT-1', spec: '300x900', specUnit: 'mm', unit: '片', price: 10 })
    const rightProfile = createSpecProfile(db, {
      sizeText: '300x900', subUnit: '片', baseUnit: '箱', subPerBase: 8, weightPerBase: 28,
    })
    // 目标尺寸下还有一条不重复的规则，用来确认合并不会顺手动它
    const rightOther = createSpecProfile(db, {
      sizeText: '300x900', subUnit: '片', baseUnit: '箱', subPerBase: 9, weightPerBase: 30,
    })

    const plan = previewRenameSpecSize(db, '3000x900', '300x900')
    assert.equal(plan.goodsCount, 1)
    assert.equal(plan.targetGoodsCount, 1)
    assert.equal(plan.movedProfileCount, 1)
    assert.equal(plan.mergedProfileCount, 1)
    assert.equal(plan.rebindGoodsCount, 1)
    // 单据里那一条只是报数，改名不会动它
    assert.equal(plan.documentCount, 1)
    assert.equal(plan.inDictionary, true)
    // 预览是只读的：算完之后什么都没变
    assert.equal(goodsByCode(db, 'TYPO-1').spec, '3000x900')

    renameSpecSize(db, '3000x900', '300x900')

    const renamed = goodsByCode(db, 'TYPO-1')
    assert.equal(renamed.spec, '300x900')
    // 绑定的那条被合并掉了 → 改绑到目标的同名规则，而不是重置成 0：同样的规则还在，人工绑定的意图要留着
    assert.equal(renamed.specId, rightProfile.id)
    // 重复的规则被删掉，不重复的两条都还在
    assert.deepEqual(
      getSpecProfiles(db, { sizeText: '300x900' }).map(p => p.id).sort((a, b) => a - b),
      [rightProfile.id, rightOther.id].sort((a, b) => a - b),
    )
    assert.deepEqual(getSpecProfiles(db, { sizeText: '3000x900' }), [])
    // 目标原有的默认没被抢走
    assert.equal(getSpecProfiles(db, { sizeText: '300x900' }).find(p => p.id === rightProfile.id)?.isDefault, true)
    // 字典：错的删掉、对的留着——留着错的等于让它继续出现在每个规格下拉里
    const dictionary = getGoodsSpecs(db)
    assert.equal(dictionary.includes('3000x900'), false)
    assert.equal(dictionary.includes('300x900'), true)
    // **单据里的规格文本不动**：那是下单当时的事实（备忘录结论 5）
    assert.equal(getPurchases(db, {}).rows.find(r => r.code === 'TYPO-1')?.spec, '3000x900')
  }

  {
    // 纯改名（目标尺寸此前不存在）：规则整条挪过去，并且在新分组里自动成为默认
    const lone = createSpecProfile(db, {
      sizeText: '40x800', subUnit: '片', baseUnit: '箱', subPerBase: 6, weightPerBase: 20,
    })
    createGoods(db, { code: 'TYPO-2', spec: '40x800', unit: '片', price: 5 })

    const plan = previewRenameSpecSize(db, '40x800', '400x800')
    assert.equal(plan.targetGoodsCount, 0)
    assert.equal(plan.mergedProfileCount, 0)

    renameSpecSize(db, '40x800', '400x800')
    const moved = getSpecProfiles(db, { sizeText: '400x800' })
    assert.deepEqual(moved.map(p => p.id), [lone.id])
    assert.equal(moved[0].isDefault, true)
    assert.equal(goodsByCode(db, 'TYPO-2').spec, '400x800')
  }

  {
    // 字典孤儿：没有商品在用、也没配换算的错文本，也要能改掉
    addGoodsSpec(db, '1200x300')
    assert.equal(getGoodsSpecs(db).includes('1200x300'), true)
    renameSpecSize(db, '1200x300', '300x1200')
    assert.equal(getGoodsSpecs(db).includes('1200x300'), false)
    assert.equal(getGoodsSpecs(db).includes('300x1200'), true)
  }

  expectValidationError(() => renameSpecSize(db!, '', '300x600'), '原尺寸不能为空')
  expectValidationError(() => renameSpecSize(db!, '300x600', ''), '新尺寸不能为空')
  expectValidationError(() => renameSpecSize(db!, '300x600', '300x600'), '相同')

  {
    // ── 防误操作：影响编号数超过阈值必须带系统安全码 ──────────────────
    // 改名是批量改主数据、没有撤销，改错只能靠备份回滚。闸门在**后端**，
    // 前端那步二次确认只是提醒，绕过 UI 直接打接口也必须被拦住。
    const many = SPEC_RENAME_SECURITY_THRESHOLD + 1
    for (let i = 0; i < many; i++) {
      createGoods(db, { code: `BULK-${i}`, spec: '111x111', unit: '片', price: 1 })
    }
    // 刚好等于阈值时不拦——阈值是「超过」
    createGoods(db, { code: 'SMALL-1', spec: '222x222', unit: '片', price: 1 })
    assert.equal(previewRenameSpecSize(db, '222x222', '223x223').requiresSecurityCode, false)

    const plan = previewRenameSpecSize(db, '111x111', '110x110')
    assert.equal(plan.goodsCount, many)
    assert.equal(plan.requiresSecurityCode, true)
    // 这个库还没设过安全码，UI 要据此引导去设置而不是让人对着输入框猜
    assert.equal(plan.securityCodeSet, false)

    // 没设安全码时不能靠「不传」蒙混过关
    expectValidationError(() => renameSpecSize(db!, '111x111', '110x110'), '尚未设置系统安全码')
    assert.equal(goodsByCode(db, 'BULK-0').spec, '111x111')

    setAttendanceSalaryPassword(db, 'code-123456')
    assert.equal(previewRenameSpecSize(db, '111x111', '110x110').securityCodeSet, true)
    expectValidationError(() => renameSpecSize(db!, '111x111', '110x110'), '系统安全码不正确')
    expectValidationError(() => renameSpecSize(db!, '111x111', '110x110', 'wrong-code'), '系统安全码不正确')
    // 拦住之后数据一点没动
    assert.equal(goodsByCode(db, 'BULK-0').spec, '111x111')

    renameSpecSize(db, '111x111', '110x110', 'code-123456')
    assert.equal(goodsByCode(db, 'BULK-0').spec, '110x110')

    // 影响面小的照旧不用安全码，别把日常修错字也挡住
    renameSpecSize(db, '222x222', '223x223')
    assert.equal(goodsByCode(db, 'SMALL-1').spec, '223x223')
  }

  db.close()
  db = null

  // ── 存量库迁移：老 schema 打开后加列并回填快照 ──────────────────────
  const legacyPath = path.join(tempDir, 'legacy.db')
  const legacy = new Database(legacyPath)
  legacy.exec(`
    CREATE TABLE goods (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL,
      brand TEXT NOT NULL DEFAULT '',
      spec TEXT NOT NULL DEFAULT '',
      spec_unit TEXT NOT NULL DEFAULT '',
      unit TEXT NOT NULL DEFAULT '',
      supplier_id INTEGER NOT NULL DEFAULT 0,
      price REAL NOT NULL DEFAULT 0,
      remark TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE purchase_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL,
      goods_id INTEGER NOT NULL DEFAULT 0,
      code TEXT NOT NULL DEFAULT '',
      spec TEXT NOT NULL DEFAULT '',
      unit TEXT NOT NULL DEFAULT '',
      qty REAL NOT NULL DEFAULT 0,
      supplier_id INTEGER NOT NULL DEFAULT 0,
      supplier_name TEXT NOT NULL DEFAULT '',
      price REAL NOT NULL DEFAULT 0,
      subtotal REAL NOT NULL DEFAULT 0,
      stock_status INTEGER NOT NULL DEFAULT 0,
      pay_status INTEGER NOT NULL DEFAULT 0
    );
    -- 上一版的规格表：列名把「片 / 箱」写死了，也没有单位对
    CREATE TABLE goods_spec_profiles (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      size_text       TEXT    NOT NULL,
      spec_unit       TEXT    NOT NULL DEFAULT '',
      pieces_per_box  REAL    NOT NULL DEFAULT 0,
      weight_per_box  REAL    NOT NULL DEFAULT 0,
      is_default      INTEGER NOT NULL DEFAULT 0,
      remark          TEXT    NOT NULL DEFAULT ''
    );
    CREATE UNIQUE INDEX idx_spec_profile_triple
      ON goods_spec_profiles(size_text, pieces_per_box, weight_per_box);
    CREATE UNIQUE INDEX idx_spec_profile_default
      ON goods_spec_profiles(size_text) WHERE is_default = 1;
    INSERT INTO goods_spec_profiles (id, size_text, spec_unit, pieces_per_box, weight_per_box, is_default, remark)
      VALUES (3, '600x600', 'mm', 4, 28, 1, '陶美标准箱');
    INSERT INTO goods (id, code, spec, spec_unit, unit) VALUES (7, 'OLD-1', '600x600', 'mm', '箱');
    INSERT INTO purchase_records (id, date, goods_id, code, spec, unit, qty)
      VALUES (1, '2026-01-01', 7, 'OLD-1', '600x600', '箱', 5);
    INSERT INTO purchase_records (id, date, goods_id, code, spec, unit, qty)
      VALUES (2, '2026-01-02', 0, '手填编号', '600x600', '箱', 3);
  `)
  legacy.close()

  const migrated = openAppDatabase(legacyPath)
  const migratedGoodsColumns = new Set(
    (migrated.prepare('PRAGMA table_info(goods)').all() as Array<{ name: string }>).map(c => c.name),
  )
  // 建表 SQL 对存量库不生效，这一列只能靠 COLUMN_MIGRATIONS 加上
  assert.ok(migratedGoodsColumns.has('spec_id'))

  // 规格表：列名改成中性的 sub / base，单位对按老口径回填成 片/箱（老代码只算得了这一对）
  const migratedProfileColumns = new Set(
    (migrated.prepare('PRAGMA table_info(goods_spec_profiles)').all() as Array<{ name: string }>).map(c => c.name),
  )
  for (const column of ['sub_unit', 'base_unit', 'sub_per_base', 'weight_per_base']) {
    assert.ok(migratedProfileColumns.has(column), `迁移后缺列：${column}`)
  }
  assert.equal(migratedProfileColumns.has('pieces_per_box'), false, 'pieces_per_box 应该已被改名')
  {
    const [legacyProfile] = getSpecProfiles(migrated)
    assert.equal(legacyProfile.subUnit, '片')
    assert.equal(legacyProfile.baseUnit, '箱')
    // 数字原样保留，改名不是重建
    assert.equal(legacyProfile.subPerBase, 4)
    assert.equal(legacyProfile.weightPerBase, 28)
    assert.equal(legacyProfile.remark, '陶美标准箱')
    assert.equal(legacyProfile.isDefault, true)
  }
  // 老的按尺寸唯一的默认索引必须被删掉，否则「同尺寸不同单位各一条默认」写不进去
  // （CREATE INDEX IF NOT EXISTS 遇到重名会静默跳过，留着它这条会撞唯一索引）
  assert.equal(
    migrated.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_spec_profile_default'").get(),
    undefined,
  )
  assert.equal(
    migrated.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_spec_profile_triple'").get(),
    undefined,
  )
  {
    const sameSizeOtherUnit = createSpecProfile(migrated, {
      sizeText: '600x600', subUnit: '支', baseUnit: '盒', subPerBase: 7, weightPerBase: 5,
    })
    assert.equal(sameSizeOtherUnit.isDefault, true)
  }

  const backfilled = migrated.prepare('SELECT id, spec_unit FROM purchase_records ORDER BY id')
    .all() as Array<{ id: number; spec_unit: string }>
  // 能对上商品的历史行冻结成当时能拿到的最好近似
  assert.equal(backfilled.find(r => r.id === 1)?.spec_unit, 'mm')
  // goods_id = 0 的行没得可填，保持空串
  assert.equal(backfilled.find(r => r.id === 2)?.spec_unit, '')

  // 回填只填空值：改了商品档案再迁移一次，已有快照不许被覆盖
  migrated.prepare("UPDATE goods SET spec_unit = 'cm' WHERE id = 7").run()
  migrated.close()
  const remigrated = openAppDatabase(legacyPath)
  assert.equal(
    (remigrated.prepare('SELECT spec_unit FROM purchase_records WHERE id = 1').get() as { spec_unit: string }).spec_unit,
    'mm',
  )
  remigrated.close()

  console.log('规格实体表、spec_unit 快照与存量库迁移测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
