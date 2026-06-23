import 'dotenv/config';
import { VersioningType } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker.module';

/**
 * Entrypoint cho tiến trình WORKER thuần (giữ session Zalo).
 * Không boot DB. Chỉ cần Redis (+ proxy cho từng account).
 *
 * Health: GET /api/v1/zalo/health  (cổng mặc định 3100, đổi qua WORKER_PORT)
 */
async function bootstrap() {
  const app = await NestFactory.create(WorkerModule, { cors: true });
  app.enableShutdownHooks();
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI });

  const port = process.env.WORKER_PORT ? Number(process.env.WORKER_PORT) : 3100;
  await app.listen(port);

  console.log(`Zalo worker listening on :${port} (GET /api/v1/zalo/health)`);
}
void bootstrap();
