/**
 * Oil condition analysis rules / 油品状态分析规则.
 *
 * The analysis never invents a limit: every signal is derived from the
 * standard configured for the oil of the sample (oil_standards) and from the
 * real measurement history. A single parameter is never enough to declare
 * that the oil must be replaced - the overall verdict counts the signals.
 */
import { classifyValue, type ConditionStatus, type StandardBounds } from './status.js'

export type AnalysisSeverity = 'YELLOW' | 'ORANGE' | 'RED'

export type AnalysisSignal = {
  parameterCode: string
  parameterNameVi: string
  parameterNameZh: string
  unit: string | null
  severity: AnalysisSeverity
  value: number | null
  limitMin: number | null
  limitMax: number | null
  direction: 'ABOVE' | 'BELOW' | 'RISING' | 'FALLING' | null
  titleVi: string
  titleZh: string
  detailVi: string
  detailZh: string
  recommendationVi: string
  recommendationZh: string
}

export type ResultForAnalysis = {
  parameterCode: string
  parameterNameVi: string
  parameterNameZh: string
  testValue: number | null
  unit: string | null
  limitMin: number | null
  limitMax: number | null
  warnMin: number | null
  warnMax: number | null
  critMin: number | null
  critMax: number | null
}

/** The five parameters the trend module must follow (master prompt MODULE 09). */
export const TRACKED_PARAMETERS = [
  {
    code: 'VISCOSITY_40',
    nameVi: 'Độ nhớt động ở 40°C',
    nameZh: '40°C 运动粘度',
    unit: 'mm²/s',
    noteVi: 'Độ nhớt được so sánh với cấp độ nhớt và nhiệt độ tham chiếu của dầu.',
    noteZh: '粘度应与油品粘度等级及参考温度对应比较。'
  },
  {
    code: 'WATER',
    nameVi: 'Hàm lượng nước',
    nameZh: '水分含量',
    unit: '%',
    noteVi: 'Đánh giá theo đúng đơn vị (%) và phương pháp kiểm nghiệm đã cấu hình.',
    noteZh: '按已配置的单位（%）与检测方法评估。'
  },
  {
    code: 'NAS',
    nameVi: 'Mã độ sạch NAS',
    nameZh: 'NAS 清洁度等级',
    unit: '-',
    noteVi: 'NAS càng lớn thể hiện mức nhiễm bẩn hạt càng cao.',
    noteZh: 'NAS 数值越大表示颗粒污染越严重。'
  },
  {
    code: 'TAN',
    nameVi: 'Chỉ số acid (TAN)',
    nameZh: '酸值 (TAN)',
    unit: 'mgKOH/g',
    noteVi: 'TAN tăng dần là dấu hiệu dầu bị oxy hóa, cần kết hợp với thông số khác.',
    noteZh: 'TAN 持续升高提示油品氧化，需结合其他参数判断。'
  },
  {
    code: 'ISO4406_18',
    nameVi: 'ISO 4406 (≥4µm)',
    nameZh: 'ISO 4406 (≥4µm)',
    unit: '-',
    noteVi: 'Số cấp độ hạt theo ISO 4406, giá trị lớn hơn là nhiễm bẩn nặng hơn.',
    noteZh: 'ISO 4406 颗粒污染等级，数值越大污染越严重。'
  }
] as const

type ParameterRule = {
  topicVi: string
  topicZh: string
  causeVi: string
  causeZh: string
  inspectVi: string
  inspectZh: string
  risingVi: string
  risingZh: string
}

