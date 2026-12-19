import { useEffect, useState } from 'react'
import { Modal } from './Modal'
import { api, apiUpload } from '../lib/api'
import { useI18n } from '../i18n'
import { useToast } from './Toast'
import type { ThermalLimit } from '../lib/types'

export type ThermalTarget = { pointId: number; label: string; component: string }

const today = () => new Date().toISOString().slice(0, 10)

/** Manual entry of one thermal imaging reading, with the thermal image (JPG / PNG) attached. */
export function ThermalEntryDialog({ target, limit, onClose, onSaved }: {
  target: ThermalTarget | null
  limit: ThermalLimit | null
  onClose: () => void
  onSaved: () => void
}) {
  const { language } = useI18n()
  const L = (vi: string, zh: string) => (language === 'zh' ? zh : vi)
  const { notify } = useToast()
  const [date, setDate] = useState(today())
  const [tempMax, setTempMax] = useState('')
  const [ambient, setAmbient] = useState('')
  const [note, setNote] = useState('')
  const [image, setImage] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setDate(today())
    setTempMax('')
    setAmbient('')
    setNote('')
    setImage(null)
    setError(null)
  }, [target])

  const t = Number(tempMax)
  const level = tempMax.trim() === '' || !limit || Number.isNaN(t) ? null : t >= limit.critC ? 'CRIT' : t >= limit.warnC ? 'WARN' : 'OK'

  const save = async () => {
    if (!target) return
    if (tempMax.trim() === '' || Number.isNaN(t)) {
      setError(L('Nhập nhiệt độ max (°C)', '请输入最高温度 (°C)'))
      return
    }
    if (image && image.size > 10 * 1024 * 1024) {
      setError(L('Ảnh lớn hơn 10 MB', '图片大于 10 MB'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const form = new FormData()
      form.append('measuredDate', date)
      form.append('tempMax', tempMax.trim())
      form.append('tempAmbient', ambient.trim())
      form.append('note', note.trim())
      if (image) form.append('image', image)
      await apiUpload('/condition/points/' + target.pointId + '/thermal', form)
      notify('success', L('Đã lưu kết quả đo nhiệt', '已保存测温结果'))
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
      title={L('Nhập kết quả ảnh nhiệt', '录入热成像结果')}
      subtitle={target?.label}
      size="md"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn-ghost" onClick={onClose} disabled={busy}>{L('Đóng', '关闭')}</button>
          <button type="button" className="btn-primary" onClick={() => void save()} disabled={busy}>
            {busy ? L('Đang lưu…', '保存中…') : L('Lưu', '保存')}
          </button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3 text-sm">
        <div>
          <label className="label-base" htmlFor="th-date">{L('Ngày đo', '测量日期')}</label>
          <input id="th-date" type="date" className="input-base" value={date} max={today()} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div>
          <label className="label-base" htmlFor="th-max">{L('Nhiệt độ max (°C)', '最高温度 (°C)')}</label>
          <input id="th-max" type="number" step="0.1" className="input-base" value={tempMax} onChange={(e) => setTempMax(e.target.value)} />
        </div>
        <div>
          <label className="label-base" htmlFor="th-amb">{L('Nhiệt độ môi trường (°C, nếu có)', '环境温度 (°C，可选)')}</label>
          <input id="th-amb" type="number" step="0.1" className="input-base" value={ambient} onChange={(e) => setAmbient(e.target.value)} />
        </div>
        <div className="flex items-end">
          {level && (
            <p className={'w-full rounded-md px-3 py-2 text-xs font-medium ' + (level === 'CRIT' ? 'bg-red-50 text-red-700' : level === 'WARN' ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-700')}>
              {level === 'CRIT' ? L('≥ ngưỡng nguy hiểm', '≥ 危险值') : level === 'WARN' ? L('≥ ngưỡng cảnh báo', '≥ 警告值') : L('Dưới ngưỡng cảnh báo', '低于警告值')}
              {limit ? ' (' + limit.warnC + ' / ' + limit.critC + ' °C)' : ''}
            </p>
          )}
        </div>
        <div className="col-span-2">
          <label className="label-base" htmlFor="th-note">{L('Ghi chú', '备注')}</label>
          <input id="th-note" className="input-base" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <div className="col-span-2">
          <label className="label-base" htmlFor="th-img">{L('Ảnh nhiệt (JPG / PNG, tối đa 10 MB)', '热成像图片 (JPG / PNG，最大 10 MB)')}</label>
          <input id="th-img" type="file" accept="image/jpeg,image/png" onChange={(e) => setImage(e.target.files?.[0] ?? null)}
            className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-navy-50 file:px-3 file:py-1.5 file:text-navy-800" />
        </div>
        <p className="col-span-2 text-xs text-slate-500">
          {L('Cùng điểm và cùng ngày đo sẽ ghi đè lần nhập trước.', '同一测点同一日期将覆盖之前的录入。')}
        </p>
        {error && <div className="col-span-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-700">{error}</div>}
      </div>
    </Modal>
  )
}

const COMPONENT_NAME: Record<string, { vi: string; zh: string }> = {
  GEARBOX: { vi: 'Hộp số giảm tốc', zh: '减速机' },
  HYDRAULIC: { vi: 'Trạm thủy lực', zh: '液压站' }
}

/** Temperature limits per component; provisional until the department confirms them. */
export function ThermalLimitsDialog({ open, limits, canEdit, onClose, onSaved }: {
  open: boolean
  limits: ThermalLimit[]
  canEdit: boolean
  onClose: () => void
  onSaved: () => void
}) {
  const { language } = useI18n()
  const L = (vi: string, zh: string) => (language === 'zh' ? zh : vi)
  const { notify } = useToast()
  const [rows, setRows] = useState<{ component: string; warnC: string; critC: string; confirmed: boolean }[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setRows(limits.map((l) => ({ component: l.component, warnC: String(l.warnC), critC: String(l.critC), confirmed: l.confirmed })))
    setError(null)
  }, [limits, open])

  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      await api('/condition/thermal/limits', {
        method: 'PUT',
        body: { items: rows.map((r) => ({ component: r.component, warnC: Number(r.warnC), critC: Number(r.critC), confirmed: r.confirmed })) }
      })
      notify('success', L('Đã lưu ngưỡng nhiệt', '已保存温度阈值'))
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
      open={open}
      title={L('Ngưỡng nhiệt độ ảnh nhiệt', '热成像温度阈值')}
      subtitle={L('Áp dụng cho nhiệt độ max tại điểm lấy mẫu dầu', '适用于油品取样点的最高温度')}
      size="md"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn-ghost" onClick={onClose} disabled={busy}>{L('Đóng', '关闭')}</button>
          {canEdit && (
            <button type="button" className="btn-primary" onClick={() => void save()} disabled={busy}>{L('Lưu', '保存')}</button>
          )}
        </>
      }
    >
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-slate-500">
          <tr>
            <th className="py-1">{L('Bộ phận', '部位')}</th>
            <th className="py-1">{L('Cảnh báo ≥ °C', '警告 ≥ °C')}</th>
            <th className="py-1">{L('Nguy hiểm ≥ °C', '危险 ≥ °C')}</th>
            <th className="py-1">{L('Đã xác nhận', '已确认')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.component}>
              <td className="py-1.5 pr-2">{L(COMPONENT_NAME[r.component]?.vi ?? r.component, COMPONENT_NAME[r.component]?.zh ?? r.component)}</td>
              <td className="py-1.5 pr-2">
                <input type="number" className="input-base" disabled={!canEdit} value={r.warnC}
                  onChange={(e) => setRows((list) => list.map((x, j) => (j === i ? { ...x, warnC: e.target.value } : x)))} />
              </td>
              <td className="py-1.5 pr-2">
                <input type="number" className="input-base" disabled={!canEdit} value={r.critC}
                  onChange={(e) => setRows((list) => list.map((x, j) => (j === i ? { ...x, critC: e.target.value } : x)))} />
              </td>
              <td className="py-1.5 text-center">
                <input type="checkbox" disabled={!canEdit} checked={r.confirmed}
                  onChange={(e) => setRows((list) => list.map((x, j) => (j === i ? { ...x, confirmed: e.target.checked } : x)))} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
        {L(
          'Giá trị ban đầu (hộp số 80 / 90 °C, trạm thủy lực 60 / 70 °C) là mức tham khảo tạm, CẦN XÁC NHẬN theo quy định Jinyu. Đánh dấu "Đã xác nhận" sau khi bộ phận duyệt.',
          '初始值（减速机 80 / 90 °C，液压站 60 / 70 °C）为临时参考值，需按锦宇规定确认（待确认）。部门审核后请勾选“已确认”。'
        )}
      </p>
      {error && <div className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
    </Modal>
  )
}
