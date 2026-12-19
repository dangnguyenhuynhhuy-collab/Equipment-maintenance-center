export type ConditionStatus = 'GREEN' | 'YELLOW' | 'ORANGE' | 'RED' | 'PENDING' | 'PENDING_STANDARD'

export type UserSession = {
  id: number
  username: string
  fullName: string
  language: 'vi' | 'zh'
  role: { code: string; nameVi?: string; nameZh?: string }
  permissions: string[]
  mustChangePassword?: boolean
}

export type MetaResponse = {
  system: {
    nameVi: string
    nameZh: string
    version: string
    engine: string
    datasetMode: 'DEMO' | 'EMPTY'
    languages: string[]
  }
  filters: {
    factories: Array<{ id: number; code: string; nameVi: string; nameZh: string }>
    departments: Array<{ id: number; code: string; nameVi: string; nameZh: string; factoryId: number }>
    oilMasters: Array<{ id: number; code: string; nameVi: string; nameZh: string; oilType: string }>
    equipment: Array<{
      id: number
      code: string
      nameVi: string
      nameZh: string
      departmentId: number
      factoryId: number
      oilMasterId: number | null
    }>
    oilTypes: Array<{ code: string }>
    users: Array<{ id: number; username: string; fullName: string }>
    samplingPoints: Array<{
      id: number
      code: string
      nameVi: string
      nameZh: string
      equipmentId: number
    }>
  }
}

export type DashboardKpi = {
  totalSamples: number
  passed: number
  attention: number
  warning: number
  critical: number
  pendingResults: number
  pendingStandardSamples: number
  passRate: number
  equipmentCount: number
  equipmentWithAbnormal: number
  departmentCount: number
  openAbnormalities: number
  closedAbnormalities: number
  criticalOpenAbnormalities: number
  planTotal: number
  plansCompleted: number
  plansOverdue: number
  plansPlanned: number
  plansInProgress: number
  planCompletionRate: number
}

export type DashboardResponse = {
  kpi: DashboardKpi
  monthly: Array<{
    month: string
    total: number
    green: number
    yellow: number
    orange: number
    red: number
    pending: number
  }>
  byDepartment: Array<{
    code: string
    nameVi: string
    nameZh: string
    factoryCode: string
    total: number
    passed: number
    attention: number
    abnormal: number
    pending: number
    passRate: number
  }>
  byOilType: Array<{
    oilType: string
    oilCode: string
    nameVi: string
    nameZh: string
    total: number
    passed: number
    attention: number
    passRate: number
    avgNas: number | null
    avgViscosity: number | null
  }>
  trends: Array<{
    month: string
    viscosity: number | null
    viscositySamples: number
    water: number | null
    waterSamples: number
    nas: number | null
    nasSamples: number
    tan: number | null
    tanSamples: number
  }>
  standardLimits: Array<{
    parameterCode: string
    limitMin: number | null
    limitMax: number | null
    warnMax: number | null
  }>
  recentSamples: Array<{
    sampleCode: string
    samplingDate: string
    equipmentCode: string
    equipmentNameVi: string
    equipmentNameZh: string
    departmentCode: string
    departmentNameVi: string
    departmentNameZh: string
    oilCode: string
    oilNameVi: string
    oilNameZh: string
    resultCount: number
    severity: number
    status: ConditionStatus
    viscosity: number | null
    water: number | null
    nas: number | null
    tan: number | null
  }>
}

export type OilMasterItem = {
  id: number
  code: string
  nameVi: string
  nameZh: string
  brand: string | null
  oilType: string
  isoVg: string | null
  viscosityGrade: string | null
  manufacturer: string | null
  standardViscosity: number | null
  referenceTemperature: number | null
  waterLimit: number | null
  nasLimit: number | null
  tanLimit: number | null
  notes: string | null
  isDemo: boolean
  standardCount: number
  equipmentCount: number
}


export type TestPlanItem = {
  id: number
  planCode: string
  periodType: string
  periodStart: string
  periodEnd: string
  samplingDate: string
  plannedTestDate: string
  actualSamplingDate: string | null
  status: string
  effectiveStatus: string
  notes: string | null
  isDemo: boolean
  sampleCount: number
  equipmentCode: string
  equipmentNameVi: string
  equipmentNameZh: string
  factoryCode: string
  factoryNameVi: string
  factoryNameZh: string
  departmentCode: string
  departmentNameVi: string
  departmentNameZh: string
  oilCode: string
  oilNameVi: string
  oilNameZh: string
  pointCode: string | null
  pointNameVi: string | null
  responsibleUserId: number | null
  responsibleName: string | null
}

