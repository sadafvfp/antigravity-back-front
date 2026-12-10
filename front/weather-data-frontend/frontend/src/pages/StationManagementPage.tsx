import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'

import {
  createDeviceInfo,
  deleteDeviceInfo,
  listDeviceInfo,
  updateDeviceInfo,
  type DeviceInfoRecord,
  type DeviceInfoWritePayload,
} from '../api/stations'
import { ApiError, ensureCsrfCookie } from '../api/client'
import {
  fieldInvalidAttr,
  firstFieldError,
  nonFieldErrors,
  parseFieldErrors,
  stationLocationConflictMessage,
  stationLocationFieldInvalid,
  type FieldErrors,
} from '../api/validation'
import { FieldError } from '../components/FieldError'
import { FormNotice } from '../components/FormNotice'
import { Modal } from '../components/Modal'
import { DEFAULT_PAGE_SIZE, TablePagination } from '../components/TablePagination'

const DEVICE_STATUS_PRODUCTION = 0
const DEVICE_STATUS_TEST = 1
const DEVICE_STATUS_DEACTIVATED = 2

type AppliedToolbar = {
  search: string
  ordering: string
}

const DEFAULT_TOOLBAR: AppliedToolbar = {
  search: '',
  ordering: '-created_at',
}

const ORDERING_OPTIONS: { value: string; label: string }[] = [
  { value: 'station_name', label: 'نام ایستگاه (صعودی)' },
  { value: '-station_name', label: 'نام ایستگاه (نزولی)' },
  { value: 'city', label: 'شهر (صعودی)' },
  { value: '-city', label: 'شهر (نزولی)' },
  { value: 'province', label: 'استان (صعودی)' },
  { value: '-province', label: 'استان (نزولی)' },
  { value: '-created_at', label: 'تاریخ ایجاد (جدید به قدیم)' },
  { value: 'created_at', label: 'تاریخ ایجاد (قدیم به جدید)' },
  { value: '-updated_at', label: 'تاریخ بروزرسانی (جدید به قدیم)' },
  { value: 'updated_at', label: 'تاریخ بروزرسانی (قدیم به جدید)' },
]

const DEVICE_STATUS_FORM_OPTIONS = [
  { value: DEVICE_STATUS_PRODUCTION, label: 'فعال' },
  { value: DEVICE_STATUS_DEACTIVATED, label: 'غیرفعال' },
] as const

const REQUIRED_FIELD_MESSAGE = 'پر کردن این فیلد الزامی است.'

type DeviceStatusFieldProps = {
  value: number
  onChange: (status: number) => void
  error: string | null
}

function DeviceStatusField({ value, onChange, error }: DeviceStatusFieldProps) {
  const activeValue =
    value === DEVICE_STATUS_DEACTIVATED ? DEVICE_STATUS_DEACTIVATED : DEVICE_STATUS_PRODUCTION

  return (
    <div className="field">
      <span id="st-status-label" className="field-label">
        وضعیت
      </span>
      <div
        className="status-choice"
        role="radiogroup"
        aria-labelledby="st-status-label"
        aria-invalid={error ? true : undefined}
      >
        {DEVICE_STATUS_FORM_OPTIONS.map((opt) => {
          const selected = activeValue === opt.value
          const tone =
            opt.value === DEVICE_STATUS_PRODUCTION ? 'status-choice__option--yes' : 'status-choice__option--no'
          return (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={selected}
              className={`status-choice__option${selected ? ` status-choice__option--selected ${tone}` : ''}`}
              onClick={() => onChange(opt.value)}
            >
              <span className="status-choice__dot" aria-hidden="true" />
              <span>{opt.label}</span>
            </button>
          )
        })}
      </div>
      <FieldError message={error} />
    </div>
  )
}

