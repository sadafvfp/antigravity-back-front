import { useMemo, useState } from 'react'
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'

import type { HistoryRow } from '../../api/stations'
import { columnLabel } from '../../utils/historyColumns'
import type { HistoryGranularity } from '../../utils/historyDatetime'
import { historyRowEndpointDatetime, parseHistoryRowTime } from '../../utils/historyRowDatetime'

const SERIES_COLORS = [
  '#2563eb',
  '#dc2626',
  '#16a34a',
  '#ca8a04',
  '#9333ea',
  '#0891b2',
  '#ea580c',
  '#be185d',
  '#4f46e5',
  '#0d9488',
  '#b45309',
  '#7c3aed',
]

const BASE_CHART_HEIGHT = 400
const CHART_X_AXIS_HEIGHT = 64
export const DEFAULT_CHART_MAX_VISIBLE_POINTS = 50
const CHART_MAX_VISIBLE_POINTS_MIN = 5
const CHART_MAX_VISIBLE_POINTS_MAX = 500
const TOOLTIP_ESTIMATED_WIDTH = 168
const TOOLTIP_GAP_FROM_POINT_PX = 6

const MS_PER_HOUR = 60 * 60 * 1000
const MS_PER_DAY = 24 * MS_PER_HOUR
const MS_THIRTY_MINUTES = 30 * 60 * 1000

type ChartPoint = {
  __xIndex: number
  __xLabel: string
  __sortKey: number
  [seriesKey: string]: string | number | null
}

function numericFieldValue(value: string | number | null | undefined): number | null {
  if (value == null || value === '') {
    return null
  }
  const num = typeof value === 'number' ? value : Number(value)
  if (Number.isNaN(num) || num < 0) {
    return null
  }
  return num
}

function pointHasAnySeriesValue(point: ChartPoint, seriesKeys: string[]): boolean {
  return seriesKeys.some((key) => point[key] != null)
}

function trimLeadingTrailingNullGaps(points: ChartPoint[], seriesKeys: string[]): ChartPoint[] {
  if (points.length === 0) {
    return points
  }
  let first = -1
  let last = -1
  for (let i = 0; i < points.length; i++) {
    if (pointHasAnySeriesValue(points[i], seriesKeys)) {
      if (first < 0) {
        first = i
      }
      last = i
    }
  }
  if (first < 0) {
    return []
  }
  return points.slice(first, last + 1)
}

function tickStepMs(granularity: HistoryGranularity): number {
  if (granularity === 'daily') {
    return MS_PER_DAY
  }
  if (granularity === 'hourly') {
    return MS_PER_HOUR
  }
  return MS_THIRTY_MINUTES
}

function alignTimeToStep(ms: number, stepMs: number): number {
  return Math.floor(ms / stepMs) * stepMs
}

/** Drop duplicate/near-duplicate tick slots; labels use wrap/stagger instead of skipping hours. */
function minIndexGapForGranularity(granularity: HistoryGranularity): number {
  if (granularity === 'hourly') {
    return 1
  }
  if (granularity === 'daily') {
    return 2
  }
  return 6
}

function splitAxisDatetimeLabel(label: string): { primary: string; secondary: string | null } {
  const trimmed = label.trim()
  if (!trimmed) {
    return { primary: '', secondary: null }
  }
  const spaceIndex = trimmed.indexOf(' ')
  if (spaceIndex <= 0) {
    return { primary: trimmed, secondary: null }
  }
  return {
    primary: trimmed.slice(0, spaceIndex),
    secondary: trimmed.slice(spaceIndex + 1).trim() || null,
  }
}

