import React from 'react';
import {
  Cloud,
  FolderOpen,
  HardDrive,
  History,
  Home,
  Image as ImageIcon,
  Info,
  Moon,
  Settings,
  Sun,
  Upload,
  WifiOff,
  X,
} from 'lucide-react';
import { useCloudPool } from '@/context/CloudPoolContext';
import type { TabId } from '@/types';
import { useAccountAlerts } from '@/hooks/useAccountAlerts';

const NAV_ITEMS: Array<{ id: TabId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'photos', label: 'Photos', icon: ImageIcon },
  { id: 'files', label: 'Files', icon: FolderOpen },
  { id: 'uploads', label: 'Uploads', icon: Upload },
  { id: 'activity', label: 'Activity', icon: History },
  { id: 'accounts', label: 'Accounts', icon: HardDrive },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function Layout({ children }: { children: React.ReactNode }) {
  const {
    activeTab,
    setActiveTab,
    isOnline,
    isLiveMode,
    isLocalGoogleMode,
    queue,
    settings,
    updateSettings,
    toasts,
    dismissToast,
  } = useCloudPool();
  useAccountAlerts();

  const activeUploads = queue.filter(
    (q) => q.status === 'uploading' || q.status === 'queued' || q.status === 'retrying' || q.status === 'hashing'
  ).length;

  const isDark =
    settings.theme === 'dark' ||
    (settings.theme === 'system' &&
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);

  const toggleTheme = () => {
    updateSettings({ theme: isDark ? 'light' : 'dark' });
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100 md:flex">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:w-60 md:flex-col md:fixed md:inset-y-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="flex items-center gap-2.5 px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600 to-sky-500 text-white shadow-sm">
            <Cloud className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="font-semibold tracking-tight text-base leading-tight">CloudPool</div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              {isLiveMode ? 'Serverless Live' : isLocalGoogleMode ? 'Local-First' : 'Demo Mode'}
            </div>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                onClick={() => setActiveTab(id)}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium transition ${
                  active
                    ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800/70'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className="h-4 w-4" />
                  {label}
                </span>
                {id === 'uploads' && activeUploads > 0 && (
                  <span className="px-1.5 py-0.5 text-[11px] rounded-full bg-blue-600 text-white font-semibold">
                    {activeUploads}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-1">
          <button
            onClick={() => setActiveTab('about')}
            className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl text-sm transition ${
              activeTab === 'about'
                ? 'bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-white font-medium'
                : 'text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800/70'
            }`}
          >
            <Info className="h-4 w-4" />
            About & Limits
          </button>
          <button
            onClick={toggleTheme}
            className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-sm text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800/70 transition"
          >
            {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            {isDark ? 'Light Mode' : 'Dark Mode'}
          </button>
        </div>
      </aside>

      {/* Main content area */}
      <div className="flex-1 md:pl-60 flex flex-col min-h-screen">
        {/* Mobile Top Header */}
        <header className="sticky top-0 z-30 safe-top bg-white/90 dark:bg-slate-900/90 backdrop-blur border-b border-slate-200 dark:border-slate-800 md:hidden">
          <div className="flex items-center justify-between px-4 h-14">
            <button onClick={() => setActiveTab('home')} className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600 to-sky-500 text-white">
                <Cloud className="h-4 w-4" />
              </div>
              <span className="font-semibold tracking-tight">CloudPool</span>
            </button>
            <div className="flex items-center gap-2">
              {!isLiveMode && !isLocalGoogleMode && (
                <span className="px-2 py-0.5 text-[10px] font-medium rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                  Demo
                </span>
              )}
              <button
                onClick={() => setActiveTab('about')}
                aria-label="About and limitations"
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
              >
                <Info className="h-4 w-4" />
              </button>
              <button
                onClick={toggleTheme}
                aria-label="Toggle theme"
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
              >
                {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </header>

        {/* Offline Banner */}
        {!isOnline && (
          <div className="bg-amber-500 text-white text-xs font-medium px-4 py-2 flex items-center justify-center gap-2">
            <WifiOff className="h-3.5 w-3.5" />
            Offline — uploads are paused until internet returns.
          </div>
        )}

        {/* Toast Stack */}
        {toasts.length > 0 && (
          <div className="fixed top-16 md:top-4 right-3 left-3 md:left-auto md:w-96 z-50 space-y-2 pointer-events-none">
            {toasts.map((t) => (
              <div
                key={t.id}
                className={`pointer-events-auto flex items-start gap-2.5 rounded-xl px-3.5 py-2.5 text-xs font-medium shadow-lg border ${
                  t.kind === 'error'
                    ? 'bg-red-600 text-white border-red-700'
                    : t.kind === 'warning'
                    ? 'bg-amber-500 text-white border-amber-600'
                    : t.kind === 'success'
                    ? 'bg-emerald-600 text-white border-emerald-700'
                    : 'bg-slate-900 text-white border-slate-700 dark:bg-slate-800'
                }`}
              >
                <span className="flex-1 leading-relaxed">{t.text}</span>
                <button onClick={() => dismissToast(t.id)} aria-label="Dismiss" className="opacity-80 hover:opacity-100">
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Page Container */}
        <main className="flex-1 w-full max-w-4xl mx-auto px-4 pt-4 pb-24 md:py-6">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav className="fixed bottom-0 inset-x-0 z-30 md:hidden bg-white/95 dark:bg-slate-900/95 backdrop-blur border-t border-slate-200 dark:border-slate-800 safe-bottom">
        <div className="grid grid-cols-7 h-14">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                onClick={() => setActiveTab(id)}
                className={`relative flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition ${
                  active ? 'text-blue-600 dark:text-blue-400' : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <span className="relative">
                  <Icon className="h-5 w-5" />
                  {id === 'uploads' && activeUploads > 0 && (
                    <span className="absolute -top-1 -right-2 min-w-[16px] h-4 px-1 flex items-center justify-center rounded-full bg-blue-600 text-white text-[9px] font-bold">
                      {activeUploads}
                    </span>
                  )}
                </span>
                <span className="truncate max-w-[54px]">{label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
