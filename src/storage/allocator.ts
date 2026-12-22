import type { AllocationResult, ConnectedAccount, StorageStrategy } from '@/types';
import { getAccountHealth, isInCooldown } from '@/storage/accountHealth';
import { formatBytes } from '@/utils/format';

export interface SelectAccountOptions {
  accounts: ConnectedAccount[];
  strategy: StorageStrategy;
  /** Free space (bytes) that must remain after the upload, for Gmail and other Google services. */
  reserveBufferBytes?: number;
  /** Accounts are never filled past this ratio (0–1), counting the incoming file. */
  maxUsageRatio?: number;
  roundRobinIndex?: number;
  /** Accounts already tried for this file (e.g. they just failed). */
  excludeAccountIds?: string[];
  requirePhotosScope?: boolean;
  now?: number;
}

const DEFAULT_RESERVE_BYTES = 500 * 1024 * 1024;
const DEFAULT_MAX_USAGE_RATIO = 0.98;
const LARGE_FILE_BYTES = 250 * 1024 * 1024;

const freeBytes = (account: ConnectedAccount) => account.availableBytes - account.reservedBytes;

/**
 * Pure, deterministic account selection. It never switches on a fixed percentage alone:
 * an account is eligible only if it is healthy, not cooling down after failures or rate
 * limits, and can hold `fileSize` while keeping the reserve buffer and usage limit intact.
 * Among eligible accounts the user's strategy (and priority order) decides.
 */
export function selectBestStorageAccount(fileSize: number, options: SelectAccountOptions): AllocationResult {
  const {
    accounts,
    strategy,
    reserveBufferBytes = DEFAULT_RESERVE_BYTES,
    maxUsageRatio = DEFAULT_MAX_USAGE_RATIO,
    roundRobinIndex = 0,
    excludeAccountIds = [],
    requirePhotosScope = false,
    now = Date.now(),
  } = options;

  const excluded = new Set(excludeAccountIds);
  const skippedAccounts: AllocationResult['skippedAccounts'] = [];
  const eligible: ConnectedAccount[] = [];

  const ordered = [...accounts].sort((a, b) => a.priorityOrder - b.priorityOrder);
  for (const account of ordered) {
    const skip = (reason: string) => skippedAccounts.push({ account, reason });
    const health = getAccountHealth(account, maxUsageRatio, now);

    if (excluded.has(account.id)) {
      skip('Already attempted for this file');
    } else if (health.state === 'token_expired' || health.state === 'auth_required') {
      skip('Authentication required — reconnect this account');
    } else if (requirePhotosScope && !account.photosModeEnabled) {
      skip('Google Photos upload scope not granted');
    } else if (isInCooldown(account, now)) {
      skip(`${health.label} — retrying after ${new Date(account.cooldownUntil as string).toLocaleTimeString()}`);
    } else if (health.state === 'error') {
      skip('Temporary API error');
    } else if (health.state === 'storage_full') {
      skip('Storage is full or past the configured usage limit');
    } else {
      const usableFree = Math.max(0, freeBytes(account) - reserveBufferBytes);
      const projectedUsage =
        account.totalBytes > 0 ? (account.usedBytes + account.reservedBytes + fileSize) / account.totalBytes : 0;
      if (usableFree < fileSize) {
        skip(`Only ${formatBytes(Math.max(0, freeBytes(account)))} free (needs ${formatBytes(fileSize)} plus reserve)`);
      } else if (projectedUsage > maxUsageRatio) {
        skip(`Would exceed the ${Math.round(maxUsageRatio * 100)}% usage limit`);
      } else {
        eligible.push(account);
      }
    }
  }

  if (eligible.length === 0) {
    const reason =
      accounts.length === 0
        ? 'No Google accounts are connected.'
        : `No account can accept ${formatBytes(fileSize)} right now.`;
    return { account: null, reason, skippedAccounts };
  }

  let chosen: ConnectedAccount;
  let why: string;
  switch (strategy) {
    case 'largest_free':
      chosen = [...eligible].sort((a, b) => freeBytes(b) - freeBytes(a))[0];
      why = 'most free space';
      break;
    case 'round_robin':
      chosen = eligible[Math.abs(roundRobinIndex) % eligible.length];
      why = 'next in round-robin rotation';
      break;
    case 'smart':
      // Big files go where there is most room; small files top up fuller accounts first.
      chosen =
        fileSize >= LARGE_FILE_BYTES
          ? [...eligible].sort((a, b) => freeBytes(b) - freeBytes(a))[0]
          : [...eligible].sort((a, b) => freeBytes(a) - freeBytes(b))[0];
      why = fileSize >= LARGE_FILE_BYTES ? 'large file → roomiest account' : 'small file → best fit';
      break;
    default:
      chosen = eligible[0];
      why = 'highest priority account with enough space';
  }

  let notice: string | undefined;
  const skippedForSpace = skippedAccounts.filter((s) => s.reason.startsWith('Only '));
  if (skippedForSpace.length > 0 && strategy === 'fill_first') {
    notice = `${skippedForSpace[0].account.displayName} does not have enough space. Uploading to ${chosen.displayName}...`;
  } else if (skippedAccounts[0]?.account.status === 'expired') {
    notice = `${skippedAccounts[0].account.displayName} authentication expired. Continuing with ${chosen.displayName}...`;
  }

  return {
    account: chosen,
    reason: `${chosen.displayName}: ${why} (${formatBytes(Math.max(0, freeBytes(chosen)))} free)`,
    skippedAccounts,
    notice,
  };
}

export function getPoolTotals(accounts: ConnectedAccount[]) {
  const totalBytes = accounts.reduce((sum, a) => sum + a.totalBytes, 0);
  const usedBytes = accounts.reduce((sum, a) => sum + a.usedBytes, 0);
  const availableBytes = accounts.reduce((sum, a) => sum + Math.max(0, a.availableBytes), 0);
  const activeCount = accounts.filter((a) => a.status === 'connected' || a.status === 'full').length;
  const expiredCount = accounts.filter((a) => a.status === 'expired' || a.status === 'revoked').length;
  return { totalBytes, usedBytes, availableBytes, activeCount, expiredCount };
}
