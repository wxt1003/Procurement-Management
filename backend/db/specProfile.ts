/**
 * 规格实体（goods_spec_profiles）：尺寸 + 子单位 + 基本单位 + 换算率。
 *
 * 与 goods.ts 互不引用——商品表只存规格文本，换算规则查这里。
 * renameSpecSize 会波及存量单据，所以超过阈值要过系统安全码。
 */
import {
  type SpecProfileFilters,
  type SpecProfileInput,
} from '../models'
import {
  type AppDatabase,
  createValidationError,
  escapeHtml,
  readNumber,
} from './core'
import {
  writeLog,
} from './log'
import {
  isSecurityCodeSet,
  requireSecurityCode,
} from './security'

// ============ 规格实体（goods_spec_profiles） ============
// 一条 = (尺寸, N 个零售单位 = 1 个包装单位, kg/包装单位)。
// **单位对不是固定的 片/箱**：瓷砖是「7 片 = 1 箱」，腰线可能是「7 支 = 1 盒」，
// 辅料可能是「10 个 = 1 包」。两个单位都存在行上，靠尺寸推不出来——
// 实测同一个尺寸（300*300）下面既有「片」也有「平方」的编号。
//
// 同一尺寸可以有多条规则，所以没有唯一可读名，展示一律用复合标签。
// goods.spec_id = 0 表示跟随「该尺寸 + 该录入单位」的默认规则。

export function rowToSpecProfile(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    sizeText: String(row.size_text ?? ''),
    specUnit: String(row.spec_unit ?? ''),
    subUnit: String(row.sub_unit ?? ''),
    baseUnit: String(row.base_unit ?? ''),
    subPerBase: Number(row.sub_per_base ?? 0),
    weightPerBase: Number(row.weight_per_base ?? 0),
    isDefault: Number(row.is_default ?? 0) === 1,
    remark: String(row.remark ?? ''),
  }
}

export interface SpecProfileRule {
  sizeText: string
  subUnit: string
  baseUnit: string
  subPerBase: number
  weightPerBase: number
}

/** 复合标签，只写日志用；界面上的标签由前端拼，口径见备忘录 4.1。 */
export function specProfileLabel(profile: SpecProfileRule) {
  const parts = [profile.sizeText]
  if (profile.subPerBase > 0) parts.push(`${profile.subPerBase}${profile.subUnit}/${profile.baseUnit}`)
  if (profile.weightPerBase > 0) parts.push(`${profile.weightPerBase}kg/${profile.baseUnit}`)
  return parts.join(' · ')
}

export function normalizeSpecProfileInput(data: SpecProfileInput, requireAll: boolean) {
  const sizeText = String(data.sizeText ?? '').trim()
  if (requireAll && !sizeText) throw createValidationError('规格尺寸不能为空')

  // 单位对是规则的一部分，不能留空：解析时要拿它跟 goods.unit 对，对不上就不换算。
  const subUnit = String(data.subUnit ?? '').trim()
  const baseUnit = String(data.baseUnit ?? '').trim()
  if (requireAll || data.subUnit !== undefined) {
    if (!subUnit) throw createValidationError('录入单位不能为空（如 片 / 支 / 个）')
  }
  if (requireAll || data.baseUnit !== undefined) {
    if (!baseUnit) throw createValidationError('包装单位不能为空（如 箱 / 盒 / 包）')
  }

  // 换算倍数必须一次填完再提交：DEFAULT 0 的空壳记录会撞 idx_spec_profile_rule 唯一索引，
  // 而且没有换算的规格挂上去也没有意义。重量当前只展示（备忘录结论 14），允许留空。
  const subPerBase = readNumber(data.subPerBase)
  if (requireAll || data.subPerBase !== undefined) {
    if (!(subPerBase > 0)) throw createValidationError('换算倍数必须大于 0')
  }
  const weightPerBase = readNumber(data.weightPerBase)
  if (weightPerBase < 0) throw createValidationError('重量不能为负数')

  return {
    sizeText,
    specUnit: String(data.specUnit ?? '').trim(),
    subUnit,
    baseUnit,
    subPerBase,
    weightPerBase,
    remark: String(data.remark ?? '').trim(),
  }
}

