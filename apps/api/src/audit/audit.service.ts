import { Injectable } from '@nestjs/common';
import { schema, type Tx } from '@socialbot/db';

export interface AuditInput {
  tenantId?: string | null;
  actorUserId?: string | null;
  actorType: 'user' | 'system' | 'webhook' | 'support' | 'visitor';
  action: string;
  targetType?: string;
  targetId?: string;
  metadata?: Record<string, unknown>;
  requestId?: string;
}

/** Append-only audit trail. Always written inside the same transaction as the change it records. */
@Injectable()
export class AuditService {
  async record(tx: Tx, e: AuditInput) {
    await tx.insert(schema.auditEvents).values({
      tenantId: e.tenantId ?? null,
      actorUserId: e.actorUserId ?? null,
      actorType: e.actorType,
      action: e.action,
      targetType: e.targetType,
      targetId: e.targetId,
      metadata: e.metadata ?? {},
      requestId: e.requestId,
    });
  }
}
