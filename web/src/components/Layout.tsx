import { useEffect, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import clsx from 'clsx'
import { Sidebar } from './Sidebar'
import { TopBar } from './TopBar'
import { useAuth } from '../lib/auth'
import { api } from '../lib/api'
import type { MetaResponse } from '../lib/types'
import { useI18n } from '../i18n'
import { DEMO_MODE } from '../lib/demo'

export function Layout() {
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [datasetMode, setDatasetMode] = useState<'DEMO' | 'EMPTY'>('EMPTY')
  const { can } = useAuth()
  const { t } = useI18n()
  const location = useLocation()

  useEffect(() => {
    api<MetaResponse>('/meta')
      .then((data) => setDatasetMode(data.system.datasetMode))
      .catch(() => setDatasetMode('EMPTY'))
  }, [])

  useEffect(() => {
    setMobileOpen(false)
  }, [location.pathname])

  return (
    <div className="flex h-screen w-full overflow-hidden bg-surface print:block print:h-auto print:overflow-visible print:bg-white">
      <div className={clsx('hidden shrink-0 lg:block print:!hidden', collapsed ? 'w-[72px]' : 'w-[268px]')}>
        <Sidebar collapsed={collapsed} />
      </div>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div className="absolute inset-0 bg-navy-950/50" onClick={() => setMobileOpen(false)} />
          <div className="relative z-10 h-full">
            <Sidebar collapsed={false} mobile onNavigate={() => setMobileOpen(false)} />
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col print:block">
        <div className="print:hidden">
          <TopBar onToggleSidebar={() => setMobileOpen(true)} datasetMode={datasetMode} />
        </div>
        <main className="flex-1 overflow-y-auto px-4 py-5 lg:px-6 lg:py-6 print:overflow-visible print:p-0">
          <div className="mx-auto w-full max-w-[1600px] animate-fadeUp">
            {DEMO_MODE && (
              <div className="mb-5 flex items-start gap-2.5 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-[13px] text-sky-800">
                <span className="mt-0.5 h-2 w-2 shrink-0 rounded-full bg-sky-500" />
                <span>{t('preview.banner')}</span>
              </div>
            )}
            {!DEMO_MODE && datasetMode === 'DEMO' && (
              <div className="mb-5 flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] text-amber-800">
                <span className="mt-0.5 h-2 w-2 shrink-0 rounded-full bg-amber-500" />
                <span>{t('demo.banner')}</span>
              </div>
            )}
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  )
}
