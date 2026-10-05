/**
 * 考勤与工资（attendance_employees / attendance_records / attendance_salary_configs）。
 * 工资相关读写一律先过 requireAttendanceSalaryPassword —— 口令与系统安全码是同一个。
 */
import {
  type AttendanceEmployeeInput,
  type AttendanceRecordInput,
  type AttendanceSalaryConfigInput,
  type AttendanceStatus,
} from '../models'
import {
  type AppDatabase,
  escapeHtml,
  getSetting,
  normalizeIsoDate,
  nowLocal,
  readNumber,
  readPositiveNumber,
  setSetting,
  createValidationError,
} from './core'
import {
  writeLog,
} from './log'
import {
  ATTENDANCE_SALARY_PASSWORD_SETTING,
  hashPassword,
  requireAttendanceSalaryPassword,
} from './security'

export function getAttendanceEmployees(db: AppDatabase) {
  return (db.prepare(`
    SELECT *
    FROM attendance_employees
    WHERE COALESCE(deleted_at, '') = ''
    ORDER BY id ASC
  `).all() as Record<string, unknown>[]).map(rowToAttendanceEmployee)
}

export function createAttendanceEmployee(db: AppDatabase, data: AttendanceEmployeeInput) {
  const clean = normalizeAttendanceEmployeeInput(data)
  const now = nowLocal()
  const result = db.prepare(`
    INSERT INTO attendance_employees (employee_no, name, created_at, updated_at, deleted_at)
    VALUES (?, ?, ?, ?, '')
  `).run(clean.employeeNo, clean.name, now, now)
  writeLog(db, `新增考勤员工：<strong>${escapeHtml(clean.name)}</strong>`, 'system')
  return getAttendanceEmployee(db, Number(result.lastInsertRowid))
}

export function updateAttendanceEmployee(db: AppDatabase, id: number, data: AttendanceEmployeeInput) {
  const before = getAttendanceEmployee(db, id)
  const clean = normalizeAttendanceEmployeeInput({
    employeeNo: data.employeeNo ?? before.employeeNo,
    name: data.name ?? before.name,
  })
  db.prepare(`
    UPDATE attendance_employees
    SET employee_no = ?, name = ?, updated_at = ?
    WHERE id = ? AND COALESCE(deleted_at, '') = ''
  `).run(clean.employeeNo, clean.name, nowLocal(), id)
  writeLog(db, `更新考勤员工：<strong>${escapeHtml(clean.name)}</strong>`, 'system')
  return getAttendanceEmployee(db, id)
}

export function deleteAttendanceEmployee(db: AppDatabase, id: number) {
  const before = getAttendanceEmployee(db, id)
  const now = nowLocal()
  db.prepare(`
    UPDATE attendance_employees
    SET deleted_at = ?, updated_at = ?
    WHERE id = ? AND COALESCE(deleted_at, '') = ''
  `).run(now, now, id)
  writeLog(db, `删除考勤员工：<strong>${escapeHtml(before.name)}</strong>`, 'system')
  return null
}

export function getAttendanceRecords(db: AppDatabase, month: unknown) {
  const cleanMonth = normalizeAttendanceMonth(month)
  return (db.prepare(`
    SELECT r.*
    FROM attendance_records r
    JOIN attendance_employees e ON e.id = r.employee_id
    WHERE r.date >= ? AND r.date <= ? AND COALESCE(e.deleted_at, '') = ''
    ORDER BY r.date ASC, r.employee_id ASC
  `).all(`${cleanMonth}-01`, `${cleanMonth}-31`) as Record<string, unknown>[]).map(rowToAttendanceRecord)
}

export function saveAttendanceRecord(db: AppDatabase, data: AttendanceRecordInput) {
  const clean = normalizeAttendanceRecordInput(data)
  const employee = db.prepare(`
    SELECT id FROM attendance_employees
    WHERE id = ? AND COALESCE(deleted_at, '') = ''
  `).get(clean.employeeId)
  if (!employee) throw createValidationError('员工不存在')

  db.prepare(`
    INSERT INTO attendance_records (employee_id, date, status, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(employee_id, date) DO UPDATE SET
      status = excluded.status,
      updated_at = excluded.updated_at
  `).run(clean.employeeId, clean.date, clean.status, nowLocal())
  return getAttendanceRecord(db, clean.employeeId, clean.date)
}


