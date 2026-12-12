import type { OspmThreeMinuteDeleteResult } from '../../api/stations'

export function ospmDeleteSuccessMessage(result: OspmThreeMinuteDeleteResult): string {
  let message = `${result.deleted_count} رکورد حذف شد.`
  if (result.aggregate_refresh === 'pending') {
    message += ' به‌روزرسانی تجمیع‌های پیوسته در صف است؛ ممکن است گزارش‌های تجمیعی بلافاصله به‌روز نشوند.'
  }
  return message
}
