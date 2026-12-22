import { AlertCircle, CheckCircle2, Lock, ServerOff } from 'lucide-react';

export function AboutPage() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold tracking-tight">About &amp; Limitations</h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          Transparent documentation of CloudPool&apos;s serverless design and Google API boundaries.
        </p>
      </div>

      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
          <ServerOff className="h-4 w-4 text-blue-600" />
          100% Serverless Architecture
        </h2>
        <p>
          CloudPool eliminates Docker, VPS servers, and always-running backends. Live mode uses:
        </p>
        <ul className="list-disc pl-5 space-y-1">
          <li><strong>Static hosting</strong> — React PWA on Cloudflare Pages or any static host.</li>
          <li><strong>Supabase</strong> — Postgres metadata with Row Level Security, authentication, and stateless Edge Functions for OAuth and account operations; encrypted refresh tokens remain server-side.</li>
          <li><strong>Local-first mode</strong> — Google OAuth runs in the browser; metadata and upload checkpoints stay in this browser&apos;s IndexedDB. Access tokens stay in memory and require reconnecting after reload or expiry.</li>
          <li><strong>Direct Browser → Google Drive</strong> — file chunks upload directly to Google&apos;s resumable session URI, never touching Supabase memory.</li>
        </ul>
      </section>

      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 text-amber-500" />
          Important Google Quota &amp; API Limitations
        </h2>
        <ul className="space-y-2">
          <li className="flex items-start gap-2">
            <span className="font-bold text-slate-900 dark:text-slate-100">•</span>
            <span><strong>Logical pooling only:</strong> CloudPool does not merge Google quotas at Google&apos;s level. Each Google account retains its own independent 15 GB (or paid) limit.</span>
          </li>
          <li className="flex items-start gap-2">
            <span className="font-bold text-slate-900 dark:text-slate-100">•</span>
            <span><strong>Google Photos API (post–March 2025):</strong> Broad scopes like <code>photoslibrary.readonly</code> were retired by Google. Official APIs only allow <code>photoslibrary.appendonly</code> (uploading new items) and the Google Photos Picker API for reading user-selected items. Drive Photo Mode is recommended for full backup &amp; browsing.</span>
          </li>
          <li className="flex items-start gap-2">
            <span className="font-bold text-slate-900 dark:text-slate-100">•</span>
            <span><strong>Browser-open uploads:</strong> Without a persistent background server, uploads run while the browser tab remains open. If your connection drops temporarily, resumable chunking retries automatically.</span>
          </li>
          <li className="flex items-start gap-2">
            <span className="font-bold text-slate-900 dark:text-slate-100">•</span>
            <span><strong>No bypasses:</strong> CloudPool strictly uses official Google APIs and respects rate limits, OAuth consent, and quota enforcement.</span>
          </li>
        </ul>
      </section>

      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
          <Lock className="h-4 w-4 text-emerald-600" />
          Security &amp; Privacy Design
        </h2>
        <ul className="space-y-1.5">
          <li className="flex items-start gap-2">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0 mt-0.5" />
            Google passwords are never collected or stored.
          </li>
          <li className="flex items-start gap-2">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0 mt-0.5" />
            OAuth 2.0 + PKCE (`S256`) + one-time CSRF state nonce stored server-side.
          </li>
          <li className="flex items-start gap-2">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0 mt-0.5" />
            Refresh tokens are AES-256-GCM encrypted in a service-role-only Supabase table — never sent to browser JavaScript or localStorage.
          </li>
          <li className="flex items-start gap-2">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0 mt-0.5" />
            Supabase Row Level Security isolates every user&apos;s metadata strictly to <code>auth.uid() = user_id</code>.
          </li>
          <li className="flex items-start gap-2">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0 mt-0.5" />
            Optional AES-256-GCM client-side encryption protects file content; the passphrase is never saved and cannot be recovered.
          </li>
          <li className="flex items-start gap-2">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0 mt-0.5" />
            Removing an item from CloudPool&apos;s catalog does not delete the file from Google Drive.
          </li>
        </ul>
      </section>
    </div>
  );
}
