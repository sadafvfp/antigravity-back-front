import {
  ApiError,
  apiFetchCredentials,
  apiRequest,
  handleUnauthorizedResponse,
  joinApiUrl,
} from './client'
import type { ApiCachePolicy } from './queryCache'

export type StationCsvFile = {
  date: string
  filename: string
  size_bytes: number
  modified_at: string
  download_url: string
}

export type StationCsvListResponse = {
  device_id: number
  slug: string
  station_name: string | null
  retention_limit: number
  count: number
  files: StationCsvFile[]
}

export type ListStationCsvOptions = {
  start_date?: string
  end_date?: string
  ordering?: 'desc' | 'asc'
  cache?: ApiCachePolicy
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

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

function buildDeviceCsvListPath(deviceId: number, options: ListStationCsvOptions): string {
  const search = new URLSearchParams()
  if (options.start_date) {
    search.set('start_date', options.start_date)
  }
  if (options.end_date) {
    search.set('end_date', options.end_date)
  }
  search.set('ordering', options.ordering ?? 'desc')
  const qs = search.toString()
  return `/kwz/csv/device/${encodeURIComponent(String(deviceId))}/${qs ? `?${qs}` : ''}`
}

function resolveCsvDownloadPath(deviceId: number, file: StationCsvFile): string {
  const expectedFallback = `/kwz/csv/device/${encodeURIComponent(String(deviceId))}/${encodeURIComponent(file.date)}/`
  if (!file.download_url) {
    return expectedFallback
  }
  try {
    const parsed = new URL(file.download_url, window.location.origin)
    const pathname = parsed.pathname
    // Only reuse backend download_url pathname when it matches this station's device CSV download route.
    if (pathname.startsWith(`/kwz/csv/device/${deviceId}/`)) {
      return pathname
    }
  } catch {
    // Fall back to canonical device endpoint path.
  }
  return expectedFallback
}

/**
 * GET /kwz/csv/device/<device_id>/ — list daily CSV export files for an authorized station.
 */
export async function listStationCsvFiles(
  deviceId: number,
  options: ListStationCsvOptions = {},
): Promise<StationCsvListResponse> {
  if (!Number.isInteger(deviceId) || deviceId < 0) {
    throw new ApiError('http', 'شناسهٔ دستگاه نامعتبر است.', 400)
  }
  const path = buildDeviceCsvListPath(deviceId, options)
  return apiRequest<StationCsvListResponse>(path, {
    cache: options.cache,
  })
}

/**
 * GET /kwz/csv/device/<device_id>/<date>/ — stream and download a single daily CSV file.
 * Uses session cookies consistent with the rest of the API client.
 */
export async function downloadStationCsvFile(
  deviceId: number,
  file: StationCsvFile,
): Promise<void> {
  if (!Number.isInteger(deviceId) || deviceId < 0) {
    throw new ApiError('http', 'شناسهٔ دستگاه نامعتبر است.', 400)
  }
  if (!ISO_DATE_RE.test(file.date)) {
    throw new ApiError('http', 'فرمت تاریخ فایل نامعتبر است.', 400)
  }

  const path = resolveCsvDownloadPath(deviceId, file)
  let response: Response
  try {
    response = await fetch(joinApiUrl(path), {
      method: 'GET',
      credentials: apiFetchCredentials(),
      headers: {
        Accept: 'text/csv, application/json',
      },
    })
  } catch {
    throw new ApiError('network', 'خطا در ارتباط با سرور.')
  }

  if (response.status === 401) {
    handleUnauthorizedResponse(null)
  }

  if (response.status === 403) {
    throw new ApiError('forbidden', 'شما مجوز دانلود فایل‌های این ایستگاه را ندارید.', 403)
  }

  if (!response.ok) {
    let body: unknown = null
    try {
      body = await response.json()
    } catch {
      body = null
    }
    const message =
      response.status === 404
        ? 'فایل CSV مورد نظر یافت نشد یا حذف شده است.'
        : 'دریافت فایل CSV ناموفق بود.'
    throw new ApiError('http', message, response.status, body)
  }

  const blob = await response.blob()
  const objectUrl = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = objectUrl
  anchor.download =
    downloadFilenameFromContentDisposition(response.headers.get('Content-Disposition')) ??
    (file.filename || `${file.date}_${deviceId}.csv`)
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => {
    URL.revokeObjectURL(objectUrl)
  }, 1000)
}
