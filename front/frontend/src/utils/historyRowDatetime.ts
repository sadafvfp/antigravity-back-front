import type { HistoryRow } from '../api/stations'
import { formatPersianDateTime, parsePersianDateTime } from './jalaali'

/** Parse row bucket time for sorting (ascending chart order). */
export function parseHistoryRowTime(row: HistoryRow): number {
  const raw = row.created_datetime
  if (raw == null || raw === '') {
    return 0
  }
  if (typeof raw === 'string') {
    const fromPersian = parsePersianDateTime(raw)
    if (fromPersian) {
      return fromPersian.getTime()
    }
    const iso = new Date(raw)
    if (!Number.isNaN(iso.getTime())) {
      return iso.getTime()
    }
  }
  if (typeof raw === 'number') {
    return raw
  }
  return 0
}

/** X-axis label: API datetime fields unchanged (same as history table primary source). */
export function historyRowEndpointDatetime(row: HistoryRow): string {
  const persian = row.persian_datetime
  if (persian != null && persian !== '') {
    return String(persian)
  }
  const raw = row.created_datetime
  if (raw == null || raw === '') {
    return ''
  }
  return String(raw)
}

export function formatHistoryRowDatetime(row: HistoryRow): string {
  const persian = row.persian_datetime
  if (persian != null && persian !== '') {
    return String(persian)
  }
  const raw = row.created_datetime
  if (raw == null || raw === '') {
    return '—'
  }
  if (typeof raw === 'string') {
    const fromPersian = parsePersianDateTime(raw)
    if (fromPersian) {
      return formatPersianDateTime(fromPersian)
    }
    const iso = new Date(raw)
    if (!Number.isNaN(iso.getTime())) {
      return formatPersianDateTime(iso)
    }
  }
  return String(raw)
}
