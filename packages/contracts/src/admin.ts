import { z } from 'zod';

export const PLATFORM_ROLES = ['platform_admin', 'finance', 'support'] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export const AdminTenantsQuery = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(['pending', 'active', 'past_due', 'grace', 'suspended', 'cancelled']).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});

export const AdminTenantStatusRequest = z.object({
  status: z.enum(['active', 'suspended']),
  reason: z.string().trim().min(5, 'Give a reason of at least 5 characters').max(500),
});

export const AdminFlagRequest = z.object({
  key: z
    .string()
    .trim()
    .regex(/^[a-z][a-z0-9_.]{1,60}$/, 'Use lower-case letters, digits, dots or underscores'),
  tenantId: z.uuid().nullable().default(null),
  enabled: z.boolean(),
  note: z.string().trim().max(200).nullable().default(null),
});

/** Tenant owner/admin grants the SocialBot support team time-limited, metadata-only access. */
export const SupportGrantRequest = z.object({
  hours: z.coerce.number().int().min(1).max(72),
  reason: z.string().trim().min(5, 'Say what support should look at').max(300),
});
