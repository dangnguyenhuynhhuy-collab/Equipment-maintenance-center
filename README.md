# EQUIPMENT MAINTENANCE CENTER
### 设备保全管理中心

Hệ thống quản lý bảo trì thiết bị cho nhà máy sản xuất lốp xe, dựng trên khung của **OIL ANALYSIS CENTER**
(React + Express + PostgreSQL, song ngữ Việt – Trung, phân quyền, nhập xuất Excel).
轮胎工厂设备保全管理系统，基于 OIL ANALYSIS CENTER 框架构建。


### Cài trên Windows bằng cách bấm đúp

1. Bấm đúp `cai-dat.bat` (lần đầu, cần mạng): tải thư viện và tạo cơ sở dữ liệu.
2. Bấm đúp `chay-app.bat` mỗi khi dùng: app mở ở http://localhost:5173, không cần mạng.

### Tự chạy khi mở Windows

- Bấm đúp **tu-chay-khi-mo-may.bat** một lần: app tự chạy mỗi lần đăng nhập Windows, trong cửa sổ thu nhỏ dưới thanh tác vụ
  (file chạy là `chay-ngam.bat`). Nếu chuyển thư mục app sang chỗ khác thì bấm lại file này.
- Muốn chạy ẩn hoàn toàn (không có cửa sổ) thì bấm **tu-chay-an-khi-mo-may.bat** thay cho file trên: app chạy ẩn ngay
  và mỗi lần mở máy (qua `chay-an.vbs`), thông báo của app ghi vào `app-log.txt`. Chỉ dùng một trong hai file.
- **dung-app.bat**: dừng app đang chạy (cần dừng trước khi sao lưu).
- **tat-tu-chay.bat**: bỏ chế độ tự chạy.


### Sao lưu lên OneDrive

Tắt app rồi bấm đúp **sao-luu.bat**: toàn bộ thư mục `server\data` (cơ sở dữ liệu và ảnh) được chép vào OneDrive, thư mục
`EMC-sao-luu\<ngày giờ>`. Không đặt chính thư mục app hay `server\data` bên trong OneDrive khi app đang chạy, vì đồng bộ có thể làm hỏng cơ sở dữ liệu.
Khôi phục: tắt app, chép thư mục `data` trong bản sao đè vào `server\data`.

### Nhập file kiểm dầu và kế hoạch thay dầu

Trang **Nhập file kiểm dầu**: chọn một hoặc nhiều file .xlsx cùng lúc. App nhận ba kiểu file theo tiêu đề cột:
kết quả kiểm dầu hằng tháng (取样点 / 检测时间 / 运动粘度 / 酸值 / 水分 / 闪点), kết quả nhà cung ứng (设备代码 / NAS)
và kế hoạch thay dầu theo chu kỳ (换油周期). Tên file nên có tháng (vd "10月份…") để app sửa ngày bị đảo ngày–tháng.
Máy, điểm lấy mẫu và loại dầu chưa có được tạo mới; dòng nào lệch (độ nhớt ngoài khoảng nhưng ghi 合格, ngày sai năm…) được liệt kê để xem lại.
Trang **Kế hoạch thay dầu** hiện các điểm quá hạn, sắp đến hạn trong 30 ngày, chưa đến hạn.

Không có file sẵn thì bấm **Tải file mẫu Excel** trên trang này: sheet "Kết quả kiểm dầu" (mỗi dòng một mẫu: khu vực, mã máy,
vị trí, loại dầu, ngày châm, ngày kiểm tra, độ nhớt, TAN, nước, chớp cháy, kết luận) và sheet "Kế hoạch thay dầu"
(mỗi dòng một bộ phận: ngày thay gần nhất, chu kỳ). Điền xong chọn file đó để nhập như file thường; dòng ví dụ mã VD-… được bỏ qua.

### Tiêu chuẩn dầu 46 / 220 / 320 và kế hoạch kiểm tra năm

- Lần chạy đầu của bản này tự tạo 3 loại dầu HYD-VG46, GEAR-VG220, GEAR-VG320 với tiêu chuẩn theo bảng 标准 của bộ phận:
  độ nhớt 40 °C ±10% cấp VG, TAN ≤ 0,5 mgKOH/g, chớp cháy ≥ 200 °C, nước ≤ 0,05% (thủy lực) / ≤ 0,5% (bánh răng),
  độ sạch NAS ≤ 9 cho dầu thủy lực (NAS 1638 đã ngừng cho thiết kế mới từ 2001, thay bằng SAE AS4059; NAS 9 ≈ ISO 4406 20/18/15,
  mức khuyến nghị cho bơm bánh răng / cánh gạt áp thấp và trung bình). Mức cảnh báo / nguy hiểm là đề xuất, sửa ở Danh mục dầu.
  Nút **Nạp tiêu chuẩn 46/220/320** ở Danh mục dầu ghi lại bộ tiêu chuẩn này.
