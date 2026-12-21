import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, apiUpload, downloadFile } from '../lib/api'
import { useI18n } from '../i18n'
import { PageHeader } from '../components/PageHeader'
import { BulkDeleteDialog } from '../components/BulkDeleteDialog'
import { useAuth } from '../lib/auth'
import type { MetaResponse } from '../lib/types'
import { useToast } from '../components/Toast'
import { DEMO_MODE } from '../lib/demo'
import { todayLocal } from '../lib/maintenance'

type ResultRow = {
  key: string
  sheet: string
  rowNo: number
  source: 'LAB' | 'SUPPLIER'
  factory: string
  process: string
  equipmentCode: string
  pointVi: string
  pointZh: string | null
  oil: { code: string; kind: string; grade: number } | null
  oilProduct: string | null
  fillDate: string | null
  testDate: string | null
  values: Record<string, number | null>
  conclusion: string | null
  notes: string | null
  issues: string[]
  alreadyImported: boolean
}
type PlanRow = {
  key: string
  sheet: string
  rowNo: number
  factory: string
  process: string
  equipmentCode: string
  pointVi: string
  pointZh: string | null
  component: string
  lastChange: string | null
  cycleMonths: number | null
  nextDue: string | null
  issues: string[]
}
type Preview = { fileName: string; fileMonth: string | null; results: ResultRow[]; plan: PlanRow[] }
type Entry = { file: File; preview: Preview | null; error: string | null; done: string | null }

const usable = (r: ResultRow) => !r.alreadyImported && r.oil !== null && r.testDate !== null

