# Cấu hình Render và GitHub Actions cho GoatCounter Analytics

Tài liệu này cấu hình luồng:

```text
GoatCounter API → GitHub Actions → Render API → MongoDB ytcwiki_pageviews_production.analytics_snapshots
                                           ↘ wiki-stats.html đọc Top 5
```

Không dùng collection `page_views` để lưu click event. Collection analytics riêng là `analytics_snapshots`.

## 0. Điều kiện trước khi cấu hình

Backend Render phải chạy phiên bản có các endpoint mới:

```text
GET  /api/analytics/top-events?limit=5
POST /api/analytics/snapshot
```

Nếu code mới chưa được commit/push lên repository mà Render đang theo dõi, hãy deploy backend trước. Nếu chưa deploy, workflow có thể nhận `404` khi gọi `/api/analytics/snapshot`.

Backend hiện tại là:

```text
https://young-training-club-wiki-1.onrender.com
```

Khi nhập `ANALYTICS_API_URL`, dùng URL trên **không có dấu `/` ở cuối**.

## 1. Tạo token ingest dùng chung

Token này chỉ dùng để GitHub Actions được phép ghi snapshot analytics vào backend. Không dùng GoatCounter API token làm token ingest.

Trên PowerShell local, chạy:

```powershell
python -c "import secrets; print(secrets.token_urlsafe(32))"
```

Copy kết quả vào một nơi an toàn. Gọi giá trị đó là `ANALYTICS_INGEST_TOKEN`.

Không commit token vào:

- `.env`
- `render.yaml`
- workflow YAML
- source code
- issue, chat công khai hoặc log

Token phải giống hệt ở Render và GitHub Actions.

## 2. Cấu hình Environment Variables trên Render

