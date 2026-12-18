import type { ErrorCode } from '@socialbot/contracts';

const STATUS: Record<ErrorCode, number> = {
  bad_request: 400,
  validation_failed: 422,
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  rate_limited: 429,
  quota_exceeded: 402,
  payment_required: 402,
  feature_disabled: 403,
  integration_not_configured: 503,
  csrf_failed: 403,
  mfa_required: 403,
  internal_error: 500,
};

/** The only error type whose message is shown to clients. Everything else becomes internal_error. */
export class AppError extends Error {
  readonly status: number;
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: { path: string; message: string }[],
    readonly headers?: Record<string, string>,
  ) {
    super(message);
    this.status = STATUS[code];
  }
}
