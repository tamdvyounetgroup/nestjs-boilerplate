import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SessionManagerService } from '../session/session-manager.service';
import { ZaloCommandType } from '../zalo.constants';

/**
 * App tối thiểu: REST quản lý/điều khiển session TRỰC TIẾP trên worker
 * (không cần Laravel/redis-cli). Hữu ích cho vận hành nhanh + Phase 0 PoC.
 * Route: /{apiPrefix}/v1/zalo/sessions...
 */
@ApiTags('Zalo Worker')
@Controller({ path: 'zalo', version: '1' })
export class ZaloAdminController {
  constructor(private readonly sessions: SessionManagerService) {}

  /** Danh sách session đang giữ trên worker này. */
  @Get('sessions')
  list() {
    return this.sessions.getStats();
  }

  /** Bật session bằng cookie (login từ credential có sẵn). */
  @Post('sessions/start')
  async start(
    @Body()
    body: {
      account_id: string;
      cookie: string;
      imei: string;
      userAgent: string;
      proxy?: string;
      selfListen?: boolean;
    },
  ) {
    if (!body?.account_id || !body?.cookie) {
      throw new BadRequestException('Thiếu account_id/cookie');
    }
    await this.sessions.startAccount({
      cmd: ZaloCommandType.StartAccount,
      account_id: body.account_id,
      cookie: body.cookie,
      imei: body.imei,
      userAgent: body.userAgent,
      proxy: body.proxy,
      selfListen: body.selfListen,
    });
    return { ok: true };
  }

  /** Bật session bằng QR (poll GET sessions/:id/qr để lấy ảnh). */
  @Post('sessions/start-qr')
  async startQr(
    @Body() body: { account_id: string; proxy?: string; selfListen?: boolean },
  ) {
    if (!body?.account_id) throw new BadRequestException('Thiếu account_id');
    await this.sessions.startQr({
      cmd: ZaloCommandType.StartQr,
      account_id: body.account_id,
      proxy: body.proxy,
      selfListen: body.selfListen,
    });
    return { ok: true };
  }

  /** Trạng thái + ảnh QR mới nhất của 1 account. */
  @Get('sessions/:id/qr')
  qr(@Param('id') id: string) {
    return this.sessions.getQr(id);
  }

  /** Gửi text trực tiếp. */
  @Post('sessions/:id/send')
  async send(
    @Param('id') id: string,
    @Body() body: { threadId: string; threadType?: number; text: string },
  ) {
    if (!body?.threadId || !body?.text) {
      throw new BadRequestException('Thiếu threadId/text');
    }
    const result = await this.sessions.sendDirectText(
      id,
      body.threadId,
      body.threadType ?? 0,
      body.text,
    );
    return { ok: true, result };
  }

  /** Gọi bất kỳ method zca-js nào, trả kết quả ngay (clone n8n nodes). */
  @Post('sessions/:id/api')
  async call(
    @Param('id') id: string,
    @Body() body: { method: string; args?: any[] },
  ) {
    if (!body?.method) throw new BadRequestException('Thiếu method');
    const data = await this.sessions.callDirect(
      id,
      body.method,
      body.args ?? [],
    );
    return { ok: true, data };
  }

  /** Dừng session. */
  @Delete('sessions/:id')
  async stop(@Param('id') id: string) {
    await this.sessions.stopAccount({
      cmd: ZaloCommandType.StopAccount,
      account_id: id,
    });
    return { ok: true };
  }
}
