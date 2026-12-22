import { describe, expect, it } from 'vitest';
import {
  classifyDriveFailure,
  createDriveError,
  failureKindFromCode,
  isAccountLevelFailure,
} from '@/storage/driveErrors';

const reason = (value: string) => ({ error: { errors: [{ reason: value }] } });

describe('classifyDriveFailure', () => {
  it('does not treat every 403 as "storage full"', () => {
    expect(classifyDriveFailure(403, reason('storageQuotaExceeded'))).toBe('storage_full');
    expect(classifyDriveFailure(403, reason('userRateLimitExceeded'))).toBe('rate_limited');
    expect(classifyDriveFailure(403, reason('rateLimitExceeded'))).toBe('rate_limited');
    expect(classifyDriveFailure(403, reason('dailyLimitExceeded'))).toBe('api_quota');
    expect(classifyDriveFailure(403, reason('insufficientFilePermissions'))).toBe('fatal');
    expect(classifyDriveFailure(403)).toBe('fatal');
  });

  it('maps status codes without a reason', () => {
    expect(classifyDriveFailure(401)).toBe('auth_expired');
    expect(classifyDriveFailure(507)).toBe('storage_full');
    expect(classifyDriveFailure(429)).toBe('rate_limited');
    expect(classifyDriveFailure(500)).toBe('transient');
    expect(classifyDriveFailure(503)).toBe('transient');
    expect(classifyDriveFailure(400)).toBe('fatal');
    expect(classifyDriveFailure(404)).toBe('fatal');
  });

  it('survives malformed bodies', () => {
    expect(classifyDriveFailure(500, null)).toBe('transient');
    expect(classifyDriveFailure(500, 'oops')).toBe('transient');
    expect(classifyDriveFailure(403, { error: {} })).toBe('fatal');
  });
});

describe('createDriveError / codes', () => {
  it('attaches stable codes that round-trip back to a kind', () => {
    const error = createDriveError('storage_full', 403);
    expect(error).toMatchObject({ code: 'INSUFFICIENT_STORAGE', kind: 'storage_full' });
    expect(error.message).toMatch(/quota exceeded/i);
    expect(failureKindFromCode('RATE_LIMITED')).toBe('rate_limited');
    expect(failureKindFromCode('API_QUOTA_EXCEEDED')).toBe('api_quota');
    expect(failureKindFromCode('GOOGLE_TOKEN_EXPIRED')).toBe('auth_expired');
    expect(failureKindFromCode('SOMETHING_ELSE')).toBeUndefined();
  });

  it('only account-level failures trigger switching to another account', () => {
    expect(isAccountLevelFailure('INSUFFICIENT_STORAGE')).toBe(true);
    expect(isAccountLevelFailure('RATE_LIMITED')).toBe(true);
    expect(isAccountLevelFailure('API_QUOTA_EXCEEDED')).toBe(true);
    expect(isAccountLevelFailure('GOOGLE_TOKEN_EXPIRED')).toBe(true);
    expect(isAccountLevelFailure(undefined)).toBe(false);
    expect(isAccountLevelFailure('ENOENT')).toBe(false);
  });
});
