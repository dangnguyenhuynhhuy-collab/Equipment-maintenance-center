import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, buildQuery, downloadFile } from '../lib/api'
import type {
  ConditionStatus,
  MetaResponse,
  ResultComparison,
  ResultItem,
  ResultParameter,
  ResultRevision,
  ResultSummary,
  SampleItem
} from '../lib/types'
import { useI18n } from '../i18n'
import { formatDate, formatNumber } from '../lib/format'
import { PageHeader } from '../components/PageHeader'
import { EmptyState } from '../components/EmptyState'
import { Modal } from '../components/Modal'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { ImportDialog } from '../components/ImportDialog'
import { OilImport } from './OilImport'
import { Link } from 'react-router-dom'
import { StatusBadge } from '../components/StatusBadge'
import { StatCard } from '../components/StatCard'
import { useToast } from '../components/Toast'
import { IconChart, IconDownload, IconSearch, IconUpload } from '../components/Icons'
import { useAuth } from '../lib/auth'
import { DEMO_MODE } from '../lib/demo'
import { LabReportDialog, type LabReportTarget } from '../components/LabReportDialog'

const CONDITIONS: ConditionStatus[] = ['GREEN', 'YELLOW', 'ORANGE', 'RED', 'PENDING_STANDARD']

/** Mirrors the server side rule so the entry form can show the status live. */
function classify(value: number | null, standard: ResultParameter): ConditionStatus {
  if (value === null || Number.isNaN(value)) return 'PENDING_STANDARD'
  const hasLimit = standard.limitMin !== null || standard.limitMax !== null
  if (!hasLimit) return 'PENDING_STANDARD'
  if (standard.critMax !== null && value > standard.critMax) return 'RED'
  if (standard.critMin !== null && value < standard.critMin) return 'RED'
  if (standard.limitMax !== null && value > standard.limitMax) return 'ORANGE'
  if (standard.limitMin !== null && value < standard.limitMin) return 'ORANGE'
  if (standard.warnMax !== null && value > standard.warnMax) return 'YELLOW'
  if (standard.warnMin !== null && value < standard.warnMin) return 'YELLOW'
  return 'GREEN'
}

