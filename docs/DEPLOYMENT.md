# HƯỚNG DẪN TRIỂN KHAI PRODUCTION / 生产部署指南

> Dành cho tình huống **không có quyền cài service lên máy chủ nhà máy**.
> Hệ thống chạy độc lập: React (SPA) + Express (REST API) + PostgreSQL.
> Toàn bộ SQL là SQL PostgreSQL chuẩn, chỉ khác nhau ở lớp driver (`server/src/db/index.ts`).

---

## 0. Trước khi bắt đầu / 开始之前

| Việc | Giải thích |
|---|---|
| Chọn database | `DB_DRIVER=pglite` (nhúng, không cần server) hoặc `DB_DRIVER=postgres` (server thật) |
| Tài khoản admin | Biến `BOOTSTRAP_ADMIN_USERNAME` / `BOOTSTRAP_ADMIN_PASSWORD` — **đổi mật khẩu ngay khi lên production** |
| Dữ liệu DEMO | Production **không** nạp dữ liệu demo: đặt `SEED_DEMO_DATA=false` |
| Tiêu chuẩn kỹ thuật | Phải cấu hình `oil_standards` theo quy định nhà sản xuất dầu **trước** khi dùng cho báo cáo thật |
| Bí mật | Không commit `.env`, không ghi API key vào mã nguồn, mật khẩu luôn ở dạng bcrypt |

---

## 1. Phương án A — VPS + Docker Compose (khuyến nghị cho nhà máy)

Áp dụng khi nhà máy cho phép thuê 1 VPS Linux (Ubuntu 22.04 / 24.04) và có domain
(nội bộ hoặc public). Chi phí tham khảo: VPS 2 vCPU / 2 GB RAM ≈ 4–5 USD/tháng.

### Bước 1 — Cài Docker trên VPS

```bash
curl -fsSL https://get.docker.com | sh
sudo systemctl enable --now docker
sudo usermod -aG docker $USER && newgrp docker
```

### Bước 2 — Đưa mã nguồn lên VPS

```bash
# trên máy cá nhân
scp -r oil-analysis-center user@<VPS_IP>:/opt/
# hoặc dùng git
git clone <repo> /opt/oil-analysis-center
```

### Bước 3 — Tạo file môi trường

```bash
cd /opt/oil-analysis-center
cp .env.example .env
nano .env
```

Nội dung tối thiểu cho production:

```env
NODE_ENV=production
POSTGRES_USER=oac
POSTGRES_PASSWORD=<mật khẩu-mạnh>
POSTGRES_DB=oac
BOOTSTRAP_ADMIN_USERNAME=admin
BOOTSTRAP_ADMIN_PASSWORD=<mật khẩu-mạnh>
APP_PORT=3001
```

> `DATABASE_URL` do `docker-compose.yml` tự ghép từ các biến trên.
> Nếu dùng PostgreSQL bên ngoài (Neon / RDS), đặt thẳng:
> `DB_DRIVER=postgres`, `DATABASE_URL=postgres://...`, `DATABASE_SSL=true`.

### Bước 4 — Khởi động

```bash
docker compose up -d --build
docker compose logs -f app        # theo dõi khởi động
curl http://localhost:3001/api/health
```

Migration + tạo admin tự động chạy lúc khởi động. Hệ thống bắt đầu **rỗng**
(`SEED_DEMO_DATA=false`) — đúng như yêu cầu "không dùng số liệu giả".

### Bước 5 — Đặt tên miền + HTTPS