- Trang **Kế hoạch thay dầu** → **Kế hoạch kiểm tra theo năm**: lịch từng tháng (ngày đến hạn = lần thay dầu gần nhất + chu kỳ),
  hàng thực tế lấy từ mẫu dầu đã nhập, lọc TBR / PCR, **Xuất Excel** theo mẫu 计划 / 实际. File kế hoạch không có dòng tiêu đề
  (cột STT, 工序, 设备名称, 大部件, 中部件, 小部件, 加油时间, 换油周期) cũng đọc được.

### Nhập điểm đo nhiệt hàng loạt

Trang **Ảnh nhiệt theo công đoạn** → **Nhập điểm từ Excel** → **Tải file mẫu**. Sheet "Điểm đo": mỗi dòng một điểm (mã, công đoạn, khu vực, loại, mã máy, tên, ngưỡng;
bỏ trống ngưỡng thì lấy mặc định theo loại). Sheet "Kết quả đo" (không bắt buộc): mỗi dòng một lần đo. Mã đã có thì được cập nhật.

Sau khi có điểm cố định theo khu vực, có hai cách nhập kết quả (chỉ số liệu, không gắn ảnh):

- **Nhập kết quả đo**: chọn khu vực (và máy nếu muốn), ngày đo, gõ nhiệt độ max từng điểm, lưu một lần.
- **Nhập kết quả từ Excel**: chọn khu vực và ngày, **Tải file mẫu** (đã có sẵn mã điểm, máy, vị trí, ngưỡng, lần đo trước),
  điền cột nhiệt độ (ô tự tô vàng / đỏ khi vượt ngưỡng), rồi chọn file đó để nhập. Dòng để trống nhiệt độ được bỏ qua.

Khi nhập điểm từ Excel có thể tick **Xoá các điểm DEMO**.

## Module bảo trì mới / 新增设备保全模块

| Module | Đường dẫn | Nội dung |
|---|---|---|
| Ảnh nhiệt công đoạn / 工序红外热像 | `/process-thermal` | Điểm đo theo 4 công đoạn **luyện su, ép đùn, thành hình, lưu hóa** (密炼、压出、成型、硫化); loại điểm: đấu nối điện, thân động cơ, hộp giảm tốc, ổ trục, thủy lực; ngưỡng cảnh báo / nguy hiểm riêng từng điểm; biểu đồ xu hướng; nhập số liệu trên app hoặc bằng file Excel mẫu |
| Báo cáo bảo trì tháng / 设备保全月报 | `/maintenance-report` | Tự tổng hợp ảnh nhiệt, rung động cấp C/D, kế hoạch tháng tới kèm đề xuất xử lý; chế độ **song ngữ / tiếng Việt / tiếng Trung**; sao chép văn bản, **xuất Excel** |
| Dashboard | `/dashboard` | Khối tóm tắt bảo trì ở đầu trang |

Các module sẵn có của khung (dầu bôi trơn, rung động, ảnh nhiệt hộp số / trạm thủy lực, tình trạng hộp số, bất thường, báo cáo) được giữ nguyên.


**Dữ liệu DEMO:** từ bản này app không tạo dữ liệu DEMO nữa (`SEED_DEMO_DATA` mặc định `false`), và lần chạy đầu của bản này tự xoá dữ liệu DEMO cũ trong cơ sở dữ liệu (mọi dòng `is_demo = TRUE` cùng mẫu, kết quả, kế hoạch, bất thường gắn với máy hoặc dầu DEMO; tài khoản DEMO không phải quản trị bị khoá). Dữ liệu thật không bị đụng tới.

**Quyền:** `maintenance.view` (mọi vai trò), `maintenance.edit` (Quản trị, Kỹ sư RCL); xuất Excel dùng `report.export`.

**API:** `/api/maintenance/thermal/*`, `/api/maintenance/report/monthly(.xlsx)`.

---

## Khung gốc: OIL ANALYSIS CENTER / 原框架说明

Hệ thống quản lý, theo dõi và phân tích chất lượng dầu bôi trơn công nghiệp cho nhà máy sản xuất lốp xe.
工业润滑油全流程质量管理与分析系统（轮胎制造行业）。

---

## 1. Công nghệ đã sử dụng / 技术栈

| Lớp | Công nghệ | Ghi chú |
|---|---|---|
| Frontend | React 18 + TypeScript + Vite + Tailwind CSS 3 | Giao diện song ngữ, responsive |
| Biểu đồ | Recharts | Dữ liệu trực tiếp từ API |
| Backend | Node.js 22 + Express 4 + TypeScript | REST API, validation bằng Zod |
| Database | **PostgreSQL** — nhúng PGlite (mặc định) hoặc server thật | SQL chuẩn PostgreSQL, đổi driver bằng 1 biến môi trường |
| Bảo mật | bcryptjs, session cookie httpOnly, CSRF double-submit, RBAC server-side | |

### Vì sao dùng PGlite thay vì PostgreSQL server?
Môi trường triển khai hiện tại **không có PostgreSQL server** và không thể cài đặt service.
PGlite là **PostgreSQL thật** (PostgreSQL 19.0 biên dịch sang WASM) chạy in-process, dữ liệu lưu trên
filesystem, hỗ trợ đầy đủ SQL chuẩn (transaction, CTE, FILTER, JSONB, index, FK).

