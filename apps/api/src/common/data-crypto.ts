import { Inject, Injectable } from '@nestjs/common';
import type { ApiEnv } from '@socialbot/config';
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import { ENV } from '../infra/tokens.js';

/**
 * Field encryption for personal contact data (AES-256-GCM, random 96-bit IV) and keyed lookup hashes
 * (HMAC-SHA256, scoped per tenant) so leads can be de-duplicated without storing searchable plaintext.
 * Layout of a ciphertext: version(1) | iv(12) | tag(16) | data.
 */
@Injectable()
export class DataCrypto {
  private readonly encKey: Buffer;
  private readonly hashKey: Buffer;

  constructor(@Inject(ENV) env: ApiEnv) {
    const master = env.DATA_ENCRYPTION_KEY
      ? Buffer.from(env.DATA_ENCRYPTION_KEY, 'base64')
      : Buffer.from(hkdfSync('sha256', env.SESSION_SECRET, 'socialbot', 'data-encryption-dev', 32));
    this.encKey = Buffer.from(hkdfSync('sha256', master, '', 'lead-fields-enc', 32));
    this.hashKey = Buffer.from(hkdfSync('sha256', master, '', 'lead-fields-hash', 32));
  }

  encrypt(plain: string): Buffer {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.encKey, iv);
    const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
    return Buffer.concat([Buffer.from([1]), iv, c.getAuthTag(), data]);
  }

  decrypt(blob: Buffer | null | undefined): string | null {
    if (!blob || blob.length < 29 || blob[0] !== 1) return null;
    const d = createDecipheriv('aes-256-gcm', this.encKey, blob.subarray(1, 13));
    d.setAuthTag(blob.subarray(13, 29));
    return Buffer.concat([d.update(blob.subarray(29)), d.final()]).toString('utf8');
  }

  hash(tenantId: string, kind: 'phone' | 'email', value: string) {
    return createHmac('sha256', this.hashKey).update(`${tenantId}:${kind}:${value}`).digest('hex');
  }
}