export function getAttendanceSalaryAccessStatus(db: AppDatabase) {
  return { passwordSet: !!getSetting(db, ATTENDANCE_SALARY_PASSWORD_SETTING) }
}

export function setAttendanceSalaryPassword(db: AppDatabase, password: unknown) {
  const clean = String(password ?? '')
  if (getSetting(db, ATTENDANCE_SALARY_PASSWORD_SETTING)) throw createValidationError('管理访问密码已设置')
  if (clean.length < 6) throw createValidationError('密码至少需要 6 位')
  setSetting(db, ATTENDANCE_SALARY_PASSWORD_SETTING, hashPassword(clean))
  writeLog(db, '首次设置清空日志与工资管理密码', 'system')
}

export function changeAttendanceSalaryPassword(db: AppDatabase, oldPassword: unknown, newPassword: unknown) {
  const isSet = !!getSetting(db, ATTENDANCE_SALARY_PASSWORD_SETTING)
  if (isSet) {
    requireAttendanceSalaryPassword(db, oldPassword)
  }
  const cleanNew = String(newPassword ?? '')
  if (cleanNew.length < 6) throw createValidationError('新密码至少需要 6 位')
  setSetting(db, ATTENDANCE_SALARY_PASSWORD_SETTING, hashPassword(cleanNew))
  writeLog(db, isSet ? '修改清空日志与工资管理密码' : '首次设置清空日志与工资管理密码', 'system')
}

export function getAttendanceSalaryConfigs(db: AppDatabase, month: unknown, password: unknown) {
  requireAttendanceSalaryPassword(db, password)
  const cleanMonth = normalizeAttendanceMonth(month)
  const currentConfigs = (db.prepare(`
    SELECT c.*
    FROM attendance_salary_configs c
    JOIN attendance_employees e ON e.id = c.employee_id
    WHERE c.month = ? AND COALESCE(e.deleted_at, '') = ''
    ORDER BY c.employee_id ASC
  `).all(cleanMonth) as Record<string, unknown>[]).map(rowToAttendanceSalaryConfig)
  const configuredEmployeeIds = new Set(currentConfigs.map(config => config.employeeId))
  const previousMonth = previousAttendanceMonth(cleanMonth)
  const inheritedConfigs = (db.prepare(`
    SELECT c.*
    FROM attendance_salary_configs c
    JOIN attendance_employees e ON e.id = c.employee_id
    WHERE c.month = ? AND COALESCE(e.deleted_at, '') = ''
    ORDER BY c.employee_id ASC
  `).all(previousMonth) as Record<string, unknown>[])
    .map(rowToAttendanceSalaryConfig)
    .filter(config => !configuredEmployeeIds.has(config.employeeId))
    .map(config => ({
      ...config,
      id: 0,
      month: cleanMonth,
      inheritedFromMonth: previousMonth,
    }))

  return [...currentConfigs, ...inheritedConfigs]
    .sort((left, right) => left.employeeId - right.employeeId)
}

export function saveAttendanceSalaryConfig(
  db: AppDatabase,
  data: AttendanceSalaryConfigInput,
  password: unknown,
) {
  requireAttendanceSalaryPassword(db, password)
  const clean = normalizeAttendanceSalaryConfigInput(data)
  const employee = getAttendanceEmployee(db, clean.employeeId)
  db.prepare(`
    INSERT INTO attendance_salary_configs (
      employee_id, month, monthly_salary, entitled_rest_days, updated_at
    ) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(employee_id, month) DO UPDATE SET
      monthly_salary = excluded.monthly_salary,
      entitled_rest_days = excluded.entitled_rest_days,
      updated_at = excluded.updated_at
  `).run(
    clean.employeeId,
    clean.month,
    clean.monthlySalary,
    clean.entitledRestDays,
    nowLocal(),
  )
  writeLog(db, `更新工资配置：<strong>${escapeHtml(employee.name)}</strong>（${clean.month}）`, 'system')
  return getAttendanceSalaryConfig(db, clean.employeeId, clean.month)
}

