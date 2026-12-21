import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { useI18n } from '../i18n'
import { Modal } from './Modal'
import { useToast } from './Toast'

export type BulkDeleteKind = 'oil-results' | 'oil-plan' | 'thermal-readings' | 'thermal-points' | 'vibration'

/**
 * Clears imported data of one kind (optionally by date range and factory or
 * area) so a corrected file can be imported again. Shows the count first.
 */
export function BulkDeleteDialog({
  open,
  kind,
  title,
  what,
  dates = true,
  factories,
  areas,
  onClose,
  onDone
}: {
  open: boolean
  kind: BulkDeleteKind
  title: string
  /** what is deleted, e.g. "mẫu dầu" / "油样" */
  what: { vi: string; zh: string }
  dates?: boolean
  factories?: Array<{ id: number; nameVi: string; nameZh: string }>
  areas?: string[]
  onClose: () => void
  onDone: () => void
}) {
  const { language } = useI18n()
  const L = (vi: string, zh: string) => (language === 'zh' ? zh : vi)
  const { notify } = useToast()
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [factoryId, setFactoryId] = useState('')
  const [area, setArea] = useState('')
  const [count, setCount] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const payload = { from, to, factoryId: factoryId || null, area: area || null }

  useEffect(() => {
    if (!open) return
    setCount(null)
    api<{ count: number }>('/bulk-delete/' + kind, { method: 'POST', body: { ...payload, dryRun: true } })
      .then((r) => setCount(r.count))
      .catch(() => setCount(null))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, kind, from, to, factoryId, area])

  const run = async () => {
    setBusy(true)
    try {
      const r = await api<{ deleted: number }>('/bulk-delete/' + kind, { method: 'POST', body: payload })
      notify('success', L('Đã xoá ' + r.deleted + ' ' + what.vi, '已删除 ' + r.deleted + ' 条' + what.zh))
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
      title={title}
      subtitle={L('Xoá dữ liệu đã nhập để nhập lại file mới', '删除已导入的数据后重新导入')}
      size="sm"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn-ghost" onClick={onClose}>{L('Huỷ', '取消')}</button>
          <button
            type="button"
            className="btn bg-red-600 text-white hover:bg-red-700"
            disabled={busy || !count}
            onClick={() => void run()}
          >
            {busy ? L('Đang xoá…', '删除中…') : L('Xoá ' + (count ?? 0) + ' ' + what.vi, '删除 ' + (count ?? 0) + ' 条' + what.zh)}
          </button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        {dates && (
          <>
            <div>
              <label className="label-base" htmlFor="bd-from">{L('Từ ngày', '开始日期')}</label>
              <input id="bd-from" type="date" className="input-base" value={from} onChange={(e) => setFrom(e.target.value)} />
            </div>
            <div>
              <label className="label-base" htmlFor="bd-to">{L('Đến ngày', '结束日期')}</label>
              <input id="bd-to" type="date" className="input-base" value={to} onChange={(e) => setTo(e.target.value)} />
            </div>
          </>
        )}
        {factories && (
          <div className="col-span-2">
            <label className="label-base" htmlFor="bd-factory">{L('Nhà máy', '工厂')}</label>
            <select id="bd-factory" className="input-base" value={factoryId} onChange={(e) => setFactoryId(e.target.value)}>
              <option value="">{L('Tất cả', '全部')}</option>
              {factories.map((f) => (
                <option key={f.id} value={String(f.id)}>{language === 'zh' ? f.nameZh : f.nameVi}</option>
              ))}
            </select>
          </div>
        )}
        {areas && (
          <div className="col-span-2">
            <label className="label-base" htmlFor="bd-area">{L('Khu vực', '区域')}</label>
            <select id="bd-area" className="input-base" value={area} onChange={(e) => setArea(e.target.value)}>
              <option value="">{L('Tất cả', '全部')}</option>
              {areas.map((a) => (
                <option key={a} value={a}>{a}</option>
              ))}
            </select>
          </div>
        )}
      </div>
      <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-600">
        {count === null
          ? L('Đang đếm…', '统计中…')
          : L('Sẽ xoá ' + count + ' ' + what.vi + '.', '将删除 ' + count + ' 条' + what.zh + '。') +
            (dates ? L(' Để trống ngày là xoá mọi ngày.', ' 日期留空表示全部日期。') : '') +
            L(' Xoá rồi không hoàn tác được.', ' 删除后无法恢复。')}
      </p>
    </Modal>
  )
}
