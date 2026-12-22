import { useMemo } from 'react';
import { AlertCircle, CheckCircle2, Copy, XCircle } from 'lucide-react';
import { useCloudPool } from '@/context/CloudPoolContext';
import { formatBytes, formatRelativeTime } from '@/utils/format';

interface ActivityEntry {
  id: string;
  kind: 'uploaded' | 'duplicate' | 'failed' | 'cancelled';
  title: string;
  detail: string;
  at: string;
}

const MAX_ENTRIES = 100;

const ICONS = {
  uploaded: <CheckCircle2 className="h-4 w-4 text-emerald-600" />,
  duplicate: <Copy className="h-4 w-4 text-purple-600" />,
  failed: <AlertCircle className="h-4 w-4 text-red-600" />,
  cancelled: <XCircle className="h-4 w-4 text-slate-400" />,
} as const;

export function ActivityPage() {
  const { files, queue } = useCloudPool();

  // History is derived from the catalog and the upload queue, so nothing extra is stored.
  const entries = useMemo(() => {
    const fromFiles: ActivityEntry[] = files
      .filter((file) => file.uploadStatus === 'completed')
      .map((file) => ({
        id: `file-${file.id}`,
        kind: 'uploaded',
        title: file.filename,
        detail: `${formatBytes(file.fileSize)} → ${file.accountEmail}`,
        at: file.createdAt,
      }));
    const fromQueue: ActivityEntry[] = queue
      .filter((item) => item.status === 'failed' || item.status === 'duplicate' || item.status === 'cancelled')
      .map((item) => ({
        id: `queue-${item.id}`,
        kind: item.status as 'failed' | 'duplicate' | 'cancelled',
        title: item.filename,
        detail:
          item.status === 'failed'
            ? item.error || 'Upload failed'
            : item.status === 'duplicate'
            ? item.notice || 'Already backed up'
            : 'Cancelled',
        at: item.createdAt,
      }));
    return [...fromFiles, ...fromQueue]
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
      .slice(0, MAX_ENTRIES);
  }, [files, queue]);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold tracking-tight">Activity</h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          Recent uploads and which Google account received each file.
        </p>
      </div>

      {entries.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center text-sm text-slate-500">
          No activity yet. Upload a file to see it here.
        </p>
      ) : (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          {entries.map((entry) => (
            <li key={entry.id} className="flex items-start gap-3 p-3.5">
              <span className="mt-0.5 shrink-0">{ICONS[entry.kind]}</span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{entry.title}</p>
                <p className="truncate text-xs text-slate-500 dark:text-slate-400">{entry.detail}</p>
              </div>
              <time dateTime={entry.at} className="shrink-0 text-[11px] text-slate-400">
                {formatRelativeTime(entry.at)}
              </time>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
