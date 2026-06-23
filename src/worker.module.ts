import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import zaloConfig from './zalo/config/zalo.config';
import { ZaloModule } from './zalo/zalo.module';

/**
 * Module gọn cho tiến trình WORKER thuần (chỉ giữ session Zalo).
 * KHÔNG load TypeORM/Mongo/Auth... của boilerplate → không cần Postgres để boot.
 *
 * Chạy: `npm run start:worker:dev`  (entry = src/main-worker.ts)
 *
 * Khác với AppModule (full boilerplate, dùng khi cần cả API control-plane).
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [zaloConfig],
      envFilePath: ['.env'],
    }),
    ZaloModule,
  ],
})
export class WorkerModule {}
