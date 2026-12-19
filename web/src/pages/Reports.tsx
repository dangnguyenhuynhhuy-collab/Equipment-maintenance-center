import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, buildQuery, downloadFile } from '../lib/api'
import type { MetaResponse } from '../lib/types'
import { useI18n } from '../i18n'
import { useAuth } from '../lib/auth'
import { PageHeader } from '../components/PageHeader'
import { EmptyState } from '../components/EmptyState'
import { IconDownload, IconReport } from '../components/Icons'
import { COMPONENT_LABEL, GRADE_STYLE } from './Vibration'

type Tally = {
  samples: number
  tested: number
  pass: number
  warning: number
  fail: number
  pending: number
  passRate: number | null
  fileMarkedPassButFail: number
  plans: number
  plansDone: number
  plansOverdue: number
  plansOpen: number
  planRate: number | null
}

type ReportSample = {
  sampleCode: string
  samplingDate: string
  departmentVi: string
  departmentZh: string
  equipmentCode: string
  equipmentVi: string
  oilVi: string
  oilZh: string
  values: Record<string, number | null>
  status: 'PASS' | 'WARNING' | 'FAIL' | 'PENDING'
  deviations: Array<{ parameterVi: string; parameterZh: string; value: number; unit: string; limit: string }>
  fileConclusion: string
}

type ReportPlan = {
  planCode: string
  month: string
  dueDate: string
  departmentVi: string
  departmentZh: string
  equipmentCode: string
  equipmentVi: string
  oilVi: string
  oilZh: string
}

type Report = {
  period: { type: 'month' | 'year'; label: string; from: string; to: string }
  scope: { factoryVi: string; factoryZh: string; departmentVi: string; departmentZh: string }
  generatedAt: string
  summary: Tally
  byMonth: Array<Tally & { month: string }>
  byDepartment: Array<Tally & { departmentVi: string; departmentZh: string }>
  abnormalSamples: ReportSample[]
  samples: ReportSample[]
  overduePlans: ReportPlan[]
  vibration: null | {
    summary: null | { points: number; measured: number; notMeasured: number; A: number; B: number; C: number; D: number; linkedToOil: number; rising: number }
    attention: Array<{
      id: number
      machineCode: string
      departmentVi: string
      departmentZh: string
      position: string
      component: string
      h: number | null
      v: number | null
      a: number | null
      max: number | null
      grade: 'A' | 'B' | 'C' | 'D' | null
      prevMax: number | null
      changePct: number | null
      equipmentCode: string | null
      oil: { sampleCode: string; date: string; status: 'PASS' | 'WARNING' | 'FAIL' | 'NO_STANDARD' | 'PENDING' } | null
    }>
    bothAbnormal: number
    byMonth: Array<{ month: string; measured: number; A: number; B: number; C: number; D: number }>
  }
  sources: Array<{ vi: string; zh: string }>
}

