import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, buildQuery, downloadFile } from '../lib/api'
import type { MetaResponse, TestPlanItem, TestPlanSummary } from '../lib/types'
import { useI18n } from '../i18n'
import { formatDate, formatNumber } from '../lib/format'
import { initialValues, toPayload } from '../lib/form'
import { PageHeader } from '../components/PageHeader'
import { EmptyState } from '../components/EmptyState'
import { Modal } from '../components/Modal'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { EntityForm, type FieldDef } from '../components/EntityForm'
import { ImportDialog } from '../components/ImportDialog'
import { OilYearPlan } from '../components/OilYearPlan'
import { OilPlan } from './OilPlan'
import { ProcessBadge } from '../components/StatusBadge'
import { StatCard } from '../components/StatCard'
import { useToast } from '../components/Toast'
import { IconCalendar, IconDownload, IconSearch, IconUpload, IconWarning } from '../components/Icons'
import { useAuth } from '../lib/auth'
import { DEMO_MODE } from '../lib/demo'

const PLAN_FIELDS: FieldDef[] = [
  { name: 'planCode', labelKey: 'form.planCode', type: 'text' },
  { name: 'periodType', labelKey: 'form.periodType', type: 'select', required: true },
  { name: 'periodStart', labelKey: 'form.periodStart', type: 'date', required: true },
  { name: 'periodEnd', labelKey: 'form.periodEnd', type: 'date', required: true },
  { name: 'samplingDate', labelKey: 'form.samplingDate', type: 'date', required: true },
  { name: 'factoryId', labelKey: 'form.factory', type: 'select', required: true },
  { name: 'departmentId', labelKey: 'form.department', type: 'select', required: true },
  { name: 'equipmentId', labelKey: 'form.equipment', type: 'select', required: true },
  { name: 'oilMasterId', labelKey: 'form.oil', type: 'select', required: true },
  { name: 'samplingPointId', labelKey: 'form.samplingPoint', type: 'select' },
  { name: 'responsibleUserId', labelKey: 'form.responsible', type: 'select' },
  { name: 'plannedTestDate', labelKey: 'form.plannedTestDate', type: 'date', required: true },
  { name: 'actualSamplingDate', labelKey: 'form.actualSamplingDate', type: 'date' },
  { name: 'status', labelKey: 'form.planStatus', type: 'select', required: true },
  { name: 'notes', labelKey: 'form.notes', type: 'textarea', span: 2 }
]

const COPY_FIELDS: FieldDef[] = [
  { name: 'periodStart', labelKey: 'form.periodStart', type: 'date', required: true },
  { name: 'periodEnd', labelKey: 'form.periodEnd', type: 'date', required: true },
  { name: 'samplingDate', labelKey: 'form.samplingDate', type: 'date', required: true },
  { name: 'plannedTestDate', labelKey: 'form.plannedTestDate', type: 'date', required: true }
]

const PLAN_STATUS_OPTIONS = ['PLANNED', 'SAMPLING', 'SUBMITTED', 'TESTING', 'COMPLETED']
const PERIOD_OPTIONS = ['WEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY']

