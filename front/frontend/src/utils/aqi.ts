export type AqiCategory = {
  min: number
  max: number
  label: string
  bg: string
  text: string
}

export const AQI_CATEGORIES: AqiCategory[] = [
  { min: 0, max: 50, label: 'پاک', bg: '#dcfce7', text: '#166534' },
  { min: 51, max: 100, label: 'سالم', bg: '#fef9c3', text: '#854d0e' },
  {
    min: 101,
    max: 150,
    label: 'ناسالم برای گروه‌های حساس',
    bg: '#ffedd5',
    text: '#9a3412',
  },
  { min: 151, max: 200, label: 'ناسالم', bg: '#fee2e2', text: '#991b1b' },
  { min: 201, max: 300, label: 'بسیار ناسالم', bg: '#f3e8ff', text: '#6b21a8' },
  { min: 301, max: 500, label: 'خطرناک',  bg: '#7f1d1d', text: '#ffffff' },
]

export function aqiCategoryForValue(aqi: number | null | undefined): AqiCategory | null {
  if (aqi == null || Number.isNaN(aqi)) {
    return null
  }
  if (aqi < 0) {
    return null
  }
  if (aqi > 500) {
    return null
  }
  return AQI_CATEGORIES.find((c) => aqi >= c.min && aqi <= c.max) ?? null
}
