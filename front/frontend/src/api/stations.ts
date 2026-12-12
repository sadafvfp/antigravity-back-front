import {
  ApiError,
  apiFetchCredentials,
  apiRequest,
  getCsrfTokenForRequest,
  handleUnauthorizedResponse,
  invalidateApiCacheByPrefix,
  joinApiUrl,
} from './client'
import type { ApiCachePolicy } from './queryCache'

const CSRF_HEADER_NAME = import.meta.env.VITE_CSRF_HEADER_NAME ?? 'X-CSRFToken'

export type AirMeasurement = {
  pm10?: number | null
  pm25?: number | null
  pm10_aqi?: number | null
  pm25_aqi?: number | null
  aqi?: number | null
  main_pollutant?: string | null
  temperature?: number | null
  humidity?: number | null
  /** OSPM three-minute only */
  flow?: number | null
  /** Single sensor error code (three-minute OSPM only); 0 or null means healthy */
  error_code?: number | null
  /** Persian label for ``error_code`` */
  error_code_label?: string | null
}

export type DeviceSummary = {
  device_id: number
  province: string | null
  city: string | null
  station_name: string | null
  latitude: number | null
  longitude: number | null
  slug: string
}

export type AirLatestRow = {
  device: DeviceSummary
  data: AirMeasurement
  created_datetime: string
  status: number
}

export type DeviceInfoRecord = {
  /** Present when the API exposes the model primary key (required for updates). */
  id?: number
  status: number
  created_at: string | null
  updated_at: string | null
  province: string | null
  city: string | null
  station_name: string | null
  slug: string
  device_id: number
}

export type DeviceInfoWritePayload = {
  status: number
  province: string | null
  city: string | null
  station_name: string | null
  device_id: number
}

export type PaginatedResponse<T> = {
  count: number
  next: string | null
  previous: string | null
  results: T[]
}

export type PaginatedHistory<T> = PaginatedResponse<T>

export type HistoryRow = Record<string, string | number | null | undefined>

export type HistoryGranularity = 'three_minute' | 'hourly' | 'daily'

/** Daily history sensor type (only when granularity is `daily`). */
export type DailySensorKind = 'particles' | 'temperature_humidity'

const HISTORY_SEGMENT: Record<HistoryGranularity, string> = {
  three_minute: 'online',
  hourly: 'hourly',
  daily: 'daily',
}

export type ListAirLatestParams = {
  page?: number
  page_size?: number
  granularity?: number
  /** Latest row data quality (`LatestData.status`); required by the API. */
  status?: HistoryDataStatus
  cache?: ApiCachePolicy
}

/** GET /kwz/air/ — paginated latest air readings (DRF default pagination). */
export async function listAirLatest(
  params: ListAirLatestParams = {},
): Promise<PaginatedResponse<AirLatestRow>> {
  const search = new URLSearchParams()
  if (params.page != null) {
    search.set('page', String(params.page))
  }
  if (params.page_size != null) {
    search.set('page_size', String(params.page_size))
  }
  const granularity = params.granularity ?? 0
  if (granularity !== 0) {
    search.set('granularity', String(granularity))
  }
  search.set('status', String(params.status ?? 0))
  const qs = search.toString()
  const path = qs ? `/kwz/air/?${qs}` : '/kwz/air/'
  const data = await apiRequest<PaginatedResponse<AirLatestRow> | AirLatestRow[]>(path, {
    cache: params.cache,
  })
  if (Array.isArray(data)) {
    return {
      count: data.length,
      next: null,
      previous: null,
      results: data,
    }
  }
  return data
}

/** Fetches every page from /kwz/air/ (needed for client-side search/sort). */
export async function fetchAllAirLatest(
  granularity = 0,
  status: HistoryDataStatus = 0,
  options: { cache?: ApiCachePolicy } = {},
): Promise<AirLatestRow[]> {
  const all: AirLatestRow[] = []
  let page = 1
  const page_size = 1000
  while (true) {
    const batch = await listAirLatest({
      page,
      page_size,
      granularity,
      status,
      cache: options.cache,
    })
    all.push(...batch.results)
    if (!batch.next || batch.results.length === 0) {
      break
    }
    page += 1
  }
  return all
}

/** @deprecated Prefer listAirLatest or fetchAllAirLatest */
export async function fetchAirLatest(granularity = 0): Promise<AirLatestRow[]> {
  return fetchAllAirLatest(granularity)
}

