import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'

import { AuthProvider } from './auth/AuthContext'
import { ThemeProvider } from './theme/ThemeContext'
import { AppFooter } from './components/AppFooter'
import { Navbar } from './components/Navbar'
import { ProtectedRoute } from './components/ProtectedRoute'
import { CsvReportsPage } from './pages/CsvReportsPage'
import { CsvStationFilesPage } from './pages/CsvStationFilesPage'
import { DashboardPage } from './pages/DashboardPage'
import { LoginPage } from './pages/LoginPage'
import { ProfilePage } from './pages/ProfilePage'
import { StationChartsPage } from './pages/StationChartsPage'
import { StationHistoryPage } from './pages/StationHistoryPage'
import { StationManagementPage } from './pages/StationManagementPage'
import { StationMonitoringPage } from './pages/StationMonitoringPage'
import { StationsHubPage } from './pages/StationsHubPage'
import { UserManagementPage } from './pages/UserManagementPage'
import { ServerErrorPage } from './pages/ServerErrorPage'
import { SuperuserRoute } from './pages/SuperuserRoute'

function AppShell() {
  return (
    <div className="app-shell">
      <Navbar />
      <div className="app-shell__body">
        <Routes>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/stations" element={<StationsHubPage />} />
        <Route path="/stations/monitoring" element={<StationMonitoringPage />} />
        <Route path="/stations/reports" element={<StationHistoryPage />} />
        <Route path="/stations/charts" element={<StationChartsPage />} />
        <Route path="/csv-reports" element={<CsvReportsPage />} />
        <Route path="/csv-reports/:slug" element={<CsvStationFilesPage />} />
        <Route element={<SuperuserRoute />}>
          <Route path="/users" element={<UserManagementPage />} />
          <Route path="/stations/admin" element={<StationManagementPage />} />
        </Route>
        <Route path="/stations/:slug/history" element={<StationHistoryPage />} />
        <Route path="/stations/:slug/chart" element={<StationChartsPage />} />
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </div>
      <AppFooter />
    </div>
  )
}

export default function App() {
  return (
    <ThemeProvider>
      <BrowserRouter>
        <AuthProvider>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/server-error" element={<ServerErrorPage />} />
            <Route element={<ProtectedRoute />}>
              <Route path="/*" element={<AppShell />} />
            </Route>
          </Routes>
        </AuthProvider>
      </BrowserRouter>
    </ThemeProvider>
  )
}