/** 两个单位一样就不是换算规则了（「1 片 = 1 片」），挡在写入口。 */
export function assertSpecProfileUnits(rule: Pick<SpecProfileRule, 'subUnit' | 'baseUnit'>) {
  if (rule.subUnit && rule.baseUnit && rule.subUnit === rule.baseUnit) {
    throw createValidationError('录入单位和包装单位不能相同')
  }
}

export function getSpecProfileRow(db: AppDatabase, id: number) {
  const row = db.prepare('SELECT * FROM goods_spec_profiles WHERE id = ?').get(id) as Record<string, unknown> | undefined
  if (!row) throw createValidationError(`规格不存在（ID:${id}）`)
  return row
}

export function getSpecProfiles(db: AppDatabase, filters: SpecProfileFilters = {}) {
  let sql = 'SELECT * FROM goods_spec_profiles WHERE 1=1'
  const params: unknown[] = []
  const sizeText = String(filters.sizeText ?? '').trim()
  if (sizeText) {
    sql += ' AND size_text = ?'
    params.push(sizeText)
  }
  const search = String(filters.search ?? '').trim()
  if (search) {
    sql += ' AND (size_text LIKE ? OR remark LIKE ?)'
    params.push(`%${search}%`, `%${search}%`)
  }
  sql += ' ORDER BY size_text, sub_unit, is_default DESC, sub_per_base, id'
  return (db.prepare(sql).all(...params) as Record<string, unknown>[]).map(rowToSpecProfile)
}

/**
 * 每个尺寸的覆盖情况：商品档案里有多少个编号用这个尺寸、这个尺寸配了几条箱规。
 *
 * 补规格资料时的工作队列——尺寸有 86 个但编号有 3000+，得先知道哪个尺寸覆盖的编号最多，
 * 从那个开始录收益最大。同时也用来标出「有多种箱规」的尺寸（备忘录 5.2 的复核提示）。
 */
export function getSpecSizeCoverage(db: AppDatabase) {
  const rows = db.prepare(`
    SELECT
      g.spec AS size_text,
      COUNT(*) AS goods_count,
      (SELECT COUNT(*) FROM goods_spec_profiles p WHERE p.size_text = g.spec) AS profile_count
    FROM goods g
    WHERE TRIM(g.spec) <> ''
    GROUP BY g.spec
    ORDER BY goods_count DESC, g.spec
  `).all() as Array<Record<string, unknown>>
  return rows.map(row => ({
    sizeText: String(row.size_text ?? ''),
    goodsCount: Number(row.goods_count ?? 0),
    profileCount: Number(row.profile_count ?? 0),
  }))
}

/**
 * 把默认标记挪到 id 上。作用域是「尺寸 + 录入单位」而不是尺寸：
 * 同一尺寸下按片卖的和按条卖的编号各自要有一条默认，混在一起会让其中一种永远解析不到。
 * 必须在事务里先清后置：idx_spec_profile_default_unit 是部分唯一索引，先置新会在中间态抛错。
 */
export function moveSpecProfileDefault(db: AppDatabase, sizeText: string, subUnit: string, id: number) {
  db.prepare('UPDATE goods_spec_profiles SET is_default = 0 WHERE size_text = ? AND sub_unit = ? AND id <> ?')
    .run(sizeText, subUnit, id)
  db.prepare('UPDATE goods_spec_profiles SET is_default = 1 WHERE id = ?').run(id)
}

