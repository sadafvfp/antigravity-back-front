export type ParameterRangeKey = 'pm10' | 'pm25' | 'temperature' | 'humidity'

export type ParameterAcceptableRange = {
  key: ParameterRangeKey
  label: string
  min: number
  max: number
}

/** Valid physical ranges for raw sensor columns (ppb, °C, %). */
export const PARAMETER_ACCEPTABLE_RANGES: readonly ParameterAcceptableRange[] = [
  { key: 'pm10', label: 'PM10 (ppb)', min: 0, max: 500 },
  { key: 'pm25', label: 'PM2.5 (ppb)', min: 0, max: 500 },
  { key: 'temperature', label: 'دما (°C)', min: -45, max: 95 },
  { key: 'humidity', label: 'رطوبت (%)', min: 0, max: 100 },
] as const

const RANGE_KEY_PREFIXES: readonly ParameterRangeKey[] = [
  'pm10',
  'pm25',
  'temperature',
  'humidity',
]

export function historyColumnShowsParameterRanges(columnKey: string): boolean {
  return RANGE_KEY_PREFIXES.some(
    (prefix) => columnKey === prefix || columnKey.startsWith(`${prefix}_`),
  )
}

export function formatParameterRange(min: number, max: number): string {
  return `${min} – ${max}`
}
