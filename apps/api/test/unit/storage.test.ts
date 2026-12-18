import { describe, expect, it } from 'vitest';
import { GcsStorageDriver, StorageService, type BucketLike } from '../../src/storage/storage.service.js';

/** In-memory test double for the two Cloud Storage buckets (only the calls the driver makes). */
function fakeBucket(objects: Map<string, Buffer>): BucketLike {
  const file = (key: string) => ({
    async save(data: Buffer, opts: { preconditionOpts?: { ifGenerationMatch?: number } }) {
      if (opts.preconditionOpts?.ifGenerationMatch === 0 && objects.has(key))
        throw new Error('412 precondition');
      objects.set(key, Buffer.from(data));
    },
    async download() {
      const v = objects.get(key);
      if (!v) throw new Error('404');
      return [v];
    },
    async copy(dest: { __key: string; __objects: Map<string, Buffer> }) {
      dest.__objects.set(dest.__key, objects.get(key)!);
    },
    async delete() {
      objects.delete(key);
    },
    __key: key,
    __objects: objects,
  });
  return {
    file: file as unknown as BucketLike['file'],
    deleteFiles: (async ({ prefix }: { prefix: string }) => {
      for (const k of [...objects.keys()]) if (k.startsWith(prefix)) objects.delete(k);
    }) as unknown as BucketLike['deleteFiles'],
  };
}

const T = '11111111-2222-4333-8444-555555555555';

describe('GcsStorageDriver', () => {
  it('writes without overwriting, promotes from quarantine to clean and removes a whole workspace', async () => {
    const q = new Map<string, Buffer>();
    const c = new Map<string, Buffer>();
    const d = new GcsStorageDriver({ quarantine: fakeBucket(q), clean: fakeBucket(c) });
    await d.put('quarantine', `${T}/src/v1`, Buffer.from('hello'));
    await expect(d.put('quarantine', `${T}/src/v1`, Buffer.from('again'))).rejects.toThrow(/412/);
    await d.promote(`${T}/src/v1`);
    expect(q.size).toBe(0);
    expect((await d.get('clean', `${T}/src/v1`)).toString()).toBe('hello');
    await d.put('clean', `${T}/assets/a`, Buffer.from('img'));
    await d.put('clean', `99999999-2222-4333-8444-555555555555/assets/a`, Buffer.from('other'));
    await d.removeTenant(T);
    expect([...c.keys()]).toEqual(['99999999-2222-4333-8444-555555555555/assets/a']);
  });
});

describe('StorageService key checks', () => {
  it('refuses keys that are not server-generated paths', async () => {
    const s = new StorageService({
      STORAGE_DRIVER: 'local',
      STORAGE_LOCAL_DIR: '/tmp/sb-storage-test',
    } as never);
    await expect(s.get('clean', '../etc/passwd')).rejects.toThrow(/invalid storage key/);
    await expect(s.get('clean', `${T}/../../x`)).rejects.toThrow(/invalid storage key/);
    await expect(s.removeTenant('../')).rejects.toThrow(/invalid tenant id/);
  });
});