export function Results() {
  const { t, language } = useI18n()
  const { can } = useAuth()
  const { notify } = useToast()

  const [items, setItems] = useState<ResultItem[]>([])
  const [summary, setSummary] = useState<ResultSummary>({ total: 0, green: 0, yellow: 0, orange: 0, red: 0, pendingStandard: 0 })
  const [loading, setLoading] = useState(true)
  const [meta, setMeta] = useState<MetaResponse | null>(null)
  const [samples, setSamples] = useState<SampleItem[]>([])

  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [equipmentId, setEquipmentId] = useState('')
  const [oilMasterId, setOilMasterId] = useState('')
  const [condition, setCondition] = useState('')
  const [query, setQuery] = useState('')

  const [entryOpen, setEntryOpen] = useState(false)
  const [entrySampleId, setEntrySampleId] = useState('')
  const [entryParameters, setEntryParameters] = useState<ResultParameter[]>([])
  const [entryValues, setEntryValues] = useState<Record<string, string>>({})
  const [entryRemarks, setEntryRemarks] = useState<Record<string, string>>({})
  const [entryDate, setEntryDate] = useState('')
  const [entryLab, setEntryLab] = useState('')
  const [entryReport, setEntryReport] = useState('')
  const [saving, setSaving] = useState(false)

  const [editTarget, setEditTarget] = useState<ResultItem | null>(null)
  const [reportTarget, setReportTarget] = useState<LabReportTarget | null>(null)
  const [editValue, setEditValue] = useState('')
  const [editRemark, setEditRemark] = useState('')
  const [revisions, setRevisions] = useState<ResultRevision[] | null>(null)
  const [revisionTarget, setRevisionTarget] = useState<ResultItem | null>(null)

  const [compareOpen, setCompareOpen] = useState(false)
  const [compareCurrent, setCompareCurrent] = useState('')
  const [compareOther, setCompareOther] = useState('')
  const [comparison, setComparison] = useState<ResultComparison | null>(null)

  const [deleteTarget, setDeleteTarget] = useState<ResultItem | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [oilImportOpen, setOilImportOpen] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await api<{ items: ResultItem[]; summary: ResultSummary }>(
        '/results' +
          buildQuery({
            from: from || undefined,
            to: to || undefined,
            equipmentId: equipmentId || undefined,
            oilMasterId: oilMasterId || undefined,
            condition: condition || undefined,
            parameterCode: query || undefined
          })
      )
      setItems(data.items)
      setSummary(data.summary)
    } catch {
      setItems([])
      setSummary({ total: 0, green: 0, yellow: 0, orange: 0, red: 0, pendingStandard: 0 })
    } finally {
      setLoading(false)
    }
  }, [from, to, equipmentId, oilMasterId, condition, query])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    api<MetaResponse>('/meta').then(setMeta).catch(() => setMeta(null))
    api<{ items: SampleItem[] }>('/samples')
      .then((data) => setSamples(data.items))
      .catch(() => setSamples([]))
  }, [])

  const equipments = meta?.filters.equipment ?? []
  const oils = meta?.filters.oilMasters ?? []

  const openEntry = async () => {
    setEntryOpen(true)
    setEntryParameters([])
    setEntryValues({})
    setEntryRemarks({})
    setEntryDate(new Date().toISOString().slice(0, 10))
  }

  const loadParameters = async (sampleId: string) => {
    setEntrySampleId(sampleId)
    if (!sampleId) {
      setEntryParameters([])
      return
    }
    try {
      const data = await api<{ items: ResultParameter[] }>('/results/parameters?sampleId=' + sampleId)
      setEntryParameters(data.items)
      const nextValues: Record<string, string> = {}
      const nextRemarks: Record<string, string> = {}
      data.items.forEach((parameter) => {
        nextValues[parameter.parameterCode] = parameter.testValue === null ? '' : String(parameter.testValue)
        nextRemarks[parameter.parameterCode] = parameter.remarks ?? ''
      })
      setEntryValues(nextValues)
      setEntryRemarks(nextRemarks)
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    }
  }

  const saveEntry = async () => {
    if (!entrySampleId) {
      notify('error', t('result.selectSample'))
      return
    }
    setSaving(true)
    try {
      const values = entryParameters
        .filter((parameter) => entryValues[parameter.parameterCode] !== undefined && entryValues[parameter.parameterCode] !== '')
        .map((parameter) => ({
          parameterCode: parameter.parameterCode,
          testValue: entryValues[parameter.parameterCode],
          remarks: entryRemarks[parameter.parameterCode] ?? ''
        }))
      const result = await api<{ created: number; updated: number; errors: Array<{ message: string }> }>('/results', {
        method: 'POST',
        body: {
          sampleId: Number(entrySampleId),
          testDate: entryDate,
          laboratory: entryLab,
          reportNo: entryReport,
          values
        }
      })
      notify('success', t('result.saved') + ' · ' + result.created + '/' + result.updated)
      if (result.errors.length) {
        notify('error', result.errors.map((item) => item.message).join(' | '))
      }
      setEntryOpen(false)
      await load()
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const openEdit = (item: ResultItem) => {
    setEditTarget(item)
    setEditValue(item.testValue === null ? '' : String(item.testValue))
    setEditRemark(item.remarks ?? '')
  }

  const saveEdit = async () => {
    if (!editTarget) return
    setSaving(true)
    try {
      await api('/results/' + editTarget.id, {
        method: 'PUT',
        body: { testValue: editValue === '' ? null : Number(editValue), remarks: editRemark }
      })
      notify('success', t('common.saved'))
      setEditTarget(null)
      await load()
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const openRevisions = async (item: ResultItem) => {
    setRevisionTarget(item)
    setRevisions(null)
    try {
      const data = await api<{ items: ResultRevision[] }>('/results/' + item.id + '/revisions')
      setRevisions(data.items)
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    }
  }

  const runCompare = async () => {
    if (!compareCurrent || !compareOther) return
    try {
      const data = await api<ResultComparison>(
        '/results/compare?sampleId=' + compareCurrent + '&otherSampleId=' + compareOther
      )
      setComparison(data)
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    }
  }

  const confirmDelete = async () => {
    if (!deleteTarget) return
    setDeleteBusy(true)
    try {
      await api('/results/' + deleteTarget.id, { method: 'DELETE' })
      notify('success', t('delete.done'))
      setDeleteTarget(null)
      await load()
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
      setDeleteTarget(null)
    } finally {
      setDeleteBusy(false)
    }
  }

  const exportFile = async (format: 'xlsx' | 'csv') => {
    try {
      const query = buildQuery({
        from: from || undefined,
        to: to || undefined,
        equipmentId: equipmentId || undefined,
        oilMasterId: oilMasterId || undefined,
        condition: condition || undefined
      })
      await downloadFile('/results/export' + query + (query ? '&' : '?') + 'format=' + format, 'oac-results.' + format)
      notify('success', t('export.done'))
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    }
  }

  const sampleOptions = useMemo(
    () =>
      samples.map((sample) => ({
        value: String(sample.id),
        label: sample.sampleCode + ' · ' + formatDate(sample.samplingDate) + ' · ' + sample.equipmentCode
      })),
    [samples]
  )

  return (
    <div>
      <PageHeader
        title={t('result.title')}
        subtitle={t('result.subtitle')}
        actions={
          <>
            <span className="rounded-full bg-navy-50 px-3 py-1.5 text-xs font-semibold text-navy-700">
              {t('common.total')}: {formatNumber(summary.total)}
            </span>
            {!DEMO_MODE && can('result.import') && (
              <button type="button" className="btn-ghost" onClick={() => setOilImportOpen(true)}>
                <IconUpload size={16} />
                {language === 'zh' ? '导入油品检测文件' : 'Nhập file kiểm dầu'}
              </button>
            )}
            <Link to="/samples" className="btn-ghost">{language === 'zh' ? '油样清单' : 'Danh sách mẫu dầu'}</Link>
            <button type="button" className="btn-ghost" onClick={() => void exportFile('xlsx')}>
              <IconDownload size={16} />
              {t('action.export')}
            </button>
            <button type="button" className="btn-ghost" onClick={() => void exportFile('csv')}>
              {t('action.exportCsv')}
            </button>
            {!DEMO_MODE && can('result.enter') && (
              <button type="button" data-testid="result-entry-open" className="btn-primary" onClick={() => void openEntry()}>
                {t('result.enter')}
              </button>
            )}
          </>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-6">
        <StatCard label={t('common.total')} value={formatNumber(summary.total)} icon={<IconChart size={20} />} tone="navy" />
        <StatCard label={t('result.greenCount')} value={formatNumber(summary.green)} tone="green" />
        <StatCard label={t('result.yellowCount')} value={formatNumber(summary.yellow)} tone="yellow" />
        <StatCard label={t('result.orangeCount')} value={formatNumber(summary.orange)} tone="orange" />
        <StatCard label={t('result.redCount')} value={formatNumber(summary.red)} tone="red" />
        <StatCard label={t('status.PENDING_STANDARD')} value={formatNumber(summary.pendingStandard)} tone="default" />
      </div>

      <div className="card mb-4 p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          <div>
            <label className="label-base" htmlFor="res-parameter">{t('form.parameter')}</label>
            <div className="relative">
              <IconSearch size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input id="res-parameter" className="input-base pl-9" placeholder="VISC40"
                value={query} onChange={(event) => setQuery(event.target.value)} />
            </div>
          </div>
          <div>
            <label className="label-base" htmlFor="res-equipment">{t('form.equipment')}</label>
            <select id="res-equipment" className="input-base" value={equipmentId}
              onChange={(event) => setEquipmentId(event.target.value)}>
              <option value="">{t('filter.all')}</option>
              {equipments.map((item) => (
                <option key={item.id} value={item.id}>{item.code}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label-base" htmlFor="res-oil">{t('filter.oil')}</label>
            <select id="res-oil" className="input-base" value={oilMasterId}
              onChange={(event) => setOilMasterId(event.target.value)}>
              <option value="">{t('filter.all')}</option>
              {oils.map((oil) => (
                <option key={oil.id} value={oil.id}>{oil.code}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label-base" htmlFor="res-condition">{t('result.condition')}</label>
            <select id="res-condition" className="input-base" value={condition}
              onChange={(event) => setCondition(event.target.value)}>
              <option value="">{t('filter.all')}</option>
              {CONDITIONS.map((item) => (
                <option key={item} value={item}>{t(('status.' + item) as 'status.GREEN')}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label-base" htmlFor="res-from">{t('filter.from')}</label>
            <input id="res-from" type="date" className="input-base" value={from}
              onChange={(event) => setFrom(event.target.value)} />
          </div>
          <div>
            <label className="label-base" htmlFor="res-to">{t('filter.to')}</label>
            <input id="res-to" type="date" className="input-base" value={to}
              onChange={(event) => setTo(event.target.value)} />
          </div>
        </div>
      </div>

      <div className="card mb-4 overflow-hidden">
        <div className="panel-title">
          <h2>{t('result.title')}</h2>
          <div className="flex items-center gap-2">
            {!DEMO_MODE && can('result.view') && (
              <button type="button" className="btn-ghost !px-2 !py-1 text-xs"
                onClick={() => {
                  setCompareOpen(true)
                  setComparison(null)
                }}>
                {t('result.compare')}
              </button>
            )}
            <span className="text-xs text-slate-400">{items.length}</span>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="table-head">
              <tr>
                <th>{t('result.sampleCode')}</th>
                <th>{t('result.testDate')}</th>
                <th>{t('form.parameter')}</th>
                <th>{t('result.value')}</th>
                <th>{t('result.unit')}</th>
                <th>{t('result.limits')}</th>
                <th>{t('result.condition')}</th>
                <th>{t('sample.laboratory')}</th>
                <th>{t('result.reportNo')}</th>
                <th>{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody className="table-body">
              {items.map((item) => (
                <tr key={item.id}>
                  <td className="font-mono text-xs font-semibold text-navy-800">{item.sampleCode}</td>
                  <td className="text-xs">{formatDate(item.testDate)}</td>
                  <td className="text-xs">
                    <span className="font-medium text-navy-900">
                      {language === 'zh' ? item.parameterNameZh : item.parameterNameVi}
                    </span>
                    <span className="ml-1 font-mono text-[10px] text-slate-400">{item.parameterCode}</span>
                  </td>
                  <td className="tabular-nums">{item.testValue === null ? '—' : formatNumber(item.testValue, 4)}</td>
                  <td className="text-xs">{item.unit ?? '—'}</td>
                  <td className="text-xs tabular-nums">
                    {item.standardLowerLimit === null && item.standardUpperLimit === null
                      ? t('result.pendingStandard')
                      : formatNumber(item.standardLowerLimit, 4) + ' ~ ' + formatNumber(item.standardUpperLimit, 4)}
                  </td>
                  <td><StatusBadge status={item.conditionStatus} short /></td>
                  <td className="text-xs">{item.laboratory ?? '—'}</td>
                  <td className="text-xs">
                    <div className="flex flex-col items-start gap-1">
                      <span className="font-mono">{item.reportNo ?? '—'}</span>
                      <div className="flex items-center gap-1.5">
                        {item.reportFile && (
                          <a
                            href={'/api/results/reports/' + item.reportFile.id}
                            target="_blank"
                            rel="noreferrer"
                            title={item.reportFile.fileName}
                            className="inline-flex items-center gap-1 rounded bg-red-50 px-1.5 py-0.5 text-[11px] font-semibold text-red-700 ring-1 ring-inset ring-red-600/20 hover:bg-red-100"
                          >
                            PDF
                          </a>
                        )}
                        {!DEMO_MODE && can('result.edit') && (
                          <button
                            type="button"
                            className="text-[11px] text-navy-700 underline-offset-2 hover:underline"
                            onClick={() => setReportTarget({ sampleId: item.sampleId, sampleCode: item.sampleCode, reportNo: item.reportNo, reportFile: item.reportFile })}
                          >
                            {item.reportFile ? (language === 'zh' ? '更换' : 'Thay') : (language === 'zh' ? '+ 附 PDF' : '+ Đính kèm PDF')}
                          </button>
                        )}
                      </div>
                    </div>
                  </td>
                  <td>
                    <div className="flex items-center gap-1.5">
                      {!DEMO_MODE && can('result.edit') && (
                        <button type="button" className="btn-ghost !px-2 !py-1 text-xs" onClick={() => openEdit(item)}>
                          {t('action.edit')}
                        </button>
                      )}
                      <button type="button" data-testid="result-revisions" className="btn-ghost !px-2 !py-1 text-xs"
                        onClick={() => void openRevisions(item)}>
                        {t('result.revisions')}
                      </button>
                      {!DEMO_MODE && can('result.delete') && (
                        <button
                          type="button"
                          className="btn !px-2 !py-1 text-xs text-red-600 hover:bg-red-50"
                          onClick={() => setDeleteTarget(item)}
                        >
                          {t('action.delete')}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {items.length === 0 && !loading && (
          <EmptyState title={t('empty.title')} description={t('empty.master')} hint={t('module.noFakeData')} />
        )}
      </div>

      {loading && <div className="card p-10 text-center text-sm text-slate-500">{t('loading')}</div>}

      {/* entry form */}
      <Modal
        open={entryOpen}
        title={t('result.entryTitle')}
        subtitle={t('sample.title')}
        size="xl"
        onClose={() => setEntryOpen(false)}
        footer={
          <>
            <button type="button" className="btn-ghost" onClick={() => setEntryOpen(false)}>{t('action.cancel')}</button>
            <button type="button" data-testid="result-entry-save" className="btn-primary" onClick={saveEntry} disabled={saving}>
              {saving ? t('action.saving') : t('result.saveAll')}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="rounded-lg bg-slate-50 px-3.5 py-3 text-xs leading-relaxed text-slate-500">
            {t('result.entryHint')}
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="lg:col-span-2">
              <label className="label-base" htmlFor="entry-sample">{t('sample.code')}</label>
              <select id="entry-sample" className="input-base" value={entrySampleId}
                onChange={(event) => void loadParameters(event.target.value)}>
                <option value="">{language === 'zh' ? '请选择油样' : '— Chọn mẫu dầu —'}</option>
                {sampleOptions.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label-base" htmlFor="entry-date">{t('form.testDate')}</label>
              <input id="entry-date" type="date" className="input-base" value={entryDate}
                onChange={(event) => setEntryDate(event.target.value)} />
            </div>
            <div>
              <label className="label-base" htmlFor="entry-lab">{t('sample.laboratory')}</label>
              <input id="entry-lab" className="input-base" value={entryLab}
                onChange={(event) => setEntryLab(event.target.value)} />
            </div>
            <div>
              <label className="label-base" htmlFor="entry-report">{t('form.reportNo')}</label>
              <input id="entry-report" className="input-base" value={entryReport}
                onChange={(event) => setEntryReport(event.target.value)} />
            </div>
          </div>

          {entryParameters.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full">
                <thead className="table-head">
                  <tr>
                    <th>{t('form.parameter')}</th>
                    <th>{t('result.limits')}</th>
                    <th>{t('result.value')}</th>
                    <th>{t('result.unit')}</th>
                    <th>{t('result.condition')}</th>
                    <th>{t('form.remark')}</th>
                  </tr>
                </thead>
                <tbody className="table-body">
                  {entryParameters.map((parameter) => {
                    const raw = entryValues[parameter.parameterCode] ?? ''
                    const parsed = raw === '' ? null : Number(raw)
                    const status = classify(parsed, parameter)
                    return (
                      <tr key={parameter.parameterCode}>
                        <td className="text-xs">
                          <span className="font-medium text-navy-900">
                            {language === 'zh' ? parameter.parameterNameZh : parameter.parameterNameVi}
                          </span>
                          <span className="ml-1 font-mono text-[10px] text-slate-400">{parameter.parameterCode}</span>
                          {parameter.testMethod && (
                            <span className="ml-1 text-[10px] text-slate-400">({parameter.testMethod})</span>
                          )}
                        </td>
                        <td className="text-xs tabular-nums">
                          {parameter.limitMin === null && parameter.limitMax === null
                            ? t('result.pendingStandard')
                            : formatNumber(parameter.limitMin, 4) + ' ~ ' + formatNumber(parameter.limitMax, 4)}
                        </td>
                        <td>
                          <input
                            data-testid={'value-' + parameter.parameterCode}
                            className="input-base !py-1.5"
                            value={raw}
                            onChange={(event) =>
                              setEntryValues((current) => ({ ...current, [parameter.parameterCode]: event.target.value }))
                            }
                          />
                        </td>
                        <td className="text-xs">{parameter.unit ?? '—'}</td>
                        <td><StatusBadge status={status} short /></td>
                        <td>
                          <input
                            className="input-base !py-1.5"
                            value={entryRemarks[parameter.parameterCode] ?? ''}
                            onChange={(event) =>
                              setEntryRemarks((current) => ({ ...current, [parameter.parameterCode]: event.target.value }))
                            }
                          />
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
          {entrySampleId && entryParameters.length === 0 && (
            <EmptyState title={t('result.pendingStandard')} description={t('result.entryHint')} />
          )}
        </div>
      </Modal>

      {/* edit single result */}
      <Modal
        open={Boolean(editTarget)}
        title={t('action.edit')}
        subtitle={editTarget ? editTarget.sampleCode + ' · ' + editTarget.parameterCode : ''}
        size="sm"
        onClose={() => setEditTarget(null)}
        footer={
          <>
            <button type="button" className="btn-ghost" onClick={() => setEditTarget(null)}>{t('action.cancel')}</button>
            <button type="button" data-testid="result-save" className="btn-primary" onClick={saveEdit} disabled={saving}>
              {saving ? t('action.saving') : t('action.save')}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="label-base" htmlFor="edit-value">{t('result.value')}</label>
            <input id="edit-value" type="number" step="any" className="input-base" value={editValue}
              onChange={(event) => setEditValue(event.target.value)} />
          </div>
          <div>
            <label className="label-base" htmlFor="edit-remark">{t('form.remark')}</label>
            <textarea id="edit-remark" rows={3} className="input-base" value={editRemark}
              onChange={(event) => setEditRemark(event.target.value)} />
          </div>
        </div>
      </Modal>

      {/* revision history */}
      <Modal
        open={Boolean(revisionTarget)}
        title={t('result.revisions')}
        subtitle={revisionTarget ? revisionTarget.sampleCode + ' · ' + revisionTarget.parameterCode : ''}
        size="lg"
        onClose={() => setRevisionTarget(null)}
        footer={
          <button type="button" className="btn-ghost" onClick={() => setRevisionTarget(null)}>{t('action.close')}</button>
        }
      >
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full">
            <thead className="table-head">
              <tr>
                <th>{t('admin.oldValue')}</th>
                <th>{t('admin.newValue')}</th>
                <th>{t('form.remark')}</th>
                <th>{t('admin.username')}</th>
                <th>{t('filter.to')}</th>
              </tr>
            </thead>
            <tbody className="table-body">
              {(revisions ?? []).map((revision) => (
                <tr key={revision.id}>
                  <td className="tabular-nums">{revision.oldValue === null ? '—' : formatNumber(revision.oldValue, 4)}</td>
                  <td className="tabular-nums">{revision.newValue === null ? '—' : formatNumber(revision.newValue, 4)}</td>
                  <td className="text-xs">{revision.note ?? '—'}</td>
                  <td className="text-xs">{revision.changedBy ?? '—'}</td>
                  <td className="text-xs">{formatDate(revision.changedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {revisions !== null && revisions.length === 0 && <EmptyState title={t('empty.title')} />}
        </div>
      </Modal>

      {/* comparison */}
      <Modal
        open={compareOpen}
        title={t('result.compare')}
        subtitle={t('result.title')}
        size="xl"
        onClose={() => setCompareOpen(false)}
        footer={
          <>
            <button type="button" className="btn-ghost" onClick={() => setCompareOpen(false)}>{t('action.close')}</button>
            <button type="button" data-testid="result-compare" className="btn-primary" onClick={() => void runCompare()}>
              {t('action.apply')}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="label-base" htmlFor="compare-current">{t('result.compareCurrent')}</label>
              <select id="compare-current" className="input-base" value={compareCurrent}
                onChange={(event) => setCompareCurrent(event.target.value)}>
                <option value="">{language === 'zh' ? '请选择油样' : '— Chọn mẫu —'}</option>
                {sampleOptions.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label-base" htmlFor="compare-other">{t('result.compareOther')}</label>
              <select id="compare-other" className="input-base" value={compareOther}
                onChange={(event) => setCompareOther(event.target.value)}>
                <option value="">{language === 'zh' ? '请选择油样' : '— Chọn mẫu —'}</option>
                {sampleOptions.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </div>
          </div>

          {comparison && (
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full">
                <thead className="table-head">
                  <tr>
                    <th>{t('form.parameter')}</th>
                    <th>{comparison.currentSampleCode}</th>
                    <th>{comparison.otherSampleCode}</th>
                    <th>{t('result.delta')}</th>
                    <th>{t('result.condition')}</th>
                  </tr>
                </thead>
                <tbody className="table-body">
                  {comparison.items.map((row) => (
                    <tr key={row.parameterCode}>
                      <td className="text-xs">
                        <span className="font-medium text-navy-900">
                          {language === 'zh' ? row.parameterNameZh : row.parameterNameVi}
                        </span>
                        <span className="ml-1 font-mono text-[10px] text-slate-400">{row.parameterCode}</span>
                      </td>
                      <td className="tabular-nums">{row.currentValue === null ? '—' : formatNumber(row.currentValue, 4)}</td>
                      <td className="tabular-nums">{row.previousValue === null ? '—' : formatNumber(row.previousValue, 4)}</td>
                      <td className="tabular-nums">{row.delta === null ? '—' : formatNumber(row.delta, 4)}</td>
                      <td><StatusBadge status={row.currentStatus} short /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {comparison.items.length === 0 && <EmptyState title={t('empty.title')} />}
            </div>
          )}
        </div>
      </Modal>

      <LabReportDialog target={reportTarget} onClose={() => setReportTarget(null)} onSaved={() => void load()} />
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={t('delete.title')}
        message={t('delete.resultConfirm')}
        confirmLabel={t('action.delete')}
        danger
        busy={deleteBusy}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
      />

      <Modal
        open={oilImportOpen}
        title={language === 'zh' ? '导入油品检测结果' : 'Nhập kết quả kiểm dầu'}
        subtitle={language === 'zh' ? '与“导入油品检测文件”页面相同' : 'Giống trang "Nhập file kiểm dầu"'}
        size="xl"
        onClose={() => { setOilImportOpen(false); void load() }}
      >
        <OilImport embedded onImported={() => void load()} />
      </Modal>

      <ImportDialog
        open={importOpen}
        entity="result"
        entityLabel={t('result.title')}
        onClose={() => setImportOpen(false)}
        onImported={() => void load()}
      />
    </div>
  )
}