/** GET /kwz/device-info/ — list (paginated or plain array). */
export async function listDeviceInfo(
  options: { cache?: ApiCachePolicy } = {},
): Promise<DeviceInfoRecord[]> {
  const all: DeviceInfoRecord[] = []
  let page = 1
  const page_size = 1000
  while (true) {
    const search = new URLSearchParams()
    search.set('page', String(page))
    search.set('page_size', String(page_size))
    const path = `/kwz/device-info/?${search.toString()}`
    const data = await apiRequest<PaginatedResponse<DeviceInfoRecord> | DeviceInfoRecord[]>(path, {
      cache: options.cache,
    })
    if (Array.isArray(data)) {
      return data
    }
    all.push(...data.results)
    if (!data.next || data.results.length === 0) {
      break
    }
    page += 1
  }
  return all
}

function extractPkFromLocation(location: string | null): number | null {
  if (!location) {
    return null
  }
  const trimmed = location.replace(/\/$/, '')
  const segment = trimmed.split('/').pop()
  if (!segment || !/^\d+$/.test(segment)) {
    return null
  }
  return Number(segment)
}

export async function createDeviceInfo(payload: DeviceInfoWritePayload): Promise<DeviceInfoRecord> {
  const method = 'POST'
  const token = getCsrfTokenForRequest()
  if (!token) {
    throw new ApiError('csrf', 'توکن CSRF یافت نشد.')
  }
  const response = await fetch(joinApiUrl('/kwz/device-info/'), {
    method,
    credentials: apiFetchCredentials(),
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      [CSRF_HEADER_NAME]: token,
    },
    body: JSON.stringify(payload),
  })
  let data: unknown = null
  try {
    data = await response.json()
  } catch {
    data = null
  }
  if (response.status === 401) {
    handleUnauthorizedResponse(data)
  }
  if (!response.ok) {
    throw new ApiError('http', 'درخواست ناموفق بود.', response.status, data)
  }
  const record = data as DeviceInfoRecord
  const pk = extractPkFromLocation(response.headers.get('Location'))
  invalidateApiCacheByPrefix('/kwz/device-info')
  if (pk != null) {
    return { ...record, id: pk }
  }
  return record
}

export async function updateDeviceInfo(
  slug: string,
  payload: DeviceInfoWritePayload,
): Promise<DeviceInfoRecord> {
  const record = await apiRequest<DeviceInfoRecord>(`/kwz/device-info/${encodeURIComponent(slug)}/`, {
    method: 'PUT',
    body: payload,
  })
  invalidateApiCacheByPrefix('/kwz/device-info')
  return record
}

export async function deleteDeviceInfo(slug: string): Promise<void> {
  await apiRequest<void>(`/kwz/device-info/${encodeURIComponent(slug)}/`, {
    method: 'DELETE',
  })
  invalidateApiCacheByPrefix('/kwz/device-info')
}

/** Data quality filter for 3-minute history (`OSPM.status`). */
export type HistoryDataStatus = 0 | 2

export type HistoryQuery = {
  slug: string
  granularity: HistoryGranularity
  start_date: string
  end_date: string
  ordering?: string
  page?: number
  page_size?: number
  /** Comma-separated export columns, e.g. `pm10,pm25,aqi`. */
  fields?: string
  dailySensor?: DailySensorKind
  /** Only for `three_minute` history; defaults to production (0) when omitted. */
  status?: HistoryDataStatus
}

function historyPath(
  slug: string,
  granularity: HistoryGranularity,
  dailySensor: DailySensorKind = 'particles',
): string {
  if (granularity === 'daily' && dailySensor === 'temperature_humidity') {
    return `/kwz/history/daily-temp/${encodeURIComponent(slug)}/`
  }
  const segment = HISTORY_SEGMENT[granularity]
  return `/kwz/history/${segment}/${encodeURIComponent(slug)}/`
}

function excelPath(
  slug: string,
  granularity: HistoryGranularity,
  dailySensor: DailySensorKind = 'particles',
): string {
  if (granularity === 'daily' && dailySensor === 'temperature_humidity') {
    return `/kwz/excel/daily-temp/${encodeURIComponent(slug)}/`
  }
  const segment = HISTORY_SEGMENT[granularity]
  return `/kwz/excel/${segment}/${encodeURIComponent(slug)}/`
}

