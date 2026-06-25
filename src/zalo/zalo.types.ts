import { ZaloCommandType } from './zalo.constants';

/** Thông tin đăng nhập 1 account (Laravel cấp qua command, hoặc Node thu được từ QR). */
export interface ZaloCredentials {
  cookie: any; // mảng cookie zca-js
  imei: string;
  userAgent: string;
}

/** Payload các lệnh Laravel -> Node. */
export interface BaseCommand {
  cmd: ZaloCommandType;
  account_id: string;
}

export interface StartAccountCommand extends BaseCommand {
  cmd: ZaloCommandType.StartAccount;
  cookie: string; // JSON string mảng cookie
  imei: string;
  userAgent: string;
  proxy?: string;
  selfListen?: boolean;
}

export interface StartQrCommand extends BaseCommand {
  cmd: ZaloCommandType.StartQr | ZaloCommandType.Relogin;
  proxy?: string;
  selfListen?: boolean;
}

export interface SendMessageCommand extends BaseCommand {
  cmd: ZaloCommandType.SendMessage;
  job_id: string;
  threadId: string;
  threadType: number; // 0 = user, 1 = group
  payload: { text?: string; [k: string]: any };
}

export interface StopAccountCommand extends BaseCommand {
  cmd: ZaloCommandType.StopAccount | ZaloCommandType.Logout;
}

/** Gọi bất kỳ method nào của zca-js api: entry.api[method](...args). */
export interface ApiCallCommand extends BaseCommand {
  cmd: ZaloCommandType.ApiCall;
  request_id: string;
  method: string;
  args: any[];
}

export type ZaloCommand =
  | StartAccountCommand
  | StartQrCommand
  | SendMessageCommand
  | StopAccountCommand
  | ApiCallCommand;

/** 1 session sống trong worker. */
export interface SessionEntry {
  accountId: string;
  zalo: any;
  api: any;
  status: string;
  proxy?: string;
  selfListen: boolean;
  credentials?: ZaloCredentials;
  reconnectCount: number;
  reconnectTimer?: NodeJS.Timeout;
  stopping: boolean;
  lastSentAt?: number; // timestamp lần gửi gần nhất (giãn cách + jitter)
}