Toàn bộ truy vấn đi qua lớp truy cập duy nhất `server/src/db/index.ts` dùng placeholder `$1` chuẩn
PostgreSQL → khi chuyển sang PostgreSQL server thật (Neon / RDS / self-hosted), **chỉ cần đổi driver**,
không phải sửa SQL.

### Hai chế độ database / 两种数据库模式

| Biến môi trường | Engine | Dùng khi |
|---|---|---|
| `DB_DRIVER=pglite` (mặc định) | PostgreSQL nhúng (WASM), dữ liệu ở `server/data/pgdata` | Demo, đánh giá, máy không có PostgreSQL |
| `DB_DRIVER=postgres` | PostgreSQL server thật qua `DATABASE_URL` | Production (Neon / RDS / Docker Compose) |

Cùng một bộ SQL, cùng một bộ migration, cùng một bộ seed. Driver `pg` được nạp **lazy** nên
bản cài đặt dùng PGlite không cần package này.

---

## 2. Cấu trúc thư mục / 项目结构

```
oil-analysis-center/
├── package.json                  # lệnh chung; server và web cài riêng (install:all)
├── Dockerfile                    # build production (server + SPA)
├── docker-compose.yml            # PostgreSQL + ứng dụng + Caddy (tuỳ chọn)
├── .env.example                  # mẫu cấu hình môi trường
├── scripts/
│   ├── restart-api.sh            # khởi động lại API (dev)
│   ├── db-reset.sh               # dựng lại database + seed
│   ├── test-empty-state.sh       # kiểm tra trạng thái Empty Data
│   ├── test-phase2.cjs           # 29 test API: CRUD, phân quyền, import/export
│   ├── e2e-phase2.cjs            # 8 test giao diện Phase 2 (Playwright)
│   ├── test-phase3.cjs           # 47 test API Phase 3: kế hoạch, mẫu, kết quả, import
│   ├── e2e-phase3.cjs            # 21 test giao diện Phase 3 (Playwright)
│   ├── cleanup-phase3.cjs        # dọn dữ liệu test Phase 3
│   ├── test-phase4.cjs           # 74 test API Phase 4: phân tích, bất thường, xu hướng
│   ├── e2e-phase4.cjs            # 24 test giao diện Phase 4 (Playwright)
│   ├── serve-preview.cjs         # server tĩnh cho bản xem trước (read-only)
│   ├── generate-preview-snapshot.cjs  # chụp ảnh chụp dữ liệu thật cho bản preview
│   ├── e2e-check.cjs             # test giao diện Phase 1 (Playwright)
│   └── cleanup-test-data.cjs     # dọn dữ liệu test trong database
├── server/
│   ├── src/
│   │   ├── index.ts              # bootstrap Express + static SPA
│   │   ├── config.ts             # cấu hình môi trường (.env)
│   │   ├── db/
│   │   │   ├── schema.sql        # 20 bảng PostgreSQL
│   │   │   ├── index.ts          # lớp truy cập DB (thay đổi driver tại đây)
│   │   │   ├── migrate.ts        # migration + vai trò chuẩn + tài khoản bootstrap
│   │   │   ├── seed.ts           # dữ liệu DEMO (đánh dấu rõ)
│   │   │   ├── backup.ts         # backup logic (JSON)
│   │   │   └── reset.ts          # xoá database cục bộ (chỉ dev)
│   │   ├── lib/                  # permissions, audit, password, status rules,
│   │   │                          #   sampleCode, planCode, datetime, analysis rules, excel helpers
│   │   ├── middleware/           # auth (session + CSRF), rbac, error handler
│   │   └── routes/               # auth, meta, dashboard, master-data, import/export,
│   │                              #   testplan, sample, result, analysis,
│   │                              #   abnormality, trend, admin
│   └── data/pgdata/              # database file (gitignored)
├── web/
│   ├── src/
│   │   ├── i18n/                 # từ điển song ngữ (VI / ZH)
│   │   ├── lib/                  # api client, auth context, types, format
│   │   ├── components/           # Layout, Sidebar, TopBar, widgets biểu đồ
│   │   ├── pages/                # Login, Dashboard, OilMaster, Equipment,
│   │   │                          #   TestPlan, Samples, Results,
│   │   │                          #   Analysis, Abnormality, Trend, Admin
│   │   └── config/modules.ts     # định nghĩa 11 module + phân quyền
│   └── dist/                     # bản build production
└── docs/
    ├── DEPLOYMENT.md             # hướng dẫn triển khai production (3 phương án)
    └── screenshots/              # ảnh kiểm thử giao diện
```

## 3. Chạy ứng dụng / 运行方式

### 3.1 Cài đặt lần đầu

```
cd oil-analysis-center
npm run install:all          # cài riêng gốc, server và web (không tạo liên kết thư mục)
cp .env.example .env          # tuỳ chọn, điều chỉnh PORT / PGDATA_DIR
npm run db:setup              # migration + nạp dữ liệu DEMO
```

### 3.2 Chạy ở chế độ phát triển (2 cổng, hot reload)

```
npm run dev
```

* Web (Vite): http://localhost:5173 → proxy `/api` sang http://localhost:3001
* API (Express): http://localhost:3001

