import { Link } from 'react-router-dom'

type PlaceholderPageProps = {
  title: string
  description: string
}

export function PlaceholderPage({ title, description }: PlaceholderPageProps) {
  return (
    <main className="page">
      <h1 className="page-title">{title}</h1>
      <p className="lead">{description}</p>
      <div className="card placeholder-card">
        <p className="lead placeholder-note">
          این صفحه به‌زودی با اتصال به API تکمیل می‌شود. فعلاً می‌توانید از داشبورد سایر بخش‌ها را
          امتحان کنید.
        </p>
        <div className="placeholder-actions">
          <Link to="/" className="btn btn-outline">
            بازگشت به داشبورد
          </Link>
        </div>
      </div>
    </main>
  )
}