export function createSpecProfile(db: AppDatabase, data: SpecProfileInput) {
  const createTx = db.transaction((input: SpecProfileInput) => {
    const clean = normalizeSpecProfileInput(input, true)
    assertSpecProfileUnits(clean)
    const duplicate = db.prepare(`
      SELECT id FROM goods_spec_profiles
      WHERE size_text = ? AND sub_unit = ? AND base_unit = ? AND sub_per_base = ? AND weight_per_base = ?
    `).get(
      clean.sizeText, clean.subUnit, clean.baseUnit, clean.subPerBase, clean.weightPerBase,
    ) as { id?: number } | undefined
    if (duplicate) throw createValidationError(`规格已存在：${specProfileLabel(clean)}`)

    const result = db.prepare(`
      INSERT INTO goods_spec_profiles
        (size_text, spec_unit, sub_unit, base_unit, sub_per_base, weight_per_base, is_default, remark)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?)`).run(
      clean.sizeText, clean.specUnit, clean.subUnit, clean.baseUnit,
      clean.subPerBase, clean.weightPerBase, clean.remark,
    )
    const id = Number(result.lastInsertRowid)

    // 「该尺寸 + 该录入单位」的第一条规格自动成为默认，否则挂在下面、spec_id = 0 的编号会全部解析不到。
    // 显式传 isDefault 时以传入的为准。
    const hasDefault = db.prepare(
      'SELECT id FROM goods_spec_profiles WHERE size_text = ? AND sub_unit = ? AND is_default = 1',
    ).get(clean.sizeText, clean.subUnit) as { id?: number } | undefined
    if (input.isDefault === true || !hasDefault) moveSpecProfileDefault(db, clean.sizeText, clean.subUnit, id)

    writeLog(db, `新增规格：<strong>${escapeHtml(specProfileLabel(clean))}</strong>`, 'goods')
    return rowToSpecProfile(getSpecProfileRow(db, id))
  })
  return createTx(data)
}

export function updateSpecProfile(db: AppDatabase, id: number, data: SpecProfileInput) {
  const updateTx = db.transaction((profileId: number, input: SpecProfileInput) => {
    const before = rowToSpecProfile(getSpecProfileRow(db, profileId))
    const clean = normalizeSpecProfileInput(input, false)

    const sizeText = input.sizeText !== undefined ? clean.sizeText : before.sizeText
    if (!sizeText) throw createValidationError('规格尺寸不能为空')
    const rule: SpecProfileRule = {
      sizeText,
      subUnit: input.subUnit !== undefined ? clean.subUnit : before.subUnit,
      baseUnit: input.baseUnit !== undefined ? clean.baseUnit : before.baseUnit,
      subPerBase: input.subPerBase !== undefined ? clean.subPerBase : before.subPerBase,
      weightPerBase: input.weightPerBase !== undefined ? clean.weightPerBase : before.weightPerBase,
    }
    assertSpecProfileUnits(rule)

    const duplicate = db.prepare(`
      SELECT id FROM goods_spec_profiles
      WHERE size_text = ? AND sub_unit = ? AND base_unit = ? AND sub_per_base = ? AND weight_per_base = ? AND id <> ?
    `).get(
      rule.sizeText, rule.subUnit, rule.baseUnit, rule.subPerBase, rule.weightPerBase, profileId,
    ) as { id?: number } | undefined
    if (duplicate) throw createValidationError(`规格已存在：${specProfileLabel(rule)}`)

    db.prepare(`
      UPDATE goods_spec_profiles
      SET size_text = ?, spec_unit = ?, sub_unit = ?, base_unit = ?, sub_per_base = ?, weight_per_base = ?, remark = ?
      WHERE id = ?`).run(
      rule.sizeText,
      input.specUnit !== undefined ? clean.specUnit : before.specUnit,
      rule.subUnit,
      rule.baseUnit,
      rule.subPerBase,
      rule.weightPerBase,
      input.remark !== undefined ? clean.remark : before.remark,
      profileId,
    )

    // 改了尺寸文本或录入单位，可能把这条挪到一个还没有默认的分组下，补一条默认，否则那组的默认继承会落空。
    // 顺带：原来那组要是因此失去了默认，下面 ensureSpecProfileDefault 会把剩下的第一条顶上。
    const hasDefault = db.prepare(
      'SELECT id FROM goods_spec_profiles WHERE size_text = ? AND sub_unit = ? AND is_default = 1',
    ).get(rule.sizeText, rule.subUnit) as { id?: number } | undefined
    if (input.isDefault === true || !hasDefault) moveSpecProfileDefault(db, rule.sizeText, rule.subUnit, profileId)
    if (before.isDefault && (before.sizeText !== rule.sizeText || before.subUnit !== rule.subUnit)) {
      ensureSpecProfileDefault(db, before.sizeText, before.subUnit)
    }

    const after = rowToSpecProfile(getSpecProfileRow(db, profileId))
    writeLog(
      db,
      `修改规格：<strong>${escapeHtml(specProfileLabel(before))}</strong> → ${escapeHtml(specProfileLabel(after))}`,
      'goods',
    )
    return after
  })
  return updateTx(id, data)
}

