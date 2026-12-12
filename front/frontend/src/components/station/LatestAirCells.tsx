import { aqiCategoryForValue } from '../../utils/aqi'

export function AqiStatusCell({ aqi }: { aqi: number | null | undefined }) {
  const category = aqiCategoryForValue(aqi ?? null)
  if (category == null) {
    return <span className="aqi-status aqi-status--unknown">نامشخص</span>
  }
  return (
    <span
      className="aqi-status"
      style={{ background: category.bg, color: category.text }}
    >
      {category.label}
      {aqi != null ? (
        <span className="aqi-status-value" dir="ltr">
          {' '}
          ({aqi})
        </span>
      ) : null}
    </span>
  )
}

export function ConnectionBadge({ status }: { status: 'online' | 'offline' }) {
  const online = status === 'online'
  return (
    <span
      className={`conn-badge${online ? ' conn-badge--online' : ' conn-badge--offline'}`}
      title={online ? 'آنلاین' : 'آفلاین'}
    >
      <span className="conn-badge-ring" aria-hidden="true">
        <span className="conn-badge-dot" />
      </span>
      <span>{online ? 'آنلاین' : 'آفلاین'}</span>
    </span>
  )
}
