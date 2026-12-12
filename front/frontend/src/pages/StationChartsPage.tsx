import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'

import {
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
import { HistoryLineChart } from '../components/station/HistoryLineChart'
import { HistoryColumnSelector } from '../components/station/HistoryColumnSelector'
import { FormNotice } from '../components/FormNotice'
import { PersianDateTimePicker } from '../components/PersianDateTimePicker'
import {
  CHART_EXCLUDED_COLUMN_KEYS,
  defaultSelectedHistoryColumnKeys,
  isAqiNumericColumn,
  pruneSelectedHistoryColumnKeys,
} from '../utils/historyColumns'
import {
  defaultHistoryRange,
  formatApiDateTime,
  GRANULARITY_OPTIONS,
  snapDateForGranularity,
  validateHistoryRange,
  type HistoryGranularity as Granularity,
} from '../utils/historyDatetime'
import { historyColumnShowsParameterRanges } from '../utils/parameterRanges'

const CHART_HISTORY_PAGE_SIZE = 10_000

const HISTORY_DATA_STATUS_HEALTHY = 0 as HistoryDataStatus
const HISTORY_DATA_STATUS_SUSPICIOUS = 2 as HistoryDataStatus

type AppliedFilters = {
  slug: string
  granularity: Granularity
  dailySensor: DailySensorKind
  start: Date
  end: Date
  dataStatus: HistoryDataStatus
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
  const place = [record.city, record.province].filter(Boolean).join('، ')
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

function chartsPagePath(slug: string, chartsHub: boolean): string {
  if (chartsHub) {
    return '/stations/charts'
  }
  return `/stations/${encodeURIComponent(slug)}/chart`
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
      <span id="chart-data-status-label" className="field-label">
        وضعیت داده
      </span>
      <div
        className="history-data-status-choice"
        role="radiogroup"
        aria-labelledby="chart-data-status-label"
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

export function StationChartsPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const chartsHub = location.pathname === '/stations/charts'
  const { slug: slugParam } = useParams<{ slug: string }>()
  const routeSlug = chartsHub ? '' : slugParam ? decodeURIComponent(slugParam) : ''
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
  const [draftDataStatus, setDraftDataStatus] = useState<HistoryDataStatus>(
    HISTORY_DATA_STATUS_HEALTHY,
  )
  const [visibleColumnKeys, setVisibleColumnKeys] = useState<string[]>(() =>
    defaultSelectedHistoryColumnKeys('three_minute', 'particles', CHART_EXCLUDED_COLUMN_KEYS),
  )
  const [filtersOpen, setFiltersOpen] = useState(true)

  const [applied, setApplied] = useState<AppliedFilters | null>(null)
  const forceReloadNextRef = useRef(false)
  const [rows, setRows] = useState<HistoryRow[]>([])
  const [loading, setLoading] = useState(false)
  const [listError, setListError] = useState<string | null>(null)
  const [validationError, setValidationError] = useState<string | null>(null)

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

  useEffect(() => {
    setVisibleColumnKeys(
      defaultSelectedHistoryColumnKeys(
        draftGranularity,
        draftDailySensor,
        CHART_EXCLUDED_COLUMN_KEYS,
      ),
    )
  }, [draftGranularity, draftDailySensor])

  const stationTitle = useMemo(() => {
    const slug = applied?.slug ?? draftSlug
    const match = stations.find((s) => s.slug === slug)
    if (match) {
      return match.station_name?.trim() || match.slug
    }
    return slug || '—'
  }, [applied?.slug, draftSlug, stations])

  const seriesKeys = useMemo(() => {
    if (!applied) {
      return []
    }
    return pruneSelectedHistoryColumnKeys(
      visibleColumnKeys,
      applied.granularity,
      applied.dailySensor,
      CHART_EXCLUDED_COLUMN_KEYS,
    )
  }, [applied, visibleColumnKeys])

  const granularityLabel = useMemo(() => {
    const value = applied?.granularity ?? draftGranularity
    return GRANULARITY_OPTIONS.find((g) => g.value === value)?.label ?? value
  }, [applied?.granularity, draftGranularity])

  const showAqiLegend = useMemo(
    () => applied != null && seriesKeys.some((key) => isAqiNumericColumn(key)),
    [applied, seriesKeys],
  )

  const showParameterRangesLegend = useMemo(
    () => applied != null && seriesKeys.some((key) => historyColumnShowsParameterRanges(key)),
    [applied, seriesKeys],
  )

  const loadHistory = useCallback(async () => {
    if (!applied) {
      return
    }
    const shouldReload = forceReloadNextRef.current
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
          ordering: 'created_datetime',
          page: 1,
          page_size: CHART_HISTORY_PAGE_SIZE,
          ...(applied.granularity === 'three_minute'
            ? { status: applied.dataStatus }
            : {}),
        },
        { cache: shouldReload ? 'reload' : 'default' },
      )
      setRows(data.results)
    } catch (error) {
      setListError(apiFailureMessage(error, 'بارگذاری داده برای نمودار ناموفق بود.'))
      setRows([])
    } finally {
      setLoading(false)
    }
  }, [applied])

  useEffect(() => {
    void loadHistory()
  }, [loadHistory])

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
      CHART_EXCLUDED_COLUMN_KEYS,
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
    const sameAsApplied =
      applied != null &&
      applied.slug === draftSlug &&
      applied.granularity === draftGranularity &&
      (draftGranularity !== 'daily' || applied.dailySensor === draftDailySensor) &&
      (draftGranularity !== 'three_minute' || applied.dataStatus === draftDataStatus) &&
      applied.start.getTime() === start.getTime() &&
      applied.end.getTime() === end.getTime()
    forceReloadNextRef.current = sameAsApplied
    setApplied((prev) => ({
      slug: draftSlug,
      granularity: draftGranularity,
      dailySensor: draftGranularity === 'daily' ? draftDailySensor : 'particles',
      start,
      end,
      dataStatus:
        draftGranularity === 'three_minute' ? draftDataStatus : HISTORY_DATA_STATUS_HEALTHY,
      applyNonce: (prev?.applyNonce ?? 0) + 1,
    }))
    const targetPath = chartsPagePath(draftSlug, chartsHub)
    if (location.pathname !== targetPath) {
      navigate(targetPath, { replace: true })
    }
  }

  function clearFilters() {
    const slug =
      stations.find((s) => s.slug === defaultRouteSlugRef.current)?.slug ??
      stations[0]?.slug ??
      ''
    setDraftGranularity('three_minute')
    setDraftDailySensor('particles')
    const range = defaultHistoryRange('three_minute')
    setDraftStart(range.start)
    setDraftEnd(range.end)
    setDraftDataStatus(HISTORY_DATA_STATUS_HEALTHY)
    setVisibleColumnKeys(
      defaultSelectedHistoryColumnKeys('three_minute', 'particles', CHART_EXCLUDED_COLUMN_KEYS),
    )
    setDraftSlug(slug)
    setValidationError(null)
    setApplied(null)
    setRows([])
    setListError(null)
    const targetPath = chartsHub ? '/stations/charts' : slug ? chartsPagePath(slug, false) : '/stations/charts'
    if (location.pathname !== targetPath) {
      navigate(targetPath, { replace: true })
    }
  }

  return (
    <main className="page page--wide">
      <header className="dashboard-header">
        <p className="breadcrumb">
          <Link to="/stations">مدیریت و پایش ایستگاه‌ها</Link>
          <span aria-hidden="true"> / </span>
          <span>نمودارها</span>
        </p>
        <h1 className="page-title">
          {chartsHub ? 'نمودارهای ایستگاه' : `نمودار ${stationTitle}`}
        </h1>
        {applied?.slug ? (
          <div className="history-station-meta">
            <span className="history-station-meta__label">ایستگاه</span>
            <span className="history-station-meta__slug" dir="ltr" title={applied.slug}>
              {applied.slug}
            </span>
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
            aria-controls="chart-filters-panel"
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
        <div id="chart-filters-panel" className="history-filters-body">
          <div className="history-filters-grid">
            <div className="history-filters-row history-filters-row--primary">
              <div className="filter-field history-filter-field--station">
                <label htmlFor="chart-station">ایستگاه</label>
                <select
                  id="chart-station"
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
                id="chart-start"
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
                id="chart-end"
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
                <label htmlFor="chart-granularity">بازه</label>
                <select
                  id="chart-granularity"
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
                  <label htmlFor="chart-daily-sensor">نوع سنسور</label>
                  <select
                    id="chart-daily-sensor"
                    value={draftDailySensor}
                    onChange={(e) => onDailySensorChange(e.target.value as DailySensorKind)}
                  >
                    <option value="particles">ذرات</option>
                    <option value="temperature_humidity">دما و رطوبت</option>
                  </select>
                </div>
              ) : null}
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
            excludeKeys={CHART_EXCLUDED_COLUMN_KEYS}
          />
        </div>
      </div>

      {listError ? (
        <FormNotice variant="error" message={listError} onDismiss={() => setListError(null)} />
      ) : null}

      {showAqiLegend ? <AqiLegend /> : null}
      {showParameterRangesLegend ? <ParameterRangesLegend /> : null}

      <div className="card station-chart-card">
        {loading ? (
          <p className="status-message table-status" role="status">
            در حال بارگذاری…
          </p>
        ) : !applied ? (
          <p className="table-empty" role="status">
            برای مشاهدهٔ نمودار، ایستگاه را انتخاب کرده و فیلترها را اعمال کنید.
          </p>
        ) : rows.length === 0 ? (
          <p className="table-empty" role="status">
            داده‌ای برای این بازه یافت نشد.
          </p>
        ) : (
          <HistoryLineChart
            rows={rows}
            seriesKeys={seriesKeys}
            granularity={applied.granularity}
            granularityLabel={granularityLabel}
          />
        )}
      </div>
    </main>
  )
}
