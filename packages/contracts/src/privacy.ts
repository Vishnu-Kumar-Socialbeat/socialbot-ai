import { z } from 'zod';

/** Erase everything held about one person, found by the phone or email they gave. */
export const ErasureRequest = z
  .object({
    phone: z.string().trim().min(6).max(20).optional(),
    email: z.email().trim().toLowerCase().max(254).optional(),
    reason: z.string().trim().min(5, 'Say why, for example "customer asked by email on 12 Dec"').max(300),
  })
  .refine((v) => v.phone || v.email, { message: 'Give a phone number or an email', path: ['phone'] });

export const WorkspaceDeletionRequest = z.object({
  /** The workspace name typed exactly, as a confirmation. */
  confirmName: z.string().trim().min(1).max(200),
});

/** Days between a deletion request and the purge; the owner can cancel during this time. */
export const WORKSPACE_DELETION_COOLING_OFF_DAYS = 7;
/** Days an export file stays downloadable. */
export const EXPORT_RETENTION_DAYS = 7;
