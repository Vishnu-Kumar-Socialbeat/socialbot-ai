import { Inject, Injectable } from '@nestjs/common';
import { THEME_ASSET_MAX_BYTES, type ThemeAssetKind } from '@socialbot/contracts';
import { schema, withScope, withTenant, type DbHandle, type Tx } from '@socialbot/db';
import { and, count, eq, ne } from 'drizzle-orm';
import { createHash, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { AppError } from '../common/app-error.js';
import { DB, LOGGER, SCANNER } from '../infra/tokens.js';
import type { MalwareScanner } from '../knowledge/scanner.js';
import type { Logger } from '../common/logger.js';
import { StorageService } from '../storage/storage.service.js';

type Kind = z.infer<typeof ThemeAssetKind>;
export const MAX_ASSETS_PER_BOT = 20;

/** Output sizes. Re-encoding drops metadata (EXIF/GPS) and anything that is not pixels. */
const SIZES: { [K in Kind]: { width: number; height: number; fit: 'cover' | 'inside' } } = {
  avatar: { width: 256, height: 256, fit: 'cover' },
  logo: { width: 480, height: 128, fit: 'inside' },
};

/** Raster formats only. SVG is refused: it can carry script, and sanitising it is a risk we don't need. */
export function sniffImage(b: Buffer): 'png' | 'jpeg' | 'webp' | null {
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return 'png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP')
    return 'webp';
  return null;
}

/** Decode, auto-rotate, resize and re-encode as WebP. Throws AppError for anything that is not a usable image. */
export async function processImage(data: Buffer, kind: Kind): Promise<Buffer> {
  const sniffed = sniffImage(data);
  if (!sniffed)
    throw new AppError('validation_failed', 'Upload a PNG, JPG or WebP image. SVG is not supported.');
  try {
    const img = sharp(data, { limitInputPixels: 6000 * 6000, failOn: 'error', animated: false });
    const meta = await img.metadata();
    if (meta.format !== sniffed) throw new Error('format mismatch');
    if ((meta.width ?? 0) < 32 || (meta.height ?? 0) < 32) {
      throw new AppError('validation_failed', 'The image is too small. Use at least 32 × 32 pixels.');
    }
    const s = SIZES[kind];
    return await img
      .rotate()
      .resize({ width: s.width, height: s.height, fit: s.fit, withoutEnlargement: s.fit === 'inside' })
      .webp({ quality: 88, alphaQuality: 100 })
      .toBuffer();
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError(
      'validation_failed',
      'This image could not be read. Try exporting it again as PNG or JPG.',
    );
  }
}

@Injectable()
export class AssetsService {
  constructor(
    @Inject(DB) private readonly dbh: DbHandle,
    @Inject(SCANNER) private readonly scanner: MalwareScanner,
    @Inject(LOGGER) private readonly log: Logger,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
  ) {}

  private scope<T>(a: AuthContext, fn: (tx: Tx) => Promise<T>) {
    return withScope(this.dbh.db, { tenantId: a.tenant!.id, userId: a.user.id }, fn);
  }

  private async bot(tx: Tx, tenantId: string, botId: string) {
    const [b] = await tx
      .select({ id: schema.bots.id })
      .from(schema.bots)
      .where(
        and(
          eq(schema.bots.id, botId),
          eq(schema.bots.tenantId, tenantId),
          ne(schema.bots.status, 'archived'),
        ),
      );
    if (!b) throw new AppError('not_found', 'Assistant not found.');
  }

