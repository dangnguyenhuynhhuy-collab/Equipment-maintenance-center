import clsx from 'clsx'
import { useI18n, type TranslationKey } from '../i18n'
import { DICT } from '../i18n/dictionary'
import type { ConditionStatus } from '../lib/types'

const STYLES: Record<ConditionStatus, string> = {
  GREEN: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  YELLOW: 'bg-amber-50 text-amber-700 ring-amber-600/25',
  ORANGE: 'bg-orange-50 text-orange-700 ring-orange-600/25',
  RED: 'bg-red-50 text-red-700 ring-red-600/20',
  PENDING: 'bg-slate-100 text-slate-600 ring-slate-500/20',
  PENDING_STANDARD: 'bg-violet-50 text-violet-700 ring-violet-600/20'
}

const DOTS: Record<ConditionStatus, string> = {
  GREEN: 'bg-emerald-500',
  YELLOW: 'bg-amber-500',
  ORANGE: 'bg-orange-500',
  RED: 'bg-red-500',
  PENDING: 'bg-slate-400',
  PENDING_STANDARD: 'bg-violet-500'
}


const PROCESS_STYLES: Record<string, string> = {
  PLANNED: 'bg-slate-100 text-slate-700 ring-slate-500/20',
  SAMPLING: 'bg-blue-50 text-blue-700 ring-blue-600/20',
  SUBMITTED: 'bg-indigo-50 text-indigo-700 ring-indigo-600/20',
  TESTING: 'bg-amber-50 text-amber-700 ring-amber-600/25',
  COMPLETED: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  OVERDUE: 'bg-red-50 text-red-700 ring-red-600/20',
  REGISTERED: 'bg-slate-100 text-slate-700 ring-slate-500/20',
  IN_LAB: 'bg-violet-50 text-violet-700 ring-violet-600/20',
  ANALYZED: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  REJECTED: 'bg-red-50 text-red-700 ring-red-600/20'
}

const PROCESS_DOTS: Record<string, string> = {
  PLANNED: 'bg-slate-400',
  SAMPLING: 'bg-blue-500',
  SUBMITTED: 'bg-indigo-500',
  TESTING: 'bg-amber-500',
  COMPLETED: 'bg-emerald-500',
  OVERDUE: 'bg-red-500',
  REGISTERED: 'bg-slate-400',
  IN_LAB: 'bg-violet-500',
  ANALYZED: 'bg-emerald-500',
  REJECTED: 'bg-red-500'
}

/**
 * Badge for the workflow statuses of a test plan or a sample
 * (unlike the oil condition badge these are process states, not limits).
 */
export function ProcessBadge({
  status,
  prefix
}: {
  status: string
  prefix: 'planStatus' | 'sampleStatus'
}) {
  const { t } = useI18n()
  const key = (prefix + '.' + status) as TranslationKey
  const label = DICT[key] ? t(key) : status
  return (
    <span
      className={clsx(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset',
        PROCESS_STYLES[status] ?? 'bg-slate-100 text-slate-700 ring-slate-500/20'
      )}
    >
      <span className={clsx('h-1.5 w-1.5 rounded-full', PROCESS_DOTS[status] ?? 'bg-slate-400')} />
      {label}
    </span>
  )
}

export function StatusBadge({
  status,
  short = false,
  className
}: {
  status: ConditionStatus
  short?: boolean
  className?: string
}) {
  const { t } = useI18n()
  const key = (short ? 'status.' + status + '.short' : 'status.' + status) as TranslationKey
  return (
    <span
      className={clsx(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset',
        STYLES[status],
        className
      )}
    >
      <span className={clsx('h-1.5 w-1.5 rounded-full', DOTS[status])} />
      {t(key)}
    </span>
  )
}
