import { IconInfoCircle } from './CsvIcons'

export function CsvRetentionBanner() {
  return (
    <aside className="csv-retention-banner" role="note" aria-label="سیاست نگهداری فایل‌های CSV">
      <span className="csv-retention-banner__icon-wrap" aria-hidden="true">
        <IconInfoCircle className="csv-retention-banner__icon" />
      </span>
      <div className="csv-retention-banner__body">
        <p className="csv-retention-banner__title">نکته مهم</p>
        <p className="csv-retention-banner__text">
          توجه: برای هر ایستگاه، فقط ۹۰ فایل <bdi dir="ltr">CSV</bdi> آخر نگهداری می‌شود و
          فایل‌های قدیمی‌تر به‌صورت خودکار حذف خواهند شد.
        </p>
      </div>
    </aside>
  )
}
