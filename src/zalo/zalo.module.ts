import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import zaloConfig from './config/zalo.config';
import { RedisModule } from './redis/redis.module';
import { EventPublisherService } from './event/event-publisher.service';
import { SessionManagerService } from './session/session-manager.service';
import { CommandConsumerService } from './command/command-consumer.service';
import { HeartbeatService } from './heartbeat/heartbeat.service';
import { ZaloHealthController } from './health/zalo-health.controller';
import { ZaloAdminController } from './admin/zalo-admin.controller';

/**
 * NestJS Zalo Session Worker.
 * - KHÔNG đụng DB (Laravel sở hữu DB). Giao tiếp với Laravel qua Redis Streams.
 * - SessionManagerService = provider singleton giữ session sống suốt vòng đời app.
 */
@Module({
  imports: [
    ConfigModule.forFeature(zaloConfig),
    ScheduleModule.forRoot(),
    RedisModule,
  ],
  controllers: [ZaloHealthController, ZaloAdminController],
  providers: [
    EventPublisherService,
    SessionManagerService,
    CommandConsumerService,
    HeartbeatService,
  ],
})
export class ZaloModule {}
