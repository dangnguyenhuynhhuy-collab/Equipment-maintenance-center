import { useEffect, useMemo, useState } from 'react'
import { api, buildQuery, downloadFile } from '../lib/api'
import { useI18n } from '../i18n'
import { useToast } from './Toast'
import { todayLocal } from '../lib/maintenance'

type Row = {
  pointId: number
  factory: string
  process: string
  equipmentCode: string
  nameVi: string
  nameZh: string
  component: string | null
  lastChange: string | null
  cycleMonths: number | null
  nextDue: string | null
  plan: Record<string, string[]>
  actual: Record<string, string[]>
  done: Record<string, boolean>
  changed: number | null
  overdue: boolean
  noDate: boolean
}

const PROCESS: Record<string, { vi: string; zh: string }> = {
  MIX: { vi: 'Luyện su', zh: '密炼' },
  PREP: { vi: 'Ép đùn', zh: '压出' },
  BLD: { vi: 'Thành hình', zh: '成型' },
  VULC: { vi: 'Lưu hóa', zh: '硫化' }
}

/** Month-by-month inspection plan of one year, like the plan files (计划 / 实际). */
export function OilYearPlan() {
  const { language } = useI18n()
  const L = (vi: string, zh: string) => (language === 'zh' ? zh : vi)
  const { notify } = useToast()
  const thisYear = Number(todayLocal().slice(0, 4))
  const [year, setYear] = useState(thisYear)
  const [factory, setFactory] = useState('')
  const [rows, setRows] = useState<Row[] | null>(null)
  const [source, setSource] = useState<'plan' | 'cycle' | null>(null)
  const [onlyPlanned, setOnlyPlanned] = useState(true)
  const [search, setSearch] = useState('')

  useEffect(() => {
    setRows(null)
    api<{ rows: Row[]; source?: 'plan' | 'cycle' }>('/oil-import/plan/year' + buildQuery({ year, factory: factory || undefined }))
      .then((r) => { setRows(r.rows); setSource(r.source ?? null) })
      .catch((e) => { notify('error', e instanceof Error ? e.message : String(e)); setRows([]) })
  }, [year, factory, notify])

  const today = todayLocal()
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (rows ?? []).filter((r) =>
      (!onlyPlanned || Object.keys(r.plan).length > 0 || Object.keys(r.actual).length > 0) &&
      (!q || [r.equipmentCode, r.nameVi, r.nameZh].some((t) => t.toLowerCase().includes(q))))
  }, [rows, onlyPlanned, search])

  const stats = useMemo(() => {
    let planned = 0, done = 0, missed = 0
    for (const r of rows ?? []) {
      for (const [m, ds] of Object.entries(r.plan)) {
        planned += ds.length
        if (r.done[m]) done += ds.length
        else if (ds[0] < today) missed += ds.length
      }
    }
    return { planned, done, missed, noDate: (rows ?? []).filter((r) => r.noDate).length }
  }, [rows, today])

  const exportXlsx = () =>
    void downloadFile('/oil-import/plan/year.xlsx' + buildQuery({ year, factory: factory || undefined }), 'ke-hoach-kiem-tra-dau-' + year + (factory ? '-' + factory : '') + '.xlsx')
      .catch((e) => notify('error', e instanceof Error ? e.message : String(e)))

  const proc = (r: Row) => {
    const p = PROCESS[r.process.split('-')[1] ?? '']
    return r.factory + ' ' + (p ? L(p.vi, p.zh) : '')
  }

  return (
    <section className="card overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 bg-slate-50 px-4 py-2">
        <h3 className="mr-auto text-sm font-semibold text-navy-900">
          {L('Kế hoạch lấy mẫu dầu năm', '年度油品取样计划')} {year}
          {source && (
            <span className="ml-2 text-[11px] font-normal text-slate-500">
              {source === 'plan'
                ? L('· theo kế hoạch lấy mẫu đã nhập', '· 按已导入的取样计划')
                : L('· năm này chưa có kế hoạch lấy mẫu, đang tính theo chu kỳ thay dầu', '· 本年度暂无取样计划，按换油周期推算')}
            </span>
          )}
          {rows && <span className="ml-2 font-normal text-slate-500">· {L(stats.planned + ' lượt đến hạn, ' + stats.done + ' đã có mẫu, ' + stats.missed + ' chưa lấy mẫu', stats.planned + ' 次到期，' + stats.done + ' 次已取样，' + stats.missed + ' 次未取样')}</span>}
        </h3>
        <select aria-label={L('Năm', '年份')} className="input-base !w-auto !py-1 text-xs" value={year} onChange={(e) => setYear(Number(e.target.value))}>
          {[thisYear - 1, thisYear, thisYear + 1].map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
        <select aria-label={L('Xưởng', '工厂')} className="input-base !w-auto !py-1 text-xs" value={factory} onChange={(e) => setFactory(e.target.value)}>
          <option value="">TBR + PCR</option>
          <option value="TBR">TBR</option>
          <option value="PCR">PCR</option>
        </select>
        <label className="flex items-center gap-1 text-xs text-slate-600">
          <input type="checkbox" checked={onlyPlanned} onChange={(e) => setOnlyPlanned(e.target.checked)} />
          {L('Chỉ điểm có lịch trong năm', '仅显示本年有计划的点')}
        </label>
        <input type="search" aria-label={L('Tìm', '搜索')} placeholder={L('Tìm máy, bộ phận…', '搜索设备、部件…')} className="input-base !w-40 !py-1 text-xs" value={search} onChange={(e) => setSearch(e.target.value)} />
        <button type="button" className="btn-ghost !py-1 text-xs" onClick={exportXlsx}>{L('Xuất Excel', '导出 Excel')}</button>
      </div>
      {rows === null ? (
        <p className="p-8 text-center text-sm text-slate-500">{L('Đang tải…', '加载中…')}</p>
      ) : !rows.length ? (
        <p className="p-8 text-center text-sm text-slate-500">{L('Chưa có kế hoạch. Hãy nhập file kế hoạch kiểm tra dầu theo chu kỳ ở trang Nhập file kiểm dầu.', '暂无计划，请先导入周期油品检查计划文件。')}</p>
      ) : (
        <div className="max-h-[70vh] overflow-auto">
          <table className="w-full text-[12px]">
            <thead className="table-head sticky top-0 z-10">
              <tr>
                <th>{L('Máy / bộ phận', '设备 / 部件')}</th>
                <th>{L('Chu kỳ', '周期')}</th>
                <th />
                {Array.from({ length: 12 }, (_, i) => <th key={i} className="w-9 text-center">{L('T' + (i + 1), (i + 1) + '月')}</th>)}
              </tr>
            </thead>
            <tbody className="table-body">
              {shown.map((r) => (
                <tr key={r.pointId}>
                  <td className="max-w-[300px]">
                    <span className="font-medium text-navy-900">{r.equipmentCode}</span> <span className="text-[10.5px] text-slate-400">{proc(r)}</span>
                    <span className="block text-[11px] text-slate-600">{L(r.nameVi, r.nameZh)}</span>
                  </td>
                  <td className="whitespace-nowrap text-[11px] text-slate-600">
                    {r.cycleMonths ? r.cycleMonths + ' ' + L('tháng', '个月') : '—'}
                    <span className="block text-slate-400">{r.lastChange ? L('thay ', '换 ') + r.lastChange : r.noDate ? L('chưa có ngày', '无日期') : ''}</span>
                  </td>
                  <td className="whitespace-nowrap text-[10.5px] text-slate-400">
                    <span className="block">{L('KH', '计划')}</span><span className="block">{L('TT', '实际')}</span>
                  </td>
                  {Array.from({ length: 12 }, (_, i) => {
                    const m = String(i + 1)
                    const p = r.plan[m]
                    const a = r.actual[m]
                    const ok = Boolean(p?.length && r.done[m])
                    const late = Boolean(p?.length && !ok && p[0] < today)
                    return (
                      <td key={m} className="p-0.5 text-center align-middle">
                        <span title={p?.join(', ')} className={'block rounded-t px-0.5 text-[10.5px] tabular-nums ' + (ok ? 'bg-emerald-100 text-emerald-800' : late ? 'bg-red-100 text-red-700' : p?.length ? 'bg-sky-100 text-sky-900' : '') + (r.changed === i + 1 ? ' ring-1 ring-inset ring-navy-400' : '')}>
                          {p?.length ? p.map((d) => d.slice(8, 10)).join(',') : '\u00a0'}
                        </span>
                        <span title={a?.join(', ')} className={'block rounded-b px-0.5 text-[10.5px] tabular-nums ' + (a?.length ? 'bg-emerald-50 text-emerald-800' : '')}>
                          {a?.length ? '✓' + a.map((d) => d.slice(8, 10)).join(',') : '\u00a0'}
                        </span>
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="border-t border-slate-100 px-4 py-2 text-[11px] text-slate-500">
            {L('Hàng KH: ngày đến hạn kiểm tra = lần thay dầu gần nhất + chu kỳ. Xanh dương: chưa đến hạn; xanh lá: đã có mẫu từ 60 ngày trước đến 30 ngày sau hạn; đỏ: quá hạn chưa có mẫu. Hàng TT: ngày lấy mẫu thực tế. Viền: tháng thay dầu.', '计划行：到期日 = 上次换油 + 周期；蓝色未到期，绿色到期前60天至后30天内已取样，红色已过期未取样。实际行：取样日期。边框：换油月份。')}
            {stats.noDate > 0 && ' ' + L(stats.noDate + ' điểm chưa có ngày thay dầu nên chưa tính được lịch.', stats.noDate + ' 个点无换油日期，无法排程。')}
          </p>
        </div>
      )}
    </section>
  )
}