### 3.3 Chạy production (1 cổng)

```
npm run build                 # build server + web
npm start                     # Express phục vụ cả API và SPA tại http://localhost:3001
```

### 3.4 Tài khoản DEMO / 演示账号

Mật khẩu DEMO nằm trong `server/src/db/seed.ts` (chỉ dùng cho môi trường phát triển).
Mọi tài khoản còn dùng mật khẩu mặc định **bắt buộc đổi mật khẩu ở lần đăng nhập tiếp theo**,
trừ khi đặt `ALLOW_DEFAULT_PASSWORDS=true` (chỉ dùng khi chạy các script test trên máy dev).

| Tài khoản | Vai trò | Quyền chính |
|---|---|---|
| `admin` | Quản trị viên / 系统管理员 | Toàn bộ hệ thống, tiêu chuẩn, tài khoản, cấu hình, backup |
| `rcl` | Kỹ sư RCL / RCL 工程师 | Kế hoạch lấy mẫu, nhập kết quả, phân tích, bất thường, báo cáo |
| `lab` | Phòng thí nghiệm / 化验室 | Nhận mẫu, nhập kết quả, đính kèm báo cáo — **không sửa tiêu chuẩn** |
| `viewer` | Người xem / 管理层 | Chỉ xem dashboard, báo cáo, tình trạng dầu |

> Tài khoản `admin` còn tồn tại sau khi xoá dữ liệu DEMO (cơ chế **bootstrap administrator**).
> Mật khẩu ban đầu lấy từ `BOOTSTRAP_ADMIN_USERNAME` / `BOOTSTRAP_ADMIN_PASSWORD` và phải đổi ở lần đăng nhập đầu tiên.

### 3.4.1 Bảo mật / 安全

| Cơ chế | Mô tả |
|---|---|
| Đổi mật khẩu bắt buộc | Tài khoản mới, mật khẩu do admin đặt lại, và tài khoản còn dùng mật khẩu mặc định phải đổi mật khẩu trước khi dùng hệ thống |
| Chính sách mật khẩu | ≥ 10 ký tự, có chữ và số, không chứa tên đăng nhập, không dùng mật khẩu mặc định |
| Giới hạn đăng nhập sai | 5 lần sai / tài khoản / 15 phút, 30 lần sai / IP / 15 phút → khóa 15 phút (HTTP 429) |
| Quản lý tài khoản | Admin → Tài khoản: thêm, sửa vai trò, khóa/mở, đặt lại mật khẩu (luôn giữ ít nhất 1 admin) |
| Header bảo mật | `X-Frame-Options`, `nosniff`, CSP (production), HSTS khi `COOKIE_SECURE=true` |
| Lỗi hệ thống | Chi tiết lỗi chỉ ghi vào log server, không trả về trình duyệt |
| `TRUST_PROXY` | Số reverse proxy phía trước app (mặc định 1). Đặt `0` nếu truy cập trực tiếp, để không thể giả IP qua `X-Forwarded-For` |

### 3.5 Chế độ Empty Data (không dùng dữ liệu DEMO)

```
cd server
SEED_DEMO_DATA=false npm run dev
```

Khi đó `dataset_mode = EMPTY`, dashboard hiển thị trạng thái **"Chưa có dữ liệu"** thay vì số liệu giả.

---

## 4. Cơ sở dữ liệu / 数据库

**22 bảng** (18 bảng theo yêu cầu + `sessions` + `result_revisions` + `import_batches` + `import_staging`):

```
roles · users · sessions · factories · departments · production_lines
equipment · sampling_points · oil_master · oil_standards · test_plans
oil_samples · laboratory_results · result_revisions · abnormality_records
corrective_actions · attachments · audit_logs · ai_analysis_history
system_settings
```

Mọi bảng có `id` duy nhất, `created_at`, `updated_at`; có index cho các trường lọc/tìm kiếm và
ràng buộc FK. Kiến trúc: Nhà máy → Phân xưởng → Dây chuyền → Thiết bị → Điểm lấy mẫu.

### Lệnh database

```
npm run db:migrate          # tạo/cập nhật schema
npm run db:seed             # nạp dữ liệu DEMO (bỏ qua nếu DB đã có dữ liệu)
npm run db:reset            # xoá DB cục bộ (chỉ development)
npm run backup                # backup JSON (cần dừng server trước)
```

**Backup trực tiếp khi server đang chạy:** đăng nhập admin → `GET /api/admin/backup`
(ghi ra `server/backups/oac-backup-<timestamp>.json`). Restore: nạp lại file JSON đó vào
PostgreSQL, hoặc khôi phục bằng cách chép nguyên thư mục `server/data/pgdata`.

---

## 5. API chính / 主要接口

