
type AppLogoProps = {
  /** Optional extra class names (e.g. login vs navbar sizing). */
  className?: string
  size?: 'sm' | 'md' | 'lg'
}

export function AppLogo({ className, size = 'md' }: AppLogoProps) {
  const sizeClass = `app-logo--${size}`
  const rootClass = ['app-logo', sizeClass, className]
    .filter(Boolean)
    .join(' ')

  return (
    <div className={rootClass} aria-hidden="true">
      <img
        src="/favicon.svg"
        alt=""
        className="app-logo__image"
      />
    </div>
  )
}