function ChartXAxisTick({
  x,
  y,
  payload,
  chartData,
  lastPointIndex,
  orderedTickIndices,
  granularity,
}: {
  x?: number | string
  y?: number | string
  payload?: { value?: number | string }
  chartData: ChartPoint[]
  lastPointIndex: number
  orderedTickIndices: number[]
  granularity: HistoryGranularity
}) {
  if (x == null || y == null || x === '' || y === '') {
    return null
  }
  const xPos = typeof x === 'number' ? x : Number(x)
  const yPos = typeof y === 'number' ? y : Number(y)
  if (!Number.isFinite(xPos) || !Number.isFinite(yPos)) {
    return null
  }
  const slot =
    typeof payload?.value === 'number' ? payload.value : Number(payload?.value ?? NaN)
  if (!Number.isFinite(slot)) {
    return null
  }
  const label = chartData[slot]?.__xLabel ?? ''
  const { primary, secondary } = splitAxisDatetimeLabel(label)
  const isFirst = slot === 0
  const isLast = slot === lastPointIndex
  const anchor = isLast ? 'end' : isFirst ? 'start' : 'middle'

  const tickOrderIndex = orderedTickIndices.indexOf(slot)
  const prevSlot = tickOrderIndex > 0 ? orderedTickIndices[tickOrderIndex - 1] : null
  const nextSlot =
    tickOrderIndex >= 0 && tickOrderIndex < orderedTickIndices.length - 1
      ? orderedTickIndices[tickOrderIndex + 1]
      : null
  const adjacentHourly =
    granularity === 'hourly' &&
    ((prevSlot != null && slot - prevSlot === 1) || (nextSlot != null && nextSlot - slot === 1))
  const staggerRow = adjacentHourly && tickOrderIndex >= 0 && tickOrderIndex % 2 === 1
  const firstLineDy = staggerRow ? 22 : 12

  return (
    <text
      x={xPos}
      y={yPos}
      textAnchor={anchor}
      fill="var(--color-text-muted, #64748b)"
      fontSize={10}
      className="station-chart-axis-tick"
    >
      <tspan x={xPos} dy={firstLineDy}>
        {primary}
      </tspan>
      {secondary ? (
        <tspan x={xPos} dy="1.05em" className="station-chart-axis-tick__time">
          {secondary}
        </tspan>
      ) : null}
    </text>
  )
}

function pruneTickIndices(indices: number[], minIndexGap: number): number[] {
  if (indices.length <= 1) {
    return [...indices].sort((a, b) => a - b)
  }
  const sorted = [...new Set(indices)].sort((a, b) => a - b)
  if (minIndexGap <= 1) {
    return sorted
  }

  const keep: number[] = []
  for (const index of sorted) {
    if (keep.length === 0) {
      keep.push(index)
      continue
    }
    if (index - keep[keep.length - 1] >= minIndexGap) {
      keep.push(index)
    }
  }

  const first = sorted[0]
  const last = sorted[sorted.length - 1]

  if (keep[keep.length - 1] !== last) {
    if (last - keep[keep.length - 1] < minIndexGap) {
      if (keep.length === 1 || last - keep[keep.length - 2] >= minIndexGap) {
        keep[keep.length - 1] = last
      }
    } else {
      keep.push(last)
    }
  }

  if (keep[0] !== first) {
    if (keep.length === 0 || keep[0] - first >= minIndexGap) {
      keep.unshift(first)
    }
  }

  while (keep.length >= 2 && keep[1] - keep[0] < minIndexGap) {
    keep.splice(1, 1)
  }
  while (keep.length >= 2 && keep[keep.length - 1] - keep[keep.length - 2] < minIndexGap) {
    keep.splice(keep.length - 2, 1)
  }

  return keep
}

function buildTimeBasedTickIndices(
  chartData: ChartPoint[],
  granularity: HistoryGranularity,
): number[] {
  if (chartData.length === 0) {
    return []
  }
  if (chartData.length === 1) {
    return [0]
  }

  const stepMs = tickStepMs(granularity)
  const minIndexGap = minIndexGapForGranularity(granularity)
  const startMs = chartData[0].__sortKey
  const endMs = chartData[chartData.length - 1].__sortKey
  const lastIndex = chartData.length - 1
  if (startMs <= 0 || endMs <= 0) {
    return pruneTickIndices([0, lastIndex], minIndexGap)
  }

  const ticks = new Set<number>()
  let tickTime = alignTimeToStep(startMs, stepMs)
  if (tickTime < startMs) {
    tickTime += stepMs
  }

  while (tickTime <= endMs) {
    let bestIndex = -1
    let bestDelta = Number.POSITIVE_INFINITY
    for (let index = 0; index < chartData.length; index++) {
      const delta = Math.abs(chartData[index].__sortKey - tickTime)
      if (delta < bestDelta) {
        bestDelta = delta
        bestIndex = index
      }
    }
    if (bestIndex >= 0 && bestDelta <= stepMs) {
      ticks.add(bestIndex)
    }
    tickTime += stepMs
  }

  const candidates = [...ticks]
  if (!candidates.includes(0)) {
    candidates.push(0)
  }
  if (!candidates.includes(lastIndex)) {
    candidates.push(lastIndex)
  }

  return pruneTickIndices(candidates, minIndexGap)
}

