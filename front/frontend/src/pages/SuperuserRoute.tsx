import { Navigate, Outlet } from 'react-router-dom'

import { useAuth } from '../auth/AuthContext'

export function SuperuserRoute() {
  const { user, status } = useAuth()

  if (status === 'loading') {
    return (
      <main className="page-center">
        <p className="status-message" role="status">
          در حال بارگذاری…
        </p>
      </main>
    )
  }

  if (user?.is_superuser !== true) {
    return <Navigate to="/" replace />
  }

  return <Outlet />
}
