import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SessionManagerService } from '../session/session-manager.service';

/**
 * Health / metrics của worker. Route: /{apiPrefix}/v1/zalo/health
 */
@ApiTags('Zalo Worker')
@Controller({ path: 'zalo', version: '1' })
export class ZaloHealthController {
  constructor(private readonly sessions: SessionManagerService) {}

  @Get('health')
  health() {
    const stats = this.sessions.getStats();
    return {
      ok: true,
      ...stats,
      rss_mb: Math.round(process.memoryUsage().rss / 1024 / 1024),
    };
  }
}