| Method | Endpoint | Quyền |
|---|---|---|
| POST | `/api/auth/login` · `/api/auth/logout` | công khai / đăng nhập |
| GET | `/api/auth/me` · POST `/api/auth/language` | đã đăng nhập |
| GET | `/api/meta` | công khai (thông tin hệ thống + bộ lọc) |
| GET | `/api/dashboard/summary` | `dashboard.view` |
| GET | `/api/master-data/oil-master` | `oil_master.view` |
| GET | `/api/master-data/oil-master/:id/standards` | `standard.view` |
| GET | `/api/master-data/equipment` · `/sampling-points` | `equipment.view` |
| GET | `/api/admin/users` · `/roles` · `/audit-logs` · `/settings` · `/backup` | `admin.*` |
| POST/PUT/DELETE | `/api/master-data/oil-master[/:id]` | `oil_master.edit` / `.delete` |
| POST/PUT/DELETE | `/api/master-data/oil-master/:id/standards` · `/oil-master/standards/:id` | `standard.edit` |
| POST/PUT/DELETE | `/api/master-data/equipment[/:id]` · `/sampling-points[/:id]` | `equipment.edit` / `.delete` |
| GET | `/api/master-data/oil-master/export` · `/equipment/export` · `/oil-master/standards/export` | `oil_master.export` |
| POST | `/api/master-data/import/preview` → `/import/commit` | theo loại dữ liệu |
| GET | `/api/master-data/import/template/:entity` | theo loại dữ liệu |
| GET | `/api/test-plans` · `/api/test-plans/export` | `plan.view` / `plan.export` |
| POST/PUT/DELETE | `/api/test-plans[/:id]` · `/:id/copy` · `/:id/status` | `plan.edit` / `plan.delete` |
| GET | `/api/samples` · `/api/samples/:id` · `/api/samples/export` | `sample.view` / `sample.export` |
| POST/PUT/DELETE | `/api/samples[/:id]` · `/:id/status` · `/:id/attachments` | `sample.edit` / `sample.delete` |
| GET | `/api/samples/attachments/:id` | `sample.view` (tải tệp đính kèm) |
| GET | `/api/results` · `/api/results/parameters` · `/api/results/export` | `result.view` / `result.export` |
| POST/PUT/DELETE | `/api/results[/:id]` · `/api/results/:id/revisions` | `result.enter` / `result.edit` / `result.delete` |
| GET | `/api/results/compare?sampleId=&otherSampleId=` | `result.view` |
| GET | `/api/analysis` · `/api/analysis/samples/:id` · `/api/analysis/equipment/:id` | `analysis.view` |
| GET | `/api/abnormalities` · `/api/abnormalities/:id` · `/api/abnormalities/detect` | `abnormality.view` |
| POST/PUT/DELETE | `/api/abnormalities[/:id]` · `/:id/status` · `/:id/actions[/:actionId]` | `abnormality.edit` / `abnormality.close` / `abnormality.delete` |
| POST | `/api/abnormalities/:id/attachments` · GET `/api/abnormalities/attachments/:id` | `abnormality.edit` / `abnormality.view` |
| GET | `/api/trends/parameters` · `/api/trends?parameterCode=&equipmentId=` · `/api/trends/equipment/:id` | `trend.view` |

Tất cả endpoint (trừ đăng nhập) yêu cầu session cookie **httpOnly** + header `X-CSRF-Token` cho
method ghi. Phân quyền được kiểm tra **ở server**, không phải ẩn nút giao diện.

---

## 6. Quy tắc phân loại trạng thái dầu / 油品状态判定

Áp dụng **riêng cho từng loại dầu và từng chỉ tiêu**, dựa trên bảng `oil_standards`:

| Trạng thái | Điều kiện | Màu |
|---|---|---|
| GREEN – Bình thường | Trong cả giới hạn cảnh báo và giới hạn cho phép | Xanh |
| YELLOW – Cần theo dõi | Trong giới hạn cho phép nhưng đã vào vùng cảnh báo | Vàng |
| ORANGE – Bất thường | Vượt giới hạn cho phép | Cam |
| RED – Nghiêm trọng | Vượt giới hạn cảnh báo nghiêm trọng | Đỏ |
| PENDING_STANDARD | Chưa cấu hình tiêu chuẩn | Tím |

Nếu thiếu tiêu chuẩn → hiển thị *"Chưa cấu hình tiêu chuẩn – Pending Standard Configuration"*,
không tự suy đoán giới hạn kỹ thuật.

---

## 7. Lộ trình / 路线图

| Phase | Nội dung | Trạng thái |
|---|---|---|
| **Phase 1** | Cấu trúc dự án, database, xác thực, layout, sidebar 11 module, chuyển đổi Việt–Trung, dashboard | ✅ Hoàn thành |
| **Phase 2** | CRUD Oil Master / Thiết bị / Điểm lấy mẫu / Tiêu chuẩn kiểm nghiệm + Import/Export Excel | ✅ Hoàn thành |
| **Phase 3** | Test Plan, Sample Management, Laboratory Results, Import/Export Excel | ✅ Hoàn thành |
| **Phase 4** | Oil Condition Analysis, Quản lý bất thường & biện pháp, Trend Analysis | ✅ Hoàn thành |
| Phase 5 | Report Center (Excel/PDF/CSV, song ngữ). Đã bỏ AI Oil Analysis Assistant | ⏳ |
| Phase 6 | Rung động / 振动检测: cấp A/B/C/D theo 振动烈度, đối chiếu với dầu cùng thiết bị, tải file đo rung hằng tháng | ⏳ |
| Phase 6 | Kiểm thử chức năng, phân quyền, dữ liệu, responsive, xử lý lỗi | ⏳ |

