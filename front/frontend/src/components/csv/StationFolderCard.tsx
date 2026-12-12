import { Link } from 'react-router-dom'

import type { DeviceInfoRecord } from '../../api/stations'
import { stationSecondaryLabel } from '../../utils/csvReports'
import { IconFolder } from './CsvIcons'

type StationFolderCardProps = {
  station: DeviceInfoRecord
}

export function StationFolderCard({ station }: StationFolderCardProps) {
  const secondary = stationSecondaryLabel(station)
  const targetUrl = `/csv-reports/${encodeURIComponent(station.slug)}`

  return (
    <Link
      to={targetUrl}
      className="card csv-folder-card"
      aria-label={`مشاهده فایل‌های CSV ایستگاه ${station.slug} با شناسه دستگاه ${station.device_id}`}
    >
      <div className="csv-folder-card__top">
        <span className="csv-folder-card__icon-wrap" aria-hidden="true">
          <IconFolder className="csv-folder-card__icon" />
        </span>
        <span className="csv-folder-card__device-pill" dir="ltr">
          Device ID: {station.device_id}
        </span>
      </div>

      <div className="csv-folder-card__content">
        <h2 className="csv-folder-card__slug" title={station.slug}>
          <bdi>{station.slug}</bdi>
        </h2>
        {secondary ? (
          <p className="csv-folder-card__subtitle" title={secondary}>
            {secondary}
          </p>
        ) : null}
      </div>

      <span className="csv-folder-card__action" aria-hidden="true">
        <span>مشاهده فایل‌ها</span>
        <span className="csv-folder-card__arrow">←</span>
      </span>
    </Link>
  )
}
