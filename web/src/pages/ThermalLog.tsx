import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, apiUpload } from '../lib/api'
import { useI18n } from '../i18n'
import { useAuth } from '../lib/auth'
import { PageHeader } from '../components/PageHeader'
import { EmptyState } from '../components/EmptyState'
import { Modal } from '../components/Modal'
import { useToast } from '../components/Toast'
import { DEMO_MODE } from '../lib/demo'
import { todayLocal } from '../lib/maintenance'

type Inspection = {
  id: number
  week: number
  date: string | null
  status: 'DONE' | 'NOT_DONE'
  scope: string | null
  inspector: string | null
  highCount: number | null
  midCount: number | null
  note: string | null
  images: Array<{ id: number; name: string }>
}
type Finding = {
  id: number
  week: number
  equipmentCode: string | null
  equipment: string
  location: string | null
  temperature: number | null
  detectedOn: string | null
  suggestion: string | null
  plannedFix: string | null
  doneOn: string | null
  recheckTemp: number | null
  recheckText: string | null
  repairNote: string | null
  cause: string | null
}
type PlanItem = {
  id: number
  location: string
  part: string
  cycleText: string | null
  inspector: string | null
  plannedWeeks: number[]
  doneWeeks: number[]
}
type LogData = {
  years: number[]
  year: number
  areas: Array<{ area: string; open: number }>
  area: string | null
  inspections: Inspection[]
  findings: Finding[]
  plan: PlanItem[]
}
type Preview = {
  fileName: string
  year: number
  areaGuess: string
  inspector: string | null
  inspections: Array<{ week: number; date: string | null; status: string }>
  findings: Array<{ key: string; week: number; equipment: string; location: string | null; temperature: number | null; alreadyImported: boolean }>
  images: Array<{ label: string; size: number }>
  imageWeek: number | null
  plan: unknown[]
  planMarksFound: boolean
  issues: string[]
}

const imageUrl = (id: number) => '/api/thermal-log/images/' + id

