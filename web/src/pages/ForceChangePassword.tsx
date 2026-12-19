import { useI18n } from '../i18n'
import { useAuth } from '../lib/auth'
import { LanguageSwitch } from '../components/LanguageSwitch'
import { ChangePasswordForm } from '../components/ChangePasswordForm'

/** Shown instead of the application while the account must change its password. */
export function ForceChangePassword() {
  const { t } = useI18n()
  const { user, logout, refresh } = useAuth()

  return (
    <div className="flex min-h-screen items-center justify-center bg-navy-950 p-4">
      <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-panel">
        <div className="mb-3 flex justify-end">
          <LanguageSwitch />
        </div>
        <div className="mb-4">
          <h2 className="text-lg font-semibold text-navy-900">{t('password.forceTitle')}</h2>
          <p className="mt-1 text-sm text-slate-500">
            {t('password.forceSubtitle')} <span className="font-mono font-semibold">@{user?.username}</span>
          </p>
        </div>
        <ChangePasswordForm onDone={() => void refresh()} onCancel={() => void logout()} />
      </div>
    </div>
  )
}
