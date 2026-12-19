# YTC Quiz API

Backend Express + Mongoose để lưu kết quả chơi từ `quiz-game.html` vào MongoDB Atlas.

## Cài đặt

1. Đổi mật khẩu database user Atlas trước, vì URI/mật khẩu trước đó đã bị chia sẻ trong chat. Tạo connection string mới và giữ riêng.
2. Trong thư mục này, chạy `npm install`.
3. Sao chép `.env.example` thành `.env`; đặt URI Atlas cho thống kê vào `PAGE_VIEWS_MONGO_URI`. `MONGO_URI` chỉ cần nếu muốn bật lại API lưu kết quả/EXP của minigame cũ.
4. Trong Atlas → Network Access, cho phép IP máy chạy backend; không dùng `0.0.0.0/0` lâu dài.
5. Chạy `npm start`; kiểm tra `http://localhost:3000/health`.

## Cấu hình MongoDB Atlas và Render

Các file local vẫn phù hợp để phát triển và integration test. Tuy nhiên, Render không dùng `docker-compose.yml` để chạy cả MongoDB và Redis local như trên máy này. Trên Render triển khai backend như một Web Service và dùng MongoDB Atlas. Redis là tùy chọn; khi không cấu hình, page views được ghi trực tiếp vào MongoDB.

Trong MongoDB Atlas:

1. Tạo hoặc chọn cluster, sau đó tạo Database User riêng cho backend với quyền tối thiểu cần thiết.
2. Vào **Database & Network Access → IP Access List**. Cho phép nguồn outbound của môi trường chạy backend. Không chỉ cho phép IP máy cá nhân vì request từ Render không đi ra bằng IP nhà bạn. Nếu tạm dùng `0.0.0.0/0` để thử nghiệm, phải dùng mật khẩu mạnh và thu hẹp lại sau đó.
3. Lấy connection string từ **Connect → Drivers**. `PAGE_VIEWS_MONGO_URI` là bắt buộc cho thống kê. Nếu muốn bật API game cũ, có thể dùng cùng cluster nhưng database logic riêng cho `MONGO_URI`:

```env
PAGE_VIEWS_MONGO_URI=mongodb+srv://<user>:<password>@<cluster-host>/ytcpageviews_production?retryWrites=true&w=majority
# Chỉ thêm khi cần bật lại API kết quả/EXP của minigame:
MONGO_URI=mongodb+srv://<user>:<password>@<cluster-host>/ytcquiz_production?retryWrites=true&w=majority
```

Atlas sẽ tạo database/collection khi có lần ghi đầu tiên. Nếu mật khẩu có ký tự đặc biệt, cần URL-encode phần mật khẩu trước khi đưa vào URI. Không commit `.env` hoặc URI thật vào repository.

Trong Render, tạo **New → Web Service**, chọn repository và branch cần deploy. Có thể dùng runtime Node với Root Directory `ytcquiz-api`, Build Command `npm ci`, Start Command `npm start`; hoặc chọn Docker và dùng Dockerfile trong thư mục đó. Khai báo các biến sau trong **Environment**:

```env
PAGE_VIEWS_MONGO_URI=mongodb+srv://...
ANALYTICS_INGEST_TOKEN=<token-ngau-nhien-dung-chung-voi-GitHub-Actions>
API_RATE_LIMIT=120
CORS_ORIGINS=https://<domain-frontend-cua-ban>
```

Nếu cần bật lại API minigame, thêm `MONGO_URI`. `REDIS_URL` và `PAGE_VIEWS_FLUSH_INTERVAL_MS=5000` chỉ dùng khi có Redis managed/external; đừng đặt `redis://localhost:6379` trên Render. Không cần tự đặt `PORT`; Render cung cấp giá trị đó. Trong Render Service Settings, đặt HTTP Health Check Path là `/health`. Khi không có `MONGO_URI`, phản hồi health báo `database: "disabled"` và chỉ yêu cầu database thống kê hoạt động; khi đã cấu hình URI game thì cả hai database đều phải kết nối. Nếu Redis được cấu hình, Redis cũng phải sẵn sàng.

Để giám sát từ bên ngoài, tạo HTTP/API monitor trong UptimeRobot với URL:

```text
https://<ten-service>.onrender.com/health
```

