import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts'
import { api, buildQuery } from '../lib/api'
import type { MetaResponse, TrackedEquipmentItems, TrackedParameter, TrendSeries } from '../lib/types'
import { useI18n, type TranslationKey } from '../i18n'
import { formatDate, formatMonth, formatNumber } from '../lib/format'
import { PageHeader } from '../components/PageHeader'
import { EmptyState } from '../components/EmptyState'
import { StatCard } from '../components/StatCard'
import { IconRefresh, IconTrend } from '../components/Icons'
import { ConditionTrend } from '../components/ConditionTrend'

const DIRECTION_STYLE: Record<string, string> = {
  UP: 'bg-red-50 text-red-700 ring-red-600/20',
  DOWN: 'bg-blue-50 text-blue-700 ring-blue-600/20',
  STABLE: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  UNKNOWN: 'bg-slate-100 text-slate-600 ring-slate-500/20'
}

function OilTrend() {
  const { t, language } = useI18n()
  const tr = (key: string) => t(key as TranslationKey)
  const [parameters, setParameters] = useState<TrackedParameter[]>([])
  const [parameterCode, setParameterCode] = useState('VISCOSITY_40')
  const [equipmentId, setEquipmentId] = useState('')
  const [series, setSeries] = useState<TrendSeries | null>(null)
  const [loading, setLoading] = useState(true)
  const [meta, setMeta] = useState<MetaResponse | null>(null)
  const [equipmentDetail, setEquipmentDetail] = useState<TrackedEquipmentItems | null>(null)

  useEffect(() => {
    api<{ items: TrackedParameter[] }>('/trends/parameters')
      .then((data) => setParameters(data.items))
      .catch(() => setParameters([]))
    api<MetaResponse>('/meta').then(setMeta).catch(() => setMeta(null))
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await api<TrendSeries>(
        '/trends' + buildQuery({ parameterCode, equipmentId: equipmentId || undefined })
      )
      setSeries(data)
    } catch {
      setSeries(null)
    } finally {
      setLoading(false)
    }
  }, [parameterCode, equipmentId])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (!equipmentId) {
      setEquipmentDetail(null)
      return
    }
    api<TrackedEquipmentItems>('/trends/equipment/' + equipmentId)
      .then(setEquipmentDetail)
      .catch(() => setEquipmentDetail(null))
  }, [equipmentId])

  const equipments = meta?.filters.equipment ?? []

  const chartData = useMemo(() => {
    if (!series) return []
    if (equipmentId) {
      return series.points.map((point) => ({
        label: formatDate(point.samplingDate),
        value: point.value,
        min: point.value,
        max: point.value,
        band: 0,
        sampleCode: point.sampleCode,
        equipmentCode: point.equipmentCode
      }))
    }
    return series.monthly.map((item) => ({
      label: formatMonth(item.month),
      value: item.average,
      min: item.min,
      max: item.max,
      band: item.min === null || item.max === null ? 0 : Math.max(0, item.max - item.min),
      sampleCount: item.sampleCount
    }))
  }, [series, equipmentId])

  const active = parameters.find((item) => item.code === parameterCode)
  const direction = series?.direction ?? 'UNKNOWN'

  return (
    <div>
      <PageHeader
        title={t('trend.title')}
        subtitle={t('trend.subtitle')}
        actions={
          <button type="button" className="btn-ghost" onClick={() => void load()}>
            <IconRefresh size={16} />
            {t('action.refresh')}
          </button>
        }
      />

      <div className="card mb-4 p-4">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div>
            <p className="label-base">{t('trend.parameter')}</p>
            <div className="flex flex-wrap gap-2">
              {parameters.map((item) => (
                <button
                  key={item.code}
                  type="button"
                  data-testid={'trend-param-' + item.code}
                  className={
                    'rounded-lg px-3 py-1.5 text-xs font-medium transition ' +
                    (parameterCode === item.code
                      ? 'bg-navy-800 text-white shadow-sm'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200')
                  }
                  onClick={() => setParameterCode(item.code)}
                >
                  {language === 'zh' ? item.nameZh : item.nameVi}
                </button>
              ))}
            </div>
            {active && (
              <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
                <span className="font-medium">{t('trend.note')}:</span>{' '}
                {language === 'zh' ? active.noteZh : active.noteVi}
              </p>
            )}
          </div>
          <div>
            <label className="label-base" htmlFor="trend-equipment">{t('trend.equipment')}</label>
            <select
              id="trend-equipment"
              data-testid="trend-equipment"
              className="input-base"
              value={equipmentId}
              onChange={(event) => setEquipmentId(event.target.value)}
            >
              <option value="">{t('trend.allEquipment')}</option>
              {equipments.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.code} · {language === 'zh' ? item.nameZh : item.nameVi}
                </option>
              ))}
            </select>
            <p className="mt-2 text-[11px] text-slate-500">
              {equipmentId ? t('trend.sampleView') : t('trend.monthlyView')}
            </p>
          </div>
        </div>
      </div>

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-6">
        <StatCard label={t('trend.latest')} value={formatNumber(series?.latest ?? null, 4)} icon={<IconTrend size={20} />} tone="navy" />
        <StatCard label={t('trend.previous')} value={formatNumber(series?.previous ?? null, 4)} tone="default" />
        <StatCard label={t('trend.average')} value={formatNumber(series?.average ?? null, 4)} tone="navy" />
        <StatCard
          label={t('trend.direction')}
          value={
            <span
              className={
                'inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ' +
                (DIRECTION_STYLE[direction] ?? 'bg-slate-100 text-slate-600 ring-slate-500/20')
              }
            >
              {tr('trendDirection.' + direction)}
            </span>
          }
        />
        <StatCard label={t('trend.sampleCount')} value={formatNumber(series?.sampleCount ?? 0)} tone="navy" />
        <StatCard
          label={t('trend.limitMax')}
          value={formatNumber(series?.limit.limitMax ?? null, 4)}
          footer={
            <span className="text-[10px] text-slate-400">
              {t('trend.limitMin')}: {formatNumber(series?.limit.limitMin ?? null, 4)}
            </span>
          }
        />
      </div>

      <div className="card mb-4 p-4">
        <div className="mb-3">
          <h2 className="text-sm font-semibold text-navy-900">{t('trend.chartTitle')}</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            {active ? (language === 'zh' ? active.nameZh : active.nameVi) : ''}
            {active ? ' · ' + active.unit : ''}
          </p>
        </div>
        {loading ? (
          <div className="h-72 py-16 text-center text-sm text-slate-500">{t('loading')}</div>
        ) : chartData.length === 0 ? (
          <EmptyState title={t('trend.noData')} />
        ) : (
          <div className="h-80">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={chartData} margin={{ top: 8, right: 18, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} domain={['auto', 'auto']} />
                <Tooltip
                  contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #e2e8f0' }}
                  formatter={(value: number, name: string) => [formatNumber(Number(value), 4), name]}
                  labelFormatter={(label: string) => String(label)}
                />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                {!equipmentId && (
                  <>
                    <Area dataKey="band" stackId="band" stroke="none" fill="#cbd5e1" fillOpacity={0.45} name={t('trend.min')} />
                    <Area dataKey="min" stackId="band" stroke="none" fill="transparent" name={t('trend.min')} />
                  </>
                )}
                <Line
                  type="monotone"
                  dataKey="value"
                  stroke="#294580"
                  strokeWidth={2.4}
                  dot={{ r: 3 }}
                  name={t('trend.measuredValue')}
                  connectNulls
                />
                {series?.limit.limitMax !== null && series?.limit.limitMax !== undefined && (
                  <ReferenceLine
                    y={series.limit.limitMax}
                    stroke="#dc2626"
                    strokeDasharray="4 4"
                    label={{ value: t('trend.limitMax'), position: 'insideTopRight', fontSize: 10, fill: '#dc2626' }}
                  />
                )}
                {series?.limit.limitMin !== null && series?.limit.limitMin !== undefined && (
                  <ReferenceLine
                    y={series.limit.limitMin}
                    stroke="#f59e0b"
                    strokeDasharray="4 4"
                    label={{ value: t('trend.limitMin'), position: 'insideBottomRight', fontSize: 10, fill: '#d97706' }}
                  />
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {equipmentDetail && (
        <section className="card overflow-hidden">
          <header className="border-b border-slate-100 px-4 py-3">
            <h2 className="text-sm font-semibold text-navy-900">{t('trend.equipmentIndicators')}</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {equipmentDetail.equipment.code} ·{' '}
              {language === 'zh' ? equipmentDetail.equipment.nameZh : equipmentDetail.equipment.nameVi}
            </p>
          </header>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="table-head">
                <tr>
                  <th>{t('trend.parameter')}</th>
                  <th>{t('trend.latest')}</th>
                  <th>{t('trend.previous')}</th>
                  <th>{t('trend.average')}</th>
                  <th>{t('analysis.limit')}</th>
                  <th>{t('trend.direction')}</th>
                  <th>{t('trend.sampleCount')}</th>
                  <th>{t('trend.chartTitle')}</th>
                </tr>
              </thead>
              <tbody className="table-body">
                {equipmentDetail.items.map((item) => (
                  <tr key={item.parameterCode}>
                    <td className="text-xs">
                      <span className="font-medium text-navy-900">
                        {language === 'zh' ? item.parameterNameZh : item.parameterNameVi}
                      </span>
                      <span className="ml-1 font-mono text-[10px] text-slate-400">{item.parameterCode}</span>
                    </td>
                    <td className="tabular-nums text-xs">
                      {formatNumber(item.latest, 4)} {item.unit ?? ''}
                    </td>
                    <td className="tabular-nums text-xs text-slate-500">{formatNumber(item.previous, 4)}</td>
                    <td className="tabular-nums text-xs">{formatNumber(item.average, 4)}</td>
                    <td className="tabular-nums text-xs text-slate-500">
                      {formatNumber(item.limitMin, 4) + ' ~ ' + formatNumber(item.limitMax, 4)}
                    </td>
                    <td>
                      <span
                        className={
                          'inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ' +
                          (DIRECTION_STYLE[item.direction] ?? 'bg-slate-100 text-slate-600 ring-slate-500/20')
                        }
                      >
                        {tr('trendDirection.' + item.direction)}
                      </span>
                    </td>
                    <td className="tabular-nums text-xs">{formatNumber(item.sampleCount)}</td>
                    <td>
                      <div className="flex h-8 items-end gap-[2px]">
                        {item.history.slice(-16).map((point, index) => {
                          const values = item.history.map((entry) => entry.value ?? 0)
                          const max = Math.max(...values, 1)
                          const min = Math.min(...values, 0)
                          const range = max - min || 1
                          const height = point.value === null ? 2 : Math.max(6, ((point.value - min) / range) * 28)
                          return (
                            <span
                              key={index}
                              title={formatDate(point.samplingDate) + ' · ' + formatNumber(point.value, 4)}
                              className="w-[5px] rounded-sm bg-navy-500/70"
                              style={{ height: height + 'px' }}
                            />
                          )
                        })}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  )
}

/** Trend analysis: oil parameters, or vibration + thermal of gearboxes / hydraulic stations. */
export function Trend() {
  const { language } = useI18n()
  const L = (vi: string, zh: string) => (language === 'zh' ? zh : vi)
  const [tab, setTab] = useState<'oil' | 'condition'>(() =>
    new URLSearchParams(window.location.search).get('tab') === 'condition' ? 'condition' : 'oil'
  )
  return (
    <div>
      <div className="mb-3 inline-flex rounded-lg border border-slate-200 bg-white p-1 text-sm">
        {([
          ['oil', L('Chỉ tiêu dầu', '油品指标')],
          ['condition', L('Rung động & ảnh nhiệt', '振动与热成像')]
        ] as const).map(([key, label]) => (
          <button key={key} type="button" onClick={() => setTab(key)}
            className={'rounded-md px-3 py-1.5 ' + (tab === key ? 'bg-navy-800 font-medium text-white' : 'text-slate-600 hover:bg-slate-50')}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'oil' ? <OilTrend /> : <ConditionTrend />}
    </div>
  )
}
