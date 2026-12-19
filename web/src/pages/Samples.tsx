import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, apiUpload, buildQuery, downloadFile } from '../lib/api'
import type { MetaResponse, SampleDetail, SampleItem, SampleSummary, TestPlanItem } from '../lib/types'
import { useI18n } from '../i18n'
import { formatDate, formatNumber } from '../lib/format'
import { initialValues, toPayload } from '../lib/form'
import { PageHeader } from '../components/PageHeader'
import { EmptyState } from '../components/EmptyState'
import { Modal } from '../components/Modal'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { EntityForm, type FieldDef } from '../components/EntityForm'
import { ProcessBadge } from '../components/StatusBadge'
import { StatCard } from '../components/StatCard'
import { useToast } from '../components/Toast'
import { IconDownload, IconFlask, IconSearch, IconUpload } from '../components/Icons'
import { useAuth } from '../lib/auth'
import { DEMO_MODE } from '../lib/demo'

const SAMPLE_FIELDS: FieldDef[] = [
  { name: 'testPlanId', labelKey: 'form.testPlan', type: 'select' },
  { name: 'samplingDate', labelKey: 'form.samplingDate', type: 'date', required: true },
  { name: 'equipmentId', labelKey: 'form.equipment', type: 'select', required: true },
  { name: 'samplingPointId', labelKey: 'form.samplingPoint', type: 'select' },
  { name: 'oilMasterId', labelKey: 'form.oil', type: 'select', required: true },
  { name: 'oilBrand', labelKey: 'form.oilBrand', type: 'text' },
  { name: 'oilType', labelKey: 'form.oilType', type: 'text' },
  { name: 'operatingHours', labelKey: 'form.operatingHours', type: 'number', step: '0.1' },
  { name: 'oilReplacementDate', labelKey: 'form.oilReplacementDate', type: 'date' },
  { name: 'samplingPerson', labelKey: 'form.samplingPerson', type: 'text' },
  { name: 'laboratory', labelKey: 'form.laboratory', type: 'text' },
  { name: 'submissionDate', labelKey: 'form.submissionDate', type: 'date' },
  { name: 'status', labelKey: 'form.sampleStatus', type: 'select', required: true },
  { name: 'notes', labelKey: 'form.notes', type: 'textarea', span: 2 }
]

const SAMPLE_STATUS_OPTIONS = ['REGISTERED', 'SUBMITTED', 'IN_LAB', 'ANALYZED', 'REJECTED']

