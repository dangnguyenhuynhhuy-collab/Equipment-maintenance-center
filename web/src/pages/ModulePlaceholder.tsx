import { useLocation } from 'react-router-dom'
import { useI18n } from '../i18n'
import { MODULES } from '../config/modules'
import { MODULE_SCOPES } from '../config/moduleScopes'
import { PageHeader } from '../components/PageHeader'
import { IconClipboard } from '../components/Icons'

export function ModulePlaceholder() {
  const location = useLocation()
  const { t, language } = useI18n()
  const module = MODULES.find((item) => location.pathname.startsWith(item.path))
  const scope = module ? MODULE_SCOPES[module.path] ?? [] : []

  if (!module) return null

  return (
    <div>
      <PageHeader
        title={t(module.labelKey)}
        subtitle={t('module.comingSoon')}
        actions={
          <span className="rounded-full bg-navy-50 px-3 py-1.5 text-xs font-semibold text-navy-700 ring-1 ring-inset ring-navy-600/20">
            {t('phase.badge')} {module.phase}
          </span>
        }
      />

      <div className="card p-6">
        <div className="flex items-start gap-4">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-navy-50 text-navy-600">
            <IconClipboard size={22} />
          </div>
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-navy-900">{t('module.scope')}</h3>
            <ul className="mt-3 space-y-2">
              {scope.map((item) => (
                <li key={item.vi} className="flex items-start gap-2.5 text-sm text-slate-600">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-navy-400" />
                  {language === 'zh' ? item.zh : item.vi}
                </li>
              ))}
            </ul>
            <p className="mt-5 rounded-lg bg-slate-50 px-3.5 py-3 text-xs leading-relaxed text-slate-500">
              {t('module.noFakeData')}
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}
