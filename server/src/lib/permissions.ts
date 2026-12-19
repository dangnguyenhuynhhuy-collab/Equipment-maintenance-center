/**
 * Canonical permission catalogue / 权限目录.
 * Permissions are stored as role.permission arrays and enforced server side
 * on every route (see middleware/rbac.ts).
 */

export const ROLE_CODES = {
  ADMIN: 'ADMIN',
  RCL_ENGINEER: 'RCL_ENGINEER',
  LABORATORY: 'LABORATORY',
  VIEWER: 'VIEWER'
} as const

export type RoleCode = (typeof ROLE_CODES)[keyof typeof ROLE_CODES]

export const PERMISSIONS = {
  DASHBOARD_VIEW: 'dashboard.view',
  DASHBOARD_EXPORT: 'dashboard.export',

  OIL_MASTER_VIEW: 'oil_master.view',
  OIL_MASTER_EDIT: 'oil_master.edit',
  OIL_MASTER_DELETE: 'oil_master.delete',
  OIL_MASTER_IMPORT: 'oil_master.import',
  OIL_MASTER_EXPORT: 'oil_master.export',

  STANDARD_VIEW: 'standard.view',
  STANDARD_EDIT: 'standard.edit',

  EQUIPMENT_VIEW: 'equipment.view',
  EQUIPMENT_EDIT: 'equipment.edit',
  EQUIPMENT_DELETE: 'equipment.delete',

  PLAN_VIEW: 'plan.view',
  PLAN_EDIT: 'plan.edit',
  PLAN_DELETE: 'plan.delete',
  PLAN_IMPORT: 'plan.import',
  PLAN_EXPORT: 'plan.export',

  SAMPLE_VIEW: 'sample.view',
  SAMPLE_EDIT: 'sample.edit',
  SAMPLE_DELETE: 'sample.delete',
  SAMPLE_EXPORT: 'sample.export',

  RESULT_VIEW: 'result.view',
  RESULT_ENTER: 'result.enter',
  RESULT_EDIT: 'result.edit',
  RESULT_DELETE: 'result.delete',
  RESULT_IMPORT: 'result.import',
  RESULT_EXPORT: 'result.export',

  ANALYSIS_VIEW: 'analysis.view',
  ABNORMALITY_VIEW: 'abnormality.view',
  ABNORMALITY_EDIT: 'abnormality.edit',
  ABNORMALITY_CLOSE: 'abnormality.close',
  ABNORMALITY_DELETE: 'abnormality.delete',

  TREND_VIEW: 'trend.view',

  VIBRATION_VIEW: 'vibration.view',
  VIBRATION_IMPORT: 'vibration.import',

  MAINTENANCE_VIEW: 'maintenance.view',
  MAINTENANCE_EDIT: 'maintenance.edit',

  REPORT_VIEW: 'report.view',
  REPORT_EXPORT: 'report.export',

  ADMIN_USERS: 'admin.users',
  ADMIN_SETTINGS: 'admin.settings',
  ADMIN_AUDIT: 'admin.audit',
  ADMIN_BACKUP: 'admin.backup'
} as const

export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS]

const ALL: Permission[] = Object.values(PERMISSIONS)

