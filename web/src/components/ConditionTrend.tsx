import { useEffect, useMemo, useState } from 'react'
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api, buildQuery } from '../lib/api'
import type { ConditionResponse, VibrationPointDetail } from '../lib/types'
import { useI18n } from '../i18n'
import { PointTrendChart } from './PointTrendChart'
import { EmptyState } from './EmptyState'

type Monthly = {
  month: string
  measured: number
  avgMax: number | null
  top: number | null
  A: number
  B: number
  C: number
  D: number
  thermalCount: number
  avgTemp: number | null
  maxTemp: number | null
}

const LEVEL_RANK: Record<string, number> = { CRIT: 4, WARN: 3, WATCH: 2, OK: 1 }

/** Trend tab for gearboxes / hydraulic stations: fleet picture by month, then one point in detail. */
export function ConditionTrend() {
  const { language } = useI18n()
  const L = (vi: string, zh: string) => (language === 'zh' ? zh : vi)
  const [component, setComponent] = useState('')
  const [monthly, setMonthly] = useState<Monthly[]>([])
  const [cond, setCond] = useState<ConditionResponse | null>(null)
  const [pointId, setPointId] = useState<number | null>(null)
  const [detail, setDetail] = useState<VibrationPointDetail | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    setLoading(true)
    const q = buildQuery({ component: component || undefined })
    Promise.all([api<{ items: Monthly[] }>('/condition/monthly' + q), api<ConditionResponse>('/condition' + q)])
      .then(([m, c]) => {
        setMonthly(m.items)
        setCond(c)
      })
      .catch(() => {
        setMonthly([])
        setCond(null)
      })
      .finally(() => setLoading(false))
  }, [component])

  // points ordered worst first; the worst one is shown by default
  const options = useMemo(
    () =>
      [...(cond?.points ?? [])].sort(
        (a, b) => (LEVEL_RANK[b.level ?? ''] ?? 0) - (LEVEL_RANK[a.level ?? ''] ?? 0) || (b.vibration?.max ?? 0) - (a.vibration?.max ?? 0)
      ),
    [cond]
  )
  useEffect(() => {
    if (options.length && (pointId === null || !options.some((p) => p.id === pointId))) setPointId(options[0].id)
  }, [options, pointId])
  useEffect(() => {
    if (pointId === null) return
    setDetail(null)
    api<VibrationPointDetail>('/vibration/points/' + pointId).then(setDetail).catch(() => setDetail(null))
  }, [pointId])

  const current = options.find((p) => p.id === pointId) ?? null
  const hasTemp = monthly.some((m) => m.avgTemp !== null)

  if (loading) return <div className="card p-10 text-center text-sm text-slate-500">{L('Đang tải…', '加载中…')}</div>
  if (!cond || !cond.points.length) {
    return <EmptyState title={L('Chưa có số liệu rung động hộp số / trạm thủy lực', '暂无齿轮箱 / 液压站振动数据')} />
  }

  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-end gap-3 p-4">
        <div>
          <label className="label-base" htmlFor="ct-comp">{L('Bộ phận', '部位')}</label>
          <select id="ct-comp" className="input-base" value={component} onChange={(e) => setComponent(e.target.value)}>
            <option value="">{L('Hộp số + trạm thủy lực', '减速机 + 液压站')}</option>
            <option value="GEARBOX">{L('Hộp số giảm tốc', '减速机')}</option>
            <option value="HYDRAULIC">{L('Trạm thủy lực', '液压站')}</option>
          </select>
        </div>
        <p className="text-xs text-slate-500">
          {cond.summary.points} {L('điểm đo', '测点')} · {cond.summary.withThermal} {L('điểm có ảnh nhiệt', '个测点有热成像')}
        </p>
      </div>

      <section className="card p-4">
        <h3 className="mb-1 text-sm font-semibold text-navy-900">{L('Phân bố cấp rung theo tháng', '各月振动等级分布')}</h3>
        <p className="mb-2 text-xs text-slate-500">
          {L('Mỗi điểm lấy lần đo cuối của tháng. Cột = số điểm theo cấp; đường = vận tốc max trung bình (mm/s)', '每个测点取当月最后一次测量。柱 = 各等级测点数；线 = 平均最大速度 (mm/s)')}
          {hasTemp ? L('; đường đỏ = nhiệt độ trung bình (°C)', '；红线 = 平均温度 (°C)') : ''}
        </p>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={monthly} margin={{ top: 8, right: 8, left: -14, bottom: 0 }}>
              <CartesianGrid stroke="#eef2f7" vertical={false} />
              <XAxis dataKey="month" tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} />
              <YAxis yAxisId="n" tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} allowDecimals={false} />
              <YAxis yAxisId="v" orientation="right" tick={{ fontSize: 10, fill: '#294580' }} axisLine={false} tickLine={false} />
              {hasTemp && <YAxis yAxisId="t" orientation="right" hide domain={[0, 'auto']} />}
              <Tooltip contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #e2e8f0' }} />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Bar yAxisId="n" dataKey="A" stackId="g" fill="#10b981" />
              <Bar yAxisId="n" dataKey="B" stackId="g" fill="#0ea5e9" />
              <Bar yAxisId="n" dataKey="C" stackId="g" fill="#f59e0b" />
              <Bar yAxisId="n" dataKey="D" stackId="g" fill="#dc2626" />
              <Line yAxisId="v" dataKey="avgMax" name={L('TB max mm/s', '平均最大 mm/s')} stroke="#294580" strokeWidth={2} dot={{ r: 2.5 }} connectNulls />
              {hasTemp && <Line yAxisId="t" dataKey="avgTemp" name={L('TB nhiệt °C', '平均温度 °C')} stroke="#e11d48" strokeDasharray="5 3" strokeWidth={2} dot={{ r: 2.5 }} connectNulls />}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </section>

      <section className="card p-4">
        <div className="mb-3 flex flex-wrap items-end gap-3">
          <div className="min-w-[280px] flex-1">
            <label className="label-base" htmlFor="ct-point">{L('Điểm đo (xếp từ xấu nhất)', '测点（按严重程度排序）')}</label>
            <select id="ct-point" className="input-base" value={pointId ?? ''} onChange={(e) => setPointId(Number(e.target.value))}>
              {options.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.machineCode} · {p.position} — {p.vibration?.max?.toFixed(2) ?? '—'} mm/s{p.thermal ? ' · ' + p.thermal.tempMax + ' °C' : ''}
                </option>
              ))}
            </select>
          </div>
        </div>
        {detail ? <PointTrendChart detail={detail} height={300} /> : <p className="py-10 text-center text-xs text-slate-400">{L('Đang tải…', '加载中…')}</p>}
        {current?.vibration && (
          <div className="mt-3 grid grid-cols-2 gap-3 text-xs md:grid-cols-4">
            <Stat label={L('Lần đo gần nhất', '最近一次')} value={(current.vibration.max?.toFixed(3) ?? '—') + ' mm/s · ' + (current.vibration.grade ?? '—')} sub={current.vibration.date} />
            <Stat label={L('So với lần trước', '较上次')} value={current.vibration.changePct === null ? '—' : (current.vibration.changePct > 0 ? '+' : '') + current.vibration.changePct + ' %'} sub={current.vibration.rising ? L('tăng mạnh', '明显上升') : ''} />
            <Stat label={L('Độ dốc', '斜率')} value={current.vibration.slope === null ? L('cần ≥ 3 lần đo', '需 ≥ 3 次') : (current.vibration.slope > 0 ? '+' : '') + current.vibration.slope + ' mm/s/' + L('tháng', '月')} sub={current.vibration.series.length + ' ' + L('lần đo gần nhất', '次最近测量')} />
            <Stat label={L('Ảnh nhiệt', '热成像')} value={current.thermal ? current.thermal.tempMax + ' °C' : 'THIẾU DỮ LIỆU / 数据缺失'} sub={current.thermal?.date ?? ''} />
          </div>
        )}
        {current?.vibration?.hint && (
          <p className="mt-3 rounded-md bg-violet-50 px-3 py-2 text-xs text-violet-800">
            {L(current.vibration.hint.vi, current.vibration.hint.zh)} — {L('chỉ là gợi ý hướng kiểm tra', '仅为检查方向提示')}
          </p>
        )}
      </section>
    </div>
  )
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-lg bg-slate-50 p-2.5">
      <p className="text-[11px] text-slate-500">{label}</p>
      <p className="font-semibold text-navy-900 tabular-nums">{value}</p>
      {sub ? <p className="text-[10.5px] text-slate-400">{sub}</p> : null}
    </div>
  )
}
