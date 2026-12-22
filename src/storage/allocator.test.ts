import { describe, expect, it } from 'vitest';
import { selectBestStorageAccount } from '@/storage/allocator';
import { recordAccountFailure } from '@/storage/accountHealth';
import { GB, makeAccount } from '@/test/fixtures';

const MB = 1024 ** 2;
const base = { strategy: 'fill_first' as const, reserveBufferBytes: 500 * MB };

describe('selectBestStorageAccount', () => {
  it('uses the highest-priority account that has room and explains why', () => {
    const accounts = [
      makeAccount({ id: 'b', priorityOrder: 1 }),
      makeAccount({ id: 'a', priorityOrder: 0 }),
    ];
    const result = selectBestStorageAccount(1 * GB, { ...base, accounts });
    expect(result.account?.id).toBe('a');
    expect(result.reason).toContain('Account a');
    expect(result.reason).toContain('priority');
  });

  it('switches to the next account when the first cannot hold the file plus the reserve', () => {
    const accounts = [
      makeAccount({ id: 'a', priorityOrder: 0, usedBytes: 14.6 * GB }),
      makeAccount({ id: 'b', priorityOrder: 1 }),
    ];
    const result = selectBestStorageAccount(300 * MB, { ...base, accounts });
    expect(result.account?.id).toBe('b');
    expect(result.skippedAccounts[0].account.id).toBe('a');
    expect(result.notice).toContain('Account a does not have enough space');
  });

  it('keeps using a 90% full account while the file still fits', () => {
    const accounts = [
      makeAccount({ id: 'a', priorityOrder: 0, usedBytes: 13.5 * GB }),
      makeAccount({ id: 'b', priorityOrder: 1 }),
    ];
    expect(selectBestStorageAccount(100 * MB, { ...base, accounts }).account?.id).toBe('a');
  });

  it('never fills an account past the configured usage limit, counting the incoming file', () => {
    const accounts = [
      makeAccount({ id: 'a', priorityOrder: 0, totalBytes: 100 * GB, usedBytes: 79 * GB }),
      makeAccount({ id: 'b', priorityOrder: 1, totalBytes: 100 * GB }),
    ];
    const options = { ...base, reserveBufferBytes: 0, accounts };
    expect(selectBestStorageAccount(2 * GB, { ...options, maxUsageRatio: 0.8 }).account?.id).toBe('b');
    expect(selectBestStorageAccount(2 * GB, { ...options, maxUsageRatio: 0.98 }).account?.id).toBe('a');
  });

  it('subtracts bytes reserved by in-flight uploads', () => {
    const accounts = [
      makeAccount({ id: 'a', priorityOrder: 0, usedBytes: 10 * GB, reservedBytes: 4.2 * GB }),
      makeAccount({ id: 'b', priorityOrder: 1 }),
    ];
    expect(selectBestStorageAccount(1 * GB, { ...base, accounts }).account?.id).toBe('b');
  });

  it('skips expired, revoked, full, rate-limited and excluded accounts', () => {
    const now = Date.parse('2026-01-01T00:00:00Z');
    const accounts = [
      makeAccount({ id: 'expired', priorityOrder: 0, status: 'expired' }),
      makeAccount({ id: 'revoked', priorityOrder: 1, status: 'revoked' }),
      makeAccount({ id: 'full', priorityOrder: 2, status: 'full' }),
      makeAccount({
        id: 'limited',
        priorityOrder: 3,
        cooldownReason: 'rate_limited',
        cooldownUntil: new Date(now + 60_000).toISOString(),
      }),
      makeAccount({ id: 'tried', priorityOrder: 4 }),
      makeAccount({ id: 'ok', priorityOrder: 5 }),
    ];
    const result = selectBestStorageAccount(10 * MB, { ...base, accounts, excludeAccountIds: ['tried'], now });
    expect(result.account?.id).toBe('ok');
    expect(result.skippedAccounts.map((s) => s.account.id)).toEqual([
      'expired',
      'revoked',
      'full',
      'limited',
      'tried',
    ]);
  });

  it('uses a cooling-down account again once the cooldown has passed', () => {
    const now = Date.parse('2026-01-01T00:00:00Z');
    const accounts = [
      makeAccount({
        id: 'a',
        cooldownReason: 'rate_limited',
        cooldownUntil: new Date(now - 1).toISOString(),
      }),
    ];
    expect(selectBestStorageAccount(10 * MB, { ...base, accounts, now }).account?.id).toBe('a');
  });

  it('returns no account with a clear reason when every account is unavailable', () => {
    const accounts = [
      makeAccount({ id: 'a', status: 'full' }),
      makeAccount({ id: 'b', priorityOrder: 1, status: 'expired' }),
    ];
    const result = selectBestStorageAccount(10 * MB, { ...base, accounts });
    expect(result.account).toBeNull();
    expect(result.reason).toMatch(/No account can accept/);
    expect(result.skippedAccounts).toHaveLength(2);
  });

  it('explains when no account is connected at all', () => {
    const result = selectBestStorageAccount(1, { ...base, accounts: [] });
    expect(result.account).toBeNull();
    expect(result.reason).toBe('No Google accounts are connected.');
  });

  it('only allows Photos-capable accounts when the Photos scope is required', () => {
    const accounts = [
      makeAccount({ id: 'drive-only', priorityOrder: 0 }),
      makeAccount({ id: 'photos', priorityOrder: 1, photosModeEnabled: true }),
    ];
    const result = selectBestStorageAccount(10 * MB, { ...base, accounts, requirePhotosScope: true });
    expect(result.account?.id).toBe('photos');
  });

  describe('strategies', () => {
    const accounts = [
      makeAccount({ id: 'small', priorityOrder: 0, totalBytes: 15 * GB, usedBytes: 10 * GB }),
      makeAccount({ id: 'big', priorityOrder: 1, totalBytes: 100 * GB, usedBytes: 10 * GB }),
    ];

    it('largest_free picks the roomiest account', () => {
      expect(selectBestStorageAccount(10 * MB, { ...base, accounts, strategy: 'largest_free' }).account?.id).toBe('big');
    });

    it('smart sends large files to the roomiest account and small files to the best fit', () => {
      expect(selectBestStorageAccount(300 * MB, { ...base, accounts, strategy: 'smart' }).account?.id).toBe('big');
      expect(selectBestStorageAccount(10 * MB, { ...base, accounts, strategy: 'smart' }).account?.id).toBe('small');
    });

    it('round_robin rotates through eligible accounts', () => {
      const pick = (roundRobinIndex: number) =>
        selectBestStorageAccount(10 * MB, { ...base, accounts, strategy: 'round_robin', roundRobinIndex }).account?.id;
      expect([pick(0), pick(1), pick(2)]).toEqual(['small', 'big', 'small']);
    });
  });
});

