import { z } from 'zod';

export const TenantRole = z.enum(['owner', 'admin', 'supervisor', 'agent', 'sales', 'analyst']);
export type TenantRole = z.infer<typeof TenantRole>;

const email = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email({ message: 'Enter a valid email address' }))
  .refine((v) => v.length <= 254, 'Email is too long');

export const Password = z
  .string()
  .min(10, 'Use at least 10 characters')
  .max(128, 'Use at most 128 characters')
  .refine((v) => /[a-zA-Z]/.test(v) && /[0-9]/.test(v), 'Use letters and at least one number');

/** Optional Indian GSTIN: 15 chars, state code + PAN + entity + Z + checksum. Format check only. */
export const Gstin = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, 'Enter a valid 15-character GSTIN');

export const BillingAddress = z.object({
  line1: z.string().trim().min(3).max(200),
  line2: z.string().trim().max(200).optional(),
  city: z.string().trim().min(2).max(100),
  state: z.string().trim().min(2).max(100),
  postalCode: z
    .string()
    .trim()
    .regex(/^[0-9]{6}$/, 'Enter a 6-digit PIN code'),
  country: z.literal('IN').default('IN'),
});

export const RegisterRequest = z.object({
  companyName: z.string().trim().min(2).max(120),
  website: z
    .string()
    .trim()
    .max(253)
    .transform((v) => (/^https?:\/\//i.test(v) ? v : `https://${v}`))
    .pipe(z.url({ protocol: /^https?$/, message: 'Enter a valid website URL' })),
  industry: z.string().trim().min(2).max(80),
  name: z.string().trim().min(2).max(120),
  email,
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9 ()-]{8,20}$/, 'Enter a valid phone number')
    .optional(),
  password: Password,
  billingAddress: BillingAddress.optional(),
  gstin: Gstin.optional(),
  acceptTerms: z.literal(true, { message: 'You must accept the terms to continue' }),
  /** Honeypot: must be empty. Bots fill every field. */
  website2: z.string().max(0).optional(),
});
export type RegisterRequest = z.infer<typeof RegisterRequest>;

export const LoginRequest = z.object({ email, password: z.string().min(1).max(128) });
export const VerifyEmailRequest = z.object({ token: z.string().min(20).max(200) });
export const ResendVerificationRequest = z.object({ email });
export const ForgotPasswordRequest = z.object({ email });
export const ResetPasswordRequest = z.object({ token: z.string().min(20).max(200), password: Password });
export const SwitchTenantRequest = z.object({ tenantId: z.uuid() });

export const MeResponse = z.object({
  user: z.object({
    id: z.uuid(),
    email: z.string(),
    name: z.string(),
    emailVerified: z.boolean(),
    platformRole: z.enum(['none', 'platform_admin', 'finance', 'support']),
    /** Authenticator app (TOTP) is set up. */
    mfaEnabled: z.boolean(),
    /** A code was checked in this session (needed for platform admin pages). */
    mfaVerified: z.boolean(),
  }),
  activeTenant: z
    .object({
      id: z.uuid(),
      name: z.string(),
      slug: z.string(),
      status: z.enum(['pending', 'active', 'past_due', 'grace', 'suspended', 'cancelled']),
      role: TenantRole,
    })
    .nullable(),
  tenants: z.array(z.object({ id: z.uuid(), name: z.string(), role: TenantRole })),
  csrfToken: z.string(),
});
export type MeResponse = z.infer<typeof MeResponse>;

export const InviteRequest = z.object({ email, role: TenantRole.exclude(['owner']) });
export const AcceptInviteRequest = z.object({
  token: z.string().min(20).max(200),
  name: z.string().trim().min(2).max(120).optional(),
  password: Password.optional(),
});
export const UpdateMemberRoleRequest = z.object({ role: TenantRole.exclude(['owner']) });

export const MfaCodeRequest = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Enter the 6-digit code from your authenticator app'),
});
