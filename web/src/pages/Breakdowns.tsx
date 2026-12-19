import { useEffect, useMemo, useState } from 'react'
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api, buildQuery } from '../lib/api'
import { useI18n } from '../i18n'
import { PageHeader } from '../components/PageHeader'
import { EmptyState } from '../components/EmptyState'
import { Modal } from '../components/Modal'
import { useToast } from '../components/Toast'
import { useAuth } from '../lib/auth'
import { DEMO_MODE } from '../lib/demo'
import { fmt, todayLocal, type BreakdownRow, type EquipmentOption, type KpiResponse } from '../lib/maintenance'

const thisMonth = () => todayLocal().slice(0, 7)
/** ISO timestamp → value of a datetime-local input, in the browser's time zone. */
const toLocalInput = (isoTs: string | null): string => {
  if (!isoTs) return ''
  const d = new Date(isoTs)
  const p = (n: number) => String(n).padStart(2, '0')
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes())
}
const showTs = (isoTs: string | null): string => (isoTs ? toLocalInput(isoTs).replace('T', ' ') : '—')

/** Breakdowns and the monthly MTTR / MTBF / 故障与 MTTR、MTBF. */
export function Breakdowns() {
  const { language } = useI18n()
  const L = (vi: string, zh: string) => (language === 'zh' ? zh : vi)
  const { can } = useAuth()
  const { notify } = useToast()
  const canEdit = !DEMO_MODE && can('maintenance.edit')
  const [month, setMonth] = useState(thisMonth())
  const [items, setItems] = useState<BreakdownRow[] | null>(null)
  const [kpi, setKpi] = useState<KpiResponse | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [form, setForm] = useState<BreakdownRow | 'new' | null>(null)

  useEffect(() => {
    setItems(null)
    api<{ items: BreakdownRow[] }>('/maintenance/breakdowns' + buildQuery({ month })).then((r) => setItems(r.items)).catch((e) => {
      notify('error', e instanceof Error ? e.message : String(e))
      setItems([])
    })
    api<KpiResponse>('/maintenance/kpi' + buildQuery({ month, months: 6 })).then(setKpi).catch(() => setKpi(null))
  }, [month, reloadKey, notify])

  const cur = kpi?.months[kpi.months.length - 1]
  const prev = kpi?.months[kpi.months.length - 2]
  const chart = useMemo(
    () => (kpi?.months ?? []).map((m) => ({ month: m.month.slice(2).replace('-', '/'), breakdowns: m.breakdowns, mttr: m.mttr, mtbf: m.mtbf })),
    [kpi]
  )
  const delta = (a: number | null | undefined, b: number | null | undefined, goodWhenDown: boolean) => {
    if (a === null || a === undefined || b === null || b === undefined) return null
    const d = Math.round((a - b) * 10) / 10
    if (d === 0) return <span className="text-slate-500">{L('không đổi', '持平')}</span>
    const good = goodWhenDown ? d < 0 : d > 0
    return <span className={good ? 'text-emerald-700' : 'text-red-700'}>{(d > 0 ? '+' : '') + d} {L('so với tháng trước', '较上月')}</span>
  }

  const remove = async (b: BreakdownRow) => {
    if (!window.confirm(L('Xóa sự cố ' + b.code + '?', '删除故障记录 ' + b.code + '？'))) return
    try {
      await api('/maintenance/breakdowns/' + b.id, { method: 'DELETE' })
      setReloadKey((k) => k + 1)
    } catch (e) {
      notify('error', e instanceof Error ? e.message : String(e))
    }
  }

  const open = (items ?? []).filter((b) => !b.endedAt).length

  return (
    <div>
      <PageHeader
        title={L('Sự cố & MTTR / MTBF', '故障与 MTTR / MTBF')}
        subtitle={L('Ghi nhận dừng máy do hỏng hóc và theo dõi thời gian sửa trung bình, thời gian chạy giữa hai sự cố', '记录故障停机，跟踪平均修复时间与平均故障间隔')}
        actions={
          <>
            <input type="month" aria-label={L('Tháng', '月份')} className="input-base !w-auto" value={month} max={thisMonth()} onChange={(e) => e.target.value && setMonth(e.target.value)} />
            {canEdit && <button type="button" className="btn-primary" onClick={() => setForm('new')}>+ {L('Ghi sự cố', '记录故障')}</button>}
          </>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="card p-4">
          <p className="text-[11px] uppercase tracking-wide text-slate-500">{L('Số sự cố', '故障次数')}</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-navy-900">{cur?.breakdowns ?? '—'}</p>
          <p className="text-[11.5px]">{delta(cur?.breakdowns, prev?.breakdowns, true)}</p>
        </div>
        <div className="card p-4">
          <p className="text-[11px] uppercase tracking-wide text-slate-500">{L('Giờ sửa chữa', '维修小时')}</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-navy-900">{cur ? fmt(cur.repairHours) + ' h' : '—'}</p>
          <p className="text-[11.5px]">{open > 0 ? <span className="text-amber-700">{open} {L('sự cố chưa xử lý xong', '个故障未处理完')}</span> : delta(cur?.repairHours, prev?.repairHours, true)}</p>
        </div>
        <div className="card p-4">
          <p className="text-[11px] uppercase tracking-wide text-slate-500">MTTR</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-navy-900">{cur?.mttr !== null && cur?.mttr !== undefined ? fmt(cur.mttr) + ' h' : '—'}</p>
          <p className="text-[11.5px]">{delta(cur?.mttr, prev?.mttr, true)}</p>
        </div>
        <div className="card p-4">
          <p className="text-[11px] uppercase tracking-wide text-slate-500">MTBF</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-navy-900">{cur?.mtbf !== null && cur?.mtbf !== undefined ? cur.mtbf.toLocaleString() + ' h' : '—'}</p>
          <p className="text-[11.5px]">{delta(cur?.mtbf, prev?.mtbf, false)}</p>
        </div>
      </div>

      {kpi && (
        <div className="mb-4 grid gap-4 lg:grid-cols-2">
          <div className="card p-4">
            <h3 className="mb-2 text-sm font-semibold text-navy-900">{L('Sự cố và MTTR 6 tháng', '近6个月故障与 MTTR')}</h3>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={chart} margin={{ top: 8, right: 4, left: -16, bottom: 0 }}>
                  <CartesianGrid stroke="#eef2f7" vertical={false} />
                  <XAxis dataKey="month" tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis yAxisId="n" allowDecimals={false} tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis yAxisId="h" orientation="right" tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #e2e8f0' }} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar yAxisId="n" dataKey="breakdowns" name={L('Số sự cố', '故障次数')} fill="#94a3b8" radius={[4, 4, 0, 0]} />
                  <Line yAxisId="h" dataKey="mttr" name="MTTR (h)" stroke="#e11d48" strokeWidth={2} dot={{ r: 3 }} connectNulls />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
          <div className="card p-4">
            <h3 className="mb-2 text-sm font-semibold text-navy-900">{L('MTBF 6 tháng (giờ)', '近6个月 MTBF（小时）')}</h3>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={chart} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="#eef2f7" vertical={false} />
                  <XAxis dataKey="month" tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #e2e8f0' }} />
                  <Line dataKey="mtbf" name="MTBF (h)" stroke="#1d4ed8" strokeWidth={2} dot={{ r: 3 }} connectNulls />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      <section className="card overflow-hidden">
        <h3 className="border-b border-slate-100 bg-slate-50 px-4 py-2 text-sm font-semibold text-navy-900">{L('Sự cố trong tháng', '当月故障')} {month}</h3>
        {items === null ? (
          <p className="p-8 text-center text-sm text-slate-500">{L('Đang tải…', '加载中…')}</p>
        ) : !items.length ? (
          <EmptyState title={L('Không có sự cố trong tháng này', '本月无故障记录')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[12.5px]">
              <thead className="table-head">
                <tr>
                  <th>{L('Mã', '编号')}</th>
                  <th>{L('Thiết bị', '设备')}</th>
                  <th>{L('Bắt đầu', '开始')}</th>
                  <th>{L('Kết thúc', '结束')}</th>
                  <th>{L('Giờ sửa', '维修小时')}</th>
                  <th>{L('Nguyên nhân / xử lý', '原因 / 处理')}</th>
                  {canEdit && <th />}
                </tr>
              </thead>
              <tbody className="table-body">
                {items.map((b) => (
                  <tr key={b.id}>
                    <td className="whitespace-nowrap font-medium text-navy-900">{b.code}</td>
                    <td>
                      <span className="block">{b.equipmentCode}</span>
                      <span className="block text-[10.5px] text-slate-400">{L(b.equipmentVi, b.equipmentZh)}</span>
                    </td>
                    <td className="whitespace-nowrap tabular-nums">{showTs(b.startedAt)}</td>
                    <td className="whitespace-nowrap tabular-nums">{b.endedAt ? showTs(b.endedAt) : <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] text-amber-800">{L('Đang xử lý', '处理中')}</span>}</td>
                    <td className="tabular-nums">{b.repairHours === null ? '—' : fmt(b.repairHours)}</td>
                    <td className="max-w-[320px]">
                      <span className="block">{L(b.causeVi, b.causeZh ?? b.causeVi)}</span>
                      {(b.actionVi || b.actionZh) && <span className="block text-[11px] text-slate-500">→ {L(b.actionVi ?? b.actionZh ?? '', b.actionZh ?? b.actionVi ?? '')}</span>}
                    </td>
                    {canEdit && (
                      <td className="whitespace-nowrap text-right">
                        <button type="button" className="mr-2 text-[11px] text-navy-700 hover:underline" onClick={() => setForm(b)}>{L('Sửa', '编辑')}</button>
                        <button type="button" className="text-[11px] text-red-600 hover:underline" onClick={() => void remove(b)}>{L('Xóa', '删除')}</button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {kpi && (
        <div className="mt-4 rounded-lg border border-slate-200 bg-white p-3 text-[11.5px] text-slate-500">
          <p className="mb-1 font-semibold text-slate-600">{L('Cách tính', '计算方法')}</p>
          <ul className="list-disc space-y-0.5 pl-4">
            {kpi.sources.map((x) => <li key={x}>{x}</li>)}
            <li>{L('Số thiết bị đang chạy', '在用设备数')}: {kpi.equipmentCount}</li>
          </ul>
        </div>
      )}

      <BreakdownDialog target={form} onClose={() => setForm(null)} onSaved={() => setReloadKey((k) => k + 1)} />
    </div>
  )
}

function BreakdownDialog({ target, onClose, onSaved }: { target: BreakdownRow | 'new' | null; onClose: () => void; onSaved: () => void }) {
  const { language } = useI18n()
  const L = (vi: string, zh: string) => (language === 'zh' ? zh : vi)
  const { notify } = useToast()
  const [equipment, setEquipment] = useState<EquipmentOption[]>([])
  const [form, setForm] = useState({ equipmentId: '', startedAt: '', endedAt: '', causeVi: '', causeZh: '', actionVi: '', actionZh: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!target) return
    setError(null)
    api<{ items: EquipmentOption[] }>('/maintenance/equipment-options').then((r) => setEquipment(r.items)).catch(() => setEquipment([]))
    if (target === 'new') setForm({ equipmentId: '', startedAt: toLocalInput(new Date().toISOString()), endedAt: '', causeVi: '', causeZh: '', actionVi: '', actionZh: '' })
    else
      setForm({
        equipmentId: String(target.equipmentId), startedAt: toLocalInput(target.startedAt), endedAt: toLocalInput(target.endedAt),
        causeVi: target.causeVi, causeZh: target.causeZh ?? '', actionVi: target.actionVi ?? '', actionZh: target.actionZh ?? ''
      })
  }, [target])

  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }))
  const hours = form.startedAt && form.endedAt ? (new Date(form.endedAt).getTime() - new Date(form.startedAt).getTime()) / 3600000 : null

  const save = async () => {
    if (!target) return
    if (!form.equipmentId || !form.startedAt || !form.causeVi.trim()) {
      setError(L('Chọn thiết bị, thời điểm bắt đầu và nhập nguyên nhân', '请选择设备、开始时间并填写原因'))
      return
    }
    if (hours !== null && hours < 0) {
      setError(L('Thời điểm kết thúc phải sau thời điểm bắt đầu', '结束时间须晚于开始时间'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const body = {
        ...form,
        startedAt: new Date(form.startedAt).toISOString(),
        endedAt: form.endedAt ? new Date(form.endedAt).toISOString() : null
      }
      if (target === 'new') await api('/maintenance/breakdowns', { method: 'POST', body })
      else await api('/maintenance/breakdowns/' + target.id, { method: 'PUT', body })
      notify('success', L('Đã lưu sự cố', '已保存故障记录'))
      onSaved()
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open={target !== null} title={target === 'new' ? L('Ghi sự cố', '记录故障') : L('Sửa sự cố', '编辑故障') + ' ' + (target ? (target as BreakdownRow).code : '')} onClose={onClose}
      footer={
        <>
          <button type="button" className="btn-ghost" onClick={onClose} disabled={busy}>{L('Đóng', '关闭')}</button>
          <button type="button" className="btn-primary" onClick={() => void save()} disabled={busy}>{busy ? L('Đang lưu…', '保存中…') : L('Lưu', '保存')}</button>
        </>
      }>
      <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label className="label-base" htmlFor="bd-eq">{L('Thiết bị', '设备')}</label>
          <select id="bd-eq" className="input-base" value={form.equipmentId} onChange={(e) => set('equipmentId', e.target.value)}>
            <option value="">—</option>
            {equipment.map((e) => <option key={e.id} value={e.id}>{e.code} · {L(e.nameVi, e.nameZh)}</option>)}
          </select>
        </div>
        <div>
          <label className="label-base" htmlFor="bd-start">{L('Bắt đầu dừng máy', '停机开始')}</label>
          <input id="bd-start" type="datetime-local" className="input-base" value={form.startedAt} onChange={(e) => set('startedAt', e.target.value)} />
        </div>
        <div>
          <label className="label-base" htmlFor="bd-end">{L('Chạy lại (để trống nếu đang sửa)', '恢复运行（维修中可留空）')}</label>
          <input id="bd-end" type="datetime-local" className="input-base" value={form.endedAt} onChange={(e) => set('endedAt', e.target.value)} />
        </div>
        {hours !== null && hours >= 0 && <p className="text-xs text-slate-500 sm:col-span-2">{L('Thời gian sửa', '维修时长')}: {fmt(hours)} h</p>}
        <div>
          <label className="label-base" htmlFor="bd-cvi">{L('Nguyên nhân (tiếng Việt)', '原因（越文）')}</label>
          <input id="bd-cvi" className="input-base" maxLength={500} value={form.causeVi} onChange={(e) => set('causeVi', e.target.value)} />
        </div>
        <div>
          <label className="label-base" htmlFor="bd-czh">{L('Nguyên nhân (tiếng Trung)', '原因（中文）')}</label>
          <input id="bd-czh" className="input-base" maxLength={500} value={form.causeZh} onChange={(e) => set('causeZh', e.target.value)} />
        </div>
        <div>
          <label className="label-base" htmlFor="bd-avi">{L('Biện pháp xử lý (tiếng Việt)', '处理措施（越文）')}</label>
          <input id="bd-avi" className="input-base" maxLength={500} value={form.actionVi} onChange={(e) => set('actionVi', e.target.value)} />
        </div>
        <div>
          <label className="label-base" htmlFor="bd-azh">{L('Biện pháp xử lý (tiếng Trung)', '处理措施（中文）')}</label>
          <input id="bd-azh" className="input-base" maxLength={500} value={form.actionZh} onChange={(e) => set('actionZh', e.target.value)} />
        </div>
        {error && <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-700 sm:col-span-2">{error}</div>}
      </div>
    </Modal>
  )
}
