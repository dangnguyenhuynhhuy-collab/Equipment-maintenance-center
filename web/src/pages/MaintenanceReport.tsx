import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, buildQuery, downloadFile } from '../lib/api'
import { useI18n } from '../i18n'
import { PageHeader } from '../components/PageHeader'
import { useToast } from '../components/Toast'
import { useAuth } from '../lib/auth'
import { COMPONENT_LABEL, LEVEL, PROCESS_LABEL, fmt, thermalImageUrl, todayLocal, type MonthlyReport } from '../lib/maintenance'

type Mode = 'bi' | 'vi' | 'zh'
const MODE_KEY = 'emc.reportMode'

/** Monthly maintenance report in Vietnamese, Chinese or both / 中越双语设备保全月报. */
export function MaintenanceReport() {
  const { language } = useI18n()
  const L = (vi: string, zh: string) => (language === 'zh' ? zh : vi)
  const { can } = useAuth()
  const { notify } = useToast()
  const [month, setMonth] = useState(todayLocal().slice(0, 7))
  const [mode, setMode] = useState<Mode>(() => {
    try {
      const v = localStorage.getItem(MODE_KEY)
      return v === 'vi' || v === 'zh' || v === 'bi' ? v : 'bi'
    } catch {
      return 'bi'
    }
  })
  const [report, setReport] = useState<MonthlyReport | null>(null)
  const [loading, setLoading] = useState(true)
  const [copyText, setCopyText] = useState<string | null>(null)

  useEffect(() => {
    setLoading(true)
    api<MonthlyReport>('/maintenance/report/monthly' + buildQuery({ month }))
      .then(setReport)
      .catch((e) => {
        notify('error', e instanceof Error ? e.message : String(e))
        setReport(null)
      })
      .finally(() => setLoading(false))
  }, [month, notify])

  const pickMode = (m: Mode) => {
    setMode(m)
    setCopyText(null)
    try {
      localStorage.setItem(MODE_KEY, m)
    } catch {
      /* storage unavailable */
    }
  }

  // text of one item in the chosen mode, as JSX and as plain text
  const B = (vi: string, zh: string): ReactNode =>
    mode === 'vi' || vi === zh ? vi : mode === 'zh' ? zh : (<>{vi}<span className="block text-[0.92em] text-slate-500">{zh}</span></>)
  const secs = (report?.sections ?? []).filter((x) => x.section !== '—')
  const topBreakdowns = useMemo(
    () => [...(report?.breakdowns ?? [])].sort((a, b) => (b.repairHours ?? Infinity) - (a.repairHours ?? Infinity)).slice(0, 15),
    [report]
  )
  const P = (vi: string, zh: string): string => (mode === 'vi' || vi === zh ? vi : mode === 'zh' ? zh : vi + ' / ' + zh)
  const n1 = (v: number | null) => (v === null ? '—' : mode === 'zh' ? String(fmt(v)) : String(fmt(v)).replace('.', ','))
  const [y, m] = month.split('-')

  const text = useMemo(() => {
    if (!report) return ''
    const r = report
    const s = r.summary
    const out: string[] = []
    const sec = (i: number, vi: string, zh: string) => out.push('', '== ' + i + '. ' + P(vi, zh) + ' ==')
    out.push(P('BÁO CÁO BẢO TRÌ THIẾT BỊ THÁNG ' + Number(m) + '/' + y, y + '年' + Number(m) + '月设备保全月报'))
    sec(1, 'Tổng quan', '概况')
    out.push(P(
      'Ảnh nhiệt: đã đo ' + s.thermalMeasured + '/' + s.thermalPoints + ' điểm, ' + s.thermalCrit + ' nguy hiểm, ' + s.thermalWarn + ' cảnh báo. Rung động: ' + s.vibrationD + ' điểm cấp D, ' + s.vibrationC + ' điểm cấp C.',
      '红外热像：已测 ' + s.thermalMeasured + '/' + s.thermalPoints + ' 个点，危险 ' + s.thermalCrit + ' 个，警告 ' + s.thermalWarn + ' 个。振动：D 级 ' + s.vibrationD + ' 个，C 级 ' + s.vibrationC + ' 个。'
    ))
    out.push(P(
      'Sự cố: ' + s.breakdowns + ' lần, ' + n1(s.repairHours) + ' giờ sửa, MTTR ' + n1(s.mttr) + ' phút, MTBF ' + (s.mtbf ?? '—') + ' giờ.',
      '故障：' + s.breakdowns + ' 次，维修 ' + n1(s.repairHours) + ' 小时，MTTR ' + n1(s.mttr) + ' 分钟，MTBF ' + (s.mtbf ?? '—') + ' 小时。'
    ))
    sec(2, 'Ảnh nhiệt theo công đoạn', '各工序红外热像')
    r.byProcess.forEach((b) => out.push(P(b.vi + ': ' + b.measured + '/' + b.points + ' điểm đã đo, ' + b.crit + ' nguy hiểm, ' + b.warn + ' cảnh báo', b.zh + '：已测 ' + b.measured + '/' + b.points + '，危险 ' + b.crit + '，警告 ' + b.warn)))
    r.thermal.filter((t) => t.level === 'CRIT' || t.level === 'WARN').forEach((t) =>
      out.push('- ' + P(
        PROCESS_LABEL[t.process].vi + ' · ' + t.code + ' ' + t.nameVi + ': ' + n1(t.tempMax) + ' °C (ngưỡng ' + t.warnC + '/' + t.critC + ' °C). Đề xuất: ' + t.actionVi,
        PROCESS_LABEL[t.process].zh + ' · ' + t.code + ' ' + t.nameZh + '：' + n1(t.tempMax) + ' °C（阈值 ' + t.warnC + '/' + t.critC + ' °C）。建议：' + t.actionZh
      ))
    )
    sec(3, 'Rung động', '振动')
    if (!r.vibration.length) out.push(P('Không có điểm cấp C/D trong tháng.', '本月无 C/D 级测点。'))
    r.vibration.forEach((v) => out.push('- ' + v.machineCode + ' · ' + v.position + ': ' + n1(v.max) + ' mm/s (' + v.grade + '). ' + P('Đề xuất: ' + v.actionVi, '建议：' + v.actionZh)))
    sec(4, 'Sự cố', '故障')
    if (!r.breakdowns.length) out.push(P('Không có sự cố.', '无故障。'))
    secs.forEach((x) => out.push('- ' + x.section + ': ' + P(x.breakdowns + ' sự cố, ' + x.minutes + ' phút, MTTR ' + n1(x.mttr) + ' phút, MTBF ' + n1(x.mtbf) + ' giờ', x.breakdowns + ' 次，' + x.minutes + ' 分钟，MTTR ' + n1(x.mttr) + ' 分钟，MTBF ' + n1(x.mtbf) + ' 小时')))
    if (secs.length) out.push(P('Sự cố dừng lâu nhất:', '停机最长的故障：'))
    topBreakdowns.forEach((b) => out.push('- ' + b.code + ' · ' + b.equipmentCode + ' · ' + (b.repairHours === null ? P('đang xử lý', '处理中') : Math.round(b.repairHours * 60) + ' ' + P('phút', '分钟')) + ' · ' + P(b.causeVi, b.causeZh ?? b.causeVi)))
    sec(5, 'KPI 6 tháng', '近6个月 KPI')
    out.push(P('Tháng | Sự cố | Giờ sửa | MTTR (phút) | MTBF (giờ)', '月份 | 故障 | 维修小时 | MTTR（分钟） | MTBF（小时）'))
    r.kpi.forEach((k) => out.push(k.month + ' | ' + k.breakdowns + ' | ' + n1(k.repairHours) + ' | ' + n1(k.mttr) + ' | ' + (k.mtbf ?? '—')))
    sec(6, 'Kế hoạch tháng tới', '下月计划')
    if (!r.plan.length) out.push(P('Duy trì kiểm tra định kỳ.', '维持定期点检。'))
    r.plan.forEach((p, i) => out.push(i + 1 + '. ' + P(p.vi, p.zh)))
    out.push('', P('Người lập', '编制人') + ': ____________    ' + P('Trưởng bộ phận duyệt', '部门负责人审核') + ': ____________')
    return out.join('\n')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report, mode])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopyText(null)
      notify('success', L('Đã sao chép báo cáo', '已复制月报'))
    } catch {
      setCopyText(text)
      notify('error', L('Trình duyệt chặn sao chép, hãy chọn và sao chép trong ô bên dưới', '浏览器阻止复制，请在下方文本框中手动复制'))
    }
  }
  const exportXlsx = async () => {
    try {
      await downloadFile('/maintenance/report/monthly.xlsx' + buildQuery({ month, lang: mode }), 'bao-cao-bao-tri-' + month + '.xlsx')
    } catch (e) {
      notify('error', e instanceof Error ? e.message : String(e))
    }
  }

  const r = report
  const H = ({ n, vi, zh }: { n: number; vi: string; zh: string }) => (
    <h3 className="mb-2 mt-7 border-b-2 border-navy-700 pb-1.5 text-[17px] font-semibold text-navy-900">{n}. {B(vi, zh)}</h3>
  )
  const Th = ({ vi, zh }: { vi: string; zh: string }) => <th className="align-bottom">{B(vi, zh)}</th>

  return (
    <div>
      <PageHeader
        title={L('Báo cáo bảo trì tháng', '设备保全月报')}
        subtitle={L('Tự tổng hợp ảnh nhiệt, rung động, sự cố và KPI; bấm Sao chép để dán vào email hoặc Word', '自动汇总红外热像、振动、故障与 KPI；点击复制可粘贴到邮件或 Word')}
        actions={
          <>
            <input type="month" aria-label={L('Tháng', '月份')} className="input-base !w-auto" value={month} max={todayLocal().slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} />
            <div className="flex overflow-hidden rounded-lg border border-slate-200 text-sm">
              {(['bi', 'vi', 'zh'] as Mode[]).map((x) => (
                <button key={x} type="button" aria-pressed={mode === x} onClick={() => pickMode(x)}
                  className={'px-3 py-2 ' + (mode === x ? 'bg-navy-700 text-white' : 'bg-white text-slate-600 hover:bg-slate-50')}>
                  {x === 'bi' ? L('Song ngữ', '双语') : x === 'vi' ? L('Tiếng Việt', '越南语') : L('Tiếng Trung', '中文')}
                </button>
              ))}
            </div>
            <button type="button" className="btn-ghost" onClick={() => void copy()} disabled={!r}>{L('Sao chép', '复制')}</button>
            {can('report.export') && <button type="button" className="btn-primary" onClick={() => void exportXlsx()} disabled={!r}>{L('Xuất Excel', '导出 Excel')}</button>}
          </>
        }
      />

      {copyText !== null && (
        <textarea readOnly value={copyText} onFocus={(e) => e.currentTarget.select()} className="input-base mb-3 h-56 font-mono text-xs" aria-label={L('Nội dung báo cáo', '月报内容')} />
      )}

      {loading ? (
        <div className="card p-10 text-center text-sm text-slate-500">{L('Đang tải…', '加载中…')}</div>
      ) : !r ? null : (
        <article className="card max-w-5xl p-5 text-[13.5px] leading-relaxed sm:p-8">
          <h1 className="text-2xl font-semibold leading-tight text-navy-900">
            {mode === 'zh' ? y + '年' + Number(m) + '月设备保全月报' : 'Báo cáo bảo trì thiết bị tháng ' + Number(m) + '/' + y}
            {mode === 'bi' && <span className="mt-1 block text-base font-medium text-slate-500">{y}年{Number(m)}月设备保全月报</span>}
          </h1>
          <p className="mt-1 text-xs text-slate-500">{B('Lập lúc ' + new Date(r.generatedAt).toLocaleString('vi-VN'), '编制时间 ' + new Date(r.generatedAt).toLocaleString('zh-CN'))}</p>

          <H n={1} vi="Tổng quan" zh="概况" />
          <div className="mb-3 grid grid-cols-2 gap-2 md:grid-cols-4">
            {[
              { v: r.summary.thermalCrit, cls: r.summary.thermalCrit ? 'text-red-700' : '', vi: 'Điểm nhiệt nguy hiểm', zh: '热像危险点' },
              { v: r.summary.thermalWarn, cls: r.summary.thermalWarn ? 'text-amber-700' : '', vi: 'Điểm nhiệt cảnh báo', zh: '热像警告点' },
              { v: r.summary.breakdowns, cls: '', vi: 'Số sự cố', zh: '故障次数' },
              { v: r.summary.mttr === null ? '—' : n1(r.summary.mttr) + ' min', cls: '', vi: 'MTTR (phút)', zh: 'MTTR（分钟）' }
            ].map((x) => (
              <div key={x.vi} className="rounded-lg bg-slate-50 p-3">
                <b className={'block text-2xl tabular-nums ' + x.cls}>{x.v}</b>
                <span className="text-xs text-slate-500">{B(x.vi, x.zh)}</span>
              </div>
            ))}
          </div>
          <p>{B(
            'Tháng này đã đo ' + r.summary.thermalMeasured + '/' + r.summary.thermalPoints + ' điểm ảnh nhiệt: ' + r.summary.thermalCrit + ' điểm nguy hiểm, ' + r.summary.thermalWarn + ' điểm cảnh báo. Rung động có ' + r.summary.vibrationD + ' điểm cấp D và ' + r.summary.vibrationC + ' điểm cấp C.',
            '本月已测红外热像点 ' + r.summary.thermalMeasured + '/' + r.summary.thermalPoints + ' 个：危险 ' + r.summary.thermalCrit + ' 个，警告 ' + r.summary.thermalWarn + ' 个。振动 D 级 ' + r.summary.vibrationD + ' 个，C 级 ' + r.summary.vibrationC + ' 个。'
          )}</p>
          <p className="mt-1">{B(
            'Có ' + r.summary.breakdowns + ' sự cố, tổng ' + n1(r.summary.repairHours) + ' giờ sửa, MTTR ' + n1(r.summary.mttr) + ' phút, MTBF ' + (r.summary.mtbf ?? '—') + ' giờ.',
            '故障 ' + r.summary.breakdowns + ' 次，维修共 ' + n1(r.summary.repairHours) + ' 小时，MTTR ' + n1(r.summary.mttr) + ' 分钟，MTBF ' + (r.summary.mtbf ?? '—') + ' 小时。'
          )}</p>

          <H n={2} vi="Ảnh nhiệt theo công đoạn" zh="各工序红外热像" />
          <div className="mb-3 grid grid-cols-2 gap-2 md:grid-cols-4">
            {r.byProcess.map((b) => (
              <div key={b.process} className="rounded-lg border border-slate-200 p-2.5 text-xs">
                <b className="block text-sm text-navy-900">{B(b.vi, b.zh)}</b>
                {b.measured}/{b.points} {P('đã đo', '已测')}
                {b.crit > 0 && <span className="ml-1 font-semibold text-red-700">· {b.crit} {P('nguy hiểm', '危险')}</span>}
                {b.warn > 0 && <span className="ml-1 font-semibold text-amber-700">· {b.warn} {P('cảnh báo', '警告')}</span>}
              </div>
            ))}
          </div>
          {r.thermal.some((t) => t.level === 'CRIT' || t.level === 'WARN') ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {r.thermal.filter((t) => t.level === 'CRIT' || t.level === 'WARN').sort((a, b) => (a.level === 'CRIT' ? 0 : 1) - (b.level === 'CRIT' ? 0 : 1)).map((t) => (
                <figure key={t.id} className="overflow-hidden rounded-lg border border-slate-200">
                  {t.imageId ? <img src={thermalImageUrl(t.imageId)} alt={t.code} loading="lazy" className="aspect-[4/3] w-full bg-black object-cover" /> : <div className="flex aspect-[4/3] items-center justify-center bg-slate-100 text-xs text-slate-400">{P('Chưa có ảnh', '暂无图片')}</div>}
                  <figcaption className="p-2.5 text-xs">
                    <span className={'mr-1 inline-block rounded px-1.5 py-0.5 ring-1 ring-inset ' + LEVEL[t.level!].cls}>{P(LEVEL[t.level!].vi, LEVEL[t.level!].zh)}</span>
                    <b>{t.code}</b> · {P(PROCESS_LABEL[t.process].vi, PROCESS_LABEL[t.process].zh)}
                    <span className="mt-1 block">{B(t.nameVi, t.nameZh)}</span>
                    <span className="mt-1 block"><b className="tabular-nums">{n1(t.tempMax)} °C</b> · {P('ngưỡng', '阈值')} {t.warnC}/{t.critC} °C{t.change !== null && ' · ' + (t.change > 0 ? '+' : '') + n1(t.change) + ' °C'}</span>
                    <span className="mt-1 block text-slate-600">{B(t.actionVi ?? '', t.actionZh ?? '')}</span>
                  </figcaption>
                </figure>
              ))}
            </div>
          ) : <p>{B('Tất cả điểm ảnh nhiệt đã đo đều trong ngưỡng.', '所有已测热像点均在阈值内。')}</p>}
          {r.thermal.some((t) => t.tempMax === null) && (
            <p className="mt-2 text-xs text-amber-700">{B('Chưa đo trong tháng: ', '本月未测：')}{r.thermal.filter((t) => t.tempMax === null).map((t) => t.code).join(', ')}</p>
          )}
          <details className="mt-3 text-xs">
            <summary className="cursor-pointer text-navy-700">{P('Xem tất cả điểm đo', '查看全部测温点')} ({r.thermal.length})</summary>
            <div className="mt-2 overflow-x-auto">
              <table className="stack w-full text-xs">
                <thead className="table-head"><tr><Th vi="Mã" zh="编号" /><Th vi="Điểm đo" zh="测温点" /><Th vi="Loại" zh="类型" /><Th vi="Ngày" zh="日期" /><Th vi="°C" zh="°C" /><Th vi="Mức" zh="等级" /></tr></thead>
                <tbody className="table-body">
                  {r.thermal.map((t) => (
                    <tr key={t.id}>
                      <td>{t.code}</td><td>{B(t.nameVi, t.nameZh)}</td><td>{B(COMPONENT_LABEL[t.component].vi, COMPONENT_LABEL[t.component].zh)}</td>
                      <td className="tabular-nums">{t.date ?? '—'}</td><td className="tabular-nums">{n1(t.tempMax)}</td>
                      <td>{t.level ? P(LEVEL[t.level].vi, LEVEL[t.level].zh) : P('Chưa đo', '未测')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>

          <H n={3} vi="Rung động" zh="振动" />
          {r.vibration.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="table-head"><tr><Th vi="Máy" zh="设备" /><Th vi="Vị trí" zh="部位" /><Th vi="Max (mm/s)" zh="最大值 (mm/s)" /><Th vi="Cấp" zh="等级" /><Th vi="Đề xuất" zh="建议" /></tr></thead>
                <tbody className="table-body">
                  {r.vibration.map((v, i) => (
                    <tr key={i}><td>{v.machineCode}</td><td>{v.position}</td><td className="tabular-nums">{n1(v.max)}</td><td className={v.grade === 'D' ? 'font-semibold text-red-700' : 'font-semibold text-amber-700'}>{v.grade}</td><td>{B(v.actionVi, v.actionZh)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p>{B('Không có điểm rung cấp C/D trong tháng (hoặc chưa nhập số đo rung).', '本月无 C/D 级振动测点（或尚未录入振动数据）。')}</p>}

          <H n={4} vi="Sự cố" zh="故障" />
          {secs.length > 0 && (
            <div className="mb-3 overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="table-head"><tr><Th vi="Khoa" zh="科室" /><Th vi="Sự cố" zh="故障次数" /><Th vi="Phút sửa" zh="故障时间 (min)" /><Th vi="MTTR (phút)" zh="MTTR (min)" /><Th vi="Giờ chạy kế hoạch" zh="计划开动时间 (h)" /><Th vi="MTBF (h)" zh="MTBF (h)" /></tr></thead>
                <tbody className="table-body">
                  {secs.map((x) => (
                    <tr key={x.section}><td>{x.section}</td><td className="tabular-nums">{x.breakdowns}</td><td className="tabular-nums">{x.minutes.toLocaleString()}</td><td className="tabular-nums">{n1(x.mttr)}</td><td className="tabular-nums">{x.runtimeHours === null ? '—' : x.runtimeHours.toLocaleString()}</td><td className="tabular-nums">{n1(x.mtbf)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {r.breakdowns.length ? (
            <div className="overflow-x-auto">
              {r.breakdowns.length > topBreakdowns.length && <p className="mb-1 text-xs text-slate-500">{B(topBreakdowns.length + ' sự cố dừng lâu nhất trong ' + r.breakdowns.length + ' sự cố; đủ danh sách có trong file Excel và trang Sự cố', r.breakdowns.length + ' 条故障中停机最长的 ' + topBreakdowns.length + ' 条；完整清单见 Excel 文件与故障页面')}</p>}
              <table className="w-full text-xs">
                <thead className="table-head"><tr><Th vi="Mã" zh="编号" /><Th vi="Thiết bị" zh="设备" /><Th vi="Phút sửa" zh="维修分钟" /><Th vi="Nguyên nhân" zh="原因" /><Th vi="Xử lý" zh="处理" /></tr></thead>
                <tbody className="table-body">
                  {topBreakdowns.map((b) => (
                    <tr key={b.id}>
                      <td className="whitespace-nowrap">{b.code}</td><td>{b.equipmentCode}</td>
                      <td className="tabular-nums">{b.repairHours === null ? P('đang xử lý', '处理中') : Math.round(b.repairHours * 60)}</td>
                      <td>{B(b.causeVi, b.causeZh ?? b.causeVi)}</td><td>{b.actionVi || b.actionZh ? B(b.actionVi ?? '', b.actionZh ?? b.actionVi ?? '') : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p>{B('Không có sự cố trong tháng.', '本月无故障。')}</p>}

          <H n={5} vi="KPI 6 tháng" zh="近6个月 KPI" />
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="table-head"><tr><Th vi="Tháng" zh="月份" /><Th vi="Sự cố" zh="故障" /><Th vi="Giờ sửa" zh="维修小时" /><Th vi="MTTR (phút)" zh="MTTR (min)" /><Th vi="MTBF (h)" zh="MTBF (h)" /></tr></thead>
              <tbody className="table-body">
                {r.kpi.map((k) => (
                  <tr key={k.month}><td>{k.month}</td><td className="tabular-nums">{k.breakdowns}</td><td className="tabular-nums">{n1(k.repairHours)}</td><td className="tabular-nums">{n1(k.mttr)}</td><td className="tabular-nums">{k.mtbf ?? '—'}</td></tr>
                ))}
              </tbody>
            </table>
          </div>

          <H n={6} vi="Kế hoạch tháng tới" zh="下月计划" />
          {r.plan.length ? <ol className="list-decimal space-y-1 pl-5">{r.plan.map((p, i) => <li key={i}>{B(p.vi, p.zh)}</li>)}</ol> : <p>{B('Duy trì kiểm tra định kỳ.', '维持定期点检。')}</p>}

          <div className="mt-8 grid grid-cols-2 gap-4 text-sm text-slate-500">
            <div className="border-t border-slate-200 pt-2">{P('Người lập', '编制人')}: ____________</div>
            <div className="border-t border-slate-200 pt-2">{P('Trưởng bộ phận duyệt', '部门负责人审核')}: ____________</div>
          </div>

          <details className="mt-6 text-[11.5px] text-slate-500">
            <summary className="cursor-pointer">{P('Nguồn số liệu & cách tính', '数据来源与计算方法')}</summary>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">{r.sources.map((x) => <li key={x}>{x}</li>)}</ul>
          </details>
        </article>
      )}
    </div>
  )
}
