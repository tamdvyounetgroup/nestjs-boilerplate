import { registerAs } from '@nestjs/config';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import validateConfig from '../../utils/validate-config';
import { ZaloConfig } from './zalo-config.type';

class EnvironmentVariablesValidator {
  @IsString()
  @IsOptional()
  WORKER_ID: string;

  @IsInt()
  @Min(1)
  @Max(500)
  @IsOptional()
  ZALO_MAX_ACCOUNTS: number;

  @IsString()
  @IsOptional()
  ZALO_QR_TMP_DIR: string;

  @IsString()
  @IsOptional()
  REDIS_HOST: string;

  @IsInt()
  @IsOptional()
  REDIS_PORT: number;

  @IsString()
  @IsOptional()
  REDIS_PASSWORD: string;

  @IsInt()
  @IsOptional()
  REDIS_DB: number;
}

export default registerAs<ZaloConfig>('zalo', () => {
  validateConfig(process.env, EnvironmentVariablesValidator);

  return {
    workerId: process.env.WORKER_ID || 'worker-1',
    maxAccounts: process.env.ZALO_MAX_ACCOUNTS
      ? parseInt(process.env.ZALO_MAX_ACCOUNTS, 10)
      : 50,
    selfListen: process.env.ZALO_SELF_LISTEN === 'true',
    qrTmpDir: process.env.ZALO_QR_TMP_DIR || '/tmp',
    redisHost: process.env.REDIS_HOST || 'localhost',
    redisPort: process.env.REDIS_PORT
      ? parseInt(process.env.REDIS_PORT, 10)
      : 6379,
    redisPassword: process.env.REDIS_PASSWORD || undefined,
    redisDb: process.env.REDIS_DB ? parseInt(process.env.REDIS_DB, 10) : 0,
  };
});
