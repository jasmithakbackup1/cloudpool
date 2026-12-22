import { useEffect, useRef, useState } from 'react';
import { Camera, Film, Info, LoaderCircle, Plus, ShieldCheck, X } from 'lucide-react';
import { useCloudPool } from '@/context/CloudPoolContext';
import type { StorageTarget, StoredFile } from '@/types';
import { formatBytes } from '@/utils/format';
import { prepareGoogleIdentityServices } from '@/services/google/browserAuth';

function PhotoThumbnail({
  file,
  loadThumbnail,
  onError,
}: {
  file: StoredFile;
  loadThumbnail: (fileId: string) => Promise<Blob | null>;
  onError: (message: string) => void;
}) {
  const elementRef = useRef<HTMLDivElement>(null);
  const [url, setUrl] = useState('');
  useEffect(() => {
    let active = true;
    const fetchThumbnail = () => {
      if (file.thumbnailBlob) {
        if (active) setUrl(URL.createObjectURL(file.thumbnailBlob));
        return;
      }
      loadThumbnail(file.id)
        .then((blob) => {
          if (blob && active) setUrl(URL.createObjectURL(blob));
        })
        .catch((err) => onError(err instanceof Error ? err.message : 'Could not load photo thumbnail.'));
    };
    const observer =
      typeof IntersectionObserver === 'undefined'
        ? undefined
        : new IntersectionObserver(
            (entries) => {
              if (entries.some((entry) => entry.isIntersecting)) {
                observer?.disconnect();
                fetchThumbnail();
              }
            },
            { rootMargin: '250px' }
          );
    if (observer && elementRef.current) observer.observe(elementRef.current);
    else fetchThumbnail();
    return () => {
      active = false;
      observer?.disconnect();
    };
  }, [file.id, file.thumbnailBlob, loadThumbnail, onError]);

  useEffect(() => {
    if (!url) return;
    return () => URL.revokeObjectURL(url);
  }, [url]);

  return (
    <div ref={elementRef} className="absolute inset-0">
      {url && <img src={url} alt="" className="h-full w-full object-cover" />}
    </div>
  );
}