Dùng Caddy (tự cấp chứng chỉ Let's Encrypt), thêm vào `docker-compose.yml`:

```yaml
  caddy:
    image: caddy:2-alpine
    restart: unless-stopped
    depends_on: [app]
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile
      - caddy-data:/data
    environment:
      APP_HOST: oac.nha-may.vn
```

`Caddyfile`:

```
${APP_HOST} {
    reverse_proxy app:3001
}
```

Sau đó đặt `COOKIE_SECURE=true` trong `.env` và `docker compose up -d` để cookie
chỉ chạy qua HTTPS.

### Bước 6 — Sao lưu

```bash
# backup PostgreSQL
docker compose exec db pg_dump -U oac oac > oac-$(date +%F).sql

# backup file đính kèm (ảnh mẫu, phiếu gửi mẫu)
docker run --rm -v oac_uploads:/data -v $PWD:/backup alpine \
  tar czf /backup/oac-uploads-$(date +%F).tar.gz -C /data .
```

Khôi phục: `psql < oac-2026-01-01.sql` trong container `db`.

---

## 2. Phương án B — Render.com + Neon (miễn phí, không cần VPS)

Dành cho khi cần dùng thử nhanh mà không được cấp phép cài service.

### Bước 1 — Tạo database Neon (miễn phí)

1. Đăng ký https://neon.tech → **Create project** → chọn region gần nhà máy.
2. Lấy **Connection string** (dạng `postgresql://user:pass@ep-xxx.region.neon.tech/oac?sslmode=require`).
3. Trong Neon SQL Editor chạy migration trước (hoặc để Render tự chạy lúc deploy).

### Bước 2 — Tạo Web Service trên Render

1. https://render.com → **New + → Web Service** → connect repo Git.
2. **Runtime**: Docker (Dockerfile có sẵn trong repo).
3. **Environment Variables**:

```
NODE_ENV=production
PORT=3001
DB_DRIVER=postgres
DATABASE_URL=<connection string của Neon>
DATABASE_SSL=true
DB_AUTO_MIGRATE=true
DB_AUTO_SEED=true
SEED_DEMO_DATA=false
BOOTSTRAP_ADMIN_USERNAME=admin
BOOTSTRAP_ADMIN_PASSWORD=<mật khẩu mạnh>
COOKIE_SECURE=true
```

4. **Health Check Path**: `/api/health`.
5. Deploy → Render cấp URL HTTPS công khai.

### Bước 3 — Giới hạn miễn phí

Render free + Neon free đủ dùng cho hệ thống 1 nhà máy (vài nghìn mẫu).
Lưu ý: instance free có thể ngủ → lần mở đầu tiên chậm vài giây.

---

## 3. Phương án C — Máy tính trong nhà máy + Cloudflare Tunnel

Dành cho khi hệ thống chạy trên một máy tính trong mạng nội bộ và chỉ cần truy cập
từ Internet mà không cần mở port.

### Bước 1 — Chạy hệ thống trên máy tính

```bash
cd oil-analysis-center
npm run install:all && npm run db:setup
npm run build
npm start        # http://localhost:3001
```

### Bước 2 — Cài Cloudflare Tunnel

```bash
# 1. cài cloudflared
# 2. đăng nhập
cloudflared tunnel login
# 3. tạo tunnel
cloudflared tunnel create oac
# 4. trỏ tunnel về ứng dụng
cloudflared tunnel route dns oac oac.ten-mien-cua-ban.com
```

`~/.cloudflared/config.yml`:

```yaml
tunnel: oac
credentials-file: /root/.cloudflared/<TUNNEL_ID>.json
ingress:
  - hostname: oac.ten-mien-cua-ban.com
    service: http://localhost:3001
  - service: http_status:404
```

```bash
cloudflared tunnel run oac
```

Trang web truy cập qua HTTPS công khai; máy chủ vẫn nằm trong mạng nội bộ.

> Lưu ý bảo mật: máy tính phải bật 24/7, có UPS và sao lưu định kỳ.
> Kênh điều khiển máy từ xa nên đặt qua VPN của nhà máy.

---

## 4. Checklist nghiệm thu sau khi triển khai

- [ ] `GET /api/health` trả về `{"ok":true}`
- [ ] Đăng nhập được bằng tài khoản admin với mật khẩu đã đổi
- [ ] Dashboard hiển thị **"Chưa có dữ liệu"** (đúng khi chưa nhập dữ liệu thật)
- [ ] Đã cấu hình **danh mục dầu + tiêu chuẩn kiểm nghiệm** thật của nhà máy
- [ ] Tài khoản `viewer` chỉ xem, không thêm/sửa/xoá
- [ ] Phòng thí nghiệm nhập được kết quả nhưng **không sửa được tiêu chuẩn**
- [ ] Có lịch sao lưu database + file đính kèm
- [ ] HTTPS + `COOKIE_SECURE=true` khi chạy production

---

## 5. Kiểm tra phân quyền nhanh (smoke test)

```bash
# viewer không tạo được kế hoạch (kỳ vọng HTTP 403)
curl -i -X POST http://<host>/api/test-plans \
  -H 'Content-Type: application/json' -b cookies.txt \
  -H "X-CSRF-Token: $TOKEN" \
  -d '{"periodStart":"2026-01-01","periodEnd":"2026-01-31","samplingDate":"2026-01-15",
       "factoryId":1,"departmentId":1,"equipmentId":1,"oilMasterId":1,
       "plannedTestDate":"2026-01-20"}'
```
