import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'

import {
  fetchAllAirLatest,
  type AirLatestRow,
  type HistoryDataStatus,
} from '../api/stations'
import { ApiError } from '../api/client'
import { nonFieldErrors } from '../api/validation'
import { AqiLegend } from '../components/AqiLegend'
import { ParameterRangesLegend } from '../components/ParameterRangesLegend'
import { AqiStatusCell, ConnectionBadge } from '../components/station/LatestAirCells'
import { FormNotice } from '../components/FormNotice'
import { DEFAULT_PAGE_SIZE, TablePagination } from '../components/TablePagination'
import { SuspiciousSensorParams } from '../components/station/SuspiciousSensorParams'
import {
  connectionStatus,
  searchAirLatestRows,
  sortAirLatestRows,
} from '../utils/airLatestRows'

type AppliedToolbar = {
  search: string
  ordering: string
}

const DEFAULT_TOOLBAR: AppliedToolbar = {
  search: '',
  ordering: 'station_name',
}

const DATA_STATUS_HEALTHY = 0 as HistoryDataStatus
const DATA_STATUS_SUSPICIOUS = 2 as HistoryDataStatus

function LatestDataStatusTabs({
  value,
  onChange,
}: {
  value: HistoryDataStatus
  onChange: (status: HistoryDataStatus) => void
}) {
  return (
    <div className="filter-field history-data-status-field monitor-data-status-tabs">
      <span id="monitor-data-status-label" className="field-label">
        نوع داده
      </span>
      <div
        className="history-data-status-choice monitor-data-status-choice"
        role="tablist"
        aria-labelledby="monitor-data-status-label"
      >
        <button
          type="button"
          role="tab"
          aria-selected={value === DATA_STATUS_HEALTHY}
          className={`history-data-status-choice__option history-data-status-choice__option--healthy${
            value === DATA_STATUS_HEALTHY
              ? ' history-data-status-choice__option--selected monitor-data-status-choice__tab--active'
              : ''
          }`}
          onClick={() => onChange(DATA_STATUS_HEALTHY)}
        >
          <span className="history-data-status-choice__dot" aria-hidden="true" />
          <span>داده سالم</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={value === DATA_STATUS_SUSPICIOUS}
          className={`history-data-status-choice__option history-data-status-choice__option--suspicious${
            value === DATA_STATUS_SUSPICIOUS
              ? ' history-data-status-choice__option--selected monitor-data-status-choice__tab--active'
              : ''
          }`}
          onClick={() => onChange(DATA_STATUS_SUSPICIOUS)}
        >
          <span className="history-data-status-choice__dot" aria-hidden="true" />
          <span>داده مشکوک</span>
        </button>
      </div>
    </div>
  )
}

const ORDERING_OPTIONS: { value: string; label: string }[] = [
  { value: 'station_name', label: 'نام ایستگاه (صعودی)' },
  { value: '-station_name', label: 'نام ایستگاه (نزولی)' },
  { value: 'city', label: 'شهر (صعودی)' },
  { value: '-city', label: 'شهر (نزولی)' },
  { value: 'province', label: 'استان (صعودی)' },
  { value: '-province', label: 'استان (نزولی)' },
  { value: '-created_datetime', label: 'آخرین داده (جدید به قدیم)' },
  { value: 'created_datetime', label: 'آخرین داده (قدیم به جدید)' },
]

function apiFailureMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    if (error.kind === 'network' || error.kind === 'csrf' || error.kind === 'forbidden') {
      return error.message
    }
    const general = nonFieldErrors(error.body)
    if (general.length > 0) {
      return general.join(' ')
    }
  }
  return fallback
}

function formatNum(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) {
    return '—'
  }
  return String(value)
}

