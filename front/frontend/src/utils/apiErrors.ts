import { ApiError } from '../api/client'

/** Network failures and HTTP 5xx — show the dedicated server error page. */
export function isServerConnectionFailure(error: unknown): boolean {
  if (!(error instanceof ApiError)) {
    return false
  }
  if (error.kind === 'network') {
    return true
  }
  return error.status >= 500 && error.status <= 599
}

export const SERVER_ERROR_MESSAGE =
  'خطا در ارتباط با سرور. اتصال شبکه یا وضعیت سرویس را بررسی کنید.'
