import { useEffect, useMemo, useState } from 'react'

import {
  deleteOspmThreeMinuteRecords,
  type DeviceInfoRecord,
  type HistoryDataStatus,
} from '../../api/stations'
import { ApiError, ensureCsrfCookie } from '../../api/client'
import { nonFieldErrors } from '../../api/validation'
import {
  defaultHistoryRange,
  formatApiDateTime,
  snapDateForGranularity,
  validateHistoryRange,
} from '../../utils/historyDatetime'
import { formatPersianDateTimeApiStyle } from '../../utils/jalaali'
import { FormNotice } from '../FormNotice'
import { Modal } from '../Modal'
import { PersianDateTimePicker } from '../PersianDateTimePicker'
import { ospmDeleteSuccessMessage } from './ospmDeleteMessages'

const STATUS_HEALTHY = 0 as HistoryDataStatus
const STATUS_SUSPICIOUS = 2 as HistoryDataStatus

type Props = {
  stations: DeviceInfoRecord[]
  /** Slug pre-selected when opening from history. */
  initialSlug?: string
  open: boolean
  onClose: () => void
  onDeleted: (message: string) => void
}

function stationLabel(record: DeviceInfoRecord): string {
  const name = record.station_name?.trim() || record.slug
  const place = [record.province, record.city].filter(Boolean).join('، ')
  return place ? `${name} (${place})` : name
}

function failureMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    const general = nonFieldErrors(error.body)
    if (general.length > 0) {
      return general.join(' ')
    }
    return error.message
  }
  return fallback
}

function deletionStatusParam(healthy: boolean, suspicious: boolean): string | null {
  const parts: number[] = []
  if (healthy) {
    parts.push(STATUS_HEALTHY)
  }
  if (suspicious) {
    parts.push(STATUS_SUSPICIOUS)
  }
  if (parts.length === 0) {
    return null
  }
  return parts.join(',')
}

function BulkDeleteStatusCheckboxes({
  healthy,
  suspicious,
  onHealthyChange,
  onSuspiciousChange,
  disabled,
}: {
  healthy: boolean
  suspicious: boolean
  onHealthyChange: (checked: boolean) => void
  onSuspiciousChange: (checked: boolean) => void
  disabled?: boolean
}) {
  return (
    <div className="filter-field history-data-status-field">
      <span id="ospm-bulk-status-label" className="field-label">
        وضعیت داده برای حذف
      </span>
      <div className="ospm-bulk-delete__status-checks" role="group" aria-labelledby="ospm-bulk-status-label">
        <label className="ospm-bulk-delete__status-check">
          <input
            type="checkbox"
            checked={healthy}
            disabled={disabled}
            onChange={(e) => onHealthyChange(e.target.checked)}
          />
          <span className="ospm-bulk-delete__status-check-label ospm-bulk-delete__status-check-label--healthy">
            داده سالم
          </span>
        </label>
        <label className="ospm-bulk-delete__status-check">
          <input
            type="checkbox"
            checked={suspicious}
            disabled={disabled}
            onChange={(e) => onSuspiciousChange(e.target.checked)}
          />
          <span className="ospm-bulk-delete__status-check-label ospm-bulk-delete__status-check-label--suspicious">
            داده مشکوک
          </span>
        </label>
      </div>
    </div>
  )
}

