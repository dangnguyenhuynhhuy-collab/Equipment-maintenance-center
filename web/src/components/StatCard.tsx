import clsx from 'clsx'
import type { ReactNode } from 'react'

export function StatCard({
  label,
  value,
  unit,
  icon,
  tone = 'default',
  footer
}: {
  label: string
  value: ReactNode
  unit?: string
  icon?: ReactNode
  tone?: 'default' | 'green' | 'yellow' | 'orange' | 'red' | 'navy'
  footer?: ReactNode
}) {
  const tones: Record<string, string> = {
    default: 'text-navy-800 bg-navy-50',
    green: 'text-emerald-600 bg-emerald-50',
    yellow: 'text-amber-600 bg-amber-50',
    orange: 'text-orange-600 bg-orange-50',
    red: 'text-red-600 bg-red-50',
    navy: 'text-navy-700 bg-navy-50'
  }
  return (
    <div className="card flex items-start gap-4 p-4 transition hover:shadow-panel">
      {icon && (
        <div className={clsx('flex h-11 w-11 shrink-0 items-center justify-center rounded-xl', tones[tone])}>
          {icon}
        </div>
      )}
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 text-[11px] font-medium uppercase leading-tight tracking-wide text-slate-500">{label}</p>
        <p className="mt-1 flex items-baseline gap-1">
          <span className="text-2xl font-semibold leading-none text-navy-900">{value}</span>
          {unit && <span className="text-xs font-medium text-slate-400">{unit}</span>}
        </p>
        {footer && <div className="mt-2">{footer}</div>}
      </div>
    </div>
  )
}
