# Zalo Session Worker (NestJS)

Module giữ session zca-js, điều khiển qua **Redis Streams** từ Laravel (control plane).
**Không đụng DB** — cookie do Laravel cấp qua command, hoặc Node thu từ QR rồi
publish `LOGIN_SUCCESS` để Laravel lưu.

## Kiến trúc module

```
zalo/
  zalo.module.ts            đăng ký toàn bộ (đã thêm vào AppModule)
  zalo.constants.ts         tên stream/group, enum command & event
  zalo.types.ts             kiểu command/event/session
  config/                   zalo.config.ts (registerAs 'zalo') + type
  redis/redis.module.ts     ioredis client singleton (KHÔNG dùng Nest microservice transport)
  event/                    EventPublisherService → XADD zalo:events
  command/                  CommandConsumerService → XREADGROUP zalo:commands (group 'workers')
  session/                  SessionManagerService → Map<account, {zalo,api}> + reconnect
  heartbeat/                HeartbeatService → @Interval(10s)
  health/                   GET /api/v1/zalo/health
  image-metadata.ts         sharp wrapper (giới hạn concurrency 3)
```

## Hợp đồng Redis

- **Lệnh Laravel → Node:** stream `zalo:commands`, field `payload` = JSON, consumer group `workers`.
- **Sự kiện Node → Laravel:** stream `zalo:events`, field `payload` = JSON.
- **Heartbeat key:** `zalo:worker:{WORKER_ID}:heartbeat` (EXPIRE 30s).

## Chạy

```bash
cp env-example-relational .env     # thêm REDIS_HOST/WORKER_ID... (đã có sẵn block Zalo)
# cần Redis (và Postgres vì boilerplate boot TypeORM — xem ghi chú dưới)
npm run start:dev
curl http://localhost:3000/api/v1/zalo/health
```

> Ghi chú: boilerplate khởi động kết nối TypeORM/Postgres dù worker không dùng DB.
> Khi tách worker thuần, có thể tạo bootstrap riêng chỉ load `ZaloModule` + `ConfigModule`
> (xem checklist Phase 4). Tạm thời cứ chạy kèm Postgres của docker-compose.

## Test nhanh bằng redis-cli (không cần Laravel)

```bash
# 1) START_ACCOUNT — login bằng cookie có sẵn
redis-cli XADD zalo:commands '*' payload '{"cmd":"START_ACCOUNT","account_id":"acc1","cookie":"[{...}]","imei":"...","userAgent":"...","proxy":"http://user:pass@host:port"}'

# 2) START_QR — thêm account mới bằng QR (xem QR_GENERATED trong events)
redis-cli XADD zalo:commands '*' payload '{"cmd":"START_QR","account_id":"acc2","proxy":"http://user:pass@host:port"}'

# 3) SEND_MESSAGE
redis-cli XADD zalo:commands '*' payload '{"cmd":"SEND_MESSAGE","account_id":"acc1","job_id":"j1","threadId":"<uid>","threadType":0,"payload":{"text":"hello"}}'

# 4) STOP_ACCOUNT
redis-cli XADD zalo:commands '*' payload '{"cmd":"STOP_ACCOUNT","account_id":"acc1"}'

# Quan sát sự kiện Node phát ra (QR_GENERATED, LOGIN_SUCCESS, MESSAGE, STATUS, SEND_RESULT, HEARTBEAT):
redis-cli XREAD BLOCK 0 STREAMS zalo:events $
```

## Checkpoint PoC bắt buộc (Phase 0)

1. **WS qua proxy** — xác nhận listener (nghe tin) đi qua proxy, không chỉ HTTP login.
   ⚠️ Tên event ngắt kết nối của zca-js (`error/closed/...`) trong `attachListeners()`
   cần xác minh thực tế để reconnect kích hoạt đúng.
2. **Reconnect** — ngắt mạng → tự login lại từ cookie (`BACKOFF_MS`).
3. **RAM** — chạy nhiều account vài giờ, theo dõi `rss_mb` trong HEARTBEAT / `/zalo/health`.
