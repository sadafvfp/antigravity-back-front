import type { AirLatestRow } from '../api/stations'
import { ONE_HOUR_MS } from '../api/stations'
import { parsePersianDateTime } from './jalaali'

export function connectionStatus(
  createdDatetime: string | null | undefined,
): 'online' | 'offline' {
  const parsed = parsePersianDateTime(createdDatetime)
  if (!parsed) {
    return 'offline'
  }
  return Date.now() - parsed.getTime() <= ONE_HOUR_MS ? 'online' : 'offline'
}

export function sortAirLatestRows(rows: AirLatestRow[], ordering: string): AirLatestRow[] {
  const desc = ordering.startsWith('-')
  const key = desc ? ordering.slice(1) : ordering
  const factor = desc ? -1 : 1
  const copy = [...rows]
  copy.sort((a, b) => {
    if (key === 'created_datetime') {
      const ta = parsePersianDateTime(a.created_datetime)?.getTime() ?? 0
      const tb = parsePersianDateTime(b.created_datetime)?.getTime() ?? 0
      return (ta - tb) * factor
    }
    const av = (a.device[key as keyof typeof a.device] ?? '') as string
    const bv = (b.device[key as keyof typeof b.device] ?? '') as string
    return av.localeCompare(bv, 'fa') * factor
  })
  return copy
}

export function searchAirLatestRows(rows: AirLatestRow[], query: string): AirLatestRow[] {
  const q = query.trim().toLowerCase()
  if (!q) {
    return rows
  }
  return rows.filter((row) => {
    const { station_name, city, province } = row.device
    const hay = [station_name, city, province]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
    return hay.includes(q)
  })
}
