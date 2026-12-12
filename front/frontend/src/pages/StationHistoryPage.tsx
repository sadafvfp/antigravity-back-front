import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'

import {
  downloadStationHistoryExcel,
  fetchStationHistory,
  listDeviceInfo,
  type DeviceInfoRecord,
  type DailySensorKind,
  type HistoryDataStatus,
  type HistoryGranularity,
  type HistoryRow,
} from '../api/stations'
import { ApiError } from '../api/client'
import { nonFieldErrors } from '../api/validation'
import { AqiLegend } from '../components/AqiLegend'
import { ParameterRangesLegend } from '../components/ParameterRangesLegend'
import { FormNotice } from '../components/FormNotice'
import { PersianDateTimePicker } from '../components/PersianDateTimePicker'
import { HistoryColumnSelector } from '../components/station/HistoryColumnSelector'
import { OspmBulkDeleteDialog } from '../components/station/OspmBulkDeleteDialog'
import { OspmRecordDeleteButton } from '../components/station/OspmRecordDeleteButton'
import { useAuth } from '../auth/AuthContext'
import { HISTORY_DEFAULT_PAGE_SIZE, TablePagination } from '../components/TablePagination'
import { aqiCategoryForValue } from '../utils/aqi'
import { historyColumnShowsParameterRanges } from '../utils/parameterRanges'
import {
  buildHistoryExportFieldsFromKeys,
  buildHistoryTableColumnsFromKeys,
  columnLabel,
  defaultSelectedHistoryColumnKeys,
  HISTORY_AQI_COLUMN_KEYS,
  HISTORY_DATETIME_COLUMN,
  HISTORY_ERROR_CODE_COLUMN,
  type HistoryColumnCategoryOptions,
  isAqiNumericColumn,
  pruneSelectedHistoryColumnKeys,
} from '../utils/historyColumns'
import { historyRowDeleteDatetime, historyRowIsStored } from '../utils/historyStoredRow'
import { formatPersianDateTime, parsePersianDateTime } from '../utils/jalaali'
import { historyTableScrollClassName } from '../utils/tableScroll'
import {
  defaultHistoryRange,
  formatApiDateTime,
  GRANULARITY_OPTIONS,
  snapDateForGranularity,
  validateHistoryRange,
  type HistoryGranularity as Granularity,
} from '../utils/historyDatetime'

const HISTORY_DATA_STATUS_HEALTHY = 0 as HistoryDataStatus
const HISTORY_DATA_STATUS_SUSPICIOUS = 2 as HistoryDataStatus

type AppliedFilters = {
  slug: string
  granularity: Granularity
  dailySensor: DailySensorKind
  start: Date
  end: Date
  ordering: '-created_datetime' | 'created_datetime'
  dataStatus: HistoryDataStatus
  /** Incremented on every explicit "اعمال فیلترها" click so re-applying reloads fresh DB data. */
  applyNonce: number
}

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

function stationLabel(record: DeviceInfoRecord): string {
  const name = record.station_name?.trim() || record.slug
  const place = [record.province, record.city].filter(Boolean).join('، ')
  return place ? `${name} (${place})` : name
}

function sortStations(records: DeviceInfoRecord[]): DeviceInfoRecord[] {
  return [...records].sort((a, b) => {
    const na = (a.station_name ?? a.slug).localeCompare(b.station_name ?? b.slug, 'fa')
    if (na !== 0) {
      return na
    }
    return a.slug.localeCompare(b.slug, 'fa')
  })
}

function formatCellValue(value: string | number | null | undefined): string {
  if (value == null || value === '') {
    return '—'
  }
  return String(value)
}

function rowDatetimeDisplay(row: HistoryRow): string {
  const persian = row.persian_datetime
  if (persian != null && persian !== '') {
    return String(persian)
  }
  const raw = row.created_datetime
  if (raw == null || raw === '') {
    return '—'
  }
  if (typeof raw === 'string') {
    const fromPersian = parsePersianDateTime(raw)
    if (fromPersian) {
      return formatPersianDateTime(fromPersian)
    }
    const iso = new Date(raw)
    if (!Number.isNaN(iso.getTime())) {
      return formatPersianDateTime(iso)
    }
  }
  return String(raw)
}

