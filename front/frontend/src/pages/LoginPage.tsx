import { useEffect, useState, type FormEvent } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'

import { ApiError } from '../api/client'
import { useAuth } from '../auth/AuthContext'
import { useTheme } from '../theme/ThemeContext'
import { isServerConnectionFailure } from '../utils/apiErrors'
import { AppLogo } from '../components/AppLogo'
import { FieldError } from '../components/FieldError'
import { PasswordInput } from '../components/PasswordInput'
import { UsernameInput } from '../components/UsernameInput'
import { NON_ENGLISH_INPUT_MESSAGE } from '../utils/scriptInput'

type LoginRateLimitPayload = {
  attempts_until_lockout?: number
  retry_after_seconds?: number | null
}

function readLoginRateLimit(body: unknown): LoginRateLimitPayload | null {
  if (!body || typeof body !== 'object') {
    return null
  }
  const raw = (body as Record<string, unknown>).login_rate_limit
  if (!raw || typeof raw !== 'object') {
    return null
  }
  const limit = raw as Record<string, unknown>
  const attempts =
    typeof limit.attempts_until_lockout === 'number'
      ? limit.attempts_until_lockout
      : undefined
  const retry =
    typeof limit.retry_after_seconds === 'number' ? limit.retry_after_seconds : undefined
  return { attempts_until_lockout: attempts, retry_after_seconds: retry }
}

function readRetryAfterSeconds(error: ApiError): number | null {
  if (error.status !== 429 || !error.body || typeof error.body !== 'object') {
    return null
  }
  const body = error.body as Record<string, unknown>
  if (typeof body.retry_after_seconds === 'number' && body.retry_after_seconds > 0) {
    return Math.ceil(body.retry_after_seconds)
  }
  return null
}

function splitCountdown(totalSeconds: number): { minutes: number; seconds: number } {
  const safe = Math.max(0, totalSeconds)
  return {
    minutes: Math.floor(safe / 60),
    seconds: safe % 60,
  }
}

function formatCountdownDigits(totalSeconds: number): { minutes: string; seconds: string } {
  const { minutes, seconds } = splitCountdown(totalSeconds)
  return {
    minutes: String(minutes).padStart(2, '0'),
    seconds: String(seconds).padStart(2, '0'),
  }
}

function formatWaitDuration(totalSeconds: number): string {
  const seconds = Math.max(0, totalSeconds)
  const minutes = Math.floor(seconds / 60)
  const remainder = seconds % 60
  if (minutes > 0 && remainder > 0) {
    return `${minutes} دقیقه و ${remainder} ثانیه`
  }
  if (minutes > 0) {
    return `${minutes} دقیقه`
  }
  return `${remainder} ثانیه`
}

function loginErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.kind === 'network') {
      return error.message
    }
    if (error.kind === 'csrf') {
      return error.message
    }
    const retryAfter = readRetryAfterSeconds(error)
    if (retryAfter !== null) {
      return `به‌دلیل تلاش‌های ناموفق متعدد، لطفاً ${formatWaitDuration(retryAfter)} صبر کنید.`
    }
    if (error.status === 400 && error.body && typeof error.body === 'object') {
      const body = error.body as Record<string, unknown>
      if (typeof body.non_field_errors === 'object' && Array.isArray(body.non_field_errors)) {
        return body.non_field_errors.join(' ')
      }
      if (typeof body.detail === 'string') {
        return body.detail
      }
    }
    return 'نام کاربری یا رمز عبور نادرست است.'
  }
  return 'ورود ناموفق بود.'
}

type LoginLocationState = {
  from?: { pathname: string; search?: string; hash?: string }
}