Các module chưa triển khai hiển thị trang thông báo **phạm vi chức năng dự kiến** và
**không hiển thị bất kỳ số liệu giả nào**.

---

## 8. Quy trình Import / Export Excel

**Import (5 bước, không ghi đè dữ liệu hiện có):**

1. Chọn tệp `.xlsx` (có thể tải mẫu tại nút *Tải mẫu*).
2. Server kiểm tra **cấu trúc file**: thiếu cột bắt buộc → báo lỗi theo tên cột.
3. Kiểm tra **từng dòng**: ô bắt buộc trống, giá trị số/ngày sai định dạng, mã tham chiếu
   (phân xưởng / dây chuyền / loại dầu) không tồn tại → đánh dấu lỗi kèm thông báo.
4. Phát hiện **mã trùng** (đã có trong hệ thống hoặc trùng trong chính tệp) → đánh dấu *Trùng mã* và **bỏ qua**.
5. Hiển thị bảng xem trước + đếm số dòng hợp lệ / lỗi / trùng. Chỉ khi bấm **"Xác nhận ghi dữ liệu"**
   mới ghi vào bảng nghiệp vụ (ghi trong transaction, ghi audit log `IMPORT_COMMIT`).

**Export:** `.xlsx` (ExcelJS) hoặc `.csv` (UTF-8 BOM để Excel hiển thị đúng tiếng Việt / Trung).
Danh mục: Oil Master · Equipment · Standards (toàn bộ tiêu chuẩn của mọi loại dầu).
Phase 3 bổ sung: **Kế hoạch lấy mẫu dầu** · **Mẫu dầu** · **Kết quả kiểm tra mẫu**
(kết quả xuất theo đúng bộ lọc đang áp dụng: thời gian, thiết bị, loại dầu, phân loại trạng thái).

**Quản lý kiểm nghiệm (menu):** chỉ còn hai mục.
- **Kế hoạch lấy mẫu dầu** (`/test-plan`): tab *Lịch lấy mẫu theo năm* (lưới 计划 / 实际 theo tháng; nếu năm đó đã nhập kế hoạch lấy mẫu thì theo kế hoạch đó, chưa có thì tính theo chu kỳ thay dầu), *Danh sách kế hoạch* (nhập / xoá hàng loạt / xuất Excel) và *Hạn thay dầu*.
- **Kết quả kiểm tra mẫu** (`/results`): nút *Nhập file kiểm dầu* mở trang nhập file ngay tại chỗ; nhập kết quả sẽ tự đánh dấu kế hoạch lấy mẫu tương ứng là đã hoàn thành.
Các trang *Mẫu dầu* (`/samples`), *Kế hoạch thay dầu* (`/oil-plan`) và *Nhập file kiểm dầu* (`/oil-import`) vẫn mở được qua nút trong hai trang trên, chỉ không hiện ở menu.

**Bốn loại dữ liệu import:** `oil_master` · `equipment` · `test_plan` · `result`.
Với kết quả kiểm nghiệm, server tự tra cứu **tiêu chuẩn đã cấu hình** theo loại dầu của mẫu để điền
tên chỉ tiêu, đơn vị và giới hạn cho phép — dòng nào có mã mẫu không tồn tại hoặc chỉ tiêu chưa
được cấu hình cho loại dầu đó sẽ bị báo lỗi ở dòng đó.

**Quy tắc bảo vệ dữ liệu khi xoá:** hệ thống **từ chối xoá** bản ghi đang được tham chiếu
(dầu có tiêu chuẩn / thiết bị / mẫu, thiết bị có lịch sử kiểm nghiệm, tiêu chuẩn đã dùng cho kết quả)
và trả về danh sách ràng buộc cụ thể — không xoá dữ liệu lịch sử.

---

## 8.1 Ba module Phase 3 / 第三阶段模块说明

### MODULE 04 – TEST PLAN · 检测计划

| Nội dung | Cách hoạt động |
|---|---|
| Lập kế hoạch theo tuần / tháng / quý / năm | `period_type` + `period_start` / `period_end` |
| Mã kế hoạch tự sinh | `PLAN-YYYYMM-NNNN`, định dạng cấu hình tại `system_settings.plan_code_format` |
| Trạng thái | Planned → Sampling → Submitted → Testing → Completed, cộng **Overdue** |
| Cảnh báo quá hạn | Trạng thái *hiệu lực* tự tính khi `planned_test_date` đã qua mà kế hoạch chưa Completed |
| Sao chép kế hoạch | `POST /api/test-plans/:id/copy` — giữ thiết bị, dầu, điểm lấy mẫu, người phụ trách; sang kỳ mới |
| Lọc theo phân xưởng | Bộ lọc nhà máy / phân xưởng / thiết bị / loại kỳ / trạng thái / khoảng ngày |
| Theo dõi kế hoạch và thực tế | `sample_count` = số mẫu đã sinh từ kế hoạch; `actual_sampling_date` so với `sampling_date` |
| Xuất báo cáo kế hoạch | `.xlsx` / `.csv` |