Dùng method `GET`, yêu cầu status `2xx`, và nếu giao diện/API monitor hỗ trợ JSON assertion thì kiểm tra `ok` bằng `true`. Không nên dùng `/metrics` làm endpoint UptimeRobot vì đây là endpoint dành cho Prometheus và có thể lộ nhiều thông tin vận hành hơn cần thiết. UptimeRobot cũng không thể truy cập MongoDB hoặc Redis private trực tiếp; hãy monitor `/health` của API.

## Chạy integration test bằng Docker Compose

Docker Compose dựng stack local gồm backend, database/cache và monitoring:

- `backend` — Node.js API, mở tại `http://localhost:3000`.
- `mongo` — MongoDB local, dùng hai database logic riêng: `ytcquiz_local` cho quiz và `ytcpageviews_local` cho page views.
- `redis` — Redis local để buffer page-view counters trước khi flush vào MongoDB.
- `redis-exporter`, `prometheus`, `grafana` — thu thập và hiển thị metrics.

Trong thư mục `ytcquiz-api`, chạy:

```bash
docker compose up -d --build
docker compose ps
```

Chỉ khi MongoDB và Redis healthy thì backend mới khởi động. Kiểm tra API:

```bash
curl http://localhost:3000/health
curl -X POST http://localhost:3000/api/page-views \
  -H "Content-Type: application/json" \
  -d '{"page":"integration-test.html"}'
curl "http://localhost:3000/api/page-views?top=200"
```

Kiểm tra tự động trạng thái MongoDB, Redis và backend:

```bash
npm run health:check
```

Script đọc trạng thái healthcheck từ `docker compose ps` và xác nhận thêm `/health` của backend. Exit code khác `0` nghĩa là integration stack chưa sẵn sàng.

Xem log hoặc chạy load test vào backend trong Compose:

```bash
npm run docker:logs
npm run load-test:page-views -- --base-url http://localhost:3000 --requests 300 --concurrency 40
```

Dừng service nhưng giữ dữ liệu local trong Docker volumes:

```bash
docker compose down
```

Muốn xóa cả dữ liệu MongoDB và Redis của integration test, dùng lệnh sau; thao tác này không ảnh hưởng Atlas:

```bash
docker compose down -v
```

Compose đặt `API_RATE_LIMIT=5000` chỉ cho môi trường test local để tránh rate limit làm nhiễu benchmark. Không dùng giá trị này cho production.

## Prometheus và Grafana

Compose cũng khởi động Redis Exporter, Prometheus và Grafana:

- Node.js metrics: `http://localhost:3000/metrics`
- Prometheus: `http://localhost:9090`
- Grafana: `http://localhost:3001` — tài khoản local mặc định `admin` / `admin`

Prometheus scrape metric của backend qua `backend:3000/metrics` và metric Redis qua `redis-exporter:9121/metrics`. Grafana tự provision datasource Prometheus và dashboard `YTC API and Redis Overview` trong folder `YTC`.

Dockerfile đã chuyển sang multi-stage build: stage `dependencies` chỉ cài production dependencies, còn stage `runtime` chỉ copy `node_modules` production, source backend và model cần thiết. Các image monitoring không nằm trong image backend.

## API

