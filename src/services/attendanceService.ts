import { apiDelete, apiGet, apiPost, apiPut } from './api'
import type {
  AttendanceEmployee,
  AttendanceEmployeeDraft,
  AttendanceRecord,
  AttendanceRecordDraft,
  AttendanceSalaryConfig,
  AttendanceSalaryConfigDraft,
} from '../types'

export async function getAttendanceEmployees(): Promise<AttendanceEmployee[]> {
  return apiGet<AttendanceEmployee[]>('/api/attendance/employees')
}

export async function createAttendanceEmployee(data: AttendanceEmployeeDraft): Promise<AttendanceEmployee> {
  return apiPost<AttendanceEmployee>('/api/attendance/employees', data)
}

export async function updateAttendanceEmployee(id: number, data: Partial<AttendanceEmployeeDraft>): Promise<AttendanceEmployee> {
  return apiPut<AttendanceEmployee>(`/api/attendance/employees/${id}`, data)
}

export async function deleteAttendanceEmployee(id: number): Promise<void> {
  return apiDelete<void>(`/api/attendance/employees/${id}`)
}

export async function getAttendanceRecords(month: string): Promise<AttendanceRecord[]> {
  const params = new URLSearchParams({ month })
  return apiGet<AttendanceRecord[]>(`/api/attendance/records?${params}`)
}

export async function saveAttendanceRecord(data: AttendanceRecordDraft): Promise<AttendanceRecord> {
  return apiPut<AttendanceRecord>('/api/attendance/records', data)
}

export async function getAttendanceSalaryAccessStatus(): Promise<{ passwordSet: boolean }> {
  return apiGet<{ passwordSet: boolean }>('/api/attendance/salary/status')
}

export async function setAttendanceSalaryPassword(password: string): Promise<void> {
  return apiPost<void>('/api/attendance/salary/password', { password })
}

export async function changeAttendanceSalaryPassword(oldPassword: string, newPassword: string): Promise<void> {
  return apiPut<void>('/api/attendance/salary/password', { oldPassword, newPassword })
}

export async function accessAttendanceSalaryConfigs(month: string, password: string): Promise<AttendanceSalaryConfig[]> {
  return apiPost<AttendanceSalaryConfig[]>('/api/attendance/salary/access', { month, password })
}

export async function saveAttendanceSalaryConfig(
  data: AttendanceSalaryConfigDraft,
  password: string,
): Promise<AttendanceSalaryConfig> {
  return apiPut<AttendanceSalaryConfig>('/api/attendance/salary', { ...data, password })
}
