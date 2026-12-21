import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../lib/api'
import { useI18n } from '../i18n'
import { PageHeader } from '../components/PageHeader'
import { BulkDeleteDialog } from '../components/BulkDeleteDialog'
import { useAuth } from '../lib/auth'
import { DEMO_MODE } from '../lib/demo'
import type { MetaResponse } from '../lib/types'
import { EmptyState } from '../components/EmptyState'
import { useToast } from '../components/Toast'
import { OilYearPlan } from '../components/OilYearPlan'

type PlanItem = {
  id: number
  code: string
  equipmentCode: string
  factory: string
  departmentVi: string
  departmentZh: string
  nameVi: string
  nameZh: string
  component: string | null
  lastChange: string | null
  cycleMonths: number | null
  nextDue: string | null
  lastTest: string | null
  status: 'OVERDUE' | 'SOON' | 'OK' | 'UNKNOWN'
  note: string | null
}

const STATUS = {
  OVERDUE: { vi: 'Quá hạn', zh: '已逾期', cls: 'bg-red-50 text-red-700' },
  SOON: { vi: 'Trong 30 ngày', zh: '30天内到期', cls: 'bg-amber-50 text-amber-800' },
  OK: { vi: 'Chưa đến hạn', zh: '未到期', cls: 'bg-emerald-50 text-emerald-800' },
  UNKNOWN: { vi: 'Chưa rõ ngày', zh: '日期不明', cls: 'bg-slate-100 text-slate-600' }
} as const

