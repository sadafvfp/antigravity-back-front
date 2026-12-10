import { Link } from 'react-router-dom'
import type { ReactNode } from 'react'

import { useAuth } from '../auth/AuthContext'

type HubCard = {
  to: string
  title: string
  description: string
  icon: ReactNode
  superuserOnly?: boolean
}

function IconLive() {
  return (
    <svg className="nav-card-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
      <path strokeLinecap="round" strokeLinejoin="round" d="M13 10V3L4 14h7v7l9-11h-7z" />
    </svg>
  )
}

function IconReports() {
  return (
    <svg className="nav-card-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
      />
    </svg>
  )
}

function IconCharts() {
  return (
    <svg className="nav-card-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
      <path strokeLinecap="round" strokeLinejoin="round" d="M7 12l3-3 3 3 4-4M8 21l4-4 4 4M3 4h18M4 4h16v12a1 1 0 01-1 1H5a1 1 0 01-1-1V4z" />
    </svg>
  )
}

function IconAdmin() {
  return (
    <svg className="nav-card-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
      />
      <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
    </svg>
  )
}

const CARDS: HubCard[] = [
  {
    to: '/stations/monitoring',
    title: 'پایش لحظه‌ای',
    description: 'نمایش آخرین دادهٔ اندازه‌گیری‌شده از ایستگاه‌های پایش.',
    icon: <IconLive />,
  },
  {
    to: '/stations/reports',
    title: 'تاریخچه و گزارش‌ها',
    description: 'تاریخچهٔ داده، فیلتر بازهٔ زمانی و دریافت خروجی اکسل.',
    icon: <IconReports />,
  },
  {
    to: '/stations/charts',
    title: 'نمودارهای ایستگاه',
    description: 'نمایش نمودارهای تحلیلی ایستگاه‌ها (به‌زودی).',
    icon: <IconCharts />,
  },
  {
    to: '/stations/admin',
    title: 'مدیریت اطلاعات ایستگاه‌ها',
    description: '',
    icon: <IconAdmin />,
    superuserOnly: true,
  },
]

export function StationsHubPage() {
  const { user, status } = useAuth()
  const isSuperuser = status === 'authenticated' && user?.is_superuser === true
  const visible = CARDS.filter((card) => !card.superuserOnly || isSuperuser)

  return (
    <main className="page">
      <header className="dashboard-header">
        <p className="breadcrumb">
          <Link to="/">داشبورد</Link>
          <span aria-hidden="true"> / </span>
          <span>ایستگاه‌ها</span>
        </p>
        <h1 className="page-title">مدیریت و پایش ایستگاه‌ها</h1>
       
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
