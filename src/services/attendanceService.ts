import { apiDelete, apiGet, apiPost, apiPut } from './api'
import type { AttendanceEmployee, AttendanceEmployeeDraft, AttendanceRecord, AttendanceRecordDraft } from '../types'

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
