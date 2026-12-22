import { Info, LogOut, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { useCloudPool } from '@/context/CloudPoolContext';
import type { StorageStrategy } from '@/types';
import { MB } from '@/utils/format';

const STRATEGIES: Array<{ id: StorageStrategy; title: string; desc: string }> = [
  {
    id: 'fill_first',
    title: 'Fill First Account (Default)',
    desc: 'Fills Account 1 first. Automatically skips to the next account when space is insufficient.',
  },
  {
    id: 'largest_free',
    title: 'Largest Free Space',
    desc: 'Always picks the connected Google account with the highest available storage.',
  },
  {
    id: 'round_robin',
    title: 'Round Robin',
    desc: 'Distributes uploads evenly by cycling through healthy accounts in order.',
  },
  {
    id: 'smart',
    title: 'Smart Allocation',
    desc: 'Routes large videos (≥250 MB) to the roomiest account and small photos to nearly-full accounts.',
  },
];

export function SettingsPage() {
  const {
    settings,
    updateSettings,
    setEncryptionPassphrase,
    hasEncryptionPassphrase,
    setActiveTab,
    isLiveMode,
    isLocalGoogleMode,
    userEmail,
    signOut,
  } = useCloudPool();
  const [passphraseInput, setPassphraseInput] = useState('');

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold tracking-tight">Settings</h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          Configure storage routing strategy, folder structure, and appearance.
        </p>
      </div>

      {/* Storage Strategy */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5">
        <h2 className="text-sm font-semibold">Storage Strategy</h2>
        <div className="space-y-2">
          {STRATEGIES.map((s) => {
            const active = settings.storageStrategy === s.id;
            return (
              <label
                key={s.id}
                className={`flex items-start gap-3 rounded-xl border p-3 cursor-pointer transition ${
                  active
                    ? 'border-blue-600 bg-blue-50/70 dark:border-blue-500 dark:bg-blue-950/40'
                    : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                }`}
              >
                <input
                  type="radio"
                  name="strategy"
                  checked={active}
                  onChange={() => updateSettings({ storageStrategy: s.id })}
                  className="mt-1 text-blue-600 focus:ring-blue-500"
                />
                <div>
                  <div className="text-xs font-semibold">{s.title}</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{s.desc}</div>
                </div>
              </label>
            );
          })}
        </div>
      </section>

      {/* Organization & Safety Buffer */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3.5">
        <h2 className="text-sm font-semibold">Folder Organization</h2>
        <label className="flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-medium">Organize by type &amp; date</div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              Creates <code>{settings.rootFolderName}/Photos/YYYY/MM/</code> inside each Drive account.
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.organizeFolders}
            onChange={(e) => updateSettings({ organizeFolders: e.target.checked })}
            className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
          />
        </label>

        <div className="space-y-1">
          <label className="text-xs font-medium block">Safety Reserve Buffer</label>
          <select
            value={settings.reserveBufferBytes}
            onChange={(e) => updateSettings({ reserveBufferBytes: Number(e.target.value) })}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-blue-500/40"
          >
            <option value={0}>0 MB (not recommended)</option>
            <option value={200 * MB}>200 MB</option>
            <option value={500 * MB}>500 MB (recommended)</option>
            <option value={750 * MB}>750 MB</option>
            <option value={1024 * MB}>1 GB</option>
          </select>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Keeps shared Google storage available for Gmail and other Google services.
          </p>
        </div>

        <div className="space-y-1">
          <label className="text-xs font-medium block">Never fill an account past</label>
          <select
            value={settings.maxUsagePercent}
            onChange={(e) => updateSettings({ maxUsagePercent: Number(e.target.value) })}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-blue-500/40"
          >
            {[80, 90, 95, 98].map((percent) => (
              <option key={percent} value={percent}>
                {percent}%{percent === 98 ? ' (default)' : ''}
              </option>
            ))}
          </select>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            CloudPool moves to the next account before this limit, including the size of the incoming file. Gmail stops receiving mail at 100%.
          </p>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2">
        <h2 className="text-sm font-semibold">Storage Saver</h2>
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            checked={settings.storageSaver}
            onChange={(event) => updateSettings({ storageSaver: event.target.checked })}
            className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
          />
          <span>
            <span className="block text-xs font-medium">Compress large photos before upload</span>
            <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Converts supported images over 4 MB to WebP (up to 2560 px, quality 82%). Originals are unchanged; videos and unsupported images are skipped.
            </span>
          </span>
        </label>
      </section>

      {/* Optional client-side encryption */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
        <h2 className="text-sm font-semibold flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-emerald-600" />
          Client-side encryption
        </h2>
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            checked={settings.encryptUploads}
            onChange={(e) => updateSettings({ encryptUploads: e.target.checked })}
            disabled={!isLiveMode && !isLocalGoogleMode}
            className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
          />
          <span>
            <span className="block text-xs font-medium">Encrypt new uploads before they leave this device</span>
            <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Uses AES-256-GCM with a per-file salt. CloudPool never stores the passphrase. Losing it means the file cannot be recovered.
            </span>
          </span>
        </label>
        {settings.encryptUploads && (
          <div className="space-y-1">
            <label htmlFor="encryption-passphrase" className="text-xs font-medium block">
              Session passphrase (12+ characters)
            </label>
            <input
              id="encryption-passphrase"
              type="password"
              autoComplete="new-password"
              value={passphraseInput}
              onChange={(event) => {
                setPassphraseInput(event.target.value);
                setEncryptionPassphrase(event.target.value);
              }}
              minLength={12}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-blue-500/40"
              placeholder={hasEncryptionPassphrase ? 'Passphrase is held in memory' : 'Enter a strong passphrase'}
            />
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {hasEncryptionPassphrase
                ? 'A passphrase is currently held in memory only. Re-enter it after a page reload to resume or decrypt.'
                : 'The passphrase is never saved to browser storage. Save it somewhere safe; it cannot be reset.'}
            </p>
            {passphraseInput.length > 0 && passphraseInput.length < 12 && (
              <p className="text-[11px] text-red-600">Use at least 12 characters.</p>
            )}
            {!isLiveMode && !isLocalGoogleMode && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Connect a real Google account before enabling encrypted uploads.
              </p>
            )}
          </div>
        )}
      </section>

      {isLocalGoogleMode && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 p-3 text-[11px] text-amber-900 dark:text-amber-200">
          Local-first mode stores file/account metadata and resumable sessions in this browser only. Google access tokens stay in memory and must be refreshed by reconnecting after they expire. Configure <code>VITE_GOOGLE_CLIENT_ID</code> as a public OAuth web client ID.
        </div>
      )}

      {/* Appearance */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5">
        <h2 className="text-sm font-semibold">Appearance</h2>
        <div className="grid grid-cols-3 gap-2">
          {(['system', 'light', 'dark'] as const).map((mode) => (
            <button
              key={mode}
              onClick={() => updateSettings({ theme: mode })}
              className={`rounded-xl py-2 text-xs font-medium capitalize border transition ${
                settings.theme === mode
                  ? 'border-blue-600 bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-500'
                  : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {mode}
            </button>
          ))}
        </div>
      </section>

      {/* About & Account */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
        <button
          onClick={() => setActiveTab('about')}
          className="w-full flex items-center justify-between px-4 py-3 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800/50 transition"
        >
          <span className="flex items-center gap-2">
            <Info className="h-4 w-4 text-slate-500" />
            About CloudPool &amp; API Limitations
          </span>
          <span className="text-slate-400">→</span>
        </button>

        {isLiveMode && userEmail && (
          <button
            onClick={signOut}
            className="w-full flex items-center justify-between px-4 py-3 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition"
          >
            <span className="flex items-center gap-2">
              <LogOut className="h-4 w-4" />
              Sign out ({userEmail})
            </span>
          </button>
        )}
        {isLocalGoogleMode && (
          <button
            onClick={signOut}
            className="w-full flex items-center justify-between px-4 py-3 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition"
          >
            <span className="flex items-center gap-2">
              <LogOut className="h-4 w-4" />
              Clear in-memory Google access tokens
            </span>
          </button>
        )}
      </section>
    </div>
  );
}
