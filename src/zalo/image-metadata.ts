/**
 * Image metadata getter cho zca-js v2 — dùng sharp nếu có (optional dependency).
 * Bọc một semaphore đơn giản để giới hạn số ảnh xử lý đồng thời (sharp là native,
 * spike RAM mạnh khi nhiều ảnh cùng lúc).
 */
import fs from 'fs';

const MAX_CONCURRENT = 3;
let active = 0;
const queue: Array<() => void> = [];

function acquire(): Promise<void> {
  if (active < MAX_CONCURRENT) {
    active++;
    return Promise.resolve();
  }
  return new Promise((resolve) => queue.push(resolve));
}

function release(): void {
  active--;
  const next = queue.shift();
  if (next) {
    active++;
    next();
  }
}

export async function getImageMetadata(
  filePath: string,
): Promise<{ width: number; height: number; size: number } | null> {
  await acquire();
  try {
    // import động: nếu sharp không cài được vẫn không sập app
    const sharp = (await import('sharp')).default;
    const metadata = await sharp(filePath).metadata();
    const stats = fs.statSync(filePath);
    return {
      width: metadata.width || 0,
      height: metadata.height || 0,
      size: stats.size,
    };
  } catch {
    return null;
  } finally {
    release();
  }
}
