import type { ComponentType } from 'react'
import type { TranslationKey } from '../i18n'
import {
  IconDashboard,
  IconOil,
  IconEquipment,
  IconCalendar,
  IconFlask,
  IconChart,
  IconWarning,
  IconTrend,
  IconVibration,
  IconGear,
  IconThermal,
  IconReport,
  IconSettings
} from '../components/Icons'

export type ModuleGroup = 'overview' | 'maintenance' | 'master' | 'testing' | 'analysis' | 'reporting' | 'admin'

export type ModuleDef = {
  path: string
  labelKey: TranslationKey
  group: ModuleGroup
  icon: ComponentType<{ size?: number; className?: string }>
  permission: string
  phase: 1 | 2 | 3 | 4 | 5
  implemented: boolean
}

export const MODULES: ModuleDef[] = [
  { path: '/dashboard', labelKey: 'nav.dashboard', group: 'overview', icon: IconDashboard, permission: 'dashboard.view', phase: 1, implemented: true },
  { path: '/process-thermal', labelKey: 'nav.processThermal', group: 'maintenance', icon: IconThermal, permission: 'maintenance.view', phase: 5, implemented: true },
  { path: '/thermal-log', labelKey: 'nav.thermalLog', group: 'maintenance', icon: IconThermal, permission: 'maintenance.view', phase: 5, implemented: true },
  { path: '/breakdowns', labelKey: 'nav.breakdowns', group: 'maintenance', icon: IconWarning, permission: 'maintenance.view', phase: 5, implemented: true },
  { path: '/maintenance-report', labelKey: 'nav.maintenanceReport', group: 'maintenance', icon: IconReport, permission: 'maintenance.view', phase: 5, implemented: true },
  { path: '/oil-master', labelKey: 'nav.oilMaster', group: 'master', icon: IconOil, permission: 'oil_master.view', phase: 2, implemented: true },
  { path: '/equipment', labelKey: 'nav.equipment', group: 'master', icon: IconEquipment, permission: 'equipment.view', phase: 2, implemented: true },
  { path: '/test-plan', labelKey: 'nav.testPlan', group: 'testing', icon: IconCalendar, permission: 'plan.view', phase: 3, implemented: true },
  { path: '/samples', labelKey: 'nav.sample', group: 'testing', icon: IconFlask, permission: 'sample.view', phase: 3, implemented: true },
  { path: '/oil-plan', labelKey: 'nav.oilPlan', group: 'testing', icon: IconCalendar, permission: 'plan.view', phase: 3, implemented: true },
  { path: '/oil-import', labelKey: 'nav.oilImport', group: 'testing', icon: IconFlask, permission: 'result.import', phase: 3, implemented: true },
  { path: '/results', labelKey: 'nav.results', group: 'testing', icon: IconChart, permission: 'result.view', phase: 3, implemented: true },
  { path: '/analysis', labelKey: 'nav.analysis', group: 'analysis', icon: IconChart, permission: 'analysis.view', phase: 4, implemented: true },
  { path: '/abnormality', labelKey: 'nav.abnormality', group: 'analysis', icon: IconWarning, permission: 'abnormality.view', phase: 4, implemented: true },
  { path: '/trend', labelKey: 'nav.trend', group: 'analysis', icon: IconTrend, permission: 'trend.view', phase: 4, implemented: true },
  { path: '/vibration', labelKey: 'nav.vibration', group: 'analysis', icon: IconVibration, permission: 'vibration.view', phase: 4, implemented: true },
  { path: '/thermal', labelKey: 'nav.thermal', group: 'analysis', icon: IconThermal, permission: 'vibration.view', phase: 4, implemented: true },
  { path: '/condition', labelKey: 'nav.condition', group: 'analysis', icon: IconGear, permission: 'vibration.view', phase: 4, implemented: true },
  { path: '/reports', labelKey: 'nav.report', group: 'reporting', icon: IconReport, permission: 'report.view', phase: 5, implemented: true },
  { path: '/admin', labelKey: 'nav.admin', group: 'admin', icon: IconSettings, permission: 'admin.users', phase: 1, implemented: true }
]

export const GROUP_LABEL: Record<ModuleGroup, TranslationKey> = {
  overview: 'nav.group.overview',
  maintenance: 'nav.group.maintenance',
  master: 'nav.group.master',
  testing: 'nav.group.testing',
  analysis: 'nav.group.analysis',
  reporting: 'nav.group.reporting',
  admin: 'nav.group.admin'
}

export const GROUP_ORDER: ModuleGroup[] = ['overview', 'maintenance', 'master', 'testing', 'analysis', 'reporting', 'admin']
