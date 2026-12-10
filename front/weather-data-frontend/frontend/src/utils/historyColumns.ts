import type { HistoryGranularity } from './historyDatetime'

export type ColumnDisplayMode = {
  showParam: boolean
  showMin: boolean
  showMax: boolean
}

export type HistoryMeasure =
  | 'pm10'
  | 'pm25'
  | 'temperature'
  | 'humidity'
  | 'flow'

/** Daily history sensor when granularity is `daily`. */
export type DailySensorKind = 'particles' | 'temperature_humidity'

/** Matches backend PublicAirSerializer1 / model fields per granularity. */
const MEASURES_BY_GRANULARITY: Record<HistoryGranularity, HistoryMeasure[]> = {
  three_minute: ['pm10', 'pm25', 'temperature', 'humidity', 'flow'],
  hourly: ['pm10', 'pm25', 'temperature', 'humidity'],
  daily: ['pm10', 'pm25'],
}

/** Daily `temperature_humidity` API: humidity + temperature min/max (no mean temperature column). */
const DAILY_TEMP_MEASURES: HistoryMeasure[] = ['humidity', 'temperature']

/** API ordering uses `created_datetime` (maps to bucket) for every granularity. */
export const HISTORY_DATETIME_COLUMN = 'created_datetime'

export const COLUMN_LABELS: Record<string, string> = {
  created_datetime: 'تاریخ و ساعت',
  persian_datetime: 'تاریخ و ساعت',
  pm10: 'PM10 (ppb)',
  pm10_min: 'PM10 (کمینه) (ppb)',
  pm10_max: 'PM10 (بیشینه) (ppb)',
  pm25: 'PM2.5 (ppb)',
  pm25_min: 'PM2.5 (کمینه) (ppb)',
  pm25_max: 'PM2.5 (بیشینه) (ppb)',
  temperature: 'دما (°C)',
  temperature_min: 'دما (کمینه) (°C)',
  temperature_max: 'دما (بیشینه) (°C)',
  humidity: 'رطوبت (%)',
  flow: 'دبی (lpm)',
  error_code: 'ارور',
  pm10_aqi: 'AQI (PM10)',
  pm25_aqi: 'AQI (PM2.5)',
  aqi: 'AQI',
  main_pollutant: 'آلاینده غالب',
}

const MIN_MAX_SUFFIX: Record<'min' | 'max', string> = {
  min: '_min',
  max: '_max',
}

export function measuresForGranularity(
  granularity: HistoryGranularity,
  dailySensor: DailySensorKind = 'particles',
): HistoryMeasure[] {
  if (granularity === 'daily' && dailySensor === 'temperature_humidity') {
    return DAILY_TEMP_MEASURES
  }
  return MEASURES_BY_GRANULARITY[granularity]
}

export function historySupportsAqi(
  granularity: HistoryGranularity,
  dailySensor: DailySensorKind = 'particles',
): boolean {
  return !(granularity === 'daily' && dailySensor === 'temperature_humidity')
}

function measureSupportsMinMax(
  measure: HistoryMeasure,
  granularity: HistoryGranularity,
  _dailySensor: DailySensorKind,
): boolean {
  if (!granularitySupportsMinMax(granularity)) {
    return false
  }
  if (measure === 'humidity') {
    return false
  }
  return true
}

export function granularitySupportsMinMax(granularity: HistoryGranularity): boolean {
  return granularity === 'hourly' || granularity === 'daily'
}

export function defaultColumnDisplay(granularity: HistoryGranularity): ColumnDisplayMode {
  if (granularitySupportsMinMax(granularity)) {
    return { showParam: true, showMin: true, showMax: true }
  }
  return { showParam: true, showMin: false, showMax: false }
}

export function normalizeColumnDisplay(
  granularity: HistoryGranularity,
  mode: ColumnDisplayMode,
): ColumnDisplayMode {
  if (!granularitySupportsMinMax(granularity)) {
    return { ...mode, showMin: false, showMax: false }
  }
  return mode
}

function measureShowsParamColumn(
  measure: HistoryMeasure,
  granularity: HistoryGranularity,
  dailySensor: DailySensorKind,
): boolean {
  if (measure !== 'temperature') {
    return true
  }
  // Mean temperature is not meaningful for hourly averages or daily temp/humidity: min/max only.
  if (granularity === 'hourly') {
    return false
  }
  return !(granularity === 'daily' && dailySensor === 'temperature_humidity')
}