/** 某个「尺寸 + 录入单位」分组还有规格却没有默认时，把第一条顶上去。 */
export function ensureSpecProfileDefault(db: AppDatabase, sizeText: string, subUnit: string) {
  const hasDefault = db.prepare(
    'SELECT id FROM goods_spec_profiles WHERE size_text = ? AND sub_unit = ? AND is_default = 1',
  ).get(sizeText, subUnit) as { id?: number } | undefined
  if (hasDefault) return
  const next = db.prepare(
    'SELECT id FROM goods_spec_profiles WHERE size_text = ? AND sub_unit = ? ORDER BY sub_per_base, id LIMIT 1',
  ).get(sizeText, subUnit) as { id?: number } | undefined
  if (next?.id) moveSpecProfileDefault(db, sizeText, subUnit, Number(next.id))
}

/** 把某条规格设为它所属「尺寸 + 录入单位」分组的默认。 */
export function setDefaultSpecProfile(db: AppDatabase, id: number) {
  const setTx = db.transaction((profileId: number) => {
    const profile = rowToSpecProfile(getSpecProfileRow(db, profileId))
    moveSpecProfileDefault(db, profile.sizeText, profile.subUnit, profileId)
    writeLog(db, `设为默认规格：<strong>${escapeHtml(specProfileLabel(profile))}</strong>`, 'goods')
    return rowToSpecProfile(getSpecProfileRow(db, profileId))
  })
  return setTx(id)
}

export function deleteSpecProfile(db: AppDatabase, id: number) {
  const deleteTx = db.transaction((profileId: number) => {
    const profile = rowToSpecProfile(getSpecProfileRow(db, profileId))

    // 显式绑定到这条规格的编号退回「跟随默认」，而不是留下悬空的 spec_id。
    // 解析不到规格时前端走降级分支（备忘录 5.3.2），不会挡住开单。
    const released = db.prepare('UPDATE goods SET spec_id = 0 WHERE spec_id = ?').run(profileId).changes
    db.prepare('DELETE FROM goods_spec_profiles WHERE id = ?').run(profileId)

    // 删掉的是默认，就把同一「尺寸 + 录入单位」分组里剩下的第一条顶上去，避免整组失去默认。
    if (profile.isDefault) ensureSpecProfileDefault(db, profile.sizeText, profile.subUnit)

    const releasedText = released > 0 ? `，${released} 个编号退回跟随默认` : ''
    writeLog(db, `删除规格：<strong>${escapeHtml(specProfileLabel(profile))}</strong>${releasedText}`, 'goods')
  })
  deleteTx(id)
}

// ── 尺寸重命名 / 合并 ────────────────────────────────────────────────────
// 规格文本在四个入口都能自由输入（商品档案、CSV 导入、两处快速新增商品），所以录错字
// 是会持续发生的：实测库里就有 `3000*600`（应为 300*600）、`200*000`、`40*800` 各一个编号。
// 光改商品档案不够——错的文本还留在 goods_specs 字典里，之后每个下拉都还看得见，
// 随时被人再选中一次。所以改名要把三处一起改：商品、字典、该尺寸的换算规则。
//
// **单据侧的 spec 文本一律不动**（备忘录结论 5）：那是下单当时的事实，不是主数据。