export function LoginPage() {
  const { status, sessionExpired, clearSessionExpired, login } = useAuth()
  const { theme, toggleTheme } = useTheme()
  const location = useLocation()
  const navigate = useNavigate()
  const from = (location.state as LoginLocationState | null)?.from
  const redirectTo =
    from?.pathname && from.pathname !== '/login'
      ? `${from.pathname}${from.search ?? ''}${from.hash ?? ''}`
      : '/'
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [attemptsUntilLockout, setAttemptsUntilLockout] = useState<number | null>(null)
  const [lockoutUntilMs, setLockoutUntilMs] = useState<number | null>(null)
  const [lockoutSecondsLeft, setLockoutSecondsLeft] = useState(0)
  const [usernamePersianScript, setUsernamePersianScript] = useState(false)
  const [passwordPersianScript, setPasswordPersianScript] = useState(false)

  const hasNonEnglishInput = usernamePersianScript || passwordPersianScript
  const lockoutCountdown = formatCountdownDigits(lockoutSecondsLeft)

  const isLockedOut =
    lockoutSecondsLeft > 0 ||
    (lockoutUntilMs !== null && lockoutUntilMs > Date.now())

  useEffect(() => {
    if (lockoutUntilMs === null) {
      setLockoutSecondsLeft(0)
      return
    }
    const tick = () => {
      const left = Math.max(0, Math.ceil((lockoutUntilMs - Date.now()) / 1000))
      setLockoutSecondsLeft(left)
      if (left <= 0) {
        setLockoutUntilMs(null)
        setError(null)
      }
    }
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [lockoutUntilMs])

  function applyRateLimitFromError(err: ApiError) {
    const retryAfter = readRetryAfterSeconds(err)
    if (retryAfter !== null) {
      setLockoutSecondsLeft(retryAfter)
      setLockoutUntilMs(Date.now() + retryAfter * 1000)
      setAttemptsUntilLockout(null)
      return
    }
    if (err.status === 400) {
      const limit = readLoginRateLimit(err.body)
      if (limit && typeof limit.attempts_until_lockout === 'number') {
        setAttemptsUntilLockout(limit.attempts_until_lockout)
      }
    }
  }

  if (status === 'loading') {
    return (
      <main className="login-page">
        <p className="status-message" role="status">
          در حال بارگذاری…
        </p>
      </main>
    )
  }

  if (status === 'authenticated') {
    return <Navigate to={redirectTo} replace />
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (isLockedOut || hasNonEnglishInput) {
      return
    }
    setError(null)
    clearSessionExpired()
    setSubmitting(true)
    try {
      await login(username.trim(), password)
      setAttemptsUntilLockout(null)
      setLockoutUntilMs(null)
    } catch (err) {
      if (isServerConnectionFailure(err)) {
        navigate('/server-error', { replace: true, state: { from: location } })
        return
      }
      if (err instanceof ApiError) {
        applyRateLimitFromError(err)
      }
      setError(loginErrorMessage(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <main className="login-page">
      <div className="login-page__toolbar">
        <button
          type="button"
          className="theme-toggle"
          onClick={toggleTheme}
          aria-label={theme === 'dark' ? 'حالت روشن' : 'حالت تیره'}
          title={theme === 'dark' ? 'حالت روشن' : 'حالت تیره'}
        >
          {theme === 'dark' ? (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z"
              />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z"
              />
            </svg>
          )}
        </button>
      </div>
      <div className="login-shell">
        <section className="card login-card" aria-labelledby="login-title">
          <div className="login-brand">
            <AppLogo size="lg" className="login-logo" />
            <h1 id="login-title" className="login-brand__title">
             پنل مدیریت
            </h1>
            <p className="login-brand__subtitle">
             پایش ذرات محیطی
            </p>
          </div>
          <p className="lead">برای دسترسی به داشبورد، وارد حساب خود شوید.</p>
          <form className="login-form" onSubmit={onSubmit} noValidate={false}>
            <div className="field">
              <label htmlFor="username">نام کاربری</label>
              <UsernameInput
                id="username"
                name="username"
                autoComplete="username"
                required
                value={username}
                onChange={setUsername}
                onPersianScript={setUsernamePersianScript}
                disabled={submitting || isLockedOut}
                aria-invalid={error || usernamePersianScript ? true : undefined}
                aria-describedby={usernamePersianScript ? 'username-script-error' : undefined}
              />
              <FieldError
                id="username-script-error"
                message={usernamePersianScript ? NON_ENGLISH_INPUT_MESSAGE : null}
              />
            </div>
            <div className="field">
              <label htmlFor="password">رمز عبور</label>
              <PasswordInput
                id="password"
                name="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onPersianScript={setPasswordPersianScript}
                disabled={submitting || isLockedOut}
                aria-invalid={error || passwordPersianScript ? true : undefined}
                aria-describedby={passwordPersianScript ? 'password-script-error' : undefined}
              />
              <FieldError
                id="password-script-error"
                message={passwordPersianScript ? NON_ENGLISH_INPUT_MESSAGE : null}
              />
            </div>
            {isLockedOut ? (
              <div className="login-lockout" role="alert">
                <p className="login-lockout__lead">
                  به‌دلیل تلاش‌های ناموفق متعدد، ورود موقتاً غیرفعال است. لطفاً تا پایان شمارش معکوس صبر
                  کنید.
                </p>
                <p className="login-lockout__timer" aria-live="polite">
                  <span className="login-lockout__segment">
                    <span className="login-lockout__value">{lockoutCountdown.minutes}</span>
                    <span className="login-lockout__label">دقیقه</span>
                  </span>
                  <span className="login-lockout__separator" aria-hidden="true">
                    :
                  </span>
                  <span className="login-lockout__segment">
                    <span className="login-lockout__value">{lockoutCountdown.seconds}</span>
                    <span className="login-lockout__label">ثانیه</span>
                  </span>
                </p>
              </div>
            ) : null}
            {!isLockedOut && attemptsUntilLockout !== null && attemptsUntilLockout > 0 ? (
              <p className="status-message" role="status">
                پس از {attemptsUntilLockout} تلاش ناموفق دیگر، ورود به‌مدت چند دقیقه مسدود می‌شود.
              </p>
            ) : null}
            {error && !isLockedOut ? (
              <p className="form-error login-form__error" role="alert">
                {error}
              </p>
            ) : sessionExpired && !isLockedOut ? (
              <p className="form-error login-form__error" role="status">
                نشست کاربری شما منقضی شده است. لطفاً دوباره وارد شوید.
              </p>
            ) : null}
            <button
              type="submit"
              className="btn btn-primary login-form__submit"
              disabled={submitting || isLockedOut || hasNonEnglishInput}
            >
              {submitting ? 'در حال ورود…' : isLockedOut ? 'ورود غیرفعال' : 'ورود'}
            </button>
          </form>
        </section>
      </div>
    </main>
  )
}
