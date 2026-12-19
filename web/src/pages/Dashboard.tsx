import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts'
import { api, buildQuery } from '../lib/api'
import type { DashboardResponse, MetaResponse } from '../lib/types'
import { useI18n } from '../i18n'
import { formatDate, formatMonth, formatNumber, STATUS_COLORS } from '../lib/format'
import { DEMO_MODE } from '../lib/demo'
import { StatCard } from '../components/StatCard'
import { StatusBadge } from '../components/StatusBadge'
import { EmptyState } from '../components/EmptyState'
import { PageHeader } from '../components/PageHeader'
import { MaintenancePanel } from '../components/MaintenancePanel'
import {
  IconChart,
  IconEquipment,
  IconFlask,
  IconRefresh,
  IconReport,
  IconShield,
  IconWarning
} from '../components/Icons'

type Filters = {
  from: string
  to: string
  factoryId: string
  departmentId: string
  oilMasterId: string
  equipmentId: string
  status: string
}

const EMPTY_FILTERS: Filters = {
  from: '',
  to: '',
  factoryId: '',
  departmentId: '',
  oilMasterId: '',
  equipmentId: '',
  status: ''
}

function Panel({
  title,
  description,
  children,
  className
}: {
  title: string
  description?: string
  children: React.ReactNode
  className?: string
}) {
  return (
    <section className={className}>
      <div className="panel-title">
        <div>
          <h2>{title}</h2>
          {description && (
            <p className="mt-0.5 text-xs font-normal normal-case tracking-normal text-slate-500">{description}</p>
          )}
        </div>
      </div>
      <div className="p-4">{children}</div>
    </section>
  )
}

type TooltipEntry = { name?: string; value?: number | string; color?: string }

function ChartTooltip({
  active,
  payload,
  label,
  formatter
}: {
  active?: boolean
  payload?: TooltipEntry[]
  label?: string | number
  formatter?: (value: number | string, name: string) => string
}) {
  if (!active || !payload || !payload.length) return null
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-panel">
      <p className="mb-1 font-semibold text-navy-900">{label}</p>
      {payload.map((item, index) => (
        <p key={index} className="flex items-center gap-2 text-slate-600">
          <span className="h-2 w-2 rounded-full" style={{ background: item.color }} />
          <span>{item.name}</span>
          <span className="font-semibold text-navy-900">
            {formatter ? formatter(item.value as number, String(item.name)) : formatNumber(Number(item.value))}
          </span>
        </p>
      ))}
    </div>
  )
}

