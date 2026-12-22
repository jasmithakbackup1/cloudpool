import type { ConnectedAccount } from '@/types';

export const GB = 1024 ** 3;

export function makeAccount(overrides: Partial<ConnectedAccount> & { id: string }): ConnectedAccount {
  const totalBytes = overrides.totalBytes ?? 15 * GB;
  const usedBytes = overrides.usedBytes ?? 0;
  return {
    googleEmail: `${overrides.id}@example.com`,
    googleAccountId: `google-${overrides.id}`,
    displayName: `Account ${overrides.id}`,
    scopes: [],
    photosModeEnabled: false,
    status: 'connected',
    priorityOrder: 0,
    totalBytes,
    usedBytes,
    availableBytes: totalBytes - usedBytes,
    reservedBytes: 0,
    usageInDriveBytes: usedBytes,
    usageInTrashBytes: 0,
    lastSyncedAt: new Date(0).toISOString(),
    ...overrides,
  };
}