  async upload(
    a: AuthContext,
    botId: string,
    kind: Kind,
    file: Express.Multer.File | undefined,
    requestId: string,
  ) {
    if (!file?.buffer?.length) throw new AppError('validation_failed', 'Choose an image to upload.');
    if (file.size > THEME_ASSET_MAX_BYTES)
      throw new AppError('validation_failed', 'Images must be 2 MB or smaller.');
    const tenantId = a.tenant!.id;
    await this.scope(a, async (tx) => {
      await this.bot(tx, tenantId, botId);
      const [row] = await tx
        .select({ n: count() })
        .from(schema.themeAssets)
        .where(and(eq(schema.themeAssets.tenantId, tenantId), eq(schema.themeAssets.botId, botId)));
      if ((row?.n ?? 0) >= MAX_ASSETS_PER_BOT)
        throw new AppError(
          'conflict',
          `This assistant already has ${MAX_ASSETS_PER_BOT} images. Contact support.`,
        );
    });

    const scan = await this.scanner.scan(file.buffer).catch((e: unknown) => {
      this.log.error({ err: e }, 'asset scan failed');
      throw new AppError(
        'integration_not_configured',
        'The upload could not be scanned. Please try again shortly.',
      );
    });
    if (!scan.clean) {
      await this.scope(a, (tx) =>
        this.audit.record(tx, {
          tenantId,
          actorUserId: a.user.id,
          actorType: 'user',
          action: 'bot.asset_rejected',
          targetType: 'bot',
          targetId: botId,
          requestId,
          metadata: { kind, reason: 'malware', signature: scan.signature ?? null },
        }),
      );
      throw new AppError(
        'validation_failed',
        'This file was flagged by the malware scanner and was not saved.',
      );
    }

    const out = await processImage(file.buffer, kind);
    const id = randomUUID();
    const storageKey = `${tenantId}/assets/${id}`;
    await this.storage.put('clean', storageKey, out);
    try {
      return await this.scope(a, async (tx) => {
        await tx.insert(schema.themeAssets).values({
          id,
          tenantId,
          botId,
          kind,
          storageKey,
          mime: 'image/webp',
          bytes: out.length,
          sha256: createHash('sha256').update(out).digest('hex'),
          status: 'clean',
        });
        await this.audit.record(tx, {
          tenantId,
          actorUserId: a.user.id,
          actorType: 'user',
          action: 'bot.asset_uploaded',
          targetType: 'bot',
          targetId: botId,
          requestId,
          metadata: { kind, assetId: id, bytes: out.length },
        });
        return { id, kind, bytes: out.length };
      });
    } catch (e) {
      await this.storage.remove(storageKey);
      throw e;
    }
  }

  /** Clean asset of this bot, or throws. Used to validate draft references. */
  async assertUsable(tx: Tx, tenantId: string, botId: string, id: string, kind: Kind) {
    const [r] = await tx
      .select({ id: schema.themeAssets.id })
      .from(schema.themeAssets)
      .where(
        and(
          eq(schema.themeAssets.id, id),
          eq(schema.themeAssets.tenantId, tenantId),
          eq(schema.themeAssets.botId, botId),
          eq(schema.themeAssets.kind, kind),
          eq(schema.themeAssets.status, 'clean'),
        ),
      );
    if (!r)
      throw new AppError('validation_failed', 'That image was not found.', [
        { path: `appearance.${kind}AssetId`, message: 'Upload the image again.' },
      ]);
  }

  /** Bytes for the portal preview (session) or the public widget (tenant resolved from the public bot id). */
  async file(tenantId: string, botId: string, id: string, actor?: AuthContext) {
    const q = async (tx: Tx) => {
      const [r] = await tx
        .select({ key: schema.themeAssets.storageKey, mime: schema.themeAssets.mime })
        .from(schema.themeAssets)
        .where(
          and(
            eq(schema.themeAssets.id, id),
            eq(schema.themeAssets.tenantId, tenantId),
            eq(schema.themeAssets.botId, botId),
            eq(schema.themeAssets.status, 'clean'),
          ),
        );
      return r;
    };
    const r = actor ? await this.scope(actor, q) : await withTenant(this.dbh.db, tenantId, q);
    if (!r) throw new AppError('not_found', 'Image not found.');
    return { mime: r.mime, data: await this.storage.get('clean', r.key) };
  }
}
