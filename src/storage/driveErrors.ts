/**
 * Classifies Google Drive failures so callers can react correctly.
 * A 403 is NOT always "storage full": Drive also uses it for rate limits and permissions.
 * This module is pure (no DOM / Node APIs) and is shared by the browser and Edge Functions.
 */
export type DriveFailureKind =
  | 'storage_full'
  | 'rate_limited'
  | 'api_quota'
  | 'auth_expired'
  | 'transient'
  | 'fatal';

export type DriveErrorCode =
  | 'INSUFFICIENT_STORAGE'
  | 'RATE_LIMITED'
  | 'API_QUOTA_EXCEEDED'
  | 'GOOGLE_TOKEN_EXPIRED';

const STORAGE_REASONS = new Set(['storageQuotaExceeded']);
const RATE_LIMIT_REASONS = new Set(['userRateLimitExceeded', 'rateLimitExceeded', 'sharingRateLimitExceeded']);
const API_QUOTA_REASONS = new Set(['dailyLimitExceeded', 'quotaExceeded', 'dailyLimitExceededUnreg']);

/** Extracts the first Google error reason from a parsed Drive error response body. */
export function readDriveErrorReason(body: unknown): string | undefined {
  const error = (body as { error?: { errors?: Array<{ reason?: string }>; status?: string } } | null)?.error;
  return error?.errors?.[0]?.reason;
}

export function classifyDriveFailure(status: number, body?: unknown): DriveFailureKind {
  const reason = readDriveErrorReason(body);
  if (reason && STORAGE_REASONS.has(reason)) return 'storage_full';
  if (reason && RATE_LIMIT_REASONS.has(reason)) return 'rate_limited';
  if (reason && API_QUOTA_REASONS.has(reason)) return 'api_quota';

  if (status === 401) return 'auth_expired';
  if (status === 507) return 'storage_full';
  if (status === 429) return 'rate_limited';
  if (status === 408 || status >= 500) return 'transient';
  return 'fatal';
}

const CODE_BY_KIND: Partial<Record<DriveFailureKind, DriveErrorCode>> = {
  storage_full: 'INSUFFICIENT_STORAGE',
  rate_limited: 'RATE_LIMITED',
  api_quota: 'API_QUOTA_EXCEEDED',
  auth_expired: 'GOOGLE_TOKEN_EXPIRED',
};

const MESSAGE_BY_KIND: Record<DriveFailureKind, string> = {
  storage_full: 'Google Drive storage quota exceeded.',
  rate_limited: 'Google is rate limiting this account. Try again shortly.',
  api_quota: 'Google API quota exceeded for this account. It will be retried later.',
  auth_expired: 'Google authorization expired. Reconnect the account.',
  transient: 'Google Drive had a temporary problem.',
  fatal: 'Google Drive rejected the request.',
};

export function driveFailureCode(kind: DriveFailureKind): DriveErrorCode | undefined {
  return CODE_BY_KIND[kind];
}

export function driveFailureMessage(kind: DriveFailureKind): string {
  return MESSAGE_BY_KIND[kind];
}

/** Builds an Error carrying a stable `code` the upload pipeline can switch on. */
export function createDriveError(kind: DriveFailureKind, status: number): Error {
  const code = driveFailureCode(kind);
  const suffix = kind === 'transient' || kind === 'fatal' ? ` (${status})` : '';
  return Object.assign(new Error(`${driveFailureMessage(kind)}${suffix}`), { code, kind, status });
}

/** Maps a stable error code (from the server or the Drive client) back to a failure kind. */
export function failureKindFromCode(code?: string): DriveFailureKind | undefined {
  switch (code) {
    case 'INSUFFICIENT_STORAGE':
      return 'storage_full';
    case 'RATE_LIMITED':
      return 'rate_limited';
    case 'API_QUOTA_EXCEEDED':
      return 'api_quota';
    case 'GOOGLE_TOKEN_EXPIRED':
      return 'auth_expired';
    default:
      return undefined;
  }
}

/** Errors that will not get better by retrying the same account right now. */
export function isAccountLevelFailure(code?: string): boolean {
  return (
    code === 'INSUFFICIENT_STORAGE' ||
    code === 'RATE_LIMITED' ||
    code === 'API_QUOTA_EXCEEDED' ||
    code === 'GOOGLE_TOKEN_EXPIRED'
  );
}
