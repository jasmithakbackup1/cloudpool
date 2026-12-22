import { lazy, Suspense, useState } from 'react';
import type { FormEvent } from 'react';
import { CloudPoolProvider, useCloudPool } from '@/context/CloudPoolContext';
import { Layout } from '@/components/Layout';

const HomePage = lazy(() => import('@/pages/HomePage').then((module) => ({ default: module.HomePage })));
const PhotosPage = lazy(() => import('@/pages/PhotosPage').then((module) => ({ default: module.PhotosPage })));
const FilesPage = lazy(() => import('@/pages/FilesPage').then((module) => ({ default: module.FilesPage })));
const AccountsPage = lazy(() => import('@/pages/AccountsPage').then((module) => ({ default: module.AccountsPage })));
const UploadsPage = lazy(() => import('@/pages/UploadsPage').then((module) => ({ default: module.UploadsPage })));
const SettingsPage = lazy(() => import('@/pages/SettingsPage').then((module) => ({ default: module.SettingsPage })));
const AboutPage = lazy(() => import('@/pages/AboutPage').then((module) => ({ default: module.AboutPage })));
const ActivityPage = lazy(() => import('@/pages/ActivityPage').then((module) => ({ default: module.ActivityPage })));

function AppRouter() {
  const { activeTab } = useCloudPool();

  switch (activeTab) {
    case 'home':
      return <HomePage />;
    case 'photos':
      return <PhotosPage />;
    case 'files':
      return <FilesPage />;
    case 'accounts':
      return <AccountsPage />;
    case 'uploads':
      return <UploadsPage />;
    case 'activity':
      return <ActivityPage />;
    case 'settings':
      return <SettingsPage />;
    case 'about':
      return <AboutPage />;
    default:
      return <HomePage />;
  }
}

export function App() {
  return (
    <CloudPoolProvider>
      <AuthGate />
    </CloudPoolProvider>
  );
}

function AuthGate() {
  const { isLiveMode, authReady, userEmail, requestMagicLink } = useCloudPool();
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);

  if (isLiveMode && !authReady) {
    return <div className="min-h-screen grid place-items-center text-sm text-slate-500">Checking your session…</div>;
  }
  if (isLiveMode && !userEmail) {
    const submit = async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      setSending(true);
      setError('');
      try {
        await requestMagicLink(email.trim());
        setSentTo(email.trim());
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : 'Could not send sign-in link.');
      } finally {
        setSending(false);
      }
    };
    return (
      <main className="min-h-screen bg-slate-50 dark:bg-slate-950 grid place-items-center p-4">
        <form onSubmit={submit} className="w-full max-w-sm rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <div>
            <h1 className="text-xl font-bold">Sign in to CloudPool</h1>
            <p className="mt-1 text-sm text-slate-500">Live Mode requires an authenticated CloudPool account.</p>
          </div>
          {sentTo ? (
            <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
              Sign-in link sent to {sentTo}. Open it on this device to continue.
            </p>
          ) : (
            <>
              <label className="block space-y-1 text-sm font-medium">
                Email address
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent px-3 py-2"
                />
              </label>
              {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
              <button disabled={sending} className="w-full rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60">
                {sending ? 'Sending…' : 'Email me a sign-in link'}
              </button>
            </>
          )}
        </form>
      </main>
    );
  }
  return (
    <Layout>
      <Suspense fallback={<div className="py-16 text-center text-sm text-slate-500">Loading page…</div>}>
        <AppRouter />
      </Suspense>
    </Layout>
  );
}

export default App;
