import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Zalo, ThreadType } from 'zca-js';
import { EventPublisherService } from '../event/event-publisher.service';
import { getImageMetadata } from '../image-metadata';
import { AccountStatus, ZaloEventType } from '../zalo.constants';
import { ZaloConfig } from '../config/zalo-config.type';
import { AllConfigType } from '../../config/config.type';
import {
  ApiCallCommand,
  SendMessageCommand,
  SessionEntry,
  StartAccountCommand,
  StartQrCommand,
  StopAccountCommand,
} from '../zalo.types';

/** Backoff reconnect (ms). */
const BACKOFF_MS = [1000, 2000, 5000, 15000, 30000, 60000];

/**
 * Trái tim worker: giữ Map<account_id, session zca-js> sống suốt vòng đời app.
 * - Không đụng DB. Cookie do Laravel cấp qua command, hoặc Node thu từ QR rồi
 *   publish LOGIN_SUCCESS để Laravel lưu.
 * - Mỗi account 1 instance Zalo riêng + proxy riêng.
 * - Mỗi account try/catch độc lập: 1 account lỗi không sập process.
 */
@Injectable()
export class SessionManagerService implements OnApplicationShutdown {
  private readonly logger = new Logger(SessionManagerService.name);
  private readonly sessions = new Map<string, SessionEntry>();
  /** QR mới nhất theo account (cho app tối thiểu GET trực tiếp, không cần Redis). */
  private readonly lastQr = new Map<string, any>();
  private readonly cfg: ZaloConfig;

  constructor(
    private readonly configService: ConfigService<AllConfigType>,
    private readonly events: EventPublisherService,
  ) {
    this.cfg = this.configService.getOrThrow('zalo', { infer: true });
  }

  // ── Thông tin ────────────────────────────────────────────────────────────
  getStats() {
    return {
      workerId: this.cfg.workerId,
      count: this.sessions.size,
      max: this.cfg.maxAccounts,
      accounts: [...this.sessions.values()].map((s) => ({
        accountId: s.accountId,
        status: s.status,
        reconnectCount: s.reconnectCount,
      })),
    };
  }

  getAccountIds(): string[] {
    return [...this.sessions.keys()];
  }

  // ── API trực tiếp (in-process) cho app tối thiểu / PoC, không qua Redis ─────
  getQr(accountId: string) {
    const entry = this.sessions.get(accountId);
    return {
      account_id: accountId,
      status: entry?.status ?? 'UNKNOWN',
      qr: this.lastQr.get(accountId) ?? null,
    };
  }

  /** Gọi trực tiếp 1 method zca-js và TRẢ KẾT QUẢ ngay (in-process). */
  async callDirect(
    accountId: string,
    method: string,
    args: any[] = [],
  ): Promise<any> {
    const entry = this.sessions.get(accountId);
    if (!entry?.api || entry.status !== AccountStatus.Live) {
      throw new Error('no_live_session');
    }
    const fn = (entry.api as any)[method];
    if (typeof fn !== 'function') {
      throw new Error(`method_not_found: ${method}`);
    }
    return await fn.apply(entry.api, Array.isArray(args) ? args : []);
  }

  /** Gửi text trực tiếp, trả kết quả ngay (có throttle/jitter). */
  async sendDirectText(
    accountId: string,
    threadId: string,
    threadType: number,
    text: string,
  ): Promise<any> {
    const entry = this.sessions.get(accountId);
    if (!entry?.api || entry.status !== AccountStatus.Live) {
      throw new Error('no_live_session');
    }
    await this.throttleSend(entry);
    const tt = threadType === 1 ? ThreadType.Group : ThreadType.User;
    return entry.api.sendMessage(text, threadId, tt);
  }

  // ── START_ACCOUNT: login bằng cookie ──────────────────────────────────────
  async startAccount(cmd: StartAccountCommand): Promise<void> {
    if (this.sessions.has(cmd.account_id)) {
      this.logger.warn(`Account ${cmd.account_id} đã chạy — bỏ qua START.`);
      return;
    }
    if (this.sessions.size >= this.cfg.maxAccounts) {
      this.logger.error(
        `Worker đầy (${this.cfg.maxAccounts}). Không nhận ${cmd.account_id}.`,
      );
      await this.publishStatus(cmd.account_id, AccountStatus.Stopped, 0, {
        error: 'worker_full',
      });
      return;
    }

    let cookie: any;
    try {
      cookie = JSON.parse(cmd.cookie);
    } catch {
      this.logger.error(`Cookie không parse được cho ${cmd.account_id}.`);
      await this.publishStatus(cmd.account_id, AccountStatus.Expired, 0, {
        error: 'bad_cookie',
      });
      return;
    }

    const entry: SessionEntry = {
      accountId: cmd.account_id,
      zalo: undefined,
      api: undefined,
      status: AccountStatus.Reconnecting,
      proxy: cmd.proxy,
      selfListen: cmd.selfListen ?? this.cfg.selfListen,
      credentials: {
        cookie,
        imei: cmd.imei,
        userAgent: cmd.userAgent,
      },
      reconnectCount: 0,
      stopping: false,
    };
    this.sessions.set(cmd.account_id, entry);
    await this.loginFromCredentials(entry);
  }

