import { useEffect, useMemo, useState } from 'react'
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api, buildQuery } from '../lib/api'
import type { MetaResponse } from '../lib/types'
import { useI18n } from '../i18n'
import { PageHeader } from '../components/PageHeader'
import { EmptyState } from '../components/EmptyState'
import { VibrationImportDialog } from '../components/VibrationImportDialog'
import { BulkDeleteDialog } from '../components/BulkDeleteDialog'
import { IconUpload } from '../components/Icons'
import { useAuth } from '../lib/auth'

type Grade = 'A' | 'B' | 'C' | 'D'
type OilStatus = 'PASS' | 'WARNING' | 'FAIL' | 'NO_STANDARD' | 'PENDING'

type Point = {
  id: number
  code: string
  machineCode: string
  machineVi: string
  machineZh: string
  departmentVi: string
  departmentZh: string
  position: string
  component: string
  equipmentCode: string | null
  equipmentVi: string | null
  equipmentZh: string | null
  date: string | null
  h: number | null
  v: number | null
  a: number | null
  max: number | null
  grade: Grade | null
  prevMax: number | null
  prevGrade: Grade | null
  changePct: number | null
  source: string | null
  oil: { sampleCode: string; date: string; status: OilStatus } | null
}

type Overview = {
  months: string[]
  empty?: boolean
  month: string
  previousMonth: string
  summary: { points: number; measured: number; notMeasured: number; A: number; B: number; C: number; D: number; linkedToOil: number; rising: number }
  points: Point[]
  sources: string[]
}

type Detail = {
  code: string
  machineCode: string
  machineVi: string
  machineZh: string
  position: string
  component: string
  departmentVi: string
  departmentZh: string
  equipmentCode: string | null
  equipmentVi: string | null
  equipmentZh: string | null
  readings: { date: string; h: number | null; v: number | null; a: number | null; max: number | null; grade: Grade; source: string | null }[]
  oilSamples: { sampleCode: string; date: string; status: OilStatus }[]
}

