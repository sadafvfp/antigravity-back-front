/**
 * In-memory GET cache with:
 * - In-flight request deduplication (even for uncached/live queries)
 * - Bounded LRU eviction
 * - Response-aware caching so empty, gap-filled/null, or recent/live history ranges
 *   are never cached (newly added historical data shows immediately), while complete
 *   historical pages remain cached to avoid redundant DB queries on accidental revisits.
 */

export type ApiCachePolicy = 'default' | 'reload' | 'no-store'

type CacheEntry = {
  expiresAt: number
  data: unknown
}

const MAX_CACHE_ENTRIES = 150

const cache = new Map<string, CacheEntry>()
const inflight = new Map<string, Promise<unknown>>()

const TTL_MS = {
  profile: 5 * 60 * 1000,
  users: 2 * 60 * 1000,
  deviceInfo: 3 * 60 * 1000,
  airLatest: 45 * 1000,
  historyCompleted: 3 * 60 * 1000,
  csvFiles: 60 * 1000,
} as const

/** Minimum age of `end_date` before a history query is treated as immutable historical data. */
const HISTORY_IMMUTABLE_BUFFER_MS = {
  online: 60 * 60 * 1000,
  hourly: 3 * 60 * 60 * 1000,
  daily: 26 * 60 * 60 * 1000,
} as const

const HISTORY_META_KEYS = new Set([
  'created_datetime',
  'persian_datetime',
  'has_record',
  'error_code',
  'error_code_label',
  'main_pollutant',
])

function normalizeGetPath(path: string): string {
  const withoutOrigin = path.replace(/^https?:\/\/[^/]+/i, '')
  return withoutOrigin.startsWith('/') ? withoutOrigin : `/${withoutOrigin}`
}

function parseQueryEndDateMs(normalizedPath: string): number | null {
  const queryIndex = normalizedPath.indexOf('?')
  if (queryIndex === -1) {
    return null
  }
  const params = new URLSearchParams(normalizedPath.slice(queryIndex + 1))
  const raw = params.get('end_date')?.trim()
  if (!raw) {
    return null
  }
  // Handle backend format `YYYY-MM-DD HH:mm:ss` as well as ISO-8601.
  const isoCandidate = raw.includes('T') ? raw : raw.replace(' ', 'T')
  const parsed = Date.parse(isoCandidate)
  return Number.isNaN(parsed) ? null : parsed
}

function historyImmutableBufferMs(normalizedPath: string): number {
  if (normalizedPath.startsWith('/kwz/history/online/')) {
    return HISTORY_IMMUTABLE_BUFFER_MS.online
  }
  if (normalizedPath.startsWith('/kwz/history/hourly/')) {
    return HISTORY_IMMUTABLE_BUFFER_MS.hourly
  }
  return HISTORY_IMMUTABLE_BUFFER_MS.daily
}

function isHistoryRowComplete(row: unknown): boolean {
  if (!row || typeof row !== 'object') {
    return false
  }
  const record = row as Record<string, unknown>
  if ('has_record' in record) {
    if (record.has_record === false || record.has_record === 0) {
      return false
    }
  }
  for (const [key, value] of Object.entries(record)) {
    if (HISTORY_META_KEYS.has(key)) {
      continue
    }
    if (value !== null && value !== undefined && value !== '') {
      return true
    }
  }
  return false
}

/**
 * Decide whether a fetched response should be stored in the TTL cache.
 * - History: never cache empty responses or pages containing any null/gap-filled rows.
 * - CSV listings: never cache empty station folders so newly generated files appear immediately.
 */
export function shouldCacheResponse(path: string, data: unknown): boolean {
  const normalized = normalizeGetPath(path)

  if (normalized.startsWith('/kwz/history')) {
    const rows = Array.isArray(data)
      ? data
      : data && typeof data === 'object' && Array.isArray((data as { results?: unknown }).results)
        ? (data as { results: unknown[] }).results
        : null
    if (!rows || rows.length === 0) {
      return false
    }
    return rows.every(isHistoryRowComplete)
  }

  if (normalized.startsWith('/kwz/csv')) {
    if (
      data &&
      typeof data === 'object' &&
      Array.isArray((data as { files?: unknown }).files) &&
      (data as { files: unknown[] }).files.length === 0
    ) {
      return false
    }
  }

  return true
}

