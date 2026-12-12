import { useId, useState } from 'react'

import { AQI_CATEGORIES } from '../utils/aqi'

export function AqiLegend() {
  const [open, setOpen] = useState(true)
  const bodyId = useId()

  return (
    <section
      className={`aqi-legend card${open ? '' : ' aqi-legend--collapsed'}`}
      aria-label="راهنمای شاخص کیفیت هوا"
    >
      <div className="history-filters__bar aqi-legend__bar">
        <button
          type="button"
          className="history-filters-toggle"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((value) => !value)}
        >
          <span
            className={`history-filters-toggle__chevron${
              open ? ' history-filters-toggle__chevron--open' : ''
            }`}
            aria-hidden="true"
          />
          <span className="visually-hidden">
            {open ? 'بستن راهنمای AQI' : 'نمایش راهنمای AQI'}
          </span>
        </button>
        {!open ? <span className="history-filters__bar-label">راهنمای AQI</span> : null}
      </div>
      <div id={bodyId} className="aqi-legend-body">
        <h2 className="aqi-legend-title">راهنمای AQI</h2>
        <ul className="aqi-legend-grid">
          {AQI_CATEGORIES.map((cat) => (
            <li
              key={cat.label}
              className="aqi-legend-item"
              style={{ background: cat.bg, color: cat.text }}
            >
             
              <span className="aqi-legend-range" dir="ltr">
                {cat.min}–{cat.max === 500 ? '500' : cat.max}
              </span>
              <span className="aqi-legend-label">{cat.label}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
