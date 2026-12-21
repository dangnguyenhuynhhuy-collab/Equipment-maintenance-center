import { useEffect, useMemo, useState } from 'react'
import { api, apiUpload, buildQuery } from '../lib/api'
import { useI18n } from '../i18n'
import { Modal } from './Modal'
import { useToast } from './Toast'
import { LEVEL, levelOf, todayLocal, type ThermalOverview, type ThermalPointRow } from '../lib/maintenance'

type Row = { temp: string; state?: 'saving' | 'saved' | 'error'; error?: string }

/**
 * Weekly entry for one area / 按区域录入测温结果: the points are fixed,
 * the inspector only types the temperature.
 */
export function ThermalBatchEntry({ areas, initialArea, onClose, onSaved }: {
  areas: Array<{ area: string; points: number }>
  initialArea: string
  onClose: () => void
  onSaved: () => void
}) {
  const { language } = useI18n()
  const L = (vi: string, zh: string) => (language === 'zh' ? zh : vi)
  const { notify } = useToast()
  const [area, setArea] = useState(initialArea || areas[0]?.area || '')
  const [date, setDate] = useState(todayLocal())
  const [points, setPoints] = useState<ThermalPointRow[] | null>(null)
  const [machine, setMachine] = useState('')
  const [rows, setRows] = useState<Record<number, Row>>({})
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(0)

  useEffect(() => {
    if (!area) return
    setPoints(null)
    setRows({})
    setMachine('')
    api<ThermalOverview>('/maintenance/thermal/overview' + buildQuery({ area }))
      .then((d) => setPoints(d.points))
      .catch((e) => { notify('error', e instanceof Error ? e.message : String(e)); setPoints([]) })
  }, [area, notify])

  const machines = useMemo(() => [...new Set((points ?? []).map((p) => p.machineCode ?? '—'))].sort(), [points])
  const shown = useMemo(
    () => (points ?? []).filter((p) => !machine || (p.machineCode ?? '—') === machine).sort((a, b) => a.code.localeCompare(b.code)),
    [points, machine]
  )
  const filled = Object.entries(rows).filter(([, r]) => r.state !== 'saved' && r.temp.trim() !== '')
  const set = (id: number, patch: Partial<Row>) => setRows((all) => ({ ...all, [id]: { ...(all[id] ?? { temp: '' }), ...patch } }))

  const save = async () => {
    setBusy(true)
    setDone(0)
    let ok = 0
    let failed = 0
    for (const [key, r] of filled) {
      const id = Number(key)
      set(id, { state: 'saving', error: undefined })
      try {
        const fd = new FormData()
        fd.append('measuredDate', date)
        fd.append('tempMax', r.temp.trim().replace(',', '.'))
        await apiUpload('/maintenance/thermal/points/' + id + '/readings', fd)
        set(id, { state: 'saved' })
        ok++
      } catch (e) {
        set(id, { state: 'error', error: e instanceof Error ? e.message : String(e) })
        failed++
      }
      setDone((n) => n + 1)
    }
    setBusy(false)
    if (ok) onSaved()
    notify(failed ? 'error' : 'success', L('Đã lưu ' + ok + ' điểm' + (failed ? ', ' + failed + ' điểm lỗi' : ''), '已保存 ' + ok + ' 个测点' + (failed ? '，' + failed + ' 个失败' : '')))
  }

  return (
    <Modal open size="xl" title={L('Nhập kết quả đo theo khu vực', '按区域录入测温结果')} subtitle={L('Điểm đo cố định sẵn; chỉ nhập nhiệt độ max rồi lưu một lần', '测点已固定，只需填写最高温度后统一保存')} onClose={onClose}
      footer={<>
        {busy && <span className="mr-auto text-[12px] text-slate-500">{L('Đang lưu', '保存中')} {done}/{filled.length}</span>}
        <button type="button" className="btn-ghost" onClick={onClose} disabled={busy}>{L('Đóng', '关闭')}</button>
        <button type="button" className="btn-primary" disabled={busy || !filled.length || !date} onClick={() => void save()}>{L('Lưu ' + filled.length + ' điểm', '保存 ' + filled.length + ' 个测点')}</button>
      </>}>
      <div className="mb-3 grid gap-3 sm:grid-cols-3">
        <div>
          <label className="label-base" htmlFor="be-area">{L('Khu vực', '区域')}</label>
          <select id="be-area" className="input-base" value={area} disabled={busy} onChange={(e) => setArea(e.target.value)}>
            {areas.map((a) => <option key={a.area} value={a.area}>{a.area} ({a.points})</option>)}
          </select>
        </div>
        <div>
          <label className="label-base" htmlFor="be-machine">{L('Máy', '设备')}</label>
          <select id="be-machine" className="input-base" value={machine} disabled={busy} onChange={(e) => setMachine(e.target.value)}>
            <option value="">{L('Tất cả máy', '全部设备')} ({machines.length})</option>
            {machines.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        </div>
        <div>
          <label className="label-base" htmlFor="be-date">{L('Ngày đo', '测量日期')}</label>
          <input id="be-date" type="date" className="input-base" value={date} max={todayLocal()} disabled={busy} onChange={(e) => setDate(e.target.value)} />
        </div>
      </div>
      {points === null ? (
        <p className="p-6 text-center text-sm text-slate-500">{L('Đang tải…', '加载中…')}</p>
      ) : (
        <div className="max-h-[60vh] overflow-auto rounded-md border border-slate-200">
          <table className="w-full text-[12.5px]">
            <thead className="table-head sticky top-0 z-10"><tr>
              <th>{L('Điểm đo', '测温点')}</th><th className="text-right">{L('Ngưỡng', '阈值')}</th><th>{L('Lần trước', '上次')}</th>
              <th className="w-28">{L('Nhiệt độ max °C', '最高温度 °C')}</th><th className="w-24">{L('Mức', '等级')}</th>
            </tr></thead>
            <tbody className="table-body">
              {shown.map((p) => {
                const r = rows[p.id] ?? { temp: '' }
                const t = r.temp.trim() === '' ? null : Number(r.temp.replace(',', '.'))
                const level = t === null || Number.isNaN(t) ? null : levelOf(t, p.warnC, p.critC)
                return (
                  <tr key={p.id} className={r.state === 'saved' ? 'bg-emerald-50/60' : r.state === 'error' ? 'bg-red-50/60' : ''}>
                    <td className="max-w-[320px]">
                      <span className="font-medium text-navy-900">{p.code}</span> · {L(p.nameVi, p.nameZh)}
                      {r.error && <span className="block text-[11px] text-red-700">{r.error}</span>}
                    </td>
                    <td className="whitespace-nowrap text-right tabular-nums text-slate-500">{p.warnC}/{p.critC}</td>
                    <td className="whitespace-nowrap text-[11.5px] text-slate-500">{p.latest ? p.latest.tempMax + ' °C · ' + p.latest.date : '—'}</td>
                    <td>
                      <input aria-label={L('Nhiệt độ ', '温度 ') + p.code} type="number" step="0.1" inputMode="decimal" className="input-base !py-1"
                        value={r.temp} disabled={busy || r.state === 'saved'} onChange={(e) => set(p.id, { temp: e.target.value, state: undefined })} />
                    </td>
                    <td>{r.state === 'saved' ? <span className="text-[11px] text-emerald-700">{L('Đã lưu', '已保存')}</span> : level ? <span className={'rounded px-1.5 py-0.5 text-[11px] ring-1 ring-inset ' + LEVEL[level].cls}>{L(LEVEL[level].vi, LEVEL[level].zh)}</span> : null}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-2 text-[11.5px] text-slate-500">{L('Điểm để trống sẽ không lưu. Đo lại cùng ngày thì số mới thay số cũ.', '留空的测点不保存；同一天重复测量以新数值为准。')}</p>
    </Modal>
  )
}