function measureFieldKeys(
  measure: HistoryMeasure,
  mode: ColumnDisplayMode,
  granularity: HistoryGranularity,
  dailySensor: DailySensorKind,
): string[] {
  const keys: string[] = []
  if (mode.showParam && measureShowsParamColumn(measure, granularity, dailySensor)) {
    keys.push(measure)
  }
  if (measureSupportsMinMax(measure, granularity, dailySensor)) {
    if (mode.showMin) {
      keys.push(`${measure}${MIN_MAX_SUFFIX.min}`)
    }
    if (mode.showMax) {
      keys.push(`${measure}${MIN_MAX_SUFFIX.max}`)
    }
  }
  return keys
}

export const HISTORY_AQI_COLUMN_KEYS = ['pm10_aqi', 'pm25_aqi', 'aqi', 'main_pollutant'] as const

/** Non-numeric / non-plottable history fields omitted from chart parameter picker. */
export const CHART_EXCLUDED_COLUMN_KEYS = ['main_pollutant'] as const

/** Optional three-minute suspicious data column; selectable in column management. */
export const HISTORY_ERROR_CODE_COLUMN = 'error_code' as const

/** API / Excel field for the «ارور» column (Persian sensor error label). */
export const HISTORY_ERROR_EXPORT_FIELD = 'error_code_label' as const

export function historyExportFieldForColumnKey(key: string): string {
  if (key === HISTORY_ERROR_CODE_COLUMN) {
    return HISTORY_ERROR_EXPORT_FIELD
  }
  return key
}

const AQI_KEYS = HISTORY_AQI_COLUMN_KEYS

/** All data field keys for charts/filters (excludes datetime and non-numeric columns). */
export function availableHistoryFieldKeys(
  granularity: HistoryGranularity,
  dailySensor: DailySensorKind = 'particles',
): string[] {
  const includeAqi = historySupportsAqi(granularity, dailySensor)
  return buildHistoryTableColumns(
    granularity,
    { showParam: true, showMin: true, showMax: true },
    includeAqi,
    dailySensor,
  ).filter(
    (key) =>
      key !== HISTORY_DATETIME_COLUMN &&
      key !== 'persian_datetime' &&
      key !== 'main_pollutant',
  )
}

export type HistoryColumnCategories = {
  parameters: string[]
  aqi: string[]
}

/** All table data columns (excludes datetime), split by category. */
export type HistoryColumnCategoryOptions = {
  /** When true, `error_code` appears in column management (three-minute suspicious only). */
  suspiciousThreeMinute?: boolean
}

export function historyColumnCategories(
  granularity: HistoryGranularity,
  dailySensor: DailySensorKind = 'particles',
  excludeKeys: readonly string[] = [],
  options: HistoryColumnCategoryOptions = {},
): HistoryColumnCategories {
  const fullMode: ColumnDisplayMode = { showParam: true, showMin: true, showMax: true }
  const includeAqi = historySupportsAqi(granularity, dailySensor)
  const allData = buildHistoryTableColumns(
    granularity,
    fullMode,
    includeAqi,
    dailySensor,
  ).filter((key) => key !== HISTORY_DATETIME_COLUMN)
  const aqiSet = new Set<string>(HISTORY_AQI_COLUMN_KEYS)
  const exclude = new Set(excludeKeys)
  const optionalParameters: string[] =
    options.suspiciousThreeMinute && granularity === 'three_minute'
      ? [HISTORY_ERROR_CODE_COLUMN]
      : []
  return {
    parameters: [
      ...allData.filter((key) => !aqiSet.has(key) && !exclude.has(key)),
      ...optionalParameters.filter((key) => !exclude.has(key)),
    ],
    aqi: allData.filter((key) => aqiSet.has(key) && !exclude.has(key)),
  }
}

export function allowedHistoryColumnKeys(
  granularity: HistoryGranularity,
  dailySensor: DailySensorKind = 'particles',
  excludeKeys: readonly string[] = [],
  options: HistoryColumnCategoryOptions = {},
): string[] {
  const { parameters, aqi } = historyColumnCategories(
    granularity,
    dailySensor,
    excludeKeys,
    options,
  )
  return [...parameters, ...aqi]
}