  private async loginFromCredentials(entry: SessionEntry): Promise<void> {
    try {
      const zalo = new Zalo({
        selfListen: entry.selfListen,
        imageMetadataGetter: getImageMetadata,
        ...(entry.proxy ? { proxy: entry.proxy } : {}),
      } as any);

      const api = await zalo.login({
        cookie: entry.credentials!.cookie,
        imei: entry.credentials!.imei,
        userAgent: entry.credentials!.userAgent,
      });

      if (!api) throw new Error('login() trả về null');

      entry.zalo = zalo;
      entry.api = api;
      entry.status = AccountStatus.Live;
      this.attachListeners(entry);
      api.listener.start();

      this.logger.log(`Account ${entry.accountId} LIVE.`);
      await this.publishStatus(
        entry.accountId,
        AccountStatus.Live,
        entry.reconnectCount,
      );
    } catch (err) {
      this.logger.error(
        `Login ${entry.accountId} lỗi: ${(err as Error).message}`,
      );
      this.scheduleReconnect(entry, err as Error);
    }
  }

  // ── START_QR / RELOGIN: đăng nhập bằng QR ─────────────────────────────────
  startQr(cmd: StartQrCommand): Promise<void> {
    if (this.sessions.has(cmd.account_id)) {
      this.logger.warn(`Account ${cmd.account_id} đã chạy — bỏ qua START_QR.`);
      return Promise.resolve();
    }

    const entry: SessionEntry = {
      accountId: cmd.account_id,
      zalo: undefined,
      api: undefined,
      status: AccountStatus.PendingQr,
      proxy: cmd.proxy,
      selfListen: cmd.selfListen ?? this.cfg.selfListen,
      reconnectCount: 0,
      stopping: false,
    };
    this.sessions.set(cmd.account_id, entry);

    try {
      const zalo = new Zalo({
        selfListen: entry.selfListen,
        imageMetadataGetter: getImageMetadata,
        ...(entry.proxy ? { proxy: entry.proxy } : {}),
      } as any);
      entry.zalo = zalo;

      let loginInfo:
        | { cookie: any[]; imei: string; userAgent: string }
        | undefined;

      // fire-and-forget: KHÔNG await; lấy ảnh QR qua callback (pattern từ repo n8n)
      const qrPromise = zalo.loginQR(
        { qrPath: `${this.cfg.qrTmpDir}/zalo-qr-${cmd.account_id}.png` },
        (ev: any) => {
          switch (ev.type) {
            case 0: // QRCodeGenerated
              this.lastQr.set(cmd.account_id, {
                event: 'QR_GENERATED',
                image: ev.data?.image,
              });
              void this.events.publish(ZaloEventType.QrGenerated, {
                account_id: cmd.account_id,
                image: ev.data?.image,
              });
              break;
            case 1: // QRCodeExpired
              void this.events.publish(ZaloEventType.QrExpired, {
                account_id: cmd.account_id,
              });
              ev.actions?.abort();
              break;
            case 2: // QRCodeScanned
              void this.events.publish(ZaloEventType.QrScanned, {
                account_id: cmd.account_id,
                display_name: ev.data?.display_name,
              });
              break;
            case 3: // QRCodeDeclined
              void this.events.publish(ZaloEventType.QrDeclined, {
                account_id: cmd.account_id,
              });
              ev.actions?.abort();
              break;
            case 4: // GotLoginInfo
              if (ev.data) {
                loginInfo = {
                  cookie: ev.data.cookie || [],
                  imei: ev.data.imei || '',
                  userAgent: ev.data.userAgent || '',
                };
              }
              break;
          }
        },
      );

      qrPromise
        .then(async (api: any) => {
          if (!api) return;
          if (loginInfo) {
            entry.credentials = {
              cookie: loginInfo.cookie,
              imei: loginInfo.imei,
              userAgent: loginInfo.userAgent,
            };
            // gửi cookie về Laravel để lưu (mã hoá phía Laravel)
            await this.events.publish(ZaloEventType.LoginSuccess, {
              account_id: cmd.account_id,
              cookie: JSON.stringify(loginInfo.cookie),
              imei: loginInfo.imei,
              userAgent: loginInfo.userAgent,
            });
          }
          entry.api = api;
          entry.status = AccountStatus.Live;
          this.attachListeners(entry);
          api.listener.start();
          this.logger.log(`Account ${cmd.account_id} LIVE (qua QR).`);
          await this.publishStatus(cmd.account_id, AccountStatus.Live, 0);
        })
        .catch((err: Error) => {
          if ((err as any)?.name !== 'ZaloApiLoginQRAborted') {
            this.logger.error(`QR login ${cmd.account_id} lỗi: ${err.message}`);
          }
          // QR fail/abort: gỡ session đang chờ
          this.sessions.delete(cmd.account_id);
        });
    } catch (err) {
      this.logger.error(
        `Không khởi tạo QR cho ${cmd.account_id}: ${(err as Error).message}`,
      );
      this.sessions.delete(cmd.account_id);
    }
    return Promise.resolve();
  }