function recordToPayload(row: DeviceInfoRecord): DeviceInfoWritePayload {
  const status =
    row.status === DEVICE_STATUS_DEACTIVATED ? DEVICE_STATUS_DEACTIVATED : DEVICE_STATUS_PRODUCTION
  return {
    device_id: row.device_id,
    station_name: row.station_name,
    city: row.city,
    province: row.province,
    status,
  }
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

function displayDate(value: string | null | undefined): string {
  if (value == null || value === '') {
    return '—'
  }
  return value
}

function DateTimeCell({ value }: { value: string | null | undefined }) {
  const text = displayDate(value)
  if (text === '—') {
    return <span>{text}</span>
  }
  return (
    <span className="cell-datetime" dir="ltr">
      {text}
    </span>
  )
}

function DeviceStatusBadge({ status }: { status: number }) {
  if (status === DEVICE_STATUS_PRODUCTION) {
    return (
      <span className="badge badge--yes">
        <span className="badge-dot" aria-hidden="true" />
        <span>فعال</span>
      </span>
    )
  }
  if (status === DEVICE_STATUS_DEACTIVATED) {
    return (
      <span className="badge badge--no">
        <span className="badge-dot" aria-hidden="true" />
        <span>غیرفعال</span>
      </span>
    )
  }
  if (status === DEVICE_STATUS_TEST) {
    return (
      <span className="badge">
        <span className="badge-dot" aria-hidden="true" />
        <span>آزمایشی</span>
      </span>
    )
  }
  return <span>{String(status)}</span>
}

function validateStationFormClient(
  form: DeviceInfoWritePayload,
  deviceIdInput: string,
  deviceIdReadOnly: boolean | undefined,
): FieldErrors {
  const client: FieldErrors = {}
  if (!(form.station_name ?? '').trim()) {
    client.station_name = [REQUIRED_FIELD_MESSAGE]
  }
  if (!(form.city ?? '').trim()) {
    client.city = [REQUIRED_FIELD_MESSAGE]
  }
  if (!(form.province ?? '').trim()) {
    client.province = [REQUIRED_FIELD_MESSAGE]
  }
  if (!deviceIdReadOnly && !deviceIdInput.trim()) {
    client.device_id = [REQUIRED_FIELD_MESSAGE]
  }
  return client
}

function searchDeviceInfoRows(rows: DeviceInfoRecord[], query: string): DeviceInfoRecord[] {
  const q = query.trim().toLowerCase()
  if (!q) {
    return rows
  }
  return rows.filter((row) => {
    const haystack = [
      row.station_name,
      row.city,
      row.province,
      row.slug,
      String(row.device_id),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
    return haystack.includes(q)
  })
}

function sortDeviceInfoRows(rows: DeviceInfoRecord[], ordering: string): DeviceInfoRecord[] {
  const desc = ordering.startsWith('-')
  const field = desc ? ordering.slice(1) : ordering
  const mult = desc ? -1 : 1

  const compareText = (a: string, b: string) => a.localeCompare(b, 'fa', { sensitivity: 'base' })

  return [...rows].sort((a, b) => {
    if (field === 'created_at' || field === 'updated_at') {
      const ta = a[field] ? Date.parse(a[field]!) : NaN
      const tb = b[field] ? Date.parse(b[field]!) : NaN
      const aMissing = Number.isNaN(ta)
      const bMissing = Number.isNaN(tb)
      if (aMissing && bMissing) {
        return 0
      }
      if (aMissing) {
        return 1
      }
      if (bMissing) {
        return -1
      }
      return mult * (ta - tb)
    }

    const textFields = ['station_name', 'city', 'province'] as const
    if ((textFields as readonly string[]).includes(field)) {
      const va = (a[field as (typeof textFields)[number]] ?? '').trim()
      const vb = (b[field as (typeof textFields)[number]] ?? '').trim()
      return mult * compareText(va, vb)
    }

    return 0
  })
}

type StationFormProps = {
  title: string
  initial: DeviceInfoWritePayload
  deviceIdReadOnly?: boolean
  onClose: () => void
  onSubmit: (payload: DeviceInfoWritePayload) => Promise<void>
}

function StationFormModal({
  title,
  initial,
  deviceIdReadOnly,
  onClose,
  onSubmit,
}: StationFormProps) {
  const [form, setForm] = useState<DeviceInfoWritePayload>(initial)
  const [deviceIdInput, setDeviceIdInput] = useState(() =>
    deviceIdReadOnly
      ? String(initial.device_id)
      : initial.device_id === 0
        ? ''
        : String(initial.device_id),
  )
  const [busy, setBusy] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [clientErrors, setClientErrors] = useState<FieldErrors>({})
  const [locationConflict, setLocationConflict] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ variant: 'success' | 'error'; message: string } | null>(
    null,
  )

  const mergedFieldError = (field: string) =>
    firstFieldError(clientErrors, field) ?? firstFieldError(fieldErrors, field)

  const mergedFieldErrors = useMemo(
    () => ({ ...fieldErrors, ...clientErrors }),
    [fieldErrors, clientErrors],
  )

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setNotice(null)
    setFieldErrors({})
    setClientErrors({})
    setLocationConflict(null)

    const client = validateStationFormClient(form, deviceIdInput, deviceIdReadOnly)
    if (Object.keys(client).length > 0) {
      setClientErrors(client)
      return
    }

    const payload: DeviceInfoWritePayload = {
      ...form,
      station_name: (form.station_name ?? '').trim(),
      city: (form.city ?? '').trim(),
      province: (form.province ?? '').trim(),
      device_id: deviceIdReadOnly ? form.device_id : Number(deviceIdInput),
    }

    setBusy(true)
    try {
      await ensureCsrfCookie()
      await onSubmit(payload)
      onClose()
    } catch (error) {
      if (error instanceof ApiError && error.status === 400) {
        const parsed = parseFieldErrors(error.body)
        const conflict = stationLocationConflictMessage(parsed, error.body)
        setFieldErrors(parsed)
        setLocationConflict(conflict)
        const general = nonFieldErrors(error.body)
        if (general.length > 0 && !conflict) {
          setNotice({ variant: 'error', message: general.join(' ') })
        }
      } else {
        setNotice({
          variant: 'error',
          message: apiFailureMessage(error, 'ذخیرهٔ ایستگاه ناموفق بود.'),
        })
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title={title} onClose={onClose} wide>
      <form onSubmit={handleSubmit} className="stack-form" noValidate>
        <div className="field">
          <label htmlFor="st-device-id">شناسه دستگاه</label>
          <input
            id="st-device-id"
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            readOnly={deviceIdReadOnly}
            disabled={deviceIdReadOnly}
            value={deviceIdInput}
            onChange={(e) => {
              if (deviceIdReadOnly) {
                return
              }
              const next = e.target.value
              if (next === '' || /^\d+$/.test(next)) {
                setDeviceIdInput(next)
              }
            }}
            aria-invalid={fieldInvalidAttr(mergedFieldErrors, 'device_id')}
          />
          <FieldError message={mergedFieldError('device_id')} />
        </div>
        <div className="field">
          <label htmlFor="st-name">نام ایستگاه</label>
          <input
            id="st-name"
            type="text"
            required
            value={form.station_name ?? ''}
            onChange={(e) => setForm((f) => ({ ...f, station_name: e.target.value || null }))}
            aria-invalid={
              stationLocationFieldInvalid(mergedFieldErrors, 'station_name', locationConflict) ||
              fieldInvalidAttr(mergedFieldErrors, 'station_name')
            }
          />
          <FieldError
            message={mergedFieldError('station_name') ?? locationConflict}
          />
        </div>
        <div className="field">
          <label htmlFor="st-city">شهر</label>
          <input
            id="st-city"
            type="text"
            required
            value={form.city ?? ''}
            onChange={(e) => setForm((f) => ({ ...f, city: e.target.value || null }))}
            aria-invalid={
              stationLocationFieldInvalid(mergedFieldErrors, 'city', locationConflict) ||
              fieldInvalidAttr(mergedFieldErrors, 'city')
            }
          />
          <FieldError message={mergedFieldError('city')} />
        </div>
        <div className="field">
          <label htmlFor="st-province">استان</label>
          <input
            id="st-province"
            type="text"
            required
            value={form.province ?? ''}
            onChange={(e) => setForm((f) => ({ ...f, province: e.target.value || null }))}
            aria-invalid={
              stationLocationFieldInvalid(mergedFieldErrors, 'province', locationConflict) ||
              fieldInvalidAttr(mergedFieldErrors, 'province')
            }
          />
          <FieldError message={mergedFieldError('province')} />
        </div>
        <DeviceStatusField
          value={form.status}
          onChange={(status) => setForm((f) => ({ ...f, status }))}
          error={firstFieldError(fieldErrors, 'status')}
        />
        {notice ? (
          <FormNotice variant={notice.variant} message={notice.message} onDismiss={() => setNotice(null)} />
        ) : null}
        <div className="form-actions form-actions--split">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
            انصراف
          </button>
          <button type="submit" className="btn btn-primary btn-inline" disabled={busy}>
            {busy ? 'در حال ذخیره…' : 'ذخیره'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

type DeleteConfirmProps = {
  row: DeviceInfoRecord
  busy: boolean
  onCancel: () => void
  onConfirm: () => void
}

function DeleteConfirm({ row, busy, onCancel, onConfirm }: DeleteConfirmProps) {
  const label = row.station_name?.trim() || row.slug || String(row.device_id)
  return (
    <Modal title="حذف دستگاه" onClose={onCancel}>
      <p className="confirm-text">
        آیا از حذف این دستگاه اطمینان دارید؟ با حذف دستگاه، داده‌های مرتبط با آن نیز حذف
        خواهند شد. این عملیات ممکن است قابل بازگشت نباشد.
      </p>
      <p className="confirm-text confirm-text--muted">
        دستگاه: <strong>{label}</strong>
      </p>
      <div className="form-actions form-actions--split">
        <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={busy}>
          انصراف
        </button>
        <button type="button" className="btn btn-danger" onClick={onConfirm} disabled={busy}>
          {busy ? 'در حال حذف…' : 'حذف دستگاه'}
        </button>
      </div>
    </Modal>
  )
}

export function StationManagementPage() {
  const [allRows, setAllRows] = useState<DeviceInfoRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [listError, setListError] = useState<string | null>(null)

  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE)
  const [appliedToolbar, setAppliedToolbar] = useState<AppliedToolbar>(DEFAULT_TOOLBAR)
  const [draftToolbar, setDraftToolbar] = useState<AppliedToolbar>(DEFAULT_TOOLBAR)

  const [addOpen, setAddOpen] = useState(false)
  const [editTarget, setEditTarget] = useState<DeviceInfoRecord | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<DeviceInfoRecord | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)

  const loadStations = useCallback(async () => {
    setLoading(true)
    setListError(null)
    try {
      const infos = await listDeviceInfo()
      setAllRows(Array.isArray(infos) ? infos : [])
    } catch (error) {
      setListError(apiFailureMessage(error, 'بارگذاری ایستگاه‌ها ناموفق بود.'))
      setAllRows([])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadStations()
  }, [loadStations])

  const processedRows = useMemo(() => {
    const filtered = searchDeviceInfoRows(allRows, appliedToolbar.search)
    return sortDeviceInfoRows(filtered, appliedToolbar.ordering)
  }, [allRows, appliedToolbar])

  const totalCount = processedRows.length
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize))
  const pageRows = processedRows.slice((page - 1) * pageSize, page * pageSize)

  useEffect(() => {
    if (page > totalPages) {
      setPage(totalPages)
    }
  }, [page, totalPages])

  function applyToolbar() {
    setPage(1)
    setAppliedToolbar({ ...draftToolbar })
  }

  function resetToolbar() {
    setDraftToolbar(DEFAULT_TOOLBAR)
    setAppliedToolbar(DEFAULT_TOOLBAR)
    setPage(1)
  }

  async function saveCreate(payload: DeviceInfoWritePayload) {
    await createDeviceInfo(payload)
    await loadStations()
  }

  async function saveEdit(payload: DeviceInfoWritePayload) {
    if (!editTarget?.slug) {
      return
    }
    await updateDeviceInfo(editTarget.slug, payload)
    await loadStations()
  }

  async function confirmDelete() {
    if (!deleteTarget?.slug) {
      return
    }
    setDeleteBusy(true)
    try {
      await ensureCsrfCookie()
      await deleteDeviceInfo(deleteTarget.slug)
      setDeleteTarget(null)
      if (pageRows.length === 1 && page > 1) {
        setPage((p) => p - 1)
      } else {
        await loadStations()
      }
    } catch (error) {
      setListError(apiFailureMessage(error, 'حذف ایستگاه ناموفق بود.'))
      setDeleteTarget(null)
    } finally {
      setDeleteBusy(false)
    }
  }

  const emptyAdd: DeviceInfoWritePayload = {
    device_id: 0,
    station_name: '',
    city: '',
    province: '',
    status: DEVICE_STATUS_PRODUCTION,
  }

  return (
    <main className="page page--wide">
      <header className="dashboard-header">
        <p className="breadcrumb">
          <Link to="/">داشبورد</Link>
          <span aria-hidden="true"> / </span>
          <Link to="/stations">مدیریت و پایش ایستگاه‌ها</Link>
          <span aria-hidden="true"> / </span>
          <span>مدیریت اطلاعات</span>
        </p>
        <h1 className="page-title">مدیریت اطلاعات ایستگاه‌ها</h1>
      </header>

      <section className="card monitor-filters" aria-label="فیلترها">
        <div className="users-toolbar stations-toolbar">
          <div className="users-toolbar-filters" role="search">
            <div className="filter-field filter-field--search-narrow">
              <label htmlFor="station-search">جستجو</label>
              <input
                id="station-search"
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
            <div className="filter-field filter-field--ordering">
              <label htmlFor="station-ordering">مرتب‌سازی</label>
              <select
                id="station-ordering"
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
            <div className="users-toolbar-actions">
              <button type="button" className="btn btn-outline btn-sm" onClick={applyToolbar}>
                اعمال
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={resetToolbar}>
                پاک کردن
              </button>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-sm btn-inline users-toolbar-add"
            onClick={() => setAddOpen(true)}
          >
            افزودن ایستگاه
          </button>
        </div>
      </section>

      {listError ? (
        <FormNotice variant="error" message={listError} onDismiss={() => setListError(null)} />
      ) : null}

      <div className="table-card card">
        {!loading ? (
          <div className="table-card__pagination-wrap">
            <TablePagination
              idPrefix="stations"
              ariaLabel="صفحه‌بندی ایستگاه‌ها"
              page={page}
              totalPages={totalPages}
              totalCount={totalCount}
              pageSize={pageSize}
              recordLabel="ایستگاه"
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
            <table className="data-table data-table--users">
              <thead>
                <tr>
                  <th scope="col">شناسه</th>
                  <th scope="col">نام ایستگاه</th>
                  <th scope="col">استان</th>
                  <th scope="col">شهر</th>
                  <th scope="col">وضعیت</th>
                  <th scope="col">تاریخ ایجاد</th>
                  <th scope="col">تاریخ بروزرسانی</th>
                  <th scope="col">
                    <span className="sr-only">عملیات</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((row) => (
                  <tr key={row.slug || String(row.device_id)}>
                    <td dir="ltr">{row.device_id}</td>
                    <td>{row.station_name ?? '—'}</td>
                    <td>{row.province ?? '—'}</td>
                    <td>{row.city ?? '—'}</td>
                    <td>
                      <DeviceStatusBadge status={row.status} />
                    </td>
                    <td>
                      <DateTimeCell value={row.created_at} />
                    </td>
                    <td>
                      <DateTimeCell value={row.updated_at} />
                    </td>
                    <td>
                      <div className="table-actions">
                        <button
                          type="button"
                          className="btn btn-table-edit btn-sm"
                          onClick={() => setEditTarget(row)}
                        >
                          ویرایش
                        </button>
                        <button
                          type="button"
                          className="btn btn-table-delete btn-sm"
                          onClick={() => setDeleteTarget(row)}
                        >
                          حذف
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
        )}

      </div>

      {editTarget ? (
        <StationFormModal
          title={`ویرایش ایستگاه: ${editTarget.station_name ?? editTarget.slug}`}
          initial={recordToPayload(editTarget)}
          deviceIdReadOnly
          onClose={() => setEditTarget(null)}
          onSubmit={saveEdit}
        />
      ) : null}
      {addOpen ? (
        <StationFormModal
          title="افزودن ایستگاه"
          initial={emptyAdd}
          onClose={() => setAddOpen(false)}
          onSubmit={saveCreate}
        />
      ) : null}
      {deleteTarget ? (
        <DeleteConfirm
          row={deleteTarget}
          busy={deleteBusy}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => void confirmDelete()}
        />
      ) : null}
    </main>
  )
}
