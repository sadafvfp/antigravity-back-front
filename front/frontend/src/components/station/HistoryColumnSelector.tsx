import { useMemo, useRef, useEffect } from 'react'

import {
  columnLabel,
  historyColumnCategories,
  type DailySensorKind,
  type HistoryColumnCategoryOptions,
} from '../../utils/historyColumns'
import type { HistoryGranularity } from '../../utils/historyDatetime'

const FIELDS_PER_COLUMN = 5

type HistoryColumnSelectorProps = {
  granularity: HistoryGranularity
  dailySensor: DailySensorKind
  selectedKeys: string[]
  onSelectedKeysChange: (keys: string[]) => void
  excludeKeys?: readonly string[]
  columnOptions?: HistoryColumnCategoryOptions
}

function chunkFieldKeys(keys: string[], chunkSize: number): string[][] {
  if (keys.length <= chunkSize) {
    return [keys]
  }
  const chunks: string[][] = []
  for (let i = 0; i < keys.length; i += chunkSize) {
    chunks.push(keys.slice(i, i + chunkSize))
  }
  return chunks
}

function categoryCheckState(
  categoryKeys: string[],
  selected: Set<string>,
): { checked: boolean; indeterminate: boolean } {
  if (categoryKeys.length === 0) {
    return { checked: false, indeterminate: false }
  }
  let count = 0
  for (const key of categoryKeys) {
    if (selected.has(key)) {
      count += 1
    }
  }
  if (count === 0) {
    return { checked: false, indeterminate: false }
  }
  if (count === categoryKeys.length) {
    return { checked: true, indeterminate: false }
  }
  return { checked: false, indeterminate: true }
}

function CategoryCard({
  title,
  categoryId,
  fieldKeys,
  selected,
  onToggleCategory,
  onToggleField,
}: {
  title: string
  categoryId: string
  fieldKeys: string[]
  selected: Set<string>
  onToggleCategory: (keys: string[], selectAll: boolean) => void
  onToggleField: (key: string, checked: boolean) => void
}) {
  const { checked, indeterminate } = categoryCheckState(fieldKeys, selected)
  const categoryRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const el = categoryRef.current
    if (el) {
      el.indeterminate = indeterminate
    }
  }, [indeterminate])

  const fieldColumns = useMemo(
    () => chunkFieldKeys(fieldKeys, FIELDS_PER_COLUMN),
    [fieldKeys],
  )

  if (fieldKeys.length === 0) {
    return null
  }

  return (
    <div className="history-column-category-card">
      <label className="history-column-category-card__head" htmlFor={`hist-cat-${categoryId}`}>
        <input
          id={`hist-cat-${categoryId}`}
          ref={categoryRef}
          type="checkbox"
          checked={checked}
          onChange={() => onToggleCategory(fieldKeys, !checked)}
        />
        <span className="history-column-category-card__title">{title}</span>
      </label>
      <div className="history-column-category-card__fields-grid">
        {fieldColumns.map((columnKeys, columnIndex) => (
          <ul
            key={`${categoryId}-col-${columnIndex}`}
            className="history-column-category-card__fields"
          >
            {columnKeys.map((key) => (
              <li key={key}>
                <label className="checkbox-label" htmlFor={`hist-col-${key}`}>
                  <input
                    id={`hist-col-${key}`}
                    type="checkbox"
                    checked={selected.has(key)}
                    onChange={(e) => onToggleField(key, e.target.checked)}
                  />
                  <span dir="ltr">{columnLabel(key)}</span>
                </label>
              </li>
            ))}
          </ul>
        ))}
      </div>
    </div>
  )
}

export function HistoryColumnSelector({
  granularity,
  dailySensor,
  selectedKeys,
  onSelectedKeysChange,
  excludeKeys = [],
  columnOptions = {},
}: HistoryColumnSelectorProps) {
  const categories = useMemo(
    () => historyColumnCategories(granularity, dailySensor, excludeKeys, columnOptions),
    [granularity, dailySensor, excludeKeys, columnOptions],
  )

  const selected = useMemo(() => new Set(selectedKeys), [selectedKeys])

  function toggleField(key: string, checked: boolean) {
    onSelectedKeysChange(
      checked
        ? selectedKeys.includes(key)
          ? selectedKeys
          : [...selectedKeys, key]
        : selectedKeys.filter((k) => k !== key),
    )
  }

  function toggleCategory(keys: string[], selectAll: boolean) {
    const keySet = new Set(keys)
    if (selectAll) {
      const merged = new Set([...selectedKeys, ...keys])
      onSelectedKeysChange([...merged])
      return
    }
    onSelectedKeysChange(selectedKeys.filter((k) => !keySet.has(k)))
  }

  const hasAnyCategory =
    categories.parameters.length > 0 || categories.aqi.length > 0

  return (
    <section className="history-column-options" aria-labelledby="hist-column-options-title">
      <h2 id="hist-column-options-title" className="history-column-options-title">
        تنظیم ستون‌های جدول
      </h2>
      {/* <p className="history-column-options-hint">
        ستون‌های نمایش داده‌شده را انتخاب کنید. تغییر این گزینه‌ها بدون درخواست مجدد از سرور
        اعمال می‌شود.
      </p> */}
      {!hasAnyCategory ? (
        <p className="history-column-options-hint">ستونی برای این تنظیمات موجود نیست.</p>
      ) : (
        <div className="history-column-category-grid">
          <CategoryCard
            title="پارامترها"
            categoryId="parameters"
            fieldKeys={categories.parameters}
            selected={selected}
            onToggleCategory={toggleCategory}
            onToggleField={toggleField}
          />
          <CategoryCard
            title="AQI"
            categoryId="aqi"
            fieldKeys={categories.aqi}
            selected={selected}
            onToggleCategory={toggleCategory}
            onToggleField={toggleField}
          />
        </div>
      )}
    </section>
  )
}