function appendHistoryParams(search: URLSearchParams, query: Omit<HistoryQuery, 'slug' | 'granularity'>) {
  search.set('start_date', query.start_date)
  search.set('end_date', query.end_date)
  if (query.ordering) {
    search.set('ordering', query.ordering)
  }
  if (query.page != null) {
    search.set('page', String(query.page))
  }
  if (query.page_size != null) {
    search.set('page_size', String(query.page_size))
  }
  if (query.fields) {
    search.set('fields', query.fields)
  }
  if (query.status != null) {
    search.set('status', String(query.status))
  }
}

export async function fetchStationHistory(
  query: HistoryQuery,
  options: { cache?: ApiCachePolicy } = {},
): Promise<PaginatedHistory<HistoryRow>> {
  const search = new URLSearchParams()
  appendHistoryParams(search, query)
  const path = `${historyPath(query.slug, query.granularity, query.dailySensor)}?${search.toString()}`
  return apiRequest<PaginatedHistory<HistoryRow>>(path, {
    cache: options.cache,
  })
}

function downloadFilenameFromContentDisposition(header: string | null): string | undefined {
  if (!header) {
    return undefined
  }
  const star = /filename\*=(?:UTF-8''|utf-8'')([^;\s]+)/i.exec(header)
  if (star?.[1]) {
    try {
      return decodeURIComponent(star[1].replace(/"/g, ''))
    } catch {
      return star[1].replace(/"/g, '')
    }
  }
  const quoted = /filename="([^"]+)"/i.exec(header)
  if (quoted?.[1]) {
    return quoted[1]
  }
  const bare = /filename=([^;\s]+)/i.exec(header)
  return bare?.[1]?.replace(/"/g, '')
}

export async function downloadStationHistoryExcel(query: HistoryQuery): Promise<void> {
  const search = new URLSearchParams()
  appendHistoryParams(search, query)
  const path = `${excelPath(query.slug, query.granularity, query.dailySensor)}?${search.toString()}`
  const token = getCsrfTokenForRequest()
  if (!token) {
    throw new ApiError('csrf', 'توکن CSRF یافت نشد.')
  }
  let response: Response
  try {
    response = await fetch(joinApiUrl(path), {
      method: 'GET',
      credentials: apiFetchCredentials(),
      headers: {
        Accept: '*/*',
        [CSRF_HEADER_NAME]: token,
      },
    })
  } catch {
    throw new ApiError('network', 'خطا در ارتباط با سرور.')
  }
  if (response.status === 401) {
    handleUnauthorizedResponse(null)
  }
  if (response.status === 403) {
    throw new ApiError('forbidden', 'دسترسی مجاز نیست.', 403)
  }
  if (!response.ok) {
    let body: unknown = null
    try {
      body = await response.json()
    } catch {
      body = null
    }
    throw new ApiError('http', 'دریافت فایل اکسل ناموفق بود.', response.status, body)
  }
  const blob = await response.blob()
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  const filename =
    downloadFilenameFromContentDisposition(response.headers.get('Content-Disposition')) ??
    'export.xlsx'
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}

export const ONE_HOUR_MS = 60 * 60 * 1000

export type OspmThreeMinuteDeleteMode = 'single' | 'range' | 'list'

export type OspmThreeMinuteDeletePayload =
  | { created_datetime: string }
  | { start_date: string; end_date: string }
  | { datetimes: string[] }

export type OspmThreeMinuteDeleteResult = {
  deleted_count: number
  aggregate_refresh: 'skipped' | 'pending'
}

/** Query `status` for deletion: `0`, `2`, `0,2`, or legacy `10` (production + test). */
export async function deleteOspmThreeMinuteRecords(
  deviceId: number,
  payload: OspmThreeMinuteDeletePayload,
  status: string,
): Promise<OspmThreeMinuteDeleteResult> {
  const search = new URLSearchParams({ status })
  const result = await apiRequest<OspmThreeMinuteDeleteResult>(
    `/kwz/admin/ospm/${deviceId}/three-minute/delete/?${search.toString()}`,
    {
      method: 'POST',
      body: payload,
    },
  )
  invalidateApiCacheByPrefix('/kwz/air/')
  invalidateApiCacheByPrefix('/kwz/history/')
  return result
}
