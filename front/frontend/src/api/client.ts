import {
  clearApiCache,
  cachedGet,
  getCacheKey,
  getCacheTtlMs,
  shouldCacheResponse,
  type ApiCachePolicy,
} from './queryCache'

export { clearApiCache, invalidateApiCacheByPrefix } from './queryCache'

const API_BASE = (import.meta.env.VITE_API_BASE ?? '').replace(/\/$/, '')
const CSRF_COOKIE_NAME = import.meta.env.VITE_CSRF_COOKIE_NAME ?? 'csrftoken'
const CSRF_HEADER_NAME = import.meta.env.VITE_CSRF_HEADER_NAME ?? 'X-CSRFToken'

export type ApiErrorKind =
  | 'network'
  | 'unauthorized'
  | 'forbidden'
  | 'csrf'
  | 'http'

export class ApiError extends Error {
  kind: ApiErrorKind
  status: number
  body: unknown

  constructor(kind: ApiErrorKind, message: string, status = 0, body: unknown = null) {
    super(message)
    this.name = 'ApiError'
    this.kind = kind
    this.status = status
    this.body = body
  }
}

/** POST /auth/login/ (CustomLoginView). */
export type LoginResponse = {
  username: string
  is_superuser: boolean
}

/** GET /accounts/profile/ (ProfileSerializer); may gain fields as backend evolves. */
export type CurrentUser = {
  uuid?: string
  username: string
  is_superuser?: boolean
}

function readCookie(name: string): string | null {
  const match = document.cookie.match(
    new RegExp(`(?:^|;\\s*)${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}=([^;]*)`),
  )
  return match ? decodeURIComponent(match[1]) : null
}

