import { apiDelete, apiGet, apiPost, apiPut } from './api'
import type { TodoAssigneeOption, TodoFilters, TodoReorderItem, TodoTask, TodoTaskDraft } from '../types'

export async function getTodoTasks(filters: TodoFilters = {}): Promise<TodoTask[]> {
  const params = new URLSearchParams()
  if (filters.search) params.set('search', filters.search)
  if (filters.status) params.set('status', filters.status)
  if (filters.priority) params.set('priority', filters.priority)
  if (filters.assignee) params.set('assignee', filters.assignee)
  if (filters.dueFrom) params.set('dueFrom', filters.dueFrom)
  if (filters.dueTo) params.set('dueTo', filters.dueTo)
  const query = params.toString()
  return apiGet<TodoTask[]>(`/api/todos${query ? `?${query}` : ''}`)
}

export async function getTodoAssignees(): Promise<TodoAssigneeOption[]> {
  return apiGet<TodoAssigneeOption[]>('/api/todos/assignees')
}

export async function createTodoTask(data: TodoTaskDraft): Promise<TodoTask> {
  return apiPost<TodoTask>('/api/todos', data)
}

export async function updateTodoTask(id: number, data: Partial<TodoTaskDraft>): Promise<TodoTask> {
  return apiPut<TodoTask>(`/api/todos/${id}`, data)
}

export async function markTodoTaskRead(id: number): Promise<TodoTask> {
  return apiPut<TodoTask>(`/api/todos/${id}/read`, {})
}

export async function markAllTodoTasksRead(): Promise<{ updated: number }> {
  return apiPut<{ updated: number }>('/api/todos/mark-read', {})
}

export async function deleteTodoTask(id: number): Promise<void> {
  return apiDelete<void>(`/api/todos/${id}`)
}

export async function reorderTodoTasks(tasks: TodoReorderItem[]): Promise<TodoTask[]> {
  return apiPut<TodoTask[]>('/api/todos/reorder', { tasks })
}
