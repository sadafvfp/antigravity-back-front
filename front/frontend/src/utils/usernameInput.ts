/** Matches backend `UsernameField`: letters, digits, `.`, `-` only (max 30). */
const USERNAME_ALLOWED = /[^A-Za-z0-9.-]/g

export function sanitizeUsernameInput(value: string): string {
  return value.replace(USERNAME_ALLOWED, '').slice(0, 30)
}
