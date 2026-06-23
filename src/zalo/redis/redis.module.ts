import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { REDIS_CLIENT } from '../zalo.constants';
import { AllConfigType } from '../../config/config.type';

/**
 * Cung cấp 1 ioredis client dùng chung (publish event, set heartbeat key...).
 * CommandConsumer sẽ tự `.duplicate()` client này để có 1 kết nối riêng cho
 * vòng lặp XREADGROUP BLOCK (không chiếm client chung).
 *
 * Lưu ý: KHÔNG dùng @nestjs/microservices Redis transport — nó là pub/sub
 * request-response, không hỗ trợ Streams + consumer group mà ta cần.
 */
@Global()
@Module({
  providers: [
    {
      provide: REDIS_CLIENT,
      inject: [ConfigService],
      useFactory: (configService: ConfigService<AllConfigType>) => {
        const cfg = configService.getOrThrow('zalo', { infer: true });
        return new Redis({
          host: cfg.redisHost,
          port: cfg.redisPort,
          password: cfg.redisPassword,
          db: cfg.redisDb,
          maxRetriesPerRequest: null, // cần cho blocking command
          enableReadyCheck: true,
          lazyConnect: false,
        });
      },
    },
  ],
  exports: [REDIS_CLIENT],
})
export class RedisModule {}