export function OspmBulkDeleteDialog({
  stations,
  initialSlug,
  open,
  onClose,
  onDeleted,
}: Props) {
  const [slug, setSlug] = useState(initialSlug ?? '')
  const [rangeStart, setRangeStart] = useState<Date>(() => defaultHistoryRange('three_minute').start)
  const [rangeEnd, setRangeEnd] = useState<Date>(() => defaultHistoryRange('three_minute').end)
  const [deleteHealthy, setDeleteHealthy] = useState(true)
  const [deleteSuspicious, setDeleteSuspicious] = useState(true)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const device = useMemo(
    () => stations.find((s) => s.slug === slug),
    [stations, slug],
  )

  const rangeError = useMemo(
    () => validateHistoryRange(rangeStart, rangeEnd, 'three_minute'),
    [rangeStart, rangeEnd],
  )

  const statusParam = useMemo(
    () => deletionStatusParam(deleteHealthy, deleteSuspicious),
    [deleteHealthy, deleteSuspicious],
  )

  useEffect(() => {
    if (!open) {
      return
    }
    const range = defaultHistoryRange('three_minute')
    setRangeStart(range.start)
    setRangeEnd(range.end)
    setDeleteHealthy(true)
    setDeleteSuspicious(true)
    if (initialSlug && stations.some((s) => s.slug === initialSlug)) {
      setSlug(initialSlug)
    } else {
      setSlug('')
    }
    setConfirmOpen(false)
    setError(null)
  }, [open, initialSlug, stations])

  if (!open) {
    return null
  }

  function resetAndClose() {
    if (busy) {
      return
    }
    setConfirmOpen(false)
    setError(null)
    onClose()
  }

  function onRequestDelete() {
    setError(null)
    if (!slug) {
      setError('لطفاً یک ایستگاه انتخاب کنید.')
      return
    }
    if (!device) {
      setError('دستگاه انتخاب‌شده یافت نشد.')
      return
    }
    if (!statusParam) {
      setError('حداقل یک وضعیت داده (سالم یا مشکوک) را انتخاب کنید.')
      return
    }
    if (rangeError) {
      setError(rangeError)
      return
    }
    setConfirmOpen(true)
  }

  async function onConfirmDelete() {
    if (!device || !statusParam) {
      return
    }
    setBusy(true)
    setError(null)
    try {
      await ensureCsrfCookie()
      const result = await deleteOspmThreeMinuteRecords(
        device.device_id,
        {
          start_date: formatApiDateTime(rangeStart),
          end_date: formatApiDateTime(rangeEnd),
        },
        statusParam,
      )
      setConfirmOpen(false)
      onDeleted(ospmDeleteSuccessMessage(result))
      setError(null)
      onClose()
    } catch (err) {
      setError(failureMessage(err, 'حذف گروهی ناموفق بود.'))
      setConfirmOpen(false)
    } finally {
      setBusy(false)
    }
  }

  const deviceLabel = device ? stationLabel(device) : '—'
  const persianStart = formatPersianDateTimeApiStyle(rangeStart)
  const persianEnd = formatPersianDateTimeApiStyle(rangeEnd)

  return (
    <>
      <Modal
        title="حذف گروهی دادهٔ سه‌دقیقه‌ای"
        onClose={resetAndClose}
        wide
        panelClassName="modal-panel--ospm-bulk-delete"
      >
        <div className="stack-form ospm-bulk-delete">
          <p className="form-hint">
            رکوردهای سه‌دقیقه‌ای OSPM دستگاه انتخاب‌شده در بازهٔ زمانی (شامل ابتدا و انتها) حذف
            می‌شوند.
          </p>
          <div className="field ospm-bulk-delete__device-field">
            <label htmlFor="ospm-bulk-device">ایستگاه</label>
            <div className="ospm-bulk-delete__device-select-wrap">
              <select
                id="ospm-bulk-device"
                className="ospm-bulk-delete__device-select"
                value={slug}
                disabled={busy || stations.length === 0}
                onChange={(e) => setSlug(e.target.value)}
              >
                {stations.length === 0 ? (
                  <option value="">ایستگاهی یافت نشد</option>
                ) : (
                  <>
                    <option value="">انتخاب ایستگاه…</option>
                    {stations.map((station) => (
                      <option key={station.slug} value={station.slug}>
                        {stationLabel(station)}
                      </option>
                    ))}
                  </>
                )}
              </select>
            </div>
          </div>
          <div className="history-filters-row">
            <PersianDateTimePicker
              id="ospm-bulk-start"
              label="از تاریخ"
              value={rangeStart}
              onChange={(date) => setRangeStart(snapDateForGranularity(date, 'three_minute', 'particles'))}
              granularity="three_minute"
              pickerRole="start"
              rangeStart={rangeStart}
              rangeEnd={rangeEnd}
            />
            <PersianDateTimePicker
              id="ospm-bulk-end"
              label="تا تاریخ"
              value={rangeEnd}
              onChange={(date) => setRangeEnd(snapDateForGranularity(date, 'three_minute', 'particles'))}
              granularity="three_minute"
              pickerRole="end"
              rangeStart={rangeStart}
              rangeEnd={rangeEnd}
            />
          </div>
          <BulkDeleteStatusCheckboxes
            healthy={deleteHealthy}
            suspicious={deleteSuspicious}
            onHealthyChange={setDeleteHealthy}
            onSuspiciousChange={setDeleteSuspicious}
            disabled={busy}
          />
          {error ? (
            <FormNotice variant="error" message={error} onDismiss={() => setError(null)} />
          ) : null}
          <div className="form-actions form-actions--split">
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={resetAndClose}>
              انصراف
            </button>
            <button
              type="button"
              className="btn btn-danger"
              disabled={busy || !device || Boolean(rangeError) || !statusParam}
              onClick={onRequestDelete}
            >
              حذف
            </button>
          </div>
        </div>
      </Modal>
      {confirmOpen ? (
        <Modal
          title="تأیید حذف گروهی"
          onClose={() => !busy && setConfirmOpen(false)}
          panelClassName="modal-panel--ospm-bulk-delete-confirm"
        >
          <p className="confirm-text">
            آیا از حذف داده‌های دستگاه انتخاب‌شده در بازهٔ زمانی زیر اطمینان دارید؟ این عملیات
            قابل بازگشت نیست.
          </p>
          <p className="confirm-text confirm-text--muted">
            دستگاه: <strong>{deviceLabel}</strong>
            <br />
            از{' '}
            <strong className="confirm-datetime" dir="ltr">
              {persianStart}
            </strong>{' '}
            تا{' '}
            <strong className="confirm-datetime" dir="ltr">
              {persianEnd}
            </strong>
          </p>
          <div className="form-actions form-actions--split">
            <button
              type="button"
              className="btn btn-ghost"
              disabled={busy}
              onClick={() => setConfirmOpen(false)}
            >
              انصراف
            </button>
            <button
              type="button"
              className="btn btn-danger"
              disabled={busy}
              onClick={() => void onConfirmDelete()}
            >
              {busy ? 'در حال حذف…' : 'تأیید و حذف'}
            </button>
          </div>
        </Modal>
      ) : null}
    </>
  )
}