export type TestPlanSummary = {
  total: number
  completed: number
  overdue: number
  inProgress: number
}

export type SampleItem = {
  id: number
  sampleCode: string
  samplingDate: string
  status: string
  samplingPerson: string | null
  laboratory: string | null
  submissionDate: string | null
  operatingHours: number | null
  oilBrand: string | null
  oilType: string | null
  notes: string | null
  isDemo: boolean
  planCode: string | null
  planId: number | null
  resultCount: number
  attachmentCount: number
  equipmentCode: string
  equipmentNameVi: string
  equipmentNameZh: string
  departmentCode: string
  departmentNameVi: string
  departmentNameZh: string
  factoryCode: string
  factoryNameVi: string
  factoryNameZh: string
  oilCode: string
  oilNameVi: string
  oilNameZh: string
  pointCode: string | null
  pointNameVi: string | null
}

export type SampleSummary = {
  total: number
  registered: number
  submitted: number
  inLab: number
  analyzed: number
}

export type SampleDetail = {
  sample: SampleItem
  results: Array<{
    id: number
    parameterCode: string
    parameterNameVi: string
    parameterNameZh: string
    testValue: number | null
    unit: string | null
    testDate: string | null
    reportNo: string | null
    remarks: string | null
    standardLowerLimit: number | null
    standardUpperLimit: number | null
  }>
  attachments: Array<{
    id: number
    fileName: string
    mimeType: string | null
    sizeBytes: number | null
    createdAt: string
    downloadUrl: string
  }>
  history: Array<{
    action: string
    fieldName: string | null
    oldValue: string | null
    newValue: string | null
    userName: string | null
    createdAt: string
  }>
}

export type ResultItem = {
  id: number
  sampleId: number
  sampleCode: string
  samplingDate: string
  testDate: string
  parameterCode: string
  parameterNameVi: string
  parameterNameZh: string
  testValue: number | null
  unit: string | null
  conditionStatus: ConditionStatus
  standardLowerLimit: number | null
  standardUpperLimit: number | null
  laboratory: string | null
  reportNo: string | null
  reportFile: { id: number; fileName: string } | null
  remarks: string | null
  equipmentCode: string
  equipmentNameVi: string
  oilCode: string
  oilNameVi: string
  createdAt: string
  updatedAt: string
}

export type ResultSummary = {
  total: number
  green: number
  yellow: number
  orange: number
  red: number
  pendingStandard: number
}

export type ResultParameter = {
  standardId: number
  parameterCode: string
  parameterNameVi: string
  parameterNameZh: string
  unit: string | null
  limitType: string
  limitMin: number | null
  limitMax: number | null
  warnMin: number | null
  warnMax: number | null
  critMin: number | null
  critMax: number | null
  testMethod: string | null
  resultId: number | null
  testValue: number | null
  remarks: string | null
  testDate: string | null
  reportNo: string | null
}

export type ResultComparison = {
  currentSampleId: number
  otherSampleId: number
  currentSampleCode: string
  otherSampleCode: string
  items: Array<{
    parameterCode: string
    parameterNameVi: string
    parameterNameZh: string
    unit: string | null
    limitMin: number | null
    limitMax: number | null
    currentValue: number | null
    previousValue: number | null
    delta: number | null
    currentStatus: ConditionStatus
    previousStatus: ConditionStatus
  }>
}

export type ResultRevision = {
  id: number
  oldValue: number | null
  newValue: number | null
  oldRemark: string | null
  newRemark: string | null
  changedAt: string
  changedBy: string | null
  note: string | null
}

export type EquipmentItem = {
  id: number
  code: string
  nameVi: string
  nameZh: string
  equipmentType: string | null
  status: string
  lubricationPoint: string | null
  oilCapacity: number | null
  oilChangeDate: string | null
  lastSamplingDate: string | null
  nextSamplingDate: string | null
  isDemo: boolean
  factoryCode: string
  factoryNameVi: string
  factoryNameZh: string
  departmentCode: string
  departmentNameVi: string
  departmentNameZh: string
  lineCode: string | null
  lineNameVi: string | null
  oilCode: string | null
  oilNameVi: string | null
  oilNameZh: string | null
  oilType: string | null
  samplingPointCount: number
  lastSampleDate: string | null
}

/* ------------------------------ Phase 4 ------------------------------ */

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

