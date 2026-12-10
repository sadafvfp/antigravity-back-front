import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'

import {
  createUser,
  deleteUser,
  listUsers,
  resetUserPassword,
  updateUser,
  type UserListItem,
} from '../api/accounts'
import { ApiError, ensureCsrfCookie } from '../api/client'
import {
  fieldInvalidAttr,
  firstFieldError,
  nonFieldErrors,
  parseFieldErrors,
  type FieldErrors,
} from '../api/validation'
import { useAuth } from '../auth/AuthContext'
import { FieldError } from '../components/FieldError'
import { FormNotice } from '../components/FormNotice'
import { PasswordInput } from '../components/PasswordInput'
import { Modal } from '../components/Modal'
import { PasswordRequirementsHint } from '../components/PasswordRequirementsHint'
import { UsernameInput } from '../components/UsernameInput'
import { DEFAULT_PAGE_SIZE, TablePagination } from '../components/TablePagination'
import { NON_ENGLISH_INPUT_MESSAGE } from '../utils/scriptInput'

type AppliedFilters = {
  search: string
  is_active: '' | 'true' | 'false'
  is_superuser: '' | 'true' | 'false'
  never_logged_in: boolean
  ordering: string
}

const DEFAULT_FILTERS: AppliedFilters = {
  search: '',
  is_active: '',
  is_superuser: '',
  never_logged_in: false,
  ordering: '-date_joined',
}

const ORDERING_OPTIONS: { value: string; label: string }[] = [
  { value: '-date_joined', label: 'جدیدترین عضویت' },
  { value: 'date_joined', label: 'قدیمی‌ترین عضویت' },
  { value: 'username', label: 'نام کاربری (صعودی)' },
  { value: '-username', label: 'نام کاربری (نزولی)' },
  { value: '-last_login', label: 'آخرین ورود (جدید به قدیم)' },
  { value: 'last_login', label: 'آخرین ورود (قدیم به جدید)' },
  { value: '-is_active', label: 'فعال‌ها اول' },
  { value: 'is_active', label: 'غیرفعال‌ها اول' },
]

