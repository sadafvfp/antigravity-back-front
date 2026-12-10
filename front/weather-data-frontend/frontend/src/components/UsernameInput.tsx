import type { ClipboardEvent, InputHTMLAttributes } from 'react'

import { containsPersianOrArabicScript } from '../utils/scriptInput'
import { sanitizeUsernameInput } from '../utils/usernameInput'

type UsernameInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'> & {
  value: string
  onChange: (value: string) => void
  onPersianScript?: (detected: boolean) => void
}

export function UsernameInput({ value, onChange, onPaste, onPersianScript, ...props }: UsernameInputProps) {
  function applySanitized(next: string) {
    onChange(sanitizeUsernameInput(next))
  }

  function handlePaste(event: ClipboardEvent<HTMLInputElement>) {
    event.preventDefault()
    const el = event.currentTarget
    const clipboardText = event.clipboardData.getData('text')
    onPersianScript?.(containsPersianOrArabicScript(clipboardText))
    const pasted = sanitizeUsernameInput(clipboardText)
    const start = el.selectionStart ?? value.length
    const end = el.selectionEnd ?? value.length
    applySanitized(value.slice(0, start) + pasted + value.slice(end))
    onPaste?.(event)
  }

  return (
    <input
      {...props}
      type="text"
      dir="ltr"
      lang="en"
      autoCapitalize="off"
      autoCorrect="off"
      spellCheck={false}
      inputMode="text"
      value={value}
      onChange={(event) => {
        const raw = event.target.value
        onPersianScript?.(containsPersianOrArabicScript(raw))
        applySanitized(raw)
      }}
      onPaste={handlePaste}
    />
  )
}
