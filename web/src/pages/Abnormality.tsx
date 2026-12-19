import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, apiUpload, buildQuery } from '../lib/api'
import type {
  AbnormalitySource,
  AbnormalityDetail,
  AbnormalityItem,
  AbnormalityStatus,
  AbnormalitySummary,
  CorrectiveAction,
  CorrectiveActionStatus,
  DetectedAbnormality,
  MetaResponse,
  ResultParameter,
  SampleItem
} from '../lib/types'
import { useI18n, type TranslationKey } from '../i18n'
import { formatDate, formatNumber } from '../lib/format'
import { PageHeader } from '../components/PageHeader'
import { EmptyState } from '../components/EmptyState'
import { Modal } from '../components/Modal'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { StatCard } from '../components/StatCard'
import { useToast } from '../components/Toast'
import { useAuth } from '../lib/auth'
import { DEMO_MODE } from '../lib/demo'
import { IconDownload, IconRefresh, IconSearch, IconUpload, IconWarning } from '../components/Icons'

const STATUSES: AbnormalityStatus[] = [
  'OPEN',
  'INVESTIGATING',
  'ACTION_IN_PROGRESS',
  'PENDING_VERIFICATION',
  'CLOSED'
]

const ACTION_STATUSES: CorrectiveActionStatus[] = ['PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']

const STATUS_STYLE: Record<string, string> = {
  OPEN: 'bg-red-50 text-red-700 ring-red-600/20',
  INVESTIGATING: 'bg-amber-50 text-amber-700 ring-amber-600/25',
  ACTION_IN_PROGRESS: 'bg-blue-50 text-blue-700 ring-blue-600/20',
  PENDING_VERIFICATION: 'bg-violet-50 text-violet-700 ring-violet-600/20',
  CLOSED: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20'
}

const ACTION_STYLE: Record<string, string> = {
  PLANNED: 'bg-slate-100 text-slate-700 ring-slate-500/20',
  IN_PROGRESS: 'bg-blue-50 text-blue-700 ring-blue-600/20',
  COMPLETED: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  CANCELLED: 'bg-slate-100 text-slate-500 ring-slate-400/20'
}

type FormState = {
  sampleId: string
  parameterCode: string
  abnormalValue: string
  referenceStandard: string
  severity: 'YELLOW' | 'ORANGE' | 'RED'
  possibleCause: string
  possibleCauseZh: string
  recommendedInspection: string
  recommendedInspectionZh: string
  responsibleUserId: string
  plannedCompletionDate: string
}

const EMPTY_FORM: FormState = {
  sampleId: '',
  parameterCode: '',
  abnormalValue: '',
  referenceStandard: '',
  severity: 'ORANGE',
  possibleCause: '',
  possibleCauseZh: '',
  recommendedInspection: '',
  recommendedInspectionZh: '',
  responsibleUserId: '',
  plannedCompletionDate: ''
}

const SOURCE_LABEL: Record<AbnormalitySource, { vi: string; zh: string }> = {
  OIL: { vi: 'Dầu', zh: '油品' },
  VIBRATION: { vi: 'Rung động', zh: '振动' },
  THERMAL: { vi: 'Ảnh nhiệt', zh: '热成像' }
}
const SOURCE_STYLE: Record<AbnormalitySource, string> = {
  OIL: 'bg-amber-50 text-amber-800 ring-amber-600/20',
  VIBRATION: 'bg-violet-50 text-violet-700 ring-violet-600/20',
  THERMAL: 'bg-rose-50 text-rose-700 ring-rose-600/20'
}
const CONDITION_PARAM: Record<string, { vi: string; zh: string; unit: string }> = {
  VIB_VELOCITY: { vi: 'Vận tốc rung', zh: '振动速度', unit: ' mm/s' },
  VIB_RISE: { vi: 'Rung tăng mạnh', zh: '振动骤升', unit: ' mm/s' },
  THERMAL_TEMP: { vi: 'Nhiệt độ ảnh nhiệt', zh: '热成像温度', unit: ' °C' }
}
const unitOf = (code: string): string => CONDITION_PARAM[code]?.unit ?? ''

function SourceBadge({ source, label }: { source: AbnormalitySource; label: string }) {
  return (
    <span className={'mb-0.5 inline-flex rounded px-1.5 py-px text-[10px] font-semibold ring-1 ring-inset ' + SOURCE_STYLE[source]}>{label}</span>
  )
}

