import { Inject, Injectable, Logger } from '@nestjs/common';
import type Redis from 'ioredis';
import {
  EVENTS_STREAM,
  PAYLOAD_FIELD,
  REDIS_CLIENT,
  ZaloEventType,
} from '../zalo.constants';

/**
 * Đẩy sự kiện Node -> Laravel qua Redis Stream `zalo:events`.
 * Laravel đọc bằng daemon `php artisan zalo:consume`.
 */
@Injectable()
export class EventPublisherService {
  private readonly logger = new Logger(EventPublisherService.name);

  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  async publish(
    event: ZaloEventType,
    data: Record<string, any>,
  ): Promise<void> {
    const payload = JSON.stringify({
      event,
      ...data,
      ts: new Date().toISOString(),
    });
    try {
      await this.redis.xadd(EVENTS_STREAM, '*', PAYLOAD_FIELD, payload);
    } catch (err) {
      this.logger.error(
        `Không đẩy được event ${event}: ${(err as Error).message}`,
      );
    }
  }
}