export function getAttendanceEmployee(db: AppDatabase, id: number) {
  const row = db.prepare(`
    SELECT *
    FROM attendance_employees
    WHERE id = ? AND COALESCE(deleted_at, '') = ''
  `).get(id) as Record<string, unknown> | undefined
  if (!row) throw createValidationError('员工不存在')
  return rowToAttendanceEmployee(row)
}

export function getAttendanceRecord(db: AppDatabase, employeeId: number, date: string) {
  const row = db.prepare(`
    SELECT *
    FROM attendance_records
    WHERE employee_id = ? AND date = ?
  `).get(employeeId, date) as Record<string, unknown> | undefined
  if (!row) throw createValidationError('考勤记录不存在')
  return rowToAttendanceRecord(row)
}

export function getAttendanceSalaryConfig(db: AppDatabase, employeeId: number, month: string) {
  const row = db.prepare(`
    SELECT *
    FROM attendance_salary_configs
    WHERE employee_id = ? AND month = ?
  `).get(employeeId, month) as Record<string, unknown> | undefined
  if (!row) throw createValidationError('工资配置不存在')
  return rowToAttendanceSalaryConfig(row)
}

export function rowToAttendanceEmployee(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    employeeNo: String(row.employee_no ?? ''),
    name: String(row.name ?? ''),
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
  }
}

export function rowToAttendanceRecord(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    employeeId: Number(row.employee_id ?? 0),
    date: String(row.date ?? ''),
    status: normalizeAttendanceStatus(row.status),
    updatedAt: String(row.updated_at ?? ''),
  }
}

export function rowToAttendanceSalaryConfig(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    employeeId: Number(row.employee_id ?? 0),
    month: String(row.month ?? ''),
    monthlySalary: Number(row.monthly_salary ?? 0),
    entitledRestDays: Number(row.entitled_rest_days ?? 0),
    updatedAt: String(row.updated_at ?? ''),
  }
}

export function normalizeAttendanceEmployeeInput(data: AttendanceEmployeeInput) {
  const name = String(data.name ?? '').trim()
  if (!name) throw createValidationError('员工姓名不能为空')
  return {
    employeeNo: String(data.employeeNo ?? '').trim(),
    name,
  }
}

export function normalizeAttendanceRecordInput(data: AttendanceRecordInput) {
  const employeeId = readPositiveNumber(data.employeeId) ?? 0
  const date = normalizeIsoDate(data.date)
  if (!employeeId) throw createValidationError('员工不能为空')
  return {
    employeeId,
    date,
    status: normalizeAttendanceStatus(data.status),
  }
}

export function normalizeAttendanceSalaryConfigInput(data: AttendanceSalaryConfigInput) {
  const employeeId = readPositiveNumber(data.employeeId) ?? 0
  const month = normalizeAttendanceMonth(data.month)
  const monthlySalary = Math.round(readNumber(data.monthlySalary) * 100) / 100
  const entitledRestDays = Math.round(readNumber(data.entitledRestDays) * 2) / 2
  if (!employeeId) throw createValidationError('员工不能为空')
  if (monthlySalary < 0) throw createValidationError('月工资不能小于 0')
  if (entitledRestDays < 0 || entitledRestDays > 31) throw createValidationError('应休天数必须在 0 到 31 天之间')
  return { employeeId, month, monthlySalary, entitledRestDays }
}


export function normalizeAttendanceStatus(value: unknown): AttendanceStatus {
  const text = String(value ?? '').trim()
  if (text === 'HALF') return 'HALF'
  if (text === 'REST') return 'REST'
  return 'FULL'
}

export function normalizeAttendanceMonth(value: unknown) {
  const text = String(value ?? '').trim()
  if (/^\d{4}-\d{2}$/.test(text)) return text
  return nowLocal().slice(0, 7)
}

export function previousAttendanceMonth(month: string) {
  const [year, monthNumber] = month.split('-').map(Number)
  if (monthNumber === 1) return `${year - 1}-12`
  return `${year}-${String(monthNumber - 1).padStart(2, '0')}`
}
