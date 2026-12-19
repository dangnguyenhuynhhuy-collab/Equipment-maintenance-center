import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../lib/api'
import { useI18n } from '../i18n'
import { useAuth } from '../lib/auth'
import { PROCESS_LABEL, type ThermalOverview } from '../lib/maintenance'

/** Maintenance summary at the top of the dashboard: thermal alarms per process. */
export function MaintenancePanel() {
  const { language } = useI18n()
  const L = (vi: string, zh: string) => (language === 'zh' ? zh : vi)
  const { can } = useAuth()
  const allowed = can('maintenance.view')
  const [thermal, setThermal] = useState<ThermalOverview | null>(null)

  useEffect(() => {
    if (!allowed) return
    api<ThermalOverview>('/maintenance/thermal/overview').then(setThermal).catch(() => setThermal(null))
  }, [allowed])

  if (!allowed || !thermal) return null
  const alarms = thermal ? thermal.summary.crit + thermal.summary.warn : 0

  return (
    <section className="card mb-5 p-4">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold text-navy-900">
          {alarms
            ? L(alarms + ' điểm ảnh nhiệt cần xử lý', alarms + ' 个热像点需处理')
            : L('Ảnh nhiệt các công đoạn đều trong ngưỡng', '各工序热像均在阈值内')}
        </h2>
        <span className="flex gap-3 text-xs">
          <Link to="/process-thermal" className="text-navy-700 hover:underline">{L('Ảnh nhiệt công đoạn', '工序红外热像')} →</Link>
          <Link to="/maintenance-report" className="text-navy-700 hover:underline">{L('Báo cáo tháng', '月报')} →</Link>
        </span>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
        {(thermal?.byProcess ?? []).map((b) => (
          <Link key={b.process} to="/process-thermal" className="rounded-lg border border-slate-200 p-3 hover:shadow-sm">
            <p className="text-xs text-slate-500">{L(PROCESS_LABEL[b.process].vi, PROCESS_LABEL[b.process].zh)}</p>
            <p className="mt-1 text-sm">
              {b.crit > 0 && <b className="mr-2 text-red-700">{b.crit} {L('nguy hiểm', '危险')}</b>}
              {b.warn > 0 && <b className="text-amber-700">{b.warn} {L('cảnh báo', '警告')}</b>}
              {!b.crit && !b.warn && <span className="text-emerald-700">{L('Ổn định', '稳定')}</span>}
            </p>
          </Link>
        ))}
      </div>
    </section>
  )
}
