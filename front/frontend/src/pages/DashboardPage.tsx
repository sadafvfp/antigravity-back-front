import { Link } from 'react-router-dom'
import type { ReactNode } from 'react'

import { useAuth } from '../auth/AuthContext'
import { IconCsvSheet } from '../components/csv/CsvIcons'

type NavCard = {
  to: string
  title: string
  description: string
  icon: ReactNode
  superuserOnly?: boolean
}

function IconUsers() {
  return (
    <svg className="nav-card-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z"
      />
    </svg>
  )
}

function IconStations() {
  return (
    <svg className="nav-card-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"
      />
      <path strokeLinecap="round" strokeLinejoin="round" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
    </svg>
  )
}

function IconProfile() {
  return (
    <svg className="nav-card-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z"
      />
    </svg>
  )
}

const CARDS: NavCard[] = [
  {
    to: '/users',
    title: 'مدیریت کاربران',
    description: 'ایجاد، ویرایش و حذف کاربران — فقط مدیر سیستم.',
    icon: <IconUsers />,
    superuserOnly: true,
  },
  {
    to: '/stations',
    title: 'مدیریت و پایش ایستگاه‌ها',
    description: 'پایش لحظه‌ای، گزارش‌ها، نمودارها و ...  ',
    icon: <IconStations />,
  },
  {
    to: '/csv-reports',
    title: 'گزارش فایل‌های CSV',
    description: 'مشاهده و دانلود فایل‌های CSV روزانهٔ ایستگاه‌ها.',
    icon: <IconCsvSheet className="nav-card-icon" />,
  },
  {
    to: '/profile',
    title: 'پروفایل',
    description: 'اطلاعات حساب و تنظیمات شخصی شما.',
    icon: <IconProfile />,
  },
]

export function DashboardPage() {
  const { user, status } = useAuth()
  const isSuperuser = status === 'authenticated' && user?.is_superuser === true
  const displayName = user?.username?.trim() || 'کاربر'

  const visible = CARDS.filter((card) => !card.superuserOnly || isSuperuser)

  return (
    <main className="page">
      <header className="dashboard-header">
        <h1 className="page-title">داشبورد</h1>
      
        <p className="dashboard-welcome" role="status">
          سلام <strong>{displayName}</strong> به پنل مدیریت خوش آمدید. 
        </p>
      </header>
      <div className="card-grid">
        {visible.map((card) => (
          <Link key={card.to} to={card.to} className="card nav-card">
            <span className="nav-card-icon-wrap" aria-hidden="true">
              {card.icon}
            </span>
            <h2>{card.title}</h2>
            <p>{card.description}</p>
            <span className="nav-card-arrow" aria-hidden="true">
              ورود به بخش ←
            </span>
          </Link>
        ))}
      </div>
    </main>
  )
}