const PARAMETER_RULES: Record<string, ParameterRule> = {
  WATER: {
    topicVi: 'Nghi do nước xâm nhập',
    topicZh: '疑似水分侵入',
    causeVi: 'Nước xâm nhập từ hệ thống làm mát, bể dầu không kín hoặc dầu bị trộn lẫn.',
    causeZh: '冷却系统渗水、油箱密封不良或油品混油。',
    inspectVi: 'Kiểm tra van xả nước, độ kín bể dầu và hệ thống làm mát; lấy mẫu lại sau 2 tuần.',
    inspectZh: '检查排水阀、油箱密封及冷却系统；两周后重新取样。',
    risingVi: 'Hàm lượng nước tăng liên tục giữa hai lần kiểm nghiệm.',
    risingZh: '两次检测之间水分含量持续上升。'
  },
  NAS: {
    topicVi: 'Nhiễm bẩn hạt (mã độ sạch NAS)',
    topicZh: '颗粒污染 (NAS 清洁度)',
    causeVi: 'Nhiễm bẩn rắn từ môi trường sản xuất, cửa bảo trì không vệ sinh hoặc lọc không kín.',
    causeZh: '生产环境固体污染物侵入、维修开口未清洁或过滤密封不良。',
    inspectVi: 'Kiểm tra bộ lọc, thay lọc và kiểm tra lại hạt nhiễm bằng phổ tử sắc.',
    inspectZh: '检查并更换滤芯，使用光谱法复检颗粒污染。',
    risingVi: 'Mã độ sạch NAS tăng so với lần kiểm nghiệm trước.',
    risingZh: 'NAS 清洁度较上次检测变差。'
  },
  ISO4406_18: {
    topicVi: 'Nhiễm bẩn hạt theo ISO 4406',
    topicZh: 'ISO 4406 颗粒污染',
    causeVi: 'Nhiễm bẩn rắn do quá trình bảo trì hoặc môi trường sản xuất.',
    causeZh: '维修过程或生产环境造成的固体污染。',
    inspectVi: 'Kiểm tra hệ thống lọc và vệ sinh khu vực bảo trì, lấy mẫu đối chiếu.',
    inspectZh: '检查过滤系统并清洁维修区域，取样对比。',
    risingVi: 'Cấp độ hạt ISO 4406 tăng so với lần kiểm nghiệm trước.',
    risingZh: 'ISO 4406 颗粒等级较上次检测上升。'
  },
  VISCOSITY_40: {
    topicVi: 'Độ nhớt lệch khỏi cấp độ',
    topicZh: '运动粘度偏离等级',
    causeVi: 'Dầu bị loãng hoá do nhiễm nước/nghiên nhiên liệu, hoặc đặc lại do cặn nhiên liệu và oxy hóa.',
    causeZh: '油品被水或燃料稀释，或因油泥与氧化而变稠。',
    inspectVi: 'Đối chiếu cấp độ nhớt dầu tại thiết bị, kiểm tra phụ kiện có rò rỉ nhiên liệu và lấy mẫu lại.',
    inspectZh: '核对设备油品粘度等级，检查燃料泄漏部件并重新取样。',
    risingVi: 'Độ nhớt tăng so với lần kiểm nghiệm trước.',
    risingZh: '运动粘度较上次检测上升。'
  },
  TAN: {
    topicVi: 'Tăng chỉ số acid (oxy hóa)',
    topicZh: '酸值升高 (氧化)',
    causeVi: 'Dầu bị oxy hóa do nhiệt độ vận hành vượt khuyến nghị hoặc thời gian sử dụng quá dài.',
    causeZh: '运行温度超过推荐值或使用时间过长导致油品氧化。',
    inspectVi: 'Đo nhiệt độ vùng làm việc, kiểm tra hệ thống làm mát và đánh giá thời gian thay dầu.',
    inspectZh: '测量工作区温度，检查冷却系统并评估换油周期。',
    risingVi: 'Chỉ số acid tăng so với lần kiểm nghiệm trước.',
    risingZh: '酸值较上次检测上升。'
  },
  OXIDATION: {
    topicVi: 'Độ oxy hóa tăng',
    topicZh: '氧化值升高',
    causeVi: 'Nhiệt độ vận hành cao, thời gian sử dụng quá dài hoặc thiếu chất chống oxy hóa.',
    causeZh: '运行温度高、使用时间过长或抗氧化剂不足。',
    inspectVi: 'Kiểm tra điều kiện vận hành và thời gian thay dầu thực tế.',
    inspectZh: '检查运行条件与实际换油周期。',
    risingVi: 'Độ oxy hóa tăng so với lần kiểm nghiệm trước.',
    risingZh: '氧化值较上次检测上升。'
  },
  SLUDGE: {
    topicVi: 'Lắng cặn tăng',
    topicZh: '油泥增加',
    causeVi: 'Dầu bị oxy hóa và nhiễm bẩn, hệ thống làm mát hoặc xả cặn không hiệu quả.',
    causeZh: '油品氧化污染，冷却或排泥系统效果不佳。',
    inspectVi: 'Kiểm tra hệ thống xả cặn, bộ lọc và điều kiện làm mát.',
    inspectZh: '检查排泥系统、过滤器及冷却条件。',
    risingVi: 'Hàm lượng cặn tăng so với lần kiểm nghiệm trước.',
    risingZh: '油泥含量较上次检测上升。'
  },
  WEAR_FE: {
    topicVi: 'Kim loại mòn tăng',
    topicZh: '磨损金属升高',
    causeVi: 'Cánh trộn/đầu đùn mòn, lắp ghép lỏng hoặc thiếu bôi trơn.',
    causeZh: '混炼桨或机头磨损、装配松动或润滑不足。',
    inspectVi: 'Kiểm tra khe hở chi tiết và thay thế linh kiện mòn, kiểm tra lại giá trị sau sửa chữa.',
    inspectZh: '检查配合间隙并更换磨损件，修复后复测。',
    risingVi: 'Hàm lượng kim loại mòn tăng so với lần kiểm nghiệm trước.',
    risingZh: '磨损金属含量较上次检测上升。'
  }
}

