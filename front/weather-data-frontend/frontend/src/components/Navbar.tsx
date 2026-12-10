import { useEffect, useId, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { Link, useLocation } from 'react-router-dom'

import { useAuth } from '../auth/AuthContext'
import { useTheme } from '../theme/ThemeContext'
import { AppLogo } from './AppLogo'

type NavChild = {
  to: string
  label: string
  superuserOnly?: boolean
  isActive: (pathname: string) => boolean
}

type NavItem = {
  to?: string
  label: string
  superuserOnly?: boolean
  isActive: (pathname: string) => boolean
  children?: NavChild[]
}

function userInitial(username: string | undefined): string {
  const trimmed = username?.trim()
  if (!trimmed) return '؟'
  return trimmed.charAt(0).toUpperCase()
}

const STATION_CHILDREN: NavChild[] = [
  {
    to: '/stations/monitoring',
    label: 'پایش لحظه‌ای',
    isActive: (pathname) => pathname === '/stations/monitoring',
  },
  {
    to: '/stations/reports',
    label: 'تاریخچه و گزارش‌ها',
    isActive: (pathname) =>
      pathname === '/stations/reports' || /\/stations\/[^/]+\/history$/.test(pathname),
  },
  {
    to: '/stations/charts',
    label: 'نمودارهای ایستگاه',
    isActive: (pathname) =>
      pathname === '/stations/charts' || /\/stations\/[^/]+\/chart$/.test(pathname),
  },
  {
    to: '/stations/admin',
    label: 'مدیریت ایستگاه‌ها',
    superuserOnly: true,
    isActive: (pathname) => pathname.startsWith('/stations/admin'),
  },
]

const NAV_ITEMS: NavItem[] = [
  {
    to: '/',
    label: 'داشبورد',
    isActive: (pathname) => pathname === '/',
  },
  {
    to: '/stations',
    label: 'ایستگاه‌ها',
    isActive: (pathname) => pathname === '/stations' || pathname.startsWith('/stations/'),
    children: STATION_CHILDREN,
  },
  {
    to: '/csv-reports',
    label: 'گزارش فایل‌های CSV',
    isActive: (pathname) => pathname === '/csv-reports' || pathname.startsWith('/csv-reports/'),
  },
  {
    to: '/users',
    label: 'کاربران',
    superuserOnly: true,
    isActive: (pathname) => pathname.startsWith('/users'),
  },
  {
    to: '/profile',
    label: 'پروفایل',
    isActive: (pathname) => pathname === '/profile',
  },
]

function NavStationDropdown({
  item,
  active,
  isSuperuser,
  pathname,
}: {
  item: NavItem
  active: boolean
  isSuperuser: boolean
  pathname: string
}) {
  const menuId = useId()
  const [mobileOpen, setMobileOpen] = useState(false)
  const wrapRef = useRef<HTMLLIElement>(null)
  const children = (item.children ?? []).filter((child) => !child.superuserOnly || isSuperuser)

  useEffect(() => {
    setMobileOpen(false)
  }, [pathname])

  useEffect(() => {
    if (!mobileOpen) {
      return
    }
    function onPointerDown(event: MouseEvent) {
      if (!wrapRef.current?.contains(event.target as Node)) {
        setMobileOpen(false)
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setMobileOpen(false)
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [mobileOpen])

  function onParentClick(event: ReactMouseEvent<HTMLAnchorElement>) {
    if (typeof window === 'undefined') {
      return
    }
    if (window.matchMedia('(max-width: 900px)').matches) {
      event.preventDefault()
      setMobileOpen((value) => !value)
    }
  }

  return (
    <li
      ref={wrapRef}
      className={`navbar-nav__item navbar-nav__item--dropdown${
        mobileOpen ? ' navbar-nav__item--open' : ''
      }`}
    >
      <Link
        to={item.to ?? '/stations'}
        className={`navbar-nav__link navbar-nav__link--dropdown${active ? ' navbar-nav__link--active' : ''}`}
        aria-current={active ? 'page' : undefined}
        aria-expanded={mobileOpen}
        aria-controls={menuId}
        onClick={onParentClick}
      >
        <span>{item.label}</span>
        <svg className="navbar-nav__chevron" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <path
            fillRule="evenodd"
            d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z"
            clipRule="evenodd"
          />
        </svg>
      </Link>
      <ul id={menuId} className="navbar-nav__dropdown">
        {children.map((child) => {
          const childActive = child.isActive(pathname)
          return (
            <li key={child.to}>
              <Link
                to={child.to}
                className={`navbar-nav__dropdown-link${childActive ? ' navbar-nav__dropdown-link--active' : ''}`}
                aria-current={childActive ? 'page' : undefined}
                onClick={() => setMobileOpen(false)}
              >
                {child.label}
              </Link>
            </li>
          )
        })}
      </ul>
    </li>
  )
}

export function Navbar() {
  const { user, logout, status } = useAuth()
  const { theme, toggleTheme } = useTheme()
  const location = useLocation()
  const menuId = useId()
  const [menuOpen, setMenuOpen] = useState(false)

  const isSuperuser = status === 'authenticated' && user?.is_superuser === true
  const visibleItems = NAV_ITEMS.filter((item) => !item.superuserOnly || isSuperuser)

  useEffect(() => {
    setMenuOpen(false)
  }, [location.pathname])

  useEffect(() => {
    if (!menuOpen) {
      return
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setMenuOpen(false)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [menuOpen])

  return (
    <header className="navbar">
      <div className="navbar__start">
        <Link to="/" className="navbar-brand">
          <AppLogo size="sm" className="navbar-brand-logo" />
          <span>پنل مدیریت</span>
        </Link>
        <button
          type="button"
          className="navbar-menu-toggle"
          aria-expanded={menuOpen}
          aria-controls={menuId}
          onClick={() => setMenuOpen((open) => !open)}
        >
          <span className="visually-hidden">{menuOpen ? 'بستن منو' : 'باز کردن منو'}</span>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            {menuOpen ? (
              <path strokeLinecap="round" d="M6 6l12 12M18 6L6 18" />
            ) : (
              <path strokeLinecap="round" d="M4 7h16M4 12h16M4 17h16" />
            )}
          </svg>
        </button>
      </div>

      <nav
        id={menuId}
        className={`navbar-nav${menuOpen ? ' navbar-nav--open' : ''}`}
        aria-label="ناوبری اصلی"
      >
        <ul className="navbar-nav__list">
          {visibleItems.map((item) => {
            const active = item.isActive(location.pathname)
            if (item.children?.length) {
              return (
                <NavStationDropdown
                  key={item.to ?? item.label}
                  item={item}
                  active={active}
                  isSuperuser={isSuperuser}
                  pathname={location.pathname}
                />
              )
            }
            return (
              <li key={item.to}>
                <Link
                  to={item.to!}
                  className={`navbar-nav__link${active ? ' navbar-nav__link--active' : ''}`}
                  aria-current={active ? 'page' : undefined}
                >
                  {item.label}
                </Link>
              </li>
            )
          })}
        </ul>
      </nav>

      <div className="navbar-end">
        <button
          type="button"
          className="theme-toggle"
          onClick={toggleTheme}
          aria-label={theme === 'dark' ? 'حالت روشن' : 'حالت تیره'}
          title={theme === 'dark' ? 'حالت روشن' : 'حالت تیره'}
        >
          {theme === 'dark' ? (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z"
              />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z"
              />
            </svg>
          )}
        </button>
        <div className="navbar-user">
          <span className="navbar-user-avatar" aria-hidden="true">
            {userInitial(user?.username)}
          </span>
          <span className="navbar-user-name" aria-label="نام کاربری">
            {user?.username ?? '—'}
          </span>
        </div>
        <div className="navbar-actions" aria-label="عملیات حساب">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => logout()}>
            خروج
          </button>
        </div>
      </div>
    </header>
  )
}