export function joinApiUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`
  return `${API_BASE}${normalized}`
}

let memoryCsrfToken: string | null = null

type UnauthorizedListener = () => void
const unauthorizedListeners = new Set<UnauthorizedListener>()

export function subscribeUnauthorized(listener: UnauthorizedListener): () => void {
  unauthorizedListeners.add(listener)
  return () => {
    unauthorizedListeners.delete(listener)
  }
}

export function clearClientAuthState(): void {
  clearApiCache()
  memoryCsrfToken = null
}

/**
 * Clears cached client state, notifies AuthContext listeners so protected routes
 * immediately redirect to `/login`, and throws an `unauthorized` ApiError.
 */
export function handleUnauthorizedResponse(
  body: unknown = null,
  options: { notify?: boolean } = {},
): never {
  clearClientAuthState()
  if (options.notify !== false) {
    for (const listener of unauthorizedListeners) {
      try {
        listener()
      } catch {
        // Keep throwing ApiError even if a subscriber fails.
      }
    }
  }
  throw new ApiError(
    'unauthorized',
    'نشست کاربری شما منقضی شده است. لطفاً دوباره وارد شوید.',
    401,
    body,
  )
}

function apiUsesCrossOrigin(): boolean {
  if (!API_BASE) {
    return false
  }
  if (typeof window === 'undefined') {
    return true
  }
  try {
    return new URL(API_BASE).origin !== window.location.origin
  } catch {
    return true
  }
}

/** Session cookies: `include` when talking to a separate API origin; else same-origin (Vite proxy). */
export function apiFetchCredentials(): RequestCredentials {
  return API_BASE ? 'include' : 'same-origin'
}

function resolveCsrfToken(): string | null {
  if (memoryCsrfToken) {
    return memoryCsrfToken
  }
  return readCookie(CSRF_COOKIE_NAME)
}

export function getCsrfTokenForRequest(): string | null {
  return resolveCsrfToken()
}

function classifyForbidden(status: number, body: unknown): ApiErrorKind {
  const detail =
    typeof body === 'object' &&
    body !== null &&
    'detail' in body &&
    typeof (body as { detail: unknown }).detail === 'string'
      ? (body as { detail: string }).detail
      : ''
  if (
    status === 403 &&
    /csrf/i.test(detail)
  ) {
    return 'csrf'
  }
  return 'forbidden'
}

export async function ensureCsrfCookie(): Promise<void> {
  let response: Response
  try {
    response = await fetch(joinApiUrl('/api/csrf/'), {
      method: 'GET',
      credentials: apiFetchCredentials(),
    })
  } catch {
    throw new ApiError('network', 'خطا در ارتباط با سرور.')
  }

  let data: unknown = null
  try {
    data = await response.json()
  } catch {
    data = null
  }

  if (
    data &&
    typeof data === 'object' &&
    'csrfToken' in data &&
    typeof (data as { csrfToken: unknown }).csrfToken === 'string'
  ) {
    memoryCsrfToken = (data as { csrfToken: string }).csrfToken
  } else if (!apiUsesCrossOrigin()) {
    const fromCookie = readCookie(CSRF_COOKIE_NAME)
    if (fromCookie) {
      memoryCsrfToken = fromCookie
    }
  }

  if (!response.ok) {
    throw new ApiError(
      'http',
      response.status >= 502 && response.status <= 504
        ? 'سرویس API در دسترس نیست. سرویس api را روی http://localhost:8002 اجرا کنید.'
        : 'دریافت توکن CSRF ناموفق بود.',
      response.status,
    )
  }
}

type RequestOptions = {
  method?: string
  body?: unknown
  json?: boolean
  /** GET only: default uses TTL cache; reload bypasses cache; no-store dedupes in-flight only. */
  cache?: ApiCachePolicy
}

async function performFetch<T>(
  path: string,
  method: string,
  headers: Record<string, string>,
  body: string | undefined,
  expectJson: boolean,
): Promise<T> {
  let response: Response
  try {
    response = await fetch(joinApiUrl(path), {
      method,
      headers,
      body,
      credentials: apiFetchCredentials(),
    })
  } catch {
    throw new ApiError('network', 'خطا در ارتباط با سرور.')
  }

  const shouldParseJson =
    expectJson &&
    response.status !== 204 &&
    response.headers.get('content-type')?.includes('application/json')

  let data: unknown = null
  if (shouldParseJson) {
    try {
      data = await response.json()
    } catch {
      data = null
    }
  }

  if (response.status === 401) {
    const isLoginPath = path.startsWith('/auth/login')
    handleUnauthorizedResponse(data, { notify: !isLoginPath })
  }

  if (response.status === 403) {
    const kind = classifyForbidden(response.status, data)
    const message =
      kind === 'csrf'
        ? 'درخواست به‌دلیل CSRF رد شد.'
        : 'دسترسی مجاز نیست.'
    throw new ApiError(kind, message, 403, data)
  }

  if (!response.ok) {
    throw new ApiError('http', 'درخواست ناموفق بود.', response.status, data)
  }

  if (response.status === 204) {
    return undefined as T
  }

  return data as T
}

export async function apiRequest<T = unknown>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const method = (options.method ?? 'GET').toUpperCase()
  const headers: Record<string, string> = {
    Accept: 'application/json',
  }

  let body: string | undefined
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(options.body)
  }

  const unsafe = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)
  if (unsafe) {
    const token = resolveCsrfToken()
    if (!token) {
      throw new ApiError(
        'csrf',
        'توکن CSRF یافت نشد. ابتدا /api/csrf/ را فراخوانی کنید.',
      )
    }
    headers[CSRF_HEADER_NAME] = token
  }

  const expectJson = options.json !== false
  const cacheKey = getCacheKey(method, path)
  const cachePolicy = options.cache ?? 'default'

  if (cacheKey) {
    const ttlMs = cachePolicy === 'no-store' ? null : getCacheTtlMs(path)
    if (cachePolicy === 'default' && ttlMs == null) {
      return cachedGet(cacheKey, null, 'no-store', () =>
        performFetch<T>(path, method, headers, body, expectJson),
      )
    }
    return cachedGet(
      cacheKey,
      ttlMs,
      cachePolicy,
      () => performFetch<T>(path, method, headers, body, expectJson),
      (data) => shouldCacheResponse(path, data),
    )
  }

  return performFetch<T>(path, method, headers, body, expectJson)
}

export async function fetchCurrentUser(
  options: Pick<RequestOptions, 'cache'> = {},
): Promise<CurrentUser> {
  return apiRequest<CurrentUser>('/accounts/profile/', options)
}

export async function login(
  username: string,
  password: string,
): Promise<LoginResponse> {
  return apiRequest<LoginResponse>('/auth/login/', {
    method: 'POST',
    body: { username, password },
  })
}

export async function logout(): Promise<void> {
  await apiRequest('/auth/logout/', { method: 'POST' })
}
