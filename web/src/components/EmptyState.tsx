import { IconInbox } from './Icons'
import { useI18n } from '../i18n'

export function EmptyState({
  title,
  description,
  hint
}: {
  title?: string
  description?: string
  hint?: string
}) {
  const { t } = useI18n()
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-14 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-full bg-slate-100 text-slate-400">
        <IconInbox size={26} />
      </div>
      <p className="text-sm font-semibold text-slate-700">{title ?? t('empty.title')}</p>
      {description && <p className="max-w-md text-sm text-slate-500">{description}</p>}
      {hint && <p className="max-w-md text-xs text-slate-400">{hint}</p>}
    </div>
  )
}
