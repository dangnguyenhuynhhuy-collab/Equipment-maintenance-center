import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, buildQuery, downloadFile } from '../lib/api'
import type { EquipmentItem, MetaResponse, OilMasterItem } from '../lib/types'
import { useI18n } from '../i18n'
import { formatDate, formatNumber } from '../lib/format'
import { initialValues, toPayload } from '../lib/form'
import { PageHeader } from '../components/PageHeader'
import { EmptyState } from '../components/EmptyState'
import { Modal } from '../components/Modal'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { EntityForm, type FieldDef } from '../components/EntityForm'
import { ImportDialog } from '../components/ImportDialog'
import { useToast } from '../components/Toast'
import { IconDownload, IconEquipment, IconSearch, IconUpload } from '../components/Icons'
import { DEMO_MODE } from '../lib/demo'

type SamplingPoint = {
  id: number
  code: string
  nameVi: string
  nameZh: string
  location: string | null
  position: string | null
  isActive: boolean
  equipmentCode: string
}

const EQUIPMENT_FIELDS: FieldDef[] = [
  { name: 'code', labelKey: 'form.equipmentCode', type: 'text', required: true },
  { name: 'nameVi', labelKey: 'form.nameVi', type: 'text', required: true },
  { name: 'nameZh', labelKey: 'form.nameZh', type: 'text', required: true },
  { name: 'factoryId', labelKey: 'form.factory', type: 'select', required: true },
  { name: 'departmentId', labelKey: 'form.department', type: 'select', required: true },
  { name: 'lineId', labelKey: 'form.line', type: 'select' },
  { name: 'equipmentType', labelKey: 'form.equipmentType', type: 'text' },
  { name: 'oilMasterId', labelKey: 'form.oil', type: 'select' },
  { name: 'lubricationPoint', labelKey: 'form.lubricationPoint', type: 'text' },
  { name: 'oilCapacityL', labelKey: 'form.capacity', type: 'number', step: '0.1' },
  { name: 'oilChangeDate', labelKey: 'form.oilChangeDate', type: 'date' },
  { name: 'status', labelKey: 'form.status', type: 'text' },
  { name: 'notes', labelKey: 'form.notes', type: 'textarea', span: 2 }
]

const POINT_FIELDS: FieldDef[] = [
  { name: 'code', labelKey: 'form.pointCode', type: 'text', required: true },
  { name: 'nameVi', labelKey: 'form.pointVi', type: 'text', required: true },
  { name: 'nameZh', labelKey: 'form.pointZh', type: 'text', required: true },
  { name: 'location', labelKey: 'form.location', type: 'text' },
  { name: 'position', labelKey: 'form.position', type: 'text' }
]

