/**
 * Tên stream / group / token dùng chung cho cầu Redis giữa Laravel (control plane)
 * và NestJS session worker. Khớp với hợp đồng trong docs/zalo-laravel-node-plan.md.
 */
export const COMMANDS_STREAM = 'zalo:commands';
export const EVENTS_STREAM = 'zalo:events';
export const CONSUMER_GROUP = 'workers';

/** Field name chứa JSON payload trong mỗi entry stream. */
export const PAYLOAD_FIELD = 'payload';

/** Prefix key trả kết quả request-reply (API_CALL): zalo:result:{request_id}. */
export const RESULT_KEY_PREFIX = 'zalo:result:';

/** DI token cho ioredis client (publish/general). */
export const REDIS_CLIENT = 'ZALO_REDIS_CLIENT';

/** Lệnh Laravel -> Node (đọc từ COMMANDS_STREAM). */
export enum ZaloCommandType {
  StartAccount = 'START_ACCOUNT',
  StartQr = 'START_QR',
  SendMessage = 'SEND_MESSAGE',
  StopAccount = 'STOP_ACCOUNT',
  Relogin = 'RELOGIN',
  Logout = 'LOGOUT',
  /** Gọi bất kỳ method nào của zca-js api trên session đang giữ (request-reply). */
  ApiCall = 'API_CALL',
}

/** Sự kiện Node -> Laravel (ghi vào EVENTS_STREAM). */
export enum ZaloEventType {
  QrGenerated = 'QR_GENERATED',
  QrScanned = 'QR_SCANNED',
  QrDeclined = 'QR_DECLINED',
  QrExpired = 'QR_EXPIRED',
  LoginSuccess = 'LOGIN_SUCCESS',
  Message = 'MESSAGE',
  FriendEvent = 'FRIEND_EVENT',
  Status = 'STATUS',
  SendResult = 'SEND_RESULT',
  Heartbeat = 'HEARTBEAT',
}

/** Trạng thái 1 session trong worker. */
export enum AccountStatus {
  PendingQr = 'PENDING_QR',
  Live = 'LIVE',
  Reconnecting = 'RECONNECTING',
  Expired = 'EXPIRED',
  Banned = 'BANNED',
  Stopped = 'STOPPED',
}