Ràng buộc nghiệp vụ: thiết bị phải thuộc đúng nhà máy / phân xưởng đã chọn, và loại dầu phải khớp
với dầu đang sử dụng của thiết bị — server trả lỗi `EQUIPMENT_MISMATCH` / `OIL_MISMATCH`.
Kế hoạch đã sinh mẫu **không xoá được** (trả về `REFERENCED`).

### MODULE 05 – SAMPLE MANAGEMENT · 油样管理

| Nội dung | Cách hoạt động |
|---|---|
| Mã mẫu tự động | `OIL-YYYY-NNNN`, định dạng cấu hình tại `system_settings.sample_code_format` |
| Vòng đời mẫu | REGISTERED → SUBMITTED → IN_LAB → ANALYZED (tự chuyển khi đã có kết quả) hoặc REJECTED |
| Thông tin mẫu | Ngày lấy mẫu, thiết bị, điểm lấy mẫu, dầu, thương hiệu, giờ vận hành, ngày thay dầu, người lấy mẫu, phòng thí nghiệm, ngày gửi mẫu, ghi chú |
| Đính kèm | Ảnh mẫu, phiếu gửi mẫu, tài liệu (multer, tối đa 12 MB, lưu tại `server/data/uploads`) |
| Lịch sử từng mẫu | Đọc từ `audit_logs` (entity = `oil_samples`): ai, sửa gì, giá trị cũ → mới, thời gian |

### MODULE 06 – LABORATORY RESULTS · 检测结果

| Nội dung | Cách hoạt động |
|---|---|
| Bộ chỉ tiêu theo từng loại dầu | `GET /api/results/parameters?sampleId=` lấy đúng các chỉ tiêu đã cấu hình cho dầu của mẫu |
| Nhập kết quả thủ công | Phiếu nhập: một lần lưu nhiều chỉ tiêu, tự phân loại GREEN/YELLOW/ORANGE/RED ngay trên form |
| Import từ Excel | 4 loại dữ liệu, xem trước → xác nhận mới ghi, bỏ qua bản ghi trùng (mẫu + chỉ tiêu) |
| Lưu báo cáo phòng thí nghiệm | Tệp đính kèm trên từng mẫu (mã phiếu báo cáo lưu ở trường `report_no`) |
| Chỉnh sửa theo quyền | `result.edit` (bản ghi cũ giữ nguyên) |
| Lịch sử chỉnh sửa | Bảng `result_revisions`: giá trị cũ → mới, ghi chú, người thực hiện, thời gian |
| So sánh hai lần kiểm nghiệm | `GET /api/results/compare` — giá trị hiện tại, giá trị lần trước, chênh lệch và trạng thái của cả hai |

Khi kết quả được nhập, hệ thống **tự tra cứu** `oil_standards` để điền tên chỉ tiêu, đơn vị,
giới hạn dưới/trên — nhân viên không tự nhập giới hạn, nên không thể vô tình sửa tiêu chuẩn.
Nếu loại dầu chưa có tiêu chuẩn cho chỉ tiêu đó, phiếu nhập hiển thị
*"Chưa cấu hình tiêu chuẩn – Pending Standard Configuration"* và dòng đó bị từ chối khi import.

## 8.2 Ba module Phase 4 / 第四阶段模块说明

### MODULE 07 – OIL CONDITION ANALYSIS · 油品状态分析

| Nội dung | Cách hoạt động |
|---|---|
| Phân tích theo thiết bị | `GET /api/analysis` — mỗi thiết bị: trạng thái xấu nhất, số mẫu, ngày lấy mẫu gần nhất, các chỉ tiêu liên quan |
| Tín hiệu cảnh báo | Mỗi tín hiệu gồm mức độ, giá trị, giới hạn đã cấu hình, hướng vượt, nguyên nhân có thể và kiểm tra đề xuất (song ngữ VI/ZH) |
| Kết luận tổng hợp | `buildVerdict()` **đếm tín hiệu của nhiều chỉ tiêu** — không bao giờ kết luận thay dầu chỉ từ một thông số đơn lẻ |
| Diễn biến xấu | So với lần kiểm nghiệm trước của cùng thiết bị: trạng thái xấu đi, hoặc tăng ≥ 25% dù vẫn trong giới hạn |
| Chi tiết một mẫu | `GET /api/analysis/samples/:id` — kết luận, toàn bộ tín hiệu và bảng đối chiếu với lần trước (giá trị, chênh lệch, giới hạn, phân loại) |
| Lịch sử thiết bị | `GET /api/analysis/equipment/:id` — chuỗi trạng thái dầu theo từng mẫu |
| Thiếu tiêu chuẩn | Chỉ tiêu chưa có tiêu chuẩn → `PENDING_STANDARD` + dòng *"Chưa cấu hình tiêu chuẩn – Pending Standard Configuration"* |

### MODULE 08 – ABNORMALITY & ACTION TRACKING · 异常跟踪与处理