describe('failover sequence across accounts', () => {
  it('moves A → B → C as each fails, then reports that nothing is left', () => {
    let accounts = [
      makeAccount({ id: 'A', priorityOrder: 0 }),
      makeAccount({ id: 'B', priorityOrder: 1 }),
      makeAccount({ id: 'C', priorityOrder: 2 }),
    ];
    const excluded: string[] = [];
    const fail = (id: string, kind: Parameters<typeof recordAccountFailure>[1]) => {
      accounts = accounts.map((a) => (a.id === id ? { ...a, ...recordAccountFailure(a, kind) } : a));
      excluded.push(id);
    };
    const pick = () => selectBestStorageAccount(1 * GB, { ...base, accounts, excludeAccountIds: excluded });

    expect(pick().account?.id).toBe('A');
    fail('A', 'storage_full');
    expect(pick().account?.id).toBe('B');
    fail('B', 'rate_limited');
    expect(pick().account?.id).toBe('C');
    fail('C', 'auth_expired');
    const last = pick();
    expect(last.account).toBeNull();
    expect(last.reason).toMatch(/No account can accept/);

    // A new file (nothing excluded) still avoids all three: full, cooling down, expired.
    expect(selectBestStorageAccount(1 * GB, { ...base, accounts }).account).toBeNull();
  });
});