export function getCacheKey(method: string, path: string): string | null {
  if (method !== 'GET') {
    return null
  }
  return `GET ${normalizeGetPath(path)}`
}

export function getCacheTtlMs(path: string): number | null {
  const normalized = normalizeGetPath(path)
  if (normalized === '/accounts/profile/' || normalized.startsWith('/accounts/profile?')) {
    return TTL_MS.profile
  }
  if (normalized.startsWith('/accounts/users')) {
    return TTL_MS.users
  }
  if (normalized.startsWith('/kwz/device-info')) {
    return TTL_MS.deviceInfo
  }
  if (normalized.startsWith('/kwz/air')) {
    return TTL_MS.airLatest
  }
  if (normalized.startsWith('/kwz/history')) {
    const endMs = parseQueryEndDateMs(normalized)
    if (endMs == null) {
      return null
    }
    const bufferMs = historyImmutableBufferMs(normalized)
    if (endMs > Date.now() - bufferMs) {
      // Recent / active time range: skip TTL cache so fresh readings appear immediately.
      return null
    }
    return TTL_MS.historyCompleted
  }
  if (normalized.startsWith('/kwz/csv')) {
    return TTL_MS.csvFiles
  }
  return null
}

function setBoundedCacheEntry(cacheKey: string, entry: CacheEntry): void {
  if (cache.has(cacheKey)) {
    cache.delete(cacheKey)
  }
  const now = Date.now()
  if (cache.size >= MAX_CACHE_ENTRIES) {
    for (const [key, item] of cache.entries()) {
      if (item.expiresAt <= now) {
        cache.delete(key)
      }
    }
  }
  while (cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value
    if (oldestKey === undefined) {
      break
    }
    cache.delete(oldestKey)
  }
  cache.set(cacheKey, entry)
}

export function clearApiCache(): void {
  cache.clear()
  inflight.clear()
}

export function invalidateApiCacheByPrefix(pathPrefix: string): void {
  const normalizedPrefix = normalizeGetPath(pathPrefix)
  for (const key of cache.keys()) {
    const pathPart = key.slice(4)
    if (pathPart.startsWith(normalizedPrefix)) {
      cache.delete(key)
    }
  }
  for (const key of inflight.keys()) {
    const pathPart = key.slice(4)
    if (pathPart.startsWith(normalizedPrefix)) {
      inflight.delete(key)
    }
  }
}

export async function cachedGet<T>(
  cacheKey: string,
  ttlMs: number | null,
  policy: ApiCachePolicy,
  fetcher: () => Promise<T>,
  shouldStore?: (data: T) => boolean,
): Promise<T> {
  const useStore = policy !== 'no-store' && ttlMs != null && ttlMs > 0

  if (useStore && policy !== 'reload') {
    const hit = cache.get(cacheKey)
    if (hit && hit.expiresAt > Date.now()) {
      // Refresh LRU order on cache hit
      cache.delete(cacheKey)
      cache.set(cacheKey, hit)
      return hit.data as T
    }
    if (hit) {
      cache.delete(cacheKey)
    }
  }

  const pending = inflight.get(cacheKey)
  if (pending && policy !== 'reload') {
    return pending as Promise<T>
  }

  let request: Promise<T> | undefined
  request = (async () => {
    try {
      const data = await fetcher()
      if (useStore && (!shouldStore || shouldStore(data))) {
        setBoundedCacheEntry(cacheKey, { data, expiresAt: Date.now() + ttlMs })
      } else {
        cache.delete(cacheKey)
      }
      return data
    } finally {
      if (inflight.get(cacheKey) === request) {
        inflight.delete(cacheKey)
      }
    }
  })()

  inflight.set(cacheKey, request)
  return request
}
