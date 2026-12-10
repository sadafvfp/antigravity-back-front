import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'

import { ApiError } from '../api/client'
import { listDeviceInfo, type DeviceInfoRecord } from '../api/stations'
import { FormNotice } from '../components/FormNotice'
import { IconCsvSheet, IconFolder, IconRefresh } from '../components/csv/CsvIcons'
import { CsvRetentionBanner } from '../components/csv/CsvRetentionBanner'
import { StationFolderCard } from '../components/csv/StationFolderCard'
import {
  csvApiFailureMessage,
  filterStationsForDirectory,
  sortStationsForDirectory,
} from '../utils/csvReports'

export function CsvReportsPage() {
  const [stations, setStations] = useState<DeviceInfoRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')

  useEffect(() => {
    let cancelled = false

    void (async () => {
      try {
        const list = await listDeviceInfo()
        if (cancelled) {
          return
        }
        setStations(sortStationsForDirectory(list))
        setError(null)
      } catch (err) {
        if (cancelled) {
          return
        }
        if (err instanceof ApiError && err.kind === 'unauthorized') {
          return
        }
        setError(csvApiFailureMessage(err, 'بارگذاری فهرست ایستگاه‌ها ناموفق بود.'))
        setStations([])
      } finally {
        if (!cancelled) {
          setLoading(false)
        }
      }
    })()

    return () => {
      cancelled = true
    }
  }, [])

  async function handleRefresh() {
    setRefreshing(true)
    setError(null)
    try {
      const list = await listDeviceInfo({ cache: 'reload' })
      setStations(sortStationsForDirectory(list))
    } catch (err) {
      if (err instanceof ApiError && err.kind === 'unauthorized') {
        return
      }
      setError(csvApiFailureMessage(err, 'بارگذاری فهرست ایستگاه‌ها ناموفق بود.'))
    } finally {
      setRefreshing(false)
    }
  }

  const filteredStations = useMemo(
    () => filterStationsForDirectory(stations, searchQuery),
    [stations, searchQuery],
  )

  const hasSearch = searchQuery.trim().length > 0
  const countLabel = hasSearch
    ? `${filteredStations.length} از ${stations.length} ایستگاه`
    : `${stations.length} ایستگاه`

  return (
    <main className="page">
      <header className="dashboard-header">
        <p className="breadcrumb csv-breadcrumb">
          <Link to="/">داشبورد</Link>
          <span aria-hidden="true">/</span>
          <span>گزارش فایل‌های CSV</span>
        </p>

        <div className="csv-page-heading">
          <div className="csv-page-heading__main">
            <span className="csv-page-heading__badge" aria-hidden="true">
              <IconCsvSheet className="csv-page-heading__icon" />
            </span>
            <h1 className="page-title">گزارش فایل‌های CSV</h1>
          </div>
        </div>
        <p className="lead">
          ایستگاه مورد نظر را انتخاب کنید تا فایل‌های <bdi dir="ltr">CSV</bdi> روزانهٔ آن نمایش
          داده شود.
        </p>
      </header>

      <CsvRetentionBanner />

      {error ? (
        <FormNotice variant="error" message={error} onDismiss={() => setError(null)} />
      ) : null}

      <section aria-labelledby="csv-stations-heading">
        <div className="csv-section-bar">
          <div className="csv-section-bar__title-group">
            <h2 id="csv-stations-heading" className="csv-section-bar__title">
              ایستگاه‌ها
            </h2>
            {!loading ? <span className="csv-count-pill">{countLabel}</span> : null}
          </div>

          <div className="csv-section-bar__controls">
            {stations.length > 0 ? (
              <input
                type="search"
                className="csv-search-input"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="جستجو در نام ایستگاه یا Device ID…"
                aria-label="جستجو در ایستگاه‌ها"
              />
            ) : null}
            <button
              type="button"
              className="btn btn-outline btn-sm csv-btn-with-icon"
              disabled={loading || refreshing}
              onClick={() => void handleRefresh()}
            >
              <IconRefresh className={`csv-btn-icon${refreshing ? ' csv-spin' : ''}`} />
              <span>{refreshing ? 'در حال بروزرسانی…' : 'بروزرسانی'}</span>
            </button>
          </div>
        </div>

        {loading ? (
          <div className="csv-folder-grid" role="status" aria-label="در حال بارگذاری ایستگاه‌ها">
            {[0, 1, 2, 3].map((idx) => (
              <div key={idx} className="card csv-skeleton-card" aria-hidden="true">
                <div className="csv-skeleton-line csv-skeleton-line--icon" />
                <div className="csv-skeleton-line csv-skeleton-line--title" />
                <div className="csv-skeleton-line csv-skeleton-line--meta" />
              </div>
            ))}
          </div>
        ) : stations.length === 0 ? (
          <div className="card csv-empty-card">
            <span className="csv-empty-card__icon-wrap" aria-hidden="true">
              <IconFolder className="csv-empty-card__icon" />
            </span>
            <h3 className="csv-empty-card__title">
              {error ? 'بارگذاری ایستگاه‌ها ناموفق بود' : 'هیچ ایستگاهی یافت نشد'}
            </h3>
            <p className="csv-empty-card__text">
              {error
                ? 'لطفاً اتصال خود را بررسی کرده و دوباره تلاش کنید.'
                : 'در حال حاضر هیچ ایستگاه قابل دسترسی برای حساب کاربری شما ثبت نشده است.'}
            </p>
            <div className="csv-empty-card__actions">
              <button
                type="button"
                className="btn btn-primary btn-inline btn-sm"
                onClick={() => void handleRefresh()}
              >
                تلاش مجدد
              </button>
            </div>
          </div>
        ) : filteredStations.length === 0 ? (
          <div className="card csv-empty-card">
            <span className="csv-empty-card__icon-wrap" aria-hidden="true">
              <IconFolder className="csv-empty-card__icon" />
            </span>
            <h3 className="csv-empty-card__title">ایستگاهی مطابق با جستجو یافت نشد</h3>
            <p className="csv-empty-card__text">
              عبارت جستجو را تغییر دهید یا فیلتر را پاک کنید تا همهٔ ایستگاه‌ها نمایش داده شوند.
            </p>
            <div className="csv-empty-card__actions">
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => setSearchQuery('')}
              >
                پاک کردن جستجو
              </button>
            </div>
          </div>
        ) : (
          <div className="csv-folder-grid">
            {filteredStations.map((station) => (
              <StationFolderCard key={station.device_id} station={station} />
            ))}
          </div>
        )}
      </section>
    </main>
  )
}
