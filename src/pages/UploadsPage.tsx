import { useRef, useState } from 'react';
import {
  CheckCircle2,
  CopyCheck,
  File,
  FilePlus2,
  Film,
  FolderUp,
  Image as ImageIcon,
  Info,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { useCloudPool } from '@/context/CloudPoolContext';
import type { UploadQueueItem } from '@/types';
import { formatBytes } from '@/utils/format';

function StatusBadge({ status }: { status: UploadQueueItem['status'] }) {
  const styles: Record<UploadQueueItem['status'], string> = {
    queued: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
    hashing: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300',
    uploading: 'bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300',
    paused: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
    retrying: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
    completed: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
    duplicate: 'bg-purple-100 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300',
    failed: 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300',
    needs_file: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
    cancelled: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400',
  };
  return (
    <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wide ${styles[status]}`}>
      {status === 'duplicate' ? 'Already backed up' : status}
    </span>
  );
}

export function UploadsPage() {
  const {
    queue,
    enqueueFiles,
    enqueueSimulatedBatch,
    pauseUpload,
    resumeUpload,
    retryUpload,
    cancelUpload,
    clearFinishedQueue,
    attachFileToUpload,
    isLiveMode,
    isLocalGoogleMode,
  } = useCloudPool();

  const [fileRequestItemId, setFileRequestItemId] = useState<string | null>(null);
  const photoRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const resumeFileRef = useRef<HTMLInputElement>(null);

  const hasFinished = queue.some((q) => ['completed', 'duplicate', 'cancelled'].includes(q.status));

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold tracking-tight">Uploads</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Resumable direct-to-Google uploads with automatic account switching.
          </p>
        </div>
        {hasFinished && (
          <button
            onClick={clearFinishedQueue}
            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Trash2 className="h-3.5 w-3.5" /> Clear
          </button>
        )}
      </div>

      {/* Big Mobile Upload Trigger */}
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
        <button
          onClick={() => photoRef.current?.click()}
          className="w-full flex items-center justify-center gap-2 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-semibold py-3.5 px-4 text-base shadow-sm active:scale-[0.99] transition"
        >
          <Plus className="h-5 w-5" />
          Backup Photos
        </button>

        <div className="grid grid-cols-4 gap-2">
          <button
            onClick={() => photoRef.current?.click()}
            className="flex flex-col items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-800 py-2.5 px-1 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800 transition"
          >
            <ImageIcon className="h-4 w-4 text-blue-600" />
            Photos
          </button>
          <button
            onClick={() => videoRef.current?.click()}
            className="flex flex-col items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-800 py-2.5 px-1 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800 transition"
          >
            <Film className="h-4 w-4 text-sky-600" />
            Videos
          </button>
          <button
            onClick={() => fileRef.current?.click()}
            className="flex flex-col items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-800 py-2.5 px-1 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800 transition"
          >
            <File className="h-4 w-4 text-indigo-600" />
            Files
          </button>
          <button
            onClick={() => folderRef.current?.click()}
            className="flex flex-col items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-800 py-2.5 px-1 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800 transition"
          >
            <FolderUp className="h-4 w-4 text-amber-600" />
            Folder
          </button>
        </div>

        <input
          ref={photoRef}
          type="file"
          multiple
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) enqueueFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <input
          ref={resumeFileRef}
          type="file"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file && fileRequestItemId) {
              void attachFileToUpload(fileRequestItemId, file);
            }
            event.target.value = '';
            setFileRequestItemId(null);
          }}
        />
        <input
          ref={videoRef}
          type="file"
          multiple
          accept="video/*"
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) enqueueFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <input
          ref={fileRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) enqueueFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <input
          ref={folderRef}
          type="file"
          multiple
          webkitdirectory=""
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) enqueueFiles(e.target.files);
            e.target.value = '';
          }}
        />
      </section>

      {/* Honest Serverless Browser-Tab Notice */}
      <div className="flex items-start gap-2 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3 py-2.5 text-[11px] text-slate-600 dark:text-slate-400">
        <Info className="h-3.5 w-3.5 shrink-0 mt-0.5 text-slate-500" />
        <span>
          Keep this browser tab open while uploads are active. Temporary network drops retry automatically; after a page reload, choose the original file to resume from its saved Google Drive checkpoint.
        </span>
      </div>

      {/* Queue List */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Upload Queue ({queue.length})</h2>
          {queue.length === 0 && !isLiveMode && !isLocalGoogleMode && (
            <button
              onClick={enqueueSimulatedBatch}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
            >
              Run failover demo
            </button>
          )}
        </div>

        {queue.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center text-sm text-slate-500">
            No uploads queued. Select photos, videos, files, or a folder above.
          </div>
        ) : (
          <div className="space-y-2.5">
            {queue.map((item) => (
              <div
                key={item.id}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-medium truncate max-w-[200px] sm:max-w-[320px]">
                        {item.filename}
                      </span>
                      <StatusBadge status={item.status} />
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-2">
                      <span>{formatBytes(item.fileSize)}</span>
                      {item.accountEmail && (
                        <>
                          <span>•</span>
                          <span>Account: {item.accountEmail}</span>
                        </>
                      )}
                      {item.status === 'uploading' && (
                        <>
                          <span>•</span>
                          <span className="font-semibold text-blue-600 dark:text-blue-400">
                            {item.progress}%
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Action Controls */}
                  <div className="flex items-center gap-1 shrink-0">
                    {(item.status === 'uploading' || item.status === 'queued') && (
                      <button
                        onClick={() => pauseUpload(item.id)}
                        title="Pause"
                        className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Pause className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {item.status === 'paused' && (
                      <button
                        onClick={() => resumeUpload(item.id)}
                        title="Resume"
                        className="p-1.5 rounded-lg text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                      >
                        <Play className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {item.status === 'failed' && (
                      <button
                        onClick={() => retryUpload(item.id)}
                        title="Retry"
                        className="p-1.5 rounded-lg text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {item.status === 'needs_file' && (
                      <button
                        onClick={() => {
                          setFileRequestItemId(item.id);
                          resumeFileRef.current?.click();
                        }}
                        title="Choose the original file to resume"
                        className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-medium text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                      >
                        <FilePlus2 className="h-3.5 w-3.5" /> Choose file
                      </button>
                    )}
                    {item.status === 'completed' && (
                      <CheckCircle2 className="h-4 w-4 text-emerald-500 mr-1" />
                    )}
                    {item.status === 'duplicate' && (
                      <CopyCheck className="h-4 w-4 text-purple-500 mr-1" />
                    )}
                    {!['completed', 'duplicate', 'cancelled'].includes(item.status) && (
                      <button
                        onClick={() => cancelUpload(item.id)}
                        title="Cancel"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Progress Bar */}
                {['uploading', 'retrying', 'paused', 'hashing'].includes(item.status) && (
                  <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-1.5 rounded-full transition-all duration-200 ${
                        item.status === 'paused' || item.status === 'retrying'
                          ? 'bg-amber-500'
                          : 'bg-blue-600'
                      }`}
                      style={{ width: `${item.status === 'hashing' ? 15 : item.progress}%` }}
                    />
                  </div>
                )}

                {item.notice && (
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">{item.notice}</p>
                )}
                {item.error && (
                  <p className="text-[11px] text-red-600 dark:text-red-400 font-medium">{item.error}</p>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