export function PhotosPage() {
  const {
    accounts,
    files,
    enqueueFiles,
    setActiveTab,
    isLocalGoogleMode,
    isLiveMode,
    importGooglePhotosPicker,
    loadPhotoThumbnail,
    getFileBlob,
    pushToast,
  } = useCloudPool();
  const [target, setTarget] = useState<StorageTarget>('google_drive');
  const [pickerBusy, setPickerBusy] = useState(false);
  const [preview, setPreview] = useState<{ filename: string; mimeType: string; url: string } | null>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);

  const mediaFiles = files.filter((f) => f.category === 'photo' || f.category === 'video');
  const photosEnabledAccounts = accounts.filter((a) => a.photosModeEnabled).length;
  const pickerConfigured = Boolean(import.meta.env.VITE_GOOGLE_CLIENT_ID);

  useEffect(() => {
    if ((isLiveMode || isLocalGoogleMode) && pickerConfigured) {
      prepareGoogleIdentityServices().catch((err) =>
        pushToast(err instanceof Error ? err.message : 'Google sign-in library could not be prepared.', 'warning')
      );
    }
  }, [isLiveMode, isLocalGoogleMode, pickerConfigured, pushToast]);

  const openGooglePhotosPicker = async () => {
    const pickerWindow = window.open('about:blank', '_blank');
    if (!pickerWindow) {
      pushToast('Allow pop-ups to open the Google Photos picker.', 'error');
      return;
    }
    setPickerBusy(true);
    try {
      await importGooglePhotosPicker((url) => {
        pickerWindow.location.href = url;
      });
    } catch (err) {
      pickerWindow.close();
      pushToast(err instanceof Error ? err.message : 'Google Photos import failed.', 'error');
    } finally {
      setPickerBusy(false);
    }
  };

  const openPreview = async (file: StoredFile) => {
    try {
      const blob = await getFileBlob(file.id);
      setPreview({ filename: file.filename, mimeType: file.mimeType, url: URL.createObjectURL(blob) });
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not preview this item.', 'error');
    }
  };

  useEffect(() => {
    return () => {
      if (preview?.url) URL.revokeObjectURL(preview.url);
    };
  }, [preview?.url]);

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight">Photo Backup</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Select photos or videos — CloudPool picks the best Google account automatically.
          </p>
        </div>
      </div>

      {/* Mode Switcher: Google Drive vs Google Photos Library API */}
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
        <div className={`grid ${isLocalGoogleMode ? 'grid-cols-1' : 'grid-cols-2'} gap-2`}>
          <button
            onClick={() => setTarget('google_drive')}
            className={`rounded-xl p-3 text-left border transition ${
              target === 'google_drive'
                ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/50 dark:border-blue-500'
                : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
            }`}
          >
            <div className="text-xs font-semibold flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              Drive Photo Mode
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
              Full pool support, resumable uploads, folder organization, and duplicate checks.
            </p>
          </button>

          {!isLocalGoogleMode && (
            <button
              onClick={() => setTarget('google_photos')}
              className={`rounded-xl p-3 text-left border transition ${
                target === 'google_photos'
                  ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/50 dark:border-blue-500'
                  : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
              }`}
            >
              <div className="text-xs font-semibold flex items-center gap-1.5">
                <Camera className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                Google Photos API
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                Append-only upload ({photosEnabledAccounts} enabled). Cannot read existing library.
              </p>
            </button>
          )}
        </div>

        {isLocalGoogleMode && (
          <div className="flex items-start gap-2 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 p-2.5 text-[11px] text-amber-800 dark:text-amber-200">
            <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" />
            <span>Local-first mode currently uploads to Google Drive only.</span>
          </div>
        )}

        {!isLocalGoogleMode && target === 'google_photos' && (
          <div className="flex items-start gap-2 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 p-2.5 text-[11px] text-amber-800 dark:text-amber-200">
            <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" />
            <span>
              Since March 2025, Google retired broad <code>photoslibrary.readonly</code> access. Official APIs only permit
              <code> photoslibrary.appendonly</code> (uploading new items) and the Google Photos Picker UI for reading existing items.
            </span>
          </div>
        )}

        {/* Primary Mobile Backup Buttons */}
        <div className="grid grid-cols-2 gap-2.5 pt-1">
          <button
            onClick={() => photoInputRef.current?.click()}
            className="flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold text-sm py-3 px-3 active:scale-[0.98] transition"
          >
            <Plus className="h-4 w-4" />
            Select Photos
          </button>
          <button
            onClick={() => videoInputRef.current?.click()}
            className="flex items-center justify-center gap-2 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 text-white font-semibold text-sm py-3 px-3 active:scale-[0.98] transition"
          >
            <Film className="h-4 w-4" />
            Select Videos
          </button>
        </div>

        <input
          ref={photoInputRef}
          type="file"
          multiple
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) {
              enqueueFiles(e.target.files, target);
              setActiveTab('uploads');
              e.target.value = '';
            }
          }}
        />
        <input
          ref={videoInputRef}
          type="file"
          multiple
          accept="video/*"
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) {
              enqueueFiles(e.target.files, target);
              setActiveTab('uploads');
              e.target.value = '';
            }
          }}
        />
      </section>

      {(isLiveMode || isLocalGoogleMode) && (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2">
          <div>
            <h2 className="text-sm font-semibold">Import from Google Photos</h2>
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              Select items in Google&apos;s official picker. CloudPool downloads only your selection and queues it for pooled Google Drive storage.
            </p>
          </div>
          <button
            onClick={() => void openGooglePhotosPicker()}
            disabled={pickerBusy || !pickerConfigured}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
          >
            {pickerBusy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
            {pickerBusy ? 'Waiting for selection…' : pickerConfigured ? 'Open Photos Picker' : 'Configure Google client ID first'}
          </button>
        </section>
      )}

      {/* Connected Free Space Chips */}
      <section className="flex items-center gap-2 overflow-x-auto pb-1">
        {accounts.map((acc) => (
          <div
            key={acc.id}
            className="shrink-0 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
          >
            <div className="font-medium truncate max-w-[140px]">{acc.googleEmail}</div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              {formatBytes(acc.availableBytes)} free
            </div>
          </div>
        ))}
      </section>

      {/* Unified Photo & Video Grid */}
      <section className="space-y-2.5">
        <h2 className="text-sm font-semibold">Recent Media ({mediaFiles.length})</h2>
        {mediaFiles.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center text-sm text-slate-500">
            No photos backed up yet. Tap <strong>Select Photos</strong> above to begin.
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
            {mediaFiles.map((item) => (
              <button
                key={item.id}
                onClick={() => void openPreview(item)}
                disabled={!isLiveMode && !isLocalGoogleMode}
                aria-label={`Preview ${item.filename}`}
                className="group relative aspect-square rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-200 dark:bg-slate-800 text-left disabled:cursor-default"
              >
                <div
                  className={`absolute inset-0 bg-gradient-to-br ${
                    item.previewColor || 'from-slate-500 to-slate-700'
                  }`}
                />
                {item.category === 'photo' && (
                  <PhotoThumbnail
                    file={item}
                    loadThumbnail={loadPhotoThumbnail}
                    onError={(message) => pushToast(message, 'warning')}
                  />
                )}
                <div className="absolute top-2 right-2 flex items-center gap-1">
                  {item.category === 'video' && (
                    <span className="px-1.5 py-0.5 rounded-md bg-black/55 text-white text-[10px] font-medium flex items-center gap-1">
                      <Film className="h-2.5 w-2.5" /> Video
                    </span>
                  )}
                  {item.storageTarget === 'google_photos' && (
                    <span className="px-1.5 py-0.5 rounded-md bg-emerald-600/85 text-white text-[10px] font-medium">
                      Photos
                    </span>
                  )}
                </div>
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/35 to-transparent p-2.5 text-white">
                  <div className="text-[11px] font-medium truncate">{item.filename}</div>
                  <div className="text-[10px] text-white/80 flex items-center justify-between mt-0.5">
                    <span>{formatBytes(item.fileSize)}</span>
                    <span className="truncate max-w-[85px]">{item.accountEmail.split('@')[0]}</span>
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </section>
      {preview && (
        <div
          className="fixed inset-0 z-50 bg-black/75 p-4 flex items-center justify-center"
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
              ) : null}
            </div>
            <p className="px-2 pt-2 text-xs text-slate-500 truncate">{preview.filename}</p>
          </div>
        </div>
      )}
    </div>
  );
}