export function Dashboard() {
  const { t, language } = useI18n()
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS)
  const [data, setData] = useState<DashboardResponse | null>(null)
  const [meta, setMeta] = useState<MetaResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api<MetaResponse>('/meta')
      .then(setMeta)
      .catch(() => setMeta(null))
  }, [])

  const load = useCallback(async (active: Filters) => {
    setLoading(true)
    setError(null)
    try {
      const query = {
        from: active.from || undefined,
        to: active.to || undefined,
        factoryId: active.factoryId || undefined,
        departmentId: active.departmentId || undefined,
        oilMasterId: active.oilMasterId || undefined,
        equipmentId: active.equipmentId || undefined,
        status: active.status || undefined
      }
      const result = await api<DashboardResponse>('/dashboard/summary' + buildQuery(query))
      setData(result)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load(filters)
  }, [load, filters])

  const update = (key: keyof Filters, value: string) =>
    setFilters((current) => ({ ...current, [key]: value }))

  const departments = useMemo(() => {
    if (!meta) return []
    if (!filters.factoryId) return meta.filters.departments
    return meta.filters.departments.filter((d) => String(d.factoryId) === filters.factoryId)
  }, [meta, filters.factoryId])

  const equipmentOptions = useMemo(() => {
    if (!meta) return []
    if (filters.departmentId)
      return meta.filters.equipment.filter((e) => String(e.departmentId) === filters.departmentId)
    if (filters.factoryId) {
      const deptIds = new Set(
        meta.filters.departments
          .filter((d) => String(d.factoryId) === filters.factoryId)
          .map((d) => String(d.id))
      )
      return meta.filters.equipment.filter((e) => deptIds.has(String(e.departmentId)))
    }
    return meta.filters.equipment
  }, [meta, filters.departmentId, filters.factoryId])

  const kpi = data?.kpi
  const hasData = Boolean(kpi && kpi.totalSamples > 0)

  const monthlyData = useMemo(
    () =>
      (data?.monthly ?? []).map((row) => ({
        month: formatMonth(row.month),
        GREEN: row.green,
        YELLOW: row.yellow,
        ORANGE: row.orange,
        RED: row.red,
        PENDING: row.pending
      })),
    [data]
  )

  const passFailData = useMemo(() => {
    if (!kpi) return []
    return [
      { name: t('status.GREEN.short'), key: 'GREEN', value: kpi.passed },
      { name: t('status.YELLOW.short'), key: 'YELLOW', value: kpi.attention },
      { name: t('status.ORANGE.short'), key: 'ORANGE', value: kpi.warning },
      { name: t('status.RED.short'), key: 'RED', value: kpi.critical },
      { name: t('status.PENDING.short'), key: 'PENDING', value: kpi.pendingResults }
    ].filter((item) => item.value > 0)
  }, [kpi, t])

  const trendData = useMemo(
    () =>
      (data?.trends ?? []).map((row) => ({
        month: formatMonth(row.month),
        viscosity: row.viscosity,
        water: row.water,
        nas: row.nas
      })),
    [data]
  )

  const oilTypeData = useMemo(
    () =>
      (data?.byOilType ?? []).map((row) => ({
        name: language === 'zh' ? row.nameZh : row.nameVi,
        total: row.total,
        passed: row.passed,
        passRate: row.passRate,
        avgNas: row.avgNas
      })),
    [data, language]
  )

  const departmentData = useMemo(
    () =>
      (data?.byDepartment ?? []).map((row) => ({
        name: language === 'zh' ? row.nameZh : row.nameVi,
        total: row.total,
        passed: row.passed,
        abnormal: row.abnormal
      })),
    [data, language]
  )

  const viscosityLimit = data?.standardLimits.find((limit) => limit.parameterCode === 'VISCOSITY_40')

  return (
    <div>
      <PageHeader
        title={t('topbar.dashboardTitle')}
        subtitle={t('topbar.dashboardSubtitle')}
        actions={
          <button type="button" className="btn-ghost" onClick={() => void load(filters)}>
            <IconRefresh size={16} />
            {t('action.refresh')}
          </button>
        }
      />

      <MaintenancePanel />

      <section className="card mb-5 p-4">
        <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
          <IconShield size={14} className="text-navy-500" />
          {t('filter.title')}
          {DEMO_MODE && (
            <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-medium normal-case tracking-normal text-slate-500">
              {t('preview.readonly')}
            </span>
          )}
        </div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
          <div>
            <label className="label-base" htmlFor="f-from">{t('filter.from')}</label>
            <input id="f-from" type="date" className="input-base" disabled={DEMO_MODE} value={filters.from}
              onChange={(event) => update('from', event.target.value)} />
          </div>
          <div>
            <label className="label-base" htmlFor="f-to">{t('filter.to')}</label>
            <input id="f-to" type="date" className="input-base" disabled={DEMO_MODE} value={filters.to}
              onChange={(event) => update('to', event.target.value)} />
          </div>
          <div>
            <label className="label-base" htmlFor="f-factory">{t('filter.factory')}</label>
            <select id="f-factory" className="input-base" disabled={DEMO_MODE} value={filters.factoryId}
              onChange={(event) => {
                update('factoryId', event.target.value)
                update('departmentId', '')
                update('equipmentId', '')
              }}>
              <option value="">{t('filter.all')}</option>
              {meta?.filters.factories.map((factory) => (
                <option key={factory.id} value={factory.id}>
                  {language === 'zh' ? factory.nameZh : factory.nameVi}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label-base" htmlFor="f-department">{t('filter.department')}</label>
            <select id="f-department" className="input-base" disabled={DEMO_MODE} value={filters.departmentId}
              onChange={(event) => {
                update('departmentId', event.target.value)
                update('equipmentId', '')
              }}>
              <option value="">{t('filter.all')}</option>
              {departments.map((department) => (
                <option key={department.id} value={department.id}>
                  {language === 'zh' ? department.nameZh : department.nameVi}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label-base" htmlFor="f-oil">{t('filter.oil')}</label>
            <select id="f-oil" className="input-base" disabled={DEMO_MODE} value={filters.oilMasterId}
              onChange={(event) => update('oilMasterId', event.target.value)}>
              <option value="">{t('filter.all')}</option>
              {meta?.filters.oilMasters.map((oil) => (
                <option key={oil.id} value={oil.id}>
                  {language === 'zh' ? oil.nameZh : oil.nameVi}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label-base" htmlFor="f-equipment">{t('filter.equipment')}</label>
            <select id="f-equipment" className="input-base" disabled={DEMO_MODE} value={filters.equipmentId}
              onChange={(event) => update('equipmentId', event.target.value)}>
              <option value="">{t('filter.all')}</option>
              {equipmentOptions.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.code} · {language === 'zh' ? item.nameZh : item.nameVi}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label-base" htmlFor="f-status">{t('filter.status')}</label>
            <select id="f-status" className="input-base" disabled={DEMO_MODE} value={filters.status}
              onChange={(event) => update('status', event.target.value)}>
              <option value="">{t('filter.all')}</option>
              <option value="GREEN">{t('status.GREEN')}</option>
              <option value="YELLOW">{t('status.YELLOW')}</option>
              <option value="ORANGE">{t('status.ORANGE')}</option>
              <option value="RED">{t('status.RED')}</option>
              <option value="PENDING">{t('status.PENDING')}</option>
            </select>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" className="btn-ghost !py-1.5 text-xs" onClick={() => setFilters(EMPTY_FILTERS)}>
            {t('action.reset')}
          </button>
          <button type="button" className="btn-ghost !py-1.5 text-xs"
            onClick={() => setFilters({ ...EMPTY_FILTERS, from: '2026-06-01', to: '2026-11-30' })}>
            {t('filter.last6')}
          </button>
          <button type="button" className="btn-ghost !py-1.5 text-xs"
            onClick={() => setFilters({ ...EMPTY_FILTERS, from: '2026-01-01', to: '2026-12-31' })}>
            {t('filter.thisYear')}
          </button>
        </div>
      </section>

      {error && (
        <div className="card mb-5 border-red-200 bg-red-50 p-4 text-sm text-red-700">
          <p className="font-semibold">{t('error.title')}</p>
          <p className="mt-1 text-xs">{error}</p>
        </div>
      )}

      {loading && !data ? (
        <div className="card p-10 text-center text-sm text-slate-500">{t('loading')}</div>
      ) : !hasData ? (
        <div className="card">
          <EmptyState description={t('empty.dashboard')} hint={t('empty.hint')} />
        </div>
      ) : (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label={t('kpi.totalSamples')} value={formatNumber(kpi!.totalSamples)}
              unit={t('common.samples')} icon={<IconFlask size={20} />} tone="navy" />
            <StatCard label={t('kpi.passed')} value={formatNumber(kpi!.passed)} icon={<IconShield size={20} />} tone="green"
              footer={<span className="text-xs text-slate-500">{t('kpi.passRate')}: {formatNumber(kpi!.passRate, 1)}%</span>} />
            <StatCard label={t('kpi.attention')} value={formatNumber(kpi!.attention)} icon={<IconChart size={20} />} tone="yellow" />
            <StatCard label={t('kpi.warning')} value={formatNumber(kpi!.warning)} icon={<IconWarning size={20} />} tone="orange" />
            <StatCard label={t('kpi.critical')} value={formatNumber(kpi!.critical)} icon={<IconWarning size={20} />} tone="red" />
            <StatCard label={t('kpi.pending')} value={formatNumber(kpi!.pendingResults)} icon={<IconReport size={20} />} tone="default" />
            <StatCard label={t('kpi.planCompletion')} value={formatNumber(kpi!.planCompletionRate, 1)} unit="%"
              icon={<IconChart size={20} />} tone="navy"
              footer={<span className="text-xs text-slate-500">
                {formatNumber(kpi!.plansCompleted)}/{formatNumber(kpi!.planTotal)} · {t('kpi.plansOverdue')}: {formatNumber(kpi!.plansOverdue)}
              </span>} />
            <StatCard label={t('kpi.equipmentAbnormal')} value={formatNumber(kpi!.equipmentWithAbnormal)}
              unit={t('common.equipment')} icon={<IconEquipment size={20} />} tone="orange"
              footer={<span className="text-xs text-slate-500">
                {t('kpi.openAbnormalitiesShort')}: {formatNumber(kpi!.openAbnormalities)} · {t('kpi.closedAbnormalities')}: {formatNumber(kpi!.closedAbnormalities)}
              </span>} />
          </div>

          {kpi!.pendingStandardSamples > 0 && (
            <div className="mb-5 rounded-lg border border-violet-200 bg-violet-50 px-4 py-3 text-sm text-violet-800">
              {t('status.PENDING_STANDARD')}: {formatNumber(kpi!.pendingStandardSamples)} {t('common.samples')}
            </div>
          )}

          <div className="mb-5 grid grid-cols-1 gap-5 xl:grid-cols-3">
            <Panel title={t('chart.monthlyResult')} description={t('chart.monthlyResultDesc')} className="card xl:col-span-2">
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={monthlyData} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <Tooltip content={<ChartTooltip />} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="GREEN" stackId="a" fill={STATUS_COLORS.GREEN} name={t('status.GREEN.short')} />
                    <Bar dataKey="YELLOW" stackId="a" fill={STATUS_COLORS.YELLOW} name={t('status.YELLOW.short')} />
                    <Bar dataKey="ORANGE" stackId="a" fill={STATUS_COLORS.ORANGE} name={t('status.ORANGE.short')} />
                    <Bar dataKey="RED" stackId="a" fill={STATUS_COLORS.RED} name={t('status.RED.short')} />
                    <Bar dataKey="PENDING" stackId="a" fill={STATUS_COLORS.PENDING} name={t('status.PENDING.short')} radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Panel>

            <Panel title={t('chart.passFail')} className="card">
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={passFailData} dataKey="value" nameKey="name" innerRadius="52%" outerRadius="78%" paddingAngle={2}
                      label={(entry) => String(entry.name) + ': ' + String(entry.value)} labelLine={false}>
                      {passFailData.map((entry) => (
                        <Cell key={entry.key} fill={STATUS_COLORS[entry.key]} />
                      ))}
                    </Pie>
                    <Tooltip content={<ChartTooltip />} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </Panel>
          </div>

          <div className="mb-5 grid grid-cols-1 gap-5 xl:grid-cols-3">
            <Panel title={t('chart.viscosity')} description={t('chart.viscosityDesc')} className="card">
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={trendData} margin={{ top: 8, right: 12, left: -14, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} domain={['auto', 'auto']} />
                    <Tooltip content={<ChartTooltip formatter={(value) => formatNumber(Number(value), 2)} />} />
                    <Line type="monotone" dataKey="viscosity" stroke="#294580" strokeWidth={2.2} dot={{ r: 3 }} name={t('table.viscosity')} connectNulls />
                    {viscosityLimit?.limitMax ? (
                      <ReferenceLine y={viscosityLimit.limitMax} stroke="#dc2626" strokeDasharray="4 4"
                        label={{ value: 'Limit', position: 'right', fontSize: 10, fill: '#dc2626' }} />
                    ) : null}
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </Panel>

            <Panel title={t('chart.water')} description={t('chart.waterDesc')} className="card">
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={trendData} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <Tooltip content={<ChartTooltip formatter={(value) => formatNumber(Number(value), 4)} />} />
                    <Line type="monotone" dataKey="water" stroke="#0891b2" strokeWidth={2.2} dot={{ r: 3 }} name={t('table.water')} connectNulls />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </Panel>

            <Panel title={t('chart.nas')} description={t('chart.nasDesc')} className="card">
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={trendData} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} domain={['auto', 'auto']} />
                    <Tooltip content={<ChartTooltip formatter={(value) => formatNumber(Number(value), 2)} />} />
                    <Line type="monotone" dataKey="nas" stroke="#f97316" strokeWidth={2.2} dot={{ r: 3 }} name={t('table.nas')} connectNulls />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </Panel>
          </div>

          <div className="mb-5 grid grid-cols-1 gap-5 xl:grid-cols-2">
            <Panel title={t('chart.byWorkshop')} description={t('chart.byWorkshopDesc')} className="card">
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={departmentData} layout="vertical" margin={{ top: 8, right: 16, left: 12, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                    <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <YAxis type="category" dataKey="name" width={140} tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <Tooltip content={<ChartTooltip />} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="passed" stackId="s" fill={STATUS_COLORS.GREEN} name={t('kpi.passed')} />
                    <Bar dataKey="abnormal" stackId="s" fill={STATUS_COLORS.ORANGE} name={t('kpi.warning')} radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Panel>

            <Panel title={t('chart.byOilType')} description={t('chart.byOilTypeDesc')} className="card">
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={oilTypeData} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 10, fill: '#64748b' }} interval={0} angle={-12} height={48} textAnchor="end" />
                    <YAxis yAxisId="left" allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <YAxis yAxisId="right" orientation="right" domain={[0, 100]} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} unit="%" />
                    <Tooltip content={<ChartTooltip />} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar yAxisId="left" dataKey="total" fill="#294580" name={t('kpi.totalSamples')} radius={[4, 4, 0, 0]} />
                    <Line yAxisId="right" type="monotone" dataKey="passRate" stroke="#16a34a" strokeWidth={2} dot={{ r: 3 }} name={t('kpi.passRate')} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </Panel>
          </div>

          <Panel title={t('table.recentSamples')} className="card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="table-head">
                  <tr>
                    <th>{t('table.sampleCode')}</th>
                    <th>{t('table.samplingDate')}</th>
                    <th>{t('table.equipment')}</th>
                    <th>{t('table.department')}</th>
                    <th>{t('table.oil')}</th>
                    <th className="text-right">{t('table.viscosity')}</th>
                    <th className="text-right">{t('table.water')}</th>
                    <th className="text-right">{t('table.nas')}</th>
                    <th className="text-right">{t('table.tan')}</th>
                    <th>{t('table.status')}</th>
                  </tr>
                </thead>
                <tbody className="table-body">
                  {(data?.recentSamples ?? []).map((sample) => (
                    <tr key={sample.sampleCode}>
                      <td className="font-mono text-xs font-semibold text-navy-800">{sample.sampleCode}</td>
                      <td>{formatDate(sample.samplingDate)}</td>
                      <td>
                        <span className="font-medium text-navy-900">{sample.equipmentCode}</span>
                        <span className="ml-2 text-xs text-slate-500">
                          {language === 'zh' ? sample.equipmentNameZh : sample.equipmentNameVi}
                        </span>
                      </td>
                      <td>{language === 'zh' ? sample.departmentNameZh : sample.departmentNameVi}</td>
                      <td><span className="font-medium text-navy-900">{sample.oilCode}</span></td>
                      <td className="text-right tabular-nums">{formatNumber(sample.viscosity, 2)}</td>
                      <td className="text-right tabular-nums">{formatNumber(sample.water, 4)}</td>
                      <td className="text-right tabular-nums">{formatNumber(sample.nas, 1)}</td>
                      <td className="text-right tabular-nums">{formatNumber(sample.tan, 2)}</td>
                      <td><StatusBadge status={sample.status} short /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {data && data.recentSamples.length === 0 && <EmptyState description={t('chart.noData')} />}
          </Panel>
        </>
      )}
    </div>
  )
}