  // ── SEND_MESSAGE ──────────────────────────────────────────────────────────
  async sendMessage(cmd: SendMessageCommand): Promise<void> {
    const entry = this.sessions.get(cmd.account_id);
    if (!entry || !entry.api || entry.status !== AccountStatus.Live) {
      await this.events.publish(ZaloEventType.SendResult, {
        job_id: cmd.job_id,
        account_id: cmd.account_id,
        ok: false,
        error: 'no_live_session',
      });
      return;
    }
    try {
      // Chống pattern máy: giãn cách tối thiểu + jitter ngẫu nhiên giữa các lần gửi
      // của cùng 1 account.
      await this.throttleSend(entry);

      const threadType =
        cmd.threadType === 1 ? ThreadType.Group : ThreadType.User;

      // Hỗ trợ ảnh/file: payload.attachments = mảng URL/đường dẫn.
      // URL http(s) sẽ được tải về temp rồi đính kèm (zca-js nhận local path).
      const attachments = (cmd.payload as any)?.attachments as
        | string[]
        | undefined;
      let content: any = cmd.payload?.text ?? cmd.payload;
      const tempFiles: string[] = [];

      if (Array.isArray(attachments) && attachments.length > 0) {
        const paths: string[] = [];
        for (const a of attachments) {
          if (/^https?:\/\//.test(a)) {
            const p = await this.downloadToTemp(a);
            tempFiles.push(p);
            paths.push(p);
          } else {
            paths.push(a);
          }
        }
        content = { msg: cmd.payload?.text ?? '', attachments: paths };
      }

      const res = await entry.api.sendMessage(
        content,
        cmd.threadId,
        threadType,
      );
      await this.cleanupTemp(tempFiles);
      await this.events.publish(ZaloEventType.SendResult, {
        job_id: cmd.job_id,
        account_id: cmd.account_id,
        ok: true,
        result: res ?? null,
      });
    } catch (err) {
      await this.events.publish(ZaloEventType.SendResult, {
        job_id: cmd.job_id,
        account_id: cmd.account_id,
        ok: false,
        error: (err as Error).message,
      });
    }
  }

  // ── API_CALL: gọi bất kỳ method nào của zca-js (clone toàn bộ n8n nodes) ────
  async apiCall(cmd: ApiCallCommand): Promise<void> {
    const entry = this.sessions.get(cmd.account_id);
    if (!entry || !entry.api || entry.status !== AccountStatus.Live) {
      await this.events.reply(cmd.request_id, {
        ok: false,
        error: 'no_live_session',
      });
      return;
    }

    const fn = (entry.api as any)[cmd.method];
    if (typeof fn !== 'function') {
      await this.events.reply(cmd.request_id, {
        ok: false,
        error: `method_not_found: ${cmd.method}`,
      });
      return;
    }

    try {
      const args = Array.isArray(cmd.args) ? cmd.args : [];
      const data = await fn.apply(entry.api, args);
      await this.events.reply(cmd.request_id, { ok: true, data: data ?? null });
    } catch (err) {
      await this.events.reply(cmd.request_id, {
        ok: false,
        error: (err as Error).message,
      });
    }
  }

  // ── STOP / LOGOUT ─────────────────────────────────────────────────────────
  async stopAccount(cmd: StopAccountCommand): Promise<void> {
    this.teardown(cmd.account_id);
    await this.publishStatus(cmd.account_id, AccountStatus.Stopped, 0);
  }

  private teardown(accountId: string): void {
    const entry = this.sessions.get(accountId);
    if (!entry) return;
    entry.stopping = true;
    if (entry.reconnectTimer) clearTimeout(entry.reconnectTimer);
    try {
      entry.api?.listener?.stop();
    } catch {
      /* ignore */
    }
    this.sessions.delete(accountId);
    this.lastQr.delete(accountId);
    this.logger.log(`Account ${accountId} đã dừng.`);
  }

