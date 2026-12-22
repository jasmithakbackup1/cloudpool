import { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { useCloudPool } from '@/context/CloudPoolContext';
import { getAccountHealth } from '@/storage/accountHealth';
import { HealthBadge } from '@/components/HealthBadge';
import { formatBytes, formatPercent, formatRelativeTime } from '@/utils/format';
import { StorageBar } from '@/components/StorageBar';

export function AccountsPage() {
  const {
    accounts,
    isLiveMode,
    isLocalGoogleMode,
    connectGoogleAccount,
    disconnectAccount,
    reconnectAccount,
    refreshAccount,
    simulateAccountExpired,
    moveAccountPriority,
    settings,
  } = useCloudPool();
  const [includePhotosScope, setIncludePhotosScope] = useState(false);

  const sorted = [...accounts].sort((a, b) => a.priorityOrder - b.priorityOrder);
  const maxUsageRatio = settings.maxUsagePercent / 100;
  const nearLimitAccounts = accounts.filter(
    (account) => getAccountHealth(account, maxUsageRatio).state === 'near_full'
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight">Google Accounts</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Connect multiple Google accounts to expand your logical storage pool.
          </p>
        </div>
        <button
          onClick={() => refreshAccount()}
          className="flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 transition"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Sync All
        </button>
      </div>

      {nearLimitAccounts.length > 0 && (
        <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          <strong>Some accounts are nearing the {settings.maxUsagePercent}% usage limit.</strong> Gmail and other Google services share this quota, so CloudPool switches to the next account before it fills up.
          <ul className="mt-1 list-disc pl-5">
            {nearLimitAccounts.map((account) => (
              <li key={account.id}>{account.googleEmail} — {formatPercent(account.usedBytes, account.totalBytes)} used</li>
            ))}
          </ul>
        </div>
      )}

      {/* Add Google Account Card */}
      <section className="rounded-2xl border border-dashed border-blue-300 dark:border-blue-800 bg-blue-50/50 dark:bg-blue-950/20 p-4 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold">Add a Google Account</h2>
            <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
              Uses official OAuth 2.0 with least-privilege <code>drive.file</code> scope. No passwords stored.
            </p>
          </div>
        </div>
        {!isLocalGoogleMode && (
          <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={includePhotosScope}
              onChange={(e) => setIncludePhotosScope(e.target.checked)}
              className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
            />
            Also request optional <code>photoslibrary.appendonly</code> scope (upload-only to Google Photos)
          </label>
        )}
        {isLocalGoogleMode && (
          <p className="text-[11px] text-slate-600 dark:text-slate-400">
            Local-first mode uses short-lived browser OAuth tokens and stores them only in memory. Reconnect after reload or token expiry.
          </p>
        )}
        <button
          onClick={() => connectGoogleAccount(includePhotosScope)}
          className="w-full sm:w-auto flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold px-4 py-2.5 transition"
        >
          <Plus className="h-4 w-4" />
          Add Google Account
        </button>
      </section>

      {/* Connected Account Cards */}
      <div className="space-y-3">
        {sorted.map((acc, idx) => {
          const pct = formatPercent(acc.usedBytes, acc.totalBytes);
          const health = getAccountHealth(acc, maxUsageRatio);
          const isExpired = health.state === 'token_expired' || health.state === 'auth_required';

          return (
            <div
              key={acc.id}
              className={`rounded-2xl border bg-white dark:bg-slate-900 p-4 space-y-3 ${
                isExpired
                  ? 'border-red-300 dark:border-red-900'
                  : 'border-slate-200 dark:border-slate-800'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="font-semibold text-sm truncate">{acc.displayName}</h3>
                    <HealthBadge health={health} />
                    {acc.photosModeEnabled && (
                      <span className="rounded-full bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 px-2 py-0.5 text-[10px] font-medium">
                        Photos API
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {acc.googleEmail}
                  </p>
                </div>

                {/* Priority reorder controls */}
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={() => moveAccountPriority(acc.id, 'up')}
                    disabled={idx === 0}
                    title="Increase priority"
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    onClick={() => moveAccountPriority(acc.id, 'down')}
                    disabled={idx === sorted.length - 1}
                    title="Decrease priority"
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {isExpired && (
                <div className="rounded-xl bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
                  <span>Google account authentication expired.</span>
                  <button
                    onClick={() => reconnectAccount(acc.id)}
                    className="font-semibold underline shrink-0"
                  >
                    Reconnect
                  </button>
                </div>
              )}

              <div className="space-y-1.5">
                <StorageBar percent={pct} size="md" />
                <div className="grid grid-cols-3 gap-2 text-[11px] text-slate-600 dark:text-slate-400">
                  <div>Total: <strong className="text-slate-900 dark:text-slate-100">{formatBytes(acc.totalBytes)}</strong></div>
                  <div>Used: <strong className="text-slate-900 dark:text-slate-100">{formatBytes(acc.usedBytes)}</strong></div>
                  <div className="text-right">Free: <strong className="text-slate-900 dark:text-slate-100">{formatBytes(acc.availableBytes)}</strong></div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
                <span className="text-[11px] text-slate-400">
                  Synced {formatRelativeTime(acc.lastSyncedAt)} • Priority #{idx + 1}
                </span>
                <div className="flex items-center gap-1.5">
                  {!isLiveMode && !isLocalGoogleMode && !isExpired && (
                    <button
                      onClick={() => simulateAccountExpired(acc.id)}
                      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40"
                    >
                      <ShieldAlert className="h-3 w-3" />
                      Test Expire
                    </button>
                  )}
                  <button
                    onClick={() => refreshAccount(acc.id)}
                    className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <RefreshCw className="h-3 w-3" /> Refresh
                  </button>
                  <button
                    onClick={() => disconnectAccount(acc.id)}
                    className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                  >
                    <Trash2 className="h-3 w-3" /> Disconnect
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
