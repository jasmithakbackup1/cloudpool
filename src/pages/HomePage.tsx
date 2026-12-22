import { useRef } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CloudUpload,
  FolderOpen,
  HardDrive,
  History,
  Image as ImageIcon,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { useCloudPool } from '@/context/CloudPoolContext';
import { getPoolTotals } from '@/storage/allocator';
import { getAccountHealth } from '@/storage/accountHealth';
import { formatBytes, formatPercent } from '@/utils/format';
import { StorageBar } from '@/components/StorageBar';

const STRATEGY_LABEL: Record<string, string> = {
  fill_first: 'Fill First Account',
  largest_free: 'Largest Free Space',
  round_robin: 'Round Robin',
  smart: 'Smart Allocation',
};

export function HomePage() {
  const {
    accounts,
    files,
    settings,
    setActiveTab,
    enqueueFiles,
    enqueueSimulatedBatch,
    refreshAccount,
    isLiveMode,
    isLocalGoogleMode,
  } = useCloudPool();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const totals = getPoolTotals(accounts);
  const attention = accounts
    .map((account) => ({ account, health: getAccountHealth(account, settings.maxUsagePercent / 100) }))
    .filter(({ health }) => health.tone !== 'ok' && health.state !== 'near_full');
  const poolPercent = formatPercent(totals.usedBytes, totals.totalBytes);
  const photoCount = files.filter((f) => f.category === 'photo').length;
  const videoCount = files.filter((f) => f.category === 'video').length;
  const docCount = files.filter((f) => f.category === 'document' || f.category === 'archive' || f.category === 'other').length;

  return (
    <div className="space-y-5">
      {/* Hero Storage Pool Card */}
      <section className="rounded-2xl bg-gradient-to-br from-blue-600 via-blue-700 to-sky-600 text-white p-5 shadow-md">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-blue-100">
              Logical Storage Pool
            </p>
            <h1 className="text-3xl font-bold tracking-tight mt-1">
              {formatBytes(totals.totalBytes, 0)}
            </h1>
            <p className="text-xs text-blue-100 mt-0.5">
              Across {accounts.length} connected Google {accounts.length === 1 ? 'account' : 'accounts'}
            </p>
          </div>
          <button
            onClick={() => refreshAccount()}
            className="flex items-center gap-1.5 rounded-xl bg-white/15 hover:bg-white/25 px-3 py-1.5 text-xs font-medium transition"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Sync
          </button>
        </div>

        <div className="mt-4">
          <div className="w-full h-2.5 rounded-full bg-white/25 overflow-hidden">
            <div
              className="h-2.5 rounded-full bg-white transition-all duration-300"
              style={{ width: `${poolPercent}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-xs mt-2 text-blue-50">
            <span>Used: {formatBytes(totals.usedBytes)} ({poolPercent}%)</span>
            <span className="font-semibold">Available: {formatBytes(totals.availableBytes)}</span>
          </div>
        </div>

        <div className={`grid ${isLiveMode || isLocalGoogleMode ? 'grid-cols-1' : 'grid-cols-2'} gap-2.5 mt-4`}>
          <button
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center justify-center gap-2 rounded-xl bg-white text-blue-700 font-semibold text-sm py-2.5 px-3 hover:bg-blue-50 active:scale-[0.98] transition"
          >
            <CloudUpload className="h-4 w-4" />
            Upload Files
          </button>
          {!isLiveMode && !isLocalGoogleMode && (
            <button
              onClick={enqueueSimulatedBatch}
              className="flex items-center justify-center gap-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white font-medium text-sm py-2.5 px-3 active:scale-[0.98] transition"
            >
              <Sparkles className="h-4 w-4" />
              Test Failover
            </button>
          )}
        </div>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) {
              enqueueFiles(e.target.files);
              setActiveTab('uploads');
              e.target.value = '';
            }
          }}
        />
      </section>

      {/* Account health alerts */}
      {attention.length > 0 && (
        <div role="alert" className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3.5 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
            <div>
              <span className="font-semibold">
                {attention.length} {attention.length === 1 ? 'account needs' : 'accounts need'} attention.
              </span>{' '}
              Uploads continue automatically using healthy accounts.
              <ul className="mt-1 list-disc pl-4">
                {attention.map(({ account, health }) => (
                  <li key={account.id}>{account.displayName}: {health.label}</li>
                ))}
              </ul>
            </div>
          </div>
          <button
            onClick={() => setActiveTab('accounts')}
            className="shrink-0 text-xs font-semibold text-amber-800 dark:text-amber-300 underline"
          >
            Fix
          </button>
        </div>
      )}

      {/* Quick actions */}
      <section className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        {[
          { label: 'Browse Files', icon: FolderOpen, tab: 'files' as const },
          { label: 'Manage Accounts', icon: HardDrive, tab: 'accounts' as const },
          { label: 'Uploads', icon: CloudUpload, tab: 'uploads' as const },
          { label: 'Activity', icon: History, tab: 'activity' as const },
        ].map(({ label, icon: Icon, tab }) => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2.5 text-xs font-medium hover:border-blue-300 dark:hover:border-blue-700 transition"
          >
            <Icon className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            {label}
          </button>
        ))}
      </section>

      {/* Quick Category Summary */}
      <section className="grid grid-cols-3 gap-2.5">
        <button
          onClick={() => setActiveTab('photos')}
          className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5 text-left hover:border-blue-300 dark:hover:border-blue-700 transition"
        >
          <ImageIcon className="h-4 w-4 text-blue-600 dark:text-blue-400" />
          <div className="text-lg font-bold mt-2">{photoCount}</div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Photos</div>
        </button>
        <button
          onClick={() => setActiveTab('files')}
          className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5 text-left hover:border-blue-300 dark:hover:border-blue-700 transition"
        >
          <CloudUpload className="h-4 w-4 text-sky-600 dark:text-sky-400" />
          <div className="text-lg font-bold mt-2">{videoCount}</div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Videos</div>
        </button>
        <button
          onClick={() => setActiveTab('files')}
          className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5 text-left hover:border-blue-300 dark:hover:border-blue-700 transition"
        >
          <HardDrive className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
          <div className="text-lg font-bold mt-2">{docCount}</div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Files</div>
        </button>
      </section>

      {/* Connected Account Usage */}
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h2 className="font-semibold text-sm">Connected Accounts</h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Strategy: <span className="font-medium text-slate-700 dark:text-slate-300">{STRATEGY_LABEL[settings.storageStrategy]}</span>
            </p>
          </div>
          <button
            onClick={() => setActiveTab('accounts')}
            className="flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
          >
            Manage <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="space-y-3.5">
          {[...accounts]
            .sort((a, b) => a.priorityOrder - b.priorityOrder)
            .map((acc) => {
              const pct = formatPercent(acc.usedBytes, acc.totalBytes);
              const health = getAccountHealth(acc, settings.maxUsagePercent / 100);
              return (
                <div key={acc.id} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0 flex items-center gap-2">
                      <span
                        title={health.label}
                        className={`h-2 w-2 rounded-full shrink-0 ${
                          health.tone === 'error'
                            ? 'bg-red-500'
                            : health.tone === 'warn'
                            ? 'bg-amber-500'
                            : 'bg-emerald-500'
                        }`}
                      />
                      <span className="font-medium truncate">{acc.displayName}</span>
                      <span className="text-slate-400 truncate hidden sm:inline">{acc.googleEmail}</span>
                    </div>
                    <span className="shrink-0 text-slate-600 dark:text-slate-300 font-medium">
                      {pct}% · {formatBytes(acc.usedBytes)} / {formatBytes(acc.totalBytes)}
                    </span>
                  </div>
                  <StorageBar percent={pct} size="md" />
                </div>
              );
            })}
        </div>
      </section>

      {/* Honest Disclaimer */}
      <p className="text-[11px] text-center text-slate-500 dark:text-slate-400 px-2">
        Pooled storage is a logical aggregation across separate Google accounts. Each account keeps its own Google quota.
      </p>
    </div>
  );
}
