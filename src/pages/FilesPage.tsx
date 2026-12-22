import { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  File,
  FileText,
  Film,
  Folder,
  Image as ImageIcon,
  Download,
  Eye,
  LockKeyhole,
  Search,
  Trash2,
  X,
  RefreshCw,
} from 'lucide-react';
import { useCloudPool } from '@/context/CloudPoolContext';
import type { FileCategory } from '@/types';
import { formatBytes, formatRelativeTime } from '@/utils/format';
import { isSafePreviewType } from '@/utils/previewTypes';

const CATEGORIES: Array<{ id: FileCategory | 'all'; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'photo', label: 'Photos' },
  { id: 'video', label: 'Videos' },
  { id: 'document', label: 'Docs' },
  { id: 'archive', label: 'Archives' },
];

function CategoryIcon({ category }: { category: FileCategory }) {
  switch (category) {
    case 'photo':
      return <ImageIcon className="h-4 w-4 text-blue-600 dark:text-blue-400" />;
    case 'video':
      return <Film className="h-4 w-4 text-sky-600 dark:text-sky-400" />;
    case 'document':
      return <FileText className="h-4 w-4 text-amber-600 dark:text-amber-400" />;
    case 'archive':
      return <Archive className="h-4 w-4 text-purple-600 dark:text-purple-400" />;
    default:
      return <File className="h-4 w-4 text-slate-500" />;
  }
}

