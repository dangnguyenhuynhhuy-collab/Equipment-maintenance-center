import { useState, type FormEvent } from 'react'
import { useI18n } from '../i18n'
import { useAuth } from '../lib/auth'

/** Change password form, used by the forced first-login screen and the user menu. */
export function ChangePasswordForm({ onDone, onCancel }: { onDone: () => void; onCancel?: () => void }) {
  const { t } = useI18n()
  const { changePassword } = useAuth()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    if (next !== confirm) {
      setError(t('password.mismatch'))
      return
    }
    setSubmitting(true)
    try {
      await changePassword(current, next)
      onDone()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('password.failed'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <label className="label-base" htmlFor="current-password">{t('password.current')}</label>
        <input
          id="current-password"
          type="password"
          autoComplete="current-password"
          className="input-base"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          required
        />
      </div>
      <div>
        <label className="label-base" htmlFor="new-password">{t('password.new')}</label>
        <input
          id="new-password"
          type="password"
          autoComplete="new-password"
          className="input-base"
          value={next}
          onChange={(e) => setNext(e.target.value)}
          required
        />
        <p className="mt-1 text-xs text-slate-500">{t('password.rules')}</p>
      </div>
      <div>
        <label className="label-base" htmlFor="confirm-password">{t('password.confirm')}</label>
        <input
          id="confirm-password"
          type="password"
          autoComplete="new-password"
          className="input-base"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          required
        />
      </div>
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">{error}</div>
      )}
      <div className="flex justify-end gap-2">
        {onCancel && (
          <button type="button" className="btn btn-ghost" onClick={onCancel}>
            {t('action.cancel')}
          </button>
        )}
        <button type="submit" className="btn-primary" disabled={submitting}>
          {submitting ? t('action.saving') : t('password.submit')}
        </button>
      </div>
    </form>
  )
}