export function Abnormality() {
  const { t, language } = useI18n()
  const L = (vi: string, zh: string) => (language === 'zh' ? zh : vi)
  const paramLabel = (code: string) => (CONDITION_PARAM[code] ? L(CONDITION_PARAM[code].vi, CONDITION_PARAM[code].zh) : code)
  const tr = (key: string) => t(key as TranslationKey)
  const { can } = useAuth()
  const { notify } = useToast()

  const [items, setItems] = useState<AbnormalityItem[]>([])
  const [summary, setSummary] = useState<AbnormalitySummary>({
    total: 0,
    open: 0,
    investigating: 0,
    actionInProgress: 0,
    pendingVerification: 0,
    closed: 0,
    criticalOpen: 0
  })
  const [loading, setLoading] = useState(true)
  const [meta, setMeta] = useState<MetaResponse | null>(null)
  const [samples, setSamples] = useState<SampleItem[]>([])

  const [status, setStatus] = useState('')
  const [sourceType, setSourceType] = useState(() => new URLSearchParams(window.location.search).get('source') ?? '')
  const [severity, setSeverity] = useState('')
  const [equipmentId, setEquipmentId] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [query, setQuery] = useState('')

  const [detail, setDetail] = useState<AbnormalityDetail | null>(null)
  const [detailOpen, setDetailOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  const [nextStatus, setNextStatus] = useState<AbnormalityStatus>('OPEN')
  const [verification, setVerification] = useState('')
  const [closedReason, setClosedReason] = useState('')
  const [completionDate, setCompletionDate] = useState('')

  const [detectOpen, setDetectOpen] = useState(false)
  const [detected, setDetected] = useState<DetectedAbnormality[]>([])
  const [detectLoading, setDetectLoading] = useState(false)

  const [createOpen, setCreateOpen] = useState(false)
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [parameters, setParameters] = useState<ResultParameter[]>([])

  const [actionDraft, setActionDraft] = useState<{
    id: number | null
    actionVi: string
    actionZh: string
    responsibleUserId: string
    plannedDate: string
    completedDate: string
    resultNote: string
    status: CorrectiveActionStatus
  }>({
    id: null,
    actionVi: '',
    actionZh: '',
    responsibleUserId: '',
    plannedDate: '',
    completedDate: '',
    resultNote: '',
    status: 'PLANNED'
  })

  const [deleteTarget, setDeleteTarget] = useState<AbnormalityItem | null>(null)
  const [deleteAction, setDeleteAction] = useState<{ abnormalityId: number; action: CorrectiveAction } | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await api<{ items: AbnormalityItem[]; summary: AbnormalitySummary }>(
        '/abnormalities' +
          buildQuery({
            status: status || undefined,
            sourceType: sourceType || undefined,
            severity: severity || undefined,
            equipmentId: equipmentId || undefined,
            from: from || undefined,
            to: to || undefined,
            q: query || undefined
          })
      )
      setItems(data.items)
      setSummary(data.summary)
    } catch {
      setItems([])
    } finally {
      setLoading(false)
    }
  }, [status, severity, equipmentId, from, to, query, sourceType])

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
  const users = meta?.filters.users ?? []

  const openDetail = async (id: number) => {
    setDetailOpen(true)
    setDetail(null)
    try {
      const data = await api<AbnormalityDetail>('/abnormalities/' + id)
      setDetail(data)
      setNextStatus(data.abnormality.status)
      setVerification(data.abnormality.verificationResult ?? '')
      setClosedReason(data.abnormality.closedReason ?? '')
      setCompletionDate(data.abnormality.actualCompletionDate ?? '')
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
      setDetailOpen(false)
    }
  }

  const saveStatus = async () => {
    if (!detail) return
    if (nextStatus === 'CLOSED' && !verification.trim() && !closedReason.trim()) {
      notify('error', t('abnormal.closeRequireReason'))
      return
    }
    setBusy(true)
    try {
      await api('/abnormalities/' + detail.abnormality.id + '/status', {
        method: 'POST',
        body: {
          status: nextStatus,
          verificationResult: verification.trim() ? verification.trim() : null,
          closedReason: closedReason.trim() ? closedReason.trim() : null,
          actualCompletionDate: completionDate ? completionDate : null
        }
      })
      notify('success', t('common.saved'))
      await openDetail(detail.abnormality.id)
      await load()
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const openDetect = async () => {
    setDetectOpen(true)
    setDetectLoading(true)
    try {
      const data = await api<{ items: DetectedAbnormality[] }>('/abnormalities/detect?limit=60')
      setDetected(data.items)
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
      setDetected([])
    } finally {
      setDetectLoading(false)
    }
  }

  const createFromDetected = async (item: DetectedAbnormality) => {
    if (!can('abnormality.edit')) {
      notify('error', t('permission.denied'))
      return
    }
    setBusy(true)
    try {
      await api('/abnormalities', {
        method: 'POST',
        body: {
          sourceType: item.sourceType,
          sampleId: item.sampleId,
          vibrationPointId: item.vibrationPointId ?? null,
          measuredDate: item.sourceType === 'OIL' ? null : item.testDate,
          parameterCode: item.parameterCode,
          abnormalValue: item.testValue,
          referenceStandard:
            item.reference ??
            (item.limitMin === null && item.limitMax === null
              ? null
              : formatNumber(item.limitMin, 4) + ' ~ ' + formatNumber(item.limitMax, 4)),
          severity: item.severity,
          descriptionVi: item.descriptionVi ?? 'Giá trị vượt giới hạn cho phép',
          descriptionZh: item.descriptionZh ?? '结果超出允许范围',
          possibleCause: null,
          possibleCauseZh: null,
          recommendedInspection: item.recommendedInspection ?? null,
          recommendedInspectionZh: item.recommendedInspectionZh ?? null,
          responsibleUserId: null,
          plannedCompletionDate: null,
          actualCompletionDate: null,
          verificationResult: null,
          closedReason: null,
          status: 'OPEN'
        }
      })
      notify('success', t('common.created'))
      setDetectOpen(false)
      await load()
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const loadParameters = async (sampleId: string) => {
    setForm((current) => ({ ...current, sampleId, parameterCode: '' }))
    if (!sampleId) {
      setParameters([])
      return
    }
    try {
      const data = await api<{ items: ResultParameter[] }>('/results/parameters?sampleId=' + sampleId)
      setParameters(data.items)
    } catch {
      setParameters([])
    }
  }

  const saveCreate = async () => {
    if (!form.sampleId || !form.parameterCode) {
      notify('error', t('form.required'))
      return
    }
    setBusy(true)
    try {
      await api('/abnormalities', {
        method: 'POST',
        body: {
          sampleId: Number(form.sampleId),
          parameterCode: form.parameterCode,
          abnormalValue: form.abnormalValue === '' ? null : Number(form.abnormalValue),
          referenceStandard: form.referenceStandard || null,
          severity: form.severity,
          descriptionVi: null,
          descriptionZh: null,
          possibleCause: form.possibleCause || null,
          possibleCauseZh: form.possibleCauseZh || null,
          recommendedInspection: form.recommendedInspection || null,
          recommendedInspectionZh: form.recommendedInspectionZh || null,
          responsibleUserId: form.responsibleUserId ? Number(form.responsibleUserId) : null,
          plannedCompletionDate: form.plannedCompletionDate || null,
          actualCompletionDate: null,
          verificationResult: null,
          closedReason: null,
          status: 'OPEN'
        }
      })
      notify('success', t('common.created'))
      setCreateOpen(false)
      setForm(EMPTY_FORM)
      setParameters([])
      await load()
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const saveAction = async () => {
    if (!detail) return
    if (!actionDraft.actionVi.trim()) {
      notify('error', t('form.required'))
      return
    }
    const body = {
      actionVi: actionDraft.actionVi.trim(),
      actionZh: actionDraft.actionZh.trim() ? actionDraft.actionZh.trim() : null,
      responsibleUserId: actionDraft.responsibleUserId ? Number(actionDraft.responsibleUserId) : null,
      plannedDate: actionDraft.plannedDate || null,
      completedDate: actionDraft.completedDate || null,
      resultNote: actionDraft.resultNote.trim() ? actionDraft.resultNote.trim() : null,
      status: actionDraft.status
    }
    setBusy(true)
    try {
      if (actionDraft.id === null) {
        await api('/abnormalities/' + detail.abnormality.id + '/actions', { method: 'POST', body })
      } else {
        await api('/abnormalities/' + detail.abnormality.id + '/actions/' + actionDraft.id, {
          method: 'PUT',
          body
        })
      }
      notify('success', t('common.saved'))
      setActionDraft({
        id: null,
        actionVi: '',
        actionZh: '',
        responsibleUserId: '',
        plannedDate: '',
        completedDate: '',
        resultNote: '',
        status: 'PLANNED'
      })
      await openDetail(detail.abnormality.id)
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const removeAction = async () => {
    if (!detail || !deleteAction) return
    setBusy(true)
    try {
      await api('/abnormalities/' + detail.abnormality.id + '/actions/' + deleteAction.action.id, {
        method: 'DELETE'
      })
      notify('success', t('delete.done'))
      setDeleteAction(null)
      await openDetail(detail.abnormality.id)
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const uploadAttachment = async (file: File) => {
    if (!detail) return
    const formData = new FormData()
    formData.append('file', file)
    formData.append('phase', 'AFTER')
    setBusy(true)
    try {
      await apiUpload('/abnormalities/' + detail.abnormality.id + '/attachments', formData)
      notify('success', t('common.saved'))
      await openDetail(detail.abnormality.id)
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const confirmDelete = async () => {
    if (!deleteTarget) return
    setBusy(true)
    try {
      await api('/abnormalities/' + deleteTarget.id, { method: 'DELETE' })
      notify('success', t('delete.done'))
      setDeleteTarget(null)
      await load()
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
      setDeleteTarget(null)
    } finally {
      setBusy(false)
    }
  }

  const sampleOptions = useMemo(() => samples.slice(0, 400), [samples])

  return (
    <div>
      <PageHeader
        title={t('abnormal.title')}
        subtitle={t('abnormal.subtitle')}
        actions={
          <>
            <button type="button" className="btn-ghost" onClick={() => void load()}>
              <IconRefresh size={16} />
              {t('action.refresh')}
            </button>
            {!DEMO_MODE && (
              <button type="button" className="btn-ghost" onClick={() => void openDetect()}>
                <IconSearch size={16} />
                {t('abnormal.detect')}
              </button>
            )}
            {!DEMO_MODE && can('abnormality.edit') && (
              <button type="button" className="btn-primary" onClick={() => setCreateOpen(true)}>
                {t('abnormal.create')}
              </button>
            )}
          </>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4 xl:grid-cols-7">
        <StatCard label={t('abnormal.total')} value={formatNumber(summary.total)} icon={<IconWarning size={20} />} tone="navy" />
        <StatCard label={t('abnormal.open')} value={formatNumber(summary.open)} tone="red" />
        <StatCard label={t('abnormal.investigating')} value={formatNumber(summary.investigating)} tone="yellow" />
        <StatCard label={t('abnormal.actionInProgress')} value={formatNumber(summary.actionInProgress)} tone="navy" />
        <StatCard label={t('abnormal.pendingVerification')} value={formatNumber(summary.pendingVerification)} tone="orange" />
        <StatCard label={t('abnormal.closedCount')} value={formatNumber(summary.closed)} tone="green" />
        <StatCard label={t('abnormal.criticalOpen')} value={formatNumber(summary.criticalOpen)} tone="red" />
      </div>

      <div className="card mb-4 p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
          <div>
            <label className="label-base" htmlFor="abn-source">{L('Nguồn phát hiện', '发现来源')}</label>
            <select id="abn-source" className="input-base" value={sourceType} onChange={(e) => setSourceType(e.target.value)}>
              <option value="">{t('common.all')}</option>
              {(['OIL', 'VIBRATION', 'THERMAL'] as const).map((src) => (
                <option key={src} value={src}>
                  {L(SOURCE_LABEL[src].vi, SOURCE_LABEL[src].zh)}
                  {summary.bySource ? ' (' + summary.bySource[src] + ')' : ''}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label-base" htmlFor="abn-status">{t('abnormal.status')}</label>
            <select id="abn-status" className="input-base" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">{t('common.all')}</option>
              {STATUSES.map((item) => (
                <option key={item} value={item}>{tr('abnormalStatus.' + item)}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label-base" htmlFor="abn-severity">{t('abnormal.severity')}</label>
            <select id="abn-severity" className="input-base" value={severity} onChange={(e) => setSeverity(e.target.value)}>
              <option value="">{t('common.all')}</option>
              <option value="YELLOW">{t('status.YELLOW')}</option>
              <option value="ORANGE">{t('status.ORANGE')}</option>
              <option value="RED">{t('status.RED')}</option>
            </select>
          </div>
          <div>
            <label className="label-base" htmlFor="abn-equipment">{t('filter.equipment')}</label>
            <select id="abn-equipment" className="input-base" value={equipmentId} onChange={(e) => setEquipmentId(e.target.value)}>
              <option value="">{t('common.all')}</option>
              {equipments.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.code} · {language === 'zh' ? item.nameZh : item.nameVi}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label-base" htmlFor="abn-from">{t('filter.from')}</label>
            <input id="abn-from" type="date" className="input-base" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div>
            <label className="label-base" htmlFor="abn-to">{t('filter.to')}</label>
            <input id="abn-to" type="date" className="input-base" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <div>
            <label className="label-base" htmlFor="abn-q">{t('action.search')}</label>
            <div className="relative">
              <IconSearch size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input id="abn-q" className="input-base pl-9" placeholder="ABN-... / PCR-..."
                value={query} onChange={(e) => setQuery(e.target.value)} />
            </div>
          </div>
        </div>
      </div>

      <div className="card overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-sm text-slate-500">{t('loading')}</div>
        ) : items.length === 0 ? (
          <EmptyState title={t('empty.title')} description={t('empty.hint')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full table-fixed [&_th]:!px-2 [&_td]:!px-2 [&_th]:!whitespace-normal">
              <thead className="table-head">
                <tr>
                  <th className="w-[12%]">{t('abnormal.code')}</th>
                  <th className="w-[12%]">{t('abnormal.sample')}</th>
                  <th className="w-[12%]">{t('filter.equipment')}</th>
                  <th className="w-[10%]">{t('abnormal.parameter')}</th>
                  <th className="w-[13%]">{t('abnormal.value')}</th>
                  <th className="w-[9%]">{t('abnormal.severity')}</th>
                  <th className="w-[10%]">{t('abnormal.status')}</th>
                  <th className="w-[10%]">{t('abnormal.responsible')}</th>
                  <th className="w-[12%]">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="table-body">
                {items.map((item) => (
                  <tr key={item.id} data-testid="abnormality-row">
                    <td className="truncate font-mono text-[11px] font-semibold text-navy-900">{item.code}</td>
                    <td className="text-xs">
                      <SourceBadge source={item.sourceType} label={L(SOURCE_LABEL[item.sourceType].vi, SOURCE_LABEL[item.sourceType].zh)} />
                      <span className="block truncate font-medium text-navy-900">{item.sampleCode}</span>
                      <span className="block text-[10px] text-slate-400">{formatDate(item.samplingDate)}</span>
                    </td>
                    <td className="text-xs">
                      <span className="block truncate font-medium text-navy-900">{item.equipmentCode}</span>
                      <span className="block truncate text-[10px] text-slate-400">
                        {language === 'zh' ? item.equipmentNameZh : item.equipmentNameVi}
                      </span>
                    </td>
                    <td className="truncate font-mono text-[11px] text-slate-600" title={paramLabel(item.parameterCode)}>{paramLabel(item.parameterCode)}</td>
                    <td className="tabular-nums text-xs">
                      <span className="font-medium text-navy-900">{formatNumber(item.abnormalValue, item.sourceType === 'OIL' ? 4 : 2)}{unitOf(item.parameterCode)}</span>
                      {item.referenceStandard ? (
                        <span className="block truncate text-[10px] text-slate-400" title={item.referenceStandard}>
                          {item.referenceStandard}
                        </span>
                      ) : null}
                    </td>
                    <td>
                      <span
                        className={
                          'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ' +
                          (item.severity === 'RED'
                            ? 'bg-red-50 text-red-700 ring-red-600/20'
                            : item.severity === 'ORANGE'
                              ? 'bg-orange-50 text-orange-700 ring-orange-600/25'
                              : 'bg-amber-50 text-amber-700 ring-amber-600/25')
                        }
                      >
                        {tr('status.' + item.severity)}
                      </span>
                    </td>
                    <td>
                      <span
                        className={
                          'inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ' +
                          (STATUS_STYLE[item.status] ?? 'bg-slate-100 text-slate-700 ring-slate-500/20')
                        }
                      >
                        {tr('abnormalStatus.' + item.status)}
                      </span>
                    </td>
                    <td className="text-xs">
                      <span className="block truncate text-slate-600">{item.responsibleName ?? '—'}</span>
                      <span className="block text-[10px] text-slate-400" title={t('abnormal.plannedDate')}>
                        {formatDate(item.plannedCompletionDate) || '—'}
                      </span>
                    </td>
                    <td>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          data-testid="abnormality-open"
                          className="rounded-md px-1.5 py-1 text-[11px] font-medium text-navy-700 ring-1 ring-inset ring-navy-200 transition hover:bg-navy-50"
                          onClick={() => void openDetail(item.id)}
                        >
                          {t('action.view')}
                        </button>
                        {!DEMO_MODE && can('abnormality.delete') && (
                          <button
                            type="button"
                            className="rounded-md px-1.5 py-1 text-[11px] font-medium text-red-600 ring-1 ring-inset ring-red-200 transition hover:bg-red-50"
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
        )}
      </div>

      {/* chi tiết phiếu bất thường */}
      <Modal
        open={detailOpen}
        title={detail ? detail.abnormality.code : t('abnormal.title')}
        subtitle={detail ? detail.abnormality.sampleCode + ' · ' + detail.abnormality.equipmentCode : ''}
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
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-3 text-xs lg:grid-cols-4">
              <div>
                <p className="text-slate-400">{t('abnormal.parameter')}</p>
                <p className="font-mono font-medium text-navy-900">{paramLabel(detail.abnormality.parameterCode)}</p>
                <SourceBadge source={detail.abnormality.sourceType} label={L(SOURCE_LABEL[detail.abnormality.sourceType].vi, SOURCE_LABEL[detail.abnormality.sourceType].zh)} />
              </div>
              <div>
                <p className="text-slate-400">{t('abnormal.value')}</p>
                <p className="tabular-nums font-medium text-navy-900">
                  {formatNumber(detail.abnormality.abnormalValue, 4)}
                </p>
              </div>
              <div>
                <p className="text-slate-400">{t('abnormal.reference')}</p>
                <p className="font-medium text-navy-900">{detail.abnormality.referenceStandard ?? '—'}</p>
              </div>
              <div>
                <p className="text-slate-400">{t('abnormal.severity')}</p>
                <p className="font-medium text-navy-900">{tr('status.' + detail.abnormality.severity)}</p>
              </div>
              <div>
                <p className="text-slate-400">{t('filter.equipment')}</p>
                <p className="font-medium text-navy-900">
                  {language === 'zh' ? detail.abnormality.equipmentNameZh : detail.abnormality.equipmentNameVi}
                </p>
              </div>
              <div>
                <p className="text-slate-400">{t('abnormal.oil')}</p>
                <p className="font-medium text-navy-900">
                  {(language === 'zh' ? detail.abnormality.oilNameZh : detail.abnormality.oilNameVi) || '—'}
                </p>
              </div>
              <div>
                <p className="text-slate-400">{t('abnormal.responsible')}</p>
                <p className="font-medium text-navy-900">{detail.abnormality.responsibleName ?? '—'}</p>
              </div>
              <div>
                <p className="text-slate-400">{t('abnormal.plannedDate')}</p>
                <p className="font-medium text-navy-900">
                  {formatDate(detail.abnormality.plannedCompletionDate) || '—'}
                </p>
              </div>
            </div>

            {detail.abnormality.possibleCause && (
              <div className="rounded-lg border border-slate-200 p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  {t('abnormal.possibleCause')}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-slate-700">
                  {language === 'zh'
                    ? detail.abnormality.possibleCauseZh ?? detail.abnormality.possibleCause
                    : detail.abnormality.possibleCause}
                </p>
              </div>
            )}
            {detail.abnormality.recommendedInspection && (
              <div className="rounded-lg border border-slate-200 p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  {t('abnormal.recommendedInspection')}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-slate-700">
                  {language === 'zh'
                    ? detail.abnormality.recommendedInspectionZh ?? detail.abnormality.recommendedInspection
                    : detail.abnormality.recommendedInspection}
                </p>
              </div>
            )}

            {/* cập nhật trạng thái */}
            <section>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                {t('abnormal.changeStatus')}
              </h3>
              <div className="grid grid-cols-1 gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-2">
                <div>
                  <label className="label-base" htmlFor="abn-next-status">{t('abnormal.status')}</label>
                  <select
                    id="abn-next-status"
                    className="input-base"
                    value={nextStatus}
                    disabled={!can('abnormality.edit')}
                    onChange={(e) => setNextStatus(e.target.value as AbnormalityStatus)}
                  >
                    {STATUSES.map((item) => (
                      <option key={item} value={item}>{tr('abnormalStatus.' + item)}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="label-base" htmlFor="abn-completion">{t('abnormal.completionDate')}</label>
                  <input
                    id="abn-completion"
                    type="date"
                    className="input-base"
                    value={completionDate}
                    disabled={!can('abnormality.edit')}
                    onChange={(e) => setCompletionDate(e.target.value)}
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="label-base" htmlFor="abn-verification">{t('abnormal.verification')}</label>
                  <textarea
                    id="abn-verification"
                    rows={2}
                    className="input-base"
                    value={verification}
                    disabled={!can('abnormality.edit')}
                    onChange={(e) => setVerification(e.target.value)}
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="label-base" htmlFor="abn-closed-reason">{t('abnormal.closedReason')}</label>
                  <textarea
                    id="abn-closed-reason"
                    rows={2}
                    className="input-base"
                    value={closedReason}
                    disabled={!can('abnormality.edit')}
                    onChange={(e) => setClosedReason(e.target.value)}
                  />
                </div>
                {nextStatus === 'CLOSED' && (
                  <p className="sm:col-span-2 rounded-lg bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
                    {t('abnormal.closeRequireReason')}
                  </p>
                )}
                <div className="sm:col-span-2 flex justify-end">
                  <button
                    type="button"
                    data-testid="abnormality-status-save"
                    className="btn-primary"
                    disabled={busy || !can('abnormality.edit')}
                    onClick={() => void saveStatus()}
                  >
                    {busy ? t('action.saving') : t('action.save')}
                  </button>
                </div>
              </div>
            </section>

            {/* biện pháp xử lý */}
            <section>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  {t('abnormal.actions')}
                </h3>
                {!DEMO_MODE && can('abnormality.edit') && (
                  <button
                    type="button"
                    className="btn-ghost !py-1 text-xs"
                    onClick={() =>
                      setActionDraft({
                        id: null,
                        actionVi: '',
                        actionZh: '',
                        responsibleUserId: '',
                        plannedDate: '',
                        completedDate: '',
                        resultNote: '',
                        status: 'PLANNED'
                      })
                    }
                  >
                    {t('abnormal.addAction')}
                  </button>
                )}
              </div>
              <div className="space-y-2">
                {detail.actions.map((action) => (
                  <div key={action.id} className="rounded-lg border border-slate-200 p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={
                          'inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ' +
                          (ACTION_STYLE[action.status] ?? 'bg-slate-100 text-slate-700 ring-slate-500/20')
                        }
                      >
                        {tr('actionStatus.' + action.status)}
                      </span>
                      <span className="text-xs text-slate-500">
                        {action.responsibleName ?? '—'} · {formatDate(action.plannedDate) || '—'}
                      </span>
                      {!DEMO_MODE && can('abnormality.edit') && (
                        <span className="ml-auto flex items-center gap-1.5">
                          <button
                            type="button"
                            className="rounded-md px-2 py-1 text-[11px] font-medium text-navy-700 ring-1 ring-inset ring-navy-200 hover:bg-navy-50"
                            onClick={() =>
                              setActionDraft({
                                id: action.id,
                                actionVi: action.actionVi,
                                actionZh: action.actionZh ?? '',
                                responsibleUserId: action.responsibleUserId ? String(action.responsibleUserId) : '',
                                plannedDate: action.plannedDate ?? '',
                                completedDate: action.completedDate ?? '',
                                resultNote: action.resultNote ?? '',
                                status: action.status
                              })
                            }
                          >
                            {t('action.edit')}
                          </button>
                          <button
                            type="button"
                            className="rounded-md px-2 py-1 text-[11px] font-medium text-red-600 ring-1 ring-inset ring-red-200 hover:bg-red-50"
                            onClick={() => setDeleteAction({ abnormalityId: detail.abnormality.id, action })}
                          >
                            {t('action.delete')}
                          </button>
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 text-xs text-navy-900">
                      {language === 'zh' ? action.actionZh ?? action.actionVi : action.actionVi}
                    </p>
                    {action.resultNote && (
                      <p className="mt-1 text-[11px] text-slate-500">
                        <span className="font-medium">{t('abnormal.resultNote')}:</span> {action.resultNote}
                      </p>
                    )}
                  </div>
                ))}
                {detail.actions.length === 0 && (
                  <p className="rounded-lg bg-slate-50 px-3 py-3 text-xs text-slate-500">
                    {t('empty.title')}
                  </p>
                )}
              </div>
            </section>

            {/* tệp đính kèm */}
            <section>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  {t('abnormal.attachments')}
                </h3>
                {!DEMO_MODE && can('abnormality.edit') && (
                  <label className="btn-ghost !py-1 cursor-pointer text-xs">
                    <IconUpload size={14} />
                    {t('abnormal.uploadEvidence')}
                    <input
                      type="file"
                      className="hidden"
                      onChange={(event) => {
                        const file = event.target.files?.[0]
                        if (file) void uploadAttachment(file)
                        event.target.value = ''
                      }}
                    />
                  </label>
                )}
              </div>
              <div className="space-y-1">
                {detail.attachments.map((file) => (
                  <a
                    key={file.id}
                    href={file.downloadUrl}
                    className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs text-navy-700 hover:bg-slate-50"
                  >
                    <IconDownload size={14} />
                    {file.fileName}
                  </a>
                ))}
                {detail.attachments.length === 0 && (
                  <p className="rounded-lg bg-slate-50 px-3 py-3 text-xs text-slate-500">
                    {t('abnormal.noAttachment')}
                  </p>
                )}
              </div>
            </section>

            {/* lịch sử */}
            <section>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                {t('abnormal.history')}
              </h3>
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full">
                  <thead className="table-head">
                    <tr>
                      <th>{t('admin.action')}</th>
                      <th>{t('form.parameter')}</th>
                      <th>{t('admin.oldValue')}</th>
                      <th>{t('admin.newValue')}</th>
                      <th>{t('admin.username')}</th>
                      <th>{t('filter.to')}</th>
                    </tr>
                  </thead>
                  <tbody className="table-body">
                    {detail.history.map((entry, index) => (
                      <tr key={index}>
                        <td className="text-xs">{entry.action}</td>
                        <td className="font-mono text-[11px] text-slate-600">{entry.fieldName ?? '—'}</td>
                        <td className="text-xs text-slate-500">{entry.oldValue ?? '—'}</td>
                        <td className="text-xs text-slate-700">{entry.newValue ?? '—'}</td>
                        <td className="text-xs text-slate-600">{entry.userName ?? '—'}</td>
                        <td className="text-xs text-slate-500">{formatDate(entry.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {detail.history.length === 0 && (
                  <p className="px-3 py-3 text-xs text-slate-500">{t('empty.title')}</p>
                )}
              </div>
            </section>
          </div>
        )}
      </Modal>

      {/* biện pháp: form thêm/sửa */}
      <Modal
        open={actionDraft.id !== null || (actionDraft.actionVi !== '' && detail !== null)}
        title={actionDraft.id === null ? t('abnormal.addAction') : t('abnormal.editAction')}
        size="md"
        onClose={() =>
          setActionDraft({
            id: null,
            actionVi: '',
            actionZh: '',
            responsibleUserId: '',
            plannedDate: '',
            completedDate: '',
            resultNote: '',
            status: 'PLANNED'
          })
        }
        footer={
          <>
            <button
              type="button"
              className="btn-ghost"
              onClick={() =>
                setActionDraft({
                  id: null,
                  actionVi: '',
                  actionZh: '',
                  responsibleUserId: '',
                  plannedDate: '',
                  completedDate: '',
                  resultNote: '',
                  status: 'PLANNED'
                })
              }
            >
              {t('action.cancel')}
            </button>
            <button type="button" data-testid="abnormality-action-save" className="btn-primary" disabled={busy} onClick={() => void saveAction()}>
              {busy ? t('action.saving') : t('action.save')}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="label-base" htmlFor="act-vi">{t('abnormal.actionVi')}</label>
            <textarea id="act-vi" rows={2} className="input-base" value={actionDraft.actionVi}
              onChange={(e) => setActionDraft((d) => ({ ...d, actionVi: e.target.value }))} />
          </div>
          <div>
            <label className="label-base" htmlFor="act-zh">{t('abnormal.actionZh')}</label>
            <textarea id="act-zh" rows={2} className="input-base" value={actionDraft.actionZh}
              onChange={(e) => setActionDraft((d) => ({ ...d, actionZh: e.target.value }))} />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="label-base" htmlFor="act-owner">{t('abnormal.responsible')}</label>
              <select id="act-owner" className="input-base" value={actionDraft.responsibleUserId}
                onChange={(e) => setActionDraft((d) => ({ ...d, responsibleUserId: e.target.value }))}>
                <option value="">—</option>
                {users.map((user) => (
                  <option key={user.id} value={user.id}>{user.fullName}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label-base" htmlFor="act-status">{t('abnormal.status')}</label>
              <select id="act-status" className="input-base" value={actionDraft.status}
                onChange={(e) => setActionDraft((d) => ({ ...d, status: e.target.value as CorrectiveActionStatus }))}>
                {ACTION_STATUSES.map((item) => (
                  <option key={item} value={item}>{tr('actionStatus.' + item)}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label-base" htmlFor="act-planned">{t('abnormal.plannedDate')}</label>
              <input id="act-planned" type="date" className="input-base" value={actionDraft.plannedDate}
                onChange={(e) => setActionDraft((d) => ({ ...d, plannedDate: e.target.value }))} />
            </div>
            <div>
              <label className="label-base" htmlFor="act-completed">{t('abnormal.completionDate')}</label>
              <input id="act-completed" type="date" className="input-base" value={actionDraft.completedDate}
                onChange={(e) => setActionDraft((d) => ({ ...d, completedDate: e.target.value }))} />
            </div>
          </div>
          <div>
            <label className="label-base" htmlFor="act-note">{t('abnormal.resultNote')}</label>
            <textarea id="act-note" rows={2} className="input-base" value={actionDraft.resultNote}
              onChange={(e) => setActionDraft((d) => ({ ...d, resultNote: e.target.value }))} />
          </div>
        </div>
      </Modal>

      {/* phát hiện bất thường */}
      <Modal
        open={detectOpen}
        title={t('abnormal.detect')}
        subtitle={t('abnormal.detectHint')}
        size="xl"
        onClose={() => setDetectOpen(false)}
        footer={
          <button type="button" className="btn-ghost" onClick={() => setDetectOpen(false)}>
            {t('action.close')}
          </button>
        }
      >
        {detectLoading ? (
          <div className="p-10 text-center text-sm text-slate-500">{t('loading')}</div>
        ) : detected.length === 0 ? (
          <EmptyState title={t('abnormal.detectedEmpty')} />
        ) : (
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full">
              <thead className="table-head">
                <tr>
                  <th>{t('abnormal.sample')}</th>
                  <th>{t('filter.equipment')}</th>
                  <th>{t('abnormal.parameter')}</th>
                  <th>{t('result.value')}</th>
                  <th>{t('analysis.limit')}</th>
                  <th>{t('abnormal.severity')}</th>
                  <th>{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="table-body">
                {detected.map((item) => (
                  <tr key={item.key}>
                    <td className="text-xs">
                      <SourceBadge source={item.sourceType} label={L(SOURCE_LABEL[item.sourceType].vi, SOURCE_LABEL[item.sourceType].zh)} />
                      <span className="font-medium text-navy-900">{item.sampleCode}</span>
                      <span className="ml-1 text-[10px] text-slate-400">{formatDate(item.samplingDate)}</span>
                    </td>
                    <td className="text-[11px] text-slate-600">
                      <span className="block font-mono">{item.equipmentCode}</span>
                      {item.sourceType !== 'OIL' && (
                        <span className="block text-[10px] text-slate-400">{language === 'zh' ? item.equipmentNameZh : item.equipmentNameVi}</span>
                      )}
                    </td>
                    <td className="font-mono text-[11px] text-slate-600">{paramLabel(item.parameterCode)}</td>
                    <td className="tabular-nums text-xs">
                      {formatNumber(item.testValue, 4)} {item.unit ?? ''}
                    </td>
                    <td className="tabular-nums text-xs text-slate-500">
                      {item.reference ?? formatNumber(item.limitMin, 4) + ' ~ ' + formatNumber(item.limitMax, 4)}
                    </td>
                    <td className="text-xs">{tr('status.' + item.severity)}</td>
                    <td>
                      {!DEMO_MODE && can('abnormality.edit') && (
                        <button
                          type="button"
                          className="rounded-md px-2 py-1 text-[11px] font-medium text-navy-700 ring-1 ring-inset ring-navy-200 hover:bg-navy-50"
                          disabled={busy}
                          onClick={() => void createFromDetected(item)}
                        >
                          {t('abnormal.createFromDetect')}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Modal>

      {/* tạo phiếu mới */}
      <Modal
        open={createOpen}
        title={t('abnormal.new')}
        size="lg"
        onClose={() => setCreateOpen(false)}
        footer={
          <>
            <button type="button" className="btn-ghost" onClick={() => setCreateOpen(false)}>{t('action.cancel')}</button>
            <button type="button" data-testid="abnormality-create-save" className="btn-primary" disabled={busy} onClick={() => void saveCreate()}>
              {busy ? t('action.saving') : t('action.save')}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="label-base" htmlFor="new-sample">{t('abnormal.chooseSample')}</label>
              <select id="new-sample" className="input-base" value={form.sampleId}
                onChange={(e) => void loadParameters(e.target.value)}>
                <option value="">—</option>
                {sampleOptions.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.sampleCode} · {item.equipmentCode}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label-base" htmlFor="new-parameter">{t('abnormal.parameter')}</label>
              <select id="new-parameter" className="input-base" value={form.parameterCode}
                onChange={(e) => setForm((d) => ({ ...d, parameterCode: e.target.value }))}>
                <option value="">—</option>
                {parameters.map((item) => (
                  <option key={item.parameterCode} value={item.parameterCode}>
                    {language === 'zh' ? item.parameterNameZh : item.parameterNameVi}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label-base" htmlFor="new-value">{t('abnormal.value')}</label>
              <input id="new-value" type="number" step="any" className="input-base" value={form.abnormalValue}
                onChange={(e) => setForm((d) => ({ ...d, abnormalValue: e.target.value }))} />
            </div>
            <div>
              <label className="label-base" htmlFor="new-severity">{t('abnormal.severity')}</label>
              <select id="new-severity" className="input-base" value={form.severity}
                onChange={(e) => setForm((d) => ({ ...d, severity: e.target.value as FormState['severity'] }))}>
                <option value="YELLOW">{t('status.YELLOW')}</option>
                <option value="ORANGE">{t('status.ORANGE')}</option>
                <option value="RED">{t('status.RED')}</option>
              </select>
            </div>
            <div>
              <label className="label-base" htmlFor="new-reference">{t('abnormal.reference')}</label>
              <input id="new-reference" className="input-base" value={form.referenceStandard}
                onChange={(e) => setForm((d) => ({ ...d, referenceStandard: e.target.value }))} />
            </div>
            <div>
              <label className="label-base" htmlFor="new-owner">{t('abnormal.responsible')}</label>
              <select id="new-owner" className="input-base" value={form.responsibleUserId}
                onChange={(e) => setForm((d) => ({ ...d, responsibleUserId: e.target.value }))}>
                <option value="">—</option>
                {users.map((user) => (
                  <option key={user.id} value={user.id}>{user.fullName}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label-base" htmlFor="new-planned">{t('abnormal.plannedDate')}</label>
              <input id="new-planned" type="date" className="input-base" value={form.plannedCompletionDate}
                onChange={(e) => setForm((d) => ({ ...d, plannedCompletionDate: e.target.value }))} />
            </div>
          </div>
          <div>
            <label className="label-base" htmlFor="new-cause">{t('abnormal.possibleCause')}</label>
            <textarea id="new-cause" rows={2} className="input-base" value={form.possibleCause}
              onChange={(e) => setForm((d) => ({ ...d, possibleCause: e.target.value }))} />
          </div>
          <div>
            <label className="label-base" htmlFor="new-inspect">{t('abnormal.recommendedInspection')}</label>
            <textarea id="new-inspect" rows={2} className="input-base" value={form.recommendedInspection}
              onChange={(e) => setForm((d) => ({ ...d, recommendedInspection: e.target.value }))} />
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={t('delete.title')}
        message={t('delete.abnormalityConfirm')}
        confirmLabel={t('action.delete')}
        danger
        busy={busy}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void confirmDelete()}
      />

      <ConfirmDialog
        open={Boolean(deleteAction)}
        title={t('delete.title')}
        message={t('delete.actionConfirm')}
        confirmLabel={t('action.delete')}
        danger
        busy={busy}
        onCancel={() => setDeleteAction(null)}
        onConfirm={() => void removeAction()}
      />
    </div>
  )
}
