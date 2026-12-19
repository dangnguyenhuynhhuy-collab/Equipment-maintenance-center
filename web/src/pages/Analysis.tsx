import { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api'
import type { AnalysisOverview, SampleAnalysis } from '../lib/types'
import { useI18n } from '../i18n'
import { formatDate, formatNumber } from '../lib/format'
import { PageHeader } from '../components/PageHeader'
import { EmptyState } from '../components/EmptyState'
import { Modal } from '../components/Modal'
import { StatusBadge } from '../components/StatusBadge'
import { StatCard } from '../components/StatCard'
import { IconChart, IconEquipment, IconRefresh, IconWarning } from '../components/Icons'

const SEVERITY_TONE: Record<string, string> = {
  RED: 'border-red-200 bg-red-50',
  ORANGE: 'border-orange-200 bg-orange-50',
  YELLOW: 'border-amber-200 bg-amber-50'
}

const SEVERITY_BAR: Record<string, string> = {
  RED: 'bg-red-500',
  ORANGE: 'bg-orange-500',
  YELLOW: 'bg-amber-500'
}

export function Analysis() {
  const { t, language } = useI18n()
  const [overview, setOverview] = useState<AnalysisOverview | null>(null)
  const [loading, setLoading] = useState(true)
  const [detail, setDetail] = useState<SampleAnalysis | null>(null)
  const [detailOpen, setDetailOpen] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await api<AnalysisOverview>('/analysis')
      setOverview(data)
    } catch {
      setOverview(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const openDetail = async (sampleId: number) => {
    setDetailOpen(true)
    setDetail(null)
    try {
      const data = await api<SampleAnalysis>('/analysis/samples/' + sampleId)
      setDetail(data)
    } catch {
      setDetail(null)
    }
  }

  const pick = (vi: string, zh: string) => (language === 'zh' ? zh : vi)
  const kpi = overview?.kpi

  return (
    <div>
      <PageHeader
        title={t('analysis.title')}
        subtitle={t('analysis.subtitle')}
        actions={
          <button type="button" className="btn-ghost" onClick={() => void load()}>
            <IconRefresh size={16} />
            {t('action.refresh')}
          </button>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-6">
        <StatCard label={t('analysis.samplesAnalyzed')} value={formatNumber(kpi?.samplesAnalyzed ?? 0)} icon={<IconChart size={20} />} tone="navy" />
        <StatCard label={t('result.greenCount')} value={formatNumber(kpi?.green ?? 0)} tone="green" />
        <StatCard label={t('result.yellowCount')} value={formatNumber(kpi?.yellow ?? 0)} tone="yellow" />
        <StatCard label={t('result.orangeCount')} value={formatNumber(kpi?.orange ?? 0)} tone="orange" />
        <StatCard label={t('result.redCount')} value={formatNumber(kpi?.red ?? 0)} tone="red" />
        <StatCard label={t('status.PENDING_STANDARD')} value={formatNumber(kpi?.pendingStandard ?? 0)} tone="default" />
      </div>

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label={t('common.equipment')} value={formatNumber(kpi?.equipmentCount ?? 0)} icon={<IconEquipment size={20} />} tone="navy" />
        <StatCard label={t('analysis.equipmentAtRisk')} value={formatNumber(kpi?.equipmentAtRisk ?? 0)} tone="orange" />
        <StatCard label={t('kpi.openAbnormalities')} value={formatNumber(kpi?.openAbnormalties ?? 0)} tone="red" />
        <StatCard label={t('abnormal.criticalOpen')} value={formatNumber(kpi?.criticalOpenAbnormalties ?? 0)} tone="red" />
      </div>

      {loading && <div className="card p-10 text-center text-sm text-slate-500">{t('loading')}</div>}

      {!loading && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          {/* trạng thái dầu theo thiết bị */}
          <section className="card overflow-hidden">
            <header className="border-b border-slate-100 px-4 py-3">
              <h2 className="text-sm font-semibold text-navy-900">{t('analysis.byEquipment')}</h2>
              <p className="mt-0.5 text-xs text-slate-500">{t('analysis.multiRule')}</p>
            </header>
            <div className="overflow-x-auto">
              <table className="w-full table-fixed [&_th]:!px-2 [&_td]:!px-2 [&_th]:!whitespace-normal">
                <thead className="table-head">
                  <tr>
                    <th className="w-[46%]">{t('filter.equipment')}</th>
                    <th className="w-[20%]">{t('analysis.worst')}</th>
                    <th className="w-[12%]">{t('analysis.samples')}</th>
                    <th className="w-[22%]">{t('analysis.lastSampling')}</th>
                  </tr>
                </thead>
                <tbody className="table-body">
                  {(overview?.bySeverity ?? []).map((row) => (
                    <tr key={row.equipmentId}>
                      <td>
                        <p className="truncate text-xs font-semibold text-navy-900">
                          {language === 'zh' ? row.equipmentNameZh : row.equipmentNameVi}
                        </p>
                        <p className="font-mono text-[10px] text-slate-400">
                          {row.equipmentCode} · {row.departmentCode}
                        </p>
                        {row.parameters.length > 0 && (
                          <p className="mt-1 truncate text-[10px] text-slate-400" title={row.parameters.join(' · ')}>
                            {row.parameters.slice(0, 5).join(' · ')}
                            {row.parameters.length > 5 ? ' +' + (row.parameters.length - 5) : ''}
                          </p>
                        )}
                      </td>
                      <td><StatusBadge status={row.worst} short /></td>
                      <td className="tabular-nums text-xs">{formatNumber(row.samples)}</td>
                      <td className="text-xs text-slate-500">{formatDate(row.lastSamplingDate) || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {(overview?.bySeverity ?? []).length === 0 && <EmptyState title={t('empty.title')} description={t('chart.noData')} />}
            </div>
          </section>

          {/* tín hiệu cảnh báo */}
          <section className="card overflow-hidden">
            <header className="border-b border-slate-100 px-4 py-3">
              <h2 className="text-sm font-semibold text-navy-900">{t('analysis.signals')}</h2>
              <p className="mt-0.5 text-xs text-slate-500">{t('analysis.multiRule')}</p>
            </header>
            <div className="max-h-[640px] space-y-3 overflow-y-auto p-4">
              {(overview?.signals ?? []).map((entry, index) => (
                <article
                  key={entry.sampleId + '-' + entry.signal.parameterCode + '-' + index}
                  className={'rounded-lg border p-3 ' + (SEVERITY_TONE[entry.signal.severity] ?? 'border-slate-200 bg-slate-50')}
                >
                  <div className="flex items-start gap-2">
                    <span className={'mt-1 h-2 w-2 shrink-0 rounded-full ' + (SEVERITY_BAR[entry.signal.severity] ?? 'bg-slate-400')} />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-navy-900">
                        {language === 'zh' ? entry.signal.titleZh : entry.signal.titleVi}
                      </p>
                      <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                        {language === 'zh' ? entry.signal.detailZh : entry.signal.detailVi}
                      </p>
                      <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
                        <span className="font-medium">{t('analysis.recommendation')}:</span>{' '}
                        {language === 'zh' ? entry.signal.recommendationZh : entry.signal.recommendationVi}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          data-testid="analysis-open-sample"
                          className="rounded-md bg-white px-2 py-1 text-[11px] font-medium text-navy-700 ring-1 ring-inset ring-navy-200 transition hover:bg-navy-50"
                          onClick={() => void openDetail(entry.sampleId)}
                        >
                          {entry.sampleCode} · {entry.equipmentCode} · {formatDate(entry.samplingDate)}
                        </button>
                        <StatusBadge status={entry.condition} short />
                      </div>
                    </div>
                  </div>
                </article>
              ))}
              {(overview?.signals ?? []).length === 0 && (
                <EmptyState title={t('analysis.noSignals')} description={t('chart.noData')} />
              )}
            </div>
          </section>
        </div>
      )}

      {/* chi tiết phân tích một mẫu */}
      <Modal
        open={detailOpen}
        title={t('analysis.detailTitle')}
        subtitle={detail ? detail.sample.sampleCode + ' · ' + detail.sample.equipmentCode : ''}
        size="xl"
        onClose={() => setDetailOpen(false)}
        footer={
          <button type="button" className="btn-ghost" onClick={() => setDetailOpen(false)}>
            {t('action.close')}
          </button>
        }
      >
        {!detail && <div className="p-10 text-center text-sm text-slate-500">{t('loading')}</div>}
        {detail && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-3 text-xs lg:grid-cols-4">
              <div>
                <p className="text-slate-400">{t('abnormal.sample')}</p>
                <p className="font-medium text-navy-900">{detail.sample.sampleCode}</p>
              </div>
              <div>
                <p className="text-slate-400">{t('filter.equipment')}</p>
                <p className="font-medium text-navy-900">
                  {language === 'zh' ? detail.sample.equipmentNameZh : detail.sample.equipmentNameVi}
                </p>
              </div>
              <div>
                <p className="text-slate-400">{t('filter.oil')}</p>
                <p className="font-medium text-navy-900">
                  {language === 'zh' ? detail.sample.oilNameZh : detail.sample.oilNameVi}
                </p>
              </div>
              <div>
                <p className="text-slate-400">{t('table.samplingDate')}</p>
                <p className="font-medium text-navy-900">{formatDate(detail.sample.samplingDate)}</p>
              </div>
            </div>

            <div className="rounded-lg border border-navy-100 bg-navy-50/50 p-4">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-navy-700">
                  {t('analysis.verdict')}
                </span>
                <StatusBadge status={detail.verdict.condition} />
              </div>
              <p className="mt-2 text-sm leading-relaxed text-navy-900">
                {pick(detail.verdict.summaryVi, detail.verdict.summaryZh)}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                <span className="font-medium">{t('analysis.recommendation')}:</span>{' '}
                {pick(detail.verdict.recommendationVi, detail.verdict.recommendationZh)}
              </p>
            </div>

            {detail.signals.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  {t('analysis.signals')}
                </h3>
                {detail.signals.map((signal, index) => (
                  <div key={signal.parameterCode + '-' + index} className="rounded-lg border border-slate-200 p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge status={signal.severity === 'RED' ? 'RED' : signal.severity === 'ORANGE' ? 'ORANGE' : 'YELLOW'} short />
                      <span className="text-xs font-semibold text-navy-900">
                        {language === 'zh' ? signal.parameterNameZh : signal.parameterNameVi}
                      </span>
                      <span className="font-mono text-[10px] text-slate-400">{signal.parameterCode}</span>
                      <span className="tabular-nums text-xs text-slate-600">
                        {formatNumber(signal.value, 4)} {signal.unit ?? ''}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs font-medium text-navy-800">
                      {pick(signal.titleVi, signal.titleZh)}
                    </p>
                    <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                      {pick(signal.detailVi, signal.detailZh)}
                    </p>
                    <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
                      {pick(signal.recommendationVi, signal.recommendationZh)}
                    </p>
                  </div>
                ))}
              </div>
            )}

            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                {t('analysis.comparison')}
              </h3>
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full">
                  <thead className="table-head">
                    <tr>
                      <th>{t('form.parameter')}</th>
                      <th>{t('analysis.currentValue')}</th>
                      <th>{t('analysis.previousValue')}</th>
                      <th>{t('result.delta')}</th>
                      <th>{t('analysis.limit')}</th>
                      <th>{t('result.condition')}</th>
                    </tr>
                  </thead>
                  <tbody className="table-body">
                    {detail.results.map((row) => (
                      <tr key={row.parameterCode}>
                        <td className="text-xs">
                          <span className="font-medium text-navy-900">
                            {language === 'zh' ? row.parameterNameZh : row.parameterNameVi}
                          </span>
                          <span className="ml-1 font-mono text-[10px] text-slate-400">{row.parameterCode}</span>
                        </td>
                        <td className="tabular-nums text-xs">{formatNumber(row.testValue, 4)} {row.unit ?? ''}</td>
                        <td className="tabular-nums text-xs text-slate-500">
                          {row.previousValue === null ? '—' : formatNumber(row.previousValue, 4)}
                        </td>
                        <td className="tabular-nums text-xs">
                          {row.delta === null ? '—' : formatNumber(row.delta, 4)}
                        </td>
                        <td className="tabular-nums text-xs text-slate-500">
                          {row.limitMin === null && row.limitMax === null
                            ? t('analysis.pendingStandard')
                            : formatNumber(row.limitMin, 4) + ' ~ ' + formatNumber(row.limitMax, 4)}
                        </td>
                        <td><StatusBadge status={row.condition} short /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {overview && overview.kpi.samplesAnalyzed === 0 && !loading && (
        <div className="card mt-4">
          <EmptyState title={t('empty.title')} description={t('empty.hint')} />
        </div>
      )}
    </div>
  )
}
