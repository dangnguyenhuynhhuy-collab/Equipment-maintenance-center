import { useRef, useState } from 'react'
import { Modal } from './Modal'
import { apiUpload } from '../lib/api'
import { useI18n } from '../i18n'
import { useToast } from './Toast'

type Preview = {
  fileName: string
  sheets: string[]
  positions: number
  matchedPositions: number
  newPositions: number
  newMachines: number
  newPoints: { sheet: string; position: string; component: string; machineKnown: boolean }[]
  months: { month: string; readings: number; added: number; changed: number; unchanged: number }[]
  latestMonth: string | null
  latestTally: { A: number; B: number; C: number; D: number }
  issues: { type: string; where: string; detail: string }[]
  issueCount: number
}

const ISSUE_TEXT: Record<string, { vi: string; zh: string }> = {
  DATE_DAY_MONTH_SWAPPED: { vi: 'Ngày bị đảo ngày/tháng, đã sửa', zh: '日期日月颠倒，已更正' },
  DATE_OUT_OF_SEQUENCE: { vi: 'Ngày không đúng thứ tự tháng', zh: '日期与月份顺序不符' },
  DIRECTIONS_NOT_3: { vi: 'Vị trí không đủ 3 hướng đo', zh: '部位测量方向不足 3 个' },
  VALUE_UNREADABLE: { vi: 'Ô không đọc được số', zh: '单元格无法识别为数值' }
}