export const ROLE_PERMISSIONS: Record<RoleCode, Permission[]> = {
  ADMIN: ALL,
  RCL_ENGINEER: [
    PERMISSIONS.DASHBOARD_VIEW,
    PERMISSIONS.DASHBOARD_EXPORT,
    PERMISSIONS.OIL_MASTER_VIEW,
    PERMISSIONS.OIL_MASTER_EDIT,
    PERMISSIONS.OIL_MASTER_EXPORT,
    PERMISSIONS.STANDARD_VIEW,
    PERMISSIONS.EQUIPMENT_VIEW,
    PERMISSIONS.EQUIPMENT_EDIT,
    PERMISSIONS.PLAN_VIEW,
    PERMISSIONS.PLAN_EDIT,
    PERMISSIONS.PLAN_DELETE,
    PERMISSIONS.PLAN_IMPORT,
    PERMISSIONS.PLAN_EXPORT,
    PERMISSIONS.SAMPLE_VIEW,
    PERMISSIONS.SAMPLE_EDIT,
    PERMISSIONS.SAMPLE_EXPORT,
    PERMISSIONS.RESULT_VIEW,
    PERMISSIONS.RESULT_ENTER,
    PERMISSIONS.RESULT_EDIT,
    PERMISSIONS.RESULT_IMPORT,
    PERMISSIONS.RESULT_EXPORT,
    PERMISSIONS.ANALYSIS_VIEW,
    PERMISSIONS.ABNORMALITY_VIEW,
    PERMISSIONS.ABNORMALITY_EDIT,
    PERMISSIONS.ABNORMALITY_CLOSE,
    PERMISSIONS.ABNORMALITY_DELETE,
    PERMISSIONS.TREND_VIEW,
    PERMISSIONS.VIBRATION_VIEW,
    PERMISSIONS.VIBRATION_IMPORT,
    PERMISSIONS.MAINTENANCE_VIEW,
    PERMISSIONS.MAINTENANCE_EDIT,
    PERMISSIONS.REPORT_VIEW,
    PERMISSIONS.REPORT_EXPORT
  ],
  LABORATORY: [
    PERMISSIONS.DASHBOARD_VIEW,
    PERMISSIONS.OIL_MASTER_VIEW,
    PERMISSIONS.STANDARD_VIEW,
    PERMISSIONS.EQUIPMENT_VIEW,
    PERMISSIONS.PLAN_VIEW,
    PERMISSIONS.SAMPLE_VIEW,
    PERMISSIONS.SAMPLE_EDIT,
    PERMISSIONS.RESULT_VIEW,
    PERMISSIONS.RESULT_ENTER,
    PERMISSIONS.RESULT_EDIT,
    PERMISSIONS.RESULT_IMPORT,
    PERMISSIONS.RESULT_EXPORT,
    PERMISSIONS.ANALYSIS_VIEW,
    PERMISSIONS.ABNORMALITY_VIEW,
    PERMISSIONS.TREND_VIEW,
    PERMISSIONS.VIBRATION_VIEW,
    PERMISSIONS.MAINTENANCE_VIEW,
    PERMISSIONS.REPORT_VIEW
  ],
  VIEWER: [
    PERMISSIONS.DASHBOARD_VIEW,
    PERMISSIONS.OIL_MASTER_VIEW,
    PERMISSIONS.STANDARD_VIEW,
    PERMISSIONS.EQUIPMENT_VIEW,
    PERMISSIONS.PLAN_VIEW,
    PERMISSIONS.SAMPLE_VIEW,
    PERMISSIONS.RESULT_VIEW,
    PERMISSIONS.ANALYSIS_VIEW,
    PERMISSIONS.ABNORMALITY_VIEW,
    PERMISSIONS.TREND_VIEW,
    PERMISSIONS.VIBRATION_VIEW,
    PERMISSIONS.MAINTENANCE_VIEW,
    PERMISSIONS.REPORT_VIEW
  ]
}

export const ROLE_META: Record<
  RoleCode,
  { code: RoleCode; name_vi: string; name_zh: string; description_vi: string; description_zh: string }
> = {
  ADMIN: {
    code: 'ADMIN',
    name_vi: 'Quản trị viên',
    name_zh: '系统管理员',
    description_vi: 'Quản lý toàn bộ hệ thống, tài khoản, tiêu chuẩn và cấu hình.',
    description_zh: '管理系统、用户账号、检测标准与系统配置。'
  },
  RCL_ENGINEER: {
    code: 'RCL_ENGINEER',
    name_vi: 'Kỹ sư RCL',
    name_zh: 'RCL 工程师',
    description_vi: 'Lập kế hoạch lấy mẫu, nhập kết quả, phân tích dầu và theo dõi bất thường.',
    description_zh: '制定取样计划、录入检测结果、分析油品状态并跟踪异常处理。'
  },
  LABORATORY: {
    code: 'LABORATORY',
    name_vi: 'Phòng thí nghiệm',
    name_zh: '化验室',
    description_vi: 'Nhận mẫu, nhập kết quả kiểm nghiệm và đính kèm báo cáo. Không sửa tiêu chuẩn.',
    description_zh: '接收样品、录入检测结果并上传报告，不可修改检测标准。'
  },
  VIEWER: {
    code: 'VIEWER',
    name_vi: 'Người xem / Quản lý',
    name_zh: '查看者 / 管理层',
    description_vi: 'Chỉ xem dashboard, báo cáo và tình trạng dầu, không chỉnh sửa dữ liệu.',
    description_zh: '仅查看看板、报表与油品状态，不可修改数据。'
  }
}
