import { useState } from 'react'

import { deleteOspmThreeMinuteRecords } from '../../api/stations'
import { ApiError, ensureCsrfCookie } from '../../api/client'
import { nonFieldErrors } from '../../api/validation'
import { Modal } from '../Modal'
import { ospmDeleteSuccessMessage } from './ospmDeleteMessages'

type Props = {
  deviceId: number
  createdDatetime: string
  /** OSPM row status for deletion API (`0` production, `2` suspicious). */
  deletionStatus: string
  disabled?: boolean
  onDeleted: (message: string) => void
  onError: (message: string) => void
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

export function OspmRecordDeleteButton({
  deviceId,
  createdDatetime,
  deletionStatus,
  disabled,
  onDeleted,
  onError,
}: Props) {
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  async function onConfirm() {
    setBusy(true)
    try {
      await ensureCsrfCookie()
      const result = await deleteOspmThreeMinuteRecords(
        deviceId,
        {
          created_datetime: createdDatetime,
        },
        deletionStatus,
      )
      setConfirmOpen(false)
      onDeleted(ospmDeleteSuccessMessage(result))
    } catch (err) {
      onError(failureMessage(err, 'حذف رکورد ناموفق بود.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <button
        type="button"
        className="btn btn-table-delete btn-sm"
        disabled={disabled || busy}
        onClick={() => setConfirmOpen(true)}
        aria-label="حذف این رکورد"
      >
        حذف
      </button>
      {confirmOpen ? (
        <Modal title="حذف رکورد" onClose={() => !busy && setConfirmOpen(false)}>
          <p className="confirm-text">
            آیا از حذف این رکورد اطمینان دارید؟ این عملیات قابل بازگشت نیست.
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
              onClick={() => void onConfirm()}
            >
              {busy ? 'در حال حذف…' : 'حذف'}
            </button>
          </div>
        </Modal>
      ) : null}
    </>
  )
}