export function VibrationImportDialog({ open, onClose, onImported }: { open: boolean; onClose: () => void; onImported: (month: string | null) => void }) {
  const { language } = useI18n()
  const L = (vi: string, zh: string) => (language === 'zh' ? zh : vi)
  const { notify } = useToast()
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const reset = () => {
    setFile(null)
    setPreview(null)
    setError(null)
    if (inputRef.current) inputRef.current.value = ''
  }
  const close = () => {
    reset()
    onClose()
  }

  const send = async <T,>(path: string) => {
    const form = new FormData()
    form.append('file', file as File)
    return apiUpload<T>(path, form)
  }

  const check = async () => {
    if (!file) {
      setError(L('Chưa chọn file', '未选择文件'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      setPreview(await send<Preview>('/vibration/import/preview'))
    } catch (e) {
      setPreview(null)
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const commit = async () => {
    setBusy(true)
    setError(null)
    try {
      const r = await send<Preview & { createdPoints: number; writtenReadings: number }>('/vibration/import/commit')
      notify('success', L(`Đã nhập ${r.writtenReadings} lần đo, ${r.createdPoints} vị trí mới`, `已导入 ${r.writtenReadings} 条检测记录，新增 ${r.createdPoints} 个部位`))
      onImported(r.latestMonth)
      close()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const p = preview
  const totals = p?.months.reduce((t, m) => ({ added: t.added + m.added, changed: t.changed + m.changed }), { added: 0, changed: 0 })
  const monthLabel = (m: string) => (language === 'zh' ? m.slice(0, 4) + ' 年 ' + Number(m.slice(5)) + ' 月' : m.slice(5) + '/' + m.slice(0, 4))

  return (
    <Modal
      open={open}
      title={L('Tải file đo rung hằng tháng', '上传每月振动检测文件')}
      subtitle={L('File Excel cùng mẫu 振动、热成像检测记录 (sheet 炼胶, TB2压出、压延 …)', '与《振动、热成像检测记录》同格式的 Excel 文件')}
      size="xl"
      onClose={close}
      footer={
        <>
          <button type="button" className="btn-ghost" onClick={close} disabled={busy}>{L('Đóng', '关闭')}</button>
          {!p ? (
            <button type="button" className="btn-primary" onClick={check} disabled={busy || !file}>
              {busy ? L('Đang đọc file…', '正在读取…') : L('Kiểm tra file', '检查文件')}
            </button>
          ) : (
            <button type="button" className="btn-primary" onClick={commit} disabled={busy}>
              {busy ? L('Đang nhập…', '正在导入…') : L('Nhập vào hệ thống', '导入系统')}
            </button>
          )}
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <div>
          <input
            ref={inputRef}
            type="file"
            accept=".xlsx"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null)
              setPreview(null)
              setError(null)
            }}
            className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-navy-50 file:px-3 file:py-1.5 file:text-navy-800"
          />
          <p className="mt-1.5 text-xs text-slate-500">
            {L(
              'Bước 1: chọn file và bấm "Kiểm tra file" để xem trước, chưa ghi gì. Bước 2: bấm "Nhập vào hệ thống". Nhập lại cùng tháng sẽ cập nhật số cũ, không tạo trùng.',
              '第 1 步：选择文件并点击“检查文件”预览，不写入数据。第 2 步：点击“导入系统”。重复导入同一月份将更新原数据，不会重复。'
            )}
          </p>
        </div>

        {error && <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-700">{error}</div>}

        {p && (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label={L('Vị trí trong file', '文件中的部位')} value={p.positions} />
              <Stat label={L('Đã có trong hệ thống', '系统已有')} value={p.matchedPositions} />
              <Stat label={L('Vị trí mới', '新部位')} value={p.newPositions} warn={p.newPositions > 0} />
              <Stat label={L('Lần đo mới / thay đổi', '新增 / 变更记录')} value={(totals?.added ?? 0) + ' / ' + (totals?.changed ?? 0)} />
            </div>

            {p.latestMonth && (
              <p className="text-[13px]">
                {L('Tháng mới nhất trong file', '文件最新月份')}: <b>{monthLabel(p.latestMonth)}</b> · A <b>{p.latestTally.A}</b> · B <b>{p.latestTally.B}</b> ·{' '}
                <span className="text-amber-700">C <b>{p.latestTally.C}</b></span> · <span className="text-red-700">D <b>{p.latestTally.D}</b></span>
                <span className="text-slate-500"> · {L('Sheet', '工作表')}: {p.sheets.join(', ')}</span>
              </p>
            )}

            <div className="overflow-auto rounded-md border border-slate-200">
              <table className="w-full text-[12.5px]">
                <thead className="bg-slate-50 text-left text-slate-600">
                  <tr>
                    <th className="px-3 py-1.5">{L('Tháng', '月份')}</th>
                    <th className="px-3 py-1.5 text-right">{L('Lần đo trong file', '文件记录数')}</th>
                    <th className="px-3 py-1.5 text-right">{L('Mới', '新增')}</th>
                    <th className="px-3 py-1.5 text-right">{L('Khác số cũ (sẽ cập nhật)', '与原数据不同（将更新）')}</th>
                    <th className="px-3 py-1.5 text-right">{L('Giữ nguyên', '不变')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {p.months.map((m) => (
                    <tr key={m.month} className={m.added || m.changed ? 'bg-emerald-50/40' : ''}>
                      <td className="px-3 py-1">{monthLabel(m.month)}</td>
                      <td className="px-3 py-1 text-right tabular-nums">{m.readings}</td>
                      <td className="px-3 py-1 text-right tabular-nums font-semibold text-emerald-700">{m.added || '—'}</td>
                      <td className={'px-3 py-1 text-right tabular-nums ' + (m.changed ? 'font-semibold text-amber-700' : '')}>{m.changed || '—'}</td>
                      <td className="px-3 py-1 text-right tabular-nums text-slate-500">{m.unchanged || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {p.newPositions > 0 && (
              <div>
                <p className="mb-1 text-[13px] font-semibold text-navy-900">
                  {L('Vị trí mới sẽ được tạo', '将新增的部位')} ({p.newPositions}
                  {p.newMachines ? L(`, trong đó ${p.newMachines} máy mới`, `，其中新设备 ${p.newMachines} 台`) : ''})
                </p>
                <p className="mb-1.5 text-xs text-slate-500">
                  {L(
                    'Vị trí mới chưa gắn với điểm dầu. Máy mới được xếp tạm theo sheet (炼胶 → Luyện kín, còn lại → Ép đùn) và có thể sửa sau.',
                    '新部位暂未关联油品点。新设备按工作表暂归车间（炼胶 → 密炼，其余 → 压出），之后可修改。'
                  )}
                </p>
                <ul className="max-h-32 list-disc overflow-auto pl-5 text-[12.5px] text-slate-700">
                  {p.newPoints.map((x, i) => (
                    <li key={i}>{x.sheet} · {x.position}{!x.machineKnown && <span className="text-amber-700"> · {L('máy mới', '新设备')}</span>}</li>
                  ))}
                </ul>
              </div>
            )}

            {p.issueCount > 0 && (
              <div>
                <p className="mb-1 text-[13px] font-semibold text-navy-900">{L('Lưu ý khi đọc file', '读取提示')} ({p.issueCount})</p>
                <ul className="max-h-32 list-disc overflow-auto pl-5 text-[12.5px] text-slate-700">
                  {p.issues.map((x, i) => (
                    <li key={i}>
                      {L(ISSUE_TEXT[x.type]?.vi ?? x.type, ISSUE_TEXT[x.type]?.zh ?? x.type)}: {x.detail} <span className="text-slate-400">({x.where})</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}

function Stat({ label, value, warn }: { label: string; value: number | string; warn?: boolean }) {
  return (
    <div className="rounded-lg border border-slate-200 px-3 py-2">
      <p className="text-[11.5px] text-slate-500">{label}</p>
      <p className={'mt-0.5 text-lg font-semibold ' + (warn ? 'text-amber-700' : 'text-navy-900')}>{value}</p>
    </div>
  )
}
