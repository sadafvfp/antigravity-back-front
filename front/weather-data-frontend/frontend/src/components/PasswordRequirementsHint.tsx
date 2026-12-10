const PASSWORD_REQUIREMENTS = [
  'حداقل ۸ کاراکتر',
  'بیش از حد شبیه نام کاربری نباشد',
  'از رمزهای رایج نباشد',
  'فقط عدد نباشد',
] as const

type PasswordRequirementsHintProps = {
  id?: string
}

/** Aligns with Django `AUTH_PASSWORD_VALIDATORS` on the backend. */
export function PasswordRequirementsHint({ id }: PasswordRequirementsHintProps) {
  return (
    <div className="field-hint field-hint--password" id={id}>
      <ul className="password-requirements-list">
        {PASSWORD_REQUIREMENTS.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  )
}
