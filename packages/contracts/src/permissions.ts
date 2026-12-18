import type { TenantRole } from './auth.js';

/**
 * Server-side permission matrix (PRD §2). Single source of truth for API guards and UI affordances.
 * The UI may hide actions, but the API always re-checks.
 */
export const PERMISSIONS = {
  'tenant.read': ['owner', 'admin', 'supervisor', 'agent', 'sales', 'analyst'],
  'tenant.update': ['owner', 'admin'],
  'billing.read': ['owner', 'admin'],
  'billing.manage': ['owner'],
  'members.read': ['owner', 'admin', 'supervisor'],
  'members.manage': ['owner', 'admin'],
  'bots.read': ['owner', 'admin', 'supervisor', 'analyst'],
  'bots.manage': ['owner', 'admin'],
  'domains.manage': ['owner', 'admin'],
  'knowledge.read': ['owner', 'admin', 'supervisor'],
  'knowledge.manage': ['owner', 'admin'],
  'inbox.read_all': ['owner', 'admin', 'supervisor'],
  'inbox.read_assigned': ['owner', 'admin', 'supervisor', 'agent'],
  'inbox.reply': ['owner', 'admin', 'supervisor', 'agent'],
  'inbox.assign': ['owner', 'admin', 'supervisor'],
  'leads.read': ['owner', 'admin', 'supervisor', 'sales'],
  'leads.update': ['owner', 'admin', 'supervisor', 'sales'],
  'leads.export': ['owner', 'admin', 'sales'],
  'analytics.read': ['owner', 'admin', 'supervisor', 'analyst'],
  'audit.read': ['owner', 'admin'],
  /** Full workspace export and workspace deletion: owner only. */
  'data.export': ['owner'],
  'data.delete_workspace': ['owner'],
  /** Erase one person's data on request (DPDP / privacy requests). */
  'data.erase': ['owner', 'admin'],
} as const satisfies Record<string, readonly TenantRole[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: TenantRole | null | undefined, permission: Permission): boolean {
  return !!role && (PERMISSIONS[permission] as readonly string[]).includes(role);
}
