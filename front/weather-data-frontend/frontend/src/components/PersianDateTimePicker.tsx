import { useEffect, useMemo, useRef, useState } from 'react'

import {
  clampHour,
  granularityTimeRules,
  normalizeThreeMinute,
  pad2,
  parseTimePart,
} from '../utils/granularityTime'
import type { HistoryDailySensor, HistoryGranularity } from '../utils/historyDatetime'
import { snapDateForGranularity } from '../utils/historyDatetime'
import {
  dateToJalaali,
  formatJalaaliDateInput,
  jalaaliMonthLength,
  jalaaliToGregorianDate,
  toGregorian,
} from '../utils/jalaali'

const JALAALI_MONTH_NAMES = [
  'فروردین',
  'اردیبهشت',
  'خرداد',
  'تیر',
  'مرداد',
  'شهریور',
  'مهر',
  'آبان',
  'آذر',
  'دی',
  'بهمن',
  'اسفند',
] as const

const WEEKDAY_LABELS = ['ش', 'ی', 'د', 'س', 'چ', 'پ', 'ج'] as const

export type PersianDateTimePickerProps = {
  id: string
  label: string
  value: Date
  granularity: HistoryGranularity
  /** When granularity is `daily`, particle history uses 11:00 snap (backend bucket label). */
  dailySensor?: HistoryDailySensor
  onChange: (date: Date) => void
  /** Inclusive range highlight (typically draft start/end from parent). */
  rangeStart?: Date | null
  rangeEnd?: Date | null
  /** Which bound this picker edits — affects primary selection styling. */
  pickerRole?: 'start' | 'end'
}

function dayKey(jy: number, jm: number, jd: number): string {
  return `${jy}-${jm}-${jd}`
}

function dateDayKey(date: Date): string {
  const { jy, jm, jd } = dateToJalaali(date)
  return dayKey(jy, jm, jd)
}

function weekdayOffsetSaturdayFirst(jy: number, jm: number): number {
  const { gy, gm, gd } = toGregorian(jy, jm, 1)
  const dow = new Date(gy, gm - 1, gd).getDay()
  return (dow + 1) % 7
}

function composeDate(
  jy: number,
  jm: number,
  jd: number,
  hour: number,
  minute: number,
  granularity: HistoryGranularity,
  dailySensor: HistoryDailySensor,
): Date {
  const safeDay = Math.min(jd, jalaaliMonthLength(jy, jm))
  const raw = jalaaliToGregorianDate(jy, jm, safeDay, hour, minute)
  return snapDateForGranularity(raw, granularity, dailySensor)
}

type TimeSpinProps = {
  id: string
  label: string
  value: number
  editable: boolean
  showSteppers: boolean
  onCommit: (next: number) => void
  onStep: (delta: number) => void
  max: number
}

function TimeSpin({
  id,
  label,
  value,
  editable,
  showSteppers,
  onCommit,
  onStep,
  max,
}: TimeSpinProps) {
  const formatted = pad2(value)
  const [draft, setDraft] = useState(formatted)

  useEffect(() => {
    setDraft(pad2(value))
  }, [value])

  return (
    <div className={`pdp-time-slot${showSteppers ? ' pdp-time-slot--stepped' : ''}`}>
      <label className="pdp-time-slot-label" htmlFor={id}>
        {label}
      </label>
      <div className="pdp-time-slot-body">
        {showSteppers ? (
          <button type="button" className="pdp-step" aria-label={`کاهش ${label}`} onClick={() => onStep(-1)}>
            −
          </button>
        ) : null}
        <input
          id={id}
          type="text"
          inputMode="numeric"
          className={`pdp-time-input${editable ? '' : ' pdp-time-input--fixed'}`}
          dir="ltr"
          value={editable ? draft : formatted}
          readOnly={!editable}
          aria-readonly={!editable}
          tabIndex={editable ? 0 : -1}
          onChange={(e) => {
            if (!editable) {
              return
            }
            setDraft(e.target.value.replace(/[^\d]/g, '').slice(0, 2))
          }}
          onBlur={() => {
            if (!editable) {
              return
            }
            const parsed = parseTimePart(draft, max)
            if (parsed == null) {
              setDraft(formatted)
              return
            }
            onCommit(parsed)
          }}
        />
        {showSteppers ? (
          <button type="button" className="pdp-step" aria-label={`افزایش ${label}`} onClick={() => onStep(1)}>
            +
          </button>
        ) : null}
      </div>
    </div>
  )
}

