import type { StationCsvFile } from '../../api/csvReports'
import { formatFileSize, isoDateToJalaali } from '../../utils/csvReports'
import { IconCsvSheet, IconDownload, IconSpinner } from './CsvIcons'

type CsvFileListProps = {
  files: StationCsvFile[]
  downloadingKey: string | null
  onDownload: (file: StationCsvFile) => void
}

export function CsvFileList({ files, downloadingKey, onDownload }: CsvFileListProps) {
  return (
    <ul className="csv-file-list" aria-label="فهرست فایل‌های CSV">
      {files.map((file) => {
        const fileKey = `${file.date}:${file.filename}`
        const isDownloading = downloadingKey === fileKey
        const jalaaliDate = isoDateToJalaali(file.date)
        const formattedSize = formatFileSize(file.size_bytes)

        return (
          <li key={fileKey} className="csv-file-list__item">
            <button
              type="button"
              className={`csv-file-row${isDownloading ? ' csv-file-row--busy' : ''}`}
              disabled={isDownloading}
              aria-busy={isDownloading}
              aria-label={`دانلود فایل ${file.filename}`}
              onClick={() => onDownload(file)}
            >
              <span className="csv-file-row__icon-wrap" aria-hidden="true">
                <IconCsvSheet className="csv-file-row__icon" />
              </span>

              <span className="csv-file-row__info">
                <span className="csv-file-row__name" dir="ltr" title={file.filename}>
                  {file.filename}
                </span>
                <span className="csv-file-row__meta">
                  <span className="csv-file-row__tag" dir="ltr">
                    CSV
                  </span>
                  {formattedSize !== '—' ? (
                    <>
                      <span className="csv-file-row__dot" aria-hidden="true">
                        ·
                      </span>
                      <span className="csv-file-row__meta-value" dir="ltr">
                        {formattedSize}
                      </span>
                    </>
                  ) : null}
                  {file.date ? (
                    <>
                      <span className="csv-file-row__dot" aria-hidden="true">
                        ·
                      </span>
                      <span className="csv-file-row__date">
                        <span>تاریخ:</span>{' '}
                        <span className="csv-file-row__meta-value" dir="ltr">
                          {file.date}
                        </span>
                        {jalaaliDate ? (
                          <span className="csv-file-row__jalaali" dir="ltr">
                            ({jalaaliDate})
                          </span>
                        ) : null}
                      </span>
                    </>
                  ) : null}
                </span>
              </span>

              <span className="csv-file-row__download">
                {isDownloading ? (
                  <>
                    <IconSpinner className="csv-file-row__download-icon csv-spin" />
                    <span className="csv-file-row__download-label">در حال دانلود…</span>
                  </>
                ) : (
                  <>
                    <IconDownload className="csv-file-row__download-icon" />
                    <span className="csv-file-row__download-label">دانلود</span>
                  </>
                )}
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}
