import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'

import {
  ApiError,
  clearClientAuthState,
  ensureCsrfCookie,
  fetchCurrentUser,
  login as apiLogin,
  logout as apiLogout,
  subscribeUnauthorized,
  type CurrentUser,
  type LoginResponse,
} from '../api/client'
import { isServerConnectionFailure, SERVER_ERROR_MESSAGE } from '../utils/apiErrors'

type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated'
export type BootstrapFailure = 'server' | 'generic' | null

type AuthContextValue = {
  user: CurrentUser | null
  status: AuthStatus
  sessionExpired: boolean
  clearSessionExpired: () => void
  bootstrapError: string | null
  bootstrapFailure: BootstrapFailure
  login: (username: string, password: string) => Promise<void>
  logout: () => Promise<void>
  refreshUser: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

function mergeProfile(
  profile: CurrentUser,
  loginHint?: LoginResponse,
): CurrentUser {
  const is_superuser =
    loginHint?.is_superuser !== undefined
      ? loginHint.is_superuser
      : profile.is_superuser === true
  return { ...profile, is_superuser }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<CurrentUser | null>(null)
  const [status, setStatus] = useState<AuthStatus>('loading')
  const [sessionExpired, setSessionExpired] = useState(false)
  const [bootstrapError, setBootstrapError] = useState<string | null>(null)
  const [bootstrapFailure, setBootstrapFailure] = useState<BootstrapFailure>(null)
  const statusRef = useRef<AuthStatus>(status)
  const loggingOutRef = useRef(false)

  useEffect(() => {
    statusRef.current = status
  }, [status])

  const clearSessionExpired = useCallback(() => {
    setSessionExpired(false)
  }, [])

  useEffect(() => {
    return subscribeUnauthorized(() => {
      if (loggingOutRef.current) {
        return
      }
      if (statusRef.current === 'authenticated') {
        setSessionExpired(true)
      }
      setBootstrapError(null)
      setBootstrapFailure(null)
      setUser(null)
      setStatus('unauthenticated')
    })
  }, [])

  const loadAuthenticatedUser = useCallback(
    async (options?: { loginHint?: LoginResponse; force?: boolean }) => {
      setBootstrapError(null)
      setBootstrapFailure(null)
      const cache = options?.force ? 'reload' : 'default'
      try {
        const profile = await fetchCurrentUser({ cache })
        setUser(mergeProfile(profile, options?.loginHint))
        setSessionExpired(false)
        setStatus('authenticated')
      } catch (error) {
        if (error instanceof ApiError && error.kind === 'unauthorized') {
          setUser(null)
          setStatus('unauthenticated')
          return
        }
        if (error instanceof ApiError && isServerConnectionFailure(error)) {
          setBootstrapFailure('server')
          setBootstrapError(
            error.kind === 'network'
              ? error.message
              : error.status >= 502 && error.status <= 504
                ? 'سرویس API در دسترس نیست. سرویس api را روی http://localhost:8002 اجرا کنید (یا VITE_API_BASE را بررسی کنید).'
                : SERVER_ERROR_MESSAGE,
          )
        } else if (error instanceof ApiError) {
          setBootstrapFailure('generic')
          setBootstrapError('بارگذاری حساب کاربری ناموفق بود. اتصال شبکه را بررسی کنید.')
        } else {
          setBootstrapFailure('generic')
          setBootstrapError('بارگذاری حساب کاربری ناموفق بود. اتصال شبکه را بررسی کنید.')
        }
        setUser(null)
        setStatus('loading')
      }
    },
    [],
  )

  const refreshUser = useCallback(async () => {
    await loadAuthenticatedUser({ force: true })
  }, [loadAuthenticatedUser])

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        await ensureCsrfCookie()
        if (active) {
          await loadAuthenticatedUser()
        }
      } catch (error) {
        if (!active) {
          return
        }
        if (error instanceof ApiError && isServerConnectionFailure(error)) {
          setBootstrapFailure('server')
          setBootstrapError(
            error.kind === 'network'
              ? error.message
              : error.status >= 502 && error.status <= 504
                ? 'سرویس API در دسترس نیست. سرویس api را روی http://localhost:8002 اجرا کنید (یا VITE_API_BASE را بررسی کنید).'
                : SERVER_ERROR_MESSAGE,
          )
        } else if (error instanceof ApiError) {
          setBootstrapFailure('generic')
          setBootstrapError('راه‌اندازی اولیه ناموفق بود. اتصال شبکه را بررسی کنید.')
        } else {
          setBootstrapFailure('generic')
          setBootstrapError('راه‌اندازی اولیه ناموفق بود. اتصال شبکه را بررسی کنید.')
        }
        setUser(null)
        setStatus('loading')
      }
    })()
    return () => {
      active = false
    }
  }, [loadAuthenticatedUser])

  const login = useCallback(
    async (username: string, password: string) => {
      setSessionExpired(false)
      await ensureCsrfCookie()
      clearClientAuthState()
      const loginResult = await apiLogin(username, password)
      await loadAuthenticatedUser({ loginHint: loginResult, force: true })
    },
    [loadAuthenticatedUser],
  )

  const logout = useCallback(async () => {
    loggingOutRef.current = true
    try {
      await ensureCsrfCookie()
      await apiLogout()
    } catch {
      // Session may already be expired; proceed to clear client auth state.
    } finally {
      clearClientAuthState()
      setSessionExpired(false)
      setUser(null)
      setStatus('unauthenticated')
      loggingOutRef.current = false
    }
  }, [])

  const value = useMemo(
    () => ({
      user,
      status,
      sessionExpired,
      clearSessionExpired,
      bootstrapError,
      bootstrapFailure,
      login,
      logout,
      refreshUser,
    }),
    [
      user,
      status,
      sessionExpired,
      clearSessionExpired,
      bootstrapError,
      bootstrapFailure,
      login,
      logout,
      refreshUser,
    ],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider')
  }
  return ctx
}
