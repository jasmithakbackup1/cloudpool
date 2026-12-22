import { useEffect, useRef } from 'react';
import { useCloudPool } from '@/context/CloudPoolContext';
import { getAccountHealth } from '@/storage/accountHealth';

/** Shows one toast whenever an account newly becomes nearly full, full, expired or rate limited. */
export function useAccountAlerts(): void {
  const { accounts, settings, pushToast } = useCloudPool();
  const lastStateRef = useRef(new Map<string, string>());

  useEffect(() => {
    const seen = lastStateRef.current;
    const maxUsageRatio = settings.maxUsagePercent / 100;
    for (const account of accounts) {
      const health = getAccountHealth(account, maxUsageRatio);
      if (seen.get(account.id) === health.state) continue;
      seen.set(account.id, health.state);
      if (health.tone === 'ok') continue;
      pushToast(`${account.displayName}: ${health.label}.`, health.tone === 'error' ? 'error' : 'warning');
    }
  }, [accounts, settings.maxUsagePercent, pushToast]);
}
