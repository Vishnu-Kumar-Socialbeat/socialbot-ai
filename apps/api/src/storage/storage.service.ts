import { Inject, Injectable } from '@nestjs/common';
import type { ApiEnv } from '@socialbot/config';
import { Storage, type Bucket } from '@google-cloud/storage';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { ENV } from '../infra/tokens.js';

export type Zone = 'quarantine' | 'clean';

const KEY = /^[0-9a-f-]{36}(\/[0-9a-z_-]+)+$/;
const TENANT = /^[0-9a-f-]{36}$/;

/** What the rest of the API needs from object storage. Keys are always generated server-side. */
export interface StorageDriver {
  put(zone: Zone, key: string, data: Buffer): Promise<void>;
  get(zone: Zone, key: string): Promise<Buffer>;
  promote(key: string): Promise<void>;
  remove(key: string): Promise<void>;
  removeTenant(tenantId: string): Promise<void>;
}

/** Local disk under STORAGE_LOCAL_DIR (development, CI, single-node). */
export class LocalStorageDriver implements StorageDriver {
  private readonly root: string;
  constructor(dir: string) {
    this.root = resolve(dir);
  }
  private path(zone: Zone, key: string) {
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
  async removeTenant(tenantId: string) {
    await Promise.all(
      (['quarantine', 'clean'] as const).map((z) =>
        rm(resolve(this.root, z, tenantId), { recursive: true, force: true }),
      ),
    );
  }
}

/** Subset of the Cloud Storage bucket API used here (lets tests supply an in-memory double). */
export type BucketLike = Pick<Bucket, 'file' | 'deleteFiles'>;

/**
 * Google Cloud Storage: two private buckets, so the scanner-only quarantine zone can have its own IAM and
 * lifecycle. Writes use `ifGenerationMatch: 0` (never overwrite, like the local `wx` flag). Credentials come
 * from the Cloud Run service account (Application Default Credentials); no key files.
 */
export class GcsStorageDriver implements StorageDriver {
  constructor(private readonly buckets: Record<Zone, BucketLike>) {}

  async put(zone: Zone, key: string, data: Buffer) {
    await this.buckets[zone].file(key).save(data, {
      resumable: false,
      contentType: 'application/octet-stream',
      preconditionOpts: { ifGenerationMatch: 0 },
    });
  }
  async get(zone: Zone, key: string) {
    const [buf] = await this.buckets[zone].file(key).download();
    return buf;
  }
  async promote(key: string) {
    const src = this.buckets.quarantine.file(key);
    await src.copy(this.buckets.clean.file(key));
    await src.delete({ ignoreNotFound: true });
  }
  async remove(key: string) {
    await Promise.allSettled([
      this.buckets.quarantine.file(key).delete({ ignoreNotFound: true }),
      this.buckets.clean.file(key).delete({ ignoreNotFound: true }),
    ]);
  }
  async removeTenant(tenantId: string) {
    await Promise.all([
      this.buckets.quarantine.deleteFiles({ prefix: `${tenantId}/`, force: true }),
      this.buckets.clean.deleteFiles({ prefix: `${tenantId}/`, force: true }),
    ]);
  }
}

/** Object storage front door: validates every key, then hands off to the configured driver. */
@Injectable()
export class StorageService {
  private readonly driver: StorageDriver;
  constructor(@Inject(ENV) env: ApiEnv) {
    if (env.STORAGE_DRIVER === 'gcs') {
      const gcs = new Storage();
      this.driver = new GcsStorageDriver({
        quarantine: gcs.bucket(env.GCS_BUCKET_QUARANTINE!),
        clean: gcs.bucket(env.GCS_BUCKET_CLEAN!),
      });
    } else this.driver = new LocalStorageDriver(env.STORAGE_LOCAL_DIR);
  }

  private check(key: string) {
    if (!KEY.test(key) || key.includes('..')) throw new Error('invalid storage key');
    return key;
  }

  async put(zone: Zone, key: string, data: Buffer) {
    return this.driver.put(zone, this.check(key), data);
  }
  async get(zone: Zone, key: string) {
    return this.driver.get(zone, this.check(key));
  }
  async promote(key: string) {
    return this.driver.promote(this.check(key));
  }
  async remove(key: string) {
    return this.driver.remove(this.check(key));
  }
  /** Removes every object of one workspace (both zones). Used only by the workspace purge. */
  async removeTenant(tenantId: string) {
    if (!TENANT.test(tenantId)) throw new Error('invalid tenant id');
    return this.driver.removeTenant(tenantId);
  }
}
