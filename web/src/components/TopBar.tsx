import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation } from 'react-router-dom'
import clsx from 'clsx'
import { useI18n } from '../i18n'
import { useAuth } from '../lib/auth'
import { MODULES } from '../config/modules'
import { LanguageSwitch } from './LanguageSwitch'
import { IconLogout, IconMenu, IconShield, IconUser } from './Icons'
import { Modal } from './Modal'
import { ChangePasswordForm } from './ChangePasswordForm'
import { useToast } from './Toast'

export function TopBar({
  onToggleSidebar,
  datasetMode
}: {
  onToggleSidebar: () => void
  datasetMode?: 'DEMO' | 'EMPTY'
}) {
  const { t, language } = useI18n()
  const { user, logout } = useAuth()
  const location = useLocation()
  const [menuOpen, setMenuOpen] = useState(false)
  const [passwordOpen, setPasswordOpen] = useState(false)
  const { notify } = useToast()
  const menuRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const handler = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  const active = MODULES.find((module) => location.pathname.startsWith(module.path))
  const title = active ? t(active.labelKey) : t('app.short')
  const roleLabel = user
    ? language === 'zh'
      ? user.role.nameZh ?? user.role.code
      : user.role.nameVi ?? user.role.code
    : ''

  return (
    <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-slate-200 bg-white/95 px-4 backdrop-blur lg:px-6">
      <button
        type="button"
        onClick={onToggleSidebar}
        className="btn-ghost !px-2.5 lg:hidden"
        aria-label={t('topbar.menu')}
      >
        <IconMenu size={20} />
      </button>

      <div className="min-w-0 flex-1">
        <h2 className="truncate text-[15px] font-semibold text-navy-900">{title}</h2>
        <p className="hidden truncate text-xs text-slate-500 sm:block">
          {language === 'zh' ? '工业润滑油状态管理系统' : 'Hệ thống Quản lý Chất lượng Dầu Bôi Trơn'}
        </p>
      </div>

      {datasetMode === 'DEMO' && (
        <span className="hidden items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-amber-700 ring-1 ring-inset ring-amber-600/20 sm:inline-flex">
          {t('demo.badge')}
        </span>
      )}

      <LanguageSwitch />

      <div className="relative" ref={menuRef}>
        <button
          type="button"
          onClick={() => setMenuOpen((value) => !value)}
          className="flex items-center gap-2 rounded-lg border border-slate-200 px-2.5 py-1.5 transition hover:bg-slate-50"
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-navy-800 text-xs font-semibold text-white">
            <IconUser size={15} />
          </span>
          <span className="hidden text-left sm:block">
            <span className="block text-xs font-semibold leading-tight text-navy-900">
              {user?.fullName ?? ''}
            </span>
            <span className="block text-[10px] leading-tight text-slate-500">{roleLabel}</span>
          </span>
        </button>

        {menuOpen && (
          <div className="absolute right-0 mt-2 w-60 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-panel">
            <div className="border-b border-slate-100 px-4 py-3">
              <p className="text-sm font-semibold text-navy-900">{user?.fullName}</p>
              <p className="text-xs text-slate-500">@{user?.username}</p>
              <p className="mt-2 inline-flex rounded bg-navy-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-navy-700">
                {roleLabel}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false)
                setPasswordOpen(true)
              }}
              className="flex w-full items-center gap-2 border-b border-slate-100 px-4 py-3 text-sm text-slate-700 transition hover:bg-slate-50"
            >
              <IconShield size={16} className="text-slate-400" />
              {t('password.change')}
            </button>
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false)
                void logout()
              }}
              className="flex w-full items-center gap-2 px-4 py-3 text-sm text-slate-700 transition hover:bg-slate-50"
            >
              <IconLogout size={16} className="text-slate-400" />
              {t('action.logout')}
            </button>
          </div>
        )}
      </div>
      {createPortal(
      <Modal open={passwordOpen} title={t('password.change')} size="sm" onClose={() => setPasswordOpen(false)}>
        <ChangePasswordForm
          onCancel={() => setPasswordOpen(false)}
          onDone={() => {
            setPasswordOpen(false)
            notify('success', t('password.changed'))
          }}
        />
      </Modal>,
      document.body
      )}
    </header>
  )
}