/** Oil change plan per lubrication point / 换油计划. */
export function OilPlan({ embedded = false }: { embedded?: boolean } = {}) {
  const { language } = useI18n()
  const L = (vi: string, zh: string) => (language === 'zh' ? zh : vi)
  const { notify } = useToast()
  const [items, setItems] = useState<PlanItem[] | null>(null)
  const [status, setStatus] = useState<string>('')
  const [component, setComponent] = useState<string>('')
  const [search, setSearch] = useState('')
  const [tab, setTab] = useState<'year' | 'due'>(embedded ? 'due' : 'year')
  const { can } = useAuth()
  const [clearOpen, setClearOpen] = useState(false)
  const [reload, setReload] = useState(0)
  const [factories, setFactories] = useState<MetaResponse['filters']['factories']>([])
  useEffect(() => {
    api<MetaResponse>('/meta').then((m) => setFactories(m.filters.factories)).catch(() => setFactories([]))
  }, [])

  useEffect(() => {
    api<{ items: PlanItem[] }>('/oil-import/plan').then((r) => setItems(r.items)).catch((e) => {
      notify('error', e instanceof Error ? e.message : String(e))
      setItems([])
    })
  }, [notify, reload])

  const counts = useMemo(() => {
    const c = { OVERDUE: 0, SOON: 0, OK: 0, UNKNOWN: 0 }
    for (const x of items ?? []) c[x.status]++
    return c
  }, [items])

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (items ?? []).filter((x) =>
      (!status || x.status === status) &&
      (!component || x.component === component) &&
      (!q || [x.equipmentCode, x.nameVi, x.nameZh, x.departmentVi, x.departmentZh].some((t) => t.toLowerCase().includes(q))))
  }, [items, status, component, search])

  return (
    <div>
      {embedded ? (
        <div className="mb-3 flex flex-wrap items-center justify-end gap-2">
          <Link to="/oil-import" className="btn-ghost">{L('Nhập file kế hoạch thay dầu', '导入换油计划文件')}</Link>
          {!DEMO_MODE && can('oil_master.edit') && (
            <button type="button" className="btn-ghost border-red-200 text-red-600 hover:bg-red-50" onClick={() => setClearOpen(true)}>
              {L('Xoá kế hoạch thay dầu', '删除换油计划')}
            </button>
          )}
        </div>
      ) : <PageHeader
        title={L('Kế hoạch thay dầu', '换油计划')}
        subtitle={L('Lịch kiểm tra dầu từng tháng, lần thay dầu gần nhất, chu kỳ và ngày đến hạn của từng hộp số, trạm thủy lực', '月度油品检查计划，各减速机、液压站的上次换油、周期与到期日')}
        actions={
          <>
            <Link to="/oil-import" className="btn-ghost">{L('Nhập file kế hoạch', '导入计划文件')}</Link>
            {!DEMO_MODE && can('oil_master.edit') && (
              <button type="button" className="btn-ghost border-red-200 text-red-600 hover:bg-red-50" onClick={() => setClearOpen(true)}>
                {L('Xoá kế hoạch thay dầu', '删除换油计划')}
              </button>
            )}
          </>
        }
      />}
      <BulkDeleteDialog
        open={clearOpen}
        kind="oil-plan"
        title={L('Xoá kế hoạch thay dầu', '删除换油计划')}
        what={{ vi: 'bộ vị có kế hoạch', zh: '个部位的计划' }}
        dates={false}
        factories={factories}
        onClose={() => setClearOpen(false)}
        onDone={() => { setClearOpen(false); setReload((k) => k + 1) }}
      />

      <div className={'mb-4 flex gap-2' + (embedded ? ' hidden' : '')}>
        {([['year', L('Kế hoạch kiểm tra theo năm', '年度检查计划')], ['due', L('Hạn thay dầu', '换油到期')]] as const).map(([k, label]) => (
          <button key={k} type="button" onClick={() => setTab(k)}
            className={'rounded-full border px-3 py-1 text-[12.5px] ' + (tab === k ? 'border-navy-700 bg-navy-700 text-white' : 'border-slate-200 bg-white text-slate-700 hover:border-navy-300')}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'year' ? <OilYearPlan /> : (<>

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {(Object.keys(STATUS) as Array<keyof typeof STATUS>).map((k) => (
          <button key={k} type="button" onClick={() => setStatus(status === k ? '' : k)}
            className={'card p-4 text-left transition ' + (status === k ? 'ring-2 ring-navy-500' : 'hover:shadow-sm')}>
            <p className="text-[11px] uppercase tracking-wide text-slate-500">{L(STATUS[k].vi, STATUS[k].zh)}</p>
            <p className={'mt-1 text-2xl font-semibold tabular-nums ' + (k === 'OVERDUE' && counts[k] ? 'text-red-700' : k === 'SOON' && counts[k] ? 'text-amber-700' : 'text-navy-900')}>{items ? counts[k] : '—'}</p>
          </button>
        ))}
      </div>

      <section className="card overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 bg-slate-50 px-4 py-2">
          <h3 className="mr-auto text-sm font-semibold text-navy-900">{L('Điểm thay dầu', '换油点')}{items ? ' · ' + shown.length + '/' + items.length : ''}</h3>
          <select aria-label={L('Loại bộ phận', '部件类型')} className="input-base !w-auto !py-1 text-xs" value={component} onChange={(e) => setComponent(e.target.value)}>
            <option value="">{L('Tất cả bộ phận', '全部部件')}</option>
            <option value="GEARBOX">{L('Hộp số giảm tốc', '减速机')}</option>
            <option value="HYDRAULIC">{L('Trạm thủy lực', '液压站')}</option>
          </select>
          <input type="search" aria-label={L('Tìm', '搜索')} placeholder={L('Tìm máy, bộ phận…', '搜索设备、部件…')} className="input-base !w-48 !py-1 text-xs" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {items === null ? (
          <p className="p-8 text-center text-sm text-slate-500">{L('Đang tải…', '加载中…')}</p>
        ) : !items.length ? (
          <EmptyState title={L('Chưa có kế hoạch thay dầu', '暂无换油计划')} description={L('Vào Nhập file kiểm dầu và chọn file kế hoạch kiểm tra dầu theo chu kỳ.', '请在“导入油品检测文件”中选择周期换油计划文件。')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[12.5px]">
              <thead className="table-head">
                <tr>
                  <th>{L('Máy', '设备')}</th>
                  <th>{L('Bộ phận', '部件')}</th>
                  <th>{L('Lần thay gần nhất', '上次换油')}</th>
                  <th>{L('Chu kỳ', '周期')}</th>
                  <th>{L('Đến hạn', '到期日')}</th>
                  <th>{L('Lần kiểm dầu gần nhất', '最近检测')}</th>
                  <th>{L('Trạng thái', '状态')}</th>
                </tr>
              </thead>
              <tbody className="table-body">
                {shown.map((x) => (
                  <tr key={x.id}>
                    <td className="whitespace-nowrap">
                      <span className="block font-medium text-navy-900">{x.equipmentCode}</span>
                      <span className="block text-[10.5px] text-slate-400">{L(x.departmentVi, x.departmentZh)}</span>
                    </td>
                    <td className="max-w-[320px]">{L(x.nameVi, x.nameZh)}</td>
                    <td className="whitespace-nowrap tabular-nums">{x.lastChange ?? '—'}</td>
                    <td className="whitespace-nowrap">{x.cycleMonths ? x.cycleMonths + ' ' + L('tháng', '个月') : '—'}</td>
                    <td className="whitespace-nowrap tabular-nums">{x.nextDue ?? '—'}</td>
                    <td className="whitespace-nowrap tabular-nums">{x.lastTest ?? '—'}</td>
                    <td><span className={'rounded px-1.5 py-0.5 text-[11px] ' + STATUS[x.status].cls}>{L(STATUS[x.status].vi, STATUS[x.status].zh)}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      </>)}
    </div>
  )
}
