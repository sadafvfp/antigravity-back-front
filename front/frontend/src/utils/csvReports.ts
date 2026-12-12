import type { StationCsvFile } from '../api/csvReports'
import type { DeviceInfoRecord } from '../api/stations'
import { ApiError } from '../api/client'
import { nonFieldErrors } from '../api/validation'
import { formatJalaaliDateInput, toJalaali } from './jalaali'

export type CsvSortOrder = 'desc' | 'asc'

/** Format byte size into a compact human-readable string (e.g. `1.2 MB`, `980 KB`). */
export function formatFileSize(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) {
    return '—'
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`
  }
  const kb = bytes / 1024
  if (kb < 1024) {
    const formatted = kb >= 100 ? Math.round(kb).toString() : kb.toFixed(1).replace(/\.0$/, '')
    return `${formatted} KB`
  }
  const mb = kb / 1024
  if (mb < 1024) {
    const formatted = mb >= 100 ? mb.toFixed(1).replace(/\.0$/, '') : mb.toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1')
    return `${formatted} MB`
  }
  const gb = mb / 1024
  return `${gb.toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1')} GB`
}

/** Convert ISO `YYYY-MM-DD` Gregorian date string to Jalali `YYYY/MM/DD`, or null if invalid. */
export function isoDateToJalaali(isoDate: string | null | undefined): string | null {
  if (!isoDate) {
    return null
  }
  const match = isoDate.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) {
    return null
  }
  const gy = Number(match[1])
  const gm = Number(match[2])
  const gd = Number(match[3])
  if (gm < 1 || gm > 12 || gd < 1 || gd > 31) {
    return null
  }
  const { jy, jm, jd } = toJalaali(gy, gm, gd)
  return formatJalaaliDateInput(jy, jm, jd)
}

/** Sort CSV files by `date` (falling back to `modified_at` and `filename`). Defaults to newest first (`desc`). */
export function sortCsvFilesByDate(
  files: StationCsvFile[],
  order: CsvSortOrder = 'desc',
): StationCsvFile[] {
  const factor = order === 'desc' ? -1 : 1
  return [...files].sort((a, b) => {
    const byDate = a.date.localeCompare(b.date)
    if (byDate !== 0) {
      return byDate * factor
    }
    const byMod = (a.modified_at ?? '').localeCompare(b.modified_at ?? '')
    if (byMod !== 0) {
      return byMod * factor
    }
    return a.filename.localeCompare(b.filename) * factor
  })
}

/** Sort stations cleanly for the directory grid. */
export function sortStationsForDirectory(records: DeviceInfoRecord[]): DeviceInfoRecord[] {
  return [...records].sort((a, b) => {
    const bySlug = a.slug.localeCompare(b.slug, 'fa', { numeric: true, sensitivity: 'base' })
    if (bySlug !== 0) {
      return bySlug
    }
    return a.device_id - b.device_id
  })
}

/** Match a search query against station slug, device_id, station_name, city, or province. */
export function filterStationsForDirectory(
  records: DeviceInfoRecord[],
  query: string,
): DeviceInfoRecord[] {
  const q = query.trim().toLowerCase()
  if (!q) {
    return records
  }
  return records.filter((station) => {
    const haystack = [
      station.slug,
      String(station.device_id),
      station.station_name ?? '',
      station.city ?? '',
      station.province ?? '',
    ]
      .join(' ')
      .toLowerCase()
    return haystack.includes(q)
  })
}

/** Match a search query against CSV filename, Gregorian date, or Jalali date. */
export function filterCsvFiles(files: StationCsvFile[], query: string): StationCsvFile[] {
  const q = query.trim().toLowerCase()
  if (!q) {
    return files
  }
  return files.filter((file) => {
    const jalaali = isoDateToJalaali(file.date) ?? ''
    const haystack = `${file.filename} ${file.date} ${jalaali}`.toLowerCase()
    return haystack.includes(q)
  })
}

/** Safely decode a route slug param without throwing on malformed percent-encoding. */
export function safeDecodeRouteParam(raw: string | undefined): string {
  if (!raw) {
    return ''
  }
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

/** Build a clean secondary location label when station_name/city/province add context beyond slug. */
export function stationSecondaryLabel(station: DeviceInfoRecord): string | null {
  const name = station.station_name?.trim()
  const locationParts = [station.province?.trim(), station.city?.trim()].filter(Boolean)
  const parts: string[] = []
  if (name && name.toLowerCase() !== station.slug.trim().toLowerCase()) {
    parts.push(name)
  }
  for (const part of locationParts) {
    if (part && !parts.includes(part)) {
      parts.push(part)
    }
  }
  return parts.length > 0 ? parts.join(' — ') : null
}

/** Extract user-friendly Persian API error text consistent with other pages. */
export function csvApiFailureMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    if (
      error.kind === 'network' ||
      error.kind === 'csrf' ||
      error.kind === 'forbidden' ||
      error.kind === 'unauthorized'
    ) {
      return error.message
    }
    if (error.status === 404) {
      return fallback
    }
    const general = nonFieldErrors(error.body)
    if (general.length > 0) {
      return general.join(' ')
    }
    if (error.message && error.message !== 'درخواست ناموفق بود.') {
      return error.message
    }
  }
  return fallback
}
