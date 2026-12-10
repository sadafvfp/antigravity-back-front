import type { HistoryRow } from '../api/stations'
import { formatApiDateTime } from './historyDatetime'

const ISO_WITH_TZ_RE = /(?:Z|[+-]\d{2}:\d{2})$/i

export function historyRowIsStored(row: HistoryRow): boolean {
  const flag = row.has_record
  if (typeof flag === 'boolean') {
    return flag
  }
  if (typeof flag === 'number') {
    return flag > 0
  }
  return false
}

/**
 * API datetime string for single-record OSPM deletion (three-minute bucket).
 * Preserves timezone-aware ISO strings returned by the backend so deletion never shifts
 * when the browser timezone differs from Asia/Tehran.
 */
export function historyRowDeleteDatetime(row: HistoryRow): string | null {
  const raw = row.created_datetime
  if (raw == null || raw === '') {
    return null
  }
  const text = String(raw).trim()
  const parsed = new Date(text)
  if (Number.isNaN(parsed.getTime())) {
    return null
  }
  if (ISO_WITH_TZ_RE.test(text)) {
    return text
  }
  return formatApiDateTime(parsed)
}
