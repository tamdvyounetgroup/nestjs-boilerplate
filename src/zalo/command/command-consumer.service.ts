import {
  Inject,
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type Redis from 'ioredis';
import {
  COMMANDS_STREAM,
  CONSUMER_GROUP,
  PAYLOAD_FIELD,
  REDIS_CLIENT,
  ZaloCommandType,
} from '../zalo.constants';
import { ZaloConfig } from '../config/zalo-config.type';
import { AllConfigType } from '../../config/config.type';
import { SessionManagerService } from '../session/session-manager.service';
import { ZaloCommand } from '../zalo.types';

/**
 * Đọc lệnh Laravel -> Node từ Redis Stream `zalo:commands` qua consumer group
 * `workers` (mỗi lệnh chỉ 1 worker xử lý). Dùng client riêng (.duplicate) cho
 * vòng lặp BLOCK để không chiếm client publish.
 */
@Injectable()
export class CommandConsumerService
  implements OnModuleInit, OnApplicationShutdown
{
  private readonly logger = new Logger(CommandConsumerService.name);
  private readonly cfg: ZaloConfig;
  private blockingClient!: Redis;
  private running = false;

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly configService: ConfigService<AllConfigType>,
    private readonly sessions: SessionManagerService,
  ) {
    this.cfg = this.configService.getOrThrow('zalo', { infer: true });
  }

  async onModuleInit(): Promise<void> {
    await this.ensureGroup();
    this.blockingClient = this.redis.duplicate();
    this.running = true;
    void this.loop();
    this.logger.log(
      `CommandConsumer chạy (worker=${this.cfg.workerId}, group=${CONSUMER_GROUP}).`,
    );
  }

  private async ensureGroup(): Promise<void> {
    try {
      await this.redis.xgroup(
        'CREATE',
        COMMANDS_STREAM,
        CONSUMER_GROUP,
        '$',
        'MKSTREAM',
      );
      this.logger.log(`Tạo consumer group '${CONSUMER_GROUP}'.`);
    } catch (err) {
      if (!(err as Error).message.includes('BUSYGROUP')) throw err;
    }
  }

  private async loop(): Promise<void> {
    while (this.running) {
      try {
        const res = (await this.blockingClient.xreadgroup(
          'GROUP',
          CONSUMER_GROUP,
          this.cfg.workerId,
          'COUNT',
          10,
          'BLOCK',
          5000,
          'STREAMS',
          COMMANDS_STREAM,
          '>',
        )) as [string, [string, string[]][]][] | null;

        if (!res) continue;

        for (const [, entries] of res) {
          for (const [id, fields] of entries) {
            await this.handle(id, fields);
          }
        }
      } catch (err) {
        if (this.running) {
          this.logger.error(`Loop lỗi: ${(err as Error).message}`);
          await new Promise((r) => setTimeout(r, 1000));
        }
      }
    }
  }

  private async handle(id: string, fields: string[]): Promise<void> {
    // fields = [ 'payload', '<json>' ]
    const idx = fields.indexOf(PAYLOAD_FIELD);
    const raw = idx >= 0 ? fields[idx + 1] : undefined;
    try {
      if (!raw) throw new Error('thiếu payload');
      const cmd = JSON.parse(raw) as ZaloCommand;
      await this.dispatch(cmd);
    } catch (err) {
      this.logger.error(`Xử lý lệnh ${id} lỗi: ${(err as Error).message}`);
    } finally {
      // ACK kể cả khi lỗi parse để không kẹt stuck (lệnh hỏng không retry vô hạn)
      try {
        await this.redis.xack(COMMANDS_STREAM, CONSUMER_GROUP, id);
      } catch {
        /* ignore */
      }
    }
  }

  private async dispatch(cmd: ZaloCommand): Promise<void> {
    switch (cmd.cmd) {
      case ZaloCommandType.StartAccount:
        return this.sessions.startAccount(cmd);
      case ZaloCommandType.StartQr:
      case ZaloCommandType.Relogin:
        return this.sessions.startQr(cmd);
      case ZaloCommandType.SendMessage:
        return this.sessions.sendMessage(cmd);
      case ZaloCommandType.StopAccount:
      case ZaloCommandType.Logout:
        return this.sessions.stopAccount(cmd);
      case ZaloCommandType.ApiCall:
        return this.sessions.apiCall(cmd);
      default:
        this.logger.warn(`Lệnh không rõ: ${(cmd as any).cmd}`);
    }
  }

  async onApplicationShutdown(): Promise<void> {
    this.running = false;
    try {
      await this.blockingClient?.quit();
    } catch {
      /* ignore */
    }
  }
}