function AqiNumberCell({
  value,
  grayBadgeWhenEmpty,
}: {
  value: number | null | undefined
  /** Total AQI only: gray pill behind missing/invalid values. */
  grayBadgeWhenEmpty?: boolean
}) {
  const num =
    value == null
      ? null
      : typeof value === 'number'
        ? value
        : Number(value)
  const resolved = num != null && Number.isNaN(num) ? null : num
  const category = aqiCategoryForValue(resolved)
  if (category == null) {
    if (grayBadgeWhenEmpty) {
      return (
        <span className="history-aqi-cell history-aqi-cell--empty" dir="ltr">
          {formatCellValue(resolved)}
        </span>
      )
    }
    return <span dir="ltr">{formatCellValue(resolved)}</span>
  }
  return (
    <span
      className="history-aqi-cell"
      dir="ltr"
      style={{ background: category.bg, color: category.text }}
    >
      {formatCellValue(value)}
    </span>
  )
}

function historyPagePath(slug: string, reportsHub: boolean): string {
  if (reportsHub) {
    return '/stations/reports'
  }
  return `/stations/${encodeURIComponent(slug)}/history`
}

function HistoryDataStatusFilter({
  value,
  onChange,
}: {
  value: HistoryDataStatus
  onChange: (status: HistoryDataStatus) => void
}) {
  return (
    <div className="filter-field history-data-status-field">
      <span id="hist-data-status-label" className="field-label">
        وضعیت داده
      </span>
      <div
        className="history-data-status-choice"
        role="radiogroup"
        aria-labelledby="hist-data-status-label"
      >
        <button
          type="button"
          role="radio"
          aria-checked={value === HISTORY_DATA_STATUS_HEALTHY}
          className={`history-data-status-choice__option history-data-status-choice__option--healthy${
            value === HISTORY_DATA_STATUS_HEALTHY
              ? ' history-data-status-choice__option--selected'
              : ''
          }`}
          onClick={() => onChange(HISTORY_DATA_STATUS_HEALTHY)}
        >
          <span className="history-data-status-choice__dot" aria-hidden="true" />
          <span>داده سالم</span>
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={value === HISTORY_DATA_STATUS_SUSPICIOUS}
          className={`history-data-status-choice__option history-data-status-choice__option--suspicious${
            value === HISTORY_DATA_STATUS_SUSPICIOUS
              ? ' history-data-status-choice__option--selected'
              : ''
          }`}
          onClick={() => onChange(HISTORY_DATA_STATUS_SUSPICIOUS)}
        >
          <span className="history-data-status-choice__dot" aria-hidden="true" />
          <span>داده مشکوک</span>
        </button>
      </div>
    </div>
  )
}