| Nội dung | Cách hoạt động |
|---|---|
| Mã phiếu tự sinh | `ABN-YYYYMM-NNNN` (thống nhất cho cả dữ liệu DEMO lẫn phiếu tạo mới) |
| Vòng đời phiếu | OPEN → INVESTIGATING → ACTION_IN_PROGRESS → PENDING_VERIFICATION → CLOSED |
| Phát hiện bất thường | `GET /api/abnormalities/detect` — chỉ **đề xuất** các kết quả vượt giới hạn chưa có phiếu; **không tự ghi** vào database |
| Chống trùng | Trùng (mẫu + chỉ tiêu) bị từ chối với `409 DUPLICATE` |
| **Điều kiện đóng phiếu** | Đóng (`CLOSED`) **bắt buộc** có `verification_result` hoặc `closed_reason` — thiếu thì `400 CLOSE_REQUIRES_REASON`; giao diện cũng chặn lại |
| Biện pháp xử lý | `corrective_actions`: nội dung song ngữ, người phụ trách, ngày kế hoạch/hoàn thành, kết quả, trạng thái (PLANNED / IN_PROGRESS / COMPLETED / CANCELLED) |
| Bằng chứng | Tải tệp đính kèm lên phiếu (multer, ≤ 12 MB) và tải lại từ `/api/abnormalities/attachments/:id` |
| Lịch sử | Đọc `audit_logs` (entity = `abnormality_records`): ai đổi gì, giá trị cũ → mới, thời gian |
| Bộ lọc | Trạng thái · mức độ · thiết bị · khoảng ngày · từ khoá (mã phiếu, mã thiết bị) |

Quyền: `abnormality.view` (xem) · `abnormality.edit` (tạo/sửa, biện pháp) · `abnormality.close` (đóng phiếu)
· `abnormality.delete` (xoá, có xác nhận). Phòng thí nghiệm chỉ được xem; kỹ sư RCL có đầy đủ.

### MODULE 09 – TREND ANALYSIS · 趋势分析

| Nội dung | Cách hoạt động |
|---|---|
| 5 chỉ tiêu theo dõi | VISCOSITY_40 · WATER · NAS · TAN · ISO4406_18 (kèm ghi chú đánh giá song ngữ) |
| Toàn nhà máy | `GET /api/trends?parameterCode=` — trung bình, min, max theo **từng tháng**, kèm số lần kiểm nghiệm |
| Theo thiết bị | Thêm `equipmentId` → hiển thị **từng mẫu kiểm nghiệm thật** của thiết bị đó |
| Đường giới hạn | Luôn vẽ `limitMax` / `limitMin` đã cấu hình cho loại dầu của thiết bị (hoặc dầu đang chọn) |
| Chỉ số | Giá trị mới nhất · lần trước · trung bình · hướng xu hướng (TĂNG / GIẢM / ỔN ĐỊNH / CHƯA ĐỦ DỮ LIỆU) · số lần kiểm nghiệm |
| Tổng quan thiết bị | `GET /api/trends/equipment/:id` — 5 chỉ tiêu kèm lịch sử và biểu đồ cột nhỏ (sparkline) |

## 9. Dữ liệu DEMO / 演示数据

Dữ liệu DEMO được đánh dấu ở nhiều nơi: cờ `is_demo` trong database, badge "DEMO DATA" trên
dashboard, badge "DEMO" trên từng dòng danh mục, và ghi chú trong mọi bản ghi dầu/tiêu chuẩn.

Nội dung mô phỏng: 2 nhà máy (PCR / TBR) · 8 phân xưởng · 22 thiết bị · 7 loại dầu kèm 53 tiêu chuẩn ·
142 mẫu (8 mẫu đang chờ kết quả) · 1.097 kết quả kiểm nghiệm · 26 phiếu bất thường (mỗi phiếu có
1 biện pháp xử lý) · 162 kế hoạch lấy mẫu (kể cả kế hoạch quá hạn).

> ⚠️ Giá trị tiêu chuẩn trong dữ liệu DEMO là **giá trị minh hoạ** để kiểm thử phần mềm, không phải
> tiêu chuẩn kỹ thuật của nhà máy. Trước khi dùng cho báo cáo thật, cần cấu hình lại `oil_standards`
> theo quy định của nhà sản xuất dầu và quy định nhà máy.

---

## 10. Triển khai production / 生产部署

Hướng dẫn đầy đủ (từng bước, kèm file cấu hình) nằm ở **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)**:

1. **VPS + Docker Compose + PostgreSQL** — khuyến nghị cho nhà máy (2 vCPU / 2 GB ≈ 4–5 USD/tháng).
2. **Render.com + Neon** — miễn phí, không cần quyền cài service lên máy chủ.
3. **Máy tính nhà máy + Cloudflare Tunnel** — giữ hệ thống trong mạng nội bộ.

Bắt đầu nhanh:

```bash
cp .env.example .env          # sửa mật khẩu admin + DB
docker compose up -d --build   # PostgreSQL + ứng dụng
curl http://localhost:3001/api/health
```

Khi lên production nhớ: `SEED_DEMO_DATA=false` (hệ thống bắt đầu rỗng, không có số liệu giả),
`COOKIE_SECURE=true` khi đã có HTTPS, và `BOOTSTRAP_ADMIN_PASSWORD` phải được đổi.
