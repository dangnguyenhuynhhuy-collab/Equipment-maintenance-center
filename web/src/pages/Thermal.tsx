import { useEffect, useMemo, useState } from 'react'
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis, Legend } from 'recharts'
import { api, buildQuery } from '../lib/api'
import type { DetectedAbnormality, MetaResponse, ThermalLimit, VibrationPointDetail } from '../lib/types'
import { useI18n } from '../i18n'
import { PageHeader } from '../components/PageHeader'
import { EmptyState } from '../components/EmptyState'
import { ThermalEntryDialog, ThermalLimitsDialog, type ThermalTarget } from '../components/ThermalDialogs'
import { useToast } from '../components/Toast'
import { useAuth } from '../lib/auth'
import { DEMO_MODE } from '../lib/demo'
import { COMPONENT_LABEL } from './Vibration'

type Level = 'OK' | 'WARN' | 'CRIT'
type ThermalPoint = {
  id: number
  code: string
  machineCode: string
  machineVi: string
  machineZh: string
  position: string
  component: string
  departmentVi: string
  departmentZh: string
  equipmentCode: string | null
  latest: { id: number; date: string; tempMax: number; tempAmbient: number | null; rise: number | null; imageId: number | null; level: Level | null } | null
  previous: { date: string; tempMax: number } | null
  change: number | null
  readings: number
  openAbnormalities: number
}
type Overview = {
  limits: ThermalLimit[]
  summary: { points: number; measured: number; notMeasured: number; ok: number; warn: number; crit: number }
  points: ThermalPoint[]
  sources: string[]
}