/** Import of the team's own oil files / 导入油品检测、换油计划与供应商结果文件. */
export function OilImport({ embedded = false, onImported }: { embedded?: boolean; onImported?: () => void } = {}) {
  const { language } = useI18n()
  const L = (vi: string, zh: string) => (language === 'zh' ? zh : vi)
  const { notify } = useToast()
  const [entries, setEntries] = useState<Entry[]>([])
  const [supplierDate, setSupplierDate] = useState(todayLocal())
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const { can } = useAuth()
  const [clearOpen, setClearOpen] = useState(false)
  const [factories, setFactories] = useState<MetaResponse['filters']['factories']>([])
  useEffect(() => {
    api<MetaResponse>('/meta').then((m) => setFactories(m.filters.factories)).catch(() => setFactories([]))
  }, [])

  const readAll = async (files: File[]) => {
    setBusy(true)
    const out: Entry[] = []
    for (const file of files) {
      try {
        const fd = new FormData()
        fd.append('file', file)
        fd.append('fileName', file.name)
        fd.append('supplierDate', supplierDate)
        out.push({ file, preview: await apiUpload<Preview>('/oil-import/preview', fd), error: null, done: null })
      } catch (e) {
        out.push({ file, preview: null, error: e instanceof Error ? e.message : String(e), done: null })
      }
      setEntries([...out])
    }
    setBusy(false)
  }

  const commitAll = async () => {
    setBusy(true)
    const next = [...entries]
    let samples = 0
    let plan = 0
    for (let i = 0; i < next.length; i++) {
      const e = next[i]
      if (!e.preview || e.done) continue
      const results = e.preview.results.filter(usable)
      if (!results.length && !e.preview.plan.length) { next[i] = { ...e, done: L('Không có dòng mới', '无新数据') }; continue }
      try {
        const r = await api<{ samples: number; results: number; plan: number; equipment: number; skipped: number; plansCompleted?: number }>('/oil-import/commit', {
          method: 'POST',
          body: { fileName: e.preview.fileName, results, plan: e.preview.plan }
        })
        samples += r.samples
        plan += r.plan
        next[i] = {
          ...e,
          done: (r.samples ? L(r.samples + ' mẫu, ' + r.results + ' kết quả', r.samples + ' 个油样，' + r.results + ' 项结果') : '') +
            (r.plan ? L(r.plan + ' điểm kế hoạch', r.plan + ' 个计划点') : '') +
            (r.equipment ? L(' · thêm ' + r.equipment + ' thiết bị', ' · 新增 ' + r.equipment + ' 台设备') : '') +
            (r.plansCompleted ? L(' · hoàn thành ' + r.plansCompleted + ' kế hoạch kiểm nghiệm', ' · 完成 ' + r.plansCompleted + ' 条检测计划') : '') +
            (r.skipped ? L(' · bỏ qua ' + r.skipped + ' đã có', ' · 跳过 ' + r.skipped + ' 条') : '')
        }
      } catch (err) {
        next[i] = { ...e, error: err instanceof Error ? err.message : String(err) }
      }
      setEntries([...next])
    }
    setBusy(false)
    onImported?.()
    notify('success', L('Đã nhập ' + samples + ' mẫu dầu và ' + plan + ' điểm kế hoạch', '已导入 ' + samples + ' 个油样、' + plan + ' 个计划点'))
  }

  const pending = entries.some((e) => e.preview && !e.done)
  const fmtV = (v: number | null | undefined) => (v === null || v === undefined ? '—' : Math.round(v * 100) / 100)

  return (
    <div>
      {embedded ? (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-slate-500">{L('Chọn file kết quả kiểm dầu hằng tháng của bộ phận hoặc file mẫu đã điền, xem trước rồi bấm Nhập tất cả.', '选择部门月度油品检测结果文件或已填写的模板，预览后点击全部导入。')}</p>
          <button type="button" className="btn-ghost" onClick={() => void downloadFile('/oil-import/template', 'mau-nhap-kiem-dau.xlsx').catch((e) => notify('error', e instanceof Error ? e.message : String(e)))}>
            {L('Tải file mẫu Excel', '下载 Excel 模板')}
          </button>
        </div>
      ) : <PageHeader
        title={L('Nhập file kiểm dầu', '导入油品检测文件')}
        subtitle={L('Kết quả kiểm dầu hằng tháng, kết quả nhà cung ứng và kế hoạch thay dầu theo chu kỳ, đúng mẫu file Excel của bộ phận hoặc file mẫu của app', '月度油品检测结果、供应商检测结果及周期换油计划，按部门原有 Excel 格式或系统模板导入')}
        actions={DEMO_MODE ? undefined : (
          <>
            <button type="button" className="btn-ghost" onClick={() => void downloadFile('/oil-import/template', 'mau-nhap-kiem-dau.xlsx').catch((e) => notify('error', e instanceof Error ? e.message : String(e)))}>
              {L('Tải file mẫu Excel', '下载 Excel 模板')}
            </button>
            {can('sample.delete') && (
              <button type="button" className="btn-ghost border-red-200 text-red-600 hover:bg-red-50" onClick={() => setClearOpen(true)}>
                {L('Xoá kết quả kiểm dầu', '删除油品检测结果')}
              </button>
            )}
          </>
        )}
      />}
      <BulkDeleteDialog
        open={clearOpen}
        kind="oil-results"
        title={L('Xoá kết quả kiểm dầu', '删除油品检测结果')}
        what={{ vi: 'mẫu dầu', zh: '油样' }}
        factories={factories}
        onClose={() => setClearOpen(false)}
        onDone={() => setClearOpen(false)}
      />
      {DEMO_MODE ? (
        <p className="card p-6 text-sm text-slate-500">{L('Bản xem trước chỉ đọc, không nhập được file.', '预览模式为只读，无法导入。')}</p>
      ) : (
        <>
          <section className="card mb-4 grid gap-3 p-4 sm:grid-cols-[1fr_auto]">
            <div>
              <label className="label-base" htmlFor="oil-files">{L('Chọn một hoặc nhiều file .xlsx', '选择一个或多个 .xlsx 文件')}</label>
              <input id="oil-files" type="file" multiple accept=".xlsx" className="input-base" disabled={busy}
                onChange={(e) => { const f = [...(e.target.files ?? [])]; setEntries([]); if (f.length) void readAll(f) }} />
              <p className="mt-1 text-[11.5px] text-slate-500">{L('Tên file nên có tháng (vd "10月份…") để app sửa ngày bị Excel đảo ngày–tháng.', '文件名含月份（如“10月份…”）可自动纠正日月颠倒的日期。')}</p>
            </div>
            <div>
              <label className="label-base" htmlFor="oil-supdate">{L('Ngày của kết quả nhà cung ứng', '供应商结果日期')}</label>
              <input id="oil-supdate" type="date" className="input-base" value={supplierDate} max={todayLocal()} onChange={(e) => setSupplierDate(e.target.value)} disabled={busy} />
              <p className="mt-1 text-[11.5px] text-slate-500">{L('File nhà cung ứng không ghi ngày', '供应商文件未注明日期')}</p>
            </div>
          </section>

          {entries.length > 0 && (
            <section className="card overflow-hidden">
              <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 bg-slate-50 px-4 py-2">
                <h3 className="mr-auto text-sm font-semibold text-navy-900">{entries.length} {L('file', '个文件')}</h3>
                {pending && <button type="button" className="btn-primary" disabled={busy} onClick={() => void commitAll()}>{busy ? L('Đang xử lý…', '处理中…') : L('Nhập tất cả', '全部导入')}</button>}
                {!pending && !busy && (
                  <span className="text-[12px] text-slate-500">
                    <Link className="text-navy-700 underline" to="/results">{L('Xem kết quả', '查看结果')}</Link> · <Link className="text-navy-700 underline" to="/test-plan">{L('Xem kế hoạch lấy mẫu', '查看取样计划')}</Link>
                  </span>
                )}
              </div>
              <ul className="divide-y divide-slate-100">
                {entries.map((e) => {
                  const p = e.preview
                  const issues = p ? [...p.results.filter((r) => r.issues.length).map((r) => ({ k: r.key, t: r.sheet + ' · ' + L('dòng', '行') + ' ' + r.rowNo + ' · ' + r.equipmentCode + ': ' + r.issues.join('; ') })),
                    ...p.plan.filter((r) => r.issues.length).map((r) => ({ k: r.key, t: L('dòng', '行') + ' ' + r.rowNo + ' · ' + r.equipmentCode + ': ' + r.issues.join('; ') }))] : []
                  const isOpen = open === e.file.name
                  return (
                    <li key={e.file.name} className="px-4 py-3 text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-navy-900">{e.file.name}</span>
                        {p && (
                          <span className="text-[12px] text-slate-600">
                            {p.results.length > 0 && L(p.results.length + ' mẫu dầu', p.results.length + ' 个油样')}
                            {p.results.some((r) => r.alreadyImported) && L(' (' + p.results.filter((r) => r.alreadyImported).length + ' đã có)', '（' + p.results.filter((r) => r.alreadyImported).length + ' 条已存在）')}
                            {p.plan.length > 0 && L(p.plan.length + ' điểm kế hoạch thay dầu', p.plan.length + ' 个换油计划点')}
                            {p.fileMonth && ' · ' + L('tháng', '月份') + ' ' + p.fileMonth.slice(5)}
                          </span>
                        )}
                        {issues.length > 0 && <button type="button" className="text-[12px] text-amber-700 underline" onClick={() => setOpen(isOpen ? null : e.file.name)}>{issues.length} {L('dòng cần xem lại', '条需核对')}</button>}
                        {p && <button type="button" className="text-[12px] text-navy-700 underline" onClick={() => setOpen(isOpen ? null : e.file.name)}>{isOpen ? L('Ẩn', '收起') : L('Xem', '查看')}</button>}
                        {e.done && <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[11.5px] text-emerald-800">{e.done}</span>}
                        {e.error && <span className="rounded bg-red-50 px-1.5 py-0.5 text-[11.5px] text-red-700">{e.error}</span>}
                      </div>
                      {isOpen && p && (
                        <div className="mt-2 space-y-2">
                          {issues.length > 0 && (
                            <ul className="max-h-40 space-y-0.5 overflow-y-auto rounded-md border border-amber-200 bg-amber-50 p-2 text-[11.5px] text-amber-900">
                              {issues.map((x, i) => <li key={x.k + i}>{x.t}</li>)}
                            </ul>
                          )}
                          {p.results.length > 0 && (
                            <div className="max-h-64 overflow-auto rounded-md border border-slate-200">
                              <table className="w-full text-[11.5px]">
                                <thead className="table-head sticky top-0"><tr>
                                  <th>{L('Máy', '设备')}</th><th>{L('Điểm lấy mẫu', '取样点')}</th><th>{L('Dầu', '油品')}</th><th>{L('Ngày KT', '检测日期')}</th>
                                  <th className="text-right">ν40</th><th className="text-right">TAN</th><th className="text-right">{L('Nước %', '水分 %')}</th><th className="text-right">{L('Chớp cháy', '闪点')}</th><th className="text-right">NAS</th>
                                </tr></thead>
                                <tbody className="table-body">
                                  {p.results.map((r) => (
                                    <tr key={r.key + r.rowNo} className={r.alreadyImported ? 'opacity-50' : ''}>
                                      <td className="whitespace-nowrap">{r.equipmentCode}</td>
                                      <td className="max-w-[220px]">{L(r.pointVi, r.pointZh ?? r.pointVi)}</td>
                                      <td className="whitespace-nowrap">{r.oil ? 'VG' + r.oil.grade : '—'}</td>
                                      <td className="whitespace-nowrap tabular-nums">{r.testDate ?? '—'}</td>
                                      <td className="text-right tabular-nums">{fmtV(r.values.VISCOSITY_40)}</td>
                                      <td className="text-right tabular-nums">{fmtV(r.values.TAN)}</td>
                                      <td className="text-right tabular-nums">{fmtV(r.values.WATER)}</td>
                                      <td className="text-right tabular-nums">{fmtV(r.values.FLASH_POINT)}</td>
                                      <td className="text-right tabular-nums">{fmtV(r.values.NAS)}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                          {p.plan.length > 0 && (
                            <div className="max-h-64 overflow-auto rounded-md border border-slate-200">
                              <table className="w-full text-[11.5px]">
                                <thead className="table-head sticky top-0"><tr>
                                  <th>{L('Máy', '设备')}</th><th>{L('Bộ phận', '部件')}</th><th>{L('Lần thay gần nhất', '上次换油')}</th><th>{L('Chu kỳ', '周期')}</th><th>{L('Đến hạn', '到期')}</th>
                                </tr></thead>
                                <tbody className="table-body">
                                  {p.plan.slice(0, 300).map((r) => (
                                    <tr key={r.key + r.rowNo}>
                                      <td className="whitespace-nowrap">{r.equipmentCode}</td>
                                      <td className="max-w-[260px]">{L(r.pointVi, r.pointZh ?? r.pointVi)}</td>
                                      <td className="tabular-nums">{r.lastChange ?? '—'}</td>
                                      <td>{r.cycleMonths ? r.cycleMonths + ' ' + L('tháng', '个月') : '—'}</td>
                                      <td className="tabular-nums">{r.nextDue ?? '—'}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
            </section>
          )}

          <div className="mt-4 rounded-lg border border-slate-200 bg-white p-3 text-[11.5px] text-slate-500">
            <p className="mb-1 font-semibold text-slate-600">{L('App làm gì khi nhập', '导入规则')}</p>
            <ul className="list-disc space-y-0.5 pl-4">
              <li>{L('Nhận loại dầu theo khoảng độ nhớt trong file (198–242 là VG220, 288–352 là VG320, 41.4–50.6 là VG46); nếu số đo lệch hẳn sang loại khác thì theo số đo và ghi chú lại.', '按文件粘度范围识别油品（198–242 为 VG220，288–352 为 VG320，41.4–50.6 为 VG46）；实测明显属于其他牌号时按实测并标注。')}</li>
              <li>{L('Máy, điểm lấy mẫu, loại dầu chưa có sẽ được tạo mới. Ngưỡng cảnh báo / nguy hiểm của loại dầu mới là đề xuất, chỉnh trong Danh mục dầu.', '新设备、取样点、油品会自动创建；新油品的预警/危险值为建议值，可在油品目录中修改。')}</li>
              <li>{L('Nhập lại cùng file thì các mẫu đã có được bỏ qua; mẫu trùng số đo ở hai file chỉ nhập một lần.', '重复导入时已存在的油样会跳过；两个文件中数据相同的油样只导入一次。')}</li>
            </ul>
          </div>
        </>
      )}
    </div>
  )
}
