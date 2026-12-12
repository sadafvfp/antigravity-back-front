type FieldErrorProps = {
  id?: string
  message: string | null
}

export function FieldError({ id, message }: FieldErrorProps) {
  if (!message) {
    return null
  }
  return (
    <p className="field-error" id={id} role="alert">
      <span className="field-error-icon" aria-hidden="true">
        <svg viewBox="0 0 20 20" fill="currentColor" width="16" height="16">
          <path
            fillRule="evenodd"
            d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z"
            clipRule="evenodd"
          />
        </svg>
      </span>
      <span>{message}</span>
    </p>
  )
}