function clampMaxVisiblePoints(value: number): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_CHART_MAX_VISIBLE_POINTS
  }
  return Math.min(
    CHART_MAX_VISIBLE_POINTS_MAX,
    Math.max(CHART_MAX_VISIBLE_POINTS_MIN, Math.round(value)),
  )
}

type TooltipEntry = {
  name?: string | number
  dataKey?: string | number
  value?: number | string | null
  color?: string
  payload?: ChartPoint
}

type ChartViewBox = {
  x?: number
  y?: number
  width?: number
  height?: number
}

function HistoryChartTooltipPanel({
  datetimeLabel,
  payload,
}: {
  datetimeLabel: string
  payload: TooltipEntry[]
}) {
  return (
    <div className="station-chart-tooltip">
      <p className="station-chart-tooltip__label">
        زمان:{' '}
        <span className="cell-datetime" dir="ltr">
          {datetimeLabel}
        </span>
      </p>
      <ul className="station-chart-tooltip__list">
        {payload.map((entry: TooltipEntry) => {
          const key = String(entry.name ?? entry.dataKey ?? '')
          const label = columnLabel(key)
          const value = entry.value
          const display =
            value == null || value === '' || (typeof value === 'number' && Number.isNaN(value))
              ? '—'
              : String(value)
          return (
            <li key={key} className="station-chart-tooltip__item" style={{ color: entry.color }}>
              <span>{label}</span>
              <span className="station-chart-tooltip__sep"> : </span>
              <span dir="ltr">{display}</span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function HistoryChartTooltipContent({
  active,
  payload,
  coordinate,
  viewBox,
  pointCount,
}: {
  active?: boolean
  payload?: TooltipEntry[]
  coordinate?: { x?: number; y?: number }
  viewBox?: ChartViewBox
  pointCount: number
}) {
  if (!active || !payload?.length) {
    return null
  }
  const rowPayload = payload[0]?.payload as ChartPoint | undefined
  if (!rowPayload) {
    return null
  }

  const isLast = pointCount > 1 && rowPayload.__xIndex >= pointCount - 1
  let transform = 'translate(-50%, 0)'
  if (coordinate != null && viewBox?.width != null && viewBox.x != null && viewBox.y != null) {
    const cursorX = coordinate.x ?? 0
    const cursorY = coordinate.y ?? 0
    const targetY = viewBox.y + 28
    const targetX = isLast
      ? cursorX - TOOLTIP_ESTIMATED_WIDTH - TOOLTIP_GAP_FROM_POINT_PX
      : viewBox.x + (viewBox.width - TOOLTIP_ESTIMATED_WIDTH) / 2
    transform = `translate(${targetX - cursorX}px, ${targetY - cursorY}px)`
  } else if (isLast) {
    transform = `translate(calc(-100% - ${TOOLTIP_GAP_FROM_POINT_PX}px), 0)`
  }

  return (
    <div className="station-chart-tooltip-shift" style={{ transform, pointerEvents: 'none' }}>
      <HistoryChartTooltipPanel datetimeLabel={rowPayload.__xLabel} payload={payload} />
    </div>
  )
}

type HistoryLineChartProps = {
  rows: HistoryRow[]
  seriesKeys: string[]
  granularity: HistoryGranularity
  granularityLabel: string
}

export function HistoryLineChart({
  rows,
  seriesKeys,
  granularity,
  granularityLabel,
}: HistoryLineChartProps) {
  const [maxVisiblePoints, setMaxVisiblePoints] = useState(DEFAULT_CHART_MAX_VISIBLE_POINTS)
  const [maxVisibleDraft, setMaxVisibleDraft] = useState(String(DEFAULT_CHART_MAX_VISIBLE_POINTS))

  const chartData = useMemo(() => {
    const sorted = [...rows].sort(
      (a, b) => parseHistoryRowTime(a) - parseHistoryRowTime(b),
    )
    const points = sorted
      .filter((row) => historyRowEndpointDatetime(row))
      .map((row) => {
        const sortKey = parseHistoryRowTime(row)
        const point: ChartPoint = {
          __xIndex: 0,
          __xLabel: historyRowEndpointDatetime(row),
          __sortKey: sortKey,
        }
        for (const key of seriesKeys) {
          point[key] = numericFieldValue(row[key])
        }
        return point
      })
    const trimmed = trimLeadingTrailingNullGaps(points, seriesKeys)
    return trimmed.map((point, index) => ({ ...point, __xIndex: index }))
  }, [rows, seriesKeys])

  const pointCount = chartData.length
  const maxVisible = clampMaxVisiblePoints(maxVisiblePoints)
  const needsHorizontalScroll = pointCount > maxVisible
  const scrollWidthPercent = needsHorizontalScroll
    ? (pointCount / maxVisible) * 100
    : 100

  const xTickIndices = useMemo(
    () => buildTimeBasedTickIndices(chartData, granularity),
    [chartData, granularity],
  )
  const xDomainMax = Math.max(0, pointCount - 1)
  const lastPointIndex = pointCount - 1

  const chartHeight = useMemo(() => {
    const seriesBoost = Math.max(0, seriesKeys.length - 4) * 28
    const densityBoost = pointCount > 200 ? 80 : pointCount > 100 ? 40 : 0
    return Math.min(920, Math.max(280, BASE_CHART_HEIGHT + seriesBoost + densityBoost))
  }, [pointCount, seriesKeys.length])

  const dotRadius = pointCount > 120 ? 2 : pointCount > 60 ? 2.5 : 3

  function commitMaxVisibleDraft() {
    const parsed = clampMaxVisiblePoints(Number(maxVisibleDraft))
    setMaxVisiblePoints(parsed)
    setMaxVisibleDraft(String(parsed))
  }

  const densityDirty =
    clampMaxVisiblePoints(Number(maxVisibleDraft)) !== maxVisiblePoints &&
    maxVisibleDraft.trim() !== ''

  if (seriesKeys.length === 0) {
    return (
      <p className="table-empty" role="status">
        پارامتری برای رسم نمودار انتخاب نشده است.
      </p>
    )
  }

  if (chartData.length === 0) {
    return (
      <p className="table-empty" role="status">
        داده‌ای برای نمایش در نمودار وجود ندارد.
      </p>
    )
  }

  return (
    <div className="station-chart-block">
      <div className="station-chart-header">
        <div className="station-chart-granularity station-chart-meta-card">
          <span className="station-chart-meta-card__label">بازهٔ گزارش</span>
          <span className="station-chart-granularity__value">{granularityLabel}</span>
        </div>
        <div
          className={`station-chart-density station-chart-meta-card${densityDirty ? ' station-chart-density--dirty' : ''}`}
        >
          <label className="station-chart-meta-card__label" htmlFor="chart-max-visible-points">
            حداکثر نقاط در نما
          </label>
          <div className="station-chart-density__controls">
            <input
              id="chart-max-visible-points"
              type="number"
              min={CHART_MAX_VISIBLE_POINTS_MIN}
              max={CHART_MAX_VISIBLE_POINTS_MAX}
              step={1}
              value={maxVisibleDraft}
              dir="ltr"
              title="اگر تعداد نقاط بیشتر باشد، نمودار به‌صورت افقی قابل پیمایش می‌شود."
              onChange={(e) => setMaxVisibleDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  commitMaxVisibleDraft()
                }
              }}
            />
            <button
              type="button"
              className="btn btn-primary btn-sm station-chart-density__apply"
              onClick={commitMaxVisibleDraft}
            >
              اعمال
            </button>
          </div>
        </div>
      </div>
      <div className="station-chart-legend station-chart-meta-card">
        <span className="station-chart-meta-card__label">راهنمای پارامترها</span>
        <ul className="station-chart-legend__list">
          {seriesKeys.map((key, index) => {
            const stroke = SERIES_COLORS[index % SERIES_COLORS.length]
            return (
              <li key={key} className="station-chart-legend__item">
                <span
                  className="station-chart-legend__swatch"
                  style={{ backgroundColor: stroke }}
                  aria-hidden="true"
                />
                <span className="station-chart-legend__name" dir="ltr">
                  {columnLabel(key)}
                </span>
              </li>
            )
          })}
        </ul>
      </div>
      <div
        className={`station-chart-scroll${needsHorizontalScroll ? ' station-chart-scroll--wide' : ''}`}
      >
        <div
          className="station-chart-canvas-wrap"
          style={{
            height: chartHeight,
            width: needsHorizontalScroll ? `${scrollWidthPercent}%` : '100%',
          }}
        >
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={chartData}
              margin={{ top: 8, right: 28, left: 4, bottom: CHART_X_AXIS_HEIGHT }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border, #e2e8f0)" />
              <XAxis
                dataKey="__xIndex"
                type="number"
                domain={[0, xDomainMax]}
                ticks={xTickIndices}
                allowDecimals={false}
                interval={0}
                height={CHART_X_AXIS_HEIGHT}
                padding={{ left: 8, right: 28 }}
                tick={(tickProps) => (
                  <ChartXAxisTick
                    x={tickProps.x}
                    y={tickProps.y}
                    payload={tickProps.payload}
                    chartData={chartData}
                    lastPointIndex={lastPointIndex}
                    orderedTickIndices={xTickIndices}
                    granularity={granularity}
                  />
                )}
                tickMargin={4}
                label={{
                  value: 'تاریخ و ساعت',
                  position: 'insideBottom',
                  offset: 4,
                  style: { fill: 'var(--color-text-muted, #64748b)', fontSize: 11 },
                }}
              />
              <YAxis
                yAxisId="left"
                orientation="left"
                width={64}
                domain={[0, (dataMax: number) => (Number.isFinite(dataMax) ? Math.max(dataMax, 1) : 1)]}
                allowDataOverflow={false}
                tick={{
                  fontSize: 11,
                  fill: 'var(--color-text-muted, #64748b)',
                  textAnchor: 'end',
                }}
                tickMargin={6}
                label={{
                  value: 'مقدار پارامترها',
                  angle: -90,
                  position: 'insideLeft',
                  style: { fill: 'var(--color-text-muted, #64748b)', fontSize: 12 },
                }}
              />
              <Tooltip
                content={(props) => (
                  <HistoryChartTooltipContent
                    active={props.active}
                    payload={props.payload as unknown as TooltipEntry[] | undefined}
                    coordinate={props.coordinate}
                    viewBox={(props as { viewBox?: ChartViewBox }).viewBox}
                    pointCount={pointCount}
                  />
                )}
                cursor={{ stroke: 'var(--color-border, #cbd5e1)', strokeWidth: 1 }}
                isAnimationActive={false}
                wrapperStyle={{ zIndex: 2, pointerEvents: 'none' }}
              />
              {seriesKeys.map((key, index) => {
                const stroke = SERIES_COLORS[index % SERIES_COLORS.length]
                return (
                  <Line
                    key={key}
                    yAxisId="left"
                    type="monotone"
                    dataKey={key}
                    name={key}
                    stroke={stroke}
                    strokeWidth={2}
                    dot={{
                      r: dotRadius,
                      strokeWidth: 1,
                      stroke,
                      fill: '#ffffff',
                    }}
                    activeDot={{ r: dotRadius + 1.5, strokeWidth: 1, stroke, fill: stroke }}
                    connectNulls={false}
                    isAnimationActive={pointCount <= 400}
                  />
                )
              })}
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  )
}
