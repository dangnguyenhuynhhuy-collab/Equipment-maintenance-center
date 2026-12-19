import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, buildQuery } from '../lib/api'
import type { ConditionLevel, ConditionPoint, ConditionResponse, DetectedAbnormality, MetaResponse, VibrationPointDetail } from '../lib/types'
import { useI18n } from '../i18n'
import { PageHeader } from '../components/PageHeader'
import { EmptyState } from '../components/EmptyState'
import { PointTrendChart } from '../components/PointTrendChart'
import { useToast } from '../components/Toast'
import { useAuth } from '../lib/auth'
import { DEMO_MODE } from '../lib/demo'
import { GRADE_STYLE, COMPONENT_LABEL } from './Vibration'

export const LEVEL_STYLE: Record<ConditionLevel, { vi: string; zh: string; cls: string; tile: string }> = {
  CRIT: { vi: 'Nguy cơ cao', zh: '高风险', cls: 'bg-red-50 text-red-700 ring-red-600/20', tile: 'border-red-200 bg-red-50/60' },
  WARN: { vi: 'Cần kiểm tra', zh: '需检查', cls: 'bg-amber-50 text-amber-800 ring-amber-600/30', tile: 'border-amber-200 bg-amber-50/60' },
  WATCH: { vi: 'Theo dõi', zh: '关注', cls: 'bg-sky-50 text-sky-700 ring-sky-600/20', tile: 'border-sky-200 bg-sky-50/60' },
  OK: { vi: 'Bình thường', zh: '正常', cls: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20', tile: 'border-emerald-200 bg-emerald-50/60' }
}
const LEVEL_RANK: Record<string, number> = { CRIT: 4, WARN: 3, WATCH: 2, OK: 1 }
const OIL_LABEL: Record<string, { vi: string; zh: string }> = {
  PASS: { vi: 'Đạt', zh: '合格' },
  WARNING: { vi: 'Cảnh báo', zh: '警告' },
  FAIL: { vi: 'Không đạt', zh: '不合格' },
  NO_STANDARD: { vi: 'Chưa có tiêu chuẩn', zh: '无标准' },
  PENDING: { vi: 'Chờ kết quả', zh: '待结果' }
}

function Badge({ cls, children, title }: { cls: string; children: React.ReactNode; title?: string }) {
  return <span title={title} className={'inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-[11.5px] ring-1 ring-inset ' + cls}>{children}</span>
}
const fmt = (v: number | null | undefined, d = 2) => (v === null || v === undefined ? '—' : v.toFixed(d))

export function Condition() {
  const { language } = useI18n()
  const L = (vi: string, zh: string) => (language === 'zh' ? zh : vi)
  const { can } = useAuth()
  const { notify } = useToast()
  const [data, setData] = useState<ConditionResponse | null>(null)
  const [meta, setMeta] = useState<MetaResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [reloadKey, setReloadKey] = useState(0)
  const [component, setComponent] = useState('')
  const [departmentId, setDepartmentId] = useState('')
  const [level, setLevel] = useState('')
  const [multiOnly, setMultiOnly] = useState(false)
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<number | null>(null)
  const [detail, setDetail] = useState<VibrationPointDetail | null>(null)
  const [candidates, setCandidates] = useState<DetectedAbnormality[]>([])
  const [busy, setBusy] = useState(false)
  const canAbn = !DEMO_MODE && can('abnormality.edit')

  useEffect(() => {
    api<MetaResponse>('/meta').then(setMeta).catch(() => setMeta(null))
  }, [])

  useEffect(() => {
    setLoading(true)
    api<ConditionResponse>('/condition' + buildQuery({ component: component || undefined, departmentId: departmentId || undefined }))
      .then(setData)
      .catch((e) => {
        notify('error', e instanceof Error ? e.message : String(e))
        setData(null)
      })
      .finally(() => setLoading(false))
  }, [component, departmentId, reloadKey, notify])

  useEffect(() => {
    if (selected === null) {
      setDetail(null)
      setCandidates([])
      return
    }
    setDetail(null)
    api<VibrationPointDetail>('/vibration/points/' + selected).then(setDetail).catch(() => setDetail(null))
    api<{ items: DetectedAbnormality[] }>('/abnormalities/detect?limit=1')
      .then((r) => setCandidates(r.items.filter((x) => x.vibrationPointId === selected)))
      .catch(() => setCandidates([]))
  }, [selected, reloadKey])

  const points = useMemo(() => {
    if (!data) return []
    const q = search.trim().toLowerCase()
    return data.points
      .filter((p) => !level || (level === 'NONE' ? p.level === null : p.level === level))
      .filter((p) => !multiOnly || p.abnormalSignals >= 2)
      .filter((p) => !q || [p.code, p.machineCode, p.machineVi, p.machineZh, p.position, p.equipmentCode ?? ''].some((x) => x.toLowerCase().includes(q)))
      .sort((a, b) => (LEVEL_RANK[b.level ?? ''] ?? 0) - (LEVEL_RANK[a.level ?? ''] ?? 0) || b.abnormalSignals - a.abnormalSignals || (b.vibration?.max ?? 0) - (a.vibration?.max ?? 0))
  }, [data, level, multiOnly, search])

  const current = data?.points.find((p) => p.id === selected) ?? null
  const unconfirmed = data?.limits.some((l) => !l.confirmed)

  const createAbn = async (item: DetectedAbnormality) => {
    setBusy(true)
    try {
      await api('/abnormalities', {
        method: 'POST',
        body: {
          sourceType: item.sourceType,
          sampleId: null,
          vibrationPointId: item.vibrationPointId,
          measuredDate: item.testDate,
          parameterCode: item.parameterCode,
          abnormalValue: item.testValue,
          referenceStandard: item.reference ?? null,
          severity: item.severity,
          descriptionVi: item.descriptionVi ?? null,
          descriptionZh: item.descriptionZh ?? null,
          possibleCause: null,
          possibleCauseZh: null,
          recommendedInspection: item.recommendedInspection ?? null,
          recommendedInspectionZh: item.recommendedInspectionZh ?? null,
          responsibleUserId: null,
          plannedCompletionDate: null,
          actualCompletionDate: null,
          verificationResult: null,
          closedReason: null,
          status: 'OPEN'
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
  const tiles: { key: string; label: string; value: number | undefined; cls: string; onClick: () => void; active: boolean }[] = [
    { key: 'ALL', label: L('Điểm đo', '测点'), value: s?.points, cls: 'border-slate-200 bg-white', onClick: () => { setLevel(''); setMultiOnly(false) }, active: !level && !multiOnly },
    ...(['CRIT', 'WARN', 'WATCH', 'OK'] as ConditionLevel[]).map((lv) => ({
      key: lv,
      label: L(LEVEL_STYLE[lv].vi, LEVEL_STYLE[lv].zh),
      value: s ? s[lv.toLowerCase() as 'crit' | 'warn' | 'watch' | 'ok'] : undefined,
      cls: LEVEL_STYLE[lv].tile,
      onClick: () => { setLevel(level === lv ? '' : lv); setMultiOnly(false) },
      active: level === lv
    })),
    { key: 'MULTI', label: L('≥ 2 tín hiệu bất thường', '≥ 2 项信号异常'), value: s?.multiSignal, cls: 'border-violet-200 bg-violet-50/60', onClick: () => { setMultiOnly(!multiOnly); setLevel('') }, active: multiOnly },
    { key: 'NONE', label: L('Chưa có số liệu', '暂无数据'), value: s?.noData, cls: 'border-slate-200 bg-slate-50', onClick: () => { setLevel(level === 'NONE' ? '' : 'NONE'); setMultiOnly(false) }, active: level === 'NONE' }
  ]

  return (
    <div>
      <PageHeader
        title={L('Tình trạng hộp số & trạm thủy lực', '齿轮箱与液压站状态')}
        subtitle={L('Gộp rung động, ảnh nhiệt và kết quả dầu của cùng một điểm', '合并同一测点的振动、热成像与油品结果')}
        actions={
          <Link to="/thermal" className="btn-ghost">
            {L('Ảnh nhiệt', '热成像')}
            {unconfirmed && <span className="ml-1 rounded bg-amber-100 px-1 text-[10px] text-amber-800">{L('ngưỡng chờ xác nhận', '阈值待确认')}</span>}
          </Link>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        {tiles.map((t) => (
          <button key={t.key} type="button" onClick={t.onClick}
            className={'rounded-xl border p-3 text-left transition ' + t.cls + (t.active ? ' ring-2 ring-navy-500' : ' hover:shadow-sm')}>
            <p className="text-[11px] uppercase tracking-wide text-slate-500">{t.label}</p>
            <p className="mt-1 text-2xl font-semibold text-navy-900 tabular-nums">{t.value ?? '—'}</p>
          </button>
        ))}
      </div>

      <div className="card mb-4 grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label className="label-base" htmlFor="cd-comp">{L('Bộ phận', '部位')}</label>
          <select id="cd-comp" className="input-base" value={component} onChange={(e) => setComponent(e.target.value)}>
            <option value="">{L('Tất cả', '全部')} ({s ? s.gearbox + s.hydraulic : 0})</option>
            <option value="GEARBOX">{L('Hộp số giảm tốc', '减速机')}</option>
            <option value="HYDRAULIC">{L('Trạm thủy lực', '液压站')}</option>
          </select>
        </div>
        <div>
          <label className="label-base" htmlFor="cd-dept">{L('Phân xưởng', '车间')}</label>
          <select id="cd-dept" className="input-base" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
            <option value="">{L('Tất cả', '全部')}</option>
            {(meta?.filters.departments ?? []).map((d) => (
              <option key={d.id} value={d.id}>{L(d.nameVi, d.nameZh)}</option>
            ))}
          </select>
        </div>
        <div className="lg:col-span-2">
          <label className="label-base" htmlFor="cd-q">{L('Tìm máy / vị trí', '搜索设备 / 部位')}</label>
          <input id="cd-q" className="input-base" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="TBR-MIX-M03 / gearbox…" />
        </div>
      </div>

      {loading ? (
        <div className="card p-10 text-center text-sm text-slate-500">{L('Đang tải…', '加载中…')}</div>
      ) : !data || data.points.length === 0 ? (
        <EmptyState title={L('Chưa có điểm đo hộp số / trạm thủy lực', '暂无齿轮箱 / 液压站测点')} description={L('Tải file đo rung ở trang Rung động trước.', '请先在振动检测页面上传振动文件。')} />
      ) : (
        <div className={'grid gap-4 ' + (selected !== null ? 'xl:grid-cols-[minmax(0,1fr)_440px]' : '')}>
          <section className="card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-[12.5px]">
                <thead className="table-head">
                  <tr>
                    <th>{L('Điểm đo', '测点')}</th>
                    <th>{L('Rung (mm/s)', '振动 (mm/s)')}</th>
                    <th>{L('Xu hướng', '趋势')}</th>
                    <th>{L('Ảnh nhiệt', '热成像')}</th>
                    <th>{L('Dầu', '油品')}</th>
                    <th>{L('Tình trạng', '状态')}</th>
                    <th>{L('Phiếu mở', '未关闭')}</th>
                  </tr>
                </thead>
                <tbody className="table-body">
                  {points.map((p) => (
                    <PointRow key={p.id} p={p} L={L} selected={selected === p.id}
                      onSelect={() => setSelected(selected === p.id ? null : p.id)} />
                  ))}
                </tbody>
              </table>
              {points.length === 0 && <p className="p-6 text-center text-sm text-slate-400">{L('Không có điểm nào khớp bộ lọc', '没有符合筛选的测点')}</p>}
            </div>
          </section>

          {selected !== null && current && (
            <aside className="card self-start p-4">
              <div className="mb-2 flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-navy-900">{current.machineCode} · {current.position}</h3>
                  <p className="text-xs text-slate-500">
                    {L(current.departmentVi, current.departmentZh)} · {L(COMPONENT_LABEL[current.component]?.vi ?? '', COMPONENT_LABEL[current.component]?.zh ?? '')} · {current.code}
                  </p>
                </div>
                <button type="button" className="text-slate-400 hover:text-slate-700" onClick={() => setSelected(null)} aria-label="close">✕</button>
              </div>

              {detail ? <PointTrendChart detail={detail} height={250} /> : <p className="py-8 text-center text-xs text-slate-400">{L('Đang tải…', '加载中…')}</p>}

              <h4 className="mb-1 mt-3 text-xs font-semibold text-navy-900">{L('Đánh giá theo chỉ số rung', '振动指标评估')}</h4>
              {current.vibration ? (
                <ul className="space-y-1 text-xs text-slate-700">
                  <li>
                    {L('Lần đo gần nhất', '最近一次')} {current.vibration.date}: H {fmt(current.vibration.h, 3)} · V {fmt(current.vibration.v, 3)} · A {fmt(current.vibration.a, 3)} → max <b>{fmt(current.vibration.max, 3)}</b>{' '}
                    {current.vibration.grade && <Badge cls={GRADE_STYLE[current.vibration.grade as 'A'].cls}>{L(GRADE_STYLE[current.vibration.grade as 'A'].vi, GRADE_STYLE[current.vibration.grade as 'A'].zh)}</Badge>}
                  </li>
                  <li>
                    {L('So với lần trước', '较上次')}: {current.vibration.changePct === null ? '—' : (current.vibration.changePct > 0 ? '+' : '') + current.vibration.changePct + ' %'}
                    {current.vibration.rising && <b className="ml-1 text-sky-700">{L('(tăng mạnh)', '（明显上升）')}</b>}
                  </li>
                  <li>
                    {L('Độ dốc', '斜率')} ({current.vibration.series.length} {L('lần đo', '次')}): {current.vibration.slope === null ? L('cần ≥ 3 lần đo', '需 ≥ 3 次') : (current.vibration.slope > 0 ? '+' : '') + current.vibration.slope + ' mm/s/' + L('tháng', '月')}
                  </li>
                  {current.vibration.hint ? (
                    <li className="rounded-md bg-violet-50 px-2 py-1.5 text-violet-800">{L(current.vibration.hint.vi, current.vibration.hint.zh)}</li>
                  ) : (
                    <li className="text-slate-400">{L('Không có hướng rung trội rõ rệt (hoặc rung còn ở cấp A)', '无明显主导方向（或振动仍为 A 级）')}</li>
                  )}
                  <li className="text-[11px] text-slate-400">
                    {L('Gợi ý chỉ để định hướng kiểm tra; chẩn đoán lỗi bánh răng cần đo phổ / gia tốc.', '提示仅供检查方向参考；齿轮故障诊断需频谱 / 加速度测量。')}
                  </li>
                </ul>
              ) : (
                <p className="text-xs text-slate-400">THIẾU DỮ LIỆU / 数据缺失 — {L('chưa có lần đo rung', '暂无振动数据')}</p>
              )}

              <div className="mb-1 mt-4 flex items-center justify-between">
                <h4 className="text-xs font-semibold text-navy-900">{L('Ảnh nhiệt', '热成像')}</h4>
                <Link to="/thermal" className="text-[11px] text-navy-700 hover:underline">{L('Mở trang Ảnh nhiệt', '打开热成像页面')} →</Link>
              </div>
              {detail && detail.thermal.length ? (
                <table className="w-full text-[11.5px]">
                  <tbody className="divide-y divide-slate-100">
                    {[...detail.thermal].reverse().map((t) => (
                      <tr key={t.id}>
                        <td className="py-1 pr-2">{t.date}</td>
                        <td className="py-1 pr-2 tabular-nums font-medium">{fmt(t.tempMax, 1)} °C</td>
                        <td className="py-1 pr-2 text-slate-500">{t.tempAmbient !== null ? L('MT ', '环境 ') + fmt(t.tempAmbient, 1) + ' °C' : ''}</td>
                        <td className="py-1 pr-2">
                          {t.imageId && (
                            <a href={'/api/condition/thermal/images/' + t.imageId} target="_blank" rel="noreferrer" className="text-navy-700 underline">{L('Ảnh', '图片')}</a>
                          )}
                        </td>
                        <td className="py-1 text-right">

                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="text-xs text-slate-400">THIẾU DỮ LIỆU / 数据缺失 — {L('chưa nhập lần đo nhiệt nào', '尚未录入测温结果')}</p>
              )}

              <h4 className="mb-1 mt-4 text-xs font-semibold text-navy-900">{L('Bất thường & xử lý', '异常与处理')}</h4>
              <p className="text-xs text-slate-600">
                {L('Phiếu đang mở của điểm / thiết bị này', '该测点 / 设备未关闭的记录')}: <b>{current.openAbnormalities}</b>{' '}
                <Link to={"/abnormality?source=" + (current.thermal && current.thermal.level !== 'OK' ? 'THERMAL' : 'VIBRATION')} className="ml-1 text-navy-700 underline">{L('Mở trang bất thường', '打开异常页面')}</Link>
              </p>
              {candidates.length > 0 && (
                <div className="mt-2 space-y-1.5">
                  {candidates.map((c) => (
                    <div key={c.key} className="flex items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50 px-2 py-1.5 text-xs">
                      <span>{L(c.descriptionVi ?? '', c.descriptionZh ?? '')}</span>
                      {canAbn && (
                        <button type="button" className="btn-primary !px-2 !py-1 text-[11px]" disabled={busy} onClick={() => void createAbn(c)}>
                          {L('Tạo phiếu', '创建记录')}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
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

    </div>
  )
}

function PointRow({ p, L, selected, onSelect }: {
  p: ConditionPoint
  L: (vi: string, zh: string) => string
  selected: boolean
  onSelect: () => void
}) {
  const v = p.vibration
  return (
    <tr className={'cursor-pointer ' + (selected ? 'bg-navy-50/60' : 'hover:bg-slate-50')} onClick={onSelect}>
      <td>
        <span className="block font-medium text-navy-900">{p.machineCode} · {p.position}</span>
        <span className="block text-[10.5px] text-slate-400">
          {L(COMPONENT_LABEL[p.component]?.vi ?? '', COMPONENT_LABEL[p.component]?.zh ?? '')} · {L(p.departmentVi, p.departmentZh)}
        </span>
      </td>
      <td className="tabular-nums">
        {v ? (
          <>
            <b>{fmt(v.max, 2)}</b>{' '}
            {v.grade && <Badge cls={GRADE_STYLE[v.grade as 'A'].cls}>{v.grade}</Badge>}
            <span className="block text-[10.5px] text-slate-400">{v.date}{v.hint ? ' · ' + L('trội ', '主导 ') + v.hint.direction : ''}</span>
          </>
        ) : '—'}
      </td>
      <td className="tabular-nums text-[11.5px]">
        {v && v.changePct !== null ? (
          <span className={v.rising ? 'font-semibold text-sky-700' : v.changePct > 0 ? 'text-slate-700' : 'text-slate-500'}>
            {(v.changePct > 0 ? '▲ +' : '▼ ') + v.changePct + ' %'}
          </span>
        ) : '—'}
        {v && v.slope !== null && <span className="block text-[10.5px] text-slate-400">{(v.slope > 0 ? '+' : '') + v.slope} mm/s/{L('th', '月')}</span>}
      </td>
      <td className="tabular-nums">
        {p.thermal ? (
          <>
            <b>{fmt(p.thermal.tempMax, 1)} °C</b>{' '}
            {p.thermal.level && p.thermal.level !== 'OK' && <Badge cls={LEVEL_STYLE[p.thermal.level].cls}>{L(LEVEL_STYLE[p.thermal.level].vi, LEVEL_STYLE[p.thermal.level].zh)}</Badge>}
            <span className="block text-[10.5px] text-slate-400">{p.thermal.date}</span>
          </>
        ) : <span className="text-[11px] text-slate-400">{L('chưa đo', '未测')}</span>}
      </td>
      <td>
        {p.oil ? (
          <>
            <span className={p.oil.status === 'FAIL' ? 'font-semibold text-red-700' : p.oil.status === 'WARNING' ? 'font-semibold text-amber-700' : 'text-slate-600'}>
              {L(OIL_LABEL[p.oil.status]?.vi ?? p.oil.status, OIL_LABEL[p.oil.status]?.zh ?? p.oil.status)}
            </span>
            <span className="block text-[10.5px] text-slate-400">{p.oil.date}</span>
          </>
        ) : <span className="text-[11px] text-slate-400">{p.equipmentId ? L('chưa có mẫu', '无油样') : L('chưa gắn điểm dầu', '未关联油点')}</span>}
      </td>
      <td>
        {p.level ? <Badge cls={LEVEL_STYLE[p.level].cls}>{L(LEVEL_STYLE[p.level].vi, LEVEL_STYLE[p.level].zh)}</Badge> : <span className="text-[11px] text-slate-400">—</span>}
        {p.abnormalSignals >= 2 && <span className="block text-[10.5px] font-semibold text-violet-700">{p.abnormalSignals} {L('tín hiệu', '项信号')}</span>}
      </td>
      <td className="tabular-nums">{p.openAbnormalities || ''}</td>
    </tr>
  )
}
