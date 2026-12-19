import { useMemo } from 'react'
import { CartesianGrid, ComposedChart, Legend, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { VibrationPointDetail } from '../lib/types'
import { useI18n } from '../i18n'

type Row = {
  date: string
  H?: number | null
  V?: number | null
  A?: number | null
  max?: number | null
  temp?: number | null
  oil?: string
}

/**
 * Vibration (mm/s, left axis) and thermal temperature (°C, right axis) of one
 * measuring point on one time axis; abnormal oil samples of the linked
 * equipment are drawn as vertical lines.
 */
export function PointTrendChart({ detail, height = 280, showDirections = true }: { detail: VibrationPointDetail; height?: number; showDirections?: boolean }) {
  const { language } = useI18n()
  const L = (vi: string, zh: string) => (language === 'zh' ? zh : vi)

  const data = useMemo(() => {
    const map = new Map<string, Row>()
    const at = (date: string) => {
      const row = map.get(date) ?? { date }
      map.set(date, row)
      return row
    }
    for (const r of detail.readings) Object.assign(at(r.date), { H: r.h, V: r.v, A: r.a, max: r.max })
    for (const t of detail.thermal) at(t.date).temp = t.tempMax
    for (const o of detail.oilSamples) if (o.status === 'FAIL' || o.status === 'WARNING') at(o.date).oil = o.status
    return [...map.values()].sort((a, b) => a.date.localeCompare(b.date))
  }, [detail])

  const vibMax = Math.max(0, ...detail.readings.map((r) => r.max ?? 0))
  const hasTemp = detail.thermal.length > 0
  const limit = detail.thermalLimit

  if (!data.length) return <p className="py-8 text-center text-xs text-slate-400">{L('Chưa có số liệu đo', '暂无测量数据')}</p>

  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: hasTemp ? 4 : 12, left: -14, bottom: 0 }}>
          <CartesianGrid stroke="#eef2f7" vertical={false} />
          <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} tickFormatter={(d: string) => d.slice(2, 7)} />
          <YAxis yAxisId="v" tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} domain={[0, 'auto']} unit="" />
          {hasTemp && (
            <YAxis yAxisId="t" orientation="right" tick={{ fontSize: 10, fill: '#e11d48' }} axisLine={false} tickLine={false} domain={[0, 'auto']} />
          )}
          <Tooltip
            contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #e2e8f0' }}
            formatter={(value: number, name: string) => [
              name === L('Nhiệt độ °C', '温度 °C') ? Number(value).toFixed(1) + ' °C' : Number(value).toFixed(3) + ' mm/s',
              name
            ]}
          />
          <Legend wrapperStyle={{ fontSize: 11 }} />
          {showDirections && <Line yAxisId="v" dataKey="H" stroke="#294580" strokeWidth={1.5} dot={{ r: 2 }} connectNulls />}
          {showDirections && <Line yAxisId="v" dataKey="V" stroke="#0ea5e9" strokeWidth={1.5} dot={{ r: 2 }} connectNulls />}
          {showDirections && <Line yAxisId="v" dataKey="A" stroke="#a855f7" strokeWidth={1.5} dot={{ r: 2 }} connectNulls />}
          {!showDirections && <Line yAxisId="v" dataKey="max" name="Max" stroke="#294580" strokeWidth={2} dot={{ r: 2.5 }} connectNulls />}
          {hasTemp && (
            <Line yAxisId="t" dataKey="temp" name={L('Nhiệt độ °C', '温度 °C')} stroke="#e11d48" strokeWidth={2} strokeDasharray="5 3" dot={{ r: 3 }} connectNulls />
          )}
          <ReferenceLine yAxisId="v" y={2.25} ifOverflow="extendDomain" stroke="#0284c7" strokeDasharray="4 4" label={{ value: 'A/B 2.25', position: 'insideTopLeft', fontSize: 9, fill: '#0284c7' }} />
          {vibMax > 2 && <ReferenceLine yAxisId="v" y={5.6} ifOverflow="extendDomain" stroke="#d97706" strokeDasharray="4 4" label={{ value: 'B/C 5.6', position: 'insideTopLeft', fontSize: 9, fill: '#d97706' }} />}
          {vibMax > 5 && <ReferenceLine yAxisId="v" y={14} ifOverflow="extendDomain" stroke="#dc2626" strokeDasharray="4 4" label={{ value: 'C/D 14', position: 'insideTopLeft', fontSize: 9, fill: '#dc2626' }} />}
          {hasTemp && limit && (
            <ReferenceLine yAxisId="t" y={limit.warnC} ifOverflow="extendDomain" stroke="#f43f5e" strokeOpacity={0.5} label={{ value: limit.warnC + '°C', position: 'insideTopRight', fontSize: 9, fill: '#f43f5e' }} />
          )}
          {data
            .filter((r) => r.oil)
            .map((r) => (
              <ReferenceLine
                key={'oil' + r.date}
                yAxisId="v"
                x={r.date}
                stroke={r.oil === 'FAIL' ? '#dc2626' : '#f59e0b'}
                strokeWidth={1.5}
                label={{ value: L('Dầu', '油'), position: 'top', fontSize: 9, fill: r.oil === 'FAIL' ? '#dc2626' : '#b45309' }}
              />
            ))}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}
