import { useEffect, useMemo, useState } from 'react'
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api, apiUpload, buildQuery, downloadFile } from '../lib/api'
import { useI18n } from '../i18n'
import { PageHeader } from '../components/PageHeader'
import { EmptyState } from '../components/EmptyState'
import { Modal } from '../components/Modal'
import { useToast } from '../components/Toast'
import { ThermalBatchEntry } from '../components/ThermalBatchEntry'
import { BulkDeleteDialog } from '../components/BulkDeleteDialog'
import { useAuth } from '../lib/auth'
import { DEMO_MODE } from '../lib/demo'
import {
  COMPONENT_LABEL, DEFAULT_LIMITS, LEVEL, LEVEL_RANK, PROCESSES, PROCESS_LABEL, THERMAL_COMPONENTS,
  fmt, levelOf, todayLocal,
  type EquipmentOption, type Level, type ThermalOverview, type ThermalPointRow, type ThermalReadingRow
} from '../lib/maintenance'

function Badge({ level, L }: { level: Level; L: (vi: string, zh: string) => string }) {
  return (
    <span className={'inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-[11.5px] ring-1 ring-inset ' + LEVEL[level].cls}>
      {L(LEVEL[level].vi, LEVEL[level].zh)}
    </span>
  )
}

/** Thermal imaging per production process / 各工序红外热像: temperature readings only, no images. */
export function ProcessThermal() {
  const { language } = useI18n()
  const L = (vi: string, zh: string) => (language === 'zh' ? zh : vi)
  const { can } = useAuth()
  const { notify } = useToast()
  const canEdit = !DEMO_MODE && can('maintenance.edit')
  const [data, setData] = useState<ThermalOverview | null>(null)
  const [loading, setLoading] = useState(true)
  const [reloadKey, setReloadKey] = useState(0)
  const [process, setProcess] = useState('')
  const [levelFilter, setLevelFilter] = useState('')
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<number | null>(null)
  const [readings, setReadings] = useState<ThermalReadingRow[] | null>(null)
  const [clearKind, setClearKind] = useState<'thermal-readings' | 'thermal-points' | null>(null)
  const [entryFor, setEntryFor] = useState<ThermalPointRow | null>(null)
  const [pointForm, setPointForm] = useState<ThermalPointRow | 'new' | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [batchOpen, setBatchOpen] = useState(false)
  const [resultOpen, setResultOpen] = useState(false)
  const [area, setArea] = useState('')

  useEffect(() => {
    setLoading(true)
    api<ThermalOverview>('/maintenance/thermal/overview' + buildQuery({ process: process || undefined, area: area || undefined }))
      .then(setData)
      .catch((e) => {
        notify('error', e instanceof Error ? e.message : String(e))
        setData(null)
      })
      .finally(() => setLoading(false))
  }, [process, area, reloadKey, notify])

  useEffect(() => {
    if (selected === null) {
      setReadings(null)
      return
    }
    setReadings(null)
    api<{ readings: ThermalReadingRow[] }>('/maintenance/thermal/points/' + selected)
      .then((r) => setReadings(r.readings))
      .catch(() => setReadings([]))
  }, [selected, reloadKey])

  const points = useMemo(() => {
    if (!data) return []
    const q = search.trim().toLowerCase()
    return data.points
      .filter((p) => (!levelFilter ? true : levelFilter === 'NONE' ? !p.latest : p.latest?.level === levelFilter))
      .filter((p) => !q || [p.code, p.nameVi, p.nameZh, p.equipmentCode ?? '', p.machineCode ?? ''].some((x) => x.toLowerCase().includes(q)))
      .sort(
        (a, b) =>
          PROCESSES.indexOf(a.process as (typeof PROCESSES)[number]) - PROCESSES.indexOf(b.process as (typeof PROCESSES)[number]) ||
          (LEVEL_RANK[b.latest?.level ?? ''] ?? 0) - (LEVEL_RANK[a.latest?.level ?? ''] ?? 0) ||
          a.code.localeCompare(b.code)
      )
  }, [data, levelFilter, search])

  const current = data?.points.find((p) => p.id === selected) ?? null
  const chart = useMemo(() => (readings ?? []).map((r) => ({ date: r.date, temp: r.tempMax, ambient: r.tempAmbient })), [readings])

  const removeReading = async (id: number) => {
    if (!window.confirm(L('Xóa lần đo này?', '删除该次测量？'))) return
    try {
      await api('/maintenance/thermal/readings/' + id, { method: 'DELETE' })
      notify('success', L('Đã xóa lần đo', '已删除测量记录'))
      setReloadKey((k) => k + 1)
    } catch (e) {
      notify('error', e instanceof Error ? e.message : String(e))
    }
  }
  const removeDemo = async () => {
    if (!window.confirm(L('Xoá hẳn ' + (data?.demoPoints ?? 0) + ' điểm đo DEMO cùng số đo minh hoạ? Điểm đo thật không bị ảnh hưởng.', '永久删除 ' + (data?.demoPoints ?? 0) + ' 个演示测点及其示例记录？真实测点不受影响。'))) return
    try {
      const r = await api<{ removed: number }>('/maintenance/thermal/demo', { method: 'DELETE' })
      notify('success', L('Đã xoá ' + r.removed + ' điểm DEMO', '已删除 ' + r.removed + ' 个演示测点'))
      setSelected(null)
      setReloadKey((k) => k + 1)
    } catch (e) {
      notify('error', e instanceof Error ? e.message : String(e))
    }
  }
  const deactivate = async (p: ThermalPointRow) => {
    if (!window.confirm(L('Ngừng theo dõi điểm ' + p.code + '? Lịch sử đo vẫn được giữ.', '停用测温点 ' + p.code + '？历史记录仍保留。'))) return
    try {
      await api('/maintenance/thermal/points/' + p.id, { method: 'DELETE' })
      setSelected(null)
      setReloadKey((k) => k + 1)
    } catch (e) {
      notify('error', e instanceof Error ? e.message : String(e))
    }
  }

  const s = data?.summary
  const tiles = [
    { key: '', label: L('Điểm đo', '测温点'), value: s?.points, cls: 'border-slate-200 bg-white' },
    { key: 'NONE', label: L('Chưa đo', '未测'), value: s?.notMeasured, cls: 'border-slate-200 bg-slate-50' },
    { key: 'CRIT', label: L(LEVEL.CRIT.vi, LEVEL.CRIT.zh), value: s?.crit, cls: LEVEL.CRIT.tile },
    { key: 'WARN', label: L(LEVEL.WARN.vi, LEVEL.WARN.zh), value: s?.warn, cls: LEVEL.WARN.tile },
    { key: 'OK', label: L(LEVEL.OK.vi, LEVEL.OK.zh), value: s?.ok, cls: LEVEL.OK.tile }
  ]
  const grouped = PROCESSES.map((pr) => ({ process: pr, items: points.filter((p) => p.process === pr) })).filter((g) => g.items.length)

  return (
    <div>
      <PageHeader
        title={L('Ảnh nhiệt theo công đoạn', '各工序红外热像')}
        subtitle={L('Luyện su, ép đùn, thành hình, lưu hóa: điểm đo cố định, chỉ nhập nhiệt độ', '密炼、压出、成型、硫化：固定测点，只录入温度')}
        actions={canEdit ? (
          <>
            {(data?.areas?.length ?? 0) > 0 && <button type="button" className="btn-primary" onClick={() => setBatchOpen(true)}>{L('Nhập kết quả đo', '录入测温结果')}</button>}
            <button type="button" className="btn-ghost" onClick={() => setResultOpen(true)}>{L('Nhập kết quả từ Excel', '从 Excel 导入测温结果')}</button>
            <button type="button" className="btn-ghost" onClick={() => setImportOpen(true)}>{L('Nhập điểm từ Excel', '从 Excel 导入测点')}</button>
            <button type="button" className="btn-ghost" onClick={() => setPointForm('new')}>+ {L('Thêm điểm đo', '新增测温点')}</button>
            <button type="button" className="btn-ghost border-red-200 text-red-600 hover:bg-red-50" onClick={() => setClearKind('thermal-readings')}>{L('Xoá kết quả đo', '删除测温结果')}</button>
            <button type="button" className="btn-ghost border-red-200 text-red-600 hover:bg-red-50" onClick={() => setClearKind('thermal-points')}>{L('Xoá điểm đo', '删除测温点')}</button>
          </>
        ) : undefined}
      />

      {(data?.areas?.length ?? 0) > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <span className="text-[12px] text-slate-500">{L('Khu vực', '区域')}:</span>
          {[{ area: '', points: 0 }, ...(data?.areas ?? [])].map((a) => (
            <button key={a.area || 'ALL'} type="button" onClick={() => setArea(a.area)}
              className={'rounded-full border px-3 py-1 text-[12.5px] ' + (area === a.area ? 'border-navy-700 bg-navy-700 text-white' : 'border-slate-200 bg-white text-slate-700 hover:border-navy-300')}>
              {a.area ? a.area + ' · ' + a.points : L('Tất cả', '全部')}
            </button>
          ))}
        </div>
      )}
      {(data?.demoPoints ?? 0) > 0 && canEdit && (
        <p className="mb-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[12.5px] text-amber-900">
          {L('Đang có ' + data!.demoPoints + ' điểm đo DEMO (LS-, ED-, TH-, LH-) chỉ để minh hoạ.', '当前有 ' + data!.demoPoints + ' 个演示测点，仅供示意。')}
          <button type="button" className="ml-2 font-semibold text-red-700 underline" onClick={() => void removeDemo()}>{L('Xoá các điểm DEMO', '删除演示测点')}</button>
        </p>
      )}
      <div className="mb-3 grid grid-cols-2 gap-3 md:grid-cols-4">
        {(data?.byProcess ?? []).map((b) => (
          <button key={b.process} type="button" onClick={() => setProcess(process === b.process ? '' : b.process)}
            className={'rounded-xl border bg-white p-3 text-left transition ' + (process === b.process ? 'border-navy-500 ring-2 ring-navy-500' : 'border-slate-200 hover:shadow-sm')}>
            <p className="text-sm font-semibold text-navy-900">{L(PROCESS_LABEL[b.process].vi, PROCESS_LABEL[b.process].zh)}</p>
            <p className="mt-1 text-xs text-slate-500">{b.points} {L('điểm', '个点')} · {b.measured} {L('đã đo', '已测')}</p>
            <p className="mt-1 flex gap-2 text-xs">
              {b.crit > 0 && <span className="font-semibold text-red-700">{b.crit} {L('nguy hiểm', '危险')}</span>}
              {b.warn > 0 && <span className="font-semibold text-amber-700">{b.warn} {L('cảnh báo', '警告')}</span>}
              {!b.crit && !b.warn && <span className="text-emerald-700">{L('Ổn định', '稳定')}</span>}
            </p>
          </button>
        ))}
      </div>

      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-5">
        {tiles.map((t) => (
          <button key={t.key || 'ALL'} type="button" onClick={() => setLevelFilter(levelFilter === t.key ? '' : t.key)}
            className={'rounded-xl border p-3 text-left transition ' + t.cls + (levelFilter === t.key && t.key ? ' ring-2 ring-navy-500' : ' hover:shadow-sm')}>
            <p className="text-[11px] uppercase tracking-wide text-slate-500">{t.label}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-navy-900">{t.value ?? '—'}</p>
          </button>
        ))}
      </div>

      <div className="card mb-4 p-4">
        <label className="label-base" htmlFor="pt-q">{L('Tìm mã, tên điểm hoặc thiết bị', '搜索编号、测点或设备')}</label>
        <input id="pt-q" className="input-base" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="LS-01 / tủ điện / 电柜…" />
      </div>

      {loading ? (
        <div className="card p-10 text-center text-sm text-slate-500">{L('Đang tải…', '加载中…')}</div>
      ) : !data || !data.points.length ? (
        <EmptyState title={L('Chưa có điểm đo nhiệt nào', '暂无测温点')} description={canEdit ? L('Bấm "Thêm điểm đo" để bắt đầu.', '请点击“新增测温点”开始。') : undefined} />
      ) : (
        <div className={'grid gap-4 ' + (current ? 'xl:grid-cols-[minmax(0,1fr)_440px]' : '')}>
          <section className="space-y-4">
            {grouped.map((g) => (
              <div key={g.process} className="card overflow-hidden">
                <h3 className="border-b border-slate-100 bg-slate-50 px-4 py-2 text-sm font-semibold text-navy-900">
                  {L(PROCESS_LABEL[g.process].vi, PROCESS_LABEL[g.process].zh)} <span className="font-normal text-slate-500">· {g.items.length} {L('điểm', '个点')}</span>
                </h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-[12.5px]">
                    <thead className="table-head">
                      <tr>
                        <th>{L('Điểm đo', '测温点')}</th>
                        <th>{L('Nhiệt độ max', '最高温度')}</th>
                        <th>{L('Ngưỡng', '阈值')}</th>
                        <th>{L('So với lần trước', '较上次')}</th>
                        <th>{L('Mức', '等级')}</th>
                        {canEdit && <th />}
                      </tr>
                    </thead>
                    <tbody className="table-body">
                      {g.items.map((p) => (
                        <tr key={p.id} className={'cursor-pointer ' + (selected === p.id ? 'bg-navy-50/60' : 'hover:bg-slate-50')} onClick={() => setSelected(selected === p.id ? null : p.id)}>
                          <td>
                            <span className="block font-medium text-navy-900">{p.code} · {L(p.nameVi, p.nameZh)}</span>
                            <span className="block text-[10.5px] text-slate-400">{L(COMPONENT_LABEL[p.component].vi, COMPONENT_LABEL[p.component].zh)}{p.equipmentCode ? ' · ' + p.equipmentCode : ''}</span>
                          </td>
                          <td className="tabular-nums">
                            {p.latest ? (
                              <>
                                <b>{fmt(p.latest.tempMax)} °C</b>
                                <span className="block text-[10.5px] text-slate-400">{p.latest.date}</span>
                              </>
                            ) : <span className="text-[11px] text-slate-400">{L('chưa đo', '未测')}</span>}
                          </td>
                          <td className="tabular-nums text-[11.5px] text-slate-600">{p.warnC} / {p.critC} °C</td>
                          <td className="tabular-nums text-[11.5px]">
                            {p.change === null ? '—' : <span className={p.change > 0 ? 'text-red-700' : 'text-slate-500'}>{(p.change > 0 ? '▲ +' : '▼ ') + fmt(p.change) + ' °C'}</span>}
                          </td>
                          <td>{p.latest?.level ? <Badge level={p.latest.level} L={L} /> : '—'}</td>
                          {canEdit && (
                            <td onClick={(e) => e.stopPropagation()}>
                              <button type="button" className="whitespace-nowrap text-[11px] text-navy-700 hover:underline" onClick={() => setEntryFor(p)}>
                                + {L('Nhập', '录入')}
                              </button>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
            {!points.length && <p className="card p-6 text-center text-sm text-slate-400">{L('Không có điểm nào khớp bộ lọc', '没有符合筛选的测点')}</p>}
          </section>

          {current && (
            <aside className="card self-start p-4 xl:sticky xl:top-4">
              <div className="mb-2 flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-navy-900">{current.code} · {L(current.nameVi, current.nameZh)}</h3>
                  <p className="text-xs text-slate-500">
                    {L(PROCESS_LABEL[current.process].vi, PROCESS_LABEL[current.process].zh)} · {L(COMPONENT_LABEL[current.component].vi, COMPONENT_LABEL[current.component].zh)}
                    {current.equipmentCode ? ' · ' + current.equipmentCode : ''} · {L('ngưỡng', '阈值')} {current.warnC} / {current.critC} °C
                  </p>
                </div>
                <button type="button" className="text-slate-400 hover:text-slate-700" onClick={() => setSelected(null)} aria-label="close">✕</button>
              </div>
              {canEdit && (
                <div className="mb-3 flex flex-wrap gap-2 text-[11.5px]">
                  <button type="button" className="btn-primary !px-2 !py-1 text-[11.5px]" onClick={() => setEntryFor(current)}>+ {L('Nhập lần đo', '录入测量')}</button>
                  <button type="button" className="btn-ghost !px-2 !py-1 text-[11.5px]" onClick={() => setPointForm(current)}>{L('Sửa điểm', '编辑测点')}</button>
                  <button type="button" className="btn-ghost !px-2 !py-1 text-[11.5px] text-red-700" onClick={() => void deactivate(current)}>{L('Ngừng theo dõi', '停用')}</button>
                </div>
              )}

              {readings === null ? (
                <p className="py-8 text-center text-xs text-slate-400">{L('Đang tải…', '加载中…')}</p>
              ) : chart.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-400">THIẾU DỮ LIỆU / 数据缺失 — {L('điểm này chưa có lần đo', '该测点尚无测量记录')}</p>
              ) : (
                <div className="h-52">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={chart} margin={{ top: 8, right: 8, left: -14, bottom: 0 }}>
                      <CartesianGrid stroke="#eef2f7" vertical={false} />
                      <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} tickFormatter={(d: string) => d.slice(5)} />
                      <YAxis tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} domain={[0, 'auto']} />
                      <Tooltip contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #e2e8f0' }} formatter={(v: number) => fmt(Number(v)) + ' °C'} />
                      <ReferenceLine y={current.warnC} ifOverflow="extendDomain" stroke="#d97706" strokeDasharray="4 4" label={{ value: L('Cảnh báo ', '警告 ') + current.warnC, position: 'insideTopRight', fontSize: 9, fill: '#d97706' }} />
                      <ReferenceLine y={current.critC} ifOverflow="extendDomain" stroke="#dc2626" strokeDasharray="4 4" label={{ value: L('Nguy hiểm ', '危险 ') + current.critC, position: 'insideTopRight', fontSize: 9, fill: '#dc2626' }} />
                      <Line dataKey="temp" name={L('Nhiệt độ max', '最高温度')} stroke="#e11d48" strokeWidth={2} dot={{ r: 3 }} connectNulls />
                      <Line dataKey="ambient" name={L('Môi trường', '环境')} stroke="#94a3b8" strokeWidth={1.5} strokeDasharray="4 3" dot={false} connectNulls />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}

              <h4 className="mb-1 mt-4 text-xs font-semibold text-navy-900">{L('Các lần đo', '历次测量')}</h4>
              <div className="space-y-2">
                {[...(readings ?? [])].reverse().map((r) => {
                  const lv = levelOf(r.tempMax, current.warnC, current.critC)
                  return (
                    <div key={r.id} className="rounded-lg border border-slate-100 p-2 text-[11.5px]">
                      <div className="flex items-center justify-between gap-2">
                        <span>
                          <b className="tabular-nums">{r.date}</b> · <b className="tabular-nums">{fmt(r.tempMax)} °C</b>
                          {r.tempAmbient !== null && <span className="text-slate-500"> · {L('MT', '环境')} {fmt(r.tempAmbient)} °C</span>}
                          {lv && lv !== 'OK' && <span className="ml-1"><Badge level={lv} L={L} /></span>}
                        </span>
                        {canEdit && (
                          <span className="flex shrink-0 gap-2">
                            <button type="button" className="text-red-600 hover:underline" onClick={() => void removeReading(r.id)}>{L('Xóa', '删除')}</button>
                          </span>
                        )}
                      </div>
                      {r.note && <p className="mt-0.5 text-slate-500">{r.note}</p>}
                    </div>
                  )
                })}
              </div>
            </aside>
          )}
        </div>
      )}

      {data && (
        <div className="mt-4 rounded-lg border border-slate-200 bg-white p-3 text-[11.5px] text-slate-500">
          <p className="mb-1 font-semibold text-slate-600">{L('Nguồn số liệu & cách tính', '数据来源与计算方法')}</p>
          <ul className="list-disc space-y-0.5 pl-4">{data.sources.map((x) => <li key={x}>{x}</li>)}</ul>
        </div>
      )}

      <EntryDialog point={entryFor} onClose={() => setEntryFor(null)} onSaved={() => setReloadKey((k) => k + 1)} />
      <PointDialog target={pointForm} onClose={() => setPointForm(null)} onSaved={() => setReloadKey((k) => k + 1)} />
      <BulkDeleteDialog
        open={clearKind !== null}
        kind={clearKind ?? 'thermal-readings'}
        title={clearKind === 'thermal-points' ? L('Xoá điểm đo nhiệt', '删除测温点') : L('Xoá kết quả đo nhiệt', '删除测温结果')}
        what={clearKind === 'thermal-points' ? { vi: 'điểm đo (kèm kết quả đo)', zh: '测温点（含测温结果）' } : { vi: 'kết quả đo', zh: '测温结果' }}
        dates={clearKind !== 'thermal-points'}
        areas={(data?.areas ?? []).map((a) => a.area)}
        onClose={() => setClearKind(null)}
        onDone={() => { setClearKind(null); setReloadKey((k) => k + 1) }}
      />
      {batchOpen && <ThermalBatchEntry areas={data?.areas ?? []} initialArea={area} onClose={() => setBatchOpen(false)} onSaved={() => setReloadKey((k) => k + 1)} />}
      {importOpen && <PointImportDialog onClose={() => setImportOpen(false)} onDone={() => { setImportOpen(false); setReloadKey((k) => k + 1) }} />}
      {resultOpen && <PointImportDialog mode="results" areas={data?.areas ?? []} initialArea={area} onClose={() => setResultOpen(false)} onDone={() => { setResultOpen(false); setReloadKey((k) => k + 1) }} />}
    </div>
  )
}

/** One reading of one point: temperature, ambient and a note. */
function EntryDialog({ point, onClose, onSaved }: { point: ThermalPointRow | null; onClose: () => void; onSaved: () => void }) {
  const { language } = useI18n()
  const L = (vi: string, zh: string) => (language === 'zh' ? zh : vi)
  const { notify } = useToast()
  const [date, setDate] = useState(todayLocal())
  const [tempMax, setTempMax] = useState('')
  const [ambient, setAmbient] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setDate(todayLocal())
    setTempMax('')
    setAmbient('')
    setNote('')
    setError(null)
  }, [point])

  const t = tempMax.trim() === '' ? null : Number(tempMax)
  const level = point && t !== null ? levelOf(t, point.warnC, point.critC) : null

  const save = async () => {
    if (!point) return
    if (t === null || Number.isNaN(t)) {
      setError(L('Nhập nhiệt độ max (°C)', '请输入最高温度 (°C)'))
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
      await apiUpload('/maintenance/thermal/points/' + point.id + '/readings', form)
      notify('success', L('Đã lưu lần đo', '已保存测量结果'))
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
      open={point !== null}
      title={L('Nhập lần đo nhiệt độ', '录入测温结果')}
      subtitle={point ? point.code + ' · ' + L(point.nameVi, point.nameZh) : undefined}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn-ghost" onClick={onClose} disabled={busy}>{L('Đóng', '关闭')}</button>
          <button type="button" className="btn-primary" onClick={() => void save()} disabled={busy}>{busy ? L('Đang lưu…', '保存中…') : L('Lưu', '保存')}</button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
        <div>
          <label className="label-base" htmlFor="pe-date">{L('Ngày đo', '测量日期')}</label>
          <input id="pe-date" type="date" className="input-base" value={date} max={todayLocal()} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div>
          <label className="label-base" htmlFor="pe-max">{L('Nhiệt độ max (°C)', '最高温度 (°C)')}</label>
          <input id="pe-max" type="number" step="0.1" inputMode="decimal" className="input-base" value={tempMax} onChange={(e) => setTempMax(e.target.value)} />
        </div>
        <div>
          <label className="label-base" htmlFor="pe-amb">{L('Nhiệt độ môi trường (°C, nếu có)', '环境温度 (°C，可选)')}</label>
          <input id="pe-amb" type="number" step="0.1" inputMode="decimal" className="input-base" value={ambient} onChange={(e) => setAmbient(e.target.value)} />
        </div>
        <div className="flex items-end">
          {level && (
            <p className={'w-full rounded-md px-3 py-2 text-xs font-medium ' + LEVEL[level].cls}>
              {L(LEVEL[level].vi, LEVEL[level].zh)} · {L('ngưỡng', '阈值')} {point?.warnC} / {point?.critC} °C
            </p>
          )}
        </div>
        <div className="sm:col-span-2">
          <label className="label-base" htmlFor="pe-note">{L('Ghi chú', '备注')}</label>
          <input id="pe-note" className="input-base" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <p className="text-xs text-slate-500 sm:col-span-2">{L('Cùng điểm và cùng ngày đo sẽ cập nhật lần nhập trước.', '同一测点同一日期将更新之前的录入。')}</p>
        {error && <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-700 sm:col-span-2">{error}</div>}
      </div>
    </Modal>
  )
}

function PointDialog({ target, onClose, onSaved }: { target: ThermalPointRow | 'new' | null; onClose: () => void; onSaved: () => void }) {
  const { language } = useI18n()
  const L = (vi: string, zh: string) => (language === 'zh' ? zh : vi)
  const { notify } = useToast()
  const [form, setForm] = useState({ code: '', process: 'MIXING', component: 'ELECTRICAL', nameVi: '', nameZh: '', equipmentId: '', warnC: '70', critC: '90', notes: '' })
  const [equipment, setEquipment] = useState<EquipmentOption[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!target) return
    setError(null)
    api<{ items: EquipmentOption[] }>('/maintenance/equipment-options').then((r) => setEquipment(r.items)).catch(() => setEquipment([]))
    if (target === 'new') setForm({ code: '', process: 'MIXING', component: 'ELECTRICAL', nameVi: '', nameZh: '', equipmentId: '', warnC: '70', critC: '90', notes: '' })
    else
      setForm({
        code: target.code, process: target.process, component: target.component, nameVi: target.nameVi, nameZh: target.nameZh,
        equipmentId: target.equipmentId ? String(target.equipmentId) : '', warnC: String(target.warnC), critC: String(target.critC), notes: target.notes ?? ''
      })
  }, [target])

  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }))
  const save = async () => {
    if (!target) return
    if (!form.code.trim() || !form.nameVi.trim() || !form.nameZh.trim()) {
      setError(L('Nhập mã và tên điểm (tiếng Việt và tiếng Trung)', '请填写编号及中越文名称'))
      return
    }
    if (Number(form.critC) <= Number(form.warnC)) {
      setError(L('Ngưỡng nguy hiểm phải lớn hơn ngưỡng cảnh báo', '危险阈值须大于警告阈值'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const body = { ...form, equipmentId: form.equipmentId || null }
      if (target === 'new') await api('/maintenance/thermal/points', { method: 'POST', body })
      else await api('/maintenance/thermal/points/' + target.id, { method: 'PUT', body })
      notify('success', L('Đã lưu điểm đo', '已保存测温点'))
      onSaved()
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open={target !== null} title={target === 'new' ? L('Thêm điểm đo nhiệt', '新增测温点') : L('Sửa điểm đo nhiệt', '编辑测温点')} onClose={onClose}
      footer={
        <>
          <button type="button" className="btn-ghost" onClick={onClose} disabled={busy}>{L('Đóng', '关闭')}</button>
          <button type="button" className="btn-primary" onClick={() => void save()} disabled={busy}>{busy ? L('Đang lưu…', '保存中…') : L('Lưu', '保存')}</button>
        </>
      }>
      <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
        <div>
          <label className="label-base" htmlFor="pp-code">{L('Mã điểm', '测点编号')}</label>
          <input id="pp-code" className="input-base" maxLength={40} value={form.code} onChange={(e) => set('code', e.target.value)} placeholder="LS-05" />
        </div>
        <div>
          <label className="label-base" htmlFor="pp-proc">{L('Công đoạn', '工序')}</label>
          <select id="pp-proc" className="input-base" value={form.process} onChange={(e) => set('process', e.target.value)}>
            {PROCESSES.map((p) => <option key={p} value={p}>{L(PROCESS_LABEL[p].vi, PROCESS_LABEL[p].zh)}</option>)}
          </select>
        </div>
        <div>
          <label className="label-base" htmlFor="pp-comp">{L('Loại điểm', '测点类型')}</label>
          <select id="pp-comp" className="input-base" value={form.component}
            onChange={(e) => {
              const c = e.target.value
              setForm((f) => ({ ...f, component: c, ...(target === 'new' ? { warnC: String(DEFAULT_LIMITS[c].warn), critC: String(DEFAULT_LIMITS[c].crit) } : {}) }))
            }}>
            {THERMAL_COMPONENTS.map((c) => <option key={c} value={c}>{L(COMPONENT_LABEL[c].vi, COMPONENT_LABEL[c].zh)}</option>)}
          </select>
        </div>
        <div>
          <label className="label-base" htmlFor="pp-eq">{L('Thiết bị (nếu có)', '所属设备（可选）')}</label>
          <select id="pp-eq" className="input-base" value={form.equipmentId} onChange={(e) => set('equipmentId', e.target.value)}>
            <option value="">—</option>
            {equipment.map((e) => <option key={e.id} value={e.id}>{e.code} · {L(e.nameVi, e.nameZh)}</option>)}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label className="label-base" htmlFor="pp-vi">{L('Tên điểm (tiếng Việt)', '测点名称（越文）')}</label>
          <input id="pp-vi" className="input-base" maxLength={200} value={form.nameVi} onChange={(e) => set('nameVi', e.target.value)} />
        </div>
        <div className="sm:col-span-2">
          <label className="label-base" htmlFor="pp-zh">{L('Tên điểm (tiếng Trung)', '测点名称（中文）')}</label>
          <input id="pp-zh" className="input-base" maxLength={200} value={form.nameZh} onChange={(e) => set('nameZh', e.target.value)} />
        </div>
        <div>
          <label className="label-base" htmlFor="pp-warn">{L('Ngưỡng cảnh báo (°C)', '警告阈值 (°C)')}</label>
          <input id="pp-warn" type="number" step="0.1" className="input-base" value={form.warnC} onChange={(e) => set('warnC', e.target.value)} />
        </div>
        <div>
          <label className="label-base" htmlFor="pp-crit">{L('Ngưỡng nguy hiểm (°C)', '危险阈值 (°C)')}</label>
          <input id="pp-crit" type="number" step="0.1" className="input-base" value={form.critC} onChange={(e) => set('critC', e.target.value)} />
        </div>
        <div className="sm:col-span-2">
          <label className="label-base" htmlFor="pp-notes">{L('Ghi chú', '备注')}</label>
          <input id="pp-notes" className="input-base" maxLength={500} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
        </div>
        <p className="text-xs text-slate-500 sm:col-span-2">{L('Ngưỡng mặc định theo loại điểm chỉ là gợi ý, hãy chỉnh theo tiêu chuẩn của bộ phận.', '按类型给出的默认阈值仅供参考，请按部门标准调整。')}</p>
        {error && <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-700 sm:col-span-2">{error}</div>}
      </div>
    </Modal>
  )
}

type PointPreview = {
  demoPoints: number
  points: Array<{ rowNo: number; code: string; process: string; component: string; nameVi: string; nameZh: string; equipmentCode: string | null; warnC: number; critC: number; defaultLimits: boolean; exists: boolean }>
  readings: Array<{ rowNo: number; code: string; date: string; tempMax: number; nameVi: string | null; nameZh: string | null; warnC: number | null; critC: number | null }>
  issues: string[]
}

/**
 * Bulk import from Excel / 从 Excel 批量导入. mode "points": the point list template;
 * mode "results": a template listing the fixed points of an area, filled with temperatures only.
 */
function PointImportDialog({ mode = 'points', areas = [], initialArea = '', onClose, onDone }: {
  mode?: 'points' | 'results'
  areas?: Array<{ area: string; points: number }>
  initialArea?: string
  onClose: () => void
  onDone: () => void
}) {
  const { language } = useI18n()
  const L = (vi: string, zh: string) => (language === 'zh' ? zh : vi)
  const { notify } = useToast()
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<PointPreview | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [removeDemo, setRemoveDemo] = useState(true)
  const [tplArea, setTplArea] = useState(initialArea)
  const [tplDate, setTplDate] = useState(todayLocal())
  const results = mode === 'results'
  const downloadResultTemplate = () => {
    const name = 'mau-ket-qua-do-nhiet' + (tplArea ? '-' + tplArea.replace(/[^\p{L}\p{N}]+/gu, '-') : '') + '-' + tplDate + '.xlsx'
    void downloadFile('/maintenance/thermal/import/reading-template' + buildQuery({ area: tplArea || undefined, date: tplDate }), name)
      .catch((e) => notify('error', e instanceof Error ? e.message : String(e)))
  }

  const read = async (f: File) => {
    setFile(f); setPreview(null); setError(null); setBusy(true)
    try {
      const fd = new FormData()
      fd.append('file', f)
      setPreview(await apiUpload<PointPreview>('/maintenance/thermal/import/preview', fd))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  const commit = async () => {
    if (!file) return
    setBusy(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      if (!results && preview?.demoPoints && removeDemo) fd.append('removeDemo', 'true')
      const r = await apiUpload<{ created: number; updated: number; readings: number }>('/maintenance/thermal/import/commit', fd)
      notify('success', L('Đã thêm ' + r.created + ' điểm, cập nhật ' + r.updated + ' điểm, nhập ' + r.readings + ' lần đo', '新增 ' + r.created + ' 个测点，更新 ' + r.updated + ' 个，导入 ' + r.readings + ' 条测温记录'))
      onDone()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }
  const newCount = preview?.points.filter((p) => !p.exists).length ?? 0
  const updCount = preview?.points.filter((p) => p.exists).length ?? 0
  const empty = preview && !preview.points.length && !preview.readings.length

  return (
    <Modal open size="lg"
      title={results ? L('Nhập kết quả đo nhiệt từ Excel', '从 Excel 导入测温结果') : L('Nhập điểm đo nhiệt từ Excel', '从 Excel 导入测温点')}
      subtitle={results ? L('Tải file mẫu có sẵn các điểm đo, điền nhiệt độ rồi nhập lại', '下载含固定测点的模板，填写温度后导入') : L('Điểm đo và kết quả đo, theo file mẫu', '按模板导入测温点及测温记录')}
      onClose={onClose}
      footer={<>
        <button type="button" className="btn-ghost" onClick={onClose}>{L('Đóng', '关闭')}</button>
        {preview && !empty && <button type="button" className="btn-primary" disabled={busy} onClick={() => void commit()}>{busy ? L('Đang nhập…', '导入中…') : L('Nhập', '导入')}</button>}
      </>}>
      {results ? (
        <div className="mb-3 rounded-md border border-slate-200 bg-slate-50 p-3 text-[12.5px] text-slate-600">
          <p className="mb-2">{L('1. Chọn khu vực và ngày đo, tải file mẫu. 2. Điền cột Nhiệt độ max (dòng để trống thì bỏ qua). 3. Chọn file đã điền để nhập.', '1. 选择区域和测量日期，下载模板。2. 填写最高温度列（留空的行跳过）。3. 选择填好的文件导入。')}</p>
          <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto] sm:items-end">
            <div>
              <label className="label-base" htmlFor="rt-area">{L('Khu vực', '区域')}</label>
              <select id="rt-area" className="input-base" value={tplArea} onChange={(e) => setTplArea(e.target.value)}>
                <option value="">{L('Tất cả khu vực', '全部区域')}</option>
                {areas.map((a) => <option key={a.area} value={a.area}>{a.area} ({a.points})</option>)}
              </select>
            </div>
            <div>
              <label className="label-base" htmlFor="rt-date">{L('Ngày đo', '测量日期')}</label>
              <input id="rt-date" type="date" className="input-base" value={tplDate} max={todayLocal()} onChange={(e) => setTplDate(e.target.value)} />
            </div>
            <button type="button" className="btn-ghost" disabled={!areas.length} onClick={downloadResultTemplate}>{L('Tải file mẫu', '下载模板')}</button>
          </div>
          {!areas.length && (
            <p className="mt-2 rounded border border-amber-200 bg-amber-50 px-2 py-1 text-amber-900">
              {L('Chưa có điểm đo nào nên chưa có file mẫu kết quả. Hãy nhập điểm đo trước (nút Nhập điểm từ Excel), file mẫu sẽ liệt kê sẵn các điểm đó.', '尚无测温点，暂无结果模板。请先通过“从 Excel 导入测点”导入测点，模板将列出这些测点。')}
            </p>
          )}
        </div>
      ) : (
      <div className="mb-3 flex flex-wrap items-center gap-2 rounded-md border border-slate-200 bg-slate-50 p-3 text-[12.5px] text-slate-600">
        <span className="mr-auto">{L('Tải file mẫu, điền mỗi dòng một điểm đo (sheet 2 là kết quả đo, không bắt buộc), rồi chọn file để nhập.', '下载模板，每行填写一个测温点（第二个表为测温记录，可选），再选择文件导入。')}</span>
        <button type="button" className="btn-ghost !py-1 text-[12px]" onClick={() => void downloadFile('/maintenance/thermal/import/template', 'mau-nhap-diem-do-nhiet.xlsx').catch((e) => notify('error', e instanceof Error ? e.message : String(e)))}>{L('Tải file mẫu', '下载模板')}</button>
      </div>
      )}
      <label className="label-base" htmlFor="pt-file">{L('File .xlsx', '.xlsx 文件')}</label>
      <input id="pt-file" type="file" accept=".xlsx" className="input-base" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) void read(f) }} />
      {busy && !preview && <p className="mt-2 text-[12.5px] text-slate-500">{L('Đang đọc file…', '正在读取文件…')}</p>}
      {error && <p className="mt-2 rounded bg-red-50 px-2 py-1 text-[12.5px] text-red-700">{error}</p>}
      {preview && (
        <div className="mt-3 space-y-2">
          <p className="text-[12.5px] text-slate-700">
            {results
              ? L(preview.readings.length + ' lần đo sẽ được nhập' + (preview.points.length ? ', ' + preview.points.length + ' điểm đo' : ''), '将导入 ' + preview.readings.length + ' 条测温记录')
              : L(newCount + ' điểm mới, ' + updCount + ' điểm đã có sẽ cập nhật, ' + preview.readings.length + ' lần đo', newCount + ' 个新测点，' + updCount + ' 个已有测点将更新，' + preview.readings.length + ' 条测温记录')}
            {preview.points.some((p) => p.defaultLimits) && L(' · ' + preview.points.filter((p) => p.defaultLimits).length + ' điểm dùng ngưỡng mặc định theo loại', ' · ' + preview.points.filter((p) => p.defaultLimits).length + ' 个测点使用默认阈值')}
          </p>
          {!results && preview.demoPoints > 0 && (
            <label className="flex items-center gap-2 text-[12.5px] text-slate-700">
              <input type="checkbox" checked={removeDemo} onChange={(e) => setRemoveDemo(e.target.checked)} />
              {L('Xoá các điểm DEMO (' + preview.demoPoints + ' điểm cùng số đo minh hoạ)', '删除演示测点（' + preview.demoPoints + ' 个，含示例测量记录）')}
            </label>
          )}
          {preview.issues.length > 0 && (
            <ul className="max-h-32 space-y-0.5 overflow-y-auto rounded border border-amber-200 bg-amber-50 p-2 text-[11.5px] text-amber-900">
              {preview.issues.map((x, i) => <li key={i}>{x}</li>)}
            </ul>
          )}
          {results && preview.readings.length > 0 && (
            <div className="max-h-64 overflow-auto rounded-md border border-slate-200">
              <table className="w-full text-[11.5px]">
                <thead className="table-head sticky top-0"><tr>
                  <th>{L('Mã', '编号')}</th><th>{L('Điểm đo', '测温点')}</th><th>{L('Ngày đo', '测量日期')}</th><th className="text-right">{L('Nhiệt độ', '温度')}</th><th>{L('Mức', '等级')}</th>
                </tr></thead>
                <tbody className="table-body">
                  {preview.readings.map((r) => {
                    const lv = r.warnC !== null && r.critC !== null ? levelOf(r.tempMax, r.warnC, r.critC) : null
                    return (
                      <tr key={r.code + r.date}>
                        <td className="whitespace-nowrap font-medium">{r.code}</td>
                        <td className="max-w-[220px]">{r.nameVi ? L(r.nameVi, r.nameZh ?? r.nameVi) : ''}</td>
                        <td className="whitespace-nowrap tabular-nums">{r.date}</td>
                        <td className="whitespace-nowrap text-right tabular-nums">{fmt(r.tempMax)} °C</td>
                        <td>{lv ? <Badge level={lv} L={L} /> : null}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
          {!results && preview.points.length > 0 && (
            <div className="max-h-64 overflow-auto rounded-md border border-slate-200">
              <table className="w-full text-[11.5px]">
                <thead className="table-head sticky top-0"><tr>
                  <th>{L('Mã', '编号')}</th><th>{L('Công đoạn', '工序')}</th><th>{L('Loại', '类型')}</th><th>{L('Tên điểm', '名称')}</th><th className="text-right">{L('Ngưỡng', '阈值')}</th><th></th>
                </tr></thead>
                <tbody className="table-body">
                  {preview.points.map((p) => (
                    <tr key={p.code}>
                      <td className="whitespace-nowrap font-medium">{p.code}</td>
                      <td className="whitespace-nowrap">{L(PROCESS_LABEL[p.process as keyof typeof PROCESS_LABEL].vi, PROCESS_LABEL[p.process as keyof typeof PROCESS_LABEL].zh)}</td>
                      <td className="whitespace-nowrap">{L(COMPONENT_LABEL[p.component].vi, COMPONENT_LABEL[p.component].zh)}</td>
                      <td className="max-w-[240px]">{L(p.nameVi, p.nameZh)}</td>
                      <td className={'whitespace-nowrap text-right tabular-nums ' + (p.defaultLimits ? 'text-slate-400' : '')}>{p.warnC} / {p.critC} °C</td>
                      <td className="whitespace-nowrap text-[10.5px]">{p.exists ? <span className="text-amber-700">{L('cập nhật', '更新')}</span> : <span className="text-emerald-700">{L('mới', '新增')}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}
