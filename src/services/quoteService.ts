import { apiDelete, apiGet, apiPost, apiPut, toQueryString } from './api'
import type { PagedResult, Quote, QuoteDraft, QuoteFilters, QuoteStats, QuoteStatus } from '../types'

export async function getQuotes(filters: QuoteFilters & { page: number; pageSize: number }): Promise<PagedResult<Quote>> {
  return apiGet<PagedResult<Quote>>('/api/quotes' + toQueryString(filters))
}

export async function getQuoteStats(): Promise<QuoteStats> {
  return apiGet<QuoteStats>('/api/quotes/stats')
}

export async function getQuote(id: number): Promise<Quote> {
  return apiGet<Quote>('/api/quotes/' + id)
}

export async function getNextQuoteNo(): Promise<string> {
  return apiGet<string>('/api/quotes/next-number')
}

export async function createQuote(data: QuoteDraft): Promise<Quote> {
  return apiPost<Quote>('/api/quotes', data)
}

export async function updateQuote(id: number, data: QuoteDraft): Promise<Quote> {
  return apiPut<Quote>('/api/quotes/' + id, data)
}

export async function updateQuoteStatus(id: number, status: QuoteStatus): Promise<Quote> {
  return apiPut<Quote>('/api/quotes/' + id + '/status', { status })
}

export async function deleteQuote(id: number): Promise<void> {
  return apiDelete<void>('/api/quotes/' + id)
}
