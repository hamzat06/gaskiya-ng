// What storage holds under a key, whichever driver the test runs on (local folder or the local
// Garage): its size, or null when there is nothing there.
import type { INestApplication } from '@nestjs/common';
import { StorageService } from '../../src/storage/storage.service.js';

export async function storedSize(app: INestApplication, key: string): Promise<number | null> {
  try {
    const file = await app.get(StorageService).getStream(key);
    file.body.destroy();
    return file.bytes;
  } catch {
    return null;
  }
}