function isoWeekNow(): number {
  const t = new Date()
  const d = new Date(Date.UTC(t.getFullYear(), t.getMonth(), t.getDate()))
  const day = d.getUTCDay() || 7
  d.setUTCDate(d.getUTCDate() + 4 - day)
  return Math.ceil(((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7)
}

/** Weekly thermal imaging record per area / 热成像检测记录. */
export function ThermalLog() {
  const { language } = useI18n()
  const L = (vi: string, zh: string) => (language === 'zh' ? zh : vi)
  const { notify } = useToast()
  const { can } = useAuth()
  const canEdit = can('maintenance.edit') && !DEMO_MODE
  const [data, setData] = useState<LogData | null>(null)
  const [area, setArea] = useState<string>('')
  const [year, setYear] = useState<number | null>(null)
  const [week, setWeek] = useState<number | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [closing, setClosing] = useState<Finding | null>(null)
  const [photo, setPhoto] = useState<{ id: number; name: string } | null>(null)

  const load = useCallback(() => {
    if (DEMO_MODE) { setData({ years: [new Date().getFullYear()], year: new Date().getFullYear(), areas: [], area: null, inspections: [], findings: [], plan: [] }); return }
    api<LogData>('/thermal-log', { query: { area: area || undefined, year: year ?? undefined } })
      .then((d) => {
        setData(d)
        const last = [...d.inspections].reverse().find((i) => i.date || i.images.length)
        setWeek((w) => (w && d.inspections.some((i) => i.week === w) ? w : last?.week ?? null))
      })
      .catch((e) => notify('error', e instanceof Error ? e.message : String(e)))
  }, [area, year, notify])
  useEffect(load, [load])

  const byWeek = useMemo(() => new Map((data?.inspections ?? []).map((i) => [i.week, i])), [data])
  const findingsByWeek = useMemo(() => {
    const m = new Map<number, Finding[]>()
    for (const f of data?.findings ?? []) m.set(f.week, [...(m.get(f.week) ?? []), f])
    return m
  }, [data])
  const nowWeek = data && data.year === new Date().getFullYear() ? isoWeekNow() : 53
  const stats = useMemo(() => {
    const ins = data?.inspections ?? []
    const f = data?.findings ?? []
    return {
      done: ins.filter((i) => i.status === 'DONE').length,
      notDone: ins.filter((i) => i.status === 'NOT_DONE').length,
      open: f.filter((x) => !x.doneOn).length,
      closed: f.filter((x) => x.doneOn).length,
      maxTemp: f.reduce((m, x) => Math.max(m, x.temperature ?? 0), 0)
    }
  }, [data])
  const selected = week ? byWeek.get(week) ?? null : null
  const planStats = useMemo(() => {
    const items = data?.plan ?? []
    const due = items.reduce((s, p) => s + p.plannedWeeks.filter((w) => w <= nowWeek).length, 0)
    const done = items.reduce((s, p) => s + p.doneWeeks.filter((w) => w <= nowWeek).length, 0)
    return { due, done }
  }, [data, nowWeek])

  const cellClass = (w: number) => {
    const i = byWeek.get(w)
    const f = findingsByWeek.get(w) ?? []
    if (f.some((x) => !x.doneOn)) return 'bg-red-500 text-white'
    if (f.length) return 'bg-amber-400 text-white'
    if (i?.status === 'NOT_DONE') return 'bg-slate-300 text-slate-600'
    if (i) return 'bg-emerald-500 text-white'
    return w <= nowWeek ? 'bg-white text-slate-400 border border-dashed border-slate-300' : 'bg-slate-50 text-slate-300'
  }

  return (
    <div>
      <PageHeader
        title={L('Sổ kiểm tra ảnh nhiệt', '热成像检测记录')}
        subtitle={L('Kiểm tra ảnh nhiệt hằng tuần theo khu vực, lỗi phát hiện và theo dõi khắc phục, đúng mẫu biểu 热成像检测记录表 của bộ phận', '各区域每周热成像检测、发现问题及整改跟踪，按部门热成像检测记录表格式')}
        actions={canEdit ? <button type="button" className="btn-primary" onClick={() => setImportOpen(true)}>{L('Nhập file ảnh nhiệt', '导入热成像文件')}</button> : undefined}
      />

      {data && data.areas.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          {data.areas.map((a) => (
            <button key={a.area} type="button" onClick={() => { setArea(a.area); setWeek(null) }}
              className={'rounded-full border px-3 py-1 text-[12.5px] ' + (data.area === a.area ? 'border-navy-700 bg-navy-700 text-white' : 'border-slate-200 bg-white text-slate-700 hover:border-navy-300')}>
              {a.area}{a.open > 0 && <span className={'ml-1.5 rounded-full px-1.5 text-[10.5px] ' + (data.area === a.area ? 'bg-white/20' : 'bg-red-50 text-red-700')}>{a.open}</span>}
            </button>
          ))}
          {data.years.length > 1 && (
            <select aria-label={L('Năm', '年份')} className="input-base ml-auto !w-auto !py-1 text-xs" value={data.year} onChange={(e) => { setYear(Number(e.target.value)); setArea(''); setWeek(null) }}>
              {data.years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          )}
        </div>
      )}

      {!data ? (
        <p className="card p-8 text-center text-sm text-slate-500">{L('Đang tải…', '加载中…')}</p>
      ) : !data.area ? (
        <div className="card"><EmptyState title={L('Chưa có dữ liệu ảnh nhiệt', '暂无热成像记录')} description={DEMO_MODE ? L('Bản xem trước không có dữ liệu này.', '预览模式无此数据。') : L('Bấm Nhập file ảnh nhiệt và chọn file báo cáo nhiệt độ của khu vực.', '点击“导入热成像文件”，选择区域的温度检测报告。')} /></div>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile label={L('Tuần đã kiểm tra', '已检测周数')} value={stats.done} sub={stats.notDone ? L(stats.notDone + ' tuần không kiểm', stats.notDone + ' 周未检测') : undefined} />
            <Tile label={L('Lỗi chưa khắc phục', '未整改问题')} value={stats.open} tone={stats.open ? 'red' : undefined} />
            <Tile label={L('Lỗi đã khắc phục', '已整改问题')} value={stats.closed} />
            {data.plan.length > 0
              ? <Tile label={L('Đúng kế hoạch đến tuần này', '截至本周计划完成')} value={planStats.due ? Math.round((planStats.done / planStats.due) * 100) + '%' : '—'} sub={planStats.done + '/' + planStats.due} />
              : <Tile label={L('Nhiệt độ cao nhất ghi nhận', '最高检测温度')} value={stats.maxTemp ? stats.maxTemp + ' °C' : '—'} />}
          </div>

          <section className="card mb-4 p-4">
            <div className="mb-2 flex flex-wrap items-center gap-3 text-[11.5px] text-slate-500">
              <h3 className="mr-auto text-sm font-semibold text-navy-900">{L('Các tuần năm', '各周检测情况')} {data.year}</h3>
              <Legend cls="bg-emerald-500" label={L('Không có lỗi', '无问题')} />
              <Legend cls="bg-amber-400" label={L('Có lỗi, đã xử lý', '有问题已整改')} />
              <Legend cls="bg-red-500" label={L('Còn lỗi', '有未整改问题')} />
              <Legend cls="bg-slate-300" label={L('Không kiểm', '未检测')} />
            </div>
            <div className="grid grid-cols-13 gap-1" style={{ gridTemplateColumns: 'repeat(13, minmax(0, 1fr))' }}>
              {Array.from({ length: 52 }, (_, k) => k + 1).map((w) => (
                <button key={w} type="button" title={L('Tuần ', '第') + w + L('', '周')} onClick={() => setWeek(w)}
                  className={'h-8 rounded text-[11px] tabular-nums ' + cellClass(w) + (week === w ? ' ring-2 ring-navy-700 ring-offset-1' : '')}>{w}</button>
              ))}
            </div>
          </section>

          {week && (
            <section className="card mb-4 p-4">
              <div className="mb-2 flex flex-wrap items-baseline gap-2">
                <h3 className="text-sm font-semibold text-navy-900">{L('Tuần', '第')} {week}{L('', '周')}</h3>
                {selected?.date && <span className="text-[12px] text-slate-600">{selected.date}</span>}
                {selected?.inspector && <span className="text-[12px] text-slate-500">· {L('Người kiểm tra', '记录人')}: {selected.inspector}</span>}
                {selected?.status === 'NOT_DONE' && <span className="rounded bg-slate-100 px-1.5 text-[11px] text-slate-600">{L('Không kiểm tra', '未检测')}</span>}
              </div>
              {!selected ? (
                <p className="text-[12.5px] text-slate-500">{L('Chưa có ghi chép cho tuần này.', '本周暂无记录。')}</p>
              ) : (
                <>
                  {(selected.scope || selected.note) && <p className="mb-2 text-[12.5px] text-slate-700"><span className="text-slate-500">{L('Phạm vi', '检测范围')}: </span>{selected.note ?? selected.scope}</p>}
                  {(findingsByWeek.get(week) ?? []).length === 0 && selected.status === 'DONE' && <p className="text-[12.5px] text-emerald-700">{L('Không phát hiện lỗi.', '未发现问题。')}</p>}
                  {(findingsByWeek.get(week) ?? []).map((f) => (
                    <p key={f.id} className="text-[12.5px] text-red-700">{f.equipment}{f.location ? ' · ' + f.location : ''}{f.temperature !== null ? ' · ' + f.temperature + ' °C' : ''}</p>
                  ))}
                  {selected.images.length > 0 && (
                    <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-6">
                      {selected.images.map((img) => (
                        <button key={img.id} type="button" onClick={() => setPhoto(img)} className="overflow-hidden rounded border border-slate-200 bg-slate-50 text-left">
                          <img src={imageUrl(img.id)} alt={img.name} loading="lazy" className="aspect-[4/3] w-full object-cover" />
                          <span className="block truncate px-1.5 py-0.5 text-[10.5px] text-slate-600">{img.name.replace(/\.(jpg|png)$/, '')}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </section>
          )}

          <section className="card mb-4 overflow-hidden">
            <div className="border-b border-slate-100 bg-slate-50 px-4 py-2"><h3 className="text-sm font-semibold text-navy-900">{L('Lỗi phát hiện và khắc phục', '问题及整改')} · {data.findings.length}</h3></div>
            {data.findings.length === 0 ? (
              <p className="p-6 text-center text-[12.5px] text-slate-500">{L('Năm nay khu vực này chưa ghi nhận lỗi.', '本年该区域无问题记录。')}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[12.5px]">
                  <thead className="table-head"><tr>
                    <th>{L('Tuần', '周次')}</th><th>{L('Ngày', '日期')}</th><th>{L('Thiết bị · vị trí', '设备 · 位置')}</th><th className="text-right">°C</th>
                    <th>{L('Đề xuất khắc phục', '整改建议')}</th><th>{L('Dự kiến', '计划整改')}</th><th>{L('Trạng thái', '状态')}</th>
                  </tr></thead>
                  <tbody className="table-body">
                    {data.findings.map((f) => (
                      <tr key={f.id}>
                        <td className="tabular-nums">{f.week}</td>
                        <td className="whitespace-nowrap tabular-nums">{f.detectedOn ?? '—'}</td>
                        <td className="max-w-[280px]">{f.equipment}{f.location && <span className="block text-[11px] text-slate-500">{f.location}</span>}</td>
                        <td className="text-right tabular-nums font-medium">{f.temperature ?? '—'}</td>
                        <td className="max-w-[260px] text-[11.5px] text-slate-600">{f.suggestion ?? '—'}{f.recheckText && <span className="block text-slate-400">{L('Mục tiêu', '目标')}: {f.recheckText}</span>}</td>
                        <td className="max-w-[160px] text-[11.5px] text-slate-600">{f.plannedFix ?? '—'}</td>
                        <td className="whitespace-nowrap">
                          {f.doneOn ? (
                            <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[11px] text-emerald-800">{L('Đã xử lý', '已整改')} {f.doneOn}{f.recheckTemp !== null ? ' · ' + f.recheckTemp + '°C' : ''}</span>
                          ) : canEdit ? (
                            <button type="button" className="rounded bg-red-50 px-1.5 py-0.5 text-[11px] text-red-700 hover:bg-red-100" onClick={() => setClosing(f)}>{L('Chưa xử lý · cập nhật', '未整改 · 更新')}</button>
                          ) : (
                            <span className="rounded bg-red-50 px-1.5 py-0.5 text-[11px] text-red-700">{L('Chưa xử lý', '未整改')}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {data.plan.length > 0 && (
            <section className="card overflow-hidden">
              <div className="border-b border-slate-100 bg-slate-50 px-4 py-2"><h3 className="text-sm font-semibold text-navy-900">{L('Kế hoạch kiểm tra năm', '年度检测计划')} · {data.plan.length} {L('vị trí', '个部位')}</h3></div>
              <div className="overflow-x-auto">
                <table className="w-full text-[12.5px]">
                  <thead className="table-head"><tr>
                    <th>{L('Khu vực', '位置')}</th><th>{L('Vị trí kiểm tra', '检测部位')}</th><th>{L('Chu kỳ', '周期')}</th><th>{L('Người kiểm tra', '检查人')}</th>
                    <th className="text-right">{L('Kế hoạch đến nay', '截至本周计划')}</th><th className="text-right">{L('Thực tế', '实际')}</th>
                  </tr></thead>
                  <tbody className="table-body">
                    {data.plan.map((p) => {
                      const due = p.plannedWeeks.filter((w) => w <= nowWeek).length
                      const done = p.doneWeeks.filter((w) => w <= nowWeek).length
                      return (
                        <tr key={p.id}>
                          <td className="max-w-[200px]">{p.location}</td>
                          <td className="max-w-[260px]">{p.part}</td>
                          <td className="whitespace-nowrap">{p.cycleText ?? '—'}</td>
                          <td className="whitespace-nowrap">{p.inspector ?? '—'}</td>
                          <td className="text-right tabular-nums">{due}</td>
                          <td className={'text-right tabular-nums ' + (done < due ? 'text-red-700' : '')}>{done}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}

      {importOpen && <ImportThermal onClose={() => setImportOpen(false)} onDone={() => { setImportOpen(false); load() }} />}
      {closing && <CloseFinding finding={closing} onClose={() => setClosing(null)} onDone={() => { setClosing(null); load() }} />}
      {photo && (
        <Modal open title={photo.name.replace(/\.(jpg|png)$/, '')} size="lg" onClose={() => setPhoto(null)}>
          <img src={imageUrl(photo.id)} alt={photo.name} className="mx-auto max-h-[70vh] w-auto" />
        </Modal>
      )}
    </div>
  )
}

function Tile({ label, value, sub, tone }: { label: string; value: number | string; sub?: string; tone?: 'red' }) {
  return (
    <div className="card p-4">
      <p className="text-[11px] uppercase tracking-wide text-slate-500">{label}</p>
      <p className={'mt-1 text-2xl font-semibold tabular-nums ' + (tone === 'red' ? 'text-red-700' : 'text-navy-900')}>{value}</p>
      {sub && <p className="text-[11px] text-slate-500">{sub}</p>}
    </div>
  )
}

function Legend({ cls, label }: { cls: string; label: string }) {
  return <span className="inline-flex items-center gap-1"><span className={'inline-block h-2.5 w-2.5 rounded-sm ' + cls} />{label}</span>
}

function CloseFinding({ finding, onClose, onDone }: { finding: Finding; onClose: () => void; onDone: () => void }) {
  const { language } = useI18n()
  const L = (vi: string, zh: string) => (language === 'zh' ? zh : vi)
  const { notify } = useToast()
  const [doneOn, setDoneOn] = useState(todayLocal())
  const [recheck, setRecheck] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    try {
      await api('/thermal-log/findings/' + finding.id, { method: 'PATCH', body: { doneOn, recheckTemp: recheck ? Number(recheck) : null, repairNote: note || null } })
      notify('success', L('Đã cập nhật', '已更新'))
      onDone()
    } catch (e) {
      notify('error', e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal open title={L('Cập nhật khắc phục', '更新整改')} subtitle={finding.equipment} onClose={onClose}
      footer={<><button type="button" className="btn-ghost" onClick={onClose}>{L('Huỷ', '取消')}</button><button type="button" className="btn-primary" disabled={busy || !doneOn} onClick={() => void save()}>{L('Lưu', '保存')}</button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className="label-base" htmlFor="tf-done">{L('Ngày hoàn thành', '实际完成日期')}</label><input id="tf-done" type="date" className="input-base" value={doneOn} max={todayLocal()} onChange={(e) => setDoneOn(e.target.value)} /></div>
        <div><label className="label-base" htmlFor="tf-temp">{L('Nhiệt độ kiểm tra lại (°C)', '复查温度（℃）')}</label><input id="tf-temp" type="number" step="0.1" className="input-base" value={recheck} onChange={(e) => setRecheck(e.target.value)} /></div>
        <div className="sm:col-span-2"><label className="label-base" htmlFor="tf-note">{L('Quá trình bảo trì', '维修过程记录')}</label><textarea id="tf-note" rows={3} className="input-base" value={note} onChange={(e) => setNote(e.target.value)} /></div>
      </div>
    </Modal>
  )
}

type Entry = { file: File; preview: Preview | null; area: string; error: string | null; done: string | null }

function ImportThermal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { language } = useI18n()
  const L = (vi: string, zh: string) => (language === 'zh' ? zh : vi)
  const { notify } = useToast()
  const [entries, setEntries] = useState<Entry[]>([])
  const [busy, setBusy] = useState(false)

  const read = async (files: File[]) => {
    setBusy(true)
    const out: Entry[] = []
    for (const file of files) {
      try {
        const fd = new FormData()
        fd.append('file', file)
        fd.append('fileName', file.name)
        const p = await apiUpload<Preview>('/thermal-log/import/preview', fd)
        out.push({ file, preview: p, area: p.areaGuess, error: null, done: null })
      } catch (e) {
        out.push({ file, preview: null, area: '', error: e instanceof Error ? e.message : String(e), done: null })
      }
      setEntries([...out])
    }
    setBusy(false)
  }

  const commit = async () => {
    setBusy(true)
    const next = [...entries]
    for (let i = 0; i < next.length; i++) {
      const e = next[i]
      if (!e.preview || e.done || !e.area.trim()) continue
      try {
        const fd = new FormData()
        fd.append('file', e.file)
        fd.append('fileName', e.file.name)
        fd.append('area', e.area.trim())
        fd.append('year', String(e.preview.year))
        const r = await apiUpload<{ weeks: number; findings: number; skipped: number; images: number; plan: number }>('/thermal-log/import/commit', fd)
        next[i] = { ...e, done: L(r.weeks + ' tuần, ' + r.findings + ' lỗi mới, ' + r.images + ' ảnh', r.weeks + ' 周，' + r.findings + ' 个新问题，' + r.images + ' 张图片') + (r.plan ? L(', ' + r.plan + ' vị trí kế hoạch', '，' + r.plan + ' 个计划部位') : '') }
      } catch (err) {
        next[i] = { ...e, error: err instanceof Error ? err.message : String(err) }
      }
      setEntries([...next])
    }
    setBusy(false)
    notify('success', L('Đã nhập file ảnh nhiệt', '热成像文件已导入'))
  }

  const pending = entries.some((e) => e.preview && !e.done)
  const allDone = entries.length > 0 && entries.every((e) => e.done || e.error)
  return (
    <Modal open size="lg" title={L('Nhập file ảnh nhiệt', '导入热成像文件')} subtitle={L('Mẫu 热成像检测记录表: sheet 概述, 记录表, 热成像图片 và kế hoạch năm (nếu có)', '热成像检测记录表：概述、记录表、热成像图片及年度计划（如有）')} onClose={allDone ? onDone : onClose}
      footer={<>
        <button type="button" className="btn-ghost" onClick={allDone ? onDone : onClose}>{allDone ? L('Xong', '完成') : L('Đóng', '关闭')}</button>
        {pending && <button type="button" className="btn-primary" disabled={busy || entries.some((e) => e.preview && !e.done && !e.area.trim())} onClick={() => void commit()}>{busy ? L('Đang xử lý…', '处理中…') : L('Nhập tất cả', '全部导入')}</button>}
      </>}>
      <label className="label-base" htmlFor="th-files">{L('Chọn một hoặc nhiều file .xlsx (mỗi file một khu vực)', '选择一个或多个 .xlsx 文件（每个文件一个区域）')}</label>
      <input id="th-files" type="file" multiple accept=".xlsx" className="input-base" disabled={busy} onChange={(e) => { const f = [...(e.target.files ?? [])]; setEntries([]); if (f.length) void read(f) }} />
      <ul className="mt-3 space-y-3">
        {entries.map((e, idx) => {
          const p = e.preview
          return (
            <li key={e.file.name} className="rounded-md border border-slate-200 p-3 text-[12.5px]">
              <p className="font-medium text-navy-900">{e.file.name}</p>
              {p && (
                <>
                  <p className="mt-0.5 text-slate-600">
                    {L('Năm', '年份')} {p.year} · {p.inspections.length} {L('tuần', '周')} · {p.findings.length} {L('lỗi', '个问题')}
                    {p.findings.some((f) => f.alreadyImported) && L(' (' + p.findings.filter((f) => f.alreadyImported).length + ' đã có)', '（' + p.findings.filter((f) => f.alreadyImported).length + ' 条已存在）')}
                    {p.images.length > 0 && ' · ' + p.images.length + L(' ảnh của tuần ', ' 张图片（第') + p.imageWeek + L('', '周）')}
                    {p.plan.length > 0 && ' · ' + p.plan.length + L(' vị trí trong kế hoạch năm', ' 个年度计划部位') + (p.planMarksFound ? '' : L(' (chưa đọc được ô đánh dấu)', '（未识别标记）'))}
                  </p>
                  <label className="mt-2 block text-[11.5px] text-slate-500" htmlFor={'th-area-' + idx}>{L('Khu vực', '区域')}</label>
                  <input id={'th-area-' + idx} className="input-base !py-1" value={e.area} disabled={Boolean(e.done) || busy}
                    onChange={(ev) => setEntries((list) => list.map((x, k) => (k === idx ? { ...x, area: ev.target.value } : x)))} />
                  {p.issues.length > 0 && (
                    <ul className="mt-2 max-h-28 space-y-0.5 overflow-y-auto rounded border border-amber-200 bg-amber-50 p-2 text-[11.5px] text-amber-900">
                      {p.issues.map((x, k) => <li key={k}>{x}</li>)}
                    </ul>
                  )}
                </>
              )}
              {e.done && <p className="mt-1 rounded bg-emerald-50 px-1.5 py-0.5 text-[11.5px] text-emerald-800">{e.done}</p>}
              {e.error && <p className="mt-1 rounded bg-red-50 px-1.5 py-0.5 text-[11.5px] text-red-700">{e.error}</p>}
            </li>
          )
        })}
      </ul>
    </Modal>
  )
}