const STATUS: Record<ReportSample['status'], { text: string; cls: string }> = {
  PASS: { text: 'Đạt / 合格', cls: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20' },
  WARNING: { text: 'Cần theo dõi / 需关注', cls: 'bg-amber-50 text-amber-700 ring-amber-600/20' },
  FAIL: { text: 'Không đạt / 不合格', cls: 'bg-orange-50 text-orange-700 ring-orange-600/20' },
  PENDING: { text: 'Chưa có kết quả / 待出结果', cls: 'bg-slate-100 text-slate-600 ring-slate-500/20' }
}

const SCREEN_ROW_LIMIT = 100
const pct = (v: number | null) => (v === null ? '—' : v.toLocaleString('vi-VN', { maximumFractionDigits: 1 }) + ' %')
const num = (v: number | null | undefined, d = 2) =>
  v === null || v === undefined ? '—' : v.toLocaleString('vi-VN', { maximumFractionDigits: d })

function Section({ title, children, note }: { title: string; children: ReactNode; note?: string }) {
  return (
    <section className="mt-6 break-inside-avoid-page">
      <h3 className="border-b-2 border-navy-900 pb-1 text-[15px] font-semibold text-navy-900">{title}</h3>
      {note && <p className="mt-1 text-xs text-slate-500">{note}</p>}
      <div className="mt-3">{children}</div>
    </section>
  )
}

function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="overflow-x-auto print:overflow-visible">
      <table className="w-full border-collapse text-[12.5px]">
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h} className="border border-slate-300 bg-slate-100 px-2 py-1.5 text-left font-semibold text-slate-700">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="break-inside-avoid">
              {r.map((c, j) => (
                <td key={j} className="border border-slate-300 px-2 py-1 align-top">
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Kpi({ label, value, kind }: { label: string; value: ReactNode; kind: string }) {
  return (
    <div className="rounded-lg border border-slate-200 px-3 py-2.5">
      <p className="text-[11.5px] leading-tight text-slate-500">{label}</p>
      <p className="mt-1 text-xl font-semibold text-navy-900">{value}</p>
      <p className="text-[10.5px] uppercase tracking-wide text-slate-400">{kind}</p>
    </div>
  )
}

export function Reports() {
  const { language } = useI18n()
  const { can } = useAuth()
  const L = (vi: string, zh: string) => (language === 'zh' ? zh : vi)

  const [meta, setMeta] = useState<MetaResponse | null>(null)
  const [period, setPeriod] = useState<'month' | 'year'>('month')
  const [month, setMonth] = useState('')
  const [year, setYear] = useState(String(new Date().getFullYear()))
  const [factoryId, setFactoryId] = useState('')
  const [departmentId, setDepartmentId] = useState('')
  const [report, setReport] = useState<Report | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [exporting, setExporting] = useState(false)
  // optional company logo: web/public/company-logo.png, hidden when the file is absent
  const [logoOk, setLogoOk] = useState(true)

  useEffect(() => {
    api<MetaResponse>('/meta').then(setMeta).catch(() => setMeta(null))
    // default to the latest month that has samples
    api<{ items: Array<{ samplingDate: string }> }>('/samples' + buildQuery({ limit: 1 }))
      .then((data) => {
        const latest = data.items[0]?.samplingDate
        const fallback = new Date().toISOString().slice(0, 7)
        setMonth(latest ? String(latest).slice(0, 7) : fallback)
        if (latest) setYear(String(latest).slice(0, 4))
      })
      .catch(() => setMonth(new Date().toISOString().slice(0, 7)))
  }, [])

  const departments = useMemo(
    () => (meta?.filters.departments ?? []).filter((d) => !factoryId || String(d.factoryId) === factoryId),
    [meta, factoryId]
  )

  const query = useMemo(
    () =>
      buildQuery({
        period,
        value: period === 'month' ? month : year,
        factoryId: factoryId || undefined,
        departmentId: departmentId || undefined
      }),
    [period, month, year, factoryId, departmentId]
  )

  const load = useCallback(async () => {
    if (period === 'month' && !month) return
    setLoading(true)
    setError('')
    try {
      setReport(await api<Report>('/reports/period' + query))
    } catch (e) {
      setReport(null)
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [query, period, month])

  useEffect(() => {
    void load()
  }, [load])

  const exportExcel = async () => {
    if (!report) return
    setExporting(true)
    try {
      await downloadFile('/reports/period/export' + query, 'bao-cao-dau-' + report.period.label + '.xlsx')
    } finally {
      setExporting(false)
    }
  }

  const years = useMemo(() => {
    const now = new Date().getFullYear()
    return [now + 1, now, now - 1, now - 2].map(String)
  }, [])

  const r = report
  const s = r?.summary
  const periodVi = r ? (r.period.type === 'year' ? 'Năm ' + r.period.label : 'Tháng ' + r.period.label.slice(5) + '/' + r.period.label.slice(0, 4)) : ''
  const periodZh = r ? (r.period.type === 'year' ? r.period.label + ' 年' : r.period.label.slice(0, 4) + ' 年 ' + Number(r.period.label.slice(5)) + ' 月') : ''

  return (
    <div>
      <div className="print:hidden">
        <PageHeader
          title={L('Trung tâm báo cáo', '报表中心')}
          subtitle={L(
            'Báo cáo song ngữ Việt – Trung theo tháng hoặc năm, xuất Excel hoặc in / lưu PDF',
            '按月或按年生成中越双语报表，可导出 Excel 或打印 / 另存为 PDF'
          )}
          actions={
            <>
              {can('report.export') && (
                <button type="button" className="btn-ghost" onClick={exportExcel} disabled={!r || exporting}>
                  <IconDownload size={16} />
                  {exporting ? L('Đang xuất…', '导出中…') : L('Xuất Excel', '导出 Excel')}
                </button>
              )}
              <button type="button" className="btn-primary" onClick={() => window.print()} disabled={!r}>
                <IconReport size={16} />
                {L('In / Lưu PDF', '打印 / 存为 PDF')}
              </button>
            </>
          }
        />

        <div className="card mb-5 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <label className="label-base" htmlFor="rp-period">{L('Loại báo cáo', '报表类型')}</label>
            <select id="rp-period" className="input-base" value={period} onChange={(e) => setPeriod(e.target.value as 'month' | 'year')}>
              <option value="month">{L('Báo cáo tháng', '月报')}</option>
              <option value="year">{L('Báo cáo năm', '年报')}</option>
            </select>
          </div>
          <div>
            {period === 'month' ? (
              <>
                <label className="label-base" htmlFor="rp-month">{L('Tháng', '月份')}</label>
                <input id="rp-month" type="month" className="input-base" value={month} onChange={(e) => setMonth(e.target.value)} />
              </>
            ) : (
              <>
                <label className="label-base" htmlFor="rp-year">{L('Năm', '年份')}</label>
                <select id="rp-year" className="input-base" value={year} onChange={(e) => setYear(e.target.value)}>
                  {years.map((y) => (
                    <option key={y} value={y}>{y}</option>
                  ))}
                </select>
              </>
            )}
          </div>
          <div>
            <label className="label-base" htmlFor="rp-factory">{L('Nhà máy', '工厂')}</label>
            <select
              id="rp-factory"
              className="input-base"
              value={factoryId}
              onChange={(e) => {
                setFactoryId(e.target.value)
                setDepartmentId('')
              }}
            >
              <option value="">{L('Tất cả', '全部')}</option>
              {(meta?.filters.factories ?? []).map((f) => (
                <option key={f.id} value={f.id}>{L(f.nameVi, f.nameZh)}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label-base" htmlFor="rp-dept">{L('Phân xưởng', '车间')}</label>
            <select id="rp-dept" className="input-base" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
              <option value="">{L('Tất cả', '全部')}</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>{L(d.nameVi, d.nameZh)}</option>
              ))}
            </select>
          </div>
          <div className="flex items-end text-xs text-slate-500">
            {loading ? L('Đang tổng hợp…', '汇总中…') : L('Báo cáo cập nhật ngay khi đổi bộ lọc', '筛选变更后报表即时更新')}
          </div>
        </div>
      </div>

      {error && <div className="card p-4 text-sm text-red-700">{error}</div>}

      {r && s && (
        <article className="card mx-auto max-w-[1100px] p-6 print:max-w-none print:border-0 print:p-0 print:shadow-none">
          <header className="border-b border-slate-200 pb-4 text-center">
            <div className="grid grid-cols-[110px_1fr] items-center gap-3 sm:grid-cols-[180px_1fr_180px] sm:gap-4 print:grid-cols-[180px_1fr_180px]">
              <div className="flex items-center justify-start">
                {logoOk && (
                  <img
                    src="/company-logo.png"
                    alt="Company logo"
                    className="max-h-20 w-auto object-contain"
                    onError={() => setLogoOk(false)}
                  />
                )}
              </div>
              <div>
                <p className="text-xs uppercase tracking-widest text-slate-500">Jinyu Việt Nam · 设备保全部</p>
                <h2 className="mt-1 text-lg font-bold text-navy-900">BÁO CÁO KIỂM TRA DẦU BÔI TRƠN</h2>
                <h2 className="text-lg font-bold text-navy-900">润滑油检测报告</h2>
              </div>
              <div className="hidden sm:block print:block" />
            </div>
            <p className="mt-2 text-sm text-slate-700">
              {periodVi} / {periodZh} · {r.scope.factoryVi} / {r.scope.factoryZh} · {L('Phân xưởng', '车间')}: {r.scope.departmentVi} / {r.scope.departmentZh}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Kỳ dữ liệu / 数据期间: {r.period.from} → {r.period.to} · Lập lúc / 生成时间: {r.generatedAt.slice(0, 16).replace('T', ' ')}
            </p>
          </header>

          {s.samples === 0 && s.plans === 0 ? (
            <div className="py-10">
              <EmptyState title="THIẾU DỮ LIỆU / 数据缺失" description="Không có mẫu hay kế hoạch trong kỳ này / 本期无样品和计划" />
            </div>
          ) : (
            <>
              <Section title="1. Tổng hợp / 汇总">
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-6 print:grid-cols-6">
                  <Kpi label="Số mẫu / 取样数" value={s.samples} kind="Thực tế / 实际" />
                  <Kpi label="Mẫu đạt / 合格" value={s.pass} kind="Thực tế / 实际" />
                  <Kpi label="Không đạt / 不合格" value={s.fail} kind="Thực tế / 实际" />
                  <Kpi label="Tỷ lệ đạt / 合格率" value={pct(s.passRate)} kind="Thực tế / 实际" />
                  <Kpi label="Kế hoạch / 计划数" value={s.plans} kind="Kế hoạch / 计划" />
                  <Kpi label="Hoàn thành KH / 计划完成率" value={pct(s.planRate)} kind="Thực tế / 实际" />
                </div>
                <ul className="mt-3 list-disc space-y-0.5 pl-5 text-[13px] text-slate-700">
                  <li>
                    Mẫu cần theo dõi / 需关注: <b>{s.warning}</b> · Chưa có kết quả / 待出结果: <b>{s.pending}</b>
                  </li>
                  <li>
                    Kế hoạch đã hoàn thành / 已完成: <b>{s.plansDone}</b> · Quá hạn chưa làm / 逾期未完成: <b>{s.plansOverdue}</b> · Chưa đến hạn / 未到期: <b>{s.plansOpen}</b>
                  </li>
                  {s.fileMarkedPassButFail > 0 && (
                    <li className="text-orange-700">
                      <b>{s.fileMarkedPassButFail}</b> mẫu file gốc ghi 合格 nhưng số đo vượt tiêu chuẩn — cần kiểm tra lại / 原始文件记为合格但实测超标，需复核
                    </li>
                  )}
                </ul>
              </Section>

              {r.period.type === 'year' && (
                <Section title="2. Theo tháng / 按月统计">
                  <Table
                    head={['Tháng / 月份', 'Mẫu / 样品', 'Đạt / 合格', 'Không đạt / 不合格', 'Tỷ lệ đạt / 合格率', 'Kế hoạch / 计划', 'Hoàn thành / 完成', 'Quá hạn / 逾期', 'Tỷ lệ HT / 完成率']}
                    rows={r.byMonth.map((m) => [m.month, m.samples, m.pass, m.fail, pct(m.passRate), m.plans, m.plansDone, m.plansOverdue, pct(m.planRate)])}
                  />
                </Section>
              )}

              <Section title={(r.period.type === 'year' ? '3' : '2') + '. Theo phân xưởng / 按车间统计'}>
                <Table
                  head={['Phân xưởng / 车间', 'Mẫu / 样品', 'Đạt / 合格', 'Theo dõi / 关注', 'Không đạt / 不合格', 'Tỷ lệ đạt / 合格率', 'Kế hoạch / 计划', 'Hoàn thành / 完成', 'Quá hạn / 逾期', 'Tỷ lệ HT / 完成率']}
                  rows={r.byDepartment.map((d) => [
                    <span key="d">{d.departmentVi}<br /><span className="text-slate-500">{d.departmentZh}</span></span>,
                    d.samples,
                    d.pass,
                    d.warning,
                    <span key="f" className={d.fail > 0 ? 'font-semibold text-orange-700' : ''}>{d.fail}</span>,
                    pct(d.passRate),
                    d.plans,
                    d.plansDone,
                    d.plansOverdue,
                    pct(d.planRate)
                  ])}
                />
              </Section>

              <Section
                title={(r.period.type === 'year' ? '4' : '3') + '. Mẫu không đạt / cần theo dõi — 不合格 / 需关注样品'}
                note={r.abnormalSamples.length === 0 ? 'Không có mẫu bất thường trong kỳ / 本期无异常样品' : undefined}
              >
                {r.abnormalSamples.length > 0 && (
                  <Table
                    head={['Mã mẫu / 样品编号', 'Ngày lấy / 取样日期', 'Phân xưởng / 车间', 'Thiết bị / 设备', 'Loại dầu / 油品', 'Chỉ tiêu lệch / 超标项目', 'File ghi / 文件结论']}
                    rows={r.abnormalSamples.map((x) => [
                      x.sampleCode,
                      x.samplingDate,
                      <span key="d">{x.departmentVi}<br /><span className="text-slate-500">{x.departmentZh}</span></span>,
                      <span key="e">{x.equipmentCode}<br /><span className="text-slate-500">{x.equipmentVi}</span></span>,
                      <span key="o">{x.oilVi}<br /><span className="text-slate-500">{x.oilZh}</span></span>,
                      <span key="dv">
                        {x.deviations.map((d, i) => (
                          <span key={i} className="block">
                            {d.parameterVi} / {d.parameterZh}: <b className="text-orange-700">{num(d.value, 4)}</b> {d.unit} <span className="text-slate-500">(chuẩn / 标准 {d.limit})</span>
                          </span>
                        ))}
                      </span>,
                      x.fileConclusion || '—'
                    ])}
                  />
                )}
              </Section>

              <Section title={(r.period.type === 'year' ? '5' : '4') + '. Danh sách mẫu / 样品清单'}>
                <Table
                  head={['Mã mẫu / 样品编号', 'Ngày / 日期', 'Phân xưởng / 车间', 'Thiết bị / 设备', 'Loại dầu / 油品', 'Độ nhớt 40℃ / 粘度', 'TAN', 'Nước / 水分 mg/kg', 'Chớp cháy / 闪点 ℃', 'Trạng thái / 状态']}
                  rows={r.samples.map((x) => [
                    x.sampleCode,
                    x.samplingDate,
                    <span key="d">{x.departmentVi}<br /><span className="text-slate-500">{x.departmentZh}</span></span>,
                    x.equipmentCode,
                    <span key="o">{x.oilVi}<br /><span className="text-slate-500">{x.oilZh}</span></span>,
                    num(x.values.VISCOSITY_40),
                    num(x.values.TAN, 4),
                    num(x.values.WATER, 0),
                    num(x.values.FLASH_POINT, 1),
                    <span key="s" className={'inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-[11.5px] ring-1 ring-inset ' + STATUS[x.status].cls}>
                      {STATUS[x.status].text}
                    </span>
                  ])}
                />
              </Section>

              <Section
                title={(r.period.type === 'year' ? '6' : '5') + '. Kế hoạch quá hạn chưa thực hiện / 逾期未完成计划'}
                note={
                  r.overduePlans.length === 0
                    ? 'Không có kế hoạch quá hạn / 无逾期计划'
                    : r.overduePlans.length > SCREEN_ROW_LIMIT
                      ? 'Hiển thị ' + SCREEN_ROW_LIMIT + ' / ' + r.overduePlans.length + ' dòng — xem đầy đủ trong file Excel / 仅显示前 ' + SCREEN_ROW_LIMIT + ' 行，完整清单见 Excel'
                      : undefined
                }
              >
                {r.overduePlans.length > 0 && (
                  <Table
                    head={['Mã kế hoạch / 计划编号', 'Tháng / 月份', 'Hạn / 期限', 'Phân xưởng / 车间', 'Thiết bị / 设备', 'Loại dầu / 油品']}
                    rows={r.overduePlans.slice(0, SCREEN_ROW_LIMIT).map((p) => [
                      p.planCode,
                      p.month,
                      p.dueDate,
                      <span key="d">{p.departmentVi}<br /><span className="text-slate-500">{p.departmentZh}</span></span>,
                      <span key="e">{p.equipmentCode}<br /><span className="text-slate-500">{p.equipmentVi}</span></span>,
                      <span key="o">{p.oilVi}<br /><span className="text-slate-500">{p.oilZh}</span></span>
                    ])}
                  />
                )}
              </Section>
            </>
          )}

          {r.vibration && (
            <Section
              title={(r.period.type === 'year' ? '7' : '6') + '. Rung động / 振动检测'}
              note="Vận tốc rung mm/s, cấp theo giá trị lớn nhất của 3 hướng H/V/A / 振动速度 mm/s，按 H/V/A 三向最大值定级"
            >
              {r.vibration.summary ? (
                <>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                    <Kpi label="Vị trí đã đo / 已测部位" value={r.vibration.summary.measured} kind="THỰC TẾ / 实际" />
                    <Kpi label="A · Tốt / 优良" value={r.vibration.summary.A} kind="THỰC TẾ / 实际" />
                    <Kpi label="B · Đạt / 合格" value={r.vibration.summary.B} kind="THỰC TẾ / 实际" />
                    <Kpi label="C · Tạm đạt / 尚合格" value={r.vibration.summary.C} kind="THỰC TẾ / 实际" />
                    <Kpi label="D · Không đạt / 不合格" value={r.vibration.summary.D} kind="THỰC TẾ / 实际" />
                    <Kpi label="Tăng ≥ 50 % / 上升 ≥ 50 %" value={r.vibration.summary.rising} kind="THỰC TẾ / 实际" />
                  </div>
                  <ul className="mt-3 list-disc space-y-1 pl-5 text-[13px]">
                    <li>Chưa đo trong tháng / 本月未测: <b>{r.vibration.summary.notMeasured}</b> · Gắn với điểm dầu / 关联油品点: <b>{r.vibration.summary.linkedToOil}</b></li>
                    {r.vibration.bothAbnormal > 0 && (
                      <li className="text-orange-700">
                        <b>{r.vibration.bothAbnormal}</b> vị trí rung cần chú ý và mẫu dầu gần nhất của cùng thiết bị cũng bất thường — ưu tiên kiểm tra / 振动需关注且同设备最近油样异常，优先检查
                      </li>
                    )}
                  </ul>
                  <p className="mt-3 text-[13px] font-semibold text-navy-900">Vị trí cần chú ý / 需关注部位 ({r.vibration.attention.length})</p>
                  {r.vibration.attention.length === 0 ? (
                    <p className="mt-1 text-[13px] text-slate-500">Không có / 无</p>
                  ) : (
                    <div className="mt-2">
                      <Table
                        head={['Máy / 设备', 'Phân xưởng / 车间', 'Vị trí đo / 检测部位', 'H', 'V', 'A', 'Lớn nhất / 最大值', 'Cấp / 等级', 'Tháng trước / 上月', 'Thay đổi / 变化', 'Dầu cùng thiết bị / 同设备油品']}
                        rows={r.vibration.attention.map((p) => [
                          p.machineCode,
                          <span key="d">{p.departmentVi}<br /><span className="text-slate-500">{p.departmentZh}</span></span>,
                          <span key="p">{p.position}<br /><span className="text-slate-500">{COMPONENT_LABEL[p.component]?.vi} / {COMPONENT_LABEL[p.component]?.zh}</span></span>,
                          num(p.h, 3),
                          num(p.v, 3),
                          num(p.a, 3),
                          <b key="m">{num(p.max, 3)}</b>,
                          p.grade ? (
                            <span key="g" className={'inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-[11.5px] ring-1 ring-inset ' + GRADE_STYLE[p.grade].cls}>
                              {GRADE_STYLE[p.grade].vi} / {GRADE_STYLE[p.grade].zh.slice(4)}
                            </span>
                          ) : '—',
                          num(p.prevMax, 3),
                          p.changePct === null ? '—' : (p.changePct > 0 ? '+' : '') + p.changePct + ' %',
                          p.equipmentCode ? (
                            <span key="o">{p.equipmentCode}<br />{p.oil ? <span className={p.oil.status === 'FAIL' ? 'text-orange-700' : 'text-slate-500'}>{p.oil.date} · {STATUS[p.oil.status as keyof typeof STATUS]?.text ?? 'Chưa có tiêu chuẩn / 无标准'}</span> : <span className="text-slate-500">Chưa có mẫu / 暂无油样</span>}</span>
                          ) : '—'
                        ])}
                      />
                    </div>
                  )}
                </>
              ) : (
                <Table
                  head={['Tháng / 月份', 'Vị trí đã đo / 已测部位', 'A · Tốt / 优良', 'B · Đạt / 合格', 'C · Tạm đạt / 尚合格', 'D · Không đạt / 不合格']}
                  rows={r.vibration.byMonth.map((m) => [m.month, m.measured, m.A, m.B, m.C, m.D])}
                />
              )}
            </Section>
          )}

          <Section title="Nguồn số liệu và công thức / 数据来源与计算方法">
            <ul className="list-disc space-y-0.5 pl-5 text-[12px] text-slate-600">
              {r.sources.map((src) => (
                <li key={src.vi}>{src.vi} / {src.zh}</li>
              ))}
            </ul>
          </Section>

          <footer className="mt-8 hidden grid-cols-3 gap-6 text-center text-[12.5px] print:grid">
            <div>Người lập / 编制<div className="h-16" /></div>
            <div>Kiểm tra / 审核<div className="h-16" /></div>
            <div>Phê duyệt / 批准<div className="h-16" /></div>
          </footer>
        </article>
      )}

      {!r && !loading && !error && (
        <EmptyState title={L('Chưa có báo cáo', '暂无报表')} description={L('Chọn kỳ báo cáo để xem', '请选择报表期间')} />
      )}
    </div>
  )
}
