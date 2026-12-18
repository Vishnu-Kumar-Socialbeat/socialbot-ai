import type { TenantRole } from '@socialbot/contracts';

export interface AuthContext {
  sessionId: string;
  csrfToken: string;
  user: {
    id: string;
    email: string;
    name: string;
    emailVerified: boolean;
    platformRole: 'none' | 'platform_admin' | 'finance' | 'support';
    mfaEnabled: boolean;
    mfaVerified: boolean;
  };
  tenant: { id: string; name: string; slug: string; status: string; role: TenantRole } | null;
}

declare module 'express-serve-static-core' {
  interface Request {
    auth?: AuthContext;
  }
}