Theo tài liệu Render, mở [Render Dashboard](https://dashboard.render.com/), chọn service backend, mở **Environment**, chọn **Edit** hoặc **Add variable**, nhập key/value, sau đó dùng menu Save để áp dụng thay đổi. Render có các lựa chọn **Save, rebuild, and deploy**, **Save and deploy**, hoặc **Save only**; nếu chọn Save only thì service chưa dùng biến mới cho tới lần deploy tiếp theo.

### 2.1. Kiểm tra `PAGE_VIEWS_MONGO_URI`

Trong Render, tìm biến hiện có `PAGE_VIEWS_MONGO_URI`. Database name phải là `ytcwiki_pageviews_production` và URI chỉ có **một dấu `/`** trước tên database:

```text
mongodb+srv://<user>:<password>@<cluster>.mongodb.net/ytcwiki_pageviews_production?retryWrites=true&w=majority
```

Không dùng dạng có hai dấu `/`:

```text
mongodb+srv://<user>:<password>@<cluster>.mongodb.net//ytcwiki_pageviews_production?... 
```

Dạng hai dấu `/` có thể gây lỗi MongoDB:

```text
Invalid namespace specified: /ytcwiki_pageviews_production.page_views
```

Không cần đổi username/password nếu chúng vẫn đúng. Chỉ sửa cú pháp URI nếu đang có dư dấu `/`.

### 2.2. Thêm `ANALYTICS_INGEST_TOKEN`

Trong cùng trang **Environment**, thêm:

```text
Key:   ANALYTICS_INGEST_TOKEN
Value: <token được tạo ở bước 1>
```

Không thêm `ANALYTICS_API_URL` vào Render. Đây là URL để GitHub Actions gọi Render, nên nó thuộc GitHub Actions Secrets.

### 2.3. Lưu và deploy

Chọn **Save, rebuild, and deploy** nếu source code backend mới vừa được push và cần build lại. Nếu Render đã có build mới sẵn, có thể chọn **Save and deploy**.

Chờ deploy chuyển sang trạng thái live. Mở **Logs** và kiểm tra backend có các dòng tương đương:

```text
Đã kết nối MongoDB Atlas; page views cache: ...
YTC Quiz API chạy tại http://0.0.0.0:3000
```

Không log giá trị của `ANALYTICS_INGEST_TOKEN` hoặc URI MongoDB.

## 3. Cấu hình GitHub Actions Repository Secrets

Theo GitHub, vào repository `YTC-dev/young-training-club-wiki`, chọn **Settings** → **Secrets and variables** → **Actions** → tab **Secrets** → **New repository secret**.

Tạo hoặc kiểm tra bốn secret sau:

### 3.1. GoatCounter credentials

```text
GOATCOUNTER_SITE
```

Value là hostname GoatCounter, ví dụ:

```text
ytcwiki.goatcounter.com
```

Không nhập `https://` và không thêm `/api/v0`.

```text
GOATCOUNTER_API_TOKEN
```

Value là API token lấy từ GoatCounter. Không dùng token này ở Render và không in token trong workflow log.

Hai secret trên là bắt buộc. Workflow sẽ fail sớm nếu một trong hai bị thiếu.

### 3.2. URL backend ingest

```text
ANALYTICS_API_URL
```

Value:

```text
https://young-training-club-wiki-1.onrender.com
```

Không dùng:

```text
https://young-training-club-wiki-1.onrender.com/api/analytics/snapshot
```

Script tự nối `/api/analytics/snapshot`.

### 3.3. Token ingest

```text
ANALYTICS_INGEST_TOKEN
```

Value phải giống **100%** giá trị đã nhập tại Render:

```text
<token được tạo ở bước 1>
```

GitHub secret chỉ được workflow dùng vì file workflow truyền nó vào biến môi trường:

```yaml
ANALYTICS_API_URL: ${{ secrets.ANALYTICS_API_URL }}
ANALYTICS_INGEST_TOKEN: ${{ secrets.ANALYTICS_INGEST_TOKEN }}
```

GitHub khuyến cáo không in secret ra log. Nếu secret chưa được tạo, giá trị expression sẽ là chuỗi rỗng. Workflow hiện tại được thiết kế để khi thiếu hai biến ingest thì vẫn tạo JSON snapshot, nhưng chưa ghi MongoDB.

## 4. Kiểm tra workflow trước khi chạy

Workflow cần là:

```text
.github/workflows/update-analytics-current.yml
```

Step sync phải có bốn biến môi trường:

```yaml
env:
  GOATCOUNTER_SITE: ${{ secrets.GOATCOUNTER_SITE }}
  GOATCOUNTER_API_TOKEN: ${{ secrets.GOATCOUNTER_API_TOKEN }}
  ANALYTICS_API_URL: ${{ secrets.ANALYTICS_API_URL }}
  ANALYTICS_INGEST_TOKEN: ${{ secrets.ANALYTICS_INGEST_TOKEN }}
```

Khi cả hai secret ingest tồn tại, log workflow sẽ đi theo nhánh ingest. Khi thiếu, log sẽ ghi:

```text
Analytics MongoDB ingest is not configured; writing JSON snapshot only.
```

## 5. Chạy thử thủ công

Trên GitHub:

1. Mở tab **Actions**.
2. Chọn workflow **Update GoatCounter analytics snapshot**.
3. Chọn **Run workflow**.
4. Chọn branch `main`.
5. Bấm **Run workflow**.
6. Mở run vừa tạo và theo dõi từng step.

Kết quả mong đợi:

```text
Verify GoatCounter secrets are configured       success
Sync GoatCounter analytics snapshot             success
MongoDB analytics snapshot ingested (...)       success
Commit and push analytics snapshot              success hoặc No analytics changes to commit
```

Script không in GoatCounter token hoặc ingest token. Nếu API có event, dòng ingest sẽ có dạng:

```text
MongoDB analytics snapshot ingested (N events)
```

## 6. Xác minh backend và MongoDB

Kiểm tra health endpoint:

```powershell
Invoke-RestMethod "https://young-training-club-wiki-1.onrender.com/health"
```

Mong đợi:

```json
{
  "ok": true,
  "database": "connected",
  "pageViewsDatabase": "connected"
}
```

Kiểm tra endpoint Top 5:

```powershell
Invoke-RestMethod "https://young-training-club-wiki-1.onrender.com/api/analytics/top-events?limit=5"
```

Sau khi ingest thành công, response có dạng:

```json
{
  "source": "mongodb",
  "updatedAt": "2026-12-06T...",
  "period": {
    "from": "2026-11-06",
    "to": "2026-12-06"
  },
  "metrics": {
    "pageviews": 123,
    "visitors": 10
  },
  "events": [
    {
      "id": "recap-alpha",
      "name": "RECAP Alpha",
      "meta": "Xem chi tiết + MV Recap",
      "clicks": 13,
      "views": 13,
      "url": "news.html#global-search-activity-recap-alpha"
    }
  ]
}
```

`source: "mongodb"` chỉ xác nhận endpoint đọc từ collection analytics trong database page views. Nếu `events` rỗng, workflow có thể đã chạy thành công nhưng GoatCounter chưa trả về click event hợp lệ trong kỳ thống kê.

## 7. Troubleshooting

### `401 Unauthorized` khi ingest

`ANALYTICS_INGEST_TOKEN` trên GitHub không giống token trên Render, hoặc Render chưa deploy biến mới. Copy lại token từ nơi lưu an toàn, cập nhật cả hai bên, sau đó deploy Render rồi chạy lại workflow.

### `404` tại `/api/analytics/snapshot`

Backend Render chưa deploy source code có endpoint mới, hoặc `ANALYTICS_API_URL` trỏ nhầm service. Kiểm tra:

```text
https://young-training-club-wiki-1.onrender.com/api/analytics/top-events?limit=5
```

Endpoint phải trả JSON, không phải HTML 404.

### `Invalid namespace specified`

Kiểm tra `PAGE_VIEWS_MONGO_URI` trên Render. Tên database phải đứng sau một dấu `/` và đúng là:

```text
yt cwiki_pageviews_production
```

Lưu ý không chèn khoảng trắng trong tên database. Phải nhập nguyên văn `ytcwiki_pageviews_production`.

### Workflow vẫn chỉ ghi JSON

Kiểm tra cả hai secret `ANALYTICS_API_URL` và `ANALYTICS_INGEST_TOKEN`. Workflow chỉ thêm `--ingest-url` khi cả hai biến đều khác rỗng. Tên secret phân biệt hoa thường.

### GoatCounter step fail

Kiểm tra riêng:

- `GOATCOUNTER_SITE` chỉ là hostname.
- `GOATCOUNTER_API_TOKEN` còn hiệu lực.
- API token có quyền đọc thống kê site.
- Khoảng thời gian 30 ngày không phải nguyên nhân làm secret bị rỗng.

## Tài liệu tham khảo

- [Render — Environment Variables and Secrets](https://render.com/docs/configure-environment-variables)
- [GitHub — Using secrets in GitHub Actions](https://docs.github.com/actions/security-guides/using-secrets-in-github-actions)
- [GitHub — Secrets](https://docs.github.com/en/actions/concepts/security/secrets)
- [GitHub — Workflow syntax and secrets context](https://docs.github.com/actions/using-workflows/workflow-syntax-for-github-actions)