export type AnalysisVerdict = {
  condition: ConditionStatus
  summaryVi: string
  summaryZh: string
  recommendationVi: string
  recommendationZh: string
  signalCount: number
  criticalCount: number
}

export type TrackedParameter = {
  code: string
  nameVi: string
  nameZh: string
  unit: string
  noteVi: string
  noteZh: string
}

export type AnalysisEquipmentRow = {
  equipmentId: number
  equipmentCode: string
  equipmentNameVi: string
  equipmentNameZh: string
  departmentCode: string
  departmentNameVi: string
  departmentNameZh: string
  worst: ConditionStatus
  samples: number
  lastSamplingDate: string | null
  parameters: string[]
}

export type AnalysisOverview = {
  kpi: {
    samplesAnalyzed: number
    green: number
    yellow: number
    orange: number
    red: number
    pendingStandard: number
    equipmentCount: number
    equipmentAtRisk: number
    openAbnormalties: number
    criticalOpenAbnormalties: number
  }
  bySeverity: AnalysisEquipmentRow[]
  signals: Array<{
    sampleId: number
    sampleCode: string
    samplingDate: string
    equipmentCode: string
    equipmentNameVi: string
    equipmentNameZh: string
    oilCode: string
    condition: ConditionStatus
    signal: AnalysisSignal
  }>
  trackedParameters: TrackedParameter[]
}

export type SampleAnalysisResult = {
  parameterCode: string
  parameterNameVi: string
  parameterNameZh: string
  unit: string | null
  testValue: number | null
  previousValue: number | null
  delta: number | null
  limitMin: number | null
  limitMax: number | null
  condition: ConditionStatus
  previousCondition: ConditionStatus
}

export type SampleAnalysis = {
  sample: {
    id: number
    sampleCode: string
    samplingDate: string
    equipmentCode: string
    equipmentNameVi: string
    equipmentNameZh: string
    departmentCode: string
    departmentNameVi: string
    departmentNameZh: string
    oilCode: string
    oilNameVi: string
    oilNameZh: string
  }
  verdict: AnalysisVerdict
  signals: AnalysisSignal[]
  results: SampleAnalysisResult[]
}

export type AbnormalityStatus =
  | 'OPEN'
  | 'INVESTIGATING'
  | 'ACTION_IN_PROGRESS'
  | 'PENDING_VERIFICATION'
  | 'CLOSED'

export type CorrectiveActionStatus = 'PLANNED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED'

export type AbnormalitySource = 'OIL' | 'VIBRATION' | 'THERMAL'

export type AbnormalityItem = {
  id: number
  code: string
  sourceType: AbnormalitySource
  vibrationPointId: number | null
  pointPosition: string | null
  pointComponent: string | null
  sampleId: number | null
  sampleCode: string
  samplingDate: string | null
  equipmentId: number | null
  equipmentCode: string
  equipmentNameVi: string
  equipmentNameZh: string
  departmentCode: string
  departmentNameVi: string
  departmentNameZh: string
  oilCode: string
  oilNameVi: string
  oilNameZh: string
  parameterCode: string
  abnormalValue: number | null
  referenceStandard: string | null
  severity: AnalysisSeverity
  descriptionVi: string | null
  descriptionZh: string | null
  possibleCause: string | null
  possibleCauseZh: string | null
  recommendedInspection: string | null
  recommendedInspectionZh: string | null
  responsibleUserId: number | null
  responsibleName: string | null
  plannedCompletionDate: string | null
  actualCompletionDate: string | null
  verificationResult: string | null
  closedReason: string | null
  status: AbnormalityStatus
  isDemo: boolean
  actionCount: number
  attachmentCount: number
  createdAt: string | null
  updatedAt: string | null
}

export type AbnormalitySummary = {
  total: number
  open: number
  investigating: number
  actionInProgress: number
  pendingVerification: number
  closed: number
  criticalOpen: number
  bySource?: Record<AbnormalitySource, number>
}

export type CorrectiveAction = {
  id: number
  actionVi: string
  actionZh: string | null
  responsibleUserId: number | null
  responsibleName: string | null
  plannedDate: string | null
  completedDate: string | null
  resultNote: string | null
  status: CorrectiveActionStatus
}

export type AbnormalityDetail = {
  abnormality: AbnormalityItem
  actions: CorrectiveAction[]
  attachments: Array<{
    id: number
    fileName: string
    mimeType: string | null
    sizeBytes: number | null
    createdAt: string | null
    downloadUrl: string
  }>
  history: Array<{
    action: string
    fieldName: string | null
    oldValue: string | null
    newValue: string | null
    userName: string | null
    createdAt: string | null
  }>
}

