export const DEFAULT_PAGE_SIZE = 10

/** Default page size for station history table. */
export const HISTORY_DEFAULT_PAGE_SIZE = 50

export const PAGE_SIZE_OPTIONS = [5, 10, 50, 100] as const

export type TablePaginationProps = {
  idPrefix: string
  ariaLabel: string
  page: number
  totalPages: number
  totalCount: number
  pageSize: number
  /** Singular noun for counts, e.g. «کاربر» or «ایستگاه» */
  recordLabel: string
  onPageChange: (page: number) => void
  onPageSizeChange: (pageSize: number) => void
  /** Disables navigation while data is loading (keeps layout stable). */
  disabled?: boolean
}

const PAGE_SIZE_LABELS: Record<(typeof PAGE_SIZE_OPTIONS)[number], string> = {
  5: '5',
  10: '10',
  50: '50',
  100: '100',
}

export function TablePagination({
  idPrefix,
  ariaLabel,
  page,
  totalPages,
  totalCount,
  pageSize,
  recordLabel,
  onPageChange,
  onPageSizeChange,
  disabled = false,
}: TablePaginationProps) {
  const safePage = Math.min(Math.max(1, page), totalPages)

  return (
    <nav className="table-pagination card" aria-label={ariaLabel} aria-busy={disabled}>
      <div className="table-pagination__nav">
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={disabled || safePage <= 1}
          onClick={() => onPageChange(Math.max(1, safePage - 1))}
        >
          قبلی
        </button>
        <span className="table-pagination__info">
          صفحه {safePage} از {totalPages} ({totalCount} {recordLabel})
        </span>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={disabled || safePage >= totalPages}
          onClick={() => onPageChange(Math.min(totalPages, safePage + 1))}
        >
          بعدی
        </button>
      </div>
      <div className="table-pagination__size">
        <label htmlFor={`${idPrefix}-page-size`}>تعداد در صفحه</label>
        <select
          id={`${idPrefix}-page-size`}
          value={pageSize}
          disabled={disabled}
          onChange={(e) => {
            onPageSizeChange(Number(e.target.value))
          }}
        >
          {PAGE_SIZE_OPTIONS.map((size) => (
            <option key={size} value={size}>
              {PAGE_SIZE_LABELS[size]}
            </option>
          ))}
        </select>
      </div>
    </nav>
  )
}
