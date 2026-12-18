import { Inject, Injectable } from '@nestjs/common';
import type { ApiEnv } from '@socialbot/config';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { ENV } from '../infra/tokens.js';

export type Zone = 'quarantine' | 'clean';

/**
 * Object storage. Local driver writes under STORAGE_LOCAL_DIR. Keys are generated server-side
 * (never from user input) and re-checked against path traversal. A GCS driver is planned (M5).
 */
@Injectable()
export class StorageService {
  private readonly root: string;
  constructor(@Inject(ENV) env: ApiEnv) {
    this.root = resolve(env.STORAGE_LOCAL_DIR);
  }

  private path(zone: Zone, key: string) {
    if (!/^[0-9a-f-]{36}(\/[0-9a-z_-]+)+$/.test(key)) throw new Error('invalid storage key');
    const p = resolve(this.root, zone, key);
    if (!p.startsWith(this.root + sep)) throw new Error('invalid storage key');
    return p;
  }

  async put(zone: Zone, key: string, data: Buffer) {
    const p = this.path(zone, key);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, data, { flag: 'wx', mode: 0o600 });
  }

  get(zone: Zone, key: string) {
    return readFile(this.path(zone, key));
  }

  async promote(key: string) {
    const to = this.path('clean', key);
    await mkdir(dirname(to), { recursive: true });
    await rename(this.path('quarantine', key), to);
  }

  async remove(key: string) {
    await Promise.allSettled([
      rm(this.path('quarantine', key), { force: true }),
      rm(this.path('clean', key), { force: true }),
    ]);
  }

  /** Removes every object of one workspace (both zones). Used only by the workspace purge. */
  async removeTenant(tenantId: string) {
    if (!/^[0-9a-f-]{36}$/.test(tenantId)) throw new Error('invalid tenant id');
    await Promise.all(
      (['quarantine', 'clean'] as const).map((z) =>
        rm(resolve(this.root, z, tenantId), { recursive: true, force: true }),
      ),
    );
  }
}