function filtersToParams(
  filters: AppliedFilters,
  page: number,
  pageSize: number,
): Parameters<typeof listUsers>[0] {
  return {
    page,
    page_size: pageSize,
    search: filters.search.trim() || undefined,
    is_active: filters.is_active === '' ? undefined : filters.is_active === 'true',
    is_superuser: filters.is_superuser === '' ? undefined : filters.is_superuser === 'true',
    never_logged_in: filters.never_logged_in || undefined,
    ordering: filters.ordering || undefined,
  }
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

function BoolBadge({ value, trueLabel, falseLabel }: { value: boolean; trueLabel: string; falseLabel: string }) {
  return (
    <span className={`badge${value ? ' badge--yes' : ' badge--no'}`}>
      <span className="badge-dot" aria-hidden="true" />
      <span>{value ? trueLabel : falseLabel}</span>
    </span>
  )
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

type EditUserPanelProps = {
  user: UserListItem
  onClose: () => void
  onSaved: () => void
}

function EditUserPanel({ user, onClose, onSaved }: EditUserPanelProps) {
  const [username, setUsername] = useState(user.username)
  const [isSuperuser, setIsSuperuser] = useState(user.is_superuser)
  const [isActive, setIsActive] = useState(user.is_active)
  const [profileBusy, setProfileBusy] = useState(false)
  const [profileErrors, setProfileErrors] = useState<FieldErrors>({})
  const [profileNotice, setProfileNotice] = useState<{ variant: 'success' | 'error'; message: string } | null>(
    null,
  )

  const [newPassword, setNewPassword] = useState('')
  const [reNewPassword, setReNewPassword] = useState('')
  const [resetBusy, setResetBusy] = useState(false)
  const [resetErrors, setResetErrors] = useState<FieldErrors>({})
  const [resetClientErrors, setResetClientErrors] = useState<FieldErrors>({})
  const [resetNotice, setResetNotice] = useState<{ variant: 'success' | 'error'; message: string } | null>(
    null,
  )

  const [usernamePersianScript, setUsernamePersianScript] = useState(false)
  const [newPasswordPersianScript, setNewPasswordPersianScript] = useState(false)
  const [reNewPasswordPersianScript, setReNewPasswordPersianScript] = useState(false)

  const profileHasNonEnglishInput = usernamePersianScript
  const resetHasNonEnglishInput = newPasswordPersianScript || reNewPasswordPersianScript

  async function onProfileSubmit(event: FormEvent) {
    event.preventDefault()
    if (profileHasNonEnglishInput) {
      return
    }
    setProfileNotice(null)
    setProfileErrors({})
    setProfileBusy(true)
    try {
      await ensureCsrfCookie()
      await updateUser(user.uuid, {
        username: username.trim(),
        is_superuser: isSuperuser,
        is_active: isActive,
      })
      setProfileNotice({ variant: 'success', message: 'اطلاعات کاربر ذخیره شد.' })
      onSaved()
    } catch (error) {
      if (error instanceof ApiError && error.status === 400) {
        setProfileErrors(parseFieldErrors(error.body))
        const general = nonFieldErrors(error.body)
        if (general.length > 0) {
          setProfileNotice({ variant: 'error', message: general.join(' ') })
        }
      } else {
        setProfileNotice({
          variant: 'error',
          message: apiFailureMessage(error, 'ذخیرهٔ کاربر ناموفق بود.'),
        })
      }
    } finally {
      setProfileBusy(false)
    }
  }

  async function onResetSubmit(event: FormEvent) {
    event.preventDefault()
    if (resetHasNonEnglishInput) {
      return
    }
    setResetNotice(null)
    setResetErrors({})
    setResetClientErrors({})

    const client: FieldErrors = {}
    if (newPassword !== reNewPassword) {
      client.re_new_password = ['رمز عبور جدید و تکرار آن یکسان نیست.']
    }
    if (Object.keys(client).length > 0) {
      setResetClientErrors(client)
      return
    }

    setResetBusy(true)
    try {
      await ensureCsrfCookie()
      await resetUserPassword(user.uuid, {
        new_password: newPassword,
        re_new_password: reNewPassword,
      })
      setNewPassword('')
      setReNewPassword('')
      setResetNotice({ variant: 'success', message: 'رمز عبور کاربر بازنشانی شد.' })
    } catch (error) {
      if (error instanceof ApiError && error.status === 400) {
        setResetErrors(parseFieldErrors(error.body))
        const general = nonFieldErrors(error.body)
        if (general.length > 0) {
          setResetNotice({ variant: 'error', message: general.join(' ') })
        }
      } else {
        setResetNotice({
          variant: 'error',
          message: apiFailureMessage(error, 'بازنشانی رمز عبور ناموفق بود.'),
        })
      }
    } finally {
      setResetBusy(false)
    }
  }

  const resetFieldError = (field: string) =>
    firstFieldError(resetClientErrors, field) ?? firstFieldError(resetErrors, field)

  return (
    <Modal title={`ویرایش کاربر: ${user.username}`} onClose={onClose} wide>
      <form onSubmit={onProfileSubmit} className="stack-form" noValidate>
        <div className="field">
          <label htmlFor="edit-username">نام کاربری</label>
          <UsernameInput
            id="edit-username"
            required
            value={username}
            onChange={setUsername}
            onPersianScript={setUsernamePersianScript}
            autoComplete="username"
            aria-invalid={usernamePersianScript || fieldInvalidAttr(profileErrors, 'username') ? true : undefined}
            aria-describedby={usernamePersianScript ? 'edit-username-script-error' : undefined}
          />
          <FieldError
            id="edit-username-script-error"
            message={usernamePersianScript ? NON_ENGLISH_INPUT_MESSAGE : null}
          />
          <FieldError message={firstFieldError(profileErrors, 'username')} />
        </div>
        <div className="checkbox-field">
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={isSuperuser}
              onChange={(e) => setIsSuperuser(e.target.checked)}
            />
            <span>ادمین</span>
          </label>
        </div>
        <div className="checkbox-field">
          <label className="checkbox-label">
            <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
            <span>حساب فعال</span>
          </label>
        </div>
        {profileNotice ? (
          <FormNotice
            variant={profileNotice.variant}
            message={profileNotice.message}
            onDismiss={() => setProfileNotice(null)}
          />
        ) : null}
        <div className="form-actions">
          <button
            type="submit"
            className="btn btn-primary btn-inline"
            disabled={profileBusy || profileHasNonEnglishInput}
          >
            {profileBusy ? 'در حال ذخیره…' : 'ذخیره تغییرات'}
          </button>
        </div>
      </form>

      <hr className="modal-divider" />

      <h3 className="subsection-title">بازنشانی رمز عبور</h3>
      <form onSubmit={onResetSubmit} className="stack-form" noValidate>
        <div className="field">
          <label htmlFor="reset-new-password">رمز عبور جدید</label>
          <PasswordInput
            id="reset-new-password"
            autoComplete="new-password"
            required
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            onPersianScript={setNewPasswordPersianScript}
            aria-describedby={
              newPasswordPersianScript
                ? 'reset-new-password-script-error reset-new-password-hint'
                : 'reset-new-password-hint'
            }
            aria-invalid={newPasswordPersianScript || resetFieldError('new_password') ? true : undefined}
          />
          <FieldError
            id="reset-new-password-script-error"
            message={newPasswordPersianScript ? NON_ENGLISH_INPUT_MESSAGE : null}
          />
          <PasswordRequirementsHint id="reset-new-password-hint" />
          <FieldError message={resetFieldError('new_password')} />
        </div>
        <div className="field">
          <label htmlFor="reset-re-password">تکرار رمز عبور جدید</label>
          <PasswordInput
            id="reset-re-password"
            autoComplete="new-password"
            required
            value={reNewPassword}
            onChange={(e) => setReNewPassword(e.target.value)}
            onPersianScript={setReNewPasswordPersianScript}
            aria-describedby={reNewPasswordPersianScript ? 'reset-re-password-script-error' : undefined}
            aria-invalid={reNewPasswordPersianScript || resetFieldError('re_new_password') ? true : undefined}
          />
          <FieldError
            id="reset-re-password-script-error"
            message={reNewPasswordPersianScript ? NON_ENGLISH_INPUT_MESSAGE : null}
          />
          <FieldError message={resetFieldError('re_new_password')} />
        </div>
        {resetNotice ? (
          <FormNotice
            variant={resetNotice.variant}
            message={resetNotice.message}
            onDismiss={() => setResetNotice(null)}
          />
        ) : null}
        <div className="form-actions">
          <button
            type="submit"
            className="btn btn-outline btn-inline"
            disabled={resetBusy || resetHasNonEnglishInput}
          >
            {resetBusy ? 'در حال بازنشانی…' : 'بازنشانی رمز عبور'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

type AddUserPanelProps = {
  onClose: () => void
  onCreated: () => void
}

function AddUserPanel({ onClose, onCreated }: AddUserPanelProps) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [rePassword, setRePassword] = useState('')
  const [isSuperuser, setIsSuperuser] = useState(false)
  const [isActive, setIsActive] = useState(true)
  const [busy, setBusy] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [clientErrors, setClientErrors] = useState<FieldErrors>({})
  const [notice, setNotice] = useState<{ variant: 'success' | 'error'; message: string } | null>(null)

  const [usernamePersianScript, setUsernamePersianScript] = useState(false)
  const [passwordPersianScript, setPasswordPersianScript] = useState(false)
  const [rePasswordPersianScript, setRePasswordPersianScript] = useState(false)
  const hasNonEnglishInput = usernamePersianScript || passwordPersianScript || rePasswordPersianScript

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (hasNonEnglishInput) {
      return
    }
    setNotice(null)
    setFieldErrors({})
    setClientErrors({})

    const client: FieldErrors = {}
    if (password !== rePassword) {
      client.re_password = ['رمز عبور و تکرار آن یکسان نیست.']
    }
    if (Object.keys(client).length > 0) {
      setClientErrors(client)
      return
    }

    setBusy(true)
    try {
      await ensureCsrfCookie()
      await createUser({
        username: username.trim(),
        password,
        re_password: rePassword,
        is_superuser: isSuperuser,
        is_active: isActive,
      })
      setNotice({ variant: 'success', message: 'کاربر جدید ایجاد شد.' })
      onCreated()
      onClose()
    } catch (error) {
      if (error instanceof ApiError && error.status === 400) {
        setFieldErrors(parseFieldErrors(error.body))
        const general = nonFieldErrors(error.body)
        if (general.length > 0) {
          setNotice({ variant: 'error', message: general.join(' ') })
        }
      } else {
        setNotice({
          variant: 'error',
          message: apiFailureMessage(error, 'ایجاد کاربر ناموفق بود.'),
        })
      }
    } finally {
      setBusy(false)
    }
  }

  const mergedError = (field: string) =>
    firstFieldError(clientErrors, field) ?? firstFieldError(fieldErrors, field)

  const mergedInvalid = (field: string) => (mergedError(field) ? true : undefined)

  return (
    <Modal title="افزودن کاربر" onClose={onClose}>
      <form onSubmit={onSubmit} className="stack-form" noValidate>
        <div className="field">
          <label htmlFor="add-username">نام کاربری</label>
          <UsernameInput
            id="add-username"
            required
            value={username}
            onChange={setUsername}
            onPersianScript={setUsernamePersianScript}
            autoComplete="username"
            aria-invalid={usernamePersianScript || mergedInvalid('username') ? true : undefined}
            aria-describedby={usernamePersianScript ? 'add-username-script-error' : undefined}
          />
          <FieldError
            id="add-username-script-error"
            message={usernamePersianScript ? NON_ENGLISH_INPUT_MESSAGE : null}
          />
          <FieldError message={mergedError('username')} />
        </div>
        <div className="field">
          <label htmlFor="add-password">رمز عبور</label>
          <PasswordInput
            id="add-password"
            autoComplete="new-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onPersianScript={setPasswordPersianScript}
            aria-describedby={
              passwordPersianScript ? 'add-password-script-error add-password-hint' : 'add-password-hint'
            }
            aria-invalid={passwordPersianScript || mergedInvalid('password') ? true : undefined}
          />
          <FieldError
            id="add-password-script-error"
            message={passwordPersianScript ? NON_ENGLISH_INPUT_MESSAGE : null}
          />
          <PasswordRequirementsHint id="add-password-hint" />
          <FieldError message={mergedError('password')} />
        </div>
        <div className="field">
          <label htmlFor="add-re-password">تکرار رمز عبور</label>
          <PasswordInput
            id="add-re-password"
            autoComplete="new-password"
            required
            value={rePassword}
            onChange={(e) => setRePassword(e.target.value)}
            onPersianScript={setRePasswordPersianScript}
            aria-describedby={rePasswordPersianScript ? 'add-re-password-script-error' : undefined}
            aria-invalid={rePasswordPersianScript || mergedInvalid('re_password') ? true : undefined}
          />
          <FieldError
            id="add-re-password-script-error"
            message={rePasswordPersianScript ? NON_ENGLISH_INPUT_MESSAGE : null}
          />
          <FieldError message={mergedError('re_password')} />
        </div>
        <div className="checkbox-field">
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={isSuperuser}
              onChange={(e) => setIsSuperuser(e.target.checked)}
            />
            <span>ادمین</span>
          </label>
        </div>
        <div className="checkbox-field">
          <label className="checkbox-label">
            <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
            <span>حساب فعال</span>
          </label>
        </div>
        {notice ? (
          <FormNotice variant={notice.variant} message={notice.message} onDismiss={() => setNotice(null)} />
        ) : null}
        <div className="form-actions">
          <button type="submit" className="btn btn-primary btn-inline" disabled={busy || hasNonEnglishInput}>
            {busy ? 'در حال ایجاد…' : 'ایجاد کاربر'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

type DeleteConfirmProps = {
  user: UserListItem
  busy: boolean
  onCancel: () => void
  onConfirm: () => void
}

function DeleteConfirm({ user, busy, onCancel, onConfirm }: DeleteConfirmProps) {
  return (
    <Modal title="حذف کاربر" onClose={onCancel}>
      <p className="confirm-text">
        آیا از حذف این کاربر اطمینان دارید؟ این عملیات ممکن است قابل بازگشت نباشد.
      </p>
      <p className="confirm-text confirm-text--muted">
        کاربر: <strong>{user.username}</strong>
      </p>
      <div className="form-actions form-actions--split">
        <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={busy}>
          انصراف
        </button>
        <button type="button" className="btn btn-danger" onClick={onConfirm} disabled={busy}>
          {busy ? 'در حال حذف…' : 'حذف کاربر'}
        </button>
      </div>
    </Modal>
  )
}

export function UserManagementPage() {
  const { user: currentUser } = useAuth()
  const [rows, setRows] = useState<UserListItem[]>([])
  const [totalCount, setTotalCount] = useState(0)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE)
  const [appliedFilters, setAppliedFilters] = useState<AppliedFilters>(DEFAULT_FILTERS)
  const [draftFilters, setDraftFilters] = useState<AppliedFilters>(DEFAULT_FILTERS)
  const [loading, setLoading] = useState(true)
  const [listError, setListError] = useState<string | null>(null)

  const [editTarget, setEditTarget] = useState<UserListItem | null>(null)
  const [addOpen, setAddOpen] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<UserListItem | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteNotice, setDeleteNotice] = useState<{ variant: 'success' | 'error'; message: string } | null>(
    null,
  )

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize))

  const loadUsers = useCallback(async () => {
    setLoading(true)
    setListError(null)
    try {
      const data = await listUsers(filtersToParams(appliedFilters, page, pageSize))
      setRows(data.results)
      setTotalCount(data.count)
    } catch (error) {
      setListError(apiFailureMessage(error, 'بارگذاری فهرست کاربران ناموفق بود.'))
      setRows([])
      setTotalCount(0)
    } finally {
      setLoading(false)
    }
  }, [appliedFilters, page, pageSize])

  function applyFilters() {
    setPage(1)
    setAppliedFilters({ ...draftFilters })
  }

  function resetFilters() {
    setDraftFilters(DEFAULT_FILTERS)
    setAppliedFilters(DEFAULT_FILTERS)
    setPage(1)
  }

  useEffect(() => {
    void loadUsers()
  }, [loadUsers])

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [])

  async function confirmDelete() {
    if (!deleteTarget) {
      return
    }
    setDeleteBusy(true)
    setDeleteNotice(null)
    try {
      await ensureCsrfCookie()
      await deleteUser(deleteTarget.uuid)
      setDeleteTarget(null)
      setDeleteNotice({ variant: 'success', message: 'کاربر با موفقیت حذف شد.' })
      if (rows.length === 1 && page > 1) {
        setPage((p) => p - 1)
      } else {
        await loadUsers()
      }
    } catch (error) {
      setDeleteNotice({
        variant: 'error',
        message: apiFailureMessage(error, 'حذف کاربر ناموفق بود.'),
      })
      setDeleteTarget(null)
    } finally {
      setDeleteBusy(false)
    }
  }

  const isSelf = (row: UserListItem) =>
    currentUser?.uuid != null && row.uuid === currentUser.uuid

  return (
    <main className="page page--wide">
      <header className="dashboard-header">
        <p className="breadcrumb">
          <Link to="/">داشبورد</Link>
          <span aria-hidden="true"> / </span>
          <span>مدیریت کاربران</span>
        </p>
        <h1 className="page-title">مدیریت کاربران</h1>
       
      </header>

      <section className="card monitor-filters" aria-label="فیلترها">
      <div className="users-toolbar stations-toolbar">
        <div className="users-toolbar-filters" role="search">
          <div className="filter-field">
            <label htmlFor="user-search">جستجو</label>
            <input
              id="user-search"
              type="search"
              placeholder="نام کاربری"
              value={draftFilters.search}
              onChange={(e) => setDraftFilters((f) => ({ ...f, search: e.target.value }))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  applyFilters()
                }
              }}
            />
          </div>
          <div className="filter-field">
            <label htmlFor="user-is-active">وضعیت حساب</label>
            <select
              id="user-is-active"
              value={draftFilters.is_active}
              onChange={(e) =>
                setDraftFilters((f) => ({
                  ...f,
                  is_active: e.target.value as AppliedFilters['is_active'],
                }))
              }
            >
              <option value="">همه</option>
              <option value="true">فعال</option>
              <option value="false">غیرفعال</option>
            </select>
          </div>
          <div className="filter-field">
            <label htmlFor="user-is-superuser">ادمین</label>
            <select
              id="user-is-superuser"
              value={draftFilters.is_superuser}
              onChange={(e) =>
                setDraftFilters((f) => ({
                  ...f,
                  is_superuser: e.target.value as AppliedFilters['is_superuser'],
                }))
              }
            >
              <option value="">همه</option>
              <option value="true">بله</option>
              <option value="false">خیر</option>
            </select>
          </div>
          <div className="filter-field">
            <label htmlFor="user-ordering">مرتب‌سازی</label>
            <select
              id="user-ordering"
              value={draftFilters.ordering}
              onChange={(e) => setDraftFilters((f) => ({ ...f, ordering: e.target.value }))}
            >
              {ORDERING_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div className="users-toolbar-actions">
            <button type="button" className="btn btn-outline btn-sm" onClick={applyFilters}>
              اعمال
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={resetFilters}>
              پاک کردن
            </button>
          </div>
        </div>
        <button
          type="button"
          className="btn btn-primary btn-sm btn-inline users-toolbar-add"
          onClick={() => setAddOpen(true)}
        >
          افزودن کاربر جدید
        </button>
      </div>
      </section>

      {listError ? (
        <FormNotice variant="error" message={listError} onDismiss={() => setListError(null)} />
      ) : null}
      {deleteNotice ? (
        <FormNotice
          variant={deleteNotice.variant}
          message={deleteNotice.message}
          onDismiss={() => setDeleteNotice(null)}
        />
      ) : null}

      <div className="table-card card">
        {!loading ? (
          <div className="table-card__pagination-wrap">
            <TablePagination
              idPrefix="users"
              ariaLabel="صفحه‌بندی کاربران"
              page={page}
              totalPages={totalPages}
              totalCount={totalCount}
              pageSize={pageSize}
              recordLabel="کاربر"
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
        ) : rows.length === 0 ? (
          <p className="table-empty" role="status">
            کاربری یافت نشد.
          </p>
        ) : (
          <table className="data-table data-table--users">
              <thead>
                <tr>
                  <th scope="col">نام کاربری</th>
                  <th scope="col">وضعیت حساب</th>
                  <th scope="col">ادمین</th>
                  <th scope="col">آخرین ورود</th>
                  <th scope="col">تاریخ عضویت</th>
                  <th scope="col">
                    <span className="sr-only">عملیات</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const self = isSelf(row)
                  return (
                    <tr key={row.uuid} className={self ? 'row--current-user' : undefined}>
                      <td>{row.username}</td>
                      <td>
                        <BoolBadge value={row.is_active} trueLabel="فعال" falseLabel="غیرفعال" />
                      </td>
                      <td>
                        <BoolBadge value={row.is_superuser} trueLabel="بله" falseLabel="خیر" />
                      </td>
                      <td>
                        <DateTimeCell value={row.last_login} />
                      </td>
                      <td>
                        <DateTimeCell value={row.date_joined} />
                      </td>
                      <td>
                        <div className="table-actions">
                          <button
                            type="button"
                            className="btn btn-table-edit btn-sm"
                            disabled={self}
                            title={self ? 'نمی‌توانید حساب خود را ویرایش کنید.' : undefined}
                            onClick={() => setEditTarget(row)}
                          >
                            ویرایش
                          </button>
                          <button
                            type="button"
                            className="btn btn-table-delete btn-sm"
                            disabled={self}
                            title={self ? 'نمی‌توانید حساب خود را حذف کنید.' : undefined}
                            onClick={() => setDeleteTarget(row)}
                          >
                            حذف
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
        )}

      </div>

      {editTarget ? (
        <EditUserPanel
          user={editTarget}
          onClose={() => setEditTarget(null)}
          onSaved={() => void loadUsers()}
        />
      ) : null}
      {addOpen ? (
        <AddUserPanel onClose={() => setAddOpen(false)} onCreated={() => void loadUsers()} />
      ) : null}
      {deleteTarget ? (
        <DeleteConfirm
          user={deleteTarget}
          busy={deleteBusy}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => void confirmDelete()}
        />
      ) : null}
    </main>
  )
}