function formatPickerSummary(
  date: Date,
  granularity: HistoryGranularity,
  dailySensor: HistoryDailySensor,
): string {
  const snapped = snapDateForGranularity(date, granularity, dailySensor)
  const { jy, jm, jd } = dateToJalaali(snapped)
  const rules = granularityTimeRules(granularity, dailySensor)
  const h = rules.hourEditable ? snapped.getHours() : rules.fixedHour
  const m = rules.minuteEditable ? snapped.getMinutes() : rules.fixedMinute
  return `${formatJalaaliDateInput(jy, jm, jd)}  ${pad2(h)}:${pad2(m)}:00`
}

export function PersianDateTimePicker({
  id,
  label,
  value,
  granularity,
  dailySensor = 'particles',
  onChange,
  rangeStart,
  rangeEnd,
  pickerRole = 'start',
}: PersianDateTimePickerProps) {
  const snapped = snapDateForGranularity(value, granularity, dailySensor)
  const rules = granularityTimeRules(granularity, dailySensor)
  const { jy, jm, jd } = dateToJalaali(snapped)
  const displayHour = rules.hourEditable ? snapped.getHours() : rules.fixedHour
  const displayMinute = rules.minuteEditable ? snapped.getMinutes() : rules.fixedMinute
  const displaySecond = 0

  const [viewJy, setViewJy] = useState(jy)
  const [viewJm, setViewJm] = useState(jm)
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  function syncPanelFromValue(source: Date) {
    const panelSnapped = snapDateForGranularity(source, granularity, dailySensor)
    const { jy: vjy, jm: vjm } = dateToJalaali(panelSnapped)
    setViewJy(vjy)
    setViewJm(vjm)
    if (panelSnapped.getTime() !== source.getTime()) {
      onChange(panelSnapped)
    }
  }

  const snappedTime = snapped.getTime()

  useEffect(() => {
    if (!open) {
      return
    }
    const { jy: vjy, jm: vjm } = dateToJalaali(snapped)
    setViewJy(vjy)
    setViewJm(vjm)
  }, [open, snappedTime, granularity, dailySensor])

  useEffect(() => {
    if (!open) {
      return
    }
    function onPointerDown(event: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [open])

  const todayKey = useMemo(() => dateDayKey(new Date()), [])
  const selectedKey = dateDayKey(snapped)
  const rangeStartKey = rangeStart ? dateDayKey(rangeStart) : null
  const rangeEndKey = rangeEnd ? dateDayKey(rangeEnd) : null

  const rangeKeys = useMemo(() => {
    if (!rangeStart || !rangeEnd) {
      return new Set<string>()
    }
    const s = dateToJalaali(rangeStart)
    const e = dateToJalaali(rangeEnd)
    const startNoon = jalaaliToGregorianDate(s.jy, s.jm, s.jd, 12, 0)
    const endNoon = jalaaliToGregorianDate(e.jy, e.jm, e.jd, 12, 0)
    if (endNoon.getTime() < startNoon.getTime()) {
      return new Set<string>()
    }
    const keys = new Set<string>()
    const msDay = 86_400_000
    for (let t = startNoon.getTime(); t <= endNoon.getTime(); t += msDay) {
      keys.add(dateDayKey(new Date(t)))
    }
    return keys
  }, [rangeStart, rangeEnd])

  const monthLength = jalaaliMonthLength(viewJy, viewJm)
  const leading = weekdayOffsetSaturdayFirst(viewJy, viewJm)

  function emitParts(nextJy: number, nextJm: number, nextJd: number, nextHour: number, nextMinute: number) {
    onChange(composeDate(nextJy, nextJm, nextJd, nextHour, nextMinute, granularity, dailySensor))
  }

  function commitHour(next: number) {
    if (!rules.hourEditable) {
      return
    }
    emitParts(jy, jm, jd, clampHour(next), displayMinute)
  }

  function commitMinute(next: number) {
    if (!rules.minuteEditable) {
      return
    }
    const normalized =
      granularity === 'three_minute' ? normalizeThreeMinute(next) : rules.fixedMinute
    emitParts(jy, jm, jd, displayHour, normalized)
  }

  function stepHour(delta: number) {
    commitHour((displayHour + delta + 24) % 24)
  }

  function stepMinute(delta: number) {
    if (granularity !== 'three_minute') {
      return
    }
    const next = new Date(snapped.getTime())
    next.setMinutes(next.getMinutes() + delta * rules.minuteStep, 0, 0)
    onChange(snapDateForGranularity(next, granularity, dailySensor))
  }

  function selectDay(day: number) {
    emitParts(viewJy, viewJm, day, displayHour, displayMinute)
  }

  function prevMonth() {
    if (viewJm === 1) {
      setViewJy((y) => y - 1)
      setViewJm(12)
    } else {
      setViewJm((m) => m - 1)
    }
  }

  function nextMonth() {
    if (viewJm === 12) {
      setViewJy((y) => y + 1)
      setViewJm(1)
    } else {
      setViewJm((m) => m + 1)
    }
  }

  const cells: (number | null)[] = []
  for (let i = 0; i < leading; i += 1) {
    cells.push(null)
  }
  for (let d = 1; d <= monthLength; d += 1) {
    cells.push(d)
  }

  const summary = formatPickerSummary(snapped, granularity, dailySensor)

  return (
    <div
      className={`filter-field pdp-field pdp-field--${pickerRole}`}
      ref={rootRef}
    >
      <span className="pdp-label" id={`${id}-label`}>
        {label}
      </span>
      <div className="pdp-compact">
        <button
          type="button"
          id={id}
          className="pdp-trigger"
          aria-expanded={open}
          aria-labelledby={`${id}-label`}
          onClick={() => {
            setOpen((was) => {
              if (was) {
                return false
              }
              syncPanelFromValue(value)
              return true
            })
          }}
        >
          <span className="pdp-trigger-text" dir="ltr">
            {summary}
          </span>
        </button>
        {open ? (
          <div className="pdp pdp-popover" role="dialog" aria-label={label}>
        <div className="pdp-calendar">
          <div className="pdp-calendar-header">
            <button type="button" className="pdp-nav" onClick={prevMonth} aria-label="ماه قبل">
              ‹
            </button>
            <span className="pdp-month-title" dir="rtl">
              {JALAALI_MONTH_NAMES[viewJm - 1]} <span dir="ltr">{viewJy}</span>
            </span>
            <button type="button" className="pdp-nav" onClick={nextMonth} aria-label="ماه بعد">
              ›
            </button>
          </div>
          <div className="pdp-weekdays">
            {WEEKDAY_LABELS.map((w) => (
              <span key={w} className="pdp-weekday">
                {w}
              </span>
            ))}
          </div>
          <div className="pdp-days" role="grid">
            {cells.map((day, index) => {
              if (day == null) {
                return <span key={`e-${index}`} className="pdp-day pdp-day--empty" />
              }
              const key = dayKey(viewJy, viewJm, day)
              const isToday = key === todayKey
              const isRangeStart = rangeStartKey === key
              const isRangeEnd = rangeEndKey === key
              const isInRange = rangeKeys.has(key)
              const isThisSelected = key === selectedKey
              const classes = [
                'pdp-day',
                isToday ? 'pdp-day--today' : '',
                isInRange ? 'pdp-day--in-range' : '',
                isRangeStart ? 'pdp-day--range-start' : '',
                isRangeEnd ? 'pdp-day--range-end' : '',
                isThisSelected && pickerRole === 'start' ? 'pdp-day--selected-start' : '',
                isThisSelected && pickerRole === 'end' ? 'pdp-day--selected-end' : '',
              ]
                .filter(Boolean)
                .join(' ')
              return (
                <button
                  key={key}
                  type="button"
                  className={classes}
                  onClick={() => selectDay(day)}
                >
                  <span className="pdp-day-num" dir="ltr">
                    {day}
                  </span>
                </button>
              )
            })}
          </div>
        <div className="pdp-time" dir="ltr">
          <TimeSpin
            id={`${id}-hour`}
            label="ساعت"
            value={displayHour}
            editable={rules.hourEditable}
            showSteppers={rules.hourEditable}
            max={23}
            onCommit={commitHour}
            onStep={stepHour}
          />
          <span className="pdp-colon" aria-hidden="true">
            :
          </span>
          <TimeSpin
            id={`${id}-minute`}
            label="دقیقه"
            value={displayMinute}
            editable={rules.minuteEditable}
            showSteppers={rules.minuteEditable && granularity === 'three_minute'}
            max={59}
            onCommit={commitMinute}
            onStep={stepMinute}
          />
          <span className="pdp-colon" aria-hidden="true">
            :
          </span>
          <TimeSpin
            id={`${id}-second`}
            label="ثانیه"
            value={displaySecond}
            editable={false}
            showSteppers={false}
            max={59}
            onCommit={() => {}}
            onStep={() => {}}
          />
        </div>
        </div>
          </div>
        ) : null}
      </div>
    </div>
  )
}
