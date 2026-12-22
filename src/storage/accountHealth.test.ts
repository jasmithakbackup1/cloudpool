import { describe, expect, it } from 'vitest';
import {
  API_QUOTA_COOLDOWN_MS,
  FAILURES_BEFORE_COOLDOWN,
  getAccountHealth,
  RATE_LIMIT_COOLDOWN_MS,
  recordAccountFailure,
  recordAccountSuccess,
} from '@/storage/accountHealth';
import { GB, makeAccount } from '@/test/fixtures';

const now = Date.parse('2026-01-01T00:00:00Z');
const health = (overrides: Parameters<typeof makeAccount>[0]) => getAccountHealth(makeAccount(overrides), 0.98, now);

describe('getAccountHealth', () => {
  it('reports a normal account as connected', () => {
    expect(health({ id: 'a' })).toMatchObject({ state: 'connected', tone: 'ok', blocksUploads: false });
  });

  it('distinguishes an expired token from revoked authentication', () => {
    expect(health({ id: 'a', status: 'expired' }).state).toBe('token_expired');
    expect(health({ id: 'a', status: 'revoked' }).state).toBe('auth_required');
  });

  it('flags storage full from status or from usage over the limit', () => {
    expect(health({ id: 'a', status: 'full' }).state).toBe('storage_full');
    expect(health({ id: 'a', totalBytes: 100 * GB, usedBytes: 99 * GB }).state).toBe('storage_full');
  });

  it('warns shortly before the limit without blocking uploads', () => {
    expect(health({ id: 'a', totalBytes: 100 * GB, usedBytes: 96 * GB })).toMatchObject({
      state: 'near_full',
      blocksUploads: false,
    });
  });

  it('shows API quota and rate limit while cooling down, and recovers afterwards', () => {
    const until = new Date(now + 1000).toISOString();
    expect(health({ id: 'a', cooldownReason: 'api_quota', cooldownUntil: until }).state).toBe('api_quota');
    expect(health({ id: 'a', cooldownReason: 'rate_limited', cooldownUntil: until }).state).toBe('rate_limited');
    const past = new Date(now - 1000).toISOString();
    expect(health({ id: 'a', cooldownReason: 'rate_limited', cooldownUntil: past }).state).toBe('connected');
  });
});

describe('recordAccountFailure', () => {
  const account = makeAccount({ id: 'a' });

  it('marks the account full or expired for storage and token failures', () => {
    expect(recordAccountFailure(account, 'storage_full', now).status).toBe('full');
    expect(recordAccountFailure(account, 'auth_expired', now).status).toBe('expired');
  });

  it('applies cooldowns for rate limits and API quota', () => {
    const limited = recordAccountFailure(account, 'rate_limited', now);
    expect(Date.parse(limited.cooldownUntil as string) - now).toBe(RATE_LIMIT_COOLDOWN_MS);
    const quota = recordAccountFailure(account, 'api_quota', now);
    expect(Date.parse(quota.cooldownUntil as string) - now).toBe(API_QUOTA_COOLDOWN_MS);
    expect(quota.cooldownReason).toBe('api_quota');
  });

  it('only cools an account down after repeated failures', () => {
    let current = account;
    for (let i = 1; i < FAILURES_BEFORE_COOLDOWN; i += 1) {
      current = { ...current, ...recordAccountFailure(current, 'transient', now) };
      expect(current.cooldownUntil).toBeUndefined();
    }
    current = { ...current, ...recordAccountFailure(current, 'transient', now) };
    expect(current.consecutiveFailures).toBe(FAILURES_BEFORE_COOLDOWN);
    expect(current.cooldownReason).toBe('failures');
    expect(getAccountHealth(current, 0.98, now).blocksUploads).toBe(true);
  });

  it('clears failures and cooldown after a successful upload', () => {
    const failing = { ...account, consecutiveFailures: 3, cooldownReason: 'failures' as const, cooldownUntil: new Date(now + 1).toISOString() };
    const recovered = { ...failing, ...recordAccountSuccess() };
    expect(recovered.consecutiveFailures).toBe(0);
    expect(recovered.cooldownUntil).toBeUndefined();
    expect(getAccountHealth(recovered, 0.98, now).state).toBe('connected');
  });
});
