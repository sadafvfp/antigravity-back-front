type Props = {
  /** Persian label from the backend (`error_code_label`); never pass raw codes. */
  label?: string | null
}

export function SuspiciousSensorParams({ label }: Props) {
  if (label == null || label.trim() === '') {
    return <span className="suspicious-params suspicious-params--empty">—</span>
  }
  return (
    <div className="suspicious-params" aria-label="ارور">
      <span className="suspicious-params__badge">{label.trim()}</span>
    </div>
  )
}
