import {
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type InputHTMLAttributes,
  type MouseEvent,
} from 'react'

import { containsPersianOrArabicScript, stripPersianOrArabicScript } from '../utils/scriptInput'

type PasswordInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & {
  onPersianScript?: (detected: boolean) => void
}

export function PasswordInput({
  className,
  disabled,
  onChange,
  onPaste,
  onPersianScript,
  value,
  ...props
}: PasswordInputProps) {
  const [visible, setVisible] = useState(false)
  const inputClassName = ['password-field__input', className].filter(Boolean).join(' ')
  const stringValue = typeof value === 'string' ? value : ''

  function emitChange(next: string) {
    if (!onChange) {
      return
    }
    onChange({
      target: { value: next },
      currentTarget: { value: next },
    } as ChangeEvent<HTMLInputElement>)
  }

  function applySanitized(raw: string) {
    onPersianScript?.(containsPersianOrArabicScript(raw))
    emitChange(stripPersianOrArabicScript(raw))
  }

  function handlePaste(event: ClipboardEvent<HTMLInputElement>) {
    event.preventDefault()
    const el = event.currentTarget
    const clipboardText = event.clipboardData.getData('text')
    onPersianScript?.(containsPersianOrArabicScript(clipboardText))
    const pasted = stripPersianOrArabicScript(clipboardText)
    const start = el.selectionStart ?? stringValue.length
    const end = el.selectionEnd ?? stringValue.length
    applySanitized(stringValue.slice(0, start) + pasted + stringValue.slice(end))
    onPaste?.(event)
  }

  function keepFocus(event: MouseEvent<HTMLButtonElement>) {
    event.preventDefault()
  }

  return (
    <div className="password-field" dir="ltr">
      <input
        {...props}
        value={value}
        className={inputClassName}
        disabled={disabled}
        type={visible ? 'text' : 'password'}
        dir="ltr"
        lang="en"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        onChange={(event) => applySanitized(event.target.value)}
        onPaste={handlePaste}
      />
      <button
        type="button"
        className="password-toggle"
        disabled={disabled}
        aria-label={visible ? 'پنهان کردن رمز عبور' : 'نمایش رمز عبور'}
        aria-pressed={visible}
        aria-controls={props.id}
        onMouseDown={keepFocus}
        onClick={() => setVisible((current) => !current)}
      >
        {visible ? <EyeOffIcon /> : <EyeIcon />}
      </button>
    </div>
  )
}

function EyeIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z"
      />
      <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
    </svg>
  )
}

function EyeOffIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M3.98 8.223A10.477 10.477 0 001.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.45 10.45 0 0112 4.5c4.756 0 8.773 3.162 10.065 7.498a10.523 10.523 0 01-4.293 5.774M6.228 6.228L3 3m3.228 3.228l3.65 3.65m7.894 7.894L21 21m-3.228-3.228l-3.65-3.65m0 0a3 3 0 10-4.243-4.243m4.242 4.242L9.88 9.88"
      />
    </svg>
  )
}
