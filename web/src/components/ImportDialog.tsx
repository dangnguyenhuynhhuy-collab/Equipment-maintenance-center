import { useRef, useState } from 'react'
import { Modal } from './Modal'
import { useI18n, type TranslationKey } from '../i18n'
import { apiUpload, downloadFile } from '../lib/api'
import { useToast } from './Toast'
import { IconDownload } from './Icons'

type PreviewRow = {
  rowIndex: number
  status: 'VALID' | 'ERROR' | 'DUPLICATE'
  data: Record<string, unknown>
  errors: Array<{ field: string; message: string }>
}

type PreviewResponse = {
  batchId: string
  fileName: string
  totalRows: number
  validRows: number
  errorRows: number
  duplicateRows: number
  columns: Array<{ header: string; key: string }>
  rows: PreviewRow[]
}

const STATUS_STYLE: Record<string, string> = {
  VALID: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  ERROR: 'bg-red-50 text-red-700 ring-red-600/20',
  DUPLICATE: 'bg-amber-50 text-amber-700 ring-amber-600/25'
}

export function ImportDialog({
  open,
  entity,
  entityLabel,
  onClose,
  onImported
}: {
  open: boolean
  entity: 'oil_master' | 'equipment' | 'test_plan' | 'result'
  entityLabel: string
  onClose: () => void
  onImported: () => void
}) {
  const { t, language } = useI18n()
  const { notify } = useToast()
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<PreviewResponse | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const reset = () => {
    setFile(null)
    setPreview(null)
    setError(null)
    if (inputRef.current) inputRef.current.value = ''
  }

  const handlePreview = async () => {
    if (!file) {
      setError(t('import.noFile'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const form = new FormData()
      form.append('entity', entity)
      form.append('file', file)
      const result = await apiUpload<PreviewResponse>('/master-data/import/preview', form)
      setPreview(result)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleCommit = async () => {
    if (!preview) return
    setBusy(true)
    setError(null)
    try {
      const result = await apiUpload<{ inserted: number; failed: unknown[] }>('/master-data/import/commit', {
        batchId: preview.batchId,
        entity
      })
      notify(
        'success',
        (language === 'zh' ? '已导入 ' : 'Đã nhập ') +
          result.inserted +
          (language === 'zh' ? ' 条记录' : ' bản ghi')
      )
      onImported()
      reset()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      title={t('import.title')}
      subtitle={entityLabel}
      size="xl"
      onClose={() => {
        reset()
        onClose()
      }}
      footer={
        <>
          <button type="button" className="btn-ghost" onClick={onClose}>
            {t('action.cancel')}
          </button>
          {!preview ? (
            <button type="button" data-testid="import-preview" className="btn-primary" onClick={handlePreview} disabled={busy || !file}>
              {busy ? t('action.processing') : t('import.preview')}
            </button>
          ) : (
            <>
              <button type="button" className="btn-ghost" onClick={() => setPreview(null)}>
                {t('action.back')}
              </button>
              <button
                type="button"
                data-testid="import-commit"
                className="btn-primary"
                onClick={handleCommit}
                disabled={busy || preview.validRows === 0}
              >
                {busy ? t('action.processing') : t('import.commit') + ' (' + preview.validRows + ')'}
              </button>
            </>
          )}
        </>
      }
    >
      <div className="space-y-4">
        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">{error}</div>
        )}

        {!preview && (
          <div className="space-y-3">
            <div>
              <label className="label-base" htmlFor="import-file">
                {t('import.selectFile')}
              </label>
              <input
                id="import-file"
                ref={inputRef}
                type="file"
                accept=".xlsx"
                onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                className="input-base file:mr-3 file:rounded file:border-0 file:bg-navy-50 file:px-3 file:py-1 file:text-xs file:font-medium file:text-navy-700"
              />
            </div>
            <div className="rounded-lg bg-slate-50 px-3.5 py-3 text-xs leading-relaxed text-slate-500">
              {t('import.rules')}
            </div>
            <button
              type="button"
              className="btn-ghost w-full"
              onClick={() =>
                void downloadFile(
                  '/master-data/import/template/' + entity,
                  'oac-template-' + entity + '.xlsx'
                ).catch(() => undefined)
              }
            >
              <IconDownload size={16} />
              {t('action.template')}
            </button>
          </div>
        )}

        {preview && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                { label: t('import.total'), value: preview.totalRows, cls: 'text-navy-900' },
                { label: t('import.valid'), value: preview.validRows, cls: 'text-emerald-600' },
                { label: t('import.invalid'), value: preview.errorRows, cls: 'text-red-600' },
                { label: t('import.duplicate'), value: preview.duplicateRows, cls: 'text-amber-600' }
              ].map((item) => (
                <div key={item.label} className="rounded-lg border border-slate-200 px-3 py-2">
                  <p className="text-[11px] uppercase tracking-wide text-slate-500">{item.label}</p>
                  <p className={'text-lg font-semibold ' + item.cls}>{item.value}</p>
                </div>
              ))}
            </div>

            {preview.rows.some((r) => r.errors.length > 0) && (
              <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                <p className="mb-1 font-semibold">{language === 'zh' ? '错误原因' : 'Lý do lỗi'}</p>
                {Object.entries(
                  preview.rows.reduce<Record<string, number>>((acc, r) => {
                    for (const e of r.errors) {
                      const k = e.field + ': ' + e.message
                      acc[k] = (acc[k] ?? 0) + 1
                    }
                    return acc
                  }, {})
                )
                  .sort((a, b) => b[1] - a[1])
                  .slice(0, 8)
                  .map(([msg, n]) => (
                    <p key={msg}>{msg} ({n})</p>
                  ))}
              </div>
            )}
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full">
                <thead className="table-head">
                  <tr>
                    <th>#</th>
                    <th>{t('import.status')}</th>
                    {preview.columns.map((column) => (
                      <th key={column.key}>{column.header}</th>
                    ))}
                    <th>{t('import.errors')}</th>
                  </tr>
                </thead>
                <tbody className="table-body">
                  {preview.rows.map((row) => (
                    <tr key={row.rowIndex}>
                      <td className="text-xs text-slate-400">{row.rowIndex}</td>
                      <td>
                        <span
                          className={
                            'inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ' +
                            STATUS_STYLE[row.status]
                          }
                        >
                          {t(('import.status.' + row.status) as TranslationKey)}
                        </span>
                        {row.errors[0] && (
                          <p className="mt-1 max-w-[220px] whitespace-normal text-[11px] leading-snug text-red-600">
                            {row.errors[0].field}: {row.errors[0].message}
                          </p>
                        )}
                      </td>
                      {preview.columns.map((column) => (
                        <td key={column.key} className="max-w-[180px] truncate text-xs">
                          {row.data[column.key] === null || row.data[column.key] === undefined
                            ? '—'
                            : String(row.data[column.key])}
                        </td>
                      ))}
                      <td className="max-w-[260px] whitespace-normal text-xs text-red-600">
                        {row.errors.map((errorItem, index) => (
                          <p key={index}>
                            {errorItem.field}: {errorItem.message}
                          </p>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}