  // ── Listener + reconnect ──────────────────────────────────────────────────
  private attachListeners(entry: SessionEntry): void {
    const { api, accountId } = entry;

    api.listener.on('message', (message: any) => {
      void this.events.publish(ZaloEventType.Message, {
        account_id: accountId,
        message,
      });
    });

    // friend_event (lời mời/chấp nhận kết bạn...) — clone ZaloFriendTrigger.
    try {
      api.listener.on('friend_event', (event: any) => {
        void this.events.publish(ZaloEventType.FriendEvent, {
          account_id: accountId,
          event,
        });
      });
    } catch {
      /* event không hỗ trợ — bỏ qua */
    }

    // NOTE: tên event ngắt kết nối của zca-js cần xác minh ở PoC (checkpoint
    // checklist Phase 0). Thử bắt các event phổ biến để trigger reconnect.
    for (const ev of ['error', 'closed', 'close', 'disconnected']) {
      try {
        api.listener.on(ev, (e: any) => {
          if (entry.stopping) return;
          this.logger.warn(
            `Account ${accountId} listener '${ev}': ${e?.message ?? e ?? ''}`,
          );
          this.scheduleReconnect(entry, new Error(`listener_${ev}`));
        });
      } catch {
        /* event không tồn tại — bỏ qua */
      }
    }
  }

  private scheduleReconnect(entry: SessionEntry, err: Error): void {
    if (entry.stopping) return;
    if (!entry.credentials) {
      // chưa có cookie (vd QR chưa xong) -> không reconnect được, đánh dấu EXPIRED
      entry.status = AccountStatus.Expired;
      void this.publishStatus(entry.accountId, AccountStatus.Expired, 0, {
        error: err.message,
      });
      this.teardown(entry.accountId);
      return;
    }

    try {
      entry.api?.listener?.stop();
    } catch {
      /* ignore */
    }

    const delay =
      BACKOFF_MS[Math.min(entry.reconnectCount, BACKOFF_MS.length - 1)];
    entry.reconnectCount++;
    entry.status = AccountStatus.Reconnecting;
    void this.publishStatus(
      entry.accountId,
      AccountStatus.Reconnecting,
      entry.reconnectCount,
      { error: err.message },
    );
    this.logger.warn(
      `Reconnect ${entry.accountId} sau ${delay}ms (lần ${entry.reconnectCount}).`,
    );

    entry.reconnectTimer = setTimeout(() => {
      if (entry.stopping) return;
      void this.loginFromCredentials(entry);
    }, delay);
  }

  /** Tải 1 URL về file tạm để đính kèm (zca-js attachments nhận local path). */
  private async downloadToTemp(url: string): Promise<string> {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Tải file lỗi (${res.status}): ${url}`);
    const buf = Buffer.from(await res.arrayBuffer());
    let ext = '.bin';
    try {
      ext = path.extname(new URL(url).pathname) || '.bin';
    } catch {
      /* giữ .bin */
    }
    const name = `zalo-att-${Date.now()}-${Math.floor(Math.random() * 1e9)}${ext}`;
    const fp = path.join(os.tmpdir(), name);
    await fs.writeFile(fp, buf);
    return fp;
  }

  private async cleanupTemp(files: string[]): Promise<void> {
    for (const f of files) {
      try {
        await fs.unlink(f);
      } catch {
        /* ignore */
      }
    }
  }

  /** Giãn cách tối thiểu + jitter ngẫu nhiên giữa các lần gửi của 1 account. */
  private async throttleSend(entry: SessionEntry): Promise<void> {
    const MIN_GAP_MS = 1000;
    const JITTER_MAX_MS = 1500;
    const now = Date.now();
    const since = entry.lastSentAt ? now - entry.lastSentAt : MIN_GAP_MS;
    const base = since < MIN_GAP_MS ? MIN_GAP_MS - since : 0;
    const delay = base + Math.floor(Math.random() * JITTER_MAX_MS);
    if (delay > 0) {
      await new Promise((r) => setTimeout(r, delay));
    }
    entry.lastSentAt = Date.now();
  }

  private publishStatus(
    accountId: string,
    status: AccountStatus,
    reconnectCount: number,
    extra: Record<string, any> = {},
  ): Promise<void> {
    return this.events.publish(ZaloEventType.Status, {
      account_id: accountId,
      status,
      reconnect_count: reconnectCount,
      ...extra,
    });
  }

  // ── Shutdown ──────────────────────────────────────────────────────────────
  onApplicationShutdown(signal?: string): void {
    this.logger.log(
      `Shutdown (${signal}) — dừng ${this.sessions.size} session.`,
    );
    for (const id of [...this.sessions.keys()]) {
      this.teardown(id);
    }
  }
}