export function defaultSelectedHistoryColumnKeys(
  granularity: HistoryGranularity,
  dailySensor: DailySensorKind = 'particles',
  excludeKeys: readonly string[] = [],
  options: HistoryColumnCategoryOptions = {},
): string[] {
  const { parameters, aqi } = historyColumnCategories(
    granularity,
    dailySensor,
    excludeKeys,
    options,
  )
  return [...parameters, ...aqi].filter((key) => key !== HISTORY_ERROR_CODE_COLUMN)
}

export function pruneSelectedHistoryColumnKeys(
  selected: string[],
  granularity: HistoryGranularity,
  dailySensor: DailySensorKind = 'particles',
  excludeKeys: readonly string[] = [],
  options: HistoryColumnCategoryOptions = {},
): string[] {
  const allowed = new Set(
    allowedHistoryColumnKeys(granularity, dailySensor, excludeKeys, options),
  )
  return selected.filter((key) => allowed.has(key))
}

export function buildHistoryTableColumnsFromKeys(
  granularity: HistoryGranularity,
  dailySensor: DailySensorKind,
  selectedKeys: string[],
  options: HistoryColumnCategoryOptions = {},
): string[] {
  const allowed = new Set(allowedHistoryColumnKeys(granularity, dailySensor, [], options))
  const ordered = selectedKeys.filter((key) => allowed.has(key))
  return [HISTORY_DATETIME_COLUMN, ...ordered]
}

export function buildHistoryExportFieldsFromKeys(
  granularity: HistoryGranularity,
  dailySensor: DailySensorKind,
  selectedKeys: string[],
  options: HistoryColumnCategoryOptions = {},
): string | undefined {
  const columns = buildHistoryTableColumnsFromKeys(
    granularity,
    dailySensor,
    selectedKeys,
    options,
  )
  const dataKeys = columns
    .filter((key) => key !== HISTORY_DATETIME_COLUMN)
    .map(historyExportFieldForColumnKey)
  if (dataKeys.length === 0) {
    return undefined
  }
  return dataKeys.join(',')
}

export function buildHistoryTableColumns(
  granularity: HistoryGranularity,
  mode: ColumnDisplayMode,
  showAqi: boolean,
  dailySensor: DailySensorKind = 'particles',
): string[] {
  const normalized = normalizeColumnDisplay(granularity, mode)
  const columns = [HISTORY_DATETIME_COLUMN]
  for (const measure of measuresForGranularity(granularity, dailySensor)) {
    columns.push(...measureFieldKeys(measure, normalized, granularity, dailySensor))
  }
  if (showAqi && historySupportsAqi(granularity, dailySensor)) {
    columns.push(...AQI_KEYS)
  }
  return columns
}

export function hasAnyDataColumn(
  granularity: HistoryGranularity,
  mode: ColumnDisplayMode,
  showAqi: boolean,
  dailySensor: DailySensorKind = 'particles',
): boolean {
  const normalized = normalizeColumnDisplay(granularity, mode)
  const measures = measuresForGranularity(granularity, dailySensor)
  const hasMinMax = measures.some((m) => measureSupportsMinMax(m, granularity, dailySensor))
  const hasMeasure =
    normalized.showParam || (hasMinMax && (normalized.showMin || normalized.showMax))
  const aqiOk = showAqi && historySupportsAqi(granularity, dailySensor)
  return hasMeasure || aqiOk
}

/** Comma-separated export `fields` query value (backend contract). */
export function buildHistoryExportFields(
  granularity: HistoryGranularity,
  mode: ColumnDisplayMode,
  showAqi: boolean,
): string | undefined {
  const normalized = normalizeColumnDisplay(granularity, mode)
  const parts: string[] = []
  if (normalized.showParam) {
    parts.push('param')
  }
  if (granularitySupportsMinMax(granularity)) {
    if (normalized.showMin) {
      parts.push('min')
    }
    if (normalized.showMax) {
      parts.push('max')
    }
  }
  if (showAqi) {
    parts.push('aqi')
  }
  if (parts.length === 0) {
    return undefined
  }
  return [...new Set(parts)].join(',')
}

export function columnLabel(key: string): string {
  return COLUMN_LABELS[key] ?? key
}

export function isAqiNumericColumn(key: string): boolean {
  return key === 'aqi' || key.endsWith('_aqi')
}