export interface SpecSizeRenamePlan {
  fromSizeText: string
  toSizeText: string
  /** 会被改写规格文本的编号数 */
  goodsCount: number
  /** 目标尺寸当前已有的编号数（> 0 说明这是一次合并，不是单纯改名） */
  targetGoodsCount: number
  /** 会挪到目标尺寸下的换算规则数 */
  movedProfileCount: number
  /** 其中与目标已有规则完全相同、会被合并删掉的条数 */
  mergedProfileCount: number
  /** 因为规则被合并而改绑到目标同名规则的编号数 */
  rebindGoodsCount: number
  /** 单据里出现过多少次这个尺寸文本（**不会被改**，只是告诉用户历史不受影响） */
  documentCount: number
  /** 字典里有没有这条 */
  inDictionary: boolean
  /** 影响面超过阈值，执行时必须带上系统安全码（防误操作，见下面的常量） */
  requiresSecurityCode: boolean
  /** 系统安全码有没有设过。没设过时 UI 该引导去设置，而不是让人对着输入框猜 */
  securityCodeSet: boolean
}

/**
 * 改名要输安全码的门槛：影响编号数超过这个值。
 *
 * 改名是**批量改主数据**且没有撤销，改错一次要靠备份回滚。真正需要修的录错字尺寸
 * 通常只挂着 1~2 个编号（实测 `3000*600` / `200*000` / `40*800` 各 1 个），
 * 所以这个门槛不会挡住正常修错字；越过它的基本都是「把一个几百编号的尺寸整体并走」，
 * 那种操作值得停一下。
 */
export const SPEC_RENAME_SECURITY_THRESHOLD = 10

export function normalizeRenameInput(from: unknown, to: unknown) {
  const fromSizeText = String(from ?? '').trim()
  const toSizeText = String(to ?? '').trim()
  if (!fromSizeText) throw createValidationError('原尺寸不能为空')
  if (!toSizeText) throw createValidationError('新尺寸不能为空')
  if (fromSizeText === toSizeText) throw createValidationError('新尺寸和原尺寸相同，没有要改的')
  return { fromSizeText, toSizeText }
}

/** 同一条换算规则的判定：单位对 + 倍数 + 重量全等，跟 idx_spec_profile_rule 的口径一致。 */
export function sameSpecRule(a: SpecProfileRule, b: SpecProfileRule) {
  return a.subUnit === b.subUnit
    && a.baseUnit === b.baseUnit
    && a.subPerBase === b.subPerBase
    && a.weightPerBase === b.weightPerBase
}

/** 算一遍改名会动到什么，全是 SELECT，不写库。UI 拿它做确认文案。 */
export function previewRenameSpecSize(db: AppDatabase, from: unknown, to: unknown): SpecSizeRenamePlan {
  const { fromSizeText, toSizeText } = normalizeRenameInput(from, to)

  const countGoods = (spec: string) => Number((db.prepare(
    'SELECT COUNT(*) AS n FROM goods WHERE spec = ?',
  ).get(spec) as { n: number }).n)

  const fromProfiles = getSpecProfiles(db, { sizeText: fromSizeText })
  const toProfiles = getSpecProfiles(db, { sizeText: toSizeText })
  const merged = fromProfiles.filter(p => toProfiles.some(t => sameSpecRule(p, t)))

  const rebindGoodsCount = merged.length === 0 ? 0 : Number((db.prepare(
    `SELECT COUNT(*) AS n FROM goods WHERE spec_id IN (${merged.map(() => '?').join(',')})`,
  ).get(...merged.map(p => p.id)) as { n: number }).n)

  const documentCount = Number((db.prepare(
    'SELECT COUNT(*) AS n FROM purchase_records WHERE spec = ?',
  ).get(fromSizeText) as { n: number }).n)
    + Number((db.prepare(
      'SELECT COUNT(*) AS n FROM quote_items WHERE specification = ?',
    ).get(fromSizeText) as { n: number }).n)

  const goodsCount = countGoods(fromSizeText)
  return {
    fromSizeText,
    toSizeText,
    goodsCount,
    targetGoodsCount: countGoods(toSizeText),
    movedProfileCount: fromProfiles.length,
    mergedProfileCount: merged.length,
    rebindGoodsCount,
    documentCount,
    inDictionary: !!db.prepare('SELECT name FROM goods_specs WHERE name = ?').get(fromSizeText),
    requiresSecurityCode: goodsCount > SPEC_RENAME_SECURITY_THRESHOLD,
    securityCodeSet: isSecurityCodeSet(db),
  }
}

