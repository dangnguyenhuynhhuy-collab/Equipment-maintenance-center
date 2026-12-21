import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, apiUpload, buildQuery, downloadFile } from '../lib/api'
import type { OilMasterItem } from '../lib/types'
import { useI18n } from '../i18n'
import { formatNumber } from '../lib/format'
import { initialValues, toPayload } from '../lib/form'
import { PageHeader } from '../components/PageHeader'
import { EmptyState } from '../components/EmptyState'
import { Modal } from '../components/Modal'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { EntityForm, type FieldDef } from '../components/EntityForm'
import { ImportDialog } from '../components/ImportDialog'
import { useToast } from '../components/Toast'
import { IconDownload, IconOil, IconSearch, IconUpload } from '../components/Icons'
import { DEMO_MODE } from '../lib/demo'

type Standard = {
  id: number
  parameterCode: string
  parameterNameVi: string
  parameterNameZh: string
  unit: string | null
  limitType: string
  limitMin: number | null
  limitMax: number | null
  warnMin: number | null
  warnMax: number | null
  critMin: number | null
  critMax: number | null
  testMethod: string | null
  isActive: boolean
}

const OIL_FIELDS: FieldDef[] = [
  { name: 'code', labelKey: 'form.oilCode', type: 'text', required: true },
  { name: 'nameVi', labelKey: 'form.nameVi', type: 'text', required: true },
  { name: 'nameZh', labelKey: 'form.nameZh', type: 'text', required: true },
  { name: 'brand', labelKey: 'form.brand', type: 'text' },
  { name: 'oilType', labelKey: 'form.oilType', type: 'select', required: true },
  { name: 'isoVg', labelKey: 'form.isoVg', type: 'text' },
  { name: 'viscosityGrade', labelKey: 'form.viscosityGrade', type: 'text' },
  { name: 'manufacturer', labelKey: 'form.manufacturer', type: 'text' },
  { name: 'applicableEquipment', labelKey: 'form.applicableEquipment', type: 'text' },
  { name: 'departmentId', labelKey: 'form.department', type: 'select' },
  { name: 'standardViscosity', labelKey: 'form.standardViscosity', type: 'number', step: '0.01' },
  { name: 'referenceTemperature', labelKey: 'form.referenceTemperature', type: 'number', step: '1' },
  { name: 'waterLimit', labelKey: 'form.waterLimit', type: 'number', step: '0.0001' },
  { name: 'nasLimit', labelKey: 'form.nasLimit', type: 'number', step: '1' },
  { name: 'tanLimit', labelKey: 'form.tanLimit', type: 'number', step: '0.01' },
  { name: 'notes', labelKey: 'form.notes', type: 'textarea', span: 2 }
]

const STANDARD_FIELDS: FieldDef[] = [
  { name: 'parameterCode', labelKey: 'form.parameterCode', type: 'text', required: true },
  { name: 'parameterNameVi', labelKey: 'form.parameterVi', type: 'text', required: true },
  { name: 'parameterNameZh', labelKey: 'form.parameterZh', type: 'text', required: true },
  { name: 'unit', labelKey: 'form.unit', type: 'text' },
  { name: 'limitType', labelKey: 'form.limitType', type: 'select' },
  { name: 'limitMin', labelKey: 'form.limitMin', type: 'number', step: '0.0001' },
  { name: 'limitMax', labelKey: 'form.limitMax', type: 'number', step: '0.0001' },
  { name: 'warnMin', labelKey: 'form.warnMin', type: 'number', step: '0.0001' },
  { name: 'warnMax', labelKey: 'form.warnMax', type: 'number', step: '0.0001' },
  { name: 'critMin', labelKey: 'form.critMin', type: 'number', step: '0.0001' },
  { name: 'critMax', labelKey: 'form.critMax', type: 'number', step: '0.0001' },
  { name: 'testMethod', labelKey: 'form.testMethod', type: 'text' },
  { name: 'isActive', labelKey: 'form.active', type: 'select' }
]

const NUMERIC_OIL = ['standardViscosity', 'referenceTemperature', 'waterLimit', 'nasLimit', 'tanLimit']
const NUMERIC_STANDARD = ['limitMin', 'limitMax', 'warnMin', 'warnMax', 'critMin', 'critMax']