- `POST /api/results` — lưu lượt chơi Classic, Expert hoặc VS; gửi object kết quả game. `recordId` là khóa idempotent.
- `GET /api/results?limit=50` — danh sách kết quả theo điểm giảm dần (tối đa 100).
- `GET /api/results/player/:playerId` — lịch sử của một ID (tối đa 100).
- `GET /api/results?view=regular-leaderboard&limit=20` (hoặc `?view=leaderboard&limit=20`) — leaderboard Regular (chỉ gồm kết quả Classic và VS), gộp theo `playerId`, xếp theo điểm cao nhất.
- `GET /api/results?view=expert-leaderboard&limit=20` — leaderboard chỉ gồm kết quả Expert, gộp theo tài khoản và xếp theo điểm cao nhất.
- `GET /api/results?view=all-leaderboard&limit=20` (hoặc `?view=leaderboard&mode=all&limit=20`) — leaderboard toàn game (gồm tất cả các chế độ).
- `POST /api/exp/progress` — lưu snapshot EXP, thống kê nhiệm vụ và thành tựu của tài khoản.
- `GET /api/exp/progress/:playerId` — đọc tiến độ EXP của một tài khoản để khôi phục trên thiết bị khác.
- `GET /api/exp?view=leaderboard&limit=20` — leaderboard EXP theo `exp`, kèm level.
- `POST /api/page-views` với `{ "page": "Member/TranDangBinhMinh_DHTI18A1CL.html" }` — tăng đúng một lượt và trả về tổng mới trong database page views riêng.
- `GET /api/page-views?page=Member/TranDangBinhMinh_DHTI18A1CL.html` — đọc tổng lượt xem của một trang.
- `GET /api/page-views?all=1` — đọc tổng lượt xem của toàn bộ các trang.
- `GET /api/page-views?top=50` — đọc các trang có nhiều lượt xem nhất.
- `GET /api/ratings?page=index.html` — đọc trung bình sao, tổng số và phân bố đánh giá YTC dùng chung trên toàn website.
- `POST /api/ratings` với `{ "page": "index.html", "rating": 5, "visitorId": "<browser-uuid>" }` — tạo/cập nhật đánh giá toàn site; footer mọi route dùng chung key `index.html`, mỗi visitor có một đánh giá.

Integration test rating cần API đang chạy và `PAGE_VIEWS_MONGO_URI` trỏ đúng database page views/rating. Script tạo rating thử, xác minh API lẫn document MongoDB, thử cập nhật để bảo đảm không nhân đôi record, rồi xóa document test:

```bash
npm run test:ratings
```

Mặc định test gọi `http://localhost:3000`; đặt `RATING_TEST_BASE_URL` nếu muốn test một API khác. Không chạy lên production nếu không muốn có một record thử tạm thời trong khi test thực thi.

Khi đặt `REDIS_URL`, `POST /api/page-views` sẽ tăng counter trong Redis thay vì ghi Atlas trên từng hit. Worker mặc định flush theo batch mỗi 5 giây vào MongoDB; các API đọc vẫn cộng phần counter đang chờ flush để số liệu gần realtime. Nếu Redis chưa cấu hình hoặc mất kết nối, hệ thống tự fallback về MongoDB trực tiếp.

Collection `page_views` có unique index theo `page` và compound index `page_views_top_hits` trên `{ hits: -1, lastViewedAt: -1, page: 1 }`, phục vụ truy vấn Top 200. Index được tạo tự động khi backend khởi động.
Game tự lưu vào localStorage trước; khi cấu hình URL API, nó gửi thêm bản sao lên server. Đặt `window.YTC_QUIZ_API_BASE_URL = 'https://<api-host>'` trước script game (không có dấu `/` cuối), hoặc cập nhật biến tương ứng trong HTML.

Các trang tĩnh cũng dùng `window.YTC_PAGE_VIEWS_API_BASE_URL` để gọi API page views. Đặt biến này trước khi nạp `Asset/script.js` và `Asset/profile-view-counter.js`; nếu bỏ trống, local preview mặc định gọi `http://localhost:3000`.

Rate limit mặc định là 120 request/phút/IP. Khi benchmark local trong môi trường test riêng, có thể tạm đặt `API_RATE_LIMIT=5000` trước khi khởi động API; không nên dùng mức này trên production.

## Load test page views

Khởi động API local trước, sau đó chạy lệnh mặc định an toàn:

```bash
npm run load-test:page-views -- --requests 300 --concurrency 40
```

Script ghi nhận tổng request, throughput, p50/p95/p99 latency và số lượng `2xx`, `429`, `5xx` hoặc lỗi mạng. API đang giới hạn 120 request/phút/IP, nên khi gửi hàng trăm F5 từ cùng máy, các mã `429` là hành vi đúng của rate limit. Chỉ kiểm thử Atlas/production khi đã được phép và truyền rõ `--base-url ... --allow-external`.

## Lưu ý bảo mật

API này hiện chưa có đăng nhập/xác thực danh tính. ID người chơi và tên do trình duyệt gửi lên có thể bị giả mạo; rate limit/CORS không thay thế xác thực. Không dùng dữ liệu này cho phần thưởng hay bảng xếp hạng có giá trị cho tới khi bổ sung auth. Không đưa `MONGO_URI` vào frontend, repository, ảnh chụp hoặc chat. Giữ `.env` riêng tư.
