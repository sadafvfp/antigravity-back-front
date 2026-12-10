import { useEffect } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'

import { useAuth } from '../auth/AuthContext'
import { useTheme } from '../theme/ThemeContext'

type ServerErrorLocationState = {
  from?: { pathname?: string }
}

export function ServerErrorPage() {
  const { status, bootstrapError, refreshUser } = useAuth()
  const { theme, toggleTheme } = useTheme()
  const navigate = useNavigate()
  const location = useLocation()
  const from =
    (location.state as ServerErrorLocationState | null)?.from?.pathname ?? '/'

  useEffect(() => {
    if (status === 'authenticated') {
      navigate(from, { replace: true })
    }
  }, [status, from, navigate])

  return (
    <main className="server-error-page">
      <div className="server-error-page__toolbar">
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

      <div className="server-error-card card">
        <p className="server-error-card__code" aria-hidden="true">
          ۵۰۰
        </p>
        <h1 className="server-error-card__title">خطا در ارتباط با سرور</h1>
        <p className="server-error-card__lead">
          در حال حاضر امکان اتصال به سرور وجود ندارد. لطفاً چند لحظه بعد دوباره تلاش کنید.
        </p>
        {bootstrapError ? (
          <p className="server-error-card__detail" role="status">
            {bootstrapError}
          </p>
        ) : null}
        <div className="server-error-card__actions">
          <button type="button" className="btn btn-primary" onClick={() => void refreshUser()}>
            تلاش مجدد
          </button>
          <Link to="/login" className="btn btn-ghost">
            بازگشت به ورود
          </Link>
        </div>
      </div>
    </main>
  )
}
