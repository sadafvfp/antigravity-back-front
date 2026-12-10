import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'

import { ApiError } from '../api/client'
import {
  downloadStationCsvFile,
  listStationCsvFiles,
  type StationCsvFile,
} from '../api/csvReports'
import { listDeviceInfo, type DeviceInfoRecord } from '../api/stations'
import { FormNotice } from '../components/FormNotice'
import { CsvFileList } from '../components/csv/CsvFileList'
import {
  IconArrowRight,
  IconCsvSheet,
  IconFolder,
  IconRefresh,
} from '../components/csv/CsvIcons'
import { CsvRetentionBanner } from '../components/csv/CsvRetentionBanner'
import {
  csvApiFailureMessage,
  filterCsvFiles,
  safeDecodeRouteParam,
  sortCsvFilesByDate,
  stationSecondaryLabel,
  type CsvSortOrder,
} from '../utils/csvReports'

function CsvStationFilesView({ decodedSlug }: { decodedSlug: string }) {
  const [station, setStation] = useState<DeviceInfoRecord | null>(null)
  const [stationChecking, setStationChecking] = useState(Boolean(decodedSlug))
  const [stationError, setStationError] = useState<string | null>(null)
  const [unauthorizedStation, setUnauthorizedStation] = useState(!decodedSlug)

  const [files, setFiles] = useState<StationCsvFile[]>([])
  const [filesLoading, setFilesLoading] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [filesError, setFilesError] = useState<string | null>(null)
  const [downloadError, setDownloadError] = useState<string | null>(null)
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null)

  const [searchQuery, setSearchQuery] = useState('')
  const [sortOrder, setSortOrder] = useState<CsvSortOrder>('desc')

  // Validate that the requested station exists in the user's authorized station list
  // before requesting any CSV list or download endpoint.
  useEffect(() => {
    if (!decodedSlug) {
      return
    }
    let cancelled = false

    void (async () => {
      let matched: DeviceInfoRecord | undefined
      try {
        const authorizedStations = await listDeviceInfo()
        if (cancelled) {
          return
        }
        matched = authorizedStations.find((item) => item.slug === decodedSlug)
      } catch (err) {
        if (cancelled) {
          return
        }
        if (err instanceof ApiError && err.kind === 'unauthorized') {
          return
        }
        setStationError(csvApiFailureMessage(err, 'بررسی دسترسی و اطلاعات ایستگاه ناموفق بود.'))
        setStationChecking(false)
        return
      }

      if (!matched) {
        setUnauthorizedStation(true)
        setStationChecking(false)
        return
      }

      setStation(matched)
      setStationChecking(false)
      setFilesLoading(true)

      try {
        const response = await listStationCsvFiles(matched.device_id, {
          ordering: 'desc',
        })
        if (cancelled) {
          return
        }
        setFiles(sortCsvFilesByDate(response.files ?? [], 'desc'))
        setFilesError(null)
      } catch (err) {
        if (cancelled) {
          return
        }
        if (err instanceof ApiError && err.kind === 'unauthorized') {
          return
        }
        if (err instanceof ApiError && err.kind === 'forbidden') {
          setUnauthorizedStation(true)
          setFiles([])
          return
        }
        setFilesError(csvApiFailureMessage(err, 'بارگذاری فهرست فایل‌های CSV ناموفق بود.'))
        setFiles([])
      } finally {
        if (!cancelled) {
          setFilesLoading(false)
        }
      }
    })()

    return () => {
      cancelled = true
    }
  }, [decodedSlug])

  const handleRefreshFiles = useCallback(async () => {
    if (!station) {
      return
    }
    setRefreshing(true)
    setFilesError(null)
    try {
      const response = await listStationCsvFiles(station.device_id, {
        ordering: 'desc',
        cache: 'reload',
      })
      setFiles(sortCsvFilesByDate(response.files ?? [], 'desc'))
    } catch (err) {
      if (err instanceof ApiError && err.kind === 'unauthorized') {
        return
      }
      if (err instanceof ApiError && err.kind === 'forbidden') {
        setUnauthorizedStation(true)
        setFiles([])
        return
      }
      setFilesError(csvApiFailureMessage(err, 'بارگذاری فهرست فایل‌های CSV ناموفق بود.'))
    } finally {
      setRefreshing(false)
    }
  }, [station])

  const visibleFiles = useMemo(() => {
    const filtered = filterCsvFiles(files, searchQuery)
    return sortCsvFilesByDate(filtered, sortOrder)
  }, [files, searchQuery, sortOrder])

  const handleDownload = useCallback(
    async (file: StationCsvFile) => {
      if (!station || unauthorizedStation) {
        return
      }
      const key = `${file.date}:${file.filename}`
      setDownloadingKey(key)
      setDownloadError(null)

      try {
        await downloadStationCsvFile(station.device_id, file)
      } catch (err) {
        if (err instanceof ApiError && err.kind === 'unauthorized') {
          return
        }
        setDownloadError(csvApiFailureMessage(err, 'دانلود فایل CSV ناموفق بود.'))
      } finally {
        setDownloadingKey((current) => (current === key ? null : current))
      }
    },
    [station, unauthorizedStation],
  )

  const secondaryInfo = station ? stationSecondaryLabel(station) : null
  const hasSearch = searchQuery.trim().length > 0
  const fileCountLabel = hasSearch
    ? `${visibleFiles.length} از ${files.length} فایل`
    : `${files.length} فایل`

  return (
    <main className="page">
      <header className="dashboard-header">
        <p className="breadcrumb csv-breadcrumb">
          <Link to="/">داشبورد</Link>
          <span aria-hidden="true">/</span>
          <Link to="/csv-reports">گزارش فایل‌های CSV</Link>
          <span aria-hidden="true">/</span>
          <span>
            <bdi>{station?.slug ?? (decodedSlug || 'ایستگاه')}</bdi>
          </span>
        </p>

        <div className="csv-page-heading">
          <div className="csv-page-heading__main">
            <span className="csv-page-heading__badge" aria-hidden="true">
              <IconCsvSheet className="csv-page-heading__icon" />
            </span>
            <h1 className="page-title">گزارش فایل‌های CSV</h1>
          </div>
          <Link to="/csv-reports" className="btn btn-outline btn-sm csv-btn-with-icon">
            <IconArrowRight className="csv-btn-icon" />
            <span>بازگشت به ایستگاه‌ها</span>
          </Link>
        </div>
      </header>

      <CsvRetentionBanner />

      {stationError ? (
        <FormNotice
          variant="error"
          message={stationError}
          onDismiss={() => setStationError(null)}
        />
      ) : null}

      {downloadError ? (
        <FormNotice
          variant="error"
          message={downloadError}
          onDismiss={() => setDownloadError(null)}
        />
      ) : null}

      {stationChecking ? (
        <div
          className="card csv-files-card"
          role="status"
          aria-label="در حال بارگذاری اطلاعات ایستگاه"
        >
          {[0, 1, 2].map((idx) => (
            <div key={idx} className="csv-skeleton-row" aria-hidden="true">
              <div className="csv-skeleton-line csv-skeleton-line--icon" />
              <div className="csv-skeleton-row__body">
                <div className="csv-skeleton-line csv-skeleton-line--title" />
                <div className="csv-skeleton-line csv-skeleton-line--meta" />
              </div>
            </div>
          ))}
        </div>
      ) : unauthorizedStation || !station ? (
        <div className="card csv-empty-card" role="alert">
          <span className="csv-empty-card__icon-wrap" aria-hidden="true">
            <IconFolder className="csv-empty-card__icon" />
          </span>
          <h2 className="csv-empty-card__title">
            {stationError ? 'خطا در بارگذاری ایستگاه' : 'دسترسی به این ایستگاه مجاز نیست'}
          </h2>
          <p className="csv-empty-card__text">
            {stationError
              ? 'ارتباط با سرور برای دریافت اطلاعات ایستگاه ناموفق بود. لطفاً دوباره تلاش کنید.'
              : 'ایستگاه مورد نظر یافت نشد یا حساب کاربری شما مجوز مشاهده و دانلود فایل‌های این ایستگاه را ندارد.'}
          </p>
          <div className="csv-empty-card__actions">
            <Link to="/csv-reports" className="btn btn-primary btn-inline btn-sm">
              بازگشت به فهرست ایستگاه‌ها
            </Link>
          </div>
        </div>
      ) : (
        <>
          <section className="card csv-station-header" aria-label="اطلاعات ایستگاه انتخاب‌شده">
            <div className="csv-station-header__identity">
              <span className="csv-folder-card__icon-wrap" aria-hidden="true">
                <IconFolder className="csv-folder-card__icon" />
              </span>
              <div className="csv-station-header__text">
                <div className="csv-station-header__title-row">
                  <h2 className="csv-station-header__slug">
                    <bdi>{station.slug}</bdi>
                  </h2>
                  <span className="csv-folder-card__device-pill" dir="ltr">
                    Device ID: {station.device_id}
                  </span>
                </div>
                {secondaryInfo ? (
                  <p className="csv-station-header__subtitle">{secondaryInfo}</p>
                ) : null}
              </div>
            </div>

            <div className="csv-station-header__actions">
              <button
                type="button"
                className="btn btn-outline btn-sm csv-btn-with-icon"
                disabled={filesLoading || refreshing}
                onClick={() => void handleRefreshFiles()}
              >
                <IconRefresh className={`csv-btn-icon${refreshing ? ' csv-spin' : ''}`} />
                <span>{refreshing ? 'در حال بروزرسانی…' : 'بروزرسانی'}</span>
              </button>
            </div>
          </section>

          {filesError ? (
            <FormNotice
              variant="error"
              message={filesError}
              onDismiss={() => setFilesError(null)}
            />
          ) : null}

          <section aria-labelledby="csv-files-section-heading">
            <div className="csv-section-bar">
              <div className="csv-section-bar__title-group">
                <h3 id="csv-files-section-heading" className="csv-section-bar__title">
                  فایل‌های <bdi dir="ltr">CSV</bdi> ایستگاه
                </h3>
                {!filesLoading ? <span className="csv-count-pill">{fileCountLabel}</span> : null}
              </div>

              {files.length > 0 ? (
                <div className="csv-section-bar__controls">
                  <input
                    type="search"
                    className="csv-search-input"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="جستجو بر اساس نام فایل یا تاریخ…"
                    aria-label="جستجو در فایل‌های CSV"
                  />
                  <select
                    className="csv-sort-select"
                    value={sortOrder}
                    onChange={(e) => setSortOrder(e.target.value as CsvSortOrder)}
                    aria-label="مرتب‌سازی فایل‌ها"
                  >
                    <option value="desc">جدیدترین به قدیمی‌ترین</option>
                    <option value="asc">قدیمی‌ترین به جدیدترین</option>
                  </select>
                </div>
              ) : null}
            </div>

            {filesLoading ? (
              <div className="card csv-files-card" role="status" aria-label="در حال بارگذاری فایل‌ها">
                {[0, 1, 2, 3].map((idx) => (
                  <div key={idx} className="csv-skeleton-row" aria-hidden="true">
                    <div className="csv-skeleton-line csv-skeleton-line--icon" />
                    <div className="csv-skeleton-row__body">
                      <div className="csv-skeleton-line csv-skeleton-line--title" />
                      <div className="csv-skeleton-line csv-skeleton-line--meta" />
                    </div>
                  </div>
                ))}
              </div>
            ) : files.length === 0 ? (
              <div className="card csv-empty-card">
                <span className="csv-empty-card__icon-wrap" aria-hidden="true">
                  <IconCsvSheet className="csv-empty-card__icon" />
                </span>
                <h4 className="csv-empty-card__title">
                  {filesError
                    ? 'بارگذاری فایل‌های ایستگاه ناموفق بود'
                    : 'هیچ فایل CSV برای این ایستگاه موجود نیست'}
                </h4>
                <p className="csv-empty-card__text">
                  {filesError
                    ? 'لطفاً اتصال خود را بررسی کرده و دوباره تلاش کنید.'
                    : 'پس از تولید فایل‌های روزانه برای این ایستگاه، فهرست فایل‌ها در این بخش نمایش داده خواهد شد.'}
                </p>
                <div className="csv-empty-card__actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-inline btn-sm"
                    onClick={() => void handleRefreshFiles()}
                  >
                    تلاش مجدد
                  </button>
                  <Link to="/csv-reports" className="btn btn-outline btn-sm">
                    بازگشت به ایستگاه‌ها
                  </Link>
                </div>
              </div>
            ) : visibleFiles.length === 0 ? (
              <div className="card csv-empty-card">
                <span className="csv-empty-card__icon-wrap" aria-hidden="true">
                  <IconCsvSheet className="csv-empty-card__icon" />
                </span>
                <h4 className="csv-empty-card__title">فایلی مطابق با جستجو یافت نشد</h4>
                <p className="csv-empty-card__text">
                  عبارت جستجو را تغییر دهید یا فیلتر را پاک کنید تا همهٔ فایل‌های ایستگاه نمایش داده
                  شوند.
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
              <div className="card csv-files-card">
                <CsvFileList
                  files={visibleFiles}
                  downloadingKey={downloadingKey}
                  onDownload={(file) => void handleDownload(file)}
                />
              </div>
            )}
          </section>
        </>
      )}
    </main>
  )
}

export function CsvStationFilesPage() {
  const { slug: slugParam } = useParams<{ slug: string }>()
  const decodedSlug = useMemo(() => safeDecodeRouteParam(slugParam), [slugParam])
  return <CsvStationFilesView key={decodedSlug} decodedSlug={decodedSlug} />
}
