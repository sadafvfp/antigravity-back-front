import { useEffect, useId, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'

import { changePassword, updateProfileUsername } from '../api/accounts'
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
import { PasswordRequirementsHint } from '../components/PasswordRequirementsHint'
import { UsernameInput } from '../components/UsernameInput'
import { NON_ENGLISH_INPUT_MESSAGE } from '../utils/scriptInput'

function apiFailureMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    if (error.kind === 'network') {
      return error.message
    }
    if (error.kind === 'unauthorized') {
      return error.message
    }
    if (error.kind === 'csrf') {
      return error.message
    }
    if (error.kind === 'forbidden') {
      return error.message
    }
    const general = nonFieldErrors(error.body)
    if (general.length > 0) {
      return general.join(' ')
    }
  }
  return fallback
}

export function ProfilePage() {
  const { user, status, refreshUser } = useAuth()
  const usernameFieldId = useId()
  const usernameErrorId = `${usernameFieldId}-error`
  const newPasswordHintId = useId()

  const [username, setUsername] = useState('')
  const [usernameBusy, setUsernameBusy] = useState(false)
  const [usernameFieldErrors, setUsernameFieldErrors] = useState<FieldErrors>({})
  const [usernameNotice, setUsernameNotice] = useState<{ variant: 'success' | 'error'; message: string } | null>(
    null,
  )

  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [reNewPassword, setReNewPassword] = useState('')
  const [passwordBusy, setPasswordBusy] = useState(false)
  const [passwordFieldErrors, setPasswordFieldErrors] = useState<FieldErrors>({})
  const [passwordClientErrors, setPasswordClientErrors] = useState<FieldErrors>({})
  const [passwordNotice, setPasswordNotice] = useState<{ variant: 'success' | 'error'; message: string } | null>(
    null,
  )

  const [usernamePersianScript, setUsernamePersianScript] = useState(false)
  const [currentPasswordPersianScript, setCurrentPasswordPersianScript] = useState(false)
  const [newPasswordPersianScript, setNewPasswordPersianScript] = useState(false)
  const [reNewPasswordPersianScript, setReNewPasswordPersianScript] = useState(false)

  const usernameHasNonEnglishInput = usernamePersianScript
  const passwordHasNonEnglishInput =
    currentPasswordPersianScript || newPasswordPersianScript || reNewPasswordPersianScript

  useEffect(() => {
    if (user?.username) {
      setUsername(user.username)
    }
  }, [user?.username])

  async function onUsernameSubmit(event: FormEvent) {
    event.preventDefault()
    if (usernameHasNonEnglishInput) {
      return
    }
    setUsernameNotice(null)
    setUsernameFieldErrors({})
    setUsernameBusy(true)
    try {
      await ensureCsrfCookie()
      await updateProfileUsername(username.trim())
      await refreshUser()
      setUsernameNotice({ variant: 'success', message: 'نام کاربری با موفقیت به‌روزرسانی شد.' })
    } catch (error) {
      if (error instanceof ApiError && error.status === 400) {
        setUsernameFieldErrors(parseFieldErrors(error.body))
        const general = nonFieldErrors(error.body)
        if (general.length > 0) {
          setUsernameNotice({ variant: 'error', message: general.join(' ') })
        }
      } else {
        setUsernameNotice({
          variant: 'error',
          message: apiFailureMessage(error, 'به‌روزرسانی نام کاربری ناموفق بود.'),
        })
      }
    } finally {
      setUsernameBusy(false)
    }
  }

  async function onPasswordSubmit(event: FormEvent) {
    event.preventDefault()
    if (passwordHasNonEnglishInput) {
      return
    }
    setPasswordNotice(null)
    setPasswordFieldErrors({})
    setPasswordClientErrors({})

    const client: FieldErrors = {}
    if (newPassword !== reNewPassword) {
      client.re_new_password = ['رمز عبور جدید و تکرار آن یکسان نیست.']
    }
    if (Object.keys(client).length > 0) {
      setPasswordClientErrors(client)
      return
    }

    setPasswordBusy(true)
    try {
      await ensureCsrfCookie()
      await changePassword({
        current_password: currentPassword,
        new_password: newPassword,
        re_new_password: reNewPassword,
      })
      setCurrentPassword('')
      setNewPassword('')
      setReNewPassword('')
      setPasswordNotice({ variant: 'success', message: 'رمز عبور با موفقیت تغییر کرد.' })
    } catch (error) {
      if (error instanceof ApiError && error.status === 400) {
        setPasswordFieldErrors(parseFieldErrors(error.body))
        const general = nonFieldErrors(error.body)
        if (general.length > 0) {
          setPasswordNotice({ variant: 'error', message: general.join(' ') })
        }
      } else {
        setPasswordNotice({
          variant: 'error',
          message: apiFailureMessage(error, 'تغییر رمز عبور ناموفق بود.'),
        })
      }
    } finally {
      setPasswordBusy(false)
    }
  }

  const usernameError = firstFieldError(usernameFieldErrors, 'username')
  const usernameScriptErrorId = `${usernameFieldId}-script-error`
  const passwordErrors = (field: string) =>
    firstFieldError(passwordClientErrors, field) ?? firstFieldError(passwordFieldErrors, field)

  if (status !== 'authenticated' || !user) {
    return (
      <main className="page">
        <p className="status-message" role="status">
          در حال بارگذاری پروفایل…
        </p>
      </main>
    )
  }

  return (
    <main className="page">
      <header className="dashboard-header">
        <p className="breadcrumb">
          <Link to="/">داشبورد</Link>
          <span aria-hidden="true"> / </span>
          <span>پروفایل</span>
        </p>
        <h1 className="page-title">پروفایل</h1>
        <p className="lead">نام کاربری و رمز عبور حساب خود را مدیریت کنید.</p>
      </header>

      <div className="profile-grid">
        <section className="card" aria-labelledby="profile-username-title">
          <h2 id="profile-username-title" className="section-title">
            نام کاربری
          </h2>
          <form onSubmit={onUsernameSubmit} noValidate>
            <div className="field">
              <label htmlFor={usernameFieldId}>نام کاربری</label>
              <UsernameInput
                id={usernameFieldId}
                name="username"
                autoComplete="username"
                required
                value={username}
                onChange={setUsername}
                onPersianScript={setUsernamePersianScript}
                aria-invalid={
                  usernamePersianScript || fieldInvalidAttr(usernameFieldErrors, 'username') ? true : undefined
                }
                aria-describedby={
                  [usernamePersianScript ? usernameScriptErrorId : null, usernameError ? usernameErrorId : null]
                    .filter(Boolean)
                    .join(' ') || undefined
                }
              />
              <FieldError
                id={usernameScriptErrorId}
                message={usernamePersianScript ? NON_ENGLISH_INPUT_MESSAGE : null}
              />
              <FieldError id={usernameErrorId} message={usernameError} />
            </div>
            {usernameNotice ? (
              <FormNotice
                variant={usernameNotice.variant}
                message={usernameNotice.message}
                onDismiss={() => setUsernameNotice(null)}
              />
            ) : null}
            <button
              type="submit"
              className="btn btn-primary btn-inline"
              disabled={usernameBusy || usernameHasNonEnglishInput}
            >
              {usernameBusy ? 'در حال ذخیره…' : 'ذخیره نام کاربری'}
            </button>
          </form>
        </section>

        <section className="card" aria-labelledby="profile-password-title">
          <h2 id="profile-password-title" className="section-title">
            تغییر رمز عبور
          </h2>
          <form onSubmit={onPasswordSubmit} noValidate>
            <div className="field">
              <label htmlFor="current-password">رمز عبور فعلی</label>
              <PasswordInput
                id="current-password"
                name="current_password"
                autoComplete="current-password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                onPersianScript={setCurrentPasswordPersianScript}
                aria-describedby={currentPasswordPersianScript ? 'current-password-script-error' : undefined}
                aria-invalid={currentPasswordPersianScript || passwordErrors('current_password') ? true : undefined}
              />
              <FieldError
                id="current-password-script-error"
                message={currentPasswordPersianScript ? NON_ENGLISH_INPUT_MESSAGE : null}
              />
              <FieldError message={passwordErrors('current_password')} />
            </div>
            <div className="field">
              <label htmlFor="new-password">رمز عبور جدید</label>
              <PasswordInput
                id="new-password"
                name="new_password"
                autoComplete="new-password"
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                onPersianScript={setNewPasswordPersianScript}
                aria-invalid={newPasswordPersianScript || passwordErrors('new_password') ? true : undefined}
                aria-describedby={
                  newPasswordPersianScript
                    ? `new-password-script-error ${newPasswordHintId}`
                    : newPasswordHintId
                }
              />
              <FieldError
                id="new-password-script-error"
                message={newPasswordPersianScript ? NON_ENGLISH_INPUT_MESSAGE : null}
              />
              <PasswordRequirementsHint id={newPasswordHintId} />
              <FieldError message={passwordErrors('new_password')} />
            </div>
            <div className="field">
              <label htmlFor="re-new-password">تکرار رمز عبور جدید</label>
              <PasswordInput
                id="re-new-password"
                name="re_new_password"
                autoComplete="new-password"
                required
                value={reNewPassword}
                onChange={(e) => setReNewPassword(e.target.value)}
                onPersianScript={setReNewPasswordPersianScript}
                aria-describedby={reNewPasswordPersianScript ? 're-new-password-script-error' : undefined}
                aria-invalid={reNewPasswordPersianScript || passwordErrors('re_new_password') ? true : undefined}
              />
              <FieldError
                id="re-new-password-script-error"
                message={reNewPasswordPersianScript ? NON_ENGLISH_INPUT_MESSAGE : null}
              />
              <FieldError message={passwordErrors('re_new_password')} />
            </div>
            {passwordNotice ? (
              <FormNotice
                variant={passwordNotice.variant}
                message={passwordNotice.message}
                onDismiss={() => setPasswordNotice(null)}
              />
            ) : null}
            <button
              type="submit"
              className="btn btn-primary btn-inline"
              disabled={passwordBusy || passwordHasNonEnglishInput}
            >
              {passwordBusy ? 'در حال تغییر…' : 'تغییر رمز عبور'}
            </button>
          </form>
        </section>
      </div>
    </main>
  )
}
