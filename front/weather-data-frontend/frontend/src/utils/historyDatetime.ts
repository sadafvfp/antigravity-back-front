export type HistoryGranularity = 'three_minute' | 'hourly' | 'daily'

/** Daily history sensor; affects snap time when granularity is `daily`. */
export type HistoryDailySensor = 'particles' | 'temperature_humidity'

/** Matches backend `AirHistoryDailyListAPIView.time_add` (display bucket + 1d 11h). */
export const DAILY_PARTICLES_SNAP_HOUR = 11

function dailySnapHour(dailySensor: HistoryDailySensor): number {
  return dailySensor === 'particles' ? DAILY_PARTICLES_SNAP_HOUR : 0
}

export const GRANULARITY_OPTIONS: {
  value: HistoryGranularity
  label: string
  maxDays: number
  durationHint: string
}[] = [
  { value: 'three_minute', label: 'سه‌دقیقه‌ای', maxDays: 18, durationHint: 'حداکثر ۱۸ روز' },
  { value: 'hourly', label: 'ساعتی', maxDays: 366, durationHint: 'حداکثر ۱ سال' },
  { value: 'daily', label: 'روزانه', maxDays: 22 * 366, durationHint: 'مدت نامحدود' },
]

export function snapDateForGranularity(
  date: Date,
  granularity: HistoryGranularity,
  dailySensor: HistoryDailySensor = 'particles',
): Date {
  const d = new Date(date.getTime())
  d.setSeconds(0, 0)
  if (granularity === 'daily') {
    const hour = dailySnapHour(dailySensor)
    d.setHours(hour, 0, 0, 0)
    return d
  }
  if (granularity === 'hourly') {
    d.setMinutes(0, 0, 0)
    return d
  }
  const m = d.getMinutes()
  d.setMinutes(m - (m % 3), 0, 0)
  return d
}

/** API query format used in backend tests: `YYYY-MM-DD HH:mm:ss`. */
export function formatApiDateTime(date: Date): string {
  const y = date.getFullYear()
  const mo = String(date.getMonth() + 1).padStart(2, '0')
  const da = String(date.getDate()).padStart(2, '0')
  const h = String(date.getHours()).padStart(2, '0')
  const mi = String(date.getMinutes()).padStart(2, '0')
  return `${y}-${mo}-${da} ${h}:${mi}:00`
}

export function toDatetimeLocalValue(date: Date): string {
  const y = date.getFullYear()
  const mo = String(date.getMonth() + 1).padStart(2, '0')
  const da = String(date.getDate()).padStart(2, '0')
  const h = String(date.getHours()).padStart(2, '0')
  const mi = String(date.getMinutes()).padStart(2, '0')
  return `${y}-${mo}-${da}T${h}:${mi}`
}

export function fromDatetimeLocalValue(value: string): Date | null {
  if (!value) {
    return null
  }
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

export function defaultHistoryRange(
  granularity: HistoryGranularity,
  dailySensor: HistoryDailySensor = 'particles',
): { start: Date; end: Date } {
  const end = snapDateForGranularity(new Date(), granularity, dailySensor)
  const startBase = new Date()
  startBase.setDate(startBase.getDate() - 1)
  if (granularity !== 'daily') {
    startBase.setHours(0, 0, 0, 0)
  }
  const start = snapDateForGranularity(startBase, granularity, dailySensor)
  return { start, end }
}

export function validateHistoryRange(
  start: Date,
  end: Date,
  granularity: HistoryGranularity,
): string | null {
  if (end <= start) {
    return 'تاریخ پایان باید بعد از تاریخ شروع باشد.'
  }
  const maxDays = GRANULARITY_OPTIONS.find((g) => g.value === granularity)?.maxDays ?? 18
  const ms = end.getTime() - start.getTime()
  if (ms > maxDays * 24 * 60 * 60 * 1000) {
    return `بازهٔ انتخاب‌شده نباید بیش از ${maxDays} روز باشد.`
  }
  return null
}

export function datetimeLocalStep(granularity: HistoryGranularity): number {
  if (granularity === 'daily') {
    return 86400
  }
  if (granularity === 'hourly') {
    return 3600
  }
  return 180
}