const LEVEL: Record<Level, { vi: string; zh: string; cls: string; tile: string }> = {
  CRIT: { vi: 'Nguy hiểm', zh: '危险', cls: 'bg-red-50 text-red-700 ring-red-600/20', tile: 'border-red-200 bg-red-50/60' },
  WARN: { vi: 'Cảnh báo', zh: '警告', cls: 'bg-amber-50 text-amber-800 ring-amber-600/30', tile: 'border-amber-200 bg-amber-50/60' },
  OK: { vi: 'Bình thường', zh: '正常', cls: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20', tile: 'border-emerald-200 bg-emerald-50/60' }
}
const RANK: Record<string, number> = { CRIT: 3, WARN: 2, OK: 1 }
const fmt = (v: number | null | undefined, d = 1) => (v === null || v === undefined ? '—' : v.toFixed(d))

function Badge({ cls, children }: { cls: string; children: React.ReactNode }) {
  return <span className={'inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-[11.5px] ring-1 ring-inset ' + cls}>{children}</span>
}

/** Thermal imaging / 热成像 at the oil sampling points of gearboxes and hydraulic stations. */
export function Thermal() {
  const { language } = useI18n()
  const L = (vi: string, zh: string) => (language === 'zh' ? zh : vi)
  const { can } = useAuth()
  const { notify } = useToast()
  const [data, setData] = useState<Overview | null>(null)
  const [meta, setMeta] = useState<MetaResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [reloadKey, setReloadKey] = useState(0)
  const [component, setComponent] = useState('')
  const [departmentId, setDepartmentId] = useState('')
  const [filter, setFilter] = useState('')
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<number | null>(null)
  const [detail, setDetail] = useState<VibrationPointDetail | null>(null)
  const [candidate, setCandidate] = useState<DetectedAbnormality | null>(null)
  const [target, setTarget] = useState<ThermalTarget | null>(null)
  const [limitsOpen, setLimitsOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const canEnter = !DEMO_MODE && can('vibration.import')
  const canAbn = !DEMO_MODE && can('abnormality.edit')

  useEffect(() => {
    api<MetaResponse>('/meta').then(setMeta).catch(() => setMeta(null))
  }, [])
  useEffect(() => {
    setLoading(true)
    api<Overview>('/condition/thermal/overview' + buildQuery({ component: component || undefined, departmentId: departmentId || undefined }))
      .then(setData)
      .catch((e) => {
        notify('error', e instanceof Error ? e.message : String(e))
        setData(null)
      })
      .finally(() => setLoading(false))
  }, [component, departmentId, reloadKey, notify])
  useEffect(() => {
    setCandidate(null)
    if (selected === null) {
      setDetail(null)
      return
    }
    setDetail(null)
    api<VibrationPointDetail>('/vibration/points/' + selected).then(setDetail).catch(() => setDetail(null))
    api<{ items: DetectedAbnormality[] }>('/abnormalities/detect?limit=1')
      .then((r) => setCandidate(r.items.find((x) => x.vibrationPointId === selected && x.sourceType === 'THERMAL') ?? null))
      .catch(() => setCandidate(null))
  }, [selected, reloadKey])

  const points = useMemo(() => {
    if (!data) return []
    const q = search.trim().toLowerCase()
    return data.points
      .filter((p) =>
        !filter ? true : filter === 'NONE' ? !p.latest : filter === 'MEASURED' ? !!p.latest : p.latest?.level === filter
      )
      .filter((p) => !q || [p.code, p.machineCode, p.machineVi, p.machineZh, p.position].some((x) => x.toLowerCase().includes(q)))
      .sort((a, b) => (RANK[b.latest?.level ?? ''] ?? 0) - (RANK[a.latest?.level ?? ''] ?? 0) || (b.latest?.tempMax ?? -999) - (a.latest?.tempMax ?? -999))
  }, [data, filter, search])

  const current = data?.points.find((p) => p.id === selected) ?? null
  const limitOf = (comp: string) => data?.limits.find((l) => l.component === comp) ?? null
  const unconfirmed = data?.limits.some((l) => !l.confirmed)

  const chart = useMemo(
    () => (detail ? detail.thermal.map((t) => ({ date: t.date, temp: t.tempMax, ambient: t.tempAmbient })) : []),
    [detail]
  )

  const removeReading = async (id: number) => {
    if (!window.confirm(L('Xóa lần đo nhiệt này (kèm ảnh)?', '删除该次测温记录（含图片）？'))) return
    try {
      await api('/condition/thermal/' + id, { method: 'DELETE' })
      setReloadKey((k) => k + 1)
    } catch (e) {
      notify('error', e instanceof Error ? e.message : String(e))
    }
  }

  const createAbn = async (c: DetectedAbnormality) => {
    setBusy(true)
    try {
      await api('/abnormalities', {
        method: 'POST',
        body: {
          sourceType: 'THERMAL', sampleId: null, vibrationPointId: c.vibrationPointId, measuredDate: c.testDate,
          parameterCode: c.parameterCode, abnormalValue: c.testValue, referenceStandard: c.reference ?? null, severity: c.severity,
          descriptionVi: c.descriptionVi ?? null, descriptionZh: c.descriptionZh ?? null, possibleCause: null, possibleCauseZh: null,
          recommendedInspection: c.recommendedInspection ?? null, recommendedInspectionZh: c.recommendedInspectionZh ?? null,
          responsibleUserId: null, plannedCompletionDate: null, actualCompletionDate: null, verificationResult: null, closedReason: null, status: 'OPEN'
        }
      })
      notify('success', L('Đã tạo phiếu bất thường', '已创建异常记录'))
      setReloadKey((k) => k + 1)
    } catch (e) {
      notify('error', e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const s = data?.summary
  const tiles = [
    { key: '', label: L('Điểm lấy mẫu dầu', '油品取样点'), value: s?.points, cls: 'border-slate-200 bg-white' },
    { key: 'MEASURED', label: L('Đã đo', '已测'), value: s?.measured, cls: 'border-slate-200 bg-white' },
    { key: 'NONE', label: L('Chưa đo', '未测'), value: s?.notMeasured, cls: 'border-slate-200 bg-slate-50' },
    { key: 'CRIT', label: L(LEVEL.CRIT.vi, LEVEL.CRIT.zh), value: s?.crit, cls: LEVEL.CRIT.tile },
    { key: 'WARN', label: L(LEVEL.WARN.vi, LEVEL.WARN.zh), value: s?.warn, cls: LEVEL.WARN.tile },
    { key: 'OK', label: L(LEVEL.OK.vi, LEVEL.OK.zh), value: s?.ok, cls: LEVEL.OK.tile }
  ]

  return (
    <div>
      <PageHeader
        title={L('Nhiệt độ điểm dầu', '油样点温度检测')}
        subtitle={L('Nhiệt độ tại điểm lấy mẫu dầu của hộp số giảm tốc và trạm thủy lực', '减速机与液压站油品取样点温度')}
        actions={
          <button type="button" className="btn-ghost" onClick={() => setLimitsOpen(true)}>
            {L('Ngưỡng nhiệt', '温度阈值')}
            {unconfirmed && <span className="ml-1 rounded bg-amber-100 px-1 text-[10px] text-amber-800">{L('chờ xác nhận', '待确认')}</span>}
          </button>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {tiles.map((t) => (
          <button key={t.key || 'ALL'} type="button" onClick={() => setFilter(filter === t.key ? '' : t.key)}
            className={'rounded-xl border p-3 text-left transition ' + t.cls + (filter === t.key && (t.key || !filter) ? ' ring-2 ring-navy-500' : ' hover:shadow-sm')}>
            <p className="text-[11px] uppercase tracking-wide text-slate-500">{t.label}</p>
            <p className="mt-1 text-2xl font-semibold text-navy-900 tabular-nums">{t.value ?? '—'}</p>
          </button>
        ))}
      </div>

      <div className="card mb-4 grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label className="label-base" htmlFor="th-comp">{L('Bộ phận', '部位')}</label>
          <select id="th-comp" className="input-base" value={component} onChange={(e) => setComponent(e.target.value)}>
            <option value="">{L('Tất cả', '全部')}</option>
            <option value="GEARBOX">{L('Hộp số giảm tốc', '减速机')}</option>
            <option value="HYDRAULIC">{L('Trạm thủy lực', '液压站')}</option>
          </select>
        </div>
        <div>
          <label className="label-base" htmlFor="th-dept">{L('Phân xưởng', '车间')}</label>
          <select id="th-dept" className="input-base" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
            <option value="">{L('Tất cả', '全部')}</option>
            {(meta?.filters.departments ?? []).map((d) => <option key={d.id} value={d.id}>{L(d.nameVi, d.nameZh)}</option>)}
          </select>
        </div>
        <div className="lg:col-span-2">
          <label className="label-base" htmlFor="th-q">{L('Tìm máy / vị trí', '搜索设备 / 部位')}</label>
          <input id="th-q" className="input-base" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="TBR-MIX-M03 / gearbox…" />
        </div>
      </div>

      {loading ? (
        <div className="card p-10 text-center text-sm text-slate-500">{L('Đang tải…', '加载中…')}</div>
      ) : !data || !data.points.length ? (
        <EmptyState title={L('Chưa có điểm hộp số / trạm thủy lực', '暂无齿轮箱 / 液压站测点')} />
      ) : (
        <div className={'grid gap-4 ' + (selected !== null ? 'xl:grid-cols-[minmax(0,1fr)_420px]' : '')}>
          <section className="card overflow-hidden">
            {s && s.measured === 0 && (
              <p className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800">
                THIẾU DỮ LIỆU / 数据缺失 — {L('chưa nhập lần đo nhiệt nào. Bấm "+ Nhập" ở từng điểm để bắt đầu.', '尚未录入测温结果，请在各测点点击“+ 录入”。')}
              </p>
            )}
            <div className="overflow-x-auto">
              <table className="w-full text-[12.5px]">
                <thead className="table-head">
                  <tr>
                    <th>{L('Điểm đo', '测点')}</th>
                    <th>{L('Nhiệt độ max', '最高温度')}</th>
                    <th>{L('Môi trường / chênh', '环境 / 温升')}</th>
                    <th>{L('So với lần trước', '较上次')}</th>
                    <th>{L('Mức', '等级')}</th>
                    <th>{L('Ảnh', '图片')}</th>
                    <th>{L('Phiếu mở', '未关闭')}</th>
                    {canEnter && <th />}
                  </tr>
                </thead>
                <tbody className="table-body">
                  {points.map((p) => (
                    <tr key={p.id} className={'cursor-pointer ' + (selected === p.id ? 'bg-navy-50/60' : 'hover:bg-slate-50')} onClick={() => setSelected(selected === p.id ? null : p.id)}>
                      <td>
                        <span className="block font-medium text-navy-900">{p.machineCode} · {p.position}</span>
                        <span className="block text-[10.5px] text-slate-400">{L(COMPONENT_LABEL[p.component]?.vi ?? '', COMPONENT_LABEL[p.component]?.zh ?? '')} · {L(p.departmentVi, p.departmentZh)}</span>
                      </td>
                      <td className="tabular-nums">
                        {p.latest ? (
                          <>
                            <b>{fmt(p.latest.tempMax)} °C</b>
                            <span className="block text-[10.5px] text-slate-400">{p.latest.date} · {p.readings} {L('lần', '次')}</span>
                          </>
                        ) : <span className="text-[11px] text-slate-400">{L('chưa đo', '未测')}</span>}
                      </td>
                      <td className="tabular-nums text-[11.5px]">
                        {p.latest?.tempAmbient !== null && p.latest?.tempAmbient !== undefined ? fmt(p.latest.tempAmbient) + ' °C · +' + fmt(p.latest.rise) : '—'}
                      </td>
                      <td className="tabular-nums text-[11.5px]">
                        {p.change === null ? '—' : <span className={p.change > 0 ? 'text-red-700' : 'text-slate-500'}>{(p.change > 0 ? '▲ +' : '▼ ') + p.change + ' °C'}</span>}
                      </td>
                      <td>{p.latest?.level ? <Badge cls={LEVEL[p.latest.level].cls}>{L(LEVEL[p.latest.level].vi, LEVEL[p.latest.level].zh)}</Badge> : '—'}</td>
                      <td onClick={(e) => e.stopPropagation()}>
                        {p.latest?.imageId ? <a href={'/api/condition/thermal/images/' + p.latest.imageId} target="_blank" rel="noreferrer" className="text-[11px] text-navy-700 underline">{L('Xem', '查看')}</a> : ''}
                      </td>
                      <td className="tabular-nums">{p.openAbnormalities || ''}</td>
                      {canEnter && (
                        <td onClick={(e) => e.stopPropagation()}>
                          <button type="button" className="whitespace-nowrap text-[11px] text-navy-700 hover:underline"
                            onClick={() => setTarget({ pointId: p.id, label: p.machineCode + ' · ' + p.position, component: p.component })}>
                            + {L('Nhập', '录入')}
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
              {!points.length && <p className="p-6 text-center text-sm text-slate-400">{L('Không có điểm nào khớp bộ lọc', '没有符合筛选的测点')}</p>}
            </div>
          </section>

          {selected !== null && current && (
            <aside className="card self-start p-4">
              <div className="mb-2 flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-navy-900">{current.machineCode} · {current.position}</h3>
                  <p className="text-xs text-slate-500">{L(current.departmentVi, current.departmentZh)} · {L(COMPONENT_LABEL[current.component]?.vi ?? '', COMPONENT_LABEL[current.component]?.zh ?? '')} · {current.code}</p>
                </div>
                <button type="button" className="text-slate-400 hover:text-slate-700" onClick={() => setSelected(null)} aria-label="close">✕</button>
              </div>

              {!detail ? (
                <p className="py-8 text-center text-xs text-slate-400">{L('Đang tải…', '加载中…')}</p>
              ) : chart.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-400">THIẾU DỮ LIỆU / 数据缺失 — {L('điểm này chưa có lần đo nhiệt', '该测点尚无测温记录')}</p>
              ) : (
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={chart} margin={{ top: 8, right: 8, left: -14, bottom: 0 }}>
                      <CartesianGrid stroke="#eef2f7" vertical={false} />
                      <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} tickFormatter={(d: string) => d.slice(2)} />
                      <YAxis tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} domain={[0, 'auto']} />
                      <Tooltip contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #e2e8f0' }} formatter={(v: number, n: string) => [fmt(Number(v)) + ' °C', n]} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Line dataKey="temp" name={L('Nhiệt độ max', '最高温度')} stroke="#e11d48" strokeWidth={2} dot={{ r: 3 }} connectNulls />
                      <Line dataKey="ambient" name={L('Môi trường', '环境')} stroke="#94a3b8" strokeWidth={1.5} strokeDasharray="4 3" dot={{ r: 2 }} connectNulls />
                      {detail.thermalLimit && (
                        <ReferenceLine y={detail.thermalLimit.warnC} ifOverflow="extendDomain" stroke="#d97706" strokeDasharray="4 4" label={{ value: L('Cảnh báo ', '警告 ') + detail.thermalLimit.warnC, position: 'insideTopRight', fontSize: 9, fill: '#d97706' }} />
                      )}
                      {detail.thermalLimit && (
                        <ReferenceLine y={detail.thermalLimit.critC} ifOverflow="extendDomain" stroke="#dc2626" strokeDasharray="4 4" label={{ value: L('Nguy hiểm ', '危险 ') + detail.thermalLimit.critC, position: 'insideTopRight', fontSize: 9, fill: '#dc2626' }} />
                      )}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}

              {candidate && (
                <div className="mt-3 flex items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50 px-2 py-1.5 text-xs">
                  <span>{L(candidate.descriptionVi ?? '', candidate.descriptionZh ?? '')}</span>
                  {canAbn && (
                    <button type="button" className="btn-primary !px-2 !py-1 text-[11px]" disabled={busy} onClick={() => void createAbn(candidate)}>
                      {L('Tạo phiếu bất thường', '创建异常记录')}
                    </button>
                  )}
                </div>
              )}

              <div className="mb-1 mt-4 flex items-center justify-between">
                <h4 className="text-xs font-semibold text-navy-900">{L('Các lần đo', '历次测温')}</h4>
                {canEnter && (
                  <button type="button" className="text-[11px] text-navy-700 hover:underline"
                    onClick={() => setTarget({ pointId: current.id, label: current.machineCode + ' · ' + current.position, component: current.component })}>
                    + {L('Nhập kết quả', '录入结果')}
                  </button>
                )}
              </div>
              {detail && detail.thermal.length > 0 && (
                <table className="w-full text-[11.5px]">
                  <tbody className="divide-y divide-slate-100">
                    {[...detail.thermal].reverse().map((t) => (
                      <tr key={t.id}>
                        <td className="py-1 pr-2">{t.date}</td>
                        <td className="py-1 pr-2 font-medium tabular-nums">{fmt(t.tempMax)} °C</td>
                        <td className="py-1 pr-2 text-slate-500">{t.tempAmbient !== null ? L('MT ', '环境 ') + fmt(t.tempAmbient) + ' °C' : ''}</td>
                        <td className="max-w-[110px] truncate py-1 pr-2 text-slate-500" title={t.note ?? ''}>{t.note ?? ''}</td>
                        <td className="py-1 pr-2">{t.imageId && <a href={'/api/condition/thermal/images/' + t.imageId} target="_blank" rel="noreferrer" className="text-navy-700 underline">{L('Ảnh', '图片')}</a>}</td>
                        <td className="py-1 text-right">{canEnter && <button type="button" className="text-red-600 hover:underline" onClick={() => void removeReading(t.id)}>{L('Xóa', '删除')}</button>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </aside>
          )}
        </div>
      )}

      {data && (
        <div className="mt-4 rounded-lg border border-slate-200 bg-white p-3 text-[11.5px] text-slate-500">
          <p className="mb-1 font-semibold text-slate-600">{L('Nguồn số liệu & cách tính', '数据来源与计算方法')}</p>
          <ul className="list-disc space-y-0.5 pl-4">
            {data.sources.map((x) => <li key={x}>{x}</li>)}
            {data.limits.map((l) => (
              <li key={l.component}>
                {L(COMPONENT_LABEL[l.component]?.vi ?? l.component, COMPONENT_LABEL[l.component]?.zh ?? l.component)}: {L('cảnh báo', '警告')} ≥ {l.warnC} °C · {L('nguy hiểm', '危险')} ≥ {l.critC} °C{' '}
                {l.confirmed ? L('(đã xác nhận)', '（已确认）') : <b className="text-amber-700">CẦN XÁC NHẬN / 待确认</b>}
              </li>
            ))}
          </ul>
        </div>
      )}

      <ThermalEntryDialog target={target} limit={target ? limitOf(target.component) : null} onClose={() => setTarget(null)} onSaved={() => setReloadKey((k) => k + 1)} />
      <ThermalLimitsDialog open={limitsOpen} limits={data?.limits ?? []} canEdit={canEnter} onClose={() => setLimitsOpen(false)} onSaved={() => setReloadKey((k) => k + 1)} />
    </div>
  )
}
