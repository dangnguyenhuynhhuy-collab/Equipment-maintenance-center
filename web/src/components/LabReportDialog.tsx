import { useEffect, useRef, useState } from 'react'
import { Modal } from './Modal'
import { api, apiUpload } from '../lib/api'
import { useI18n } from '../i18n'
import { useToast } from './Toast'

export type LabReportTarget = {
  sampleId: number
  sampleCode: string
  reportNo: string | null
  reportFile: { id: number; fileName: string } | null
}

/** Attach the laboratory report PDF of a sample, or replace / remove it. */
export function LabReportDialog({ target, onClose, onSaved }: { target: LabReportTarget | null; onClose: () => void; onSaved: () => void }) {
  const { language } = useI18n()
  const L = (vi: string, zh: string) => (language === 'zh' ? zh : vi)
  const { notify } = useToast()
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [reportNo, setReportNo] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setFile(null)
    setError(null)
    setReportNo(target?.reportNo ?? '')
    if (inputRef.current) inputRef.current.value = ''
  }, [target])

  const pick = (f: File | null) => {
    setFile(f)
    setError(null)
    // a file named after the report number (e.g. LR-2026-0001.pdf) fills the field
    if (f && !reportNo.trim()) {
      const base = f.name.replace(/\.pdf$/i, '').trim()
      if (/^[A-Za-z0-9-]{6,40}$/.test(base)) setReportNo(base)
    }
  }

  const save = async () => {
    if (!target || !file) {
      setError(L('Chưa chọn file PDF', '未选择 PDF 文件'))
      return
    }
    if (file.size > 20 * 1024 * 1024) {
      setError(L('File lớn hơn 20 MB', '文件大于 20 MB'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const form = new FormData()
      form.append('reportNo', reportNo.trim())
      form.append('file', file)
      await apiUpload('/results/samples/' + target.sampleId + '/report', form)
      notify('success', L('Đã đính kèm phiếu kết quả cho mẫu ', '已为样品附上检测报告 ') + target.sampleCode)
      onSaved()
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    if (!target?.reportFile) return
    if (!window.confirm(L('Xóa file PDF đính kèm của mẫu này?', '删除该样品的 PDF 附件？'))) return
    setBusy(true)
    try {
      await api('/results/reports/' + target.reportFile.id, { method: 'DELETE' })
      notify('success', L('Đã xóa file PDF', '已删除 PDF 文件'))
      onSaved()
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={target !== null}
      title={L('Phiếu kết quả phòng thí nghiệm', '实验室检测报告')}
      subtitle={target ? L('Mẫu ', '样品 ') + target.sampleCode + L(' · dùng chung cho mọi chỉ tiêu của mẫu', ' · 适用于该样品的所有指标') : undefined}
      size="md"
      onClose={onClose}
      footer={
        <>
          {target?.reportFile && (
            <button type="button" className="btn mr-auto text-red-600 hover:bg-red-50" onClick={() => void remove()} disabled={busy}>
              {L('Xóa file PDF', '删除 PDF')}
            </button>
          )}
          <button type="button" className="btn-ghost" onClick={onClose} disabled={busy}>{L('Đóng', '关闭')}</button>
          <button type="button" className="btn-primary" onClick={() => void save()} disabled={busy || !file}>
            {busy ? L('Đang tải lên…', '上传中…') : target?.reportFile ? L('Thay file', '替换文件') : L('Đính kèm', '上传附件')}
          </button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        {target?.reportFile && (
          <p className="rounded-md bg-slate-50 px-3 py-2 text-[13px]">
            {L('File hiện tại', '当前文件')}:{' '}
            <a className="font-medium text-navy-700 underline" href={'/api/results/reports/' + target.reportFile.id} target="_blank" rel="noreferrer">
              {target.reportFile.fileName}
            </a>
          </p>
        )}
        <div>
          <label className="label-base" htmlFor="lr-no">{L('Số phiếu báo cáo (报告编号)', '报告编号')}</label>
          <input id="lr-no" className="input-base" value={reportNo} maxLength={80} onChange={(e) => setReportNo(e.target.value)} placeholder="LR-2026-0001" />
          <p className="mt-1 text-xs text-slate-500">
            {L('Số này được ghi cho tất cả chỉ tiêu của mẫu. Để trống nếu chỉ muốn đính kèm file.', '该编号将写入该样品的所有指标；仅上传文件可留空。')}
          </p>
        </div>
        <div>
          <label className="label-base" htmlFor="lr-file">{L('File PDF phiếu kết quả (tối đa 20 MB)', '报告 PDF 文件（最大 20 MB）')}</label>
          <input
            id="lr-file"
            ref={inputRef}
            type="file"
            accept="application/pdf,.pdf"
            onChange={(e) => pick(e.target.files?.[0] ?? null)}
            className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-navy-50 file:px-3 file:py-1.5 file:text-navy-800"
          />
        </div>
        {error && <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-700">{error}</div>}
      </div>
    </Modal>
  )
}