/** Clears a range of plans (those without oil samples) so a new plan file can be imported. */
function BulkDeletePlans({ open, factories, onClose, onDone }: {
  open: boolean
  factories: Array<{ id: number; code: string; nameVi: string; nameZh: string }>
  onClose: () => void
  onDone: () => void
}) {
  const { language } = useI18n()
  const L = (vi: string, zh: string) => (language === 'zh' ? zh : vi)
  const { notify } = useToast()
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [factoryId, setFactoryId] = useState('')
  const [count, setCount] = useState<{ deletable: number; kept: number } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    setCount(null)
    const body = { from, to, factoryId: factoryId || null, dryRun: true }
    api<{ deletable: number; kept: number }>('/test-plans/bulk-delete', { method: 'POST', body })
      .then(setCount)
      .catch(() => setCount(null))
  }, [open, from, to, factoryId])
  const run = async () => {
    setBusy(true)
    try {
      const r = await api<{ deleted: number; kept: number }>('/test-plans/bulk-delete', { method: 'POST', body: { from, to, factoryId: factoryId || null } })
      notify('success', L('Đã xoá ' + r.deleted + ' kế hoạch', '已删除 ' + r.deleted + ' 条计划') + (r.kept ? L(', giữ lại ' + r.kept + ' kế hoạch đã có mẫu', '，保留 ' + r.kept + ' 条已有油样的计划') : ''))
      onDone()
    } catch (e) {
      notify('error', e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      open={open}
      title={L('Xoá kế hoạch hàng loạt', '批量删除计划')}
      subtitle={L('Xoá kế hoạch cũ để nhập lại file kế hoạch mới', '删除旧计划后重新导入新计划')}
      size="sm"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn-ghost" onClick={onClose}>{L('Huỷ', '取消')}</button>
          <button type="button" className="btn bg-red-600 text-white hover:bg-red-700" disabled={busy || !count || count.deletable === 0} onClick={() => void run()}>
            {busy ? L('Đang xoá…', '删除中…') : L('Xoá ' + (count?.deletable ?? 0) + ' kế hoạch', '删除 ' + (count?.deletable ?? 0) + ' 条计划')}
          </button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label-base" htmlFor="bulk-from">{L('Ngày lấy mẫu từ', '取样日期自')}</label>
          <input id="bulk-from" type="date" className="input-base" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div>
          <label className="label-base" htmlFor="bulk-to">{L('Đến ngày', '至')}</label>
          <input id="bulk-to" type="date" className="input-base" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        <div className="col-span-2">
          <label className="label-base" htmlFor="bulk-factory">{L('Nhà máy', '工厂')}</label>
          <select id="bulk-factory" className="input-base" value={factoryId} onChange={(e) => setFactoryId(e.target.value)}>
            <option value="">{L('Tất cả', '全部')}</option>
            {factories.map((f) => (
              <option key={f.id} value={String(f.id)}>{language === 'zh' ? f.nameZh : f.nameVi}</option>
            ))}
          </select>
        </div>
      </div>
      <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-600">
        {count === null
          ? L('Đang đếm…', '统计中…')
          : L('Sẽ xoá ' + count.deletable + ' kế hoạch.', '将删除 ' + count.deletable + ' 条计划。') +
            (count.kept ? L(' Giữ lại ' + count.kept + ' kế hoạch đã có mẫu dầu.', ' 保留 ' + count.kept + ' 条已有油样的计划。') : '') +
            L(' Để trống ngày là xoá mọi ngày. Không hoàn tác được.', ' 日期留空表示全部日期。删除后无法恢复。')}
      </p>
    </Modal>
  )
}

export function TestPlan() {
  const { t, language } = useI18n()
  const { can } = useAuth()
  const { notify } = useToast()

  const [items, setItems] = useState<TestPlanItem[]>([])
  const [summary, setSummary] = useState<TestPlanSummary>({ total: 0, completed: 0, overdue: 0, inProgress: 0 })
  const [loading, setLoading] = useState(true)
  const [meta, setMeta] = useState<MetaResponse | null>(null)

  const [query, setQuery] = useState('')
  const [factoryId, setFactoryId] = useState('')
  const [departmentId, setDepartmentId] = useState('')
  const [periodType, setPeriodType] = useState('')
  const [status, setStatus] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')

  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<TestPlanItem | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)

  const [copyTarget, setCopyTarget] = useState<TestPlanItem | null>(null)
  const [copyValues, setCopyValues] = useState<Record<string, string>>({})
  const [statusTarget, setStatusTarget] = useState<TestPlanItem | null>(null)
  const [statusValue, setStatusValue] = useState('PLANNED')
  const [deleteTarget, setDeleteTarget] = useState<TestPlanItem | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [bulkOpen, setBulkOpen] = useState(false)
  const [view, setView] = useState<'year' | 'list' | 'due'>('year')

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await api<{ items: TestPlanItem[]; summary: TestPlanSummary }>(
        '/test-plans' +
          buildQuery({
            q: query || undefined,
            factoryId: factoryId || undefined,
            departmentId: departmentId || undefined,
            periodType: periodType || undefined,
            status: status || undefined,
            from: from || undefined,
            to: to || undefined
          })
      )
      setItems(data.items)
      setSummary(data.summary)
    } catch {
      setItems([])
      setSummary({ total: 0, completed: 0, overdue: 0, inProgress: 0 })
    } finally {
      setLoading(false)
    }
  }, [query, factoryId, departmentId, periodType, status, from, to])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    api<MetaResponse>('/meta').then(setMeta).catch(() => setMeta(null))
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

  // form cascade: factory -> department -> equipment
  const formDepartments = useMemo(() => {
    const all = meta?.filters.departments ?? []
    if (!values.factoryId) return all
    return all.filter((department) => String(department.factoryId) === values.factoryId)
  }, [meta, values.factoryId])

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

  // the oil of the selected equipment is the only oil allowed by the server
  const oilOptions = useMemo(() => {
    const all = meta?.filters.oilMasters ?? []
    if (!values.equipmentId) return all
    const equipment = all.length ? (meta?.filters.equipment ?? []).find((e) => String(e.id) === values.equipmentId) : null
    if (!equipment || equipment.oilMasterId === null) return all
    return all.filter((oil) => oil.id === equipment.oilMasterId)
  }, [meta, values.equipmentId])

  const planFields = useMemo<FieldDef[]>(
    () =>
      PLAN_FIELDS.map((field) => {
        if (field.name === 'periodType') {
          return {
            ...field,
            options: PERIOD_OPTIONS.map((option) => ({
              value: option,
              label: t(('periodType.' + option) as 'periodType.WEEKLY')
            }))
          }
        }
        if (field.name === 'status') {
          return {
            ...field,
            options: PLAN_STATUS_OPTIONS.map((option) => ({
              value: option,
              label: t(('planStatus.' + option) as 'planStatus.PLANNED')
            }))
          }
        }
        if (field.name === 'factoryId') {
          return {
            ...field,
            options: (meta?.filters.factories ?? []).map((factory) => ({
              value: String(factory.id),
              label: language === 'zh' ? factory.nameZh : factory.nameVi
            }))
          }
        }
        if (field.name === 'departmentId') {
          return {
            ...field,
            options: formDepartments.map((department) => ({
              value: String(department.id),
              label: language === 'zh' ? department.nameZh : department.nameVi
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
        if (field.name === 'oilMasterId') {
          return {
            ...field,
            options: oilOptions.map((oil) => ({
              value: String(oil.id),
              label: oil.code + ' · ' + (language === 'zh' ? oil.nameZh : oil.nameVi)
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
        if (field.name === 'responsibleUserId') {
          return {
            ...field,
            options: (meta?.filters.users ?? []).map((user) => ({
              value: String(user.id),
              label: user.fullName + ' (' + user.username + ')'
            }))
          }
        }
        return field
      }),
    [meta, formDepartments, formEquipments, samplingPoints, oilOptions, language, t]
  )

  const openCreate = () => {
    setEditing(null)
    const today = new Date().toISOString().slice(0, 10)
    setValues(
      initialValues(PLAN_FIELDS, {
        periodType: 'MONTHLY',
        status: 'PLANNED',
        periodStart: today,
        periodEnd: today,
        samplingDate: today,
        plannedTestDate: today
      })
    )
    setErrors({})
    setFormOpen(true)
  }

  const openEdit = (item: TestPlanItem) => {
    setEditing(item)
    setValues(
      initialValues(PLAN_FIELDS, {
        planCode: item.planCode,
        periodType: item.periodType,
        periodStart: item.periodStart,
        periodEnd: item.periodEnd,
        samplingDate: item.samplingDate,
        factoryId: (meta?.filters.factories ?? []).find((f) => f.code === item.factoryCode)?.id ?? null,
        departmentId: (meta?.filters.departments ?? []).find((d) => d.code === item.departmentCode)?.id ?? null,
        equipmentId: (meta?.filters.equipment ?? []).find((e) => e.code === item.equipmentCode)?.id ?? null,
        oilMasterId: (meta?.filters.oilMasters ?? []).find((o) => o.code === item.oilCode)?.id ?? null,
        samplingPointId: (meta?.filters.samplingPoints ?? []).find((p) => p.code === item.pointCode)?.id ?? null,
        responsibleUserId: item.responsibleUserId,
        plannedTestDate: item.plannedTestDate,
        actualSamplingDate: item.actualSamplingDate,
        status: item.status,
        notes: item.notes
      })
    )
    setErrors({})
    setFormOpen(true)
  }

  const savePlan = async () => {
    const nextErrors: Record<string, string> = {}
    if (!values.periodStart) nextErrors.periodStart = t('form.required')
    if (!values.periodEnd) nextErrors.periodEnd = t('form.required')
    if (!values.samplingDate) nextErrors.samplingDate = t('form.required')
    if (!values.factoryId) nextErrors.factoryId = t('form.required')
    if (!values.departmentId) nextErrors.departmentId = t('form.required')
    if (!values.equipmentId) nextErrors.equipmentId = t('form.required')
    if (!values.oilMasterId) nextErrors.oilMasterId = t('form.required')
    if (!values.plannedTestDate) nextErrors.plannedTestDate = t('form.required')
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors)
      return
    }
    setSaving(true)
    try {
      const payload = toPayload(values)
      if (editing) {
        await api('/test-plans/' + editing.id, { method: 'PUT', body: payload })
        notify('success', t('common.saved'))
      } else {
        await api('/test-plans', { method: 'POST', body: payload })
        notify('success', t('common.created'))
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

  const openCopy = (item: TestPlanItem) => {
    setCopyTarget(item)
    setCopyValues(
      initialValues(COPY_FIELDS, {
        periodStart: item.periodStart,
        periodEnd: item.periodEnd,
        samplingDate: item.samplingDate,
        plannedTestDate: item.plannedTestDate
      })
    )
  }

  const runCopy = async () => {
    if (!copyTarget) return
    setSaving(true)
    try {
      await api('/test-plans/' + copyTarget.id + '/copy', { method: 'POST', body: copyValues })
      notify('success', t('common.created'))
      setCopyTarget(null)
      await load()
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const changeStatus = async () => {
    if (!statusTarget) return
    setSaving(true)
    try {
      await api('/test-plans/' + statusTarget.id + '/status', {
        method: 'POST',
        body: { status: statusValue }
      })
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
      await api('/test-plans/' + deleteTarget.id, { method: 'DELETE' })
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
      await downloadFile('/test-plans/export?format=' + format, 'oac-test-plan.' + format)
      notify('success', t('export.done'))
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <div>
      <PageHeader
        title={t('plan.title')}
        subtitle={t('plan.subtitle')}
        actions={
          <>
            <span className="rounded-full bg-navy-50 px-3 py-1.5 text-xs font-semibold text-navy-700">
              {t('common.total')}: {formatNumber(summary.total)}
            </span>
            {!DEMO_MODE && can('plan.import') && (
              <button type="button" className="btn-ghost" onClick={() => setImportOpen(true)}>
                <IconUpload size={16} />
                {t('action.import')}
              </button>
            )}
            {!DEMO_MODE && can('plan.delete') && (
              <button type="button" className="btn-ghost border-red-200 text-red-600 hover:bg-red-50" onClick={() => setBulkOpen(true)}>
                {language === 'zh' ? '批量删除' : 'Xoá kế hoạch'}
              </button>
            )}
            <button type="button" className="btn-ghost" onClick={() => void exportFile('xlsx')}>
              <IconDownload size={16} />
              {t('action.export')}
            </button>
            <button type="button" className="btn-ghost" onClick={() => void exportFile('csv')}>
              {t('action.exportCsv')}
            </button>
            {!DEMO_MODE && can('plan.edit') && (
              <button type="button" className="btn-primary" onClick={openCreate}>
                {t('action.add')}
              </button>
            )}
          </>
        }
      />

      <div className="mb-4 flex flex-wrap gap-2">
        {([['year', language === 'zh' ? '年度取样计划' : 'Lịch lấy mẫu theo năm'], ['list', language === 'zh' ? '计划明细' : 'Danh sách kế hoạch'], ['due', language === 'zh' ? '换油到期' : 'Hạn thay dầu']] as const).map(([k, label]) => (
          <button key={k} type="button" onClick={() => setView(k)}
            className={'rounded-full border px-3 py-1 text-[12.5px] ' + (view === k ? 'border-navy-700 bg-navy-700 text-white' : 'border-slate-200 bg-white text-slate-700 hover:border-navy-300')}>
            {label}
          </button>
        ))}
      </div>

      {view === 'year' && <OilYearPlan />}
      {view === 'due' && <OilPlan embedded />}
      {view === 'list' && (<>
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label={t('common.total')} value={formatNumber(summary.total)} icon={<IconCalendar size={20} />} tone="navy" />
        <StatCard label={t('plan.completed')} value={formatNumber(summary.completed)} icon={<IconCalendar size={20} />} tone="green" />
        <StatCard label={t('plan.inProgress')} value={formatNumber(summary.inProgress)} icon={<IconCalendar size={20} />} tone="yellow" />
        <StatCard label={t('plan.overdue')} value={formatNumber(summary.overdue)} icon={<IconWarning size={20} />} tone="red" />
      </div>

      <div className="card mb-4 p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="lg:col-span-2">
            <label className="label-base" htmlFor="plan-search">{t('action.search')}</label>
            <div className="relative">
              <IconSearch size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input id="plan-search" className="input-base pl-9" placeholder={t('action.search')}
                value={query} onChange={(event) => setQuery(event.target.value)} />
            </div>
          </div>
          <div>
            <label className="label-base" htmlFor="plan-factory">{t('filter.factory')}</label>
            <select id="plan-factory" className="input-base" value={factoryId}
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
            <label className="label-base" htmlFor="plan-department">{t('filter.department')}</label>
            <select id="plan-department" className="input-base" value={departmentId}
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
            <label className="label-base" htmlFor="plan-period">{t('plan.periodType')}</label>
            <select id="plan-period" className="input-base" value={periodType}
              onChange={(event) => setPeriodType(event.target.value)}>
              <option value="">{t('filter.all')}</option>
              {PERIOD_OPTIONS.map((option) => (
                <option key={option} value={option}>{t(('periodType.' + option) as 'periodType.WEEKLY')}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label-base" htmlFor="plan-status">{t('form.planStatus')}</label>
            <select id="plan-status" className="input-base" value={status}
              onChange={(event) => setStatus(event.target.value)}>
              <option value="">{t('filter.all')}</option>
              {PLAN_STATUS_OPTIONS.map((option) => (
                <option key={option} value={option}>{t(('planStatus.' + option) as 'planStatus.PLANNED')}</option>
              ))}
              <option value="OVERDUE">{t('planStatus.OVERDUE')}</option>
            </select>
          </div>
          <div>
            <label className="label-base" htmlFor="plan-from">{t('filter.from')}</label>
            <input id="plan-from" type="date" className="input-base" value={from}
              onChange={(event) => setFrom(event.target.value)} />
          </div>
          <div>
            <label className="label-base" htmlFor="plan-to">{t('filter.to')}</label>
            <input id="plan-to" type="date" className="input-base" value={to}
              onChange={(event) => setTo(event.target.value)} />
          </div>
        </div>
      </div>

      <div className="card overflow-hidden">
        <div className="panel-title">
          <h2>{t('plan.title')}</h2>
          <span className="text-xs text-slate-400">{items.length}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="table-head">
              <tr>
                <th>{t('plan.code')}</th>
                <th>{t('plan.periodType')}</th>
                <th>{t('plan.samplingDate')}</th>
                <th>{t('filter.factory')}</th>
                <th>{t('filter.department')}</th>
                <th>{t('form.equipment')}</th>
                <th>{t('form.oil')}</th>
                <th>{t('plan.plannedTestDate')}</th>
                <th>{t('form.planStatus')}</th>
                <th className="text-right">{t('plan.sampleCount')}</th>
                <th>{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody className="table-body">
              {items.map((item) => (
                <tr key={item.id}>
                  <td className="font-mono text-xs font-semibold text-navy-800">
                    {item.planCode}
                    {item.isDemo && (
                      <span className="ml-2 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">DEMO</span>
                    )}
                  </td>
                  <td className="text-xs">{t(('periodType.' + item.periodType) as 'periodType.WEEKLY')}</td>
                  <td>{formatDate(item.samplingDate)}</td>
                  <td className="text-xs">{language === 'zh' ? item.factoryNameZh : item.factoryNameVi}</td>
                  <td className="text-xs">{language === 'zh' ? item.departmentNameZh : item.departmentNameVi}</td>
                  <td className="text-xs">
                    <span className="font-medium text-navy-900">{item.equipmentCode}</span>
                    <span className="ml-1 text-slate-500">
                      {language === 'zh' ? item.equipmentNameZh : item.equipmentNameVi}
                    </span>
                  </td>
                  <td className="text-xs">{item.oilCode}</td>
                  <td>{formatDate(item.plannedTestDate)}</td>
                  <td><ProcessBadge status={item.effectiveStatus} prefix="planStatus" /></td>
                  <td className="text-right tabular-nums">{item.sampleCount}</td>
                  <td>
                    <div className="flex items-center gap-1.5">
                      {!DEMO_MODE && can('plan.edit') && (
                        <>
                          <button type="button" className="btn-ghost !px-2 !py-1 text-xs" onClick={() => openEdit(item)}>
                            {t('action.edit')}
                          </button>
                          <button type="button" className="btn-ghost !px-2 !py-1 text-xs" onClick={() => openCopy(item)}>
                            {t('plan.copy')}
                          </button>
                          <button
                            type="button"
                            className="btn-ghost !px-2 !py-1 text-xs"
                            onClick={() => {
                              setStatusTarget(item)
                              setStatusValue(item.status === 'OVERDUE' ? item.status : item.status)
                            }}
                          >
                            {t('plan.changeStatus')}
                          </button>
                        </>
                      )}
                      {!DEMO_MODE && can('plan.delete') && (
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

      </>)}

      <Modal
        open={formOpen}
        title={editing ? t('action.edit') : t('action.add')}
        subtitle={t('plan.title')}
        size="lg"
        onClose={() => setFormOpen(false)}
        footer={
          <>
            <button type="button" className="btn-ghost" onClick={() => setFormOpen(false)}>{t('action.cancel')}</button>
            <button type="button" data-testid="plan-save" className="btn-primary" onClick={savePlan} disabled={saving}>
              {saving ? t('action.saving') : t('action.save')}
            </button>
          </>
        }
      >
        <EntityForm
          fields={planFields}
          values={values}
          errors={errors}
          onChange={(name, value) =>
            setValues((current) => {
              const next = { ...current, [name]: value }
              if (name === 'factoryId') {
                next.departmentId = ''
                next.equipmentId = ''
              }
              if (name === 'departmentId') {
                next.equipmentId = ''
              }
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
        open={Boolean(copyTarget)}
        title={t('plan.copyTitle')}
        subtitle={copyTarget ? copyTarget.planCode : ''}
        size="md"
        onClose={() => setCopyTarget(null)}
        footer={
          <>
            <button type="button" className="btn-ghost" onClick={() => setCopyTarget(null)}>{t('action.cancel')}</button>
            <button type="button" data-testid="plan-copy" className="btn-primary" onClick={runCopy} disabled={saving}>
              {saving ? t('action.saving') : t('action.confirm')}
            </button>
          </>
        }
      >
        <p className="mb-4 rounded-lg bg-slate-50 px-3.5 py-3 text-xs leading-relaxed text-slate-500">
          {t('plan.copyHint')}
        </p>
        <EntityForm
          fields={COPY_FIELDS}
          values={copyValues}
          errors={{}}
          onChange={(name, value) => setCopyValues((current) => ({ ...current, [name]: value }))}
        />
      </Modal>

      <Modal
        open={Boolean(statusTarget)}
        title={t('plan.changeStatus')}
        subtitle={statusTarget ? statusTarget.planCode : ''}
        size="sm"
        onClose={() => setStatusTarget(null)}
        footer={
          <>
            <button type="button" className="btn-ghost" onClick={() => setStatusTarget(null)}>{t('action.cancel')}</button>
            <button type="button" data-testid="plan-status" className="btn-primary" onClick={changeStatus} disabled={saving}>
              {saving ? t('action.saving') : t('action.save')}
            </button>
          </>
        }
      >
        <label className="label-base" htmlFor="plan-status-value">{t('form.planStatus')}</label>
        <select id="plan-status-value" className="input-base" value={statusValue}
          onChange={(event) => setStatusValue(event.target.value)}>
          {PLAN_STATUS_OPTIONS.map((option) => (
            <option key={option} value={option}>{t(('planStatus.' + option) as 'planStatus.PLANNED')}</option>
          ))}
        </select>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={t('delete.title')}
        message={t('delete.planConfirm')}
        confirmLabel={t('action.delete')}
        danger
        busy={deleteBusy}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
      />

      <BulkDeletePlans
        open={bulkOpen}
        factories={meta?.filters.factories ?? []}
        onClose={() => setBulkOpen(false)}
        onDone={() => {
          setBulkOpen(false)
          void load()
        }}
      />

      <ImportDialog
        open={importOpen}
        entity="test_plan"
        entityLabel={t('plan.title')}
        onClose={() => setImportOpen(false)}
        onImported={() => void load()}
      />
    </div>
  )
}
