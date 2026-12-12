/** DRF-style field errors; values may be strings or lists of strings. */
export type FieldErrors = Record<string, string[]>

function normalizeMessages(value: unknown): string[] {
  if (typeof value === 'string') {
    return value.trim() ? [value] : []
  }
  if (Array.isArray(value)) {
    return value.flatMap((item) => normalizeMessages(item))
  }
  return []
}

export function parseFieldErrors(body: unknown): FieldErrors {
  if (!body || typeof body !== 'object') {
    return {}
  }
  const record = body as Record<string, unknown>
  const out: FieldErrors = {}
  for (const [key, value] of Object.entries(record)) {
    if (key === 'detail') {
      continue
    }
    const messages = normalizeMessages(value)
    if (messages.length > 0) {
      out[key] = messages
    }
  }
  return out
}

export function firstFieldError(errors: FieldErrors, field: string): string | null {
  const list = errors[field]
  if (!list?.length) {
    return null
  }
  return list[0]
}

export function hasFieldError(errors: FieldErrors, field: string): boolean {
  return Boolean(errors[field]?.length)
}

/** Use on inputs: `aria-invalid={fieldInvalidAttr(errors, 'username')}` */
export function fieldInvalidAttr(errors: FieldErrors, field: string): true | undefined {
  return hasFieldError(errors, field) ? true : undefined
}

const STATION_LOCATION_FIELDS = ['station_name', 'city', 'province'] as const

/**
 * DRF may return duplicate province/city/station as `__all__` or `non_field_errors` only.
 * Returns a message to show on location fields (red borders on all three).
 */
export function stationLocationConflictMessage(
  fieldErrors: FieldErrors,
  body: unknown,
): string | null {
  if (hasFieldError(fieldErrors, 'device_id')) {
    return null
  }
  if (STATION_LOCATION_FIELDS.some((field) => hasFieldError(fieldErrors, field))) {
    return null
  }
  const fromAll = firstFieldError(fieldErrors, '__all__')
  if (fromAll) {
    return fromAll
  }
  const general = nonFieldErrors(body)
  if (general.length === 0) {
    return null
  }
  return general.join(' ')
}

export function stationLocationFieldInvalid(
  fieldErrors: FieldErrors,
  field: (typeof STATION_LOCATION_FIELDS)[number],
  locationConflict: string | null,
): true | undefined {
  if (hasFieldError(fieldErrors, field)) {
    return true
  }
  if (locationConflict && STATION_LOCATION_FIELDS.includes(field)) {
    return true
  }
  return undefined
}

export function nonFieldErrors(body: unknown): string[] {
  if (!body || typeof body !== 'object') {
    return []
  }
  const record = body as Record<string, unknown>
  if (typeof record.detail === 'string' && record.detail.trim()) {
    return [record.detail]
  }
  return normalizeMessages(record.non_field_errors)
}