export function StationMonitoringPage() {
  const [allRows, setAllRows] = useState<AirLatestRow[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [listError, setListError] = useState<string | null>(null)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE)
  const [appliedToolbar, setAppliedToolbar] = useState<AppliedToolbar>(DEFAULT_TOOLBAR)
  const [draftToolbar, setDraftToolbar] = useState<AppliedToolbar>(DEFAULT_TOOLBAR)
  const [dataStatus, setDataStatus] = useState<HistoryDataStatus>(DATA_STATUS_HEALTHY)

  const loadLatest = useCallback(
    async (options: { refresh?: boolean } = {}) => {
      const isRefresh = options.refresh === true
      if (isRefresh) {
        setRefreshing(true)
      } else {
        setLoading(true)
      }
      setListError(null)
      try {
        const latest = await fetchAllAirLatest(0, dataStatus, {
          cache: isRefresh ? 'reload' : 'default',
        })
        setAllRows(latest)
      } catch (error) {
        setListError(apiFailureMessage(error, 'بارگذاری دادهٔ لحظه‌ای ناموفق بود.'))
        if (!isRefresh) {
          setAllRows([])
        }
      } finally {
        if (isRefresh) {
          setRefreshing(false)
        } else {
          setLoading(false)
        }
      }
    },
    [dataStatus],
  )

  useEffect(() => {
    void loadLatest()
  }, [loadLatest])

  function onDataStatusChange(status: HistoryDataStatus) {
    if (status === dataStatus) {
      return
    }
    setDataStatus(status)
    setPage(1)
  }

  const processedRows = useMemo(() => {
    const searched = searchAirLatestRows(allRows, appliedToolbar.search)
    return sortAirLatestRows(searched, appliedToolbar.ordering)
  }, [allRows, appliedToolbar])

  const totalCount = processedRows.length
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize))
  const safePage = Math.min(page, totalPages)
  const pageRows = processedRows.slice((safePage - 1) * pageSize, safePage * pageSize)
  const showSuspiciousParams = dataStatus === DATA_STATUS_SUSPICIOUS

  useEffect(() => {
    if (page !== safePage) {
      setPage(safePage)
    }
  }, [page, safePage])

  function applyToolbar() {
    setPage(1)
    setAppliedToolbar({ ...draftToolbar })
  }

  function resetToolbar() {
    setDraftToolbar(DEFAULT_TOOLBAR)
    setAppliedToolbar(DEFAULT_TOOLBAR)
    setDataStatus(DATA_STATUS_HEALTHY)
    setPage(1)
  }

  return (
    <main className="page page--wide page--monitor">
      <header className="dashboard-header">
        <p className="breadcrumb">
          <Link to="/">داشبورد</Link>
          <span aria-hidden="true"> / </span>
          <Link to="/stations">مدیریت و پایش ایستگاه‌ها</Link>
          <span aria-hidden="true"> / </span>
          <span>پایش لحظه‌ای</span>
        </p>
        <h1 className="page-title">پایش لحظه‌ای</h1>
        <p className="lead">آخرین دادهٔ ثبت‌شده از ایستگاه‌های فعال (بازهٔ سه‌دقیقه‌ای).</p>
      </header>

      <AqiLegend />
      <ParameterRangesLegend />

      <section className="card monitor-filters" aria-label="فیلترها">
        <div className="monitor-filters__row" role="search">
          <LatestDataStatusTabs value={dataStatus} onChange={onDataStatusChange} />
          <div className="filter-field filter-field--grow monitor-filters__search">
            <label htmlFor="monitor-search">جستجو</label>
            <input
              id="monitor-search"
              type="search"
              placeholder="نام ایستگاه، شهر یا استان"
              value={draftToolbar.search}
              onChange={(e) => setDraftToolbar((t) => ({ ...t, search: e.target.value }))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  applyToolbar()
                }
              }}
            />
          </div>
          <div className="filter-field monitor-filters__compact">
            <label htmlFor="monitor-ordering">مرتب‌سازی</label>
            <select
              id="monitor-ordering"
              value={draftToolbar.ordering}
              onChange={(e) => setDraftToolbar((t) => ({ ...t, ordering: e.target.value }))}
            >
              {ORDERING_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div className="monitor-filters__actions">
            <button type="button" className="btn btn-primary btn-sm" onClick={applyToolbar}>
              اعمال
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={resetToolbar}>
              پاک کردن
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={refreshing}
              onClick={() => void loadLatest({ refresh: true })}
            >
              {refreshing ? 'در حال بروزرسانی…' : 'بروزرسانی'}
            </button>
          </div>
        </div>
      </section>

      {listError ? (
        <FormNotice variant="error" message={listError} onDismiss={() => setListError(null)} />
      ) : null}
      <div className="table-card card">
        {!loading ? (
          <div className="table-card__pagination-wrap">
            <TablePagination
              idPrefix="monitor"
              ariaLabel="صفحه‌بندی پایش لحظه‌ای"
              page={page}
              totalPages={totalPages}
              totalCount={totalCount}
              pageSize={pageSize}
              recordLabel="ایستگاه"
              disabled={refreshing}
              onPageChange={setPage}
              onPageSizeChange={(size) => {
                setPageSize(size)
                setPage(1)
              }}
            />
          </div>
        ) : null}
        {loading ? (
          <p className="status-message table-status" role="status">
            در حال بارگذاری…
          </p>
        ) : pageRows.length === 0 ? (
          <p className="table-empty" role="status">
            ایستگاهی یافت نشد.
          </p>
        ) : (
          <div className="table-scroll">
            <table className="data-table data-table--monitor">
              <thead>
                <tr>
                  <th scope="col">شناسه دستگاه</th>
                  <th scope="col">نام ایستگاه</th>
                  <th scope="col">استان</th>
                  <th scope="col">شهر</th>
                  <th scope="col">آخرین داده</th>
                  <th scope="col">AQI</th>
                  <th scope="col">وضعیت کیفیت هوا</th>
                  <th scope="col">وضعیت اتصال</th>
                  <th scope="col">PM2.5 (ppb)</th>
                  <th scope="col">PM10 (ppb)</th>
                  <th scope="col">دما (°C)</th>
                  <th scope="col">رطوبت (%)</th>
                  <th scope="col">دبی (lpm)</th>
                  {showSuspiciousParams ? <th scope="col">ارور</th> : null}
                </tr>
              </thead>
              <tbody>
                {pageRows.map((row) => (
                  <tr key={row.device.slug}>
                    <td dir="ltr">{formatNum(row.device.device_id)}</td>
                    <td>{row.device.station_name ?? '—'}</td>
                    <td>{row.device.province ?? '—'}</td>
                    <td>{row.device.city ?? '—'}</td>
                    <td>
                      <span className="cell-datetime" dir="ltr">
                        {row.created_datetime || '—'}
                      </span>
                    </td>
                    <td dir="ltr">{formatNum(row.data.aqi)}</td>
                    <td>
                      <AqiStatusCell aqi={row.data.aqi} />
                    </td>
                    <td>
                      <ConnectionBadge status={connectionStatus(row.created_datetime)} />
                    </td>
                    <td dir="ltr">{formatNum(row.data.pm25)}</td>
                    <td dir="ltr">{formatNum(row.data.pm10)}</td>
                    <td dir="ltr">{formatNum(row.data.temperature)}</td>
                    <td dir="ltr">{formatNum(row.data.humidity)}</td>
                    <td dir="ltr">{formatNum(row.data.flow)}</td>
                    {showSuspiciousParams ? (
                      <td>
                        <SuspiciousSensorParams label={row.data.error_code_label} />
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

    </main>
  )
}