export function Equipment() {
  const { t, language } = useI18n()
  const { notify } = useToast()
  const [items, setItems] = useState<EquipmentItem[]>([])
  const [total, setTotal] = useState(0)
  const [query, setQuery] = useState('')
  const [factoryId, setFactoryId] = useState('')
  const [loading, setLoading] = useState(true)
  const [meta, setMeta] = useState<MetaResponse | null>(null)
  const [oils, setOils] = useState<OilMasterItem[]>([])

  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<EquipmentItem | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)

  const [pointsOpen, setPointsOpen] = useState(false)
  const [pointsFor, setPointsFor] = useState<EquipmentItem | null>(null)
  const [points, setPoints] = useState<SamplingPoint[]>([])
  const [pointForm, setPointForm] = useState<Record<string, string>>({})
  const [pointEditing, setPointEditing] = useState<SamplingPoint | null>(null)

  const [deleteTarget, setDeleteTarget] = useState<EquipmentItem | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [importOpen, setImportOpen] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await api<{ items: EquipmentItem[]; total: number }>(
        '/master-data/equipment' +
          buildQuery({ q: query || undefined, factoryId: factoryId || undefined, pageSize: 200 })
      )
      setItems(data.items)
      setTotal(data.total)
    } catch {
      setItems([])
      setTotal(0)
    } finally {
      setLoading(false)
    }
  }, [query, factoryId])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    api<MetaResponse>('/meta').then(setMeta).catch(() => setMeta(null))
    api<{ items: OilMasterItem[] }>('/master-data/oil-master?pageSize=200')
      .then((data) => setOils(data.items))
      .catch(() => setOils([]))
  }, [])

  const departments = useMemo(() => {
    if (!meta) return []
    if (!values.factoryId) return meta.filters.departments
    return meta.filters.departments.filter((d) => String(d.factoryId) === values.factoryId)
  }, [meta, values.factoryId])

  const lines = useMemo(() => {
    if (!meta || !values.departmentId) return []
    return (meta as unknown as { filters: { productionLines?: Array<{ id: number; nameVi: string; nameZh: string; departmentId: number }> } })
      .filters.productionLines?.filter((line) => String(line.departmentId) === values.departmentId) ?? []
  }, [meta, values.departmentId])

  const equipmentFields = useMemo<FieldDef[]>(
    () =>
      EQUIPMENT_FIELDS.map((field) => {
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
            options: departments.map((department) => ({
              value: String(department.id),
              label: language === 'zh' ? department.nameZh : department.nameVi
            }))
          }
        }
        if (field.name === 'lineId') {
          return {
            ...field,
            options: lines.map((line) => ({
              value: String(line.id),
              label: language === 'zh' ? line.nameZh : line.nameVi
            }))
          }
        }
        if (field.name === 'oilMasterId') {
          return {
            ...field,
            options: oils.map((oil) => ({
              value: String(oil.id),
              label: oil.code + ' · ' + (language === 'zh' ? oil.nameZh : oil.nameVi)
            }))
          }
        }
        return field
      }),
    [meta, departments, lines, oils, language]
  )

  const openCreate = () => {
    setEditing(null)
    setValues(initialValues(EQUIPMENT_FIELDS, { status: 'ACTIVE' }))
    setErrors({})
    setFormOpen(true)
  }

  const openEdit = (item: EquipmentItem) => {
    setEditing(item)
    setValues(
      initialValues(EQUIPMENT_FIELDS, {
        code: item.code,
        nameVi: item.nameVi,
        nameZh: item.nameZh,
        factoryId: null,
        departmentId: null,
        lineId: null,
        equipmentType: item.equipmentType,
        oilMasterId: null,
        lubricationPoint: item.lubricationPoint,
        oilCapacityL: item.oilCapacity,
        oilChangeDate: item.oilChangeDate,
        status: item.status
      })
    )
    setErrors({})
    setFormOpen(true)
  }

  const saveEquipment = async () => {
    const nextErrors: Record<string, string> = {}
    if (!values.code?.trim()) nextErrors.code = t('form.required')
    if (!values.nameVi?.trim()) nextErrors.nameVi = t('form.required')
    if (!values.nameZh?.trim()) nextErrors.nameZh = t('form.required')
    if (!values.factoryId) nextErrors.factoryId = t('form.required')
    if (!values.departmentId) nextErrors.departmentId = t('form.required')
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors)
      return
    }
    setSaving(true)
    try {
      const payload = toPayload(values, ['oilCapacityL'])
      if (editing) {
        await api('/master-data/equipment/' + editing.id, { method: 'PUT', body: payload })
        notify('success', t('common.saved'))
      } else {
        await api('/master-data/equipment', { method: 'POST', body: payload })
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

  const confirmDelete = async () => {
    if (!deleteTarget) return
    setDeleteBusy(true)
    try {
      await api('/master-data/equipment/' + deleteTarget.id, { method: 'DELETE' })
      notify('success', t('delete.done'))
      setDeleteTarget(null)
      await load()
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    } finally {
      setDeleteBusy(false)
    }
  }

  const openPoints = async (item: EquipmentItem) => {
    setPointsFor(item)
    setPointsOpen(true)
    setPointEditing(null)
    setPointForm({})
    await loadPoints()
  }

  const loadPoints = async () => {
    if (!pointsFor) return
    try {
      const data = await api<{ items: SamplingPoint[] }>(
        '/master-data/sampling-points' + buildQuery({ equipmentId: pointsFor.id })
      )
      setPoints(data.items)
    } catch {
      setPoints([])
    }
  }

  const savePoint = async () => {
    if (!pointsFor) return
    if (!pointForm.code?.trim() || !pointForm.nameVi?.trim() || !pointForm.nameZh?.trim()) {
      notify('error', t('form.required'))
      return
    }
    const payload = toPayload({ ...pointForm, equipmentId: pointsFor.id })
    try {
      if (pointEditing) {
        await api('/master-data/sampling-points/' + pointEditing.id, { method: 'PUT', body: payload })
      } else {
        await api('/master-data/sampling-points', { method: 'POST', body: payload })
      }
      notify('success', t('common.saved'))
      setPointEditing(null)
      setPointForm({})
      await loadPoints()
      await load()
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    }
  }

  const removePoint = async (point: SamplingPoint) => {
    try {
      await api('/master-data/sampling-points/' + point.id, { method: 'DELETE' })
      notify('success', t('delete.done'))
      await loadPoints()
      await load()
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    }
  }

  const exportFile = async (format: 'xlsx' | 'csv', path: string, filename: string) => {
    try {
      await downloadFile(path, filename)
      notify('success', t('export.done'))
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    }
  }

  const grouped = useMemo(() => {
    const map = new Map<string, EquipmentItem[]>()
    items.forEach((item) => {
      map.set(item.factoryCode, [...(map.get(item.factoryCode) ?? []), item])
    })
    return Array.from(map.entries())
  }, [items])

  return (
    <div>
      <PageHeader
        title={t('equipment.title')}
        subtitle={t('equipment.subtitle')}
        actions={
          <>
            <span className="rounded-full bg-navy-50 px-3 py-1.5 text-xs font-semibold text-navy-700">
              {t('common.total')}: {formatNumber(total)}
            </span>
            {!DEMO_MODE && (
              <button type="button" className="btn-ghost" onClick={() => setImportOpen(true)}>
                <IconUpload size={16} />
                {t('action.import')}
              </button>
            )}
            <button
              type="button"
              className="btn-ghost"
              onClick={() => exportFile('xlsx', '/master-data/equipment/export?format=xlsx', 'oac-equipment.xlsx')}
            >
              <IconDownload size={16} />
              {t('action.export')}
            </button>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => exportFile('csv', '/master-data/equipment/export?format=csv', 'oac-equipment.csv')}
            >
              {t('action.exportCsv')}
            </button>
            {!DEMO_MODE && (
              <button type="button" className="btn-primary" onClick={openCreate}>
                {t('action.add')}
              </button>
            )}
          </>
        }
      />

      <div className="card mb-4 p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <label className="label-base" htmlFor="eq-search">{t('action.search')}</label>
            <div className="relative">
              <IconSearch size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input id="eq-search" className="input-base pl-9" placeholder={t('action.search')}
                value={query} onChange={(event) => setQuery(event.target.value)} />
            </div>
          </div>
          <div>
            <label className="label-base" htmlFor="eq-factory">{t('filter.factory')}</label>
            <select id="eq-factory" className="input-base" value={factoryId}
              onChange={(event) => setFactoryId(event.target.value)}>
              <option value="">{t('filter.all')}</option>
              {(meta?.filters.factories ?? []).map((factory) => (
                <option key={factory.id} value={factory.id}>
                  {language === 'zh' ? factory.nameZh : factory.nameVi}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {grouped.map(([factoryCode, list]) => (
        <div key={factoryCode} className="card mb-5 overflow-hidden">
          <div className="panel-title">
            <h2>
              {language === 'zh'
                ? meta?.filters.factories.find((f) => f.code === factoryCode)?.nameZh
                : meta?.filters.factories.find((f) => f.code === factoryCode)?.nameVi ?? factoryCode}
            </h2>
            <span className="text-xs text-slate-400">{list.length}</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="table-head">
                <tr>
                  <th>{t('equipment.code')}</th>
                  <th>{t('equipment.name')}</th>
                  <th>{t('equipment.department')}</th>
                  <th>{t('equipment.type')}</th>
                  <th>{t('equipment.oil')}</th>
                  <th className="text-right">{t('equipment.capacity')}</th>
                  <th>{t('equipment.lastSampling')}</th>
                  <th>{t('equipment.nextSampling')}</th>
                  <th className="text-right">{t('equipment.points')}</th>
                  <th>{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="table-body">
                {list.map((item) => (
                  <tr key={item.id}>
                    <td className="font-mono text-xs font-semibold text-navy-800">{item.code}</td>
                    <td>
                      <span className="font-medium text-navy-900">{language === 'zh' ? item.nameZh : item.nameVi}</span>
                      {item.isDemo && (
                        <span className="ml-2 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">DEMO</span>
                      )}
                    </td>
                    <td>{language === 'zh' ? item.departmentNameZh : item.departmentNameVi}</td>
                    <td>{item.equipmentType ?? '—'}</td>
                    <td><span className="font-medium text-navy-900">{item.oilCode ?? '—'}</span></td>
                    <td className="text-right tabular-nums">{formatNumber(item.oilCapacity, 0)}</td>
                    <td>{formatDate(item.lastSampleDate ?? item.lastSamplingDate)}</td>
                    <td>{formatDate(item.nextSamplingDate)}</td>
                    <td className="text-right tabular-nums">{item.samplingPointCount}</td>
                    <td>
                      <div className="flex items-center gap-1.5">
                        {!DEMO_MODE && (
                          <button type="button" className="btn-ghost !px-2 !py-1 text-xs" onClick={() => openEdit(item)}>
                            {t('action.edit')}
                          </button>
                        )}
                        <button type="button" className="btn-ghost !px-2 !py-1 text-xs" onClick={() => void openPoints(item)}>
                          {t('action.viewPoints')}
                        </button>
                        {!DEMO_MODE && (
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
        </div>
      ))}

      {!loading && items.length === 0 && (
        <div className="card">
          <EmptyState title={t('empty.title')} description={t('empty.master')} hint={t('module.noFakeData')} />
        </div>
      )}
      {loading && <div className="card p-10 text-center text-sm text-slate-500">{t('loading')}</div>}

      <Modal
        open={formOpen}
        title={editing ? t('action.edit') : t('action.add')}
        subtitle={t('equipment.title')}
        size="lg"
        onClose={() => setFormOpen(false)}
        footer={
          <>
            <button type="button" className="btn-ghost" onClick={() => setFormOpen(false)}>{t('action.cancel')}</button>
            <button type="button" data-testid="equipment-save" className="btn-primary" onClick={saveEquipment} disabled={saving}>
              {saving ? t('action.saving') : t('action.save')}
            </button>
          </>
        }
      >
        <EntityForm
          fields={equipmentFields}
          values={values}
          errors={errors}
          onChange={(name, value) =>
            setValues((current) => {
              const next = { ...current, [name]: value }
              if (name === 'factoryId') {
                next.departmentId = ''
                next.lineId = ''
              }
              if (name === 'departmentId') next.lineId = ''
              return next
            })
          }
        />
      </Modal>

      <Modal
        open={pointsOpen}
        title={t('points.title')}
        subtitle={pointsFor ? pointsFor.code + ' · ' + (language === 'zh' ? pointsFor.nameZh : pointsFor.nameVi) : ''}
        size="lg"
        onClose={() => setPointsOpen(false)}
        footer={
          <button type="button" className="btn-ghost" onClick={() => setPointsOpen(false)}>{t('action.close')}</button>
        }
      >
        <div className="space-y-4">
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full">
              <thead className="table-head">
                <tr>
                  <th>{t('form.pointCode')}</th>
                  <th>{t('form.pointVi')}</th>
                  <th>{t('form.location')}</th>
                  <th>{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="table-body">
                {points.map((point) => (
                  <tr key={point.id}>
                    <td className="font-mono text-xs font-semibold text-navy-800">{point.code}</td>
                    <td>{language === 'zh' ? point.nameZh : point.nameVi}</td>
                    <td className="text-xs">{point.location ?? '—'}</td>
                    <td>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          className="btn-ghost !px-2 !py-1 text-xs"
                          onClick={() => {
                            setPointEditing(point)
                            setPointForm({
                              code: point.code,
                              nameVi: point.nameVi,
                              nameZh: point.nameZh,
                              location: point.location ?? '',
                              position: point.position ?? ''
                            })
                          }}
                        >
                          {t('action.edit')}
                        </button>
                        <button
                          type="button"
                          className="btn !px-2 !py-1 text-xs text-red-600 hover:bg-red-50"
                          onClick={() => void removePoint(point)}
                        >
                          {t('action.delete')}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {points.length === 0 && <EmptyState title={t('points.empty')} />}
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
            <div className="mb-3 flex items-center justify-between">
              <h4 className="text-sm font-semibold text-navy-900">
                {pointEditing ? t('action.edit') : t('action.addPoint')}
              </h4>
              {pointEditing && (
                <button type="button" className="btn-ghost !px-2 !py-1 text-xs" onClick={() => { setPointEditing(null); setPointForm({}) }}>
                  {t('action.cancel')}
                </button>
              )}
            </div>
            <EntityForm
              fields={POINT_FIELDS}
              values={pointForm}
              errors={{}}
              onChange={(name, value) => setPointForm((current) => ({ ...current, [name]: value }))}
            />
            <div className="mt-4 flex justify-end">
              <button type="button" data-testid="point-save" className="btn-primary" onClick={savePoint}>
                {t('action.save')}
              </button>
            </div>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={t('delete.title')}
        message={t('delete.equipmentConfirm')}
        confirmLabel={t('action.delete')}
        danger
        busy={deleteBusy}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
      />

      <ImportDialog
        open={importOpen}
        entity="equipment"
        entityLabel={t('equipment.title')}
        onClose={() => setImportOpen(false)}
        onImported={() => void load()}
      />
    </div>
  )
}