const GENERIC_RULE: ParameterRule = {
  topicVi: 'Chỉ tiêu vượt giới hạn cho phép',
  topicZh: '参数超出允许范围',
  causeVi: 'Giá trị vượt giới hạn cho phép đã cấu hình cho loại dầu này.',
  causeZh: '数值超出该油品已配置的允许范围。',
  inspectVi: 'Kiểm tra lại điều kiện vận hành của thiết bị và lấy mẫu đối chiếu.',
  inspectZh: '检查设备运行条件并取样对比。',
  risingVi: 'Giá trị tăng liên tục so với lần kiểm nghiệm trước.',
  risingZh: '数值较上次检测持续上升。'
}

export function severityOf(condition: ConditionStatus): AnalysisSeverity | null {
  if (condition === 'RED') return 'RED'
  if (condition === 'ORANGE') return 'ORANGE'
  if (condition === 'YELLOW') return 'YELLOW'
  return null
}

/**
 * Builds the analysis signals of one measurement set.
 * previousValues holds the values of the previous test round of the same
 * equipment and is used to detect rising / falling trends.
 */
export function buildSignals(
  results: ResultForAnalysis[],
  previousValues: Record<string, number | null> = {}
): AnalysisSignal[] {
  const signals: AnalysisSignal[] = []

  for (const result of results) {
    if (result.testValue === null) continue
    const bounds: StandardBounds = {
      limitMin: result.limitMin,
      limitMax: result.limitMax,
      warnMin: result.warnMin,
      warnMax: result.warnMax,
      critMin: result.critMin,
      critMax: result.critMax
    }
    const condition = classifyValue(result.testValue, bounds)
    const severity = severityOf(condition)
    const rule = PARAMETER_RULES[result.parameterCode] ?? GENERIC_RULE
    const previous = previousValues[result.parameterCode]
    const hasPrevious = previous !== null && previous !== undefined

    if (severity) {
      const aboveLimit = result.limitMax !== null && result.testValue > result.limitMax
      const belowLimit = result.limitMin !== null && result.testValue < result.limitMin
      const aboveWarn = result.warnMax !== null && result.testValue > result.warnMax
      const belowWarn = result.warnMin !== null && result.testValue < result.warnMin
      const direction = aboveLimit || aboveWarn ? 'ABOVE' : belowLimit || belowWarn ? 'BELOW' : null
      const warningBand = !aboveLimit && !belowLimit
      signals.push({
        parameterCode: result.parameterCode,
        parameterNameVi: result.parameterNameVi,
        parameterNameZh: result.parameterNameZh,
        unit: result.unit,
        severity,
        value: result.testValue,
        limitMin: result.limitMin,
        limitMax: result.limitMax,
        direction,
        titleVi: warningBand ? rule.topicVi + ' (vùng cảnh báo)' : rule.topicVi,
        titleZh: warningBand ? rule.topicZh + '（预警区间）' : rule.topicZh,
        detailVi:
          'Giá trị ' +
          result.testValue +
          (result.unit ? ' ' + result.unit : '') +
          (warningBand
            ? ' vượt ngưỡng cảnh báo nhưng chưa vượt giới hạn cho phép ('
            : ' vượt giới hạn cho phép (') +
          (result.limitMin ?? '-') +
          ' ~ ' +
          (result.limitMax ?? '-') +
          ').',
        detailZh:
          '实测值 ' +
          result.testValue +
          (result.unit ? ' ' + result.unit : '') +
          (warningBand ? ' 超出预警阈值但未超出允许范围 (' : ' 超出允许范围 (') +
          (result.limitMin ?? '-') +
          ' ~ ' +
          (result.limitMax ?? '-') +
          ')。',
        recommendationVi: rule.inspectVi + ' Nguyên nhân có thể: ' + rule.causeVi,
        recommendationZh: rule.inspectZh + ' 可能原因：' + rule.causeZh
      })
      continue
    }

    if (hasPrevious && previous !== null) {
      const previousCondition = classifyValue(previous, bounds)
      const delta = result.testValue - previous
      const relative = previous === 0 ? 0 : Math.abs(delta / previous)
      const worsening =
        (previousCondition === 'GREEN' && condition === 'YELLOW') ||
        (previousCondition === 'YELLOW' && (condition === 'ORANGE' || condition === 'RED'))
      if (worsening) {
        signals.push({
          parameterCode: result.parameterCode,
          parameterNameVi: result.parameterNameVi,
          parameterNameZh: result.parameterNameZh,
          unit: result.unit,
          severity: 'YELLOW',
          value: result.testValue,
          limitMin: result.limitMin,
          limitMax: result.limitMax,
          direction: delta >= 0 ? 'RISING' : 'FALLING',
          titleVi: rule.topicVi + ' (diễn biến xấu)',
          titleZh: rule.topicZh + '（趋势恶化）',
          detailVi:
            rule.risingVi +
            ' Giá trị ' +
            previous +
            ' → ' +
            result.testValue +
            (result.unit ? ' ' + result.unit : '') +
            '.',
          detailZh:
            rule.risingZh +
            ' 数值 ' +
            previous +
            ' → ' +
            result.testValue +
            (result.unit ? ' ' + result.unit : '') +
            '。',
          recommendationVi:
            rule.inspectVi + ' Theo dõi thêm một chu kỳ để xác nhận xu hướng.',
          recommendationZh: rule.inspectZh + ' 建议再观察一个周期以确认趋势。'
        })
        continue
      }
      if (relative >= 0.25 && delta > 0) {
        signals.push({
          parameterCode: result.parameterCode,
          parameterNameVi: result.parameterNameVi,
          parameterNameZh: result.parameterNameZh,
          unit: result.unit,
          severity: 'YELLOW',
          value: result.testValue,
          limitMin: result.limitMin,
          limitMax: result.limitMax,
          direction: 'RISING',
          titleVi: rule.topicVi + ' (đang tăng)',
          titleZh: rule.topicZh + '（呈上升趋势）',
          detailVi:
            'Giá trị tăng ' +
            Math.round(relative * 100) +
            '% so với lần kiểm nghiệm trước (' +
            previous +
            ' → ' +
            result.testValue +
            '), hiện vẫn trong giới hạn cho phép.',
          detailZh:
            '较上次检测上升 ' +
            Math.round(relative * 100) +
            '% (' +
            previous +
            ' → ' +
            result.testValue +
            ')，当前仍在允许范围内。',
          recommendationVi:
            'Theo dõi xu hướng ở chu kỳ tiếp theo, chưa cần can thiệp nếu chưa vượt giới hạn.',
          recommendationZh: '下一周期继续跟踪趋势，未超限前无需处理。'
        })
      }
    }
  }

  const rank: Record<AnalysisSeverity, number> = { RED: 3, ORANGE: 2, YELLOW: 1 }
  return signals.sort((a, b) => rank[b.severity] - rank[a.severity])
}

