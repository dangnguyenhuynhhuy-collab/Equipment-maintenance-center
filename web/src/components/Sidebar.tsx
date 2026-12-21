import clsx from 'clsx'
import { NavLink } from 'react-router-dom'
import { useI18n } from '../i18n'
import { useAuth } from '../lib/auth'
import { GROUP_LABEL, GROUP_ORDER, MODULES } from '../config/modules'
import { IconFlask } from './Icons'

export function Sidebar({
  collapsed,
  onNavigate,
  mobile
}: {
  collapsed: boolean
  onNavigate?: () => void
  mobile?: boolean
}) {
  const { t, language } = useI18n()
  const { can } = useAuth()

  const visible = MODULES.filter((module) => !module.hidden && can(module.permission))

  return (
    <aside
      className={clsx(
        'flex h-full flex-col bg-navy-950 text-slate-300 transition-all duration-200',
        collapsed && !mobile ? 'w-[72px]' : 'w-[268px]'
      )}
    >
      <div className={clsx('flex items-center gap-3 border-b border-white/10 px-4 py-4', collapsed && !mobile && 'justify-center px-2')}>
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-navy-700 text-white shadow-lg shadow-navy-950/40">
          <IconFlask size={22} />
        </div>
        {(!collapsed || mobile) && (
          <div className="min-w-0">
            <p className="truncate text-[13px] font-bold leading-tight tracking-wide text-white">
              {language === 'zh' ? '设备保全管理中心' : 'EQUIPMENT MAINTENANCE CENTER'}
            </p>
            <p className="truncate text-[11px] leading-tight text-slate-400">
              {language === 'zh' ? '设备保全管理信息系统' : 'Trung tâm Bảo trì Thiết bị'}
            </p>
          </div>
        )}
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4">
        {GROUP_ORDER.map((group) => {
          const items = visible.filter((module) => module.group === group)
          if (!items.length) return null
          return (
            <div key={group} className="mb-4">
              {(!collapsed || mobile) && (
                <p className="mb-1.5 px-3 text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500">
                  {t(GROUP_LABEL[group])}
                </p>
              )}
              <ul className="space-y-0.5">
                {items.map((module) => {
                  const Icon = module.icon
                  return (
                    <li key={module.path}>
                      <NavLink
                        to={module.path}
                        onClick={onNavigate}
                        title={t(module.labelKey)}
                        className={({ isActive }) =>
                          clsx(
                            'group flex items-center gap-3 rounded-lg px-3 py-2.5 text-[13px] font-medium transition',
                            collapsed && !mobile && 'justify-center px-0',
                            isActive
                              ? 'bg-navy-800 text-white shadow-inner'
                              : 'text-slate-400 hover:bg-navy-900 hover:text-slate-100'
                          )
                        }
                      >
                        <Icon size={18} className="shrink-0" />
                        {(!collapsed || mobile) && (
                          <>
                            <span className="truncate">{t(module.labelKey)}</span>
                            {!module.implemented && (
                              <span className="ml-auto rounded bg-navy-800 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-slate-400">
                                P{module.phase}
                              </span>
                            )}
                          </>
                        )}
                      </NavLink>
                    </li>
                  )
                })}
              </ul>
            </div>
          )
        })}
      </nav>

      {(!collapsed || mobile) && (
        <div className="border-t border-white/10 px-4 py-3">
          <p className="text-[10px] uppercase tracking-wider text-slate-500">
            {language === 'zh' ? '版本' : 'Phiên bản'} v1.0.0 · Phase 4
          </p>
          <p className="mt-0.5 text-[10px] text-slate-600">
            {language === 'zh' ? 'PostgreSQL · Node.js · React' : 'PostgreSQL · Node.js · React'}
          </p>
        </div>
      )}
    </aside>
  )
}