export function Samples() {
  const { t, language } = useI18n()
  const { can } = useAuth()
  const { notify } = useToast()
  const uploadRef = useRef<HTMLInputElement | null>(null)

  const [items, setItems] = useState<SampleItem[]>([])
  const [summary, setSummary] = useState<SampleSummary>({ total: 0, registered: 0, submitted: 0, inLab: 0, analyzed: 0 })
  const [loading, setLoading] = useState(true)
  const [meta, setMeta] = useState<MetaResponse | null>(null)
  const [plans, setPlans] = useState<TestPlanItem[]>([])

  const [query, setQuery] = useState('')
  const [factoryId, setFactoryId] = useState('')
  const [departmentId, setDepartmentId] = useState('')
  const [equipmentId, setEquipmentId] = useState('')
  const [status, setStatus] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')

  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<SampleItem | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)

  const [detail, setDetail] = useState<SampleDetail | null>(null)
  const [detailOpen, setDetailOpen] = useState(false)
  const [uploading, setUploading] = useState(false)

  const [statusTarget, setStatusTarget] = useState<SampleItem | null>(null)
  const [statusValue, setStatusValue] = useState('REGISTERED')
  const [deleteTarget, setDeleteTarget] = useState<SampleItem | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await api<{ items: SampleItem[]; summary: SampleSummary }>(
        '/samples' +
          buildQuery({
            q: query || undefined,
            factoryId: factoryId || undefined,
            departmentId: departmentId || undefined,
            equipmentId: equipmentId || undefined,
            status: status || undefined,
            from: from || undefined,
            to: to || undefined
          })
      )
      setItems(data.items)
      setSummary(data.summary)
    } catch {
      setItems([])
      setSummary({ total: 0, registered: 0, submitted: 0, inLab: 0, analyzed: 0 })
    } finally {
      setLoading(false)
    }
  }, [query, factoryId, departmentId, equipmentId, status, from, to])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    api<MetaResponse>('/meta').then(setMeta).catch(() => setMeta(null))
    api<{ items: TestPlanItem[] }>('/test-plans')
      .then((data) => setPlans(data.items))
      .catch(() => setPlans([]))
  }, [])

  // filter row
  const departments = useMemo(() => {
    const all = meta?.filters.departments ?? []
    if (!factoryId) return all
    return all.filter((department) => String(department.factoryId) === factoryId)
  }, [meta, factoryId])

  const equipments = useMemo(() => {
    const all = meta?.filters.equipment ?? []
    if (!departmentId) return all
    return all.filter((item) => String(item.departmentId) === departmentId)
  }, [meta, departmentId])

  // form cascade: equipment -> sampling point
  const formEquipments = useMemo(() => {
    const all = meta?.filters.equipment ?? []
    if (!values.departmentId) return all
    return all.filter((item) => String(item.departmentId) === values.departmentId)
  }, [meta, values.departmentId])

  const samplingPoints = useMemo(() => {
    const all = meta?.filters.samplingPoints ?? []
    if (!values.equipmentId) return all
    return all.filter((point) => String(point.equipmentId) === values.equipmentId)
  }, [meta, values.equipmentId])

  // the oil used by the selected equipment
  const oilOptions = useMemo(() => {
    const all = meta?.filters.oilMasters ?? []
    if (!values.equipmentId) return all
    const equipment = (meta?.filters.equipment ?? []).find((e) => String(e.id) === values.equipmentId)
    if (!equipment || equipment.oilMasterId === null) return all
    return all.filter((oil) => oil.id === equipment.oilMasterId)
  }, [meta, values.equipmentId])

  const sampleFields = useMemo<FieldDef[]>(
    () =>
      SAMPLE_FIELDS.map((field) => {
        if (field.name === 'status') {
          return {
            ...field,
            options: SAMPLE_STATUS_OPTIONS.map((option) => ({
              value: option,
              label: t(('sampleStatus.' + option) as 'sampleStatus.REGISTERED')
            }))
          }
        }
        if (field.name === 'testPlanId') {
          return {
            ...field,
            options: plans.map((plan) => ({
              value: String(plan.id),
              label: plan.planCode + ' · ' + formatDate(plan.samplingDate)
            }))
          }
        }
        if (field.name === 'equipmentId') {
          return {
            ...field,
            options: formEquipments.map((item) => ({
              value: String(item.id),
              label: item.code + ' · ' + (language === 'zh' ? item.nameZh : item.nameVi)
            }))
          }
        }
        if (field.name === 'samplingPointId') {
          return {
            ...field,
            options: samplingPoints.map((point) => ({
              value: String(point.id),
              label: point.code + ' · ' + (language === 'zh' ? point.nameZh : point.nameVi)
            }))
          }
        }
        if (field.name === 'oilMasterId') {
          return {
            ...field,
            options: oilOptions.map((oil) => ({
              value: String(oil.id),
              label: oil.code + ' · ' + (language === 'zh' ? oil.nameZh : oil.nameVi)
            }))
          }
        }
        return field
      }),
    [meta, formEquipments, samplingPoints, oilOptions, plans, language, t]
  )

  const openCreate = () => {
    setEditing(null)
    setValues(
      initialValues(SAMPLE_FIELDS, {
        status: 'REGISTERED',
        samplingDate: new Date().toISOString().slice(0, 10)
      })
    )
    setErrors({})
    setFormOpen(true)
  }

  const openEdit = (item: SampleItem) => {
    setEditing(item)
    setValues(
      initialValues(SAMPLE_FIELDS, {
        testPlanId: item.planId,
        samplingDate: item.samplingDate,
        equipmentId: (meta?.filters.equipment ?? []).find((e) => e.code === item.equipmentCode)?.id ?? null,
        samplingPointId: (meta?.filters.samplingPoints ?? []).find((p) => p.code === item.pointCode)?.id ?? null,
        oilMasterId: (meta?.filters.oilMasters ?? []).find((o) => o.code === item.oilCode)?.id ?? null,
        oilBrand: item.oilBrand,
        oilType: item.oilType,
        operatingHours: item.operatingHours,
        oilReplacementDate: null,
        samplingPerson: item.samplingPerson,
        laboratory: item.laboratory,
        submissionDate: item.submissionDate,
        status: item.status,
        notes: item.notes
      })
    )
    setErrors({})
    setFormOpen(true)
  }

  const saveSample = async () => {
    const nextErrors: Record<string, string> = {}
    if (!values.samplingDate) nextErrors.samplingDate = t('form.required')
    if (!values.equipmentId) nextErrors.equipmentId = t('form.required')
    if (!values.oilMasterId) nextErrors.oilMasterId = t('form.required')
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors)
      return
    }
    setSaving(true)
    try {
      const payload = toPayload(values, ['operatingHours'])
      if (editing) {
        await api('/samples/' + editing.id, { method: 'PUT', body: payload })
        notify('success', t('common.saved'))
      } else {
        const created = await api<{ id: number; sampleCode: string }>('/samples', { method: 'POST', body: payload })
        notify('success', t('common.created') + ' · ' + created.sampleCode)
      }
      setFormOpen(false)
      await load()
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
      const payload = (err as { payload?: { issues?: Array<{ path: string; message: string }> } }).payload
      if (payload?.issues) {
        const mapped: Record<string, string> = {}
        payload.issues.forEach((issue) => {
          mapped[issue.path] = issue.message
        })
        setErrors(mapped)
      }
    } finally {
      setSaving(false)
    }
  }

  const openDetail = async (item: SampleItem) => {
    try {
      const data = await api<SampleDetail>('/samples/' + item.id)
      setDetail(data)
      setDetailOpen(true)
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    }
  }

  const uploadFile = async (file: File) => {
    if (!detail) return
    setUploading(true)
    try {
      const form = new FormData()
      form.append('file', file)
      await apiUpload('/samples/' + detail.sample.id + '/attachments', form)
      notify('success', t('common.saved'))
      const data = await api<SampleDetail>('/samples/' + detail.sample.id)
      setDetail(data)
      await load()
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    } finally {
      setUploading(false)
      if (uploadRef.current) uploadRef.current.value = ''
    }
  }

  const changeStatus = async () => {
    if (!statusTarget) return
    setSaving(true)
    try {
      await api('/samples/' + statusTarget.id + '/status', { method: 'POST', body: { status: statusValue } })
      notify('success', t('common.saved'))
      setStatusTarget(null)
      await load()
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const confirmDelete = async () => {
    if (!deleteTarget) return
    setDeleteBusy(true)
    try {
      await api('/samples/' + deleteTarget.id, { method: 'DELETE' })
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
      await downloadFile('/samples/export?format=' + format, 'oac-samples.' + format)
      notify('success', t('export.done'))
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <div>
      <PageHeader
        title={t('sample.title')}
        subtitle={t('sample.subtitle')}
        actions={
          <>
            <span className="rounded-full bg-navy-50 px-3 py-1.5 text-xs font-semibold text-navy-700">
              {t('common.total')}: {formatNumber(summary.total)}
            </span>
            <button type="button" className="btn-ghost" onClick={() => void exportFile('xlsx')}>
              <IconDownload size={16} />
              {t('action.export')}
            </button>
            <button type="button" className="btn-ghost" onClick={() => void exportFile('csv')}>
              {t('action.exportCsv')}
            </button>
            {!DEMO_MODE && can('sample.edit') && (
              <button type="button" className="btn-primary" onClick={openCreate}>
                {t('action.add')}
              </button>
            )}
          </>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard label={t('common.total')} value={formatNumber(summary.total)} icon={<IconFlask size={20} />} tone="navy" />
        <StatCard label={t('sample.registered')} value={formatNumber(summary.registered)} tone="default" />
        <StatCard label={t('sample.submitted')} value={formatNumber(summary.submitted)} tone="yellow" />
        <StatCard label={t('sample.inLab')} value={formatNumber(summary.inLab)} tone="orange" />
        <StatCard label={t('sample.analyzed')} value={formatNumber(summary.analyzed)} tone="green" />
      </div>

      <div className="card mb-4 p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="lg:col-span-2">
            <label className="label-base" htmlFor="sample-search">{t('action.search')}</label>
            <div className="relative">
              <IconSearch size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input id="sample-search" className="input-base pl-9" placeholder={t('action.search')}
                value={query} onChange={(event) => setQuery(event.target.value)} />
            </div>
          </div>
          <div>
            <label className="label-base" htmlFor="sample-factory">{t('filter.factory')}</label>
            <select id="sample-factory" className="input-base" value={factoryId}
              onChange={(event) => {
                setFactoryId(event.target.value)
                setDepartmentId('')
              }}>
              <option value="">{t('filter.all')}</option>
              {(meta?.filters.factories ?? []).map((factory) => (
                <option key={factory.id} value={factory.id}>
                  {language === 'zh' ? factory.nameZh : factory.nameVi}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label-base" htmlFor="sample-department">{t('filter.department')}</label>
            <select id="sample-department" className="input-base" value={departmentId}
              onChange={(event) => setDepartmentId(event.target.value)}>
              <option value="">{t('filter.all')}</option>
              {departments.map((department) => (
                <option key={department.id} value={department.id}>
                  {language === 'zh' ? department.nameZh : department.nameVi}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label-base" htmlFor="sample-equipment">{t('form.equipment')}</label>
            <select id="sample-equipment" className="input-base" value={equipmentId}
              onChange={(event) => setEquipmentId(event.target.value)}>
              <option value="">{t('filter.all')}</option>
              {equipments.map((item) => (
                <option key={item.id} value={item.id}>{item.code}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label-base" htmlFor="sample-status">{t('form.sampleStatus')}</label>
            <select id="sample-status" className="input-base" value={status}
              onChange={(event) => setStatus(event.target.value)}>
              <option value="">{t('filter.all')}</option>
              {SAMPLE_STATUS_OPTIONS.map((option) => (
                <option key={option} value={option}>{t(('sampleStatus.' + option) as 'sampleStatus.REGISTERED')}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label-base" htmlFor="sample-from">{t('filter.from')}</label>
            <input id="sample-from" type="date" className="input-base" value={from}
              onChange={(event) => setFrom(event.target.value)} />
          </div>
          <div>
            <label className="label-base" htmlFor="sample-to">{t('filter.to')}</label>
            <input id="sample-to" type="date" className="input-base" value={to}
              onChange={(event) => setTo(event.target.value)} />
          </div>
        </div>
      </div>

      <div className="card overflow-hidden">
        <div className="panel-title">
          <h2>{t('sample.title')}</h2>
          <span className="text-xs text-slate-400">{items.length}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="table-head">
              <tr>
                <th>{t('sample.code')}</th>
                <th>{t('sample.samplingDate')}</th>
                <th>{t('form.equipment')}</th>
                <th>{t('filter.department')}</th>
                <th>{t('form.oil')}</th>
                <th>{t('sample.plan')}</th>
                <th>{t('sample.laboratory')}</th>
                <th>{t('form.sampleStatus')}</th>
                <th className="text-right">{t('sample.resultCount')}</th>
                <th className="text-right">{t('sample.attachments')}</th>
                <th>{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody className="table-body">
              {items.map((item) => (
                <tr key={item.id}>
                  <td className="font-mono text-xs font-semibold text-navy-800">
                    {item.sampleCode}
                    {item.isDemo && (
                      <span className="ml-2 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">DEMO</span>
                    )}
                  </td>
                  <td>{formatDate(item.samplingDate)}</td>
                  <td className="text-xs">
                    <span className="font-medium text-navy-900">{item.equipmentCode}</span>
                    <span className="ml-1 text-slate-500">
                      {language === 'zh' ? item.equipmentNameZh : item.equipmentNameVi}
                    </span>
                  </td>
                  <td className="text-xs">{language === 'zh' ? item.departmentNameZh : item.departmentNameVi}</td>
                  <td className="text-xs">{item.oilCode}</td>
                  <td className="text-xs">{item.planCode ?? '—'}</td>
                  <td className="text-xs">{item.laboratory ?? '—'}</td>
                  <td><ProcessBadge status={item.status} prefix="sampleStatus" /></td>
                  <td className="text-right tabular-nums">{item.resultCount}</td>
                  <td className="text-right tabular-nums">{item.attachmentCount}</td>
                  <td>
                    <div className="flex items-center gap-1.5">
                      <button type="button" data-testid="sample-detail" className="btn-ghost !px-2 !py-1 text-xs"
                        onClick={() => void openDetail(item)}>
                        {t('sample.detail')}
                      </button>
                      {!DEMO_MODE && can('sample.edit') && (
                        <>
                          <button type="button" className="btn-ghost !px-2 !py-1 text-xs" onClick={() => openEdit(item)}>
                            {t('action.edit')}
                          </button>
                          <button
                            type="button"
                            className="btn-ghost !px-2 !py-1 text-xs"
                            onClick={() => {
                              setStatusTarget(item)
                              setStatusValue(item.status)
                            }}
                          >
                            {t('plan.changeStatus')}
                          </button>
                        </>
                      )}
                      {!DEMO_MODE && can('sample.delete') && (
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

      <Modal
        open={formOpen}
        title={editing ? t('action.edit') : t('action.add')}
        subtitle={editing ? editing.sampleCode : t('sample.title')}
        size="lg"
        onClose={() => setFormOpen(false)}
        footer={
          <>
            <button type="button" className="btn-ghost" onClick={() => setFormOpen(false)}>{t('action.cancel')}</button>
            <button type="button" data-testid="sample-save" className="btn-primary" onClick={saveSample} disabled={saving}>
              {saving ? t('action.saving') : t('action.save')}
            </button>
          </>
        }
      >
        <p className="mb-4 rounded-lg bg-slate-50 px-3.5 py-3 text-xs leading-relaxed text-slate-500">
          {language === 'zh' ? '样品编号按系统规则自动生成，例如 OIL-2026-0001。' : 'Mã mẫu được sinh tự động theo quy tắc hệ thống, ví dụ OIL-2026-0001.'}
        </p>
        <EntityForm
          fields={sampleFields}
          values={values}
          errors={errors}
          onChange={(name, value) =>
            setValues((current) => {
              const next = { ...current, [name]: value }
              if (name === 'equipmentId') {
                next.samplingPointId = ''
                const equipment = (meta?.filters.equipment ?? []).find((e) => String(e.id) === value)
                next.oilMasterId = equipment && equipment.oilMasterId !== null ? String(equipment.oilMasterId) : ''
              }
              return next
            })
          }
        />
      </Modal>

      <Modal
        open={detailOpen}
        title={t('sample.detail')}
        subtitle={detail ? detail.sample.sampleCode : ''}
        size="xl"
        onClose={() => setDetailOpen(false)}
        footer={
          <button type="button" className="btn-ghost" onClick={() => setDetailOpen(false)}>{t('action.close')}</button>
        }
      >
        {detail && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[
                { label: t('sample.samplingDate'), value: formatDate(detail.sample.samplingDate) },
                { label: t('form.equipment'), value: detail.sample.equipmentCode + ' · ' + (language === 'zh' ? detail.sample.equipmentNameZh : detail.sample.equipmentNameVi) },
                { label: t('form.oil'), value: detail.sample.oilCode },
                { label: t('form.sampleStatus'), value: detail.sample.status },
                { label: t('sample.samplingPerson'), value: detail.sample.samplingPerson ?? '—' },
                { label: t('sample.laboratory'), value: detail.sample.laboratory ?? '—' },
                { label: t('sample.submissionDate'), value: formatDate(detail.sample.submissionDate) },
                { label: t('sample.operatingHours'), value: detail.sample.operatingHours === null ? '—' : formatNumber(detail.sample.operatingHours, 1) }
              ].map((row) => (
                <div key={row.label} className="rounded-lg border border-slate-200 px-3 py-2">
                  <p className="text-[11px] uppercase tracking-wide text-slate-500">{row.label}</p>
                  <p className="mt-0.5 truncate text-sm font-medium text-navy-900">{row.value}</p>
                </div>
              ))}
            </div>

            <div>
              <h4 className="mb-2 text-sm font-semibold text-navy-900">
                {t('sample.resultCount')} ({detail.results.length})
              </h4>
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full">
                  <thead className="table-head">
                    <tr>
                      <th>{t('form.parameter')}</th>
                      <th>{t('result.value')}</th>
                      <th>{t('result.unit')}</th>
                      <th>{t('result.limits')}</th>
                      <th>{t('result.testDate')}</th>
                      <th>{t('result.reportNo')}</th>
                    </tr>
                  </thead>
                  <tbody className="table-body">
                    {detail.results.map((row) => (
                      <tr key={row.id}>
                        <td className="text-xs">
                          <span className="font-medium text-navy-900">
                            {language === 'zh' ? row.parameterNameZh : row.parameterNameVi}
                          </span>
                          <span className="ml-1 font-mono text-[10px] text-slate-400">{row.parameterCode}</span>
                        </td>
                        <td className="tabular-nums">{row.testValue === null ? '—' : formatNumber(row.testValue, 4)}</td>
                        <td className="text-xs">{row.unit ?? '—'}</td>
                        <td className="text-xs tabular-nums">
                          {row.standardLowerLimit === null && row.standardUpperLimit === null
                            ? t('result.pendingStandard')
                            : formatNumber(row.standardLowerLimit, 4) + ' ~ ' + formatNumber(row.standardUpperLimit, 4)}
                        </td>
                        <td className="text-xs">{formatDate(row.testDate)}</td>
                        <td className="text-xs">{row.reportNo ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {detail.results.length === 0 && <EmptyState title={t('empty.title')} />}
              </div>
            </div>

            <div>
              <h4 className="mb-2 text-sm font-semibold text-navy-900">
                {t('sample.attachments')} ({detail.attachments.length})
              </h4>
              {!DEMO_MODE && can('sample.edit') && (
                <div className="mb-3">
                  <label className="label-base" htmlFor="sample-upload">{t('sample.upload')}</label>
                  <input
                    id="sample-upload"
                    ref={uploadRef}
                    type="file"
                    className="input-base file:mr-3 file:rounded file:border-0 file:bg-navy-50 file:px-3 file:py-1 file:text-xs file:font-medium file:text-navy-700"
                    onChange={(event) => {
                      const file = event.target.files?.[0]
                      if (file) void uploadFile(file)
                    }}
                  />
                  <p className="mt-1 text-xs text-slate-400">{t('sample.uploadHint')}</p>
                </div>
              )}
              <div className="overflow-hidden rounded-lg border border-slate-200">
                <table className="w-full">
                  <thead className="table-head">
                    <tr>
                      <th>{t('form.remark')}</th>
                      <th>{t('result.unit')}</th>
                      <th className="text-right">{t('common.actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="table-body">
                    {detail.attachments.map((file) => (
                      <tr key={file.id}>
                        <td className="text-xs">{file.fileName}</td>
                        <td className="text-xs">
                          {file.sizeBytes === null ? '—' : formatNumber(file.sizeBytes / 1024, 1) + ' KB'}
                        </td>
                        <td className="text-right">
                          <a className="btn-ghost !px-2 !py-1 text-xs" href={file.downloadUrl}>
                            {t('action.export')}
                          </a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {detail.attachments.length === 0 && <EmptyState title={t('sample.noAttachment')} />}
              </div>
            </div>

            <div>
              <h4 className="mb-2 text-sm font-semibold text-navy-900">{t('sample.history')}</h4>
              <div className="overflow-hidden rounded-lg border border-slate-200">
                <table className="w-full">
                  <thead className="table-head">
                    <tr>
                      <th>{t('admin.action')}</th>
                      <th>{t('admin.entity')}</th>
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
                        <td className="text-xs">{entry.fieldName ?? '—'}</td>
                        <td className="text-xs">{entry.oldValue ?? '—'}</td>
                        <td className="text-xs">{entry.newValue ?? '—'}</td>
                        <td className="text-xs">{entry.userName ?? '—'}</td>
                        <td className="text-xs">{formatDate(entry.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {detail.history.length === 0 && <EmptyState title={t('empty.title')} />}
              </div>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(statusTarget)}
        title={t('plan.changeStatus')}
        subtitle={statusTarget ? statusTarget.sampleCode : ''}
        size="sm"
        onClose={() => setStatusTarget(null)}
        footer={
          <>
            <button type="button" className="btn-ghost" onClick={() => setStatusTarget(null)}>{t('action.cancel')}</button>
            <button type="button" data-testid="sample-status" className="btn-primary" onClick={changeStatus} disabled={saving}>
              {saving ? t('action.saving') : t('action.save')}
            </button>
          </>
        }
      >
        <label className="label-base" htmlFor="sample-status-value">{t('form.sampleStatus')}</label>
        <select id="sample-status-value" className="input-base" value={statusValue}
          onChange={(event) => setStatusValue(event.target.value)}>
          {SAMPLE_STATUS_OPTIONS.map((option) => (
            <option key={option} value={option}>{t(('sampleStatus.' + option) as 'sampleStatus.REGISTERED')}</option>
          ))}
        </select>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={t('delete.title')}
        message={t('delete.sampleConfirm')}
        confirmLabel={t('action.delete')}
        danger
        busy={deleteBusy}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
      />
    </div>
  )
}
