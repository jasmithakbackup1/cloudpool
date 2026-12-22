import type { ConnectedAccount } from '@/types';
import type { DriveFailureKind } from '@/storage/driveErrors';

export const RATE_LIMIT_COOLDOWN_MS = 2 * 60_000;
export const API_QUOTA_COOLDOWN_MS = 60 * 60_000;
export const REPEATED_FAILURE_COOLDOWN_MS = 5 * 60_000;
export const FAILURES_BEFORE_COOLDOWN = 3;
/** Warn this many percentage points before the configured usage limit. */
export const NEAR_FULL_MARGIN = 0.03;

export type AccountHealthState =
  | 'connected'
  | 'near_full'
  | 'storage_full'
  | 'token_expired'
  | 'auth_required'
  | 'api_quota'
  | 'rate_limited'
  | 'error';

export interface AccountHealth {
  state: AccountHealthState;
  label: string;
  tone: 'ok' | 'warn' | 'error';
  /** True when the allocator will skip this account for new uploads. */
  blocksUploads: boolean;
}

export function usageRatio(account: ConnectedAccount): number {
  return account.totalBytes > 0 ? account.usedBytes / account.totalBytes : 0;
}

export function isInCooldown(account: ConnectedAccount, now: number): boolean {
  return Boolean(account.cooldownUntil) && Date.parse(account.cooldownUntil as string) > now;
}

export function getAccountHealth(
  account: ConnectedAccount,
  maxUsageRatio: number,
  now: number = Date.now()
): AccountHealth {
  if (account.status === 'revoked') {
    return { state: 'auth_required', label: 'Authentication required', tone: 'error', blocksUploads: true };
  }
  if (account.status === 'expired') {
    return { state: 'token_expired', label: 'Token expired', tone: 'error', blocksUploads: true };
  }
  if (account.status === 'full' || usageRatio(account) >= maxUsageRatio) {
    return { state: 'storage_full', label: 'Storage full', tone: 'warn', blocksUploads: true };
  }
  if (isInCooldown(account, now)) {
    if (account.cooldownReason === 'api_quota') {
      return { state: 'api_quota', label: 'API quota exceeded', tone: 'warn', blocksUploads: true };
    }
    if (account.cooldownReason === 'rate_limited') {
      return { state: 'rate_limited', label: 'Rate limited', tone: 'warn', blocksUploads: true };
    }
    return { state: 'error', label: 'Recent upload failures', tone: 'warn', blocksUploads: true };
  }
  if (account.status === 'error') {
    return { state: 'error', label: 'Temporary API error', tone: 'warn', blocksUploads: true };
  }
  if (usageRatio(account) >= maxUsageRatio - NEAR_FULL_MARGIN) {
    return { state: 'near_full', label: 'Nearly full', tone: 'warn', blocksUploads: false };
  }
  return { state: 'connected', label: 'Connected', tone: 'ok', blocksUploads: false };
}

/** Returns the account fields to change after a failed upload attempt. */
export function recordAccountFailure(
  account: ConnectedAccount,
  kind: DriveFailureKind,
  now: number = Date.now()
): Partial<ConnectedAccount> {
  const until = (ms: number) => new Date(now + ms).toISOString();
  switch (kind) {
    case 'storage_full':
      return { status: 'full', lastError: 'Google reported that this account is out of storage.' };
    case 'auth_expired':
      return { status: 'expired', lastError: 'Google authorization expired. Reconnect this account.' };
    case 'rate_limited':
      return {
        cooldownReason: 'rate_limited',
        cooldownUntil: until(RATE_LIMIT_COOLDOWN_MS),
        lastError: 'Google is rate limiting this account.',
      };
    case 'api_quota':
      return {
        cooldownReason: 'api_quota',
        cooldownUntil: until(API_QUOTA_COOLDOWN_MS),
        lastError: 'Google API quota exceeded for this account.',
      };
    default: {
      const failures = (account.consecutiveFailures ?? 0) + 1;
      return failures >= FAILURES_BEFORE_COOLDOWN
        ? {
            consecutiveFailures: failures,
            cooldownReason: 'failures',
            cooldownUntil: until(REPEATED_FAILURE_COOLDOWN_MS),
          }
        : { consecutiveFailures: failures };
    }
  }
}

export function recordAccountSuccess(): Partial<ConnectedAccount> {
  return {
    consecutiveFailures: 0,
    cooldownUntil: undefined,
    cooldownReason: undefined,
    lastError: undefined,
  };
}
