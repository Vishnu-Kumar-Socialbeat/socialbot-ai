import { Inject, Injectable } from '@nestjs/common';
import type { ApiEnv } from '@socialbot/config';
import { schema, withScope, type DbHandle, type Tx } from '@socialbot/db';
import { and, eq, sql } from 'drizzle-orm';
import ipaddr from 'ipaddr.js';
import type { Redis } from 'ioredis';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { BotsService, widgetConfigCacheKey } from '../bots/bots.service.js';
import { AppError } from '../common/app-error.js';
import { randomToken } from '../common/crypto.js';
import { RateLimitService } from '../common/rate-limit.service.js';
import { DB, DOMAIN_PROBE, ENV, REDIS } from '../infra/tokens.js';
import {
  FILE_PATH,
  META_NAME,
  TXT_PREFIX,
  txtValue,
  type DomainProbe,
  type VerificationMethod,
} from './verifier.js';

const MAX_DOMAINS_PER_BOT = 20;

type DomainRow = typeof schema.domains.$inferSelect;

@Injectable()
export class DomainsService {
  constructor(
    @Inject(DB) private readonly dbh: DbHandle,
    @Inject(ENV) private readonly env: ApiEnv,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(DOMAIN_PROBE) private readonly probe: DomainProbe,
    private readonly bots: BotsService,
    private readonly audit: AuditService,
    private readonly rl: RateLimitService,
  ) {}

  private scope<T>(a: AuthContext, fn: Parameters<typeof withScope<T>>[2]) {
    return withScope(this.dbh.db, { tenantId: a.tenant!.id, userId: a.user.id }, fn);
  }

  /** What the customer must publish to prove control, for each method. */
  private view(d: DomainRow) {
    return {
      id: d.id,
      botId: d.botId,
      hostname: d.hostname,
      status: d.status,
      method: d.method,
      verifiedAt: d.verifiedAt,
      lastCheckedAt: d.lastCheckedAt,
      lastHandshakeAt: d.lastHandshakeAt,
      instructions: {
        dns_txt: { name: `${TXT_PREFIX}.${d.hostname}`, type: 'TXT', value: txtValue(d.verificationToken) },
        file: { url: `https://${d.hostname}${FILE_PATH}`, contents: d.verificationToken },
        meta: { tag: `<meta name="${META_NAME}" content="${d.verificationToken}">` },
      },
    };
  }

  private assertHostAllowed(host: string) {
    const local = this.env.APP_ENV === 'local' || this.env.APP_ENV === 'ci';
    if (ipaddr.isValid(host.replace(/^\[|\]$/g, '')) && !local)
      throw new AppError('validation_failed', 'Use a domain name, not an IP address.');
    if (!local && (host === 'localhost' || host.endsWith('.localhost') || !host.includes('.')))
      throw new AppError('validation_failed', 'Use a public domain such as www.example.com.');
  }

  list(a: AuthContext, botId: string) {
    return this.scope(a, async (tx) => {
      await this.bots.assertBot(tx, a.tenant!.id, botId);
      const rows = await tx
        .select()
        .from(schema.domains)
        .where(and(eq(schema.domains.tenantId, a.tenant!.id), eq(schema.domains.botId, botId)))
        .orderBy(schema.domains.createdAt);
      return rows.map((d) => this.view(d));
    });
  }

  add(a: AuthContext, botId: string, hostname: string, requestId: string) {
    this.assertHostAllowed(hostname);
    return this.scope(a, async (tx) => {
      await this.bots.assertBot(tx, a.tenant!.id, botId);
      const [{ n }] = (await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.domains)
        .where(and(eq(schema.domains.tenantId, a.tenant!.id), eq(schema.domains.botId, botId)))) as [
        { n: number },
      ];
      if (n >= MAX_DOMAINS_PER_BOT)
        throw new AppError(
          'quota_exceeded',
          `An assistant can be installed on up to ${MAX_DOMAINS_PER_BOT} domains.`,
        );
      const [row] = await tx
        .insert(schema.domains)
        .values({
          tenantId: a.tenant!.id,
          botId,
          hostname,
          verificationToken: `sbv_${randomToken(18)}`,
        })
        .onConflictDoNothing()
        .returning();
      if (!row) throw new AppError('conflict', `${hostname} is already added to this workspace.`);
      await this.audit.record(tx, {
        tenantId: a.tenant!.id,
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'domain.added',
        targetType: 'domain',
        targetId: row.id,
        requestId,
        metadata: { hostname },
      });
      return this.view(row);
    });
  }

  async verify(a: AuthContext, id: string, method: VerificationMethod, requestId: string) {
    await this.rl.hit(`domverify:tenant:${a.tenant!.id}`, 30, 3600);
    const d = await this.scope(a, async (tx) => this.row(tx, a.tenant!.id, id));
    if (d.status === 'verified') return this.view(d);
    // Network check runs outside the transaction so no row lock is held during DNS/HTTP.
    const result = await this.probe.check(d.hostname, method, d.verificationToken);
    const updated = await this.scope(a, async (tx) => {
      const [row] = await tx
        .update(schema.domains)
        .set({
          method,
          status: result.ok ? 'verified' : 'failed',
          verifiedAt: result.ok ? new Date() : null,
          lastCheckedAt: new Date(),
        })
        .where(and(eq(schema.domains.id, id), eq(schema.domains.tenantId, a.tenant!.id)))
        .returning();
      await this.audit.record(tx, {
        tenantId: a.tenant!.id,
        actorUserId: a.user.id,
        actorType: 'user',
        action: result.ok ? 'domain.verified' : 'domain.verification_failed',
        targetType: 'domain',
        targetId: id,
        requestId,
        metadata: { method },
      });
      return row!;
    });
    await this.invalidate(a, updated.botId);
    return { ...this.view(updated), reason: result.ok ? undefined : result.reason };
  }

  /** Removing a domain revokes it immediately: new widget sessions from that origin are refused. */
  async remove(a: AuthContext, id: string, requestId: string) {
    const botId = await this.scope(a, async (tx) => {
      const d = await this.row(tx, a.tenant!.id, id);
      await tx
        .delete(schema.domains)
        .where(and(eq(schema.domains.id, id), eq(schema.domains.tenantId, a.tenant!.id)));
      await this.audit.record(tx, {
        tenantId: a.tenant!.id,
        actorUserId: a.user.id,
        actorType: 'user',
        action: 'domain.removed',
        targetType: 'domain',
        targetId: id,
        requestId,
        metadata: { hostname: d.hostname },
      });
      return d.botId;
    });
    await this.invalidate(a, botId);
    return { ok: true };
  }

  private async row(tx: Tx, tenantId: string, id: string) {
    const [d] = await tx
      .select()
      .from(schema.domains)
      .where(and(eq(schema.domains.id, id), eq(schema.domains.tenantId, tenantId)));
    if (!d) throw new AppError('not_found', 'Domain not found.');
    return d;
  }

  private async invalidate(a: AuthContext, botId: string | null) {
    if (!botId) return;
    const [b] = await this.scope(a, (tx) =>
      tx
        .select({ publicId: schema.bots.publicId })
        .from(schema.bots)
        .where(and(eq(schema.bots.id, botId), eq(schema.bots.tenantId, a.tenant!.id))),
    );
    if (b) await this.redis.del(widgetConfigCacheKey(b.publicId));
  }
}