export type DetectedAbnormality = {
  key: string
  sourceType: AbnormalitySource
  resultId: number | null
  sampleId: number | null
  sampleCode: string
  samplingDate: string | null
  testDate: string | null
  equipmentId: number | null
  vibrationPointId?: number
  reference?: string
  descriptionVi?: string
  descriptionZh?: string
  recommendedInspection?: string | null
  recommendedInspectionZh?: string | null
  equipmentCode: string
  equipmentNameVi: string
  equipmentNameZh: string
  parameterCode: string
  parameterNameVi: string
  parameterNameZh: string
  testValue: number
  unit: string | null
  limitMin: number | null
  limitMax: number | null
  severity: AnalysisSeverity
}

export type TrendPoint = {
  sampleId: number
  sampleCode: string
  samplingDate: string | null
  equipmentId: number
  equipmentCode: string
  value: number | null
  unit: string | null
  limitMin: number | null
  limitMax: number | null
}

export type TrendMonthly = {
  month: string
  average: number | null
  min: number | null
  max: number | null
  sampleCount: number
}

export type TrendDirection = 'UP' | 'DOWN' | 'STABLE' | 'UNKNOWN'

export type TrendSeries = {
  parameterCode: string
  points: TrendPoint[]
  monthly: TrendMonthly[]
  average: number | null
  limit: { limitMin: number | null; limitMax: number | null; warnMax: number | null; critMax: number | null }
  latest: number | null
  previous: number | null
  direction: TrendDirection
  sampleCount: number
}

export type TrackedEquipmentItems = {
  equipment: {
    id: number
    code: string
    nameVi: string
    nameZh: string
    oilCode: string | null
    oilNameVi: string | null
    oilNameZh: string | null
  }
  items: TrendEquipmentItem[]
}

export type TrendEquipmentItem = {
  parameterCode: string
  parameterNameVi: string
  parameterNameZh: string
  unit: string | null
  latest: number | null
  previous: number | null
  average: number | null
  limitMin: number | null
  limitMax: number | null
  direction: TrendDirection
  sampleCount: number
  latestDate: string | null
  history: Array<{ sampleCode: string; samplingDate: string | null; value: number | null }>
}

/* ------------------------- gearbox / hydraulic condition ------------------------- */
export type ConditionLevel = 'OK' | 'WATCH' | 'WARN' | 'CRIT'

export type ThermalLimit = { component: string; warnC: number; critC: number; confirmed: boolean; updatedAt: string | null }

export type ConditionPoint = {
  id: number
  code: string
  machineCode: string
  machineVi: string
  machineZh: string
  position: string
  component: string
  departmentId: number
  departmentVi: string
  departmentZh: string
  equipmentId: number | null
  equipmentCode: string | null
  equipmentVi: string | null
  equipmentZh: string | null
  vibration: {
    date: string
    h: number | null
    v: number | null
    a: number | null
    max: number | null
    grade: string | null
    prevMax: number | null
    changePct: number | null
    rising: boolean
    slope: number | null
    series: { date: string; max: number }[]
    hint: { direction: string; vi: string; zh: string } | null
    level: ConditionLevel | null
  } | null
  thermal: { id: number; date: string; tempMax: number; tempAmbient: number | null; rise: number | null; level: ConditionLevel | null } | null
  oil: { sampleCode: string; date: string; status: string; level: ConditionLevel | null } | null
  level: ConditionLevel | null
  abnormalSignals: number
  openAbnormalities: number
}

export type ConditionResponse = {
  limits: ThermalLimit[]
  summary: {
    points: number
    gearbox: number
    hydraulic: number
    ok: number
    watch: number
    warn: number
    crit: number
    noData: number
    multiSignal: number
    withThermal: number
    linkedToOil: number
  }
  points: ConditionPoint[]
  sources: string[]
}

export type ThermalReading = { id: number; date: string; tempMax: number; tempAmbient: number | null; note: string | null; imageId: number | null }

export type VibrationPointDetail = {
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
  readings: { date: string; h: number | null; v: number | null; a: number | null; max: number | null; grade: string; source: string | null }[]
  oilSamples: { sampleCode: string; date: string; status: string }[]
  thermal: ThermalReading[]
  thermalLimit: ThermalLimit | null
}
