-- =====================================================================
-- OIL ANALYSIS CENTER / 工业油品检测与分析管理系统
-- PostgreSQL schema (compatible with PGlite embedded PostgreSQL and
-- production PostgreSQL 13+). All identifiers lowercase, snake_case.
-- =====================================================================

CREATE TABLE IF NOT EXISTS roles (
  id            SERIAL PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,
  name_vi       TEXT NOT NULL,
  name_zh       TEXT NOT NULL,
  description   TEXT,
  permissions   JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  full_name     TEXT NOT NULL,
  email         TEXT,
  phone         TEXT,
  role_id       INTEGER NOT NULL REFERENCES roles(id),
  factory_id    INTEGER,
  department_id INTEGER,
  language      TEXT NOT NULL DEFAULT 'vi',
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  is_demo       BOOLEAN NOT NULL DEFAULT FALSE,
  last_login_at TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- added after the first release: an account created with a temporary or a
-- published default password must change it before using the system
ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS sessions (
  id           TEXT PRIMARY KEY,
  token_hash   TEXT NOT NULL UNIQUE,
  csrf_token   TEXT NOT NULL,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ip_address   TEXT,
  user_agent   TEXT,
  expires_at   TIMESTAMPTZ NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS factories (
  id          SERIAL PRIMARY KEY,
  code        TEXT NOT NULL UNIQUE,
  name_vi     TEXT NOT NULL,
  name_zh     TEXT NOT NULL,
  address     TEXT,
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS departments (
  id          SERIAL PRIMARY KEY,
  code        TEXT NOT NULL UNIQUE,
  name_vi     TEXT NOT NULL,
  name_zh     TEXT NOT NULL,
  factory_id  INTEGER NOT NULL REFERENCES factories(id) ON DELETE CASCADE,
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS production_lines (
  id            SERIAL PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,
  name_vi       TEXT NOT NULL,
  name_zh       TEXT NOT NULL,
  department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS equipment (
  id                   SERIAL PRIMARY KEY,
  code                 TEXT NOT NULL UNIQUE,
  name_vi              TEXT NOT NULL,
  name_zh              TEXT NOT NULL,
  factory_id           INTEGER NOT NULL REFERENCES factories(id),
  department_id        INTEGER NOT NULL REFERENCES departments(id),
  line_id              INTEGER REFERENCES production_lines(id),
  equipment_type       TEXT,
  oil_master_id        INTEGER,
  lubrication_point    TEXT,
  oil_capacity_l       NUMERIC(12,2),
  oil_change_date      DATE,
  last_sampling_date   DATE,
  next_sampling_date   DATE,
  status               TEXT NOT NULL DEFAULT 'ACTIVE',
  manufacturer         TEXT,
  serial_no            TEXT,
  is_demo              BOOLEAN NOT NULL DEFAULT FALSE,
  notes                TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_equipment_factory ON equipment(factory_id);
CREATE INDEX IF NOT EXISTS idx_equipment_department ON equipment(department_id);
CREATE INDEX IF NOT EXISTS idx_equipment_line ON equipment(line_id);

CREATE TABLE IF NOT EXISTS sampling_points (
  id            SERIAL PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,
  name_vi       TEXT NOT NULL,
  name_zh       TEXT NOT NULL,
  equipment_id  INTEGER NOT NULL REFERENCES equipment(id) ON DELETE CASCADE,
  location      TEXT,
  position      TEXT,
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sampling_points_equipment ON sampling_points(equipment_id);

CREATE TABLE IF NOT EXISTS oil_master (
  id                   SERIAL PRIMARY KEY,
  code                 TEXT NOT NULL UNIQUE,
  name_vi              TEXT NOT NULL,
  name_zh              TEXT NOT NULL,
  brand                TEXT,
  oil_type             TEXT NOT NULL,
  iso_vg               TEXT,
  viscosity_grade      TEXT,
  manufacturer         TEXT,
  applicable_equipment TEXT,
  department_id        INTEGER REFERENCES departments(id),
  standard_viscosity   NUMERIC(12,3),
  reference_temperature NUMERIC(6,2),
  water_limit          NUMERIC(12,4),
  nas_limit            INTEGER,
  tan_limit            NUMERIC(10,3),
  other_parameters     JSONB NOT NULL DEFAULT '{}'::jsonb,
  notes                TEXT,
  is_demo              BOOLEAN NOT NULL DEFAULT FALSE,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_oil_master_type ON oil_master(oil_type);

CREATE TABLE IF NOT EXISTS oil_standards (
  id                 SERIAL PRIMARY KEY,
  oil_master_id      INTEGER NOT NULL REFERENCES oil_master(id) ON DELETE CASCADE,
  parameter_code     TEXT NOT NULL,
  parameter_name_vi  TEXT NOT NULL,
  parameter_name_zh  TEXT NOT NULL,
  unit               TEXT,
  limit_type         TEXT NOT NULL DEFAULT 'RANGE',
  limit_min          NUMERIC(16,4),
  limit_max          NUMERIC(16,4),
  warn_min           NUMERIC(16,4),
  warn_max           NUMERIC(16,4),
  crit_min           NUMERIC(16,4),
  crit_max           NUMERIC(16,4),
  test_method        TEXT,
  is_active          BOOLEAN NOT NULL DEFAULT TRUE,
  approved_by        INTEGER REFERENCES users(id),
  approved_at        TIMESTAMPTZ,
  notes              TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_oil_standard UNIQUE (oil_master_id, parameter_code)
);

CREATE INDEX IF NOT EXISTS idx_oil_standards_oil ON oil_standards(oil_master_id);

CREATE TABLE IF NOT EXISTS test_plans (
  id                  SERIAL PRIMARY KEY,
  plan_code           TEXT NOT NULL UNIQUE,
  period_type         TEXT NOT NULL DEFAULT 'MONTHLY',
  period_start        DATE,
  period_end          DATE,
  sampling_date       DATE,
  factory_id          INTEGER NOT NULL REFERENCES factories(id),
  department_id       INTEGER NOT NULL REFERENCES departments(id),
  equipment_id        INTEGER NOT NULL REFERENCES equipment(id),
  oil_master_id       INTEGER NOT NULL REFERENCES oil_master(id),
  sampling_point_id   INTEGER REFERENCES sampling_points(id),
  responsible_user_id INTEGER REFERENCES users(id),
  planned_test_date   DATE,
  actual_sampling_date DATE,
  status              TEXT NOT NULL DEFAULT 'PLANNED',
  is_demo             BOOLEAN NOT NULL DEFAULT FALSE,
  notes               TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_test_plans_status ON test_plans(status);
CREATE INDEX IF NOT EXISTS idx_test_plans_equipment ON test_plans(equipment_id);
CREATE INDEX IF NOT EXISTS idx_test_plans_date ON test_plans(sampling_date);

CREATE TABLE IF NOT EXISTS oil_samples (
  id                   SERIAL PRIMARY KEY,
  sample_code          TEXT NOT NULL UNIQUE,
  test_plan_id         INTEGER REFERENCES test_plans(id),
  sampling_date        DATE NOT NULL,
  equipment_id         INTEGER NOT NULL REFERENCES equipment(id),
  sampling_point_id    INTEGER REFERENCES sampling_points(id),
  oil_master_id        INTEGER NOT NULL REFERENCES oil_master(id),
  oil_brand            TEXT,
  oil_type             TEXT,
  operating_hours      NUMERIC(12,1),
  oil_replacement_date DATE,
  sampling_person      TEXT,
  laboratory           TEXT,
  submission_date      DATE,
  status               TEXT NOT NULL DEFAULT 'REGISTERED',
  is_demo              BOOLEAN NOT NULL DEFAULT FALSE,
  notes                TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_samples_equipment ON oil_samples(equipment_id);
CREATE INDEX IF NOT EXISTS idx_samples_date ON oil_samples(sampling_date);
CREATE INDEX IF NOT EXISTS idx_samples_status ON oil_samples(status);

CREATE TABLE IF NOT EXISTS laboratory_results (
  id                    SERIAL PRIMARY KEY,
  sample_id             INTEGER NOT NULL REFERENCES oil_samples(id) ON DELETE CASCADE,
  test_date             DATE,
  parameter_code        TEXT NOT NULL,
  parameter_name_vi     TEXT NOT NULL,
  parameter_name_zh     TEXT NOT NULL,
  test_value            NUMERIC(16,4),
  unit                  TEXT,
  standard_id           INTEGER REFERENCES oil_standards(id),
  standard_lower_limit  NUMERIC(16,4),
  standard_upper_limit  NUMERIC(16,4),
  laboratory            TEXT,
  report_no             TEXT,
  remarks               TEXT,
  entered_by            INTEGER REFERENCES users(id),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_results_sample ON laboratory_results(sample_id);
CREATE INDEX IF NOT EXISTS idx_results_parameter ON laboratory_results(parameter_code);
CREATE INDEX IF NOT EXISTS idx_results_test_date ON laboratory_results(test_date);

CREATE TABLE IF NOT EXISTS result_revisions (
  id          SERIAL PRIMARY KEY,
  result_id   INTEGER NOT NULL REFERENCES laboratory_results(id) ON DELETE CASCADE,
  old_value   NUMERIC(16,4),
  new_value   NUMERIC(16,4),
  old_remark  TEXT,
  new_remark  TEXT,
  changed_by  INTEGER REFERENCES users(id),
  changed_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  note        TEXT
);

CREATE TABLE IF NOT EXISTS abnormality_records (
  id                    SERIAL PRIMARY KEY,
  code                  TEXT NOT NULL UNIQUE,
  sample_id             INTEGER NOT NULL REFERENCES oil_samples(id) ON DELETE CASCADE,
  equipment_id          INTEGER NOT NULL REFERENCES equipment(id),
  parameter_code        TEXT NOT NULL,
  abnormal_value        NUMERIC(16,4),
  reference_standard    TEXT,
  severity              TEXT NOT NULL DEFAULT 'ORANGE',
  description_vi        TEXT,
  description_zh        TEXT,
  possible_cause        TEXT,
  possible_cause_zh     TEXT,
  recommended_inspection TEXT,
  recommended_inspection_zh TEXT,
  responsible_user_id   INTEGER REFERENCES users(id),
  planned_completion_date DATE,
  actual_completion_date DATE,
  verification_result    TEXT,
  closed_reason          TEXT,
  status                TEXT NOT NULL DEFAULT 'OPEN',
  is_demo               BOOLEAN NOT NULL DEFAULT FALSE,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_abnormality_status ON abnormality_records(status);
CREATE INDEX IF NOT EXISTS idx_abnormality_equipment ON abnormality_records(equipment_id);

CREATE TABLE IF NOT EXISTS corrective_actions (
  id                   SERIAL PRIMARY KEY,
  abnormality_id       INTEGER NOT NULL REFERENCES abnormality_records(id) ON DELETE CASCADE,
  action_vi            TEXT NOT NULL,
  action_zh            TEXT,
  responsible_user_id  INTEGER REFERENCES users(id),
  planned_date         DATE,
  completed_date       DATE,
  result_note          TEXT,
  status               TEXT NOT NULL DEFAULT 'PLANNED',
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS attachments (
  id          SERIAL PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id   INTEGER NOT NULL,
  file_name   TEXT NOT NULL,
  file_path   TEXT NOT NULL,
  mime_type   TEXT,
  size_bytes  BIGINT,
  uploaded_by INTEGER REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_attachments_entity ON attachments(entity_type, entity_id);

CREATE TABLE IF NOT EXISTS audit_logs (
  id          SERIAL PRIMARY KEY,
  entity_type TEXT,
  entity_id   TEXT,
  action      TEXT NOT NULL,
  field_name  TEXT,
  old_value   TEXT,
  new_value   TEXT,
  user_id     INTEGER REFERENCES users(id),
  user_name   TEXT,
  ip_address  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);

CREATE TABLE IF NOT EXISTS ai_analysis_history (
  id          SERIAL PRIMARY KEY,
  user_id     INTEGER REFERENCES users(id),
  question    TEXT NOT NULL,
  answer      TEXT NOT NULL,
  language    TEXT NOT NULL DEFAULT 'vi',
  context     JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_created ON ai_analysis_history(created_at);

CREATE TABLE IF NOT EXISTS system_settings (
  id          SERIAL PRIMARY KEY,
  key         TEXT NOT NULL UNIQUE,
  value       JSONB NOT NULL,
  description TEXT,
  updated_by  INTEGER REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- 19. import_batches - 导入批次 (Excel import staging)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS import_batches (
  id            SERIAL PRIMARY KEY,
  batch_id      TEXT NOT NULL UNIQUE,
  entity_type   TEXT NOT NULL,
  file_name     TEXT,
  total_rows    INTEGER NOT NULL DEFAULT 0,
  valid_rows    INTEGER NOT NULL DEFAULT 0,
  error_rows    INTEGER NOT NULL DEFAULT 0,
  duplicate_rows INTEGER NOT NULL DEFAULT 0,
  status        TEXT NOT NULL DEFAULT 'PREVIEW',
  created_by    INTEGER REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  committed_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- 20. import_staging - 导入明细 (row level validation results)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS import_staging (
  id           SERIAL PRIMARY KEY,
  batch_id     TEXT NOT NULL REFERENCES import_batches(batch_id) ON DELETE CASCADE,
  row_index    INTEGER NOT NULL,
  payload      JSONB NOT NULL DEFAULT '{}'::jsonb,
  status       TEXT NOT NULL DEFAULT 'VALID',
  errors       JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_import_staging_batch ON import_staging(batch_id);

-- ---------------------------------------------------------------------------
-- Vibration monitoring / 振动检测
-- One point = one measuring position of a machine (3 directions H/V/A).
-- equipment_id links the position to the oil equipment (gearbox, hydraulic
-- station) of the same machine when the match is unique.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS vibration_points (
  id             SERIAL PRIMARY KEY,
  code           TEXT NOT NULL UNIQUE,
  machine_code   TEXT NOT NULL,
  machine_name_vi TEXT,
  machine_name_zh TEXT,
  factory_id     INTEGER NOT NULL REFERENCES factories(id),
  department_id  INTEGER NOT NULL REFERENCES departments(id),
  equipment_id   INTEGER REFERENCES equipment(id) ON DELETE SET NULL,
  position       TEXT NOT NULL,
  component      TEXT NOT NULL DEFAULT 'OTHER',
  is_active      BOOLEAN NOT NULL DEFAULT TRUE,
  notes          TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_vibration_points_department ON vibration_points(department_id);
CREATE INDEX IF NOT EXISTS idx_vibration_points_equipment ON vibration_points(equipment_id);

CREATE TABLE IF NOT EXISTS vibration_readings (
  id             SERIAL PRIMARY KEY,
  point_id       INTEGER NOT NULL REFERENCES vibration_points(id) ON DELETE CASCADE,
  measured_date  DATE NOT NULL,
  value_h        NUMERIC(10,4),
  value_v        NUMERIC(10,4),
  value_a        NUMERIC(10,4),
  value_max      NUMERIC(10,4) NOT NULL,
  source         TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (point_id, measured_date)
);

CREATE INDEX IF NOT EXISTS idx_vibration_readings_date ON vibration_readings(measured_date);

-- hashed keys of the source workbook (machine code + position), so a new monthly
-- file finds its points again without the real machine code being stored
ALTER TABLE vibration_points ADD COLUMN IF NOT EXISTS source_key TEXT;
ALTER TABLE vibration_points ADD COLUMN IF NOT EXISTS machine_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_vibration_points_source_key ON vibration_points(source_key);

-- thermal imaging at the oil sampling points of gearboxes and hydraulic stations
-- (one reading per point and date; the thermal image is kept in attachments)
CREATE TABLE IF NOT EXISTS thermal_readings (
  id            SERIAL PRIMARY KEY,
  point_id      INTEGER NOT NULL REFERENCES vibration_points(id) ON DELETE CASCADE,
  measured_date DATE NOT NULL,
  temp_max      NUMERIC(8,2) NOT NULL,
  temp_ambient  NUMERIC(8,2),
  note          TEXT,
  entered_by    INTEGER REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (point_id, measured_date)
);
CREATE INDEX IF NOT EXISTS idx_thermal_readings_date ON thermal_readings(measured_date);

-- temperature limits per component; seeded with provisional values that the
-- department still has to confirm (confirmed = FALSE)
CREATE TABLE IF NOT EXISTS thermal_limits (
  component   TEXT PRIMARY KEY,
  warn_c      NUMERIC(8,2) NOT NULL,
  crit_c      NUMERIC(8,2) NOT NULL,
  confirmed   BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by  INTEGER REFERENCES users(id),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO thermal_limits (component, warn_c, crit_c) VALUES ('GEARBOX', 80, 90), ('HYDRAULIC', 60, 70)
  ON CONFLICT (component) DO NOTHING;

-- abnormality records can now come from vibration or thermal readings too
ALTER TABLE abnormality_records ADD COLUMN IF NOT EXISTS source_type TEXT NOT NULL DEFAULT 'OIL';
ALTER TABLE abnormality_records ADD COLUMN IF NOT EXISTS vibration_point_id INTEGER REFERENCES vibration_points(id) ON DELETE SET NULL;
ALTER TABLE abnormality_records ADD COLUMN IF NOT EXISTS measured_date DATE;
ALTER TABLE abnormality_records ALTER COLUMN sample_id DROP NOT NULL;
ALTER TABLE abnormality_records ALTER COLUMN equipment_id DROP NOT NULL;
CREATE INDEX IF NOT EXISTS idx_abnormality_point ON abnormality_records(vibration_point_id);

-- ===========================================================================
-- EQUIPMENT MAINTENANCE MODULES / 设备保全模块
-- ===========================================================================

-- thermal imaging points per production process (mixing, extrusion, building,
-- curing): electrical connections, motors, gearboxes, bearings, hydraulics.
-- warn_c / crit_c are per point because an electrical joint and a motor body
-- have very different normal temperatures.
CREATE TABLE IF NOT EXISTS process_thermal_points (
  id            SERIAL PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,
  process       TEXT NOT NULL CHECK (process IN ('MIXING', 'EXTRUSION', 'BUILDING', 'CURING')),
  component     TEXT NOT NULL CHECK (component IN ('ELECTRICAL', 'MOTOR', 'GEARBOX', 'BEARING', 'HYDRAULIC', 'OTHER')),
  name_vi       TEXT NOT NULL,
  name_zh       TEXT NOT NULL,
  equipment_id  INTEGER REFERENCES equipment(id) ON DELETE SET NULL,
  warn_c        NUMERIC(8,2) NOT NULL,
  crit_c        NUMERIC(8,2) NOT NULL,
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  is_demo       BOOLEAN NOT NULL DEFAULT FALSE,
  notes         TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (crit_c > warn_c)
);
CREATE INDEX IF NOT EXISTS idx_process_thermal_points_process ON process_thermal_points(process);

-- one reading per point and date; thermal images are kept in attachments
-- (entity_type = 'process_thermal_reading', several images per reading)
CREATE TABLE IF NOT EXISTS process_thermal_readings (
  id            SERIAL PRIMARY KEY,
  point_id      INTEGER NOT NULL REFERENCES process_thermal_points(id) ON DELETE CASCADE,
  measured_date DATE NOT NULL,
  temp_max      NUMERIC(8,2) NOT NULL,
  temp_ambient  NUMERIC(8,2),
  note          TEXT,
  entered_by    INTEGER REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (point_id, measured_date)
);
CREATE INDEX IF NOT EXISTS idx_process_thermal_readings_date ON process_thermal_readings(measured_date);

-- breakdowns (stoppages) used for MTTR / MTBF
CREATE TABLE IF NOT EXISTS breakdowns (
  id            SERIAL PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,
  equipment_id  INTEGER NOT NULL REFERENCES equipment(id) ON DELETE CASCADE,
  started_at    TIMESTAMPTZ NOT NULL,
  ended_at      TIMESTAMPTZ,
  cause_vi      TEXT NOT NULL,
  cause_zh      TEXT,
  action_vi     TEXT,
  action_zh     TEXT,
  is_demo       BOOLEAN NOT NULL DEFAULT FALSE,
  entered_by    INTEGER REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);
CREATE INDEX IF NOT EXISTS idx_breakdowns_started ON breakdowns(started_at);

-- Breakdowns imported from the sections' monthly MTTR/MTBF workbooks.
-- The machine may not exist in the equipment master, so its code and name are kept as text.
ALTER TABLE breakdowns ALTER COLUMN equipment_id DROP NOT NULL;
ALTER TABLE breakdowns ADD COLUMN IF NOT EXISTS asset_code TEXT;
ALTER TABLE breakdowns ADD COLUMN IF NOT EXISTS asset_name TEXT;
ALTER TABLE breakdowns ADD COLUMN IF NOT EXISTS location TEXT;
ALTER TABLE breakdowns ADD COLUMN IF NOT EXISTS section TEXT;
ALTER TABLE breakdowns ADD COLUMN IF NOT EXISTS note TEXT;
ALTER TABLE breakdowns ADD COLUMN IF NOT EXISTS import_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_breakdowns_import_key ON breakdowns(import_key) WHERE import_key IS NOT NULL;

-- Planned running hours per section and month (summary sheet of the workbook),
-- used for MTBF = planned running hours / breakdowns, as in the sections' report.
CREATE TABLE IF NOT EXISTS breakdown_runtime (
  month            TEXT NOT NULL CHECK (month ~ '^[0-9]{4}-[0-9]{2}$'),
  section          TEXT NOT NULL,
  runtime_hours    NUMERIC(14,2) NOT NULL CHECK (runtime_hours > 0),
  reported_count   INTEGER,
  reported_minutes NUMERIC(14,1),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (month, section)
);


-- Oil files of the lubrication team: change plan per sampling point, imported samples
ALTER TABLE sampling_points ADD COLUMN IF NOT EXISTS component TEXT;
ALTER TABLE sampling_points ADD COLUMN IF NOT EXISTS last_oil_change DATE;
ALTER TABLE sampling_points ADD COLUMN IF NOT EXISTS change_cycle_months INTEGER;
ALTER TABLE sampling_points ADD COLUMN IF NOT EXISTS next_oil_change DATE;
ALTER TABLE sampling_points ADD COLUMN IF NOT EXISTS plan_note TEXT;
ALTER TABLE oil_samples ADD COLUMN IF NOT EXISTS import_key TEXT;
ALTER TABLE oil_samples ADD COLUMN IF NOT EXISTS source TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_oil_samples_import_key ON oil_samples(import_key) WHERE import_key IS NOT NULL;

-- Weekly thermal imaging record per area (热成像检测记录表): week log, findings with fix tracking, yearly plan
CREATE TABLE IF NOT EXISTS thermal_inspections (
  id           SERIAL PRIMARY KEY,
  area         TEXT NOT NULL,
  year         INTEGER NOT NULL,
  week         INTEGER NOT NULL,
  inspected_on DATE,
  status       TEXT NOT NULL DEFAULT 'DONE',
  scope        TEXT,
  inspector    TEXT,
  high_count   INTEGER,
  mid_count    INTEGER,
  note         TEXT,
  source       TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (area, year, week)
);

CREATE TABLE IF NOT EXISTS thermal_findings (
  id             SERIAL PRIMARY KEY,
  inspection_id  INTEGER NOT NULL REFERENCES thermal_inspections(id) ON DELETE CASCADE,
  equipment_code TEXT,
  equipment      TEXT NOT NULL,
  location       TEXT,
  temperature    NUMERIC,
  detected_on    DATE,
  photo_before   TEXT,
  suggestion     TEXT,
  planned_fix    TEXT,
  done_on        DATE,
  recheck_temp   NUMERIC,
  recheck_text   TEXT,
  photo_after    TEXT,
  repair_note    TEXT,
  cause          TEXT,
  import_key     TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_thermal_findings_import_key ON thermal_findings(import_key) WHERE import_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_thermal_findings_inspection ON thermal_findings(inspection_id);

CREATE TABLE IF NOT EXISTS thermal_plan_items (
  id            SERIAL PRIMARY KEY,
  area          TEXT NOT NULL,
  year          INTEGER NOT NULL,
  department    TEXT,
  location      TEXT NOT NULL,
  part          TEXT NOT NULL,
  cycle_text    TEXT,
  cycle_weeks   INTEGER,
  inspector     TEXT,
  planned_weeks INTEGER[] NOT NULL DEFAULT '{}',
  done_weeks    INTEGER[] NOT NULL DEFAULT '{}',
  import_key    TEXT NOT NULL UNIQUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- fixed points per area: the section (khoa / 科室) and the machine code as written, even when the machine is not in the equipment list
ALTER TABLE process_thermal_points ADD COLUMN IF NOT EXISTS area TEXT;
ALTER TABLE process_thermal_points ADD COLUMN IF NOT EXISTS machine_code TEXT;

-- extrusion is written 压出 in department names (the plant's term)
UPDATE departments SET name_zh = replace(name_zh, '挤出', '压出') WHERE name_zh LIKE '%挤出%';

-- workshops left with the old demo names after the demo data was removed take the process names
UPDATE departments SET name_vi = split_part(code, '-', 1) || ' Luyện su', name_zh = split_part(code, '-', 1) || ' 密炼' WHERE code IN ('TBR-MIX', 'PCR-MIX') AND name_vi = 'Phân xưởng trộn cao su';
UPDATE departments SET name_vi = split_part(code, '-', 1) || ' Ép đùn - chuẩn bị', name_zh = split_part(code, '-', 1) || ' 压出' WHERE code IN ('TBR-PREP', 'PCR-PREP') AND name_vi = 'Phân xưởng chuẩn bị nguyên liệu';
UPDATE departments SET name_vi = split_part(code, '-', 1) || ' Lưu hóa', name_zh = split_part(code, '-', 1) || ' 硫化' WHERE code IN ('TBR-VULC', 'PCR-VULC') AND name_vi = 'Phân xưởng lưu hóa';

-- factories still carrying the demo or the first default name are shown by their code (TBR / PCR); the admin can rename them
UPDATE factories SET name_vi = code, name_zh = code
  WHERE (code = 'TBR' AND name_vi = 'Nhà máy lốp xe tải (TBR)') OR (code = 'PCR' AND name_vi = 'Nhà máy lốp xe du lịch (PCR)')
     OR (name_vi = 'Nhà máy ' || code AND name_zh = code || ' 工厂');