export function StationHistoryPage() {
  const { user, status: authStatus } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const reportsHub = location.pathname === '/stations/reports'
  const { slug: slugParam } = useParams<{ slug: string }>()
  const routeSlug = reportsHub ? '' : slugParam ? decodeURIComponent(slugParam) : ''
  const defaultRouteSlugRef = useRef(routeSlug)

  const [stations, setStations] = useState<DeviceInfoRecord[]>([])
  const [stationsLoading, setStationsLoading] = useState(true)
  const [stationsError, setStationsError] = useState<string | null>(null)

  const initialRange = defaultHistoryRange('three_minute')

  const [draftSlug, setDraftSlug] = useState(routeSlug)
  const [draftGranularity, setDraftGranularity] = useState<Granularity>('three_minute')
  const [draftDailySensor, setDraftDailySensor] = useState<DailySensorKind>('particles')
  const [draftStart, setDraftStart] = useState(initialRange.start)
  const [draftEnd, setDraftEnd] = useState(initialRange.end)
  const [draftOrdering, setDraftOrdering] = useState<'-created_datetime' | 'created_datetime'>(
    '-created_datetime',
  )
  const [draftDataStatus, setDraftDataStatus] = useState<HistoryDataStatus>(
    HISTORY_DATA_STATUS_HEALTHY,
  )
  const [visibleColumnKeys, setVisibleColumnKeys] = useState<string[]>(() =>
    defaultSelectedHistoryColumnKeys('three_minute'),
  )

  const [applied, setApplied] = useState<AppliedFilters | null>(null)
  const forceReloadNextRef = useRef(false)
  const [rows, setRows] = useState<HistoryRow[]>([])
  const [totalCount, setTotalCount] = useState(0)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(HISTORY_DEFAULT_PAGE_SIZE)
  const [loading, setLoading] = useState(false)
  const [listError, setListError] = useState<string | null>(null)
  const [validationError, setValidationError] = useState<string | null>(null)
  const [exportBusy, setExportBusy] = useState(false)
  const [filtersOpen, setFiltersOpen] = useState(true)
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false)
  const [actionNotice, setActionNotice] = useState<{ variant: 'success' | 'error'; message: string } | null>(
    null,
  )

  useEffect(() => {
    void (async () => {
      setStationsLoading(true)
      setStationsError(null)
      try {
        const list = sortStations(await listDeviceInfo())
        setStations(list)
      } catch (error) {
        setStationsError(apiFailureMessage(error, 'بارگذاری فهرست ایستگاه‌ها ناموفق بود.'))
        setStations([])
      } finally {
        setStationsLoading(false)
      }
    })()
  }, [])

  useEffect(() => {
    if (!routeSlug) {
      return
    }
    setDraftSlug(routeSlug)
  }, [routeSlug])

  const draftColumnOptions = useMemo((): HistoryColumnCategoryOptions => {
    return {
      suspiciousThreeMinute:
        draftGranularity === 'three_minute' &&
        draftDataStatus === HISTORY_DATA_STATUS_SUSPICIOUS,
    }
  }, [draftGranularity, draftDataStatus])

  const appliedColumnOptions = useMemo((): HistoryColumnCategoryOptions => {
    if (!applied) {
      return {}
    }
    return {
      suspiciousThreeMinute:
        applied.granularity === 'three_minute' &&
        applied.dataStatus === HISTORY_DATA_STATUS_SUSPICIOUS,
    }
  }, [applied])

  useEffect(() => {
    setVisibleColumnKeys(defaultSelectedHistoryColumnKeys(draftGranularity, draftDailySensor))
  }, [draftGranularity, draftDailySensor])

  useEffect(() => {
    if (draftColumnOptions.suspiciousThreeMinute) {
      return
    }
    setVisibleColumnKeys((keys) => keys.filter((key) => key !== HISTORY_ERROR_CODE_COLUMN))
  }, [draftColumnOptions.suspiciousThreeMinute])

  const stationTitle = useMemo(() => {
    const slug = applied?.slug ?? draftSlug
    const match = stations.find((s) => s.slug === slug)
    if (match) {
      return match.station_name?.trim() || match.slug
    }
    return slug || '—'
  }, [applied?.slug, draftSlug, stations])

  const selectedDevice = useMemo(() => {
    const slug = applied?.slug ?? draftSlug
    return stations.find((s) => s.slug === slug)
  }, [applied?.slug, draftSlug, stations])

  const isSuperuser = authStatus === 'authenticated' && user?.is_superuser === true

  const tableColumns = useMemo(() => {
    if (!applied) {
      return [HISTORY_DATETIME_COLUMN]
    }
    const keys = pruneSelectedHistoryColumnKeys(
      visibleColumnKeys,
      applied.granularity,
      applied.dailySensor,
      [],
      appliedColumnOptions,
    )
    return buildHistoryTableColumnsFromKeys(
      applied.granularity,
      applied.dailySensor,
      keys,
      appliedColumnOptions,
    )
  }, [applied, visibleColumnKeys, appliedColumnOptions])

  const showRowDelete =
    isSuperuser && applied?.granularity === 'three_minute'

  const showAqiLegend = useMemo(
    () => tableColumns.some((col) => (HISTORY_AQI_COLUMN_KEYS as readonly string[]).includes(col)),
    [tableColumns],
  )

  const showParameterRangesLegend = useMemo(
    () => tableColumns.some((col) => historyColumnShowsParameterRanges(col)),
    [tableColumns],
  )

  const loadHistory = useCallback(
    async (options: { refresh?: boolean } = {}) => {
      if (!applied) {
        return
      }
      const shouldReload = options.refresh === true || forceReloadNextRef.current
      forceReloadNextRef.current = false
      setLoading(true)
      setListError(null)
      try {
        const data = await fetchStationHistory(
          {
            slug: applied.slug,
            granularity: applied.granularity as HistoryGranularity,
            dailySensor: applied.granularity === 'daily' ? applied.dailySensor : undefined,
            start_date: formatApiDateTime(applied.start),
            end_date: formatApiDateTime(applied.end),
            ordering: applied.ordering,
            page,
            page_size: pageSize,
            ...(applied.granularity === 'three_minute'
              ? { status: applied.dataStatus }
              : {}),
          },
          { cache: shouldReload ? 'reload' : 'default' },
        )
        setRows(data.results)
        setTotalCount(data.count)
      } catch (error) {
        setListError(apiFailureMessage(error, 'بارگذاری تاریخچه ناموفق بود.'))
        setRows([])
        setTotalCount(0)
      } finally {
        setLoading(false)
      }
    },
    [applied, page, pageSize],
  )

  useEffect(() => {
    void loadHistory()
  }, [loadHistory])

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize))
  const showPagination = Boolean(applied && totalCount > 0)
  const isInitialTableLoad = loading && rows.length === 0
  const isTableRefreshing = loading && rows.length > 0

  function onGranularityChange(value: Granularity) {
    setDraftGranularity(value)
    if (value !== 'daily') {
      setDraftDailySensor('particles')
    }
    if (value !== 'three_minute') {
      setDraftDataStatus(HISTORY_DATA_STATUS_HEALTHY)
    }
    const range = defaultHistoryRange(value, draftDailySensor)
    setDraftStart(range.start)
    setDraftEnd(range.end)
  }

  function onDailySensorChange(value: DailySensorKind) {
    setDraftDailySensor(value)
    if (draftGranularity === 'daily') {
      setDraftStart((current) => snapDateForGranularity(current, 'daily', value))
      setDraftEnd((current) => snapDateForGranularity(current, 'daily', value))
    }
  }

  function onDataStatusChange(status: HistoryDataStatus) {
    setDraftDataStatus(status)
  }

  const filtersMatchApplied = useMemo(() => {
    if (!applied) {
      return false
    }
    if (draftSlug !== applied.slug) {
      return false
    }
    if (draftGranularity !== applied.granularity) {
      return false
    }
    const draftSensor = draftGranularity === 'daily' ? draftDailySensor : 'particles'
    if (applied.granularity === 'daily' && draftSensor !== applied.dailySensor) {
      return false
    }
    if (draftOrdering !== applied.ordering) {
      return false
    }
    if (draftGranularity === 'three_minute' && draftDataStatus !== applied.dataStatus) {
      return false
    }
    const snappedStart = snapDateForGranularity(draftStart, draftGranularity, draftDailySensor)
    const snappedEnd = snapDateForGranularity(draftEnd, draftGranularity, draftDailySensor)
    if (
      snappedStart.getTime() !== applied.start.getTime() ||
      snappedEnd.getTime() !== applied.end.getTime()
    ) {
      return false
    }
    return true
  }, [
    applied,
    draftSlug,
    draftGranularity,
    draftDailySensor,
    draftOrdering,
    draftDataStatus,
    draftStart,
    draftEnd,
  ])

  const excelExportEnabled = Boolean(applied && filtersMatchApplied && !exportBusy)

  function applyFilters() {
    setValidationError(null)
    if (!draftSlug) {
      setValidationError('لطفاً یک ایستگاه انتخاب کنید.')
      return
    }
    const keysForDraft = pruneSelectedHistoryColumnKeys(
      visibleColumnKeys,
      draftGranularity,
      draftGranularity === 'daily' ? draftDailySensor : 'particles',
      [],
      draftColumnOptions,
    )
    if (keysForDraft.length === 0) {
      setValidationError('حداقل یک ستون در «تنظیم ستون‌های جدول» را فعال کنید.')
      return
    }
    const start = snapDateForGranularity(draftStart, draftGranularity, draftDailySensor)
    const end = snapDateForGranularity(draftEnd, draftGranularity, draftDailySensor)
    const rangeError = validateHistoryRange(start, end, draftGranularity)
    if (rangeError) {
      setValidationError(rangeError)
      return
    }
    setPage(1)
    // First apply uses smart cache (old complete data hits cache; null/live data always hits DB).
    // Re-clicking "اعمال فیلترها" with identical filters forces a fresh DB reload.
    forceReloadNextRef.current = filtersMatchApplied
    setApplied((prev) => ({
      slug: draftSlug,
      granularity: draftGranularity,
      dailySensor: draftGranularity === 'daily' ? draftDailySensor : 'particles',
      start,
      end,
      ordering: draftOrdering,
      dataStatus:
        draftGranularity === 'three_minute' ? draftDataStatus : HISTORY_DATA_STATUS_HEALTHY,
      applyNonce: (prev?.applyNonce ?? 0) + 1,
    }))
    const targetPath = historyPagePath(draftSlug, reportsHub)
    if (location.pathname !== targetPath) {
      navigate(targetPath, { replace: true })
    }
  }

  function clearFilters() {
    const slug = defaultRouteSlugRef.current
    setDraftGranularity('three_minute')
    setDraftDailySensor('particles')
    const range = defaultHistoryRange('three_minute')
    setDraftStart(range.start)
    setDraftEnd(range.end)
    setDraftOrdering('-created_datetime')
    setDraftDataStatus(HISTORY_DATA_STATUS_HEALTHY)
    setVisibleColumnKeys(defaultSelectedHistoryColumnKeys('three_minute'))
    setDraftSlug(slug)
    setValidationError(null)
    setPage(1)
    setPageSize(HISTORY_DEFAULT_PAGE_SIZE)
    setApplied(null)
    setRows([])
    setTotalCount(0)
    const targetPath = historyPagePath(slug || '', reportsHub)
    if (location.pathname !== targetPath) {
      navigate(targetPath, { replace: true })
    }
  }

  async function onExportExcel() {
    if (!applied || !filtersMatchApplied) {
      return
    }
    const exportKeys = pruneSelectedHistoryColumnKeys(
      visibleColumnKeys,
      applied.granularity,
      applied.dailySensor,
      [],
      appliedColumnOptions,
    )
    const fields = buildHistoryExportFieldsFromKeys(
      applied.granularity,
      applied.dailySensor,
      exportKeys,
      appliedColumnOptions,
    )
    if (!fields) {
      setValidationError('برای دریافت اکسل، حداقل یک ستون داده را فعال کنید.')
      return
    }
    setExportBusy(true)
    setListError(null)
    try {
      await downloadStationHistoryExcel({
        slug: applied.slug,
        granularity: applied.granularity as HistoryGranularity,
        dailySensor: applied.granularity === 'daily' ? applied.dailySensor : undefined,
        start_date: formatApiDateTime(applied.start),
        end_date: formatApiDateTime(applied.end),
        ordering: applied.ordering,
        fields,
        ...(applied.granularity === 'three_minute'
          ? { status: applied.dataStatus }
          : {}),
      })
    } catch (error) {
      setListError(apiFailureMessage(error, 'دریافت فایل اکسل ناموفق بود.'))
    } finally {
      setExportBusy(false)
    }
  }

  return (
    <main className="page page--wide">
      <header className="dashboard-header">
        <p className="breadcrumb">
          <Link to="/stations">مدیریت و پایش ایستگاه‌ها</Link>
          <span aria-hidden="true"> / </span>
          <span>تاریخچه</span>
        </p>
        <h1 className="page-title">
          {reportsHub ? 'تاریخچه و گزارش‌ها' : `تاریخچهٔ ${stationTitle}`}
        </h1>
        {applied?.slug || isSuperuser ? (
          <div className="history-header-toolbar">
            {applied?.slug ? (
              <div className="history-station-meta">
                <span className="history-station-meta__label">ایستگاه</span>
                <span className="history-station-meta__slug" dir="ltr" title={applied.slug}>
                  {applied.slug}
                </span>
              </div>
            ) : null}
            {isSuperuser ? (
              <button
                type="button"
                className="btn btn-sm btn-danger-soft history-header-toolbar__bulk-delete"
                disabled={stationsLoading || stations.length === 0}
                onClick={() => setBulkDeleteOpen(true)}
              >
                حذف گروهی
              </button>
            ) : null}
          </div>
        ) : null}
      </header>

      {stationsError ? (
        <FormNotice variant="error" message={stationsError} onDismiss={() => setStationsError(null)} />
      ) : null}

      <div
        className={`card history-filters${filtersOpen ? '' : ' history-filters--collapsed'}`}
      >
        <div className="history-filters__bar">
          <button
            type="button"
            className="history-filters-toggle"
            aria-expanded={filtersOpen}
            aria-controls="history-filters-panel"
            onClick={() => setFiltersOpen((open) => !open)}
          >
            <span
              className={`history-filters-toggle__chevron${
                filtersOpen ? ' history-filters-toggle__chevron--open' : ''
              }`}
              aria-hidden="true"
            />
            <span className="visually-hidden">
              {filtersOpen ? 'بستن فیلترها' : 'نمایش فیلترها'}
            </span>
          </button>
          {!filtersOpen ? <span className="history-filters__bar-label">فیلترها</span> : null}
        </div>
        <div id="history-filters-panel" className="history-filters-body">
        <div className="history-filters-grid">
          <div className="history-filters-row history-filters-row--primary">
            <div className="filter-field history-filter-field--station">
              <label htmlFor="hist-station">ایستگاه</label>
              <select
                id="hist-station"
                value={draftSlug}
                disabled={stationsLoading || stations.length === 0}
                onChange={(e) => setDraftSlug(e.target.value)}
              >
                {stationsLoading ? (
                  <option value="">در حال بارگذاری…</option>
                ) : stations.length === 0 ? (
                  <option value="">ایستگاهی یافت نشد</option>
                ) : (
                  <>
                    {!draftSlug ? <option value="">انتخاب…</option> : null}
                    {stations.map((station) => (
                      <option key={station.slug} value={station.slug}>
                        {stationLabel(station)}
                      </option>
                    ))}
                  </>
                )}
              </select>
            </div>
            <PersianDateTimePicker
              id="hist-start"
              label="از"
              value={draftStart}
              granularity={draftGranularity}
              dailySensor={draftDailySensor}
              pickerRole="start"
              rangeStart={draftStart}
              rangeEnd={draftEnd}
              onChange={(date) =>
                setDraftStart(snapDateForGranularity(date, draftGranularity, draftDailySensor))
              }
            />
            <PersianDateTimePicker
              id="hist-end"
              label="تا"
              value={draftEnd}
              granularity={draftGranularity}
              dailySensor={draftDailySensor}
              pickerRole="end"
              rangeStart={draftStart}
              rangeEnd={draftEnd}
              onChange={(date) =>
                setDraftEnd(snapDateForGranularity(date, draftGranularity, draftDailySensor))
              }
            />
            <div className="filter-field history-filter-field--granularity">
              <label htmlFor="hist-granularity">بازه</label>
              <select
                id="hist-granularity"
                value={draftGranularity}
                onChange={(e) => onGranularityChange(e.target.value as Granularity)}
              >
                {GRANULARITY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label} — {opt.durationHint}
                  </option>
                ))}
              </select>
            </div>
            {draftGranularity === 'daily' ? (
              <div className="filter-field history-filter-field--daily-sensor">
                <label htmlFor="hist-daily-sensor">نوع سنسور</label>
                <select
                  id="hist-daily-sensor"
                  value={draftDailySensor}
                  onChange={(e) => onDailySensorChange(e.target.value as DailySensorKind)}
                >
                  <option value="particles">ذرات</option>
                  <option value="temperature_humidity">دما و رطوبت</option>
                </select>
              </div>
            ) : null}
            <div className="filter-field history-filter-field--ordering">
              <label htmlFor="hist-ordering">ترتیب</label>
              <select
                id="hist-ordering"
                value={draftOrdering}
                onChange={(e) =>
                  setDraftOrdering(e.target.value as '-created_datetime' | 'created_datetime')
                }
              >
                <option value="-created_datetime">جدید به قدیم</option>
                <option value="created_datetime">قدیم به جدید</option>
              </select>
            </div>
          </div>
          <div className="history-filters-row history-filters-row--secondary">
            {draftGranularity === 'three_minute' ? (
              <HistoryDataStatusFilter value={draftDataStatus} onChange={onDataStatusChange} />
            ) : null}
          </div>
        </div>

        <div className="history-filter-apply-row">
          <div className="history-filter-inline-actions">
            <button type="button" className="btn btn-primary btn-sm" onClick={applyFilters}>
              اعمال فیلترها
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={clearFilters}>
              پاک کردن فیلترها
            </button>
          </div>
        </div>

        {validationError ? (
          <FormNotice variant="error" message={validationError} onDismiss={() => setValidationError(null)} />
        ) : null}

        <HistoryColumnSelector
          granularity={draftGranularity}
          dailySensor={draftGranularity === 'daily' ? draftDailySensor : 'particles'}
          selectedKeys={visibleColumnKeys}
          onSelectedKeysChange={setVisibleColumnKeys}
          columnOptions={draftColumnOptions}
        />

        <div className="history-filter-actions history-filter-actions--excel">
          <button
            type="button"
            className="btn btn-sm btn-excel"
            disabled={!excelExportEnabled}
            title={
              !filtersMatchApplied && applied
                ? 'پس از تغییر فیلترها، «اعمال فیلترها» را بزنید.'
                : undefined
            }
            onClick={() => void onExportExcel()}
          >
            {exportBusy ? 'در حال دریافت…' : 'دریافت اکسل'}
          </button>
        </div>
        </div>
      </div>

      {listError ? (
        <FormNotice variant="error" message={listError} onDismiss={() => setListError(null)} />
      ) : null}
      {actionNotice ? (
        <FormNotice
          variant={actionNotice.variant}
          message={actionNotice.message}
          onDismiss={() => setActionNotice(null)}
          autoHideMs={actionNotice.variant === 'success' ? 6000 : undefined}
        />
      ) : null}

      {showAqiLegend ? <AqiLegend /> : null}
      {showParameterRangesLegend ? <ParameterRangesLegend /> : null}

      <div
        className={`table-card table-card--history card${
          isTableRefreshing ? ' table-card--refreshing' : ''
        }`}
      >
        {showPagination ? (
          <div className="table-card__pagination-wrap">
            <TablePagination
              idPrefix="history"
              ariaLabel="صفحه‌بندی تاریخچه"
              page={page}
              totalPages={totalPages}
              totalCount={totalCount}
              pageSize={pageSize}
              recordLabel="ردیف"
              disabled={loading}
              onPageChange={setPage}
              onPageSizeChange={(size) => {
                setPageSize(size)
                setPage(1)
              }}
            />
          </div>
        ) : null}
        {isInitialTableLoad ? (
          <p className="status-message table-status" role="status">
            در حال بارگذاری…
          </p>
        ) : !applied ? (
          <p className="table-empty" role="status">
            برای مشاهدهٔ تاریخچه، ایستگاه را انتخاب کرده و فیلترها را اعمال کنید.
          </p>
        ) : rows.length === 0 ? (
          <p className="table-empty" role="status">
            ردیفی برای نمایش وجود ندارد.
          </p>
        ) : (
          <div className={historyTableScrollClassName(rows.length)}>
            <table className="data-table data-table--history" aria-busy={isTableRefreshing}>
              <thead>
                <tr>
                  <th className="data-table__row-fill" aria-hidden="true" />
                  {tableColumns.map((col) => (
                    <th key={col} scope="col">
                      {columnLabel(col)}
                    </th>
                  ))}
                  {showRowDelete ? (
                    <th scope="col" className="data-table__operations-head">
                      عملیات
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => {
                  const deleteAt = historyRowDeleteDatetime(row)
                  const canDeleteRow =
                    showRowDelete &&
                    historyRowIsStored(row) &&
                    deleteAt != null &&
                    selectedDevice != null

                  return (
                  <tr key={`${row.persian_datetime ?? row.created_datetime ?? index}-${index}`}>
                    <td className="data-table__row-fill" aria-hidden="true" />
                    {tableColumns.map((col) => {
                      const isDatetime = col === HISTORY_DATETIME_COLUMN
                      const value = isDatetime
                        ? rowDatetimeDisplay(row)
                        : col === HISTORY_ERROR_CODE_COLUMN
                          ? row.error_code_label
                          : row[col]
                      if (isAqiNumericColumn(col)) {
                        const num =
                          typeof value === 'number'
                            ? value
                            : value == null || value === ''
                              ? null
                              : Number(value)
                        const aqiValue =
                          num == null || Number.isNaN(num as number) ? null : (num as number)
                        return (
                          <td key={col}>
                            <AqiNumberCell
                              value={aqiValue}
                              grayBadgeWhenEmpty={col === 'aqi'}
                            />
                          </td>
                        )
                      }
                      return (
                        <td key={col}>
                          {value == null || value === '' ? (
                            '—'
                          ) : isDatetime ? (
                            <span className="cell-datetime">{formatCellValue(value)}</span>
                          ) : (
                            <span dir="ltr">{formatCellValue(value)}</span>
                          )}
                        </td>
                      )
                    })}
                    {showRowDelete ? (
                      canDeleteRow ? (
                        <td className="table-actions table-actions--row-delete">
                          <OspmRecordDeleteButton
                            deviceId={selectedDevice!.device_id}
                            createdDatetime={deleteAt!}
                            deletionStatus={String(applied!.dataStatus)}
                            disabled={loading}
                            onDeleted={(message) => {
                              setActionNotice({ variant: 'success', message })
                              void loadHistory({ refresh: true })
                            }}
                            onError={(message) =>
                              setActionNotice({ variant: 'error', message })
                            }
                          />
                        </td>
                      ) : (
                        <td className="data-table__operations-empty" aria-hidden="true" />
                      )
                    ) : null}
                  </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        {isTableRefreshing ? (
          <p className="table-card__refresh-status" role="status" aria-live="polite">
            در حال بارگذاری…
          </p>
        ) : null}
      </div>

      {isSuperuser ? (
        <OspmBulkDeleteDialog
          stations={stations}
          initialSlug={applied?.slug ?? draftSlug}
          open={bulkDeleteOpen}
          onClose={() => setBulkDeleteOpen(false)}
          onDeleted={(message) => {
            setActionNotice({ variant: 'success', message })
            void loadHistory({ refresh: true })
          }}
        />
      ) : null}
    </main>
  )
}