export function OilMaster() {
  const { t, language } = useI18n()
  const { notify } = useToast()
  const [items, setItems] = useState<OilMasterItem[]>([])
  const [total, setTotal] = useState(0)
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [departments, setDepartments] = useState<Array<{ id: number; nameVi: string; nameZh: string }>>([])

  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<OilMasterItem | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)

  const [standardsOpen, setStandardsOpen] = useState(false)
  const [standardsFor, setStandardsFor] = useState<OilMasterItem | null>(null)
  const [standards, setStandards] = useState<Standard[]>([])
  const [standardForm, setStandardForm] = useState<Record<string, string>>({})
  const [standardEditing, setStandardEditing] = useState<Standard | null>(null)
  const [standardErrors, setStandardErrors] = useState<Record<string, string>>({})

  const [deleteTarget, setDeleteTarget] = useState<OilMasterItem | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [importOpen, setImportOpen] = useState(false)

  const applyStandardSet = async () => {
    const msg = language === 'zh'
      ? '按部门标准表重新写入 46、220、320 油品的检测标准？这三种油品已修改的限值将被覆盖。'
      : 'Ghi lại tiêu chuẩn kiểm tra của dầu 46, 220, 320 theo bảng tiêu chuẩn của bộ phận? Các giới hạn đã sửa của 3 loại dầu này sẽ bị ghi đè.'
    if (!window.confirm(msg)) return
    try {
      await api('/oil-import/standards/apply', { method: 'POST' })
      notify('success', language === 'zh' ? '已写入 46/220/320 标准' : 'Đã nạp tiêu chuẩn dầu 46, 220, 320')
      await load()
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    }
  }

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await api<{ items: OilMasterItem[]; total: number }>(
        '/master-data/oil-master' + buildQuery({ q: query || undefined, pageSize: 200 })
      )
      setItems(data.items)
      setTotal(data.total)
    } catch {
      setItems([])
      setTotal(0)
    } finally {
      setLoading(false)
    }
  }, [query])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    api<{ filters: { departments: Array<{ id: number; nameVi: string; nameZh: string }> } }>('/meta')
      .then((data) => setDepartments(data.filters.departments))
      .catch(() => setDepartments([]))
  }, [])

  const oilFields = useMemo<FieldDef[]>(
    () =>
      OIL_FIELDS.map((field) => {
        if (field.name === 'oilType') {
          return {
            ...field,
            options: [
              'HYDRAULIC_OIL',
              'GEAR_OIL',
              'COMPRESSOR_OIL',
              'TURBINE_OIL',
              'CIRCULATING_OIL',
              'GREASE',
              'OTHER'
            ].map((code) => ({
              value: code,
              label: t(('oilType.' + code) as 'oilType.HYDRAULIC_OIL')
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
        return field
      }),
    [departments, language, t]
  )

  const standardFields = useMemo<FieldDef[]>(
    () =>
      STANDARD_FIELDS.map((field) => {
        if (field.name === 'limitType') {
          return {
            ...field,
            options: ['RANGE', 'MIN', 'MAX', 'MAX_ALLOWABLE', 'MIN_ALLOWABLE'].map((code) => ({
              value: code,
              label: t(('limitType.' + code) as 'limitType.RANGE')
            }))
          }
        }
        if (field.name === 'isActive') {
          return {
            ...field,
            options: [
              { value: 'true', label: t('admin.active') },
              { value: 'false', label: t('admin.inactive') }
            ]
          }
        }
        return field
      }),
    [t]
  )

  const openCreate = () => {
    setEditing(null)
    setValues(initialValues(OIL_FIELDS, { oilType: 'HYDRAULIC_OIL' }))
    setErrors({})
    setFormOpen(true)
  }

  const openEdit = (item: OilMasterItem) => {
    setEditing(item)
    setValues(
      initialValues(OIL_FIELDS, {
        code: item.code,
        nameVi: item.nameVi,
        nameZh: item.nameZh,
        brand: item.brand,
        oilType: item.oilType,
        isoVg: item.isoVg,
        viscosityGrade: item.viscosityGrade,
        manufacturer: item.manufacturer,
        departmentId: null,
        standardViscosity: item.standardViscosity,
        referenceTemperature: item.referenceTemperature,
        waterLimit: item.waterLimit,
        nasLimit: item.nasLimit,
        tanLimit: item.tanLimit,
        notes: item.notes
      })
    )
    setErrors({})
    setFormOpen(true)
  }

  const saveOil = async () => {
    const nextErrors: Record<string, string> = {}
    if (!values.code?.trim()) nextErrors.code = t('form.required')
    if (!values.nameVi?.trim()) nextErrors.nameVi = t('form.required')
    if (!values.nameZh?.trim()) nextErrors.nameZh = t('form.required')
    if (!values.oilType) nextErrors.oilType = t('form.required')
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors)
      return
    }
    setSaving(true)
    try {
      const payload = toPayload(values, NUMERIC_OIL)
      if (editing) {
        await api('/master-data/oil-master/' + editing.id, { method: 'PUT', body: payload })
        notify('success', t('common.saved'))
      } else {
        await api('/master-data/oil-master', { method: 'POST', body: payload })
        notify('success', t('common.created'))
      }
      setFormOpen(false)
      await load()
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      notify('error', message)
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
      await api('/master-data/oil-master/' + deleteTarget.id, { method: 'DELETE' })
      notify('success', t('delete.done'))
      setDeleteTarget(null)
      await load()
    } catch (err) {
      notify('error', err instanceof Error ? err.message : String(err))
    } finally {
      setDeleteBusy(false)
    }
  }

  const openStandards = async (item: OilMasterItem) => {
    setStandardsFor(item)
    setStandardsOpen(true)
    setStandardEditing(null)
    setStandardErrors({})
    setStandardForm({ limitType: 'RANGE', isActive: 'true' })
    await loadStandards(item.id)
  }

  const loadStandards = async (oilId: number) => {
    try {
      const data = await api<{ items: Standard[] }>('/master-data/oil-master/' + oilId + '/standards')
      setStandards(data.items)
    } catch {
      setStandards([])
    }
  }

  const saveStandard = async () => {
    if (!standardsFor) return
    const nextErrors: Record<string, string> = {}
    if (!standardForm.parameterCode?.trim()) nextErrors.parameterCode = t('form.required')
    if (!standardForm.parameterNameVi?.trim()) nextErrors.parameterNameVi = t('form.required')
    if (!standardForm.parameterNameZh?.trim()) nextErrors.parameterNameZh = t('form.required')
    if (Object.keys(nextErrors).length) {
      setStandardErrors(nextErrors)
      return
    }
    const payload = toPayload(standardForm, NUMERIC_STANDARD, ['isActive'])
    try {
      if (standardEditing) {
        await api('/master-data/oil-master/standards/' + standardEditing.id, { method: 'PUT', body: payload })
      } else {
        await api('/master-data/oil-master/' + standardsFor.id + '/standards', { method: 'POST', body: payload })
      }
      notify('success', t('common.saved'))
      setStandardEditing(null)
      setStandardForm({})
      setStandardErrors({})
      await loadStandards(standardsFor.id)
      await load()
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      notify('error', message)
      const payload = (err as { payload?: { issues?: Array<{ path: string; message: string }> } }).payload
      if (payload?.issues) {
        const mapped: Record<string, string> = {}
        payload.issues.forEach((issue) => {
          mapped[issue.path] = issue.message
        })
        setStandardErrors(mapped)
      }
    }
  }

  const removeStandard = async (standard: Standard) => {
    try {
      await api('/master-data/oil-master/standards/' + standard.id, { method: 'DELETE' })
      notify('success', t('delete.done'))
      if (standardsFor) await loadStandards(standardsFor.id)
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

  return (
    <div>
      <PageHeader
        title={t('oilMaster.title')}
        subtitle={t('oilMaster.subtitle')}
        actions={
          <>
            <span className="rounded-full bg-navy-50 px-3 py-1.5 text-xs font-semibold text-navy-700">
              {t('common.total')}: {formatNumber(total)}
            </span>
            {!DEMO_MODE && (
              <button type="button" className="btn-ghost" onClick={() => void applyStandardSet()}>
                {language === 'zh' ? '写入 46/220/320 标准' : 'Nạp tiêu chuẩn 46/220/320'}
              </button>
            )}
            {!DEMO_MODE && (
              <button type="button" className="btn-ghost" onClick={() => setImportOpen(true)}>
                <IconUpload size={16} />
                {t('action.import')}
              </button>
            )}
            <button
              type="button"
              className="btn-ghost"
              onClick={() => exportFile('xlsx', '/master-data/oil-master/export?format=xlsx', 'oac-oil-master.xlsx')}
            >
              <IconDownload size={16} />
              {t('action.export')}
            </button>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => exportFile('csv', '/master-data/oil-master/export?format=csv', 'oac-oil-master.csv')}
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
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[240px] flex-1">
            <label className="label-base" htmlFor="oil-search">{t('action.search')}</label>
            <div className="relative">
              <IconSearch size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input id="oil-search" className="input-base pl-9" placeholder={t('action.search')}
                value={query} onChange={(event) => setQuery(event.target.value)} />
            </div>
          </div>
          <button
            type="button"
            className="btn-ghost"
            onClick={() => exportFile('xlsx', '/master-data/oil-master/standards/export?format=xlsx', 'oac-standards.xlsx')}
          >
            <IconDownload size={16} />
            {t('export.standards')}
          </button>
        </div>
      </div>

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="table-head">
              <tr>
                <th>{t('oilMaster.code')}</th>
                <th>{t('oilMaster.name')}</th>
                <th>{t('oilMaster.brand')}</th>
                <th>{t('oilMaster.type')}</th>
                <th>{t('oilMaster.isoVg')}</th>
                <th className="text-right">{t('oilMaster.waterLimit')}</th>
                <th className="text-right">{t('oilMaster.nasLimit')}</th>
                <th className="text-right">{t('oilMaster.tanLimit')}</th>
                <th className="text-right">{t('oilMaster.standardCount')}</th>
                <th>{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody className="table-body">
              {items.map((item) => (
                <tr key={item.id}>
                  <td className="font-mono text-xs font-semibold text-navy-800">{item.code}</td>
                  <td>
                    <span className="font-medium text-navy-900">{language === 'zh' ? item.nameZh : item.nameVi}</span>
                    {item.isDemo && (
                      <span className="ml-2 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">DEMO</span>
                    )}
                  </td>
                  <td>{item.brand ?? '—'}</td>
                  <td>{t(('oilType.' + item.oilType) as 'oilType.HYDRAULIC_OIL')}</td>
                  <td>{item.viscosityGrade ?? item.isoVg ?? '—'}</td>
                  <td className="text-right tabular-nums">{formatNumber(item.waterLimit, 3)}</td>
                  <td className="text-right tabular-nums">{formatNumber(item.nasLimit, 0)}</td>
                  <td className="text-right tabular-nums">{formatNumber(item.tanLimit, 2)}</td>
                  <td className="text-right tabular-nums">{item.standardCount}</td>
                  <td>
                    <div className="flex items-center gap-1.5">
                      {!DEMO_MODE && (
                        <button type="button" className="btn-ghost !px-2 !py-1 text-xs" onClick={() => openEdit(item)}>
                          {t('action.edit')}
                        </button>
                      )}
                      <button type="button" className="btn-ghost !px-2 !py-1 text-xs" onClick={() => void openStandards(item)}>
                        {t('action.viewStandards')}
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
        {!loading && items.length === 0 && (
          <EmptyState title={t('empty.title')} description={t('empty.master')} hint={t('module.noFakeData')} />
        )}
        {loading && <div className="p-10 text-center text-sm text-slate-500">{t('loading')}</div>}
      </div>

      {/* ------- oil master form ------- */}
      <Modal
        open={formOpen}
        title={editing ? t('action.edit') : t('action.add')}
        subtitle={t('oilMaster.title')}
        size="lg"
        onClose={() => setFormOpen(false)}
        footer={
          <>
            <button type="button" className="btn-ghost" onClick={() => setFormOpen(false)}>{t('action.cancel')}</button>
            <button type="button" data-testid="oil-save" className="btn-primary" onClick={saveOil} disabled={saving}>
              {saving ? t('action.saving') : t('action.save')}
            </button>
          </>
        }
      >
        <EntityForm
          fields={oilFields}
          values={values}
          errors={errors}
          onChange={(name, value) => setValues((current) => ({ ...current, [name]: value }))}
        />
      </Modal>

      {/* ------- standards ------- */}
      <Modal
        open={standardsOpen}
        title={t('standards.title')}
        subtitle={standardsFor ? standardsFor.code + ' · ' + (language === 'zh' ? standardsFor.nameZh : standardsFor.nameVi) : ''}
        size="xl"
        onClose={() => setStandardsOpen(false)}
        footer={
          <button type="button" className="btn-ghost" onClick={() => setStandardsOpen(false)}>{t('action.close')}</button>
        }
      >
        <div className="space-y-4">
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full">
              <thead className="table-head">
                <tr>
                  <th>{t('form.parameterCode')}</th>
                  <th>{t('form.parameterVi')}</th>
                  <th>{t('form.unit')}</th>
                  <th className="text-right">{t('form.limitMin')}</th>
                  <th className="text-right">{t('form.limitMax')}</th>
                  <th className="text-right">{t('form.warnMin')}</th>
                  <th className="text-right">{t('form.warnMax')}</th>
                  <th className="text-right">{t('form.critMin')}</th>
                  <th className="text-right">{t('form.critMax')}</th>
                  <th>{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="table-body">
                {standards.map((standard) => (
                  <tr key={standard.id}>
                    <td className="font-mono text-xs font-semibold text-navy-800">{standard.parameterCode}</td>
                    <td className="max-w-[220px] truncate">{language === 'zh' ? standard.parameterNameZh : standard.parameterNameVi}</td>
                    <td className="text-xs">{standard.unit ?? '—'}</td>
                    <td className="text-right tabular-nums">{formatNumber(standard.limitMin, 4)}</td>
                    <td className="text-right tabular-nums">{formatNumber(standard.limitMax, 4)}</td>
                    <td className="text-right tabular-nums">{formatNumber(standard.warnMin, 4)}</td>
                    <td className="text-right tabular-nums">{formatNumber(standard.warnMax, 4)}</td>
                    <td className="text-right tabular-nums">{formatNumber(standard.critMin, 4)}</td>
                    <td className="text-right tabular-nums">{formatNumber(standard.critMax, 4)}</td>
                    <td>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          className="btn-ghost !px-2 !py-1 text-xs"
                          onClick={() => {
                            setStandardEditing(standard)
                            setStandardForm({
                              parameterCode: standard.parameterCode,
                              parameterNameVi: standard.parameterNameVi,
                              parameterNameZh: standard.parameterNameZh,
                              unit: standard.unit ?? '',
                              limitType: standard.limitType,
                              limitMin: standard.limitMin === null ? '' : String(standard.limitMin),
                              limitMax: standard.limitMax === null ? '' : String(standard.limitMax),
                              warnMin: standard.warnMin === null ? '' : String(standard.warnMin),
                              warnMax: standard.warnMax === null ? '' : String(standard.warnMax),
                              critMin: standard.critMin === null ? '' : String(standard.critMin),
                              critMax: standard.critMax === null ? '' : String(standard.critMax),
                              testMethod: standard.testMethod ?? '',
                              isActive: standard.isActive ? 'true' : 'false'
                            })
                            setStandardErrors({})
                          }}
                        >
                          {t('action.edit')}
                        </button>
                        <button
                          type="button"
                          className="btn !px-2 !py-1 text-xs text-red-600 hover:bg-red-50"
                          onClick={() => void removeStandard(standard)}
                        >
                          {t('action.delete')}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {standards.length === 0 && <EmptyState title={t('standards.empty')} />}
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
            <div className="mb-3 flex items-center justify-between">
              <h4 className="text-sm font-semibold text-navy-900">
                {standardEditing ? t('action.edit') : t('action.addStandard')}
              </h4>
              {standardEditing && (
                <button type="button" className="btn-ghost !px-2 !py-1 text-xs" onClick={() => { setStandardEditing(null); setStandardForm({}); setStandardErrors({}) }}>
                  {t('action.cancel')}
                </button>
              )}
            </div>
            <p className="mb-3 text-xs text-slate-500">{t('standards.hierarchy')}</p>
            <EntityForm
              fields={standardFields}
              values={standardForm}
              errors={standardErrors}
              onChange={(name, value) => setStandardForm((current) => ({ ...current, [name]: value }))}
            />
            <div className="mt-4 flex justify-end">
              <button type="button" data-testid="standard-save" className="btn-primary" onClick={saveStandard}>
                {t('action.save')}
              </button>
            </div>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={t('delete.title')}
        message={t('delete.oilConfirm')}
        confirmLabel={t('action.delete')}
        danger
        busy={deleteBusy}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
      />

      <ImportDialog
        open={importOpen}
        entity="oil_master"
        entityLabel={t('oilMaster.title')}
        onClose={() => setImportOpen(false)}
        onImported={() => void load()}
      />
    </div>
  )
}
