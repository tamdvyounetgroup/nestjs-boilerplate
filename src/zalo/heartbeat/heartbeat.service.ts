import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Interval } from '@nestjs/schedule';
import type Redis from 'ioredis';
import { REDIS_CLIENT, ZaloEventType } from '../zalo.constants';
import { ZaloConfig } from '../config/zalo-config.type';
import { AllConfigType } from '../../config/config.type';
import { EventPublisherService } from '../event/event-publisher.service';
import { SessionManagerService } from '../session/session-manager.service';

/**
 * Mỗi 10s: phát HEARTBEAT (để Laravel/Coordinator biết worker còn sống & ôm
 * những account nào) + refresh key `zalo:worker:{id}:heartbeat` (EXPIRE 30s).
 */
@Injectable()
export class HeartbeatService {
  private readonly logger = new Logger(HeartbeatService.name);
  private readonly cfg: ZaloConfig;

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly configService: ConfigService<AllConfigType>,
    private readonly events: EventPublisherService,
    private readonly sessions: SessionManagerService,
  ) {
    this.cfg = this.configService.getOrThrow('zalo', { infer: true });
  }

  @Interval(10000)
  async beat(): Promise<void> {
    const accounts = this.sessions.getAccountIds();
    const rssMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
    try {
      await this.redis.set(
        `zalo:worker:${this.cfg.workerId}:heartbeat`,
        Date.now().toString(),
        'EX',
        30,
      );
      await this.events.publish(ZaloEventType.Heartbeat, {
        worker_id: this.cfg.workerId,
        accounts,
        rss_mb: rssMb,
      });
    } catch (err) {
      this.logger.error(`Heartbeat lỗi: ${(err as Error).message}`);
    }
  }
}
