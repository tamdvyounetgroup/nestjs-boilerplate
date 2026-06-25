import { ZaloConfig } from '../zalo/config/zalo-config.type';

/**
 * Đã strip về core Zalo worker — chỉ còn config zalo.
 * (Boilerplate auth/users/files/mail/... đã được gỡ.)
 */
export type AllConfigType = {
  zalo: ZaloConfig;
};