export const GRADE_STYLE: Record<Grade, { vi: string; zh: string; cls: string }> = {
  A: { vi: 'A · Tốt', zh: 'A · 优良', cls: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20' },
  B: { vi: 'B · Đạt', zh: 'B · 合格', cls: 'bg-sky-50 text-sky-700 ring-sky-600/20' },
  C: { vi: 'C · Tạm đạt', zh: 'C · 尚合格', cls: 'bg-amber-50 text-amber-800 ring-amber-600/30' },
  D: { vi: 'D · Không đạt', zh: 'D · 不合格', cls: 'bg-red-50 text-red-700 ring-red-600/20' }
}

const OIL_STYLE: Record<OilStatus, { vi: string; zh: string; cls: string }> = {
  PASS: { vi: 'Dầu đạt', zh: '油品合格', cls: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20' },
  WARNING: { vi: 'Dầu cần theo dõi', zh: '油品需关注', cls: 'bg-amber-50 text-amber-800 ring-amber-600/30' },
  FAIL: { vi: 'Dầu không đạt', zh: '油品不合格', cls: 'bg-red-50 text-red-700 ring-red-600/20' },
  NO_STANDARD: { vi: 'Dầu chưa có TC', zh: '油品无标准', cls: 'bg-slate-100 text-slate-600 ring-slate-500/20' },
  PENDING: { vi: 'Chờ KQ dầu', zh: '待出结果', cls: 'bg-slate-100 text-slate-600 ring-slate-500/20' }
}

export const COMPONENT_LABEL: Record<string, { vi: string; zh: string }> = {
  GEARBOX: { vi: 'Hộp số', zh: '减速机' },
  HYDRAULIC: { vi: 'Trạm thủy lực', zh: '液压站' },
  MOTOR: { vi: 'Động cơ', zh: '电机' },
  BEARING: { vi: 'Ổ bi', zh: '轴承' },
  OTHER: { vi: 'Khác', zh: '其他' }
}

const GRADE_RANK: Record<string, number> = { D: 4, C: 3, B: 2, A: 1 }
const fmt = (v: number | null, d = 3) => (v === null || v === undefined ? '—' : v.toFixed(d))

function Badge({ cls, children }: { cls: string; children: React.ReactNode }) {
  return <span className={'inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-[11.5px] ring-1 ring-inset ' + cls}>{children}</span>
}

export function Vibration() {
  const { language } = useI18n()
  const L = (vi: string, zh: string) => (language === 'zh' ? zh : vi)
  const { can } = useAuth()
  const [importOpen, setImportOpen] = useState(false)
  const [clearOpen, setClearOpen] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)

  const [meta, setMeta] = useState<MetaResponse | null>(null)
  const [month, setMonth] = useState('')
  const [factoryId, setFactoryId] = useState('')
  const [departmentId, setDepartmentId] = useState('')
  const [component, setComponent] = useState('')
  const [grade, setGrade] = useState('')
  const [linkedOnly, setLinkedOnly] = useState(false)
  const [search, setSearch] = useState('')
  const [data, setData] = useState<Overview | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<number | null>(null)
  const [detail, setDetail] = useState<Detail | null>(null)

  useEffect(() => {
    api<MetaResponse>('/meta').then(setMeta).catch(() => setMeta(null))
  }, [])

  const departments = useMemo(
    () => (meta?.filters.departments ?? []).filter((d) => !factoryId || String(d.factoryId) === factoryId),
    [meta, factoryId]
  )

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError('')
    api<Overview>(
      '/vibration/overview' +
        buildQuery({ month: month || undefined, factoryId: factoryId || undefined, departmentId: departmentId || undefined, component: component || undefined })
    )
      .then((d) => {
        if (!alive) return
        setData(d)
        if (!month && d.month) setMonth(d.month)
      })
      .catch((e) => alive && setError(e instanceof Error ? e.message : String(e)))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [month, factoryId, departmentId, component, reloadKey])

  useEffect(() => {
    if (selected === null) {
      setDetail(null)
      return
    }
    api<Detail>('/vibration/points/' + selected).then(setDetail).catch(() => setDetail(null))
  }, [selected])

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (data?.points ?? [])
      .filter((p) => !grade || p.grade === grade)
      .filter((p) => !linkedOnly || p.equipmentCode)
      .filter((p) => !q || [p.machineCode, p.position, p.equipmentCode ?? '', p.machineVi, p.machineZh].join(' ').toLowerCase().includes(q))
      .sort((x, y) => (GRADE_RANK[y.grade ?? ''] ?? 0) - (GRADE_RANK[x.grade ?? ''] ?? 0) || (y.max ?? -1) - (x.max ?? -1))
  }, [data, grade, linkedOnly, search])

  const s = data?.summary
  const monthLabel = (m: string) => (language === 'zh' ? m.slice(0, 4) + ' 年 ' + Number(m.slice(5)) + ' 月' : 'Tháng ' + m.slice(5) + '/' + m.slice(0, 4))

  const tiles: { key: string; label: string; value: number | undefined; cls: string; onClick?: () => void }[] = [
    { key: 'all', label: L('Vị trí đã đo', '已测部位'), value: s?.measured, cls: 'text-navy-900', onClick: () => setGrade('') },
    { key: 'A', label: L('A · Tốt', 'A · 优良'), value: s?.A, cls: 'text-emerald-700', onClick: () => setGrade('A') },
    { key: 'B', label: L('B · Đạt', 'B · 合格'), value: s?.B, cls: 'text-sky-700', onClick: () => setGrade('B') },
    { key: 'C', label: L('C · Tạm đạt', 'C · 尚合格'), value: s?.C, cls: 'text-amber-700', onClick: () => setGrade('C') },
    { key: 'D', label: L('D · Không đạt', 'D · 不合格'), value: s?.D, cls: 'text-red-700', onClick: () => setGrade('D') },
    { key: 'rise', label: L('Tăng ≥ 50 % so tháng trước', '较上月上升 ≥ 50 %'), value: s?.rising, cls: 'text-orange-700' },
    { key: 'oil', label: L('Gắn với điểm dầu', '关联油品点'), value: s?.linkedToOil, cls: 'text-navy-900', onClick: () => setLinkedOnly(true) }
  ]

  const chartData = (detail?.readings ?? []).map((r) => ({ label: r.date.slice(0, 7), H: r.h, V: r.v, A: r.a }))
  const chartMax = Math.max(0, ...chartData.flatMap((r) => [r.H ?? 0, r.V ?? 0, r.A ?? 0]))

  return (
    <div>
      <PageHeader
        title={L('Rung động', '振动检测')}
        subtitle={L(
          'Vận tốc rung (mm/s) theo vị trí đo, xếp cấp A/B/C/D và đối chiếu với kết quả dầu cùng thiết bị',
          '按测点显示振动速度 (mm/s)，判定 A/B/C/D 等级并与同一设备的油品结果对照'
        )}
        actions={
          can('vibration.import') ? (
            <>
              <button type="button" className="btn-primary" onClick={() => setImportOpen(true)}>
                <IconUpload size={16} />
                {L('Tải file đo rung', '上传振动文件')}
              </button>
              <button type="button" className="btn-ghost border-red-200 text-red-600 hover:bg-red-50" onClick={() => setClearOpen(true)}>
                {L('Xoá dữ liệu rung', '删除振动数据')}
              </button>
            </>
          ) : undefined
        }
      />
      <BulkDeleteDialog
        open={clearOpen}
        kind="vibration"
        title={L('Xoá dữ liệu đo rung', '删除振动数据')}
        what={{ vi: 'kết quả đo rung', zh: '振动测量结果' }}
        factories={meta?.filters.factories ?? []}
        onClose={() => setClearOpen(false)}
        onDone={() => { setClearOpen(false); setReloadKey((k) => k + 1) }}
      />
      <VibrationImportDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={(m) => {
          setSelected(null)
          if (m && m !== month) setMonth(m)
          else setReloadKey((k) => k + 1)
        }}
      />

      <div className="card mb-4 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-6">
        <div>
          <label className="label-base" htmlFor="vb-month">{L('Tháng đo', '检测月份')}</label>
          <select id="vb-month" className="input-base" value={month} onChange={(e) => setMonth(e.target.value)}>
            {(data?.months ?? []).map((m) => (
              <option key={m} value={m}>{monthLabel(m)}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label-base" htmlFor="vb-factory">{L('Nhà máy', '工厂')}</label>
          <select id="vb-factory" className="input-base" value={factoryId} onChange={(e) => { setFactoryId(e.target.value); setDepartmentId('') }}>
            <option value="">{L('Tất cả', '全部')}</option>
            {(meta?.filters.factories ?? []).map((f) => (
              <option key={f.id} value={f.id}>{L(f.nameVi, f.nameZh)}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label-base" htmlFor="vb-dept">{L('Phân xưởng', '车间')}</label>
          <select id="vb-dept" className="input-base" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
            <option value="">{L('Tất cả', '全部')}</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>{L(d.nameVi, d.nameZh)}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label-base" htmlFor="vb-comp">{L('Bộ phận', '部件')}</label>
          <select id="vb-comp" className="input-base" value={component} onChange={(e) => setComponent(e.target.value)}>
            <option value="">{L('Tất cả', '全部')}</option>
            {Object.entries(COMPONENT_LABEL).map(([k, v]) => (
              <option key={k} value={k}>{L(v.vi, v.zh)}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label-base" htmlFor="vb-grade">{L('Cấp rung', '振动等级')}</label>
          <select id="vb-grade" className="input-base" value={grade} onChange={(e) => setGrade(e.target.value)}>
            <option value="">{L('Tất cả', '全部')}</option>
            {(Object.keys(GRADE_STYLE) as Grade[]).map((g) => (
              <option key={g} value={g}>{L(GRADE_STYLE[g].vi, GRADE_STYLE[g].zh)}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label-base" htmlFor="vb-search">{L('Tìm máy / vị trí', '搜索设备 / 部位')}</label>
          <input id="vb-search" className="input-base" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Gearbox, M01…" />
          <label className="mt-1.5 flex items-center gap-1.5 text-xs text-slate-600">
            <input type="checkbox" checked={linkedOnly} onChange={(e) => setLinkedOnly(e.target.checked)} />
            {L('Chỉ vị trí gắn với điểm dầu', '仅显示关联油品点的部位')}
          </label>
        </div>
      </div>

      {error && <div className="card mb-4 border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}
      {data?.empty && (
        <EmptyState title={L('Chưa có dữ liệu rung động', '暂无振动数据')} description={L('Nhập file đo rung hằng tháng để bắt đầu', '请导入每月振动检测文件')} />
      )}

      {s && (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
            {tiles.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={t.onClick}
                disabled={!t.onClick}
                className={'card px-3 py-2.5 text-left ' + (t.onClick ? 'hover:ring-2 hover:ring-navy-200' : 'cursor-default') + (grade === t.key ? ' ring-2 ring-navy-400' : '')}
              >
                <p className="text-[11.5px] leading-tight text-slate-500">{t.label}</p>
                <p className={'mt-1 text-xl font-semibold ' + t.cls}>{t.value ?? '—'}</p>
                <p className="text-[10.5px] uppercase tracking-wide text-slate-400">{L('Thực tế', '实际')}</p>
              </button>
            ))}
          </div>

          <div className={'grid gap-4 ' + (selected !== null ? 'xl:grid-cols-[minmax(0,1fr)_440px]' : '')}>
            <section className="card overflow-hidden">
              <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-100 px-4 py-3">
                <h2 className="text-sm font-semibold text-navy-900">
                  {L('Kết quả đo', '检测结果')} · {monthLabel(data!.month)}
                </h2>
                <p className="text-xs text-slate-500">
                  {loading ? L('Đang tải…', '加载中…') : L(`${rows.length} / ${s.points} vị trí · bấm một dòng để xem xu hướng`, `${rows.length} / ${s.points} 个部位 · 点击查看趋势`)}
                </p>
              </header>
              <div className="max-h-[70vh] overflow-auto">
                <table className="w-full text-[12.5px]">
                  <thead className="sticky top-0 bg-slate-50 text-left text-[11.5px] text-slate-600">
                    <tr>
                      <th className="px-3 py-2">{L('Máy', '设备')}</th>
                      <th className="px-3 py-2">{L('Vị trí đo', '检测部位')}</th>
                      <th className="px-2 py-2 text-right">H</th>
                      <th className="px-2 py-2 text-right">V</th>
                      <th className="px-2 py-2 text-right">A</th>
                      <th className="px-2 py-2 text-right">{L('Lớn nhất', '最大值')}</th>
                      <th className="px-2 py-2">{L('Cấp', '等级')}</th>
                      <th className="px-2 py-2 text-right">{L('Tháng trước', '上月')}</th>
                      <th className="px-2 py-2 text-right">{L('Thay đổi', '变化')}</th>
                      <th className="px-3 py-2">{L('Điểm dầu cùng thiết bị', '同设备油品点')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.map((p) => (
                      <tr
                        key={p.id}
                        onClick={() => setSelected(p.id === selected ? null : p.id)}
                        className={'cursor-pointer hover:bg-slate-50 ' + (p.id === selected ? 'bg-navy-50' : '')}
                      >
                        <td className="px-3 py-1.5 align-top">
                          <div className="whitespace-nowrap font-medium text-navy-900">{p.machineCode}</div>
                          <div className="text-[11px] text-slate-500">{L(p.departmentVi, p.departmentZh)}</div>
                        </td>
                        <td className="px-3 py-1.5 align-top">
                          <div>{p.position}</div>
                          <div className="text-[11px] text-slate-500">{L(COMPONENT_LABEL[p.component]?.vi ?? p.component, COMPONENT_LABEL[p.component]?.zh ?? p.component)}</div>
                        </td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{fmt(p.h)}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{fmt(p.v)}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{fmt(p.a)}</td>
                        <td className="px-2 py-1.5 text-right font-semibold tabular-nums">{fmt(p.max)}</td>
                        <td className="px-2 py-1.5">
                          {p.grade ? <Badge cls={GRADE_STYLE[p.grade].cls}>{L(GRADE_STYLE[p.grade].vi, GRADE_STYLE[p.grade].zh)}</Badge> : <span className="text-slate-400">{L('Chưa đo', '未测')}</span>}
                        </td>
                        <td className="px-2 py-1.5 text-right tabular-nums text-slate-500">{fmt(p.prevMax)}</td>
                        <td className={'px-2 py-1.5 text-right tabular-nums ' + (p.changePct !== null && p.changePct >= 50 ? 'font-semibold text-orange-700' : 'text-slate-500')}>
                          {p.changePct === null ? '—' : (p.changePct > 0 ? '+' : '') + p.changePct + ' %'}
                        </td>
                        <td className="px-3 py-1.5 align-top">
                          {p.equipmentCode ? (
                            <>
                              <div>{p.equipmentCode}</div>
                              {p.oil ? (
                                <Badge cls={OIL_STYLE[p.oil.status].cls}>{L(OIL_STYLE[p.oil.status].vi, OIL_STYLE[p.oil.status].zh)} · {p.oil.date}</Badge>
                              ) : (
                                <span className="text-[11px] text-slate-400">{L('Chưa có mẫu dầu', '暂无油样')}</span>
                              )}
                            </>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                    {!rows.length && (
                      <tr>
                        <td colSpan={10} className="px-3 py-8 text-center text-slate-400">{L('Không có vị trí phù hợp bộ lọc', '没有符合条件的部位')}</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            {selected !== null && (
              <aside className="card self-start p-4">
                {!detail ? (
                  <p className="text-sm text-slate-500">{L('Đang tải…', '加载中…')}</p>
                ) : (
                  <>
                    <div className="mb-3 flex items-start justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-navy-900">{detail.machineCode} · {detail.position}</h3>
                        <p className="text-xs text-slate-500">
                          {L(detail.departmentVi, detail.departmentZh)} · {L(COMPONENT_LABEL[detail.component]?.vi ?? '', COMPONENT_LABEL[detail.component]?.zh ?? '')} · {detail.code}
                        </p>
                      </div>
                      <button type="button" className="text-slate-400 hover:text-slate-700" onClick={() => setSelected(null)} aria-label="close">✕</button>
                    </div>
                    <div className="h-60">
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={chartData} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                          <CartesianGrid stroke="#eef2f7" vertical={false} />
                          <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} />
                          <YAxis tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} domain={[0, 'auto']} />
                          <Tooltip contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #e2e8f0' }} formatter={(v: number, n: string) => [fmt(Number(v)) + ' mm/s', n]} />
                          <Legend wrapperStyle={{ fontSize: 11 }} />
                          <Line dataKey="H" stroke="#294580" strokeWidth={2} dot={{ r: 2.5 }} connectNulls />
                          <Line dataKey="V" stroke="#0ea5e9" strokeWidth={2} dot={{ r: 2.5 }} connectNulls />
                          <Line dataKey="A" stroke="#a855f7" strokeWidth={2} dot={{ r: 2.5 }} connectNulls />
                          <ReferenceLine y={2.25} ifOverflow="extendDomain" stroke="#0284c7" strokeDasharray="4 4" label={{ value: 'A/B 2.25', position: 'insideTopRight', fontSize: 10, fill: '#0284c7' }} />
                          {chartMax > 2 && (
                            <ReferenceLine y={5.6} ifOverflow="extendDomain" stroke="#d97706" strokeDasharray="4 4" label={{ value: 'B/C 5.6', position: 'insideTopRight', fontSize: 10, fill: '#d97706' }} />
                          )}
                          {chartMax > 5 && (
                            <ReferenceLine y={14} ifOverflow="extendDomain" stroke="#dc2626" strokeDasharray="4 4" label={{ value: 'C/D 14', position: 'insideTopRight', fontSize: 10, fill: '#dc2626' }} />
                          )}
                        </LineChart>
                      </ResponsiveContainer>
                    </div>

                    <h4 className="mb-1 mt-4 text-xs font-semibold text-navy-900">{L('Điểm dầu cùng thiết bị', '同设备油品点')}</h4>
                    {detail.equipmentCode ? (
                      <div className="text-xs">
                        <p className="mb-1.5 text-slate-600">{detail.equipmentCode} · {L(detail.equipmentVi ?? '', detail.equipmentZh ?? '')}</p>
                        {detail.oilSamples.length ? (
                          <div className="flex flex-wrap gap-1.5">
                            {detail.oilSamples.map((o) => (
                              <Badge key={o.sampleCode} cls={OIL_STYLE[o.status].cls}>{o.date} · {L(OIL_STYLE[o.status].vi, OIL_STYLE[o.status].zh)}</Badge>
                            ))}
                          </div>
                        ) : (
                          <p className="text-slate-400">{L('Chưa có mẫu dầu', '暂无油样')}</p>
                        )}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-400">
                        {L('Vị trí này chưa gắn với điểm lấy mẫu dầu (động cơ, ổ bi, hoặc không xác định được duy nhất)', '该部位未关联油品取样点（电机、轴承或无法唯一匹配）')}
                      </p>
                    )}

                    <h4 className="mb-1 mt-4 text-xs font-semibold text-navy-900">{L('Các lần đo (mm/s)', '历次检测 (mm/s)')}</h4>
                    <div className="max-h-56 overflow-auto">
                      <table className="w-full text-[11.5px]">
                        <thead className="bg-slate-50 text-left text-slate-600">
                          <tr>
                            <th className="px-2 py-1">{L('Ngày', '日期')}</th>
                            <th className="px-2 py-1 text-right">H</th>
                            <th className="px-2 py-1 text-right">V</th>
                            <th className="px-2 py-1 text-right">A</th>
                            <th className="px-2 py-1">{L('Cấp', '等级')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {[...detail.readings].reverse().map((r) => (
                            <tr key={r.date} title={r.source ?? ''}>
                              <td className="px-2 py-1">{r.date}</td>
                              <td className="px-2 py-1 text-right tabular-nums">{fmt(r.h)}</td>
                              <td className="px-2 py-1 text-right tabular-nums">{fmt(r.v)}</td>
                              <td className="px-2 py-1 text-right tabular-nums">{fmt(r.a)}</td>
                              <td className="px-2 py-1"><Badge cls={GRADE_STYLE[r.grade].cls}>{r.grade}</Badge></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </aside>
            )}
          </div>

          <ul className="mt-4 list-disc space-y-0.5 pl-5 text-[11.5px] text-slate-500">
            {data!.sources.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
