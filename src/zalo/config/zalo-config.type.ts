export type ZaloConfig = {
  workerId: string;
  maxAccounts: number;
  selfListen: boolean;
  qrTmpDir: string;
  redisHost: string;
  redisPort: number;
  redisPassword?: string;
  redisDb: number;
};