/**
 * 把一个尺寸文本改名成另一个；目标已存在时就是合并。
 *
 * 换算规则的处理：
 * - 目标下已有一条**完全相同**的规则 → 这条是重复的，删掉，原来显式绑定它的编号改绑到目标那条
 *   （不是重置为 0——同样的规则还在，人工绑定的意图应该留着）；
 * - 否则整条挪过去，`is_default` 先清零，最后按「尺寸 + 录入单位」补默认，
 *   目标原有的默认不会被抢走。
 *
 * 影响编号数超过 `SPEC_RENAME_SECURITY_THRESHOLD` 时必须带系统安全码。
 * **这道闸在后端，不在 UI**：前端的二次确认只是提醒，真正拦得住的是这里。
 */
export function renameSpecSize(db: AppDatabase, from: unknown, to: unknown, securityCode?: unknown) {
  const renameTx = db.transaction((rawFrom: unknown, rawTo: unknown, code: unknown) => {
    const { fromSizeText, toSizeText } = normalizeRenameInput(rawFrom, rawTo)
    const plan = previewRenameSpecSize(db, fromSizeText, toSizeText)
    if (plan.requiresSecurityCode) requireSecurityCode(db, code)

    const fromProfiles = getSpecProfiles(db, { sizeText: fromSizeText })
    const toProfiles = getSpecProfiles(db, { sizeText: toSizeText })
    const touchedSubUnits = new Set<string>()

    for (const profile of fromProfiles) {
      touchedSubUnits.add(profile.subUnit)
      const twin = toProfiles.find(t => sameSpecRule(profile, t))
      if (twin) {
        db.prepare('UPDATE goods SET spec_id = ? WHERE spec_id = ?').run(twin.id, profile.id)
        db.prepare('DELETE FROM goods_spec_profiles WHERE id = ?').run(profile.id)
      } else {
        db.prepare('UPDATE goods_spec_profiles SET size_text = ?, is_default = 0 WHERE id = ?')
          .run(toSizeText, profile.id)
      }
    }
    // 挪过来的规则可能整组都没有默认了，补上；目标原有的默认没被动过，这里不会顶掉它
    for (const subUnit of touchedSubUnits) ensureSpecProfileDefault(db, toSizeText, subUnit)

    db.prepare('UPDATE goods SET spec = ? WHERE spec = ?').run(toSizeText, fromSizeText)

    // 字典：补上新的、删掉旧的。留着旧的等于让错字继续出现在每个规格下拉里
    db.prepare('INSERT OR IGNORE INTO goods_specs (name) VALUES (?)').run(toSizeText)
    db.prepare('DELETE FROM goods_specs WHERE name = ?').run(fromSizeText)

    const detail = [
      plan.goodsCount > 0 ? `${plan.goodsCount} 个编号` : '',
      plan.movedProfileCount > 0 ? `${plan.movedProfileCount} 条换算` : '',
      plan.mergedProfileCount > 0 ? `其中 ${plan.mergedProfileCount} 条与目标重复已合并` : '',
    ].filter(Boolean).join('，')
    writeLog(
      db,
      `规格尺寸改名：<strong>${escapeHtml(fromSizeText)}</strong> → <strong>${escapeHtml(toSizeText)}</strong>`
        + (detail ? `（${escapeHtml(detail)}）` : '')
        // 大批量改名事后要查得到是谁点的、验没验安全码
        + (plan.requiresSecurityCode ? '，已验证系统安全码' : ''),
      'goods',
    )
    return plan
  })
  return renameTx(from, to, securityCode)
}
