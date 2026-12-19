import { useState, type FormEvent } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { useI18n } from '../i18n'
import { LanguageSwitch } from '../components/LanguageSwitch'
import { IconFlask, IconShield } from '../components/Icons'

export function Login() {
  const { t, language } = useI18n()
  const { user, loading, login } = useAuth()
  const location = useLocation()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-navy-950 text-sm text-slate-300">
        {t('login.loading')}
      </div>
    )
  }

  if (user) {
    const target = (location.state as { from?: string } | null)?.from ?? '/dashboard'
    return <Navigate to={target} replace />
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    setSubmitting(true)
    try {
      await login(username.trim(), password)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('login.error'))
    } finally {
      setSubmitting(false)
    }
  }

  const features = ['login.feature1', 'login.feature2', 'login.feature3', 'login.feature4'] as const

  return (
    <div className="flex min-h-screen bg-navy-950">
      <div className="relative hidden flex-1 flex-col justify-between overflow-hidden p-12 lg:flex">
        <div
          className="pointer-events-none absolute inset-0 opacity-40"
          style={{
            backgroundImage:
              'radial-gradient(circle at 18% 22%, rgba(59,130,246,.35), transparent 42%), radial-gradient(circle at 82% 78%, rgba(14,116,144,.35), transparent 45%)'
          }}
        />
        <div className="relative">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-white/10 text-white ring-1 ring-white/15">
              <IconFlask size={26} />
            </div>
            <div>
              <p className="text-base font-bold tracking-wide text-white">EQUIPMENT MAINTENANCE CENTER</p>
              <p className="text-xs text-slate-400">设备保全管理中心</p>
            </div>
          </div>
        </div>

        <div className="relative max-w-xl">
          <h1 className="text-3xl font-semibold leading-tight text-white">
            {language === 'zh'
              ? '轮胎工厂设备保全与状态监测平台'
              : 'Nền tảng quản lý bảo trì và giám sát tình trạng thiết bị'}
          </h1>
          <ul className="mt-8 space-y-3">
            {features.map((key) => (
              <li key={key} className="flex items-start gap-3 text-sm text-slate-300">
                <span className="mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/20 text-emerald-400">
                  <IconShield size={12} />
                </span>
                {t(key)}
              </li>
            ))}
          </ul>
        </div>

        <p className="relative text-xs text-slate-500">
          {language === 'zh'
            ? '© 2026 轮胎制造有限公司 · 设备保全部'
            : '© 2026 Công ty TNHH Sản xuất Lốp xe · Bộ phận Bảo trì Thiết bị'}
        </p>
      </div>

      <div className="flex w-full flex-col justify-center bg-white px-6 py-10 sm:px-12 lg:w-[520px] lg:shrink-0">
        <div className="mb-8 flex items-center justify-between lg:justify-end">
          <div className="flex items-center gap-2 lg:hidden">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-navy-900 text-white">
              <IconFlask size={20} />
            </div>
            <p className="text-sm font-bold text-navy-900">EQUIPMENT MAINTENANCE CENTER</p>
          </div>
          <LanguageSwitch />
        </div>

        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-navy-900">{t('login.title')}</h2>
          <p className="mt-1.5 text-sm text-slate-500">{t('login.subtitle')}</p>
        </div>

        <form onSubmit={handleSubmit} className="mt-7 space-y-4">
          <div>
            <label className="label-base" htmlFor="username">
              {t('login.username')}
            </label>
            <input
              id="username"
              className="input-base"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              autoComplete="username"
              required
              autoFocus
            />
          </div>
          <div>
            <label className="label-base" htmlFor="password">
              {t('login.password')}
            </label>
            <input
              id="password"
              type="password"
              className="input-base"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="current-password"
              required
            />
          </div>

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">
              {error}
            </div>
          )}

          <button type="submit" className="btn-primary w-full !py-2.5" disabled={submitting}>
            {submitting ? t('login.loading') : t('login.submit')}
          </button>
        </form>
      </div>
    </div>
  )
}
