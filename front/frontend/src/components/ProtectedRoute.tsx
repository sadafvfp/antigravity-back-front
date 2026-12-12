import { Navigate, Outlet, useLocation } from 'react-router-dom'

import { useAuth } from '../auth/AuthContext'

export function ProtectedRoute() {
  const { status, bootstrapError, bootstrapFailure, refreshUser } = useAuth()
  const location = useLocation()

  if (status === 'loading' && bootstrapFailure === 'server') {
    return <Navigate to="/server-error" replace state={{ from: location }} />
  }

  if (status === 'loading') {
    return (
      <main className="page-center">
        {bootstrapError ? (
          <div className="card login-card">
            <p className="form-error" role="alert">
              {bootstrapError}
            </p>
            <button type="button" className="btn btn-primary" onClick={() => void refreshUser()}>
              تلاش مجدد
            </button>
          </div>
        ) : (
          <p className="status-message" role="status">
            در حال بارگذاری…
          </p>
        )}
      </main>
    )
  }

  if (status === 'unauthenticated') {
    return <Navigate to="/login" replace state={{ from: location }} />
  }

  return <Outlet />
}
