const ExcelJS = require('exceljs')
const fs = require('fs')
const path = require('path')

const BASE = 'http://localhost:3001'
let cookie = ''
let csrf = ''

async function call(method, url, body, isForm) {
  const headers = { Accept: 'application/json' }
  if (cookie) headers.Cookie = cookie
  if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json'
  if (method !== 'GET' && csrf) headers['X-CSRF-Token'] = csrf
  let payload
  if (isForm) payload = body
  else if (body !== undefined) payload = JSON.stringify(body)
  const res = await fetch(BASE + url, { method, headers, body: payload, redirect: 'manual' })
  const setCookie = res.headers.getSetCookie ? res.headers.getSetCookie() : []
  if (setCookie.length) cookie = setCookie.map((c) => c.split(';')[0]).join('; ')
  const ct = res.headers.get('content-type') || ''
  let data
  if (ct.includes('application/json')) data = await res.json()
  else data = Buffer.from(await res.arrayBuffer())
  return { status: res.status, data, headers: res.headers }
}

const ok = (label, cond, extra) => console.log((cond ? 'PASS' : 'FAIL') + ' - ' + label + (extra !== undefined ? ' :: ' + JSON.stringify(extra).slice(0, 220) : ''))

;(async () => {
  // login
  const login = await call('POST', '/api/auth/login', { username: 'admin', password: 'Oac@2026' })
  csrf = login.data.csrfToken
  ok('login admin', login.status === 200)

  // ---------- oil master CRUD ----------
  const create = await call('POST', '/api/master-data/oil-master', {
    code: 'TEST-HYD-68', nameVi: 'Dầu thử nghiệm ISO VG 68', nameZh: '试验液压油 ISO VG 68',
    brand: 'TestBrand', oilType: 'HYDRAULIC_OIL', isoVg: '68', viscosityGrade: 'ISO VG 68',
    manufacturer: 'Tester', standardViscosity: 68, referenceTemperature: 40,
    waterLimit: 0.05, nasLimit: 18, tanLimit: 1.2, notes: 'Phase 2 test'
  })
  ok('create oil master', create.status === 201, create.data)
  const oilId = create.data.id

  const dup = await call('POST', '/api/master-data/oil-master', {
    code: 'test-hyd-68', nameVi: 'Trùng mã', nameZh: '重复编码', oilType: 'HYDRAULIC_OIL'
  })
  ok('duplicate oil code rejected', dup.status === 409, dup.data)

  const update = await call('PUT', '/api/master-data/oil-master/' + oilId, {
    code: 'TEST-HYD-68', nameVi: 'Dầu thử nghiệm (cập nhật)', nameZh: '试验液压油（更新）',
    brand: 'TestBrand', oilType: 'HYDRAULIC_OIL', isoVg: '68', standardViscosity: 68,
    waterLimit: 0.04, nasLimit: 18, tanLimit: 1.2
  })
  ok('update oil master', update.status === 200, update.data)

  const invalid = await call('POST', '/api/master-data/oil-master', { code: 'X', nameVi: 'a', nameZh: 'b', oilType: '' })
  ok('validation error on missing fields', invalid.status === 400, invalid.data)

  // ---------- standards ----------
  const badStandard = await call('POST', '/api/master-data/oil-master/' + oilId + '/standards', {
    parameterCode: 'VISCOSITY_40', parameterNameVi: 'Độ nhớt', parameterNameZh: '运动粘度',
    unit: 'mm²/s', limitType: 'RANGE', limitMin: 60, limitMax: 75, warnMin: 50, warnMax: 80
  })
  ok('standard hierarchy validation', badStandard.status === 400, badStandard.data)

  const std = await call('POST', '/api/master-data/oil-master/' + oilId + '/standards', {
    parameterCode: 'VISCOSITY_40', parameterNameVi: 'Độ nhớt động ở 40°C', parameterNameZh: '40°C 运动粘度',
    unit: 'mm²/s', limitType: 'RANGE', limitMin: 64, limitMax: 72, warnMin: 66, warnMax: 70,
    critMin: 62, critMax: 74, testMethod: 'ASTM D445'
  })
  ok('create standard', std.status === 201, std.data)

  const stdDup = await call('POST', '/api/master-data/oil-master/' + oilId + '/standards', {
    parameterCode: 'VISCOSITY_40', parameterNameVi: 'Độ nhớt trùng', parameterNameZh: '重复参数',
    unit: 'mm²/s', limitType: 'RANGE', limitMin: 60, limitMax: 76
  })
  ok('duplicate parameter rejected', stdDup.status === 409)

  const stdUpdate = await call('PUT', '/api/master-data/oil-master/standards/' + std.data.id, {
    parameterCode: 'VISCOSITY_40', parameterNameVi: 'Độ nhớt động ở 40°C', parameterNameZh: '40°C 运动粘度',
    unit: 'mm²/s', limitType: 'RANGE', limitMin: 63, limitMax: 73, warnMin: 66, warnMax: 70,
    critMin: 61, critMax: 75, testMethod: 'ASTM D445'
  })
  ok('update standard', stdUpdate.status === 200, stdUpdate.data)

  // ---------- equipment CRUD ----------
  const eqCreate = await call('POST', '/api/master-data/equipment', {
    code: 'TEST-EQ-01', nameVi: 'Thiết bị thử nghiệm', nameZh: '试验设备',
    factoryId: 1, departmentId: 1, equipmentType: 'MIXER', oilMasterId: oilId,
    lubricationPoint: 'Điểm bôi trơn chính', oilCapacityL: 500, status: 'ACTIVE'
  })
  ok('create equipment', eqCreate.status === 201, eqCreate.data)
  const eqId = eqCreate.data.id

  const badFactory = await call('POST', '/api/master-data/equipment', {
    code: 'TEST-EQ-02', nameVi: 'x', nameZh: 'x', factoryId: 2, departmentId: 1
  })
  ok('factory/department mismatch rejected', badFactory.status === 400, badFactory.data)

  const sp = await call('POST', '/api/master-data/sampling-points', {
    code: 'TEST-EQ-01-P1', nameVi: 'Bể trộn', nameZh: '混炼槽', equipmentId: eqId, location: 'Bể số 1'
  })
  ok('create sampling point', sp.status === 201, sp.data)

  const spDel = await call('DELETE', '/api/master-data/sampling-points/' + sp.data.id)
  ok('delete unused sampling point', spDel.status === 200, spDel.data)

  // delete protections
  const delOil = await call('DELETE', '/api/master-data/oil-master/' + oilId)
  ok('delete oil with standards blocked', delOil.status === 409, delOil.data)

  // ---------- exports ----------
  const xlsx = await call('GET', '/api/master-data/oil-master/export?format=xlsx')
  const isZip = Buffer.isBuffer(xlsx.data) && xlsx.data.slice(0, 2).toString() === 'PK'
  ok('export oil master xlsx', xlsx.status === 200 && isZip && xlsx.data.length > 3000, { bytes: xlsx.data.length })
  fs.writeFileSync(path.join(__dirname, '..', 'docs', 'sample-oil-master-export.xlsx'), xlsx.data)

  const csv = await call('GET', '/api/master-data/oil-master/export?format=csv')
  ok('export oil master csv', csv.status === 200 && csv.data.toString('utf8').includes('Oil ID'), csv.data.toString('utf8').split('\n')[0])

  const stdXlsx = await call('GET', '/api/master-data/oil-master/standards/export?format=xlsx')
  ok('export standards xlsx', stdXlsx.status === 200 && Buffer.isBuffer(stdXlsx.data))

  const tmpl = await call('GET', '/api/master-data/import/template/oil_master')
  ok('import template download', tmpl.status === 200 && Buffer.isBuffer(tmpl.data))

  // ---------- import ----------
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Oil Master')
  ws.addRow(['Oil ID (Mã dầu)', 'Oil Name VI', '油品名称', 'Brand', 'Oil Type', 'ISO VG', 'Department Code', 'Standard Viscosity', 'Water Limit (%)', 'NAS Limit', 'TAN Limit', 'Notes'])
  ws.addRow(['IMP-HYD-100', 'Dầu import 100', '导入油品 100', 'ImpBrand', 'HYDRAULIC_OIL', '100', 'PCR-MIX', '100', '0.05', '18', '1.2', 'imported'])
  ws.addRow(['HYD-320', 'Trùng mã', '重复编码', 'X', 'HYDRAULIC_OIL', '320', 'PCR-MIX', '320', '0.05', '19', '1.5', ''])
  ws.addRow(['', 'Thiếu mã', '缺少编码', 'X', 'HYDRAULIC_OIL', '', '', '', '', '', '', ''])
  ws.addRow(['IMP-BAD-NUM', 'Số sai', '数值错误', 'X', 'HYDRAULIC_OIL', '', 'PCR-MIX', 'abc', '', '', '', ''])
  ws.addRow(['IMP-BAD-REF', 'Ref sai', '引用错误', 'X', 'HYDRAULIC_OIL', '', 'NO-SUCH-DEPT', '100', '', '', '', ''])
  const buf = await wb.xlsx.writeBuffer()

  const form = new FormData()
  form.append('entity', 'oil_master')
  form.append('file', new Blob([buf]), 'import-test.xlsx')
  const preview = await call('POST', '/api/master-data/import/preview', form, true)
  ok('import preview', preview.status === 200, preview.data)
  if (preview.status === 200) {
    console.log('   preview:', JSON.stringify({
      total: preview.data.totalRows, valid: preview.data.validRows,
      error: preview.data.errorRows, dup: preview.data.duplicateRows
    }))
    const dupRow = preview.data.rows.find((r) => r.status === 'DUPLICATE')
    ok('duplicate detected in import', Boolean(dupRow), dupRow && dupRow.errors[0].message)
    const errRow = preview.data.rows.find((r) => r.status === 'ERROR')
    ok('row errors reported', Boolean(errRow), errRow && errRow.errors.map((e) => e.field + ':' + e.message).slice(0, 3))
    const before = await call('GET', '/api/master-data/oil-master?q=IMP-HYD-100')
    ok('nothing written before confirm', before.data.total === 0, { total: before.data.total })

    const commit = await call('POST', '/api/master-data/import/commit', { batchId: preview.data.batchId, entity: 'oil_master' })
    ok('import commit', commit.status === 200 && commit.data.inserted === 1, commit.data)

    const after = await call('GET', '/api/master-data/oil-master?q=IMP-HYD-100')
    ok('row inserted after confirm', after.data.total === 1, { total: after.data.total })

    const again = await call('POST', '/api/master-data/import/commit', { batchId: preview.data.batchId, entity: 'oil_master' })
    ok('double commit rejected', again.status === 409)
  }

  // ---------- RBAC ----------
  await call('POST', '/api/auth/logout')
  const labLogin = await call('POST', '/api/auth/login', { username: 'lab', password: 'Oac@2026' })
  csrf = labLogin.data.csrfToken
  const labCreate = await call('POST', '/api/master-data/oil-master', { code: 'LAB-TRY', nameVi: 'x', nameZh: 'x', oilType: 'HYDRAULIC_OIL' })
  ok('laboratory cannot create oil master', labCreate.status === 403, labCreate.data)
  const labStd = await call('POST', '/api/master-data/oil-master/' + oilId + '/standards', { parameterCode: 'X', parameterNameVi: 'x', parameterNameZh: 'x', limitMax: 1 })
  ok('laboratory cannot edit standards', labStd.status === 403)
  const labImport = await call('POST', '/api/master-data/import/preview', (() => { const f = new FormData(); f.append('entity', 'oil_master'); f.append('file', new Blob([buf]), 'x.xlsx'); return f })(), true)
  ok('laboratory cannot import', labImport.status === 403)

  // ---------- audit ----------
  await call('POST', '/api/auth/logout')
  const adminLogin = await call('POST', '/api/auth/login', { username: 'admin', password: 'Oac@2026' })
  csrf = adminLogin.data.csrfToken
  const audit = await call('GET', '/api/admin/audit-logs?limit=120')
  const actions = audit.data.items.map((i) => i.action + ':' + i.entityType)
  ok('audit log records CRUD', actions.some((a) => a.includes('CREATE:oil_master')) && actions.some((a) => a.includes('UPDATE:oil_master')) && actions.some((a) => a.includes('IMPORT_COMMIT')), actions.slice(0, 8))

  // cleanup created test records
  const cleanup = await call('GET', '/api/master-data/oil-master?q=TEST-HYD-68')
  for (const item of cleanup.data.items || []) {
    const stds = await call('GET', '/api/master-data/oil-master/' + item.id + '/standards')
    for (const s of stds.data.items || []) await call('DELETE', '/api/master-data/oil-master/standards/' + s.id)
    await call('DELETE', '/api/master-data/equipment/' + eqId)
    await call('DELETE', '/api/master-data/oil-master/' + item.id)
  }
  const cleanup2 = await call('GET', '/api/master-data/oil-master?q=IMP-HYD-100')
  for (const item of cleanup2.data.items || []) await call('DELETE', '/api/master-data/oil-master/' + item.id)
  console.log('cleanup done')
})().catch((e) => { console.error('TEST ERROR', e); process.exit(1) })