/**
 * Overall verdict of one sample.
 * A single abnormal parameter is never enough to declare a replacement.
 */
export function buildVerdict(signals: AnalysisSignal[], pendingStandard: number): {
  condition: 'GREEN' | 'YELLOW' | 'ORANGE' | 'RED' | 'PENDING_STANDARD'
  summaryVi: string
  summaryZh: string
  recommendationVi: string
  recommendationZh: string
  signalCount: number
  criticalCount: number
} {
  const red = signals.filter((signal) => signal.severity === 'RED').length
  const orange = signals.filter((signal) => signal.severity === 'ORANGE').length
  const yellow = signals.filter((signal) => signal.severity === 'YELLOW').length

  let condition: 'GREEN' | 'YELLOW' | 'ORANGE' | 'RED' | 'PENDING_STANDARD' = 'GREEN'
  if (red > 0) condition = 'RED'
  else if (orange > 0) condition = 'ORANGE'
  else if (yellow > 0) condition = 'YELLOW'
  else if (pendingStandard > 0) condition = 'PENDING_STANDARD'

  const summaryVi =
    condition === 'RED'
      ? 'Có ' + red + ' chỉ tiêu vượt giới hạn nghiêm trọng. Cần xử lý khẩn cấp và đánh giá tổng hợp nhiều chỉ tiêu trước khi quyết định thay dầu.'
      : condition === 'ORANGE'
        ? 'Có ' + orange + ' chỉ tiêu vượt giới hạn cho phép. Cần kiểm tra và đánh giá kết hợp với các chỉ tiêu khác, chưa kết luận thay dầu chỉ từ một thông số.'
        : condition === 'YELLOW'
          ? 'Có ' + yellow + ' chỉ tiêu cần theo dõi. Chưa vượt giới hạn cho phép, đề xuất lấy mẫu lại ở chu kỳ tiếp theo để xác nhận xu hướng.'
          : condition === 'PENDING_STANDARD'
            ? 'Chưa cấu hình tiêu chuẩn cho ' + pendingStandard + ' chỉ tiêu – Pending Standard Configuration. Cần cấu hình tiêu chuẩn trước khi đánh giá.'
            : 'Tất cả chỉ tiêu đã kiểm nghiệm đều nằm trong giới hạn cho phép của loại dầu đang sử dụng.'

  const summaryZh =
    condition === 'RED'
      ? '有 ' + red + ' 项参数严重超限，需紧急处理，并结合多项参数综合评估后再决定是否换油。'
      : condition === 'ORANGE'
        ? '有 ' + orange + ' 项参数超出允许范围，需检查并结合其他参数综合评估，不能仅凭单一指标判定换油。'
        : condition === 'YELLOW'
          ? '有 ' + yellow + ' 项参数需关注，尚未超出允许范围，建议下周期复取样确认趋势。'
          : condition === 'PENDING_STANDARD'
            ? '有 ' + pendingStandard + ' 项参数未配置标准 – Pending Standard Configuration，需先配置标准再评估。'
            : '所有已检测参数均在当前油品的允许范围内。'

  const recommendationVi =
    condition === 'RED'
      ? 'Xử lý theo biện pháp khẩn cấp, lấy mẫu đối chiếu và ghi nhận kết quả kiểm chứng sau xử lý.'
      : condition === 'ORANGE'
        ? 'Kiểm tra theo đề xuất của từng chỉ tiêu, lấy mẫu lại sau 2 tuần để xác nhận trước khi đánh giá thay dầu.'
        : condition === 'YELLOW'
          ? 'Tiếp tục theo dõi ở chu kỳ tiếp theo, không cần biện pháp xử lý ngay.'
          : condition === 'PENDING_STANDARD'
            ? 'Cấu hình tiêu chuẩn kiểm nghiệm cho các chỉ tiêu còn thiếu rồi đánh giá lại.'
            : 'Tiếp tục lịch kiểm nghiệm theo kế hoạch định kỳ.'

  const recommendationZh =
    condition === 'RED'
      ? '按紧急措施处理，复取样对比，并记录处理后的验证结果。'
      : condition === 'ORANGE'
        ? '按各参数建议进行检查，两周后复取样确认后再评估是否换油。'
      : condition === 'YELLOW'
        ? '下周期继续跟踪，当前无需处理措施。'
        : condition === 'PENDING_STANDARD'
          ? '补齐缺失的检测标准后重新评估。'
          : '按既定周期继续检测。'

  return {
    condition,
    summaryVi,
    summaryZh,
    recommendationVi,
    recommendationZh,
    signalCount: signals.length,
    criticalCount: red
  }
}

/** Detects an abnormal trend direction between two measurements. */
export function trendDirection(current: number | null, previous: number | null): 'UP' | 'DOWN' | 'STABLE' | 'UNKNOWN' {
  if (current === null || previous === null) return 'UNKNOWN'
  if (current === previous) return 'STABLE'
  const relative = previous === 0 ? 1 : Math.abs((current - previous) / previous)
  if (relative < 0.05) return 'STABLE'
  return current > previous ? 'UP' : 'DOWN'
}