export function FilesPage() {
  const {
    files,
    accounts,
    deleteFileMetadata,
    downloadFile,
    getFileBlob,
    pushToast,
    isLiveMode,
    isLocalGoogleMode,
    scanCloudPoolFolder,
  } = useCloudPool();
  const supportsDriveActions = isLiveMode || isLocalGoogleMode;
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<FileCategory | 'all'>('all');
  const [accountFilter, setAccountFilter] = useState<string>('all');
  const [deleteTarget, setDeleteTarget] = useState<(typeof files)[number] | null>(null);
  const [scanning, setScanning] = useState(false);
  const [preview, setPreview] = useState<{ fileId: string; filename: string; mimeType: string; url: string } | null>(null);

  const scanDrive = async () => {
    setScanning(true);
    try {
      await scanCloudPoolFolder();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Drive scan failed.', 'error');
    } finally {
      setScanning(false);
    }
  };

  const exportIndex = () => {
    const backup = {
      format: 'cloudpool-index',
      version: 1,
      exportedAt: new Date().toISOString(),
      accounts: accounts.map(({ id, googleEmail, googleAccountId, displayName }) => ({
        id,
        googleEmail,
        googleAccountId,
        displayName,
      })),
      files: files.map((file) => ({
        id: file.id,
        filename: file.filename,
        virtualPath: file.virtualPath,
        fileSize: file.fileSize,
        mimeType: file.mimeType,
        category: file.category,
        sha256: file.sha256,
        accountId: file.accountId,
        accountEmail: file.accountEmail,
        googleFileId: file.googleFileId,
        storageTarget: file.storageTarget,
        encrypted: file.encrypted,
        createdAt: file.createdAt,
      })),
    };

    const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `cloudpool-index-${new Date().toISOString().slice(0, 10)}.json`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  useEffect(() => {
    return () => {
      if (preview?.url) URL.revokeObjectURL(preview.url);
    };
  }, [preview?.url]);

  const openPreview = async (file: (typeof files)[number]) => {
    try {
      const downloaded = await getFileBlob(file.id);
      // Blob URLs share this app's origin, so never let the browser render attacker-controlled
      // types such as HTML or SVG as documents: only pass through inert preview types.
      const type = isSafePreviewType(file.mimeType) ? file.mimeType : 'application/octet-stream';
      const blob = new Blob([downloaded], { type });
      setPreview({
        fileId: file.id,
        filename: file.filename,
        mimeType: type,
        url: URL.createObjectURL(blob),
      });
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not preview this file.', 'error');
    }
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return files.filter((f) => {
      if (category !== 'all' && f.category !== category) return false;
      if (accountFilter !== 'all' && f.accountId !== accountFilter) return false;
      if (!q) return true;
      return (
        f.filename.toLowerCase().includes(q) ||
        f.mimeType.toLowerCase().includes(q) ||
        f.accountEmail.toLowerCase().includes(q) ||
        f.virtualPath.toLowerCase().includes(q) ||
        f.createdAt.toLowerCase().includes(q)
      );
    });
  }, [files, query, category, accountFilter]);

  const folderCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const f of files) {
      map.set(f.virtualPath, (map.get(f.virtualPath) || 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [files]);

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
        <h1 className="text-xl font-bold tracking-tight">My Files</h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          Unified virtual file browser across all connected Google accounts.
        </p>
        </div>
        <div className="flex shrink-0 gap-2">
          {supportsDriveActions && (
            <button
              onClick={scanDrive}
              disabled={scanning}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${scanning ? 'animate-spin' : ''}`} />
              {scanning ? 'Scanning…' : 'Scan CloudPool Folder'}
            </button>
          )}
          <button
            onClick={exportIndex}
            className="rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            Export Index
          </button>
        </div>
      </div>

      {/* Unified Search */}
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search filename, MIME type, account, date..."
            className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 pl-9 pr-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-blue-500/40"
          />
        </div>
        <select
          value={accountFilter}
          onChange={(e) => setAccountFilter(e.target.value)}
          aria-label="Filter by Google account"
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2.5 text-xs font-medium outline-none focus:ring-2 focus:ring-blue-500/40"
        >
          <option value="all">All accounts</option>
          {accounts.map((acc) => (
            <option key={acc.id} value={acc.id}>
              {acc.googleEmail}
            </option>
          ))}
        </select>
      </div>

      {/* Category Filter Pills */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {CATEGORIES.map((c) => (
          <button
            key={c.id}
            onClick={() => setCategory(c.id)}
            className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
              category === c.id
                ? 'bg-blue-600 text-white'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            {c.label}
          </button>
        ))}
      </div>

      {/* Virtual Folders Summary */}
      {folderCounts.length > 0 && !query && category === 'all' && (
        <section className="flex gap-2 overflow-x-auto pb-1">
          {folderCounts.map(([path, count]) => (
            <button
              key={path}
              onClick={() => setQuery(path)}
              className="shrink-0 flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 text-xs hover:border-blue-400 transition"
            >
              <Folder className="h-3.5 w-3.5 text-amber-500 shrink-0" />
              <span className="font-medium max-w-[180px] truncate">{path}</span>
              <span className="text-slate-400">({count})</span>
            </button>
          ))}
        </section>
      )}

      {/* Unified File List */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No matching files found.
          </div>
        ) : (
          filtered.map((file) => (
            <div
              key={file.id}
              className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition"
            >
              <div className="h-9 w-9 shrink-0 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center">
                <CategoryIcon category={file.category} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium truncate flex items-center gap-1.5">
                  {file.encrypted && <LockKeyhole className="h-3.5 w-3.5 shrink-0 text-emerald-600" aria-label="Encrypted" />}
                  <span className="truncate">{file.filename}</span>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                  <span>{formatBytes(file.fileSize)}</span>
                  <span>•</span>
                  <span className="truncate max-w-[150px]">{file.accountEmail}</span>
                  <span>•</span>
                  <span>{formatRelativeTime(file.createdAt)}</span>
                </div>
              </div>
              {supportsDriveActions &&
                file.googleFileId &&
                (file.category === 'photo' || file.category === 'video' || file.mimeType === 'application/pdf') && (
                <button
                  onClick={() => openPreview(file)}
                  title="Preview"
                  aria-label={`Preview ${file.filename}`}
                  className="p-2 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40 transition"
                >
                  <Eye className="h-4 w-4" />
                </button>
              )}
              {supportsDriveActions && file.googleFileId && (
                <button
                  onClick={() =>
                    downloadFile(file.id).catch((err) =>
                      pushToast(err instanceof Error ? err.message : 'Could not download file.', 'error')
                    )
                  }
                  title="Download"
                  aria-label={`Download ${file.filename}`}
                  className="p-2 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40 transition"
                >
                  <Download className="h-4 w-4" />
                </button>
              )}
              <button
                onClick={() => setDeleteTarget(file)}
                title="Choose how to remove this file"
                aria-label={`Remove ${file.filename}`}
                className="p-2 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 transition"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))
        )}
      </section>

      {preview && (
        <div
          className="fixed inset-0 z-50 bg-black/70 p-4 flex items-center justify-center"
          role="dialog"
          aria-modal="true"
          aria-label={`Preview ${preview.filename}`}
          onClick={() => setPreview(null)}
        >
          <div
            className="relative max-h-full max-w-5xl w-full rounded-xl bg-white dark:bg-slate-900 p-3"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              onClick={() => setPreview(null)}
              aria-label="Close preview"
              className="absolute right-2 top-2 z-10 rounded-full bg-black/60 p-2 text-white"
            >
              <X className="h-4 w-4" />
            </button>
            <div className="max-h-[85vh] overflow-auto flex items-center justify-center">
              {preview.mimeType.startsWith('image/') ? (
                <img src={preview.url} alt={preview.filename} className="max-h-[82vh] max-w-full object-contain" />
              ) : preview.mimeType.startsWith('video/') ? (
                <video src={preview.url} controls className="max-h-[82vh] max-w-full" />
              ) : preview.mimeType === 'application/pdf' ? (
                <iframe src={preview.url} title={preview.filename} className="h-[80vh] w-full" />
              ) : (
                <p className="p-8 text-sm text-slate-500">No inline preview for this file type. Use Download instead.</p>
              )}
            </div>
            <p className="px-2 pt-2 text-xs text-slate-500 truncate">{preview.filename}</p>
          </div>
        </div>
      )}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/70 p-4 flex items-center justify-center"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-dialog-title"
          onClick={() => setDeleteTarget(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 p-5 space-y-3"
            onClick={(event) => event.stopPropagation()}
          >
            <h2 id="delete-dialog-title" className="font-semibold">Remove “{deleteTarget.filename}”?</h2>
            <p className="text-sm text-slate-500">
              Choose whether to remove only CloudPool&apos;s index entry or also move the actual Google Drive file to Trash.
            </p>
            <button
              onClick={() => {
                void deleteFileMetadata(deleteTarget.id, 'catalog');
                setDeleteTarget(null);
              }}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 p-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <span className="block text-sm font-medium">Remove from catalog only</span>
              <span className="block text-xs text-slate-500">The Google Drive file stays untouched.</span>
            </button>
            {supportsDriveActions && deleteTarget.googleFileId && (
              <button
                onClick={() => {
                  void deleteFileMetadata(deleteTarget.id, 'trash');
                  setDeleteTarget(null);
                }}
                className="w-full rounded-xl border border-red-200 dark:border-red-900 p-3 text-left text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/30"
              >
                <span className="block text-sm font-medium">Move to Google Drive Trash</span>
                <span className="block text-xs opacity-80">The actual Drive file will be trashed and removed from the catalog.</span>
              </button>
            )}
            <button
              onClick={() => setDeleteTarget(null)}
              className="w-full rounded-xl px-3 py-2 text-sm text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
