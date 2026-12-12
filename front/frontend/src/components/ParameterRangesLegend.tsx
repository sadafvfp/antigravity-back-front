import { useId, useState } from 'react'

import {
  formatParameterRange,
  PARAMETER_ACCEPTABLE_RANGES,
} from '../utils/parameterRanges'

const TITLE = 'بازه مجاز هر پارامتر'

export function ParameterRangesLegend() {
  const [open, setOpen] = useState(true)
  const bodyId = useId()

  return (
    <section
      className={`param-ranges-legend card${open ? '' : ' param-ranges-legend--collapsed'}`}
      aria-label={TITLE}
    >
      <div className="history-filters__bar param-ranges-legend__bar">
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
            {open ? `بستن ${TITLE}` : `نمایش ${TITLE}`}
          </span>
        </button>
        {!open ? <span className="history-filters__bar-label">{TITLE}</span> : null}
      </div>
      <div id={bodyId} className="param-ranges-legend-body">
        <h2 className="param-ranges-legend-title">{TITLE}</h2>
        <ul className="param-ranges-legend-row">
          {PARAMETER_ACCEPTABLE_RANGES.map((item) => (
            <li key={item.key} className="param-ranges-legend-item">
              <span className="param-ranges-legend-label">{item.label}</span>
              <span className="param-ranges-legend-range" dir="ltr">
                {formatParameterRange(item.min, item.max)}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
