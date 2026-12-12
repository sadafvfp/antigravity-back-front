import {
  DAILY_PARTICLES_SNAP_HOUR,
  type HistoryDailySensor,
  type HistoryGranularity,
} from './historyDatetime'

export type GranularityTimeRules = {
  hourEditable: boolean
  minuteEditable: boolean
  fixedHour: number
  fixedMinute: number
  minuteStep: number
}

export function granularityTimeRules(
  granularity: HistoryGranularity,
  dailySensor: HistoryDailySensor = 'particles',
): GranularityTimeRules {
  if (granularity === 'daily') {
    const fixedHour = dailySensor === 'particles' ? DAILY_PARTICLES_SNAP_HOUR : 0
    return {
      hourEditable: false,
      minuteEditable: false,
      fixedHour,
      fixedMinute: 0,
      minuteStep: 1,
    }
  }
  if (granularity === 'hourly') {
    return {
      hourEditable: true,
      minuteEditable: false,
      fixedHour: 0,
      fixedMinute: 0,
      minuteStep: 1,
    }
  }
  return {
    hourEditable: true,
    minuteEditable: true,
    fixedHour: 0,
    fixedMinute: 0,
    minuteStep: 3,
  }
}

export function normalizeThreeMinute(minute: number): number {
  const m = Math.max(0, Math.min(59, Math.floor(Number(minute) || 0)))
  return m - (m % 3)
}

export function clampHour(hour: number): number {
  return Math.max(0, Math.min(23, Math.floor(Number(hour) || 0)))
}

export function parseTimePart(raw: string, max: number): number | null {
  const digits = raw.replace(/\D/g, '')
  if (digits === '') {
    return null
  }
  const n = Number(digits)
  if (Number.isNaN(n) || n < 0 || n > max) {
    return null
  }
  return n
}

export function pad2(n: number): string {
  return String(n).padStart(2, '0')
}
