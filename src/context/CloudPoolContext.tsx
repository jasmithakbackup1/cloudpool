import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type {
  AppSettings,
  ConnectedAccount,
  StorageTarget,
  StoredFile,
  TabId,
  UploadQueueItem,
} from '@/types';
import { DEMO_ACCOUNTS, DEMO_FILES } from '@/data/demoSeed';
import {
  buildVirtualPath,
  detectCategory,
  formatBytes,
  GB,
  MAX_SINGLE_FILE_BYTES,
  MB,
  validateFilename,
} from '@/utils/format';
import { computeFileFingerprint } from '@/utils/hash';
import { callServerless, isLiveBackendConfigured, isLocalGoogleMode, supabase } from '@/services/supabase/client';
import { uploadFileResumable } from '@/services/google/driveUpload';
import {
  clearBrowserGoogleTokens,
  connectBrowserGoogleAccount,
  forgetBrowserGoogleAccount,
  getBrowserGoogleAccessToken,
  requestGoogleAccessToken,
} from '@/services/google/browserAuth';
import {
  importFromGooglePhotosPicker,
  PICKER_SCOPE,
  type PickedItemInfo,
  type TransferOutcome,
} from '@/services/google/photosPicker';
import {
  beginBrowserDriveUpload,
  inspectBrowserDriveFile,
  readBrowserDriveAccount,
  readBrowserDriveFolderPath,
  trashBrowserDriveFile,
} from '@/services/google/browserDrive';
import {
  fetchDriveFileBlob,
  streamDriveFileToWriter,
  type DownloadWriter,
  type GoogleFileAccess,
} from '@/services/google/fileDownload';
import {
  deleteThumbnailBlob,
  consumeSharedFiles,
  loadLocalWorkspace,
  loadThumbnailBlob,
  saveLocalWorkspace,
  saveThumbnailBlob,
} from '@/services/localWorkspace';
import { compressImageForStorage, createPhotoThumbnail } from '@/services/thumbnail';
import {
  downloadThumbnail,
  removeThumbnail as removeStoredThumbnail,
  uploadThumbnail,
} from '@/services/supabase/thumbnails';
import {
  createFileEncryptionMetadata,
  deriveFileEncryptionKey,
  encryptedFileSize,
  encryptFileChunk,
  decryptFileBlob,
  ENCRYPTED_PLAIN_CHUNK_SIZE,
} from '@/services/crypto/fileEncryption';
import { selectBestStorageAccount } from '@/storage/allocator';
import { findDuplicateFile } from '@/storage/duplicates';
import { failureKindFromCode, isAccountLevelFailure, type DriveFailureKind } from '@/storage/driveErrors';
import { recordAccountFailure, recordAccountSuccess } from '@/storage/accountHealth';
import {
  loadJson,
  loadSettings,
  STORAGE_KEY_DEMO_ACCOUNTS,
  STORAGE_KEY_DEMO_FILES,
  STORAGE_KEY_SETTINGS,
} from '@/config/settings';
import { mapAccountRow, mapFileRow } from '@/services/supabase/mappers';

const PREVIEW_GRADIENTS = [
  'from-sky-400 via-blue-500 to-indigo-600',
  'from-amber-400 via-orange-500 to-rose-500',
  'from-emerald-400 via-teal-500 to-cyan-600',
  'from-fuchsia-400 via-purple-500 to-indigo-600',
  'from-rose-400 via-pink-500 to-purple-500',
];

export interface ToastMessage {
  id: string;
  text: string;
  kind: 'info' | 'success' | 'warning' | 'error';
}

interface CloudPoolContextValue {
  isLiveMode: boolean;
  isLocalGoogleMode: boolean;
  authReady: boolean;
  hasEncryptionPassphrase: boolean;
  isOnline: boolean;
  activeTab: TabId;
  setActiveTab: (tab: TabId) => void;
  getFileBlob: (fileId: string) => Promise<Blob>;
  loadPhotoThumbnail: (fileId: string) => Promise<Blob | null>;
  accounts: ConnectedAccount[];
  files: StoredFile[];
  queue: UploadQueueItem[];
  settings: AppSettings;
  toasts: ToastMessage[];
  dismissToast: (id: string) => void;
  pushToast: (text: string, kind?: ToastMessage['kind']) => void;
  updateSettings: (patch: Partial<AppSettings>) => void;
  setEncryptionPassphrase: (passphrase: string) => void;
  attachFileToUpload: (itemId: string, file: File) => Promise<void>;
  downloadFile: (fileId: string, preview?: boolean) => Promise<void>;
  enqueueFiles: (files: FileList | File[], target?: StorageTarget) => void;
  enqueueSimulatedBatch: () => void;
  pauseUpload: (id: string) => void;
  resumeUpload: (id: string) => void;
  retryUpload: (id: string) => void;
  cancelUpload: (id: string) => void;
  clearFinishedQueue: () => void;
  refreshAccount: (accountId?: string) => Promise<void>;
  connectGoogleAccount: (includePhotosScope?: boolean) => Promise<void>;
  disconnectAccount: (accountId: string) => Promise<void>;
  reconnectAccount: (accountId: string) => Promise<void>;
  simulateAccountExpired: (accountId: string) => void;
  deleteFileMetadata: (fileId: string, action?: 'catalog' | 'trash') => Promise<void>;
  scanCloudPoolFolder: () => Promise<void>;
  importGooglePhotosPicker: (openPicker: (url: string) => void) => Promise<void>;
  moveAccountPriority: (accountId: string, direction: 'up' | 'down') => void;
  signOut: () => Promise<void>;
  requestMagicLink: (email: string) => Promise<void>;
  userEmail: string | null;
}

const CloudPoolContext = createContext<CloudPoolContextValue | null>(null);

export function CloudPoolProvider({ children }: { children: React.ReactNode }) {
  const [activeTab, setActiveTab] = useState<TabId>('home');
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [settings, setSettings] = useState<AppSettings>(() =>
    loadSettings()
  );
  const [accounts, setAccounts] = useState<ConnectedAccount[]>(() =>
    isLiveBackendConfigured || isLocalGoogleMode
      ? []
      : loadJson<ConnectedAccount[]>(STORAGE_KEY_DEMO_ACCOUNTS, DEMO_ACCOUNTS)
  );
  const [files, setFiles] = useState<StoredFile[]>(() =>
    isLiveBackendConfigured || isLocalGoogleMode
      ? []
      : loadJson<StoredFile[]>(STORAGE_KEY_DEMO_FILES, DEMO_FILES)
  );
  const [queue, setQueue] = useState<UploadQueueItem[]>([]);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(!isLiveBackendConfigured);
  const [liveSettingsReady, setLiveSettingsReady] = useState(!isLiveBackendConfigured);
  const [liveQueueStorageKey, setLiveQueueStorageKey] = useState<string | null>(null);
  const [liveQueueStorageReady, setLiveQueueStorageReady] = useState(false);
  const [encryptionPassphrase, setEncryptionPassphraseState] = useState('');
  const encryptionPassphraseRef = useRef(encryptionPassphrase);
  encryptionPassphraseRef.current = encryptionPassphrase;

  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());
  const abortReasonsRef = useRef<Map<string, 'pause' | 'cancel'>>(new Map());
  const processingRef = useRef<boolean>(false);
  const accountsRef = useRef(accounts);
  const filesRef = useRef(files);
  const settingsRef = useRef(settings);
  const queueRef = useRef(queue);
  const localWorkspaceLoadedRef = useRef(!isLocalGoogleMode);

  accountsRef.current = accounts;
  filesRef.current = files;
  settingsRef.current = settings;
  queueRef.current = queue;

  const pushToast = useCallback((text: string, kind: ToastMessage['kind'] = 'info') => {
    const id = crypto.randomUUID();
    setToasts((prev) => [...prev.slice(-3), { id, text, kind }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const setEncryptionPassphrase = useCallback((passphrase: string) => {
    encryptionPassphraseRef.current = passphrase;
    setEncryptionPassphraseState(passphrase);
  }, []);

  useEffect(() => {
    if (!isLocalGoogleMode) return;
    loadLocalWorkspace()
      .then((workspace) => {
        if (workspace) {
          setAccounts(workspace.accounts);
          setFiles(workspace.files);
          setQueue(
            workspace.queue.map((item) => ({
              ...item,
              status: ['completed', 'duplicate', 'failed', 'cancelled'].includes(item.status)
                ? item.status
                : item.googleFileId
                  ? 'queued'
                  : 'needs_file',
            }))
          );
        }
      })
      .catch((err) => pushToast(err instanceof Error ? err.message : 'Could not load local workspace.', 'error'))
      .finally(() => {
        localWorkspaceLoadedRef.current = true;
      });
  }, [pushToast]);

  useEffect(() => {
    if (!isLocalGoogleMode || !localWorkspaceLoadedRef.current) return;
    const timeout = window.setTimeout(() => {
      saveLocalWorkspace(accounts, files, queue).catch((err) =>
        pushToast(err instanceof Error ? err.message : 'Could not save local workspace.', 'error')
      );
    }, 350);
    return () => window.clearTimeout(timeout);
  }, [accounts, files, queue, pushToast]);

  useEffect(() => {
    if (!isLiveBackendConfigured || !supabase) return;
    let active = true;
    let loadVersion = 0;
    const loadQueueForUser = async (userId?: string) => {
      const currentVersion = ++loadVersion;
      setLiveQueueStorageKey(null);
      setLiveQueueStorageReady(false);
      setQueue([]);
      if (!userId) {
        return;
      }
      const key = `uploads:${userId}`;
      try {
        const workspace = await loadLocalWorkspace(key);
        if (!active || currentVersion !== loadVersion) return;
        if (workspace) {
          setQueue(
            workspace.queue.map((item) => ({
              ...item,
              status: ['completed', 'duplicate', 'failed', 'cancelled'].includes(item.status)
                ? item.status
                : item.googleFileId
                  ? 'queued'
                  : 'needs_file',
            }))
          );
        } else {
          setQueue([]);
        }
        setLiveQueueStorageKey(key);
        setLiveQueueStorageReady(true);
      } catch (err) {
        if (active && currentVersion === loadVersion) {
          pushToast(err instanceof Error ? err.message : 'Could not restore upload queue.', 'error');
        }
      }
    };

    supabase.auth.getSession().then(({ data }) => loadQueueForUser(data.session?.user.id));
    const { data: subscription } = supabase.auth.onAuthStateChange((_event, session) => {
      void loadQueueForUser(session?.user.id);
    });
    return () => {
      active = false;
      subscription.subscription.unsubscribe();
    };
  }, [pushToast]);

  useEffect(() => {
    if (!isLiveBackendConfigured || !liveQueueStorageKey || !liveQueueStorageReady) return;
    const timeout = window.setTimeout(() => {
      saveLocalWorkspace([], [], queue, liveQueueStorageKey).catch((err) =>
        pushToast(err instanceof Error ? err.message : 'Could not save upload queue.', 'error')
      );
    }, 350);
    return () => window.clearTimeout(timeout);
  }, [liveQueueStorageKey, liveQueueStorageReady, queue, pushToast]);

  // Theme application
  useEffect(() => {
    const root = document.documentElement;
    const apply = () => {
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      const isDark = settings.theme === 'dark' || (settings.theme === 'system' && prefersDark);
      root.classList.toggle('dark', isDark);
    };
    apply();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [settings.theme]);

  // Persist non-sensitive UI state & demo metadata
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify(settings));
    } catch {
      // Ignore storage quota errors
    }
  }, [settings]);

  useEffect(() => {
    if (!isLiveBackendConfigured || !supabase || !authReady || !liveSettingsReady || !userEmail) return;
    const client = supabase;
    const timeout = window.setTimeout(async () => {
      const { data: sessionData, error: sessionError } = await client.auth.getSession();
      const userId = sessionData.session?.user.id;
      if (sessionError) {
        pushToast(`Could not check the session before saving settings: ${sessionError.message}`, 'warning');
        return;
      }
      if (!userId) return;
      const { error } = await client.from('application_settings').upsert({
        user_id: userId,
        storage_strategy: settings.storageStrategy,
        organize_folders: settings.organizeFolders,
        root_folder_name: settings.rootFolderName,
        reserve_buffer_bytes: settings.reserveBufferBytes,
        max_usage_percent: settings.maxUsagePercent,
        round_robin_index: settings.roundRobinIndex,
        updated_at: new Date().toISOString(),
      });
      if (error) pushToast(`Could not sync settings to CloudPool: ${error.message}`, 'warning');
    }, 500);
    return () => window.clearTimeout(timeout);
  }, [authReady, isLiveBackendConfigured, liveSettingsReady, pushToast, settings, userEmail]);

  useEffect(() => {
    if (!isLiveBackendConfigured) {
      try {
        localStorage.setItem(STORAGE_KEY_DEMO_ACCOUNTS, JSON.stringify(accounts));
      } catch {
        // Ignore
      }
    }
  }, [accounts]);

  useEffect(() => {
    if (!isLiveBackendConfigured) {
      try {
        localStorage.setItem(
          STORAGE_KEY_DEMO_FILES,
          JSON.stringify(files.map(({ thumbnailBlob: _thumbnailBlob, ...file }) => file))
        );
      } catch {
        // Ignore
      }
    }
  }, [files]);

  // Online / Offline listeners
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      pushToast('Back online — resuming queued uploads.', 'success');
    };
    const handleOffline = () => {
      setIsOnline(false);
      pushToast('You are offline. Uploads will wait until connection returns.', 'warning');
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [pushToast]);

  // Load Supabase session & metadata when live backend is configured
  const loadLiveData = useCallback(async () => {
    if (!supabase) return;
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) {
      pushToast(`Could not check your CloudPool session: ${sessionError.message}`, 'error');
      setAuthReady(true);
      return;
    }
    const user = sessionData.session?.user;
    setUserEmail(user?.email ?? null);
    setAuthReady(true);
    if (!user) {
      setAccounts([]);
      setFiles([]);
      setLiveSettingsReady(false);
      return;
    }
    setLiveSettingsReady(false);

    const [
      { data: accRows },
      { data: quotaRows },
      { data: fileRows },
      { data: savedSettings, error: settingsError },
    ] = await Promise.all([
      supabase
        .from('connected_google_accounts')
        .select('*')
        .order('priority_order', { ascending: true }),
      supabase.from('storage_accounts').select('*'),
      supabase
        .from('uploaded_files')
        .select('*')
        .eq('upload_status', 'completed')
        .order('created_at', { ascending: false }),
      supabase
        .from('application_settings')
        .select('storage_strategy, organize_folders, root_folder_name, reserve_buffer_bytes, max_usage_percent, round_robin_index')
        .eq('user_id', user.id)
        .maybeSingle(),
    ]);
    if (savedSettings) {
      setSettings((current) => ({
        ...current,
        storageStrategy: savedSettings.storage_strategy,
        organizeFolders: savedSettings.organize_folders,
        rootFolderName: savedSettings.root_folder_name,
        reserveBufferBytes: Number(savedSettings.reserve_buffer_bytes),
        maxUsagePercent: Number(savedSettings.max_usage_percent ?? current.maxUsagePercent),
        roundRobinIndex: savedSettings.round_robin_index,
      }));
    }
    if (settingsError) {
      pushToast(`Could not load CloudPool settings: ${settingsError.message}`, 'warning');
    } else {
      setLiveSettingsReady(true);
    }

    const quotaByAccount = new Map((quotaRows || []).map((q) => [q.connected_account_id, q]));

    const mappedAccounts: ConnectedAccount[] = (accRows || []).map((row) =>
      mapAccountRow(row, quotaByAccount.get(row.id))
    );

    const emailById = new Map(mappedAccounts.map((a) => [a.id, a.googleEmail]));
    const mappedFiles: StoredFile[] = (fileRows || []).map((row) => mapFileRow(row, emailById));

    setAccounts(mappedAccounts);
    setFiles(mappedFiles);
  }, [pushToast]);

  useEffect(() => {
    if (!isLiveBackendConfigured || !supabase) return;
    loadLiveData();
    const { data: sub } = supabase.auth.onAuthStateChange(() => {
      loadLiveData();
    });
    return () => sub.subscription.unsubscribe();
  }, [loadLiveData]);

  useEffect(() => {
    let active = true;
    const filesWithoutThumbnails = files.filter(
      (file) => file.category === 'photo' && file.googleFileId && !file.thumbnailBlob
    );
    if (filesWithoutThumbnails.length === 0) return;

    Promise.all(
      filesWithoutThumbnails.map(async (file) => ({
        fileId: file.id,
        thumbnail: await loadThumbnailBlob(`${file.accountId}:${file.googleFileId}`),
      }))
    )
      .then((cached) => {
        if (!active) return;
        const thumbnailsByFileId = new Map(
          cached.filter((item) => item.thumbnail).map((item) => [item.fileId, item.thumbnail!])
        );
        if (thumbnailsByFileId.size > 0) {
          setFiles((previous) =>
            previous.map((file) => {
              const thumbnailBlob = thumbnailsByFileId.get(file.id);
              return thumbnailBlob ? { ...file, thumbnailBlob } : file;
            })
          );
        }
      })
      .catch((err) =>
        pushToast(
          err instanceof Error ? `Could not load cached photo thumbnails: ${err.message}` : 'Could not load cached photo thumbnails.',
          'warning'
        )
      );
    return () => {
      active = false;
    };
  }, [files, pushToast]);

  // Handle OAuth callback query flags
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tab = params.get('tab') as TabId | null;
    if (tab) setActiveTab(tab);
    if (params.get('oauth_success')) {
      pushToast('Google account connected successfully.', 'success');
      window.history.replaceState({}, '', window.location.pathname);
    } else if (params.get('oauth_error')) {
      pushToast(`Google connection failed: ${params.get('oauth_error')}`, 'error');
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, [pushToast]);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const updateQueueItem = useCallback((id: string, patch: Partial<UploadQueueItem>) => {
    setQueue((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }, []);

  const checkpointQueueItem = useCallback(
    async (itemId: string, patch: Partial<UploadQueueItem>) => {
      const snapshot = queueRef.current.map((item) =>
        item.id === itemId ? { ...item, ...patch } : item
      );
      updateQueueItem(itemId, patch);
      try {
        if (isLocalGoogleMode) {
          await saveLocalWorkspace(accountsRef.current, filesRef.current, snapshot);
        } else if (isLiveBackendConfigured && liveQueueStorageKey) {
          await saveLocalWorkspace([], [], snapshot, liveQueueStorageKey);
        }
      } catch (err) {
        pushToast(
          err instanceof Error
            ? `Upload checkpoint could not be saved: ${err.message}`
            : 'Upload checkpoint could not be saved.',
          'warning'
        );
      }
    },
    [pushToast, updateQueueItem, liveQueueStorageKey]
  );

  const attachFileToUpload = useCallback(
    async (itemId: string, file: File) => {
      const item = queueRef.current.find((entry) => entry.id === itemId);
      if (!item) return;
      if (file.name !== item.filename || file.size !== item.fileSize) {
        pushToast('Choose the same file with the original name and size.', 'error');
        return;
      }
      if (item.sha256) {
        try {
          const fingerprint = await computeFileFingerprint(file);
          if (fingerprint !== item.sha256) {
            pushToast('The selected file does not match the original upload.', 'error');
            return;
          }
        } catch (err) {
          pushToast(err instanceof Error ? err.message : 'Could not verify the selected file.', 'error');
          return;
        }
      }
      updateQueueItem(itemId, {
        file,
        status: 'queued',
        notice: item.sessionUri ? 'Original file restored — resuming upload.' : 'File restored.',
      });
    },
    [pushToast, updateQueueItem]
  );

  const processItem = useCallback(
    async (itemId: string) => {
      const currentItem = queueRef.current.find((i) => i.id === itemId);
      if (!currentItem || currentItem.status !== 'queued') return;

      if ((isLiveBackendConfigured || isLocalGoogleMode) && !currentItem.file && !currentItem.googleFileId) {
        updateQueueItem(itemId, { status: 'needs_file', notice: 'Choose the original file to resume.' });
        return;
      }

      const encrypted = Boolean(currentItem.encrypted);
      const requiredBytes = encrypted ? encryptedFileSize(currentItem.fileSize) : currentItem.fileSize;
      let encryptionMetadata =
        (currentItem.sessionUri || currentItem.googleFileId) &&
        currentItem.encryptionSalt &&
        currentItem.encryptionNoncePrefix
        ? { salt: currentItem.encryptionSalt, noncePrefix: currentItem.encryptionNoncePrefix }
        : undefined;
      let encryptionKey: CryptoKey | undefined;
      let uploadPassphrase: string | undefined;
      if (encrypted && currentItem.googleFileId && !encryptionMetadata) {
        updateQueueItem(itemId, {
          status: 'failed',
          error: 'Encryption metadata is missing; the uploaded file cannot be catalogued safely.',
        });
        return;
      }
      if (encrypted && !currentItem.googleFileId) {
        uploadPassphrase = encryptionPassphraseRef.current;
        if (!uploadPassphrase || uploadPassphrase.length < 12) {
          updateQueueItem(itemId, {
            status: 'failed',
            error: 'Enter a passphrase of at least 12 characters to continue.',
          });
          return;
        }
        if (currentItem.sessionUri && !encryptionMetadata) {
          updateQueueItem(itemId, {
            status: 'failed',
            error: 'Encryption metadata is missing; this resumable upload cannot safely continue.',
          });
          return;
        }
        encryptionMetadata ||= createFileEncryptionMetadata();
        try {
          encryptionKey = await deriveFileEncryptionKey(uploadPassphrase, encryptionMetadata);
        } catch (err) {
          updateQueueItem(itemId, {
            status: 'failed',
            error: err instanceof Error ? err.message : 'Could not prepare file encryption.',
          });
          return;
        }
        updateQueueItem(itemId, {
          encryptionSalt: encryptionMetadata.salt,
          encryptionNoncePrefix: encryptionMetadata.noncePrefix,
        });
      }

      // Step 1: Duplicate detection via client-side SHA-256
      let hash = currentItem.sha256;
      if (!hash && currentItem.file) {
        updateQueueItem(itemId, { status: 'hashing', notice: 'Checking for duplicates...' });
        try {
          hash = await computeFileFingerprint(currentItem.file);
        } catch {
          updateQueueItem(itemId, {
            status: 'failed',
            error: 'Could not fingerprint this file for duplicate checking.',
          });
          return;
        }
      } else if (!hash) {
        hash = `sim-${currentItem.filename}-${currentItem.fileSize}`;
      }
      if (abortReasonsRef.current.get(itemId) === 'pause') return;
      if (abortReasonsRef.current.get(itemId) === 'cancel') {
        abortReasonsRef.current.delete(itemId);
        return;
      }

      const duplicate = findDuplicateFile(filesRef.current, { sha256: hash, fileSize: currentItem.fileSize });
      if (duplicate) {
        updateQueueItem(itemId, {
          sha256: hash,
          status: 'duplicate',
          progress: 100,
          accountId: duplicate.accountId,
          accountEmail: duplicate.accountEmail,
          notice: `Already backed up to ${duplicate.accountEmail}`,
        });
        pushToast(`${currentItem.filename} is already backed up — skipped.`, 'info');
        return;
      }

      let uploadClaimToken = currentItem.uploadClaimToken;
      if (isLiveBackendConfigured && !uploadClaimToken) {
        updateQueueItem(itemId, {
          status: 'hashing',
          notice: 'Checking CloudPool for an in-progress duplicate upload...',
        });
        try {
          const claim = await callServerless<{
            outcome: 'claimed' | 'duplicate' | 'busy';
            claimToken?: string;
          }>('google-claim-upload', { body: { sha256: hash, fileSize: currentItem.fileSize } });
          if (claim.outcome === 'duplicate') {
            updateQueueItem(itemId, {
              sha256: hash,
              status: 'duplicate',
              progress: 100,
              notice: 'Already backed up in CloudPool.',
            });
            pushToast(`${currentItem.filename} is already backed up — skipped.`, 'info');
            return;
          }
          if (claim.outcome === 'busy') {
            updateQueueItem(itemId, {
              status: 'retrying',
              notice: 'Another device is uploading this file; CloudPool will check again shortly.',
            });
            window.setTimeout(() => {
              const waitingItem = queueRef.current.find((entry) => entry.id === itemId);
              if (waitingItem?.status !== 'retrying') return;
              updateQueueItem(itemId, { status: 'queued' });
              setQueue((previous) => [...previous]);
            }, 30_000);
            return;
          }
          if (!claim.claimToken) throw new Error('CloudPool did not return a duplicate-protection token.');
          uploadClaimToken = claim.claimToken;
          await checkpointQueueItem(itemId, {
            uploadClaimToken,
            sha256: hash,
            status: 'queued',
          });
        } catch (claimError) {
          updateQueueItem(itemId, {
            status: 'failed',
            error: claimError instanceof Error
              ? claimError.message
              : 'Could not protect this upload against duplicates.',
          });
          return;
        }
      }

      const releaseCancelledClaim = async () => {
        if (abortReasonsRef.current.get(itemId) === 'pause') return true;
        if (abortReasonsRef.current.get(itemId) !== 'cancel') return false;
        abortReasonsRef.current.delete(itemId);
        if (uploadClaimToken && isLiveBackendConfigured) {
          await callServerless('google-release-upload', { body: { claimToken: uploadClaimToken } }).catch(
            (releaseErr) =>
              pushToast(
                releaseErr instanceof Error ? releaseErr.message : 'Could not release duplicate-protection claim.',
                'error'
              )
          );
        }
        updateQueueItem(itemId, { uploadClaimToken: undefined });
        return true;
      };
      if (await releaseCancelledClaim()) return;

      let thumbnailBlob = currentItem.thumbnailBlob;
      if (!thumbnailBlob && currentItem.category === 'photo' && currentItem.file) {
        try {
          thumbnailBlob = await createPhotoThumbnail(currentItem.file);
        } catch (err) {
          pushToast(
            err instanceof Error ? `Photo thumbnail skipped: ${err.message}` : 'Photo thumbnail could not be generated.',
            'warning'
          );
        }
      }
      if (await releaseCancelledClaim()) return;

      // Step 2: Select best account with automatic failover loop
      const excludedIds: string[] = [];
      let completed = false;
      let lastErrorMsg = '';
      let activeSessionUri = currentItem.sessionUri;
      let activeReservationId = currentItem.reservationId;
      let activeGoogleFileId = currentItem.googleFileId;
      let activeDriveParentId = currentItem.driveParentId;

      while (!completed) {
        const resumedAccount = activeSessionUri || activeGoogleFileId
          ? accountsRef.current.find((account) => account.id === currentItem.accountId)
          : undefined;
        const allocation = resumedAccount
          ? { account: resumedAccount, reason: 'Resuming on the original account', skippedAccounts: [] }
          : selectBestStorageAccount(requiredBytes, {
              accounts: accountsRef.current,
              strategy: settingsRef.current.storageStrategy,
              reserveBufferBytes: settingsRef.current.reserveBufferBytes,
              maxUsageRatio: settingsRef.current.maxUsagePercent / 100,
              roundRobinIndex: settingsRef.current.roundRobinIndex,
              excludeAccountIds: excludedIds,
              requirePhotosScope: currentItem.storageTarget === 'google_photos',
            });

        if (!allocation.account || ((activeSessionUri || activeGoogleFileId) && !resumedAccount)) {
          const reason =
            allocation.skippedAccounts.length > 0
              ? allocation.reason
              : 'Connect a Google account to start uploading.';
          updateQueueItem(itemId, {
            sha256: hash,
            status: 'failed',
            error: lastErrorMsg || reason,
            notice: undefined,
            uploadClaimToken: undefined,
          });
          if (uploadClaimToken) {
            await callServerless('google-release-upload', { body: { claimToken: uploadClaimToken } }).catch((releaseErr) =>
              pushToast(
                releaseErr instanceof Error ? releaseErr.message : 'Could not release duplicate-protection claim.',
                'error'
              )
            );
          }
          pushToast(lastErrorMsg || reason, 'error');
          return;
        }

        const chosen = allocation.account;
        if (allocation.notice) {
          pushToast(allocation.notice, 'warning');
        }

        updateQueueItem(itemId, {
          sha256: hash,
          status: 'uploading',
          accountId: chosen.id,
          accountEmail: chosen.googleEmail,
          notice: allocation.notice,
          error: undefined,
        });

        const needsLocalReservation =
          !isLiveBackendConfigured && !activeSessionUri && !activeGoogleFileId;
        let localReservationHeld =
          !isLiveBackendConfigured && (Boolean(activeSessionUri) || needsLocalReservation);
        if (needsLocalReservation) {
          setAccounts((prev) =>
            prev.map((a) =>
              a.id === chosen.id ? { ...a, reservedBytes: a.reservedBytes + requiredBytes } : a
            )
          );
        }

        const controller = new AbortController();
        abortControllersRef.current.set(itemId, controller);
        let reservationId = activeReservationId;

        try {
          let googleFileId: string | undefined;
          let storedFileId: string | undefined;

          if (
            (isLiveBackendConfigured || isLocalGoogleMode) &&
            (currentItem.file || activeGoogleFileId)
          ) {
            googleFileId = activeGoogleFileId;
            if (!googleFileId && !activeSessionUri) {
              const folderSegments = currentItem.virtualPath.split('/').filter(Boolean);
              if (isLiveBackendConfigured) {
                const init = await callServerless<{
                  sessionUri: string;
                  reservationId: string;
                  parentFolderId?: string | null;
                }>(
                  'google-init-upload',
                  {
                    body: {
                      accountId: chosen.id,
                      filename: currentItem.filename,
                      mimeType: currentItem.mimeType,
                      fileSize: requiredBytes,
                      folderSegments,
                      origin: window.location.origin,
                      encrypted,
                      encryptionSalt: encryptionMetadata?.salt,
                      encryptionNoncePrefix: encryptionMetadata?.noncePrefix,
                    },
                  }
                );
                activeSessionUri = init.sessionUri;
                reservationId = init.reservationId;
                activeDriveParentId = init.parentFolderId || undefined;
              } else {
                const accessToken = await getBrowserGoogleAccessToken(
                  chosen.googleAccountId,
                  chosen.googleEmail
                );
                const init = await beginBrowserDriveUpload(
                  accessToken,
                  currentItem.filename,
                  currentItem.mimeType,
                  requiredBytes,
                  folderSegments,
                  encrypted,
                  encryptionMetadata
                );
                activeSessionUri = init.sessionUri;
                activeDriveParentId = init.parentFolderId;
              }
              activeReservationId = reservationId;
              await checkpointQueueItem(itemId, {
                sessionUri: activeSessionUri,
                reservationId,
                sessionOffset: 0,
                uploadClaimToken,
                accountId: chosen.id,
                accountEmail: chosen.googleEmail,
                sha256: hash,
                status: 'uploading',
                thumbnailBlob,
                driveParentId: activeDriveParentId,
                ...(encryptionMetadata
                  ? {
                      encryptionSalt: encryptionMetadata.salt,
                      encryptionNoncePrefix: encryptionMetadata.noncePrefix,
                    }
                  : {}),
              });
            }
            if (!googleFileId) {
              if (!currentItem.file) {
                throw new Error('Choose the original file to continue this upload.');
              }
              if (!activeSessionUri) throw new Error('Google Drive upload session was not created.');
              const result = await uploadFileResumable(
                currentItem.file,
                activeSessionUri,
                currentItem.sessionOffset ?? currentItem.bytesUploaded,
                {
                  signal: controller.signal,
                  onStatus: (message) => updateQueueItem(itemId, { status: 'retrying', notice: message }),
                  onOffset: (sessionOffset) => updateQueueItem(itemId, { sessionOffset }),
                  onProgress: (bytesUploaded, percent) => {
                    updateQueueItem(itemId, { status: 'uploading', bytesUploaded, progress: percent });
                  },
                },
                encrypted
                  ? {
                      uploadSize: requiredBytes,
                      chunkSize: 4 * 1024 * 1024,
                      transformChunk: (chunk, chunkIndex) =>
                        encryptFileChunk(encryptionKey!, encryptionMetadata!.noncePrefix, chunkIndex, chunk),
                      mapOffsetToFileBytes: (offset) =>
                        offset >= requiredBytes
                          ? currentItem.fileSize
                          : Math.floor(offset / (4 * 1024 * 1024)) * ENCRYPTED_PLAIN_CHUNK_SIZE,
                    }
                  : {}
              );
              googleFileId = result.googleFileId;
              activeGoogleFileId = googleFileId;
              await checkpointQueueItem(itemId, {
                googleFileId,
                sessionOffset: requiredBytes,
                status: 'uploading',
                uploadClaimToken,
              });
            }

            if (isLiveBackendConfigured) {
              const finalized = await callServerless<{ fileId: string; driveParentId?: string | null }>('google-finalize-upload', {
                body: {
                  accountId: chosen.id,
                  reservationId,
                  googleFileId,
                  filename: currentItem.filename,
                  virtualPath: currentItem.virtualPath,
                  fileSize: currentItem.fileSize,
                  mimeType: currentItem.mimeType,
                  category: currentItem.category,
                  sha256: hash,
                  claimToken: uploadClaimToken,
                  encrypted,
                  encryptionSalt: encryptionMetadata?.salt,
                  encryptionNoncePrefix: encryptionMetadata?.noncePrefix,
                },
              });
              if (!finalized.fileId) throw new Error('Upload metadata was not saved: the server returned no file ID.');
              storedFileId = finalized.fileId;
              activeDriveParentId = finalized.driveParentId || undefined;
            }
          } else {
            // Smooth, cancellable simulated upload for interactive preview mode
            const steps = 12;
            const startStep = Math.floor((currentItem.progress / 100) * steps);
            for (let s = startStep + 1; s <= steps; s++) {
              if (controller.signal.aborted) {
                throw new DOMException('Upload paused', 'AbortError');
              }
              await new Promise((r) => setTimeout(r, 140));
              const pct = Math.min(100, Math.round((s / steps) * 100));
              const uploaded = Math.round((pct / 100) * currentItem.fileSize);
              updateQueueItem(itemId, {
                progress: pct,
                bytesUploaded: uploaded,
                status: 'uploading',
              });
            }
            googleFileId = `demo-drive-${crypto.randomUUID().slice(0, 8)}`;
          }

          // Success: commit metadata and update account quota
          const newFile: StoredFile = {
            id: storedFileId || crypto.randomUUID(),
            filename: currentItem.filename,
            virtualPath: currentItem.virtualPath,
            fileSize: currentItem.fileSize,
            mimeType: currentItem.mimeType,
            category: currentItem.category,
            sha256: hash!,
            accountId: chosen.id,
            accountEmail: chosen.googleEmail,
            googleFileId,
            driveParentId: activeDriveParentId,
            storageTarget: currentItem.storageTarget,
            uploadStatus: 'completed',
            encrypted,
            encryptionSalt: encryptionMetadata?.salt,
            encryptionNoncePrefix: encryptionMetadata?.noncePrefix,
            thumbnailBlob,
            previewColor:
              currentItem.category === 'photo' || currentItem.category === 'video'
                ? PREVIEW_GRADIENTS[Math.floor(Math.random() * PREVIEW_GRADIENTS.length)]
                : undefined,
            createdAt: new Date().toISOString(),
          };

          if (thumbnailBlob && googleFileId) {
            try {
              await saveThumbnailBlob(`${chosen.id}:${googleFileId}`, thumbnailBlob);
              if (isLiveBackendConfigured && supabase && storedFileId) {
                const { data: sessionData } = await supabase.auth.getSession();
                const userId = sessionData.session?.user.id;
                if (!userId) throw new Error('CloudPool session expired before thumbnail storage.');
                await uploadThumbnail(userId, storedFileId, thumbnailBlob);
              }
            } catch (err) {
              pushToast(
                err instanceof Error ? `Photo uploaded, but its thumbnail could not be cached: ${err.message}` : 'Photo uploaded, but its thumbnail could not be cached.',
                'warning'
              );
            }
          }
          setFiles((prev) => [newFile, ...prev]);
          setAccounts((prev) =>
            prev.map((a) => {
              if (a.id !== chosen.id) return a;
              const nextUsed = a.usedBytes + requiredBytes;
              const nextAvail = Math.max(0, a.totalBytes - nextUsed);
              return {
                ...a,
                usedBytes: nextUsed,
                availableBytes: nextAvail,
                reservedBytes: (isLiveBackendConfigured && reservationId) || localReservationHeld
                  ? Math.max(0, a.reservedBytes - requiredBytes)
                  : a.reservedBytes,
                usageInDriveBytes: a.usageInDriveBytes + requiredBytes,
                status: nextAvail <= 0 ? 'full' : a.status,
                lastSyncedAt: new Date().toISOString(),
                ...recordAccountSuccess(),
              };
            })
          );

          if (settingsRef.current.storageStrategy === 'round_robin') {
            setSettings((prev) => ({ ...prev, roundRobinIndex: prev.roundRobinIndex + 1 }));
          }

          updateQueueItem(itemId, {
            status: 'completed',
            progress: 100,
            bytesUploaded: currentItem.fileSize,
            sessionUri: undefined,
            reservationId: undefined,
            sessionOffset: undefined,
            googleFileId: undefined,
            uploadClaimToken: undefined,
            notice: `Uploaded to ${chosen.googleEmail}`,
          });
          completed = true;
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            const abortReason = abortReasonsRef.current.get(itemId);
            abortReasonsRef.current.delete(itemId);
            if (abortReason === 'cancel') {
              if ((reservationId || uploadClaimToken) && isLiveBackendConfigured) {
                await callServerless('google-release-upload', {
                  body: { reservationId, claimToken: uploadClaimToken },
                }).catch((releaseErr) =>
                  pushToast(releaseErr instanceof Error ? releaseErr.message : 'Could not release upload reservation.', 'error')
                );
              }
              setAccounts((prev) =>
                prev.map((a) =>
                  a.id === chosen.id ? { ...a, reservedBytes: Math.max(0, a.reservedBytes - requiredBytes) } : a
                )
              );
              updateQueueItem(itemId, {
                sessionUri: undefined,
                reservationId: undefined,
                sessionOffset: undefined,
                uploadClaimToken: undefined,
              });
              localReservationHeld = false;
              activeSessionUri = undefined;
              activeReservationId = undefined;
            }
            return; // Pause/cancel already updated state
          }

          const code = (err as { code?: string }).code;
          const failureKind: DriveFailureKind | undefined =
            (err as { kind?: DriveFailureKind }).kind ?? failureKindFromCode(code);
          lastErrorMsg = err instanceof Error ? err.message : 'Upload failed';
          if (reservationId && isLiveBackendConfigured) {
            await callServerless('google-release-upload', {
              body: { reservationId },
            }).catch((releaseErr) =>
              pushToast(releaseErr instanceof Error ? releaseErr.message : 'Could not release upload reservation.', 'error')
            );
          }
          const accountPatch = failureKind ? recordAccountFailure(chosen, failureKind) : {};
          const releaseReservation = (isLiveBackendConfigured && reservationId) || localReservationHeld;
          setAccounts((prev) =>
            prev.map((a) =>
              a.id === chosen.id
                ? {
                    ...a,
                    ...accountPatch,
                    reservedBytes: releaseReservation
                      ? Math.max(0, a.reservedBytes - requiredBytes)
                      : a.reservedBytes,
                  }
                : a
            )
          );
          updateQueueItem(itemId, { sessionUri: undefined, reservationId: undefined, sessionOffset: undefined });
          activeSessionUri = undefined;
          activeReservationId = undefined;

          if (isAccountLevelFailure(code)) {
            if (activeGoogleFileId) {
              updateQueueItem(itemId, {
                status: 'failed',
                error: lastErrorMsg,
                attempts: currentItem.attempts + 1,
              });
              return;
            }
            if (encrypted) {
              encryptionMetadata = createFileEncryptionMetadata();
              if (!uploadPassphrase) {
                updateQueueItem(itemId, {
                  status: 'failed',
                  error: 'Encryption passphrase was cleared during account failover.',
                });
                return;
              }
              try {
                encryptionKey = await deriveFileEncryptionKey(uploadPassphrase, encryptionMetadata);
                updateQueueItem(itemId, {
                  encryptionSalt: encryptionMetadata.salt,
                  encryptionNoncePrefix: encryptionMetadata.noncePrefix,
                });
              } catch (encryptionErr) {
                updateQueueItem(itemId, {
                  status: 'failed',
                  error: encryptionErr instanceof Error
                    ? encryptionErr.message
                    : 'Could not prepare encryption for account failover.',
                });
                return;
              }
            }
            excludedIds.push(chosen.id);
            pushToast(`${chosen.displayName}: ${lastErrorMsg} Trying the next account...`, 'warning');
            continue;
          }

          if (uploadClaimToken && !activeGoogleFileId && isLiveBackendConfigured) {
            await callServerless('google-release-upload', { body: { claimToken: uploadClaimToken } }).catch(
              (releaseErr) =>
                pushToast(
                  releaseErr instanceof Error ? releaseErr.message : 'Could not release duplicate-protection claim.',
                  'error'
                )
            );
            uploadClaimToken = undefined;
          }
          updateQueueItem(itemId, {
            status: 'failed',
            error: lastErrorMsg,
            attempts: currentItem.attempts + 1,
            uploadClaimToken,
          });
          return;
        } finally {
          abortControllersRef.current.delete(itemId);
        }
      }
    },
    [checkpointQueueItem, pushToast, updateQueueItem]
  );

  // Queue worker
  useEffect(() => {
    if (!isOnline || processingRef.current) return;
    const nextQueued = queue.find((item) => item.status === 'queued');
    if (!nextQueued) return;

    processingRef.current = true;
    processItem(nextQueued.id).finally(() => {
      processingRef.current = false;
      // Trigger next cycle naturally via state change
      setQueue((prev) => [...prev]);
    });
  }, [queue, isOnline, processItem]);

  const hasActiveUpload = queue.some(
    (item) => item.status === 'hashing' || item.status === 'uploading' || item.status === 'retrying'
  );
  useEffect(() => {
    if (!hasActiveUpload || !('wakeLock' in navigator) || (!isLiveBackendConfigured && !isLocalGoogleMode)) return;
    type WakeLockSentinelLike = {
      release(): Promise<void>;
      addEventListener(type: 'release', listener: () => void): void;
    };
    const wakeLockNavigator = navigator as Navigator & {
      wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> };
    };
    let sentinel: WakeLockSentinelLike | undefined;
    let disposed = false;
    let requesting = false;
    const acquire = async () => {
      if (disposed || document.visibilityState !== 'visible' || sentinel || requesting) return;
      requesting = true;
      try {
        const acquired = await wakeLockNavigator.wakeLock?.request('screen');
        if (!acquired) return;
        if (disposed) {
          void acquired.release();
          return;
        }
        sentinel = acquired;
        acquired.addEventListener('release', () => {
          if (sentinel === acquired) sentinel = undefined;
        });
      } catch {
        pushToast('Screen wake lock was unavailable; keep the screen awake during large uploads.', 'warning');
      } finally {
        requesting = false;
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void acquire();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    void acquire();
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (sentinel) void sentinel.release();
    };
  }, [hasActiveUpload, pushToast]);

  const enqueueFiles = useCallback(
    async (incoming: FileList | File[], target?: StorageTarget) => {
      const list = Array.from(incoming);
      if (list.length === 0) return;
      if (settingsRef.current.encryptUploads && !isLiveBackendConfigured && !isLocalGoogleMode) {
        pushToast('Client-side encryption is available only when connected to real Google Drive.', 'error');
        return;
      }
      if (settingsRef.current.encryptUploads && !encryptionPassphraseRef.current) {
        pushToast('Enter the session encryption passphrase in Settings before adding files.', 'error');
        return;
      }
      if (settingsRef.current.encryptUploads && encryptionPassphraseRef.current.length < 12) {
        pushToast('The encryption passphrase must be at least 12 characters.', 'error');
        return;
      }

      const selectedTarget = target || settingsRef.current.defaultTarget;
      const newItems: UploadQueueItem[] = [];
      const preparedFiles: File[] = [];
      let savedBytes = 0;
      for (const original of list) {
        if (!settingsRef.current.storageSaver) {
          preparedFiles.push(original);
          continue;
        }
        try {
          const prepared = await compressImageForStorage(original);
          preparedFiles.push(prepared);
          savedBytes += original.size - prepared.size;
        } catch (err) {
          pushToast(
            err instanceof Error
              ? `Storage Saver skipped ${original.name}: ${err.message}`
              : `Storage Saver skipped ${original.name}.`,
            'warning'
          );
          preparedFiles.push(original);
        }
      }

      for (const file of preparedFiles) {
        if (file.size > MAX_SINGLE_FILE_BYTES) {
          pushToast(`${file.name} exceeds the 50 GB single-file limit.`, 'error');
          continue;
        }
        const safeName = validateFilename(file.name);
        const mimeType = file.type || 'application/octet-stream';
        const category = detectCategory(mimeType, safeName);
        const virtualPath = buildVirtualPath(
          category,
          new Date(),
          settingsRef.current.organizeFolders,
          settingsRef.current.rootFolderName
        );
        newItems.push({
          id: crypto.randomUUID(),
          file,
          filename: safeName,
          fileSize: file.size,
          mimeType,
          category,
          storageTarget: selectedTarget,
          virtualPath,
          status: 'queued',
          encrypted: settingsRef.current.encryptUploads,
          progress: 0,
          bytesUploaded: 0,
          attempts: 0,
          fileLastModified: file.lastModified,
          createdAt: new Date().toISOString(),
        });
      }

      if (newItems.length > 0) {
        setQueue((prev) => [...newItems, ...prev]);
        pushToast(
          `Added ${newItems.length} ${newItems.length === 1 ? 'item' : 'items'} to upload queue.`,
          'info'
        );
        if (savedBytes > 0) {
          pushToast(`Storage Saver reduced the selected images by ${formatBytes(savedBytes)}.`, 'success');
        }
      }
    },
    [pushToast]
  );

  useEffect(() => {
    if (isLiveBackendConfigured && (!authReady || !userEmail)) return;
    consumeSharedFiles()
      .then((sharedFiles) => {
        if (sharedFiles.length === 0) return;
        void enqueueFiles(sharedFiles, 'google_drive');
        setActiveTab('uploads');
        pushToast(`Received ${sharedFiles.length} file${sharedFiles.length === 1 ? '' : 's'} from Android Share.`, 'success');
      })
      .catch((err) =>
        pushToast(err instanceof Error ? err.message : 'Could not import shared files.', 'error')
      );
  }, [authReady, enqueueFiles, isLiveBackendConfigured, pushToast, userEmail]);

  // One-tap demo showing multi-account automatic failover (e.g. 500 MB video skips Account 1 with 200 MB free!)
  const enqueueSimulatedBatch = useCallback(() => {
    const samples: Array<{ name: string; size: number; mime: string }> = [
      { name: 'IMG_20261221_city.jpg', size: 12 * MB, mime: 'image/jpeg' },
      { name: 'VID_20261221_drone_4k.mp4', size: 500 * MB, mime: 'video/mp4' },
      { name: 'Vacation_Docs.pdf', size: 8 * MB, mime: 'application/pdf' },
    ];
    const newItems: UploadQueueItem[] = samples.map((s) => {
      const category = detectCategory(s.mime, s.name);
      return {
        id: crypto.randomUUID(),
        filename: s.name,
        fileSize: s.size,
        mimeType: s.mime,
        category,
        storageTarget: 'google_drive',
        virtualPath: buildVirtualPath(
          category,
          new Date(),
          settingsRef.current.organizeFolders,
          settingsRef.current.rootFolderName
        ),
        status: 'queued',
        progress: 0,
        bytesUploaded: 0,
        attempts: 0,
        createdAt: new Date().toISOString(),
      };
    });
    setQueue((prev) => [...newItems, ...prev]);
    setActiveTab('uploads');
    pushToast('Queued demo batch — watch the 500 MB video skip full accounts!', 'info');
  }, [pushToast]);

  const pauseUpload = useCallback(
    (id: string) => {
      abortReasonsRef.current.set(id, 'pause');
      abortControllersRef.current.get(id)?.abort();
      updateQueueItem(id, { status: 'paused', notice: 'Paused by user' });
    },
    [updateQueueItem]
  );

  const resumeUpload = useCallback(
    (id: string) => {
      abortReasonsRef.current.delete(id);
      const item = queueRef.current.find((entry) => entry.id === id);
      updateQueueItem(id, {
        status:
          (isLiveBackendConfigured || isLocalGoogleMode) && !item?.file && !item?.googleFileId
            ? 'needs_file'
            : 'queued',
        error: undefined,
        notice: item?.file ? 'Resuming...' : 'Choose the original file to resume.',
      });
    },
    [updateQueueItem]
  );

  const retryUpload = useCallback(
    (id: string) => {
      abortReasonsRef.current.delete(id);
      const item = queueRef.current.find((entry) => entry.id === id);
      updateQueueItem(id, {
        status:
          (isLiveBackendConfigured || isLocalGoogleMode) && !item?.file && !item?.googleFileId
            ? 'needs_file'
            : 'queued',
        error: undefined,
        notice: item?.file ? 'Retrying...' : 'Choose the original file to retry.',
      });
    },
    [updateQueueItem]
  );

  const cancelUpload = useCallback(
    (id: string) => {
      const item = queueRef.current.find((entry) => entry.id === id);
      if (abortControllersRef.current.has(id)) abortReasonsRef.current.set(id, 'cancel');
      else if (['hashing', 'retrying', 'uploading'].includes(item?.status || '')) {
        abortReasonsRef.current.set(id, 'cancel');
      }
      if (
        !abortControllersRef.current.has(id) &&
        isLiveBackendConfigured &&
        (item?.reservationId || item?.uploadClaimToken)
      ) {
        callServerless('google-release-upload', {
          body: { reservationId: item?.reservationId, claimToken: item?.uploadClaimToken },
        })
          .then(() => {
            if (!item?.reservationId) return;
            const reservedBytes = item.encrypted ? encryptedFileSize(item.fileSize) : item.fileSize;
            setAccounts((prev) =>
              prev.map((account) =>
                account.id === item.accountId
                  ? { ...account, reservedBytes: Math.max(0, account.reservedBytes - reservedBytes) }
                  : account
              )
            );
          })
          .catch((err) =>
            pushToast(err instanceof Error ? err.message : 'Could not release upload reservation.', 'error')
          );
      }
      if (!abortControllersRef.current.has(id) && !isLiveBackendConfigured && item?.sessionUri) {
        const reservedBytes = item.encrypted ? encryptedFileSize(item.fileSize) : item.fileSize;
        setAccounts((prev) =>
          prev.map((account) =>
            account.id === item.accountId
              ? { ...account, reservedBytes: Math.max(0, account.reservedBytes - reservedBytes) }
              : account
          )
        );
      }
      abortControllersRef.current.get(id)?.abort();
      updateQueueItem(id, {
        status: 'cancelled',
        notice: 'Cancelled',
        sessionUri: undefined,
        reservationId: undefined,
        sessionOffset: undefined,
        uploadClaimToken: undefined,
      });
    },
    [pushToast, updateQueueItem]
  );

  const clearFinishedQueue = useCallback(() => {
    setQueue((prev) =>
      prev.filter((i) => !['completed', 'duplicate', 'cancelled'].includes(i.status))
    );
  }, []);

  const refreshAccount = useCallback(
    async (accountId?: string) => {
      if (isLiveBackendConfigured) {
        try {
          await callServerless('google-sync-quota', { body: { accountId } });
          await loadLiveData();
          pushToast('Storage quotas synced with Google Drive.', 'success');
        } catch (err) {
          pushToast(err instanceof Error ? err.message : 'Failed to sync storage.', 'error');
        }
        return;
      }

      if (isLocalGoogleMode) {
        const targets = accountsRef.current.filter((account) => !accountId || account.id === accountId);
        try {
          const refreshed = await Promise.all(
            targets.map(async (account) => {
              const token = await getBrowserGoogleAccessToken(
                account.googleAccountId,
                account.googleEmail,
                Boolean(accountId)
              );
              return readBrowserDriveAccount(token, account.googleAccountId, account.priorityOrder);
            })
          );
          setAccounts((previous) =>
            previous.map((account) => refreshed.find((next) => next.id === account.id) || account)
          );
          pushToast('Storage quotas synced with Google Drive.', 'success');
        } catch (err) {
          pushToast(
            err instanceof Error
              ? err.message
              : 'Could not refresh quota. Reconnect accounts individually if their tokens expired.',
            'error'
          );
        }
        return;
      }

      setAccounts((prev) =>
        prev.map((a) =>
          !accountId || a.id === accountId ? { ...a, lastSyncedAt: new Date().toISOString() } : a
        )
      );
      pushToast('Storage quota refreshed.', 'success');
    },
    [loadLiveData, pushToast]
  );

  const connectGoogleAccount = useCallback(
    async (includePhotosScope = false) => {
      if (isLiveBackendConfigured) {
        try {
          const { url } = await callServerless<{ url: string }>('google-oauth-start', {
            body: { includePhotosScope },
          });
          window.location.href = url;
        } catch (err) {
          pushToast(err instanceof Error ? err.message : 'Could not start Google OAuth.', 'error');
        }
        return;
      }

      if (isLocalGoogleMode) {
        try {
          const { profile, accessToken } = await connectBrowserGoogleAccount();
          const account = await readBrowserDriveAccount(accessToken, profile.sub, accountsRef.current.length);
          setAccounts((previous) => {
            const existing = previous.find((item) => item.googleAccountId === profile.sub);
            if (existing) {
              return previous.map((item) =>
                item.googleAccountId === profile.sub
                  ? { ...account, priorityOrder: existing.priorityOrder }
                  : item
              );
            }
            return [...previous, account];
          });
          pushToast(`Connected ${account.googleEmail} in local-first mode.`, 'success');
        } catch (err) {
          pushToast(err instanceof Error ? err.message : 'Could not connect Google account.', 'error');
        }
        return;
      }

      const nextIndex = accountsRef.current.length + 1;
      const newAcc: ConnectedAccount = {
        id: `acc-${crypto.randomUUID().slice(0, 6)}`,
        googleEmail: `cloudpool.extra${nextIndex}@gmail.com`,
        googleAccountId: `google-sub-${Date.now()}`,
        displayName: `Account ${nextIndex}`,
        scopes: [
          'openid',
          'email',
          'profile',
          'https://www.googleapis.com/auth/drive.file',
          ...(includePhotosScope ? ['https://www.googleapis.com/auth/photoslibrary.appendonly'] : []),
        ],
        photosModeEnabled: includePhotosScope,
        status: 'connected',
        priorityOrder: accountsRef.current.length,
        totalBytes: 15 * GB,
        usedBytes: 1.4 * GB,
        availableBytes: 13.6 * GB,
        reservedBytes: 0,
        usageInDriveBytes: 1.4 * GB,
        usageInTrashBytes: 0,
        lastSyncedAt: new Date().toISOString(),
      };
      setAccounts((prev) => [...prev, newAcc]);
      pushToast(`Connected ${newAcc.googleEmail} (+15 GB pool capacity, demo mode).`, 'success');
    },
    [pushToast]
  );

  const disconnectAccount = useCallback(
    async (accountId: string) => {
      if (isLiveBackendConfigured) {
        try {
          await callServerless('google-disconnect-account', { body: { accountId } });
          await loadLiveData();
          pushToast('Google account disconnected and token revoked.', 'success');
        } catch (err) {
          pushToast(err instanceof Error ? err.message : 'Failed to disconnect account.', 'error');
        }
        return;
      }

      if (isLocalGoogleMode) {
        const account = accountsRef.current.find((item) => item.id === accountId);
        if (account) forgetBrowserGoogleAccount(account.googleAccountId);
        setAccounts((prev) => prev.filter((a) => a.id !== accountId));
        pushToast('Google account removed from this device. Existing Drive files are unchanged.', 'info');
        return;
      }

      setAccounts((prev) => prev.filter((a) => a.id !== accountId));
      pushToast('Google account disconnected. Files remain safe in Google Drive.', 'info');
    },
    [loadLiveData, pushToast]
  );

  const reconnectAccount = useCallback(
    async (accountId: string) => {
      if (isLiveBackendConfigured) {
        const target = accountsRef.current.find((a) => a.id === accountId);
        await connectGoogleAccount(target?.photosModeEnabled ?? false);
        return;
      }

      if (isLocalGoogleMode) {
        const account = accountsRef.current.find((item) => item.id === accountId);
        if (!account) return;
        try {
          const token = await getBrowserGoogleAccessToken(
            account.googleAccountId,
            account.googleEmail,
            true
          );
          const refreshed = await readBrowserDriveAccount(
            token,
            account.googleAccountId,
            account.priorityOrder
          );
          setAccounts((prev) => prev.map((a) => (a.id === accountId ? refreshed : a)));
          pushToast('Google account reconnected.', 'success');
        } catch (err) {
          pushToast(err instanceof Error ? err.message : 'Could not reconnect Google account.', 'error');
        }
        return;
      }

      setAccounts((prev) =>
        prev.map((a) =>
          a.id === accountId
            ? { ...a, status: a.availableBytes > 0 ? 'connected' : 'full', lastError: undefined }
            : a
        )
      );
      pushToast('Account reconnected successfully.', 'success');
    },
    [connectGoogleAccount, pushToast]
  );

  const simulateAccountExpired = useCallback(
    (accountId: string) => {
      setAccounts((prev) =>
        prev.map((a) =>
          a.id === accountId
            ? {
                ...a,
                status: 'expired',
                lastError: 'Google account authentication expired.',
              }
            : a
        )
      );
      pushToast('Simulated expired auth — allocator will now skip this account.', 'warning');
    },
    [pushToast]
  );

  const deleteFileMetadata = useCallback(
    async (fileId: string, action: 'catalog' | 'trash' = 'catalog') => {
      const file = filesRef.current.find((entry) => entry.id === fileId);
      if (!file) return;
      if (action === 'trash') {
        if (!file.googleFileId) {
          pushToast('This catalog entry has no Google Drive file to move to Trash.', 'error');
          return;
        }
        try {
          if (isLiveBackendConfigured) {
            await callServerless('google-trash-file', { body: { fileId } });
          } else if (isLocalGoogleMode) {
            const account = accountsRef.current.find((entry) => entry.id === file.accountId);
            if (!account) throw new Error('The Google account for this file is no longer connected.');
            const token = await getBrowserGoogleAccessToken(account.googleAccountId, account.googleEmail);
            await trashBrowserDriveFile(token, file.googleFileId);
          } else {
            throw new Error('Moving files to Drive Trash requires a connected Google account.');
          }
        } catch (err) {
          pushToast(err instanceof Error ? err.message : 'Could not move file to Drive Trash.', 'error');
          return;
        }
      } else if (isLiveBackendConfigured && supabase) {
        const { error } = await supabase
          .from('uploaded_files')
          .update({ upload_status: 'deleted' })
          .eq('id', fileId);
        if (error) {
          pushToast('Could not remove file from catalog.', 'error');
          return;
        }
      }
      if (file?.googleFileId) {
        try {
          await deleteThumbnailBlob(`${file.accountId}:${file.googleFileId}`);
        } catch (err) {
          pushToast(
            err instanceof Error ? `File removed from catalog, but its thumbnail cache could not be cleared: ${err.message}` : 'File removed from catalog, but its thumbnail cache could not be cleared.',
            'warning'
          );
        }
      }
      if (isLiveBackendConfigured && supabase) {
        const { data: sessionData } = await supabase.auth.getSession();
        const userId = sessionData.session?.user.id;
        if (userId) {
          try {
            await removeStoredThumbnail(userId, fileId);
          } catch (err) {
            pushToast(
              err instanceof Error
                ? `Catalog entry removed, but the thumbnail could not be deleted: ${err.message}`
                : 'Catalog entry removed, but the thumbnail could not be deleted.',
              'warning'
            );
          }
        }
      }
      setFiles((prev) => prev.filter((f) => f.id !== fileId));
      pushToast(action === 'trash' ? 'File moved to Google Drive Trash and removed from the catalog.' : 'Removed from unified catalog.', 'info');
    },
    [pushToast]
  );

  const scanCloudPoolFolder = useCallback(async () => {
    if (isLiveBackendConfigured) {
      const allChanges: Array<{ fileId: string; type: string }> = [];
      const allErrors: Array<{ fileId: string; message: string }> = [];
      let scanned = 0;
      let afterId: string | undefined;
      while (true) {
        const page = await callServerless<{
          scanned: number;
          hasMore: boolean;
          nextCursor: string | null;
          changes: Array<{ fileId: string; type: string }>;
          errors: Array<{ fileId: string; message: string }>;
        }>('google-scan-drive-folder', { body: { afterId } });
        allChanges.push(...page.changes);
        allErrors.push(...page.errors);
        scanned += page.scanned;
        afterId = page.nextCursor || undefined;
        if (!page.hasMore || page.scanned === 0 || !afterId) break;
      }
      const deletedChanges = allChanges.filter((change) => change.type === 'deleted');
      for (const change of deletedChanges) {
        const file = filesRef.current.find((entry) => entry.id === change.fileId);
        if (file?.googleFileId) {
          await deleteThumbnailBlob(`${file.accountId}:${file.googleFileId}`).catch((err) => {
            allErrors.push({
              fileId: file.id,
              message: err instanceof Error ? `Could not clear thumbnail cache: ${err.message}` : 'Could not clear thumbnail cache.',
            });
          });
        }
        if (supabase) {
          const { data: sessionData } = await supabase.auth.getSession();
          const userId = sessionData.session?.user.id;
          if (userId) {
            await removeStoredThumbnail(userId, change.fileId).catch((err) => {
              allErrors.push({
                fileId: change.fileId,
                message: err instanceof Error ? `Could not remove stored thumbnail: ${err.message}` : 'Could not remove stored thumbnail.',
              });
            });
          }
        }
      }
      await loadLiveData();
      const deleted = deletedChanges.length;
      const updated = allChanges.length - deleted;
      pushToast(
        `Drive scan complete: ${scanned} files checked, ${deleted} missing/trashed, ${updated} changed${allErrors.length ? `, ${allErrors.length} issue(s); ${allErrors[0].message}` : ''}.`,
        allErrors.length ? 'warning' : 'success'
      );
      return;
    }

    if (!isLocalGoogleMode) {
      pushToast('Drive scanning is available after connecting real Google accounts.', 'warning');
      return;
    }

    const updatedFiles: StoredFile[] = [];
    const scanned = filesRef.current.length;
    let deleted = 0;
    let changed = 0;
    const errors: string[] = [];
    for (const file of filesRef.current) {
      if (!file.googleFileId) {
        updatedFiles.push(file);
        continue;
      }
      const account = accountsRef.current.find((entry) => entry.id === file.accountId);
      if (!account) {
        updatedFiles.push(file);
        continue;
      }
      try {
        const token = await getBrowserGoogleAccessToken(account.googleAccountId, account.googleEmail);
        const remote = await inspectBrowserDriveFile(token, file.googleFileId);
        if (!remote || remote.trashed) {
          deleted += 1;
          await deleteThumbnailBlob(`${file.accountId}:${file.googleFileId}`).catch((err) =>
            pushToast(err instanceof Error ? `Could not clear thumbnail cache: ${err.message}` : 'Could not clear thumbnail cache.', 'warning')
          );
          continue;
        }
        const parentId = remote.parents?.[0];
        const moved = Boolean(file.driveParentId && parentId && file.driveParentId !== parentId);
        const virtualPath = moved
          ? await readBrowserDriveFolderPath(token, parentId)
          : file.virtualPath;
        const filename = !file.encrypted && remote.name ? remote.name : file.filename;
        if (moved || filename !== file.filename) changed += 1;
        updatedFiles.push({
          ...file,
          filename,
          virtualPath,
          driveParentId: parentId || undefined,
        });
      } catch (err) {
        errors.push(err instanceof Error ? err.message : 'Drive file check failed');
        updatedFiles.push(file);
      }
    }
    setFiles(updatedFiles);
    pushToast(
      `Drive scan complete: ${scanned} files checked, ${deleted} missing/trashed, ${changed} changed${errors.length ? `, ${errors.length} issue(s); ${errors[0]}` : ''}.`,
      errors.length ? 'warning' : 'success'
    );
  }, [loadLiveData, pushToast]);

  const importGooglePhotosPicker = useCallback(
    async (openPicker: (url: string) => void) => {
      if (!isLiveBackendConfigured && !isLocalGoogleMode) {
        throw new Error('Google Photos import requires a connected real Google account.');
      }
      const accessToken = await requestGoogleAccessToken(PICKER_SCOPE);
      const transferItem = isLiveBackendConfigured
        ? async (item: PickedItemInfo): Promise<TransferOutcome> => {
            try {
              const result = await callServerless<{ outcome: 'transferred' | 'duplicate' | 'busy' }>(
                'google-photos-transfer',
                {
                  body: {
                    baseUrl: item.baseUrl,
                    filename: item.filename,
                    mimeType: item.mimeType,
                    photosAccessToken: accessToken,
                  },
                }
              );
              return result.outcome;
            } catch {
              return 'fallback';
            }
          }
        : undefined;
      const result = await importFromGooglePhotosPicker(
        accessToken,
        openPicker,
        async (file) => {
          await enqueueFiles([file], 'google_drive');
          setActiveTab('uploads');
        },
        (message) => {
          const progress = message.match(/\((\d+)\/(\d+)\)/);
          const complete = progress && progress[1] === progress[2];
          if (!progress || progress[1] === '1' || complete || Number(progress[1]) % 10 === 0) {
            pushToast(message, 'info');
          }
        },
        transferItem
      );
      if (result.transferred + result.duplicates + result.queued === 0) {
        pushToast('No Google Photos items were selected.', 'info');
        return;
      }
      if (result.transferred > 0) await loadLiveData();
      if (result.queued > 0) setActiveTab('uploads');
      pushToast(
        `Google Photos import: ${result.transferred} copied directly to Drive (no phone upload), ${result.duplicates} already backed up, ${result.queued} queued for upload.`,
        'success'
      );
    },
    [enqueueFiles, loadLiveData, pushToast]
  );

  const getFileAccess = useCallback(
    async (file: StoredFile): Promise<GoogleFileAccess> => {
      if (!file.googleFileId) throw new Error('This catalog entry has no Google Drive file ID.');
      if (isLiveBackendConfigured) {
        return callServerless<GoogleFileAccess>('google-get-download-url', { body: { fileId: file.id } });
      }
      if (isLocalGoogleMode) {
        const account = accountsRef.current.find((item) => item.id === file.accountId);
        if (!account) throw new Error('The Google account for this file is no longer connected.');
        return {
          accessToken: await getBrowserGoogleAccessToken(account.googleAccountId, account.googleEmail),
          googleFileId: file.googleFileId,
        };
      }
      throw new Error('File downloads are available after connecting a real Google account.');
    },
    []
  );

  const getFilePassphrase = useCallback(
    (file: StoredFile): string | undefined => {
      if (!file.encrypted) return undefined;
      const current = encryptionPassphraseRef.current;
      const passphrase = current || window.prompt(`Enter the passphrase for ${file.filename}`);
      if (!passphrase) return undefined;
      if (passphrase.length < 12) throw new Error('The passphrase must be at least 12 characters.');
      if (!current) setEncryptionPassphrase(passphrase);
      return passphrase;
    },
    [setEncryptionPassphrase]
  );

  const getFileBlob = useCallback(
    async (fileId: string): Promise<Blob> => {
      const file = filesRef.current.find((item) => item.id === fileId);
      if (!file) throw new Error('File not found in the unified catalog.');
      const passphrase = getFilePassphrase(file);
      if (file.encrypted && !passphrase) throw new Error('A passphrase is required to decrypt this file.');
      const access = await getFileAccess(file);
      const downloaded = await fetchDriveFileBlob(access, file);
      if (!file.encrypted) return downloaded;
      if (!passphrase) throw new Error('A passphrase is required to decrypt this file.');
      if (!file.encryptionSalt || !file.encryptionNoncePrefix) {
        throw new Error('A passphrase is required to decrypt this file.');
      }
      return decryptFileBlob(
        downloaded,
        passphrase,
        { salt: file.encryptionSalt, noncePrefix: file.encryptionNoncePrefix },
        file.mimeType
      );
    },
    [getFileAccess, getFilePassphrase]
  );

  const loadPhotoThumbnail = useCallback(async (fileId: string): Promise<Blob | null> => {
    const file = filesRef.current.find((item) => item.id === fileId);
    if (!file || file.category !== 'photo' || !file.googleFileId) return null;
    if (file.thumbnailBlob) return file.thumbnailBlob;

    const cacheKey = `${file.accountId}:${file.googleFileId}`;
    const cached = await loadThumbnailBlob(cacheKey);
    if (cached) {
      setFiles((previous) =>
        previous.map((entry) => (entry.id === fileId ? { ...entry, thumbnailBlob: cached } : entry))
      );
      return cached;
    }

    if (!isLiveBackendConfigured || !supabase) return null;
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) throw sessionError;
    const userId = sessionData.session?.user.id;
    if (!userId) throw new Error('Sign in to load this photo thumbnail.');
    const thumbnail = await downloadThumbnail(userId, file.id);
    if (!thumbnail) return null;
    await saveThumbnailBlob(cacheKey, thumbnail);
    setFiles((previous) =>
      previous.map((entry) => (entry.id === fileId ? { ...entry, thumbnailBlob: thumbnail } : entry))
    );
    return thumbnail;
  }, []);

  const downloadFile = useCallback(
    async (fileId: string) => {
      const file = filesRef.current.find((item) => item.id === fileId);
      if (!file) throw new Error('File not found in the unified catalog.');

      type FileWritable = { write(data: Uint8Array): Promise<void>; close(): Promise<void>; abort(reason?: unknown): Promise<void> };
      type FileHandle = { createWritable(): Promise<FileWritable> };
      const pickerWindow = window as Window & {
        showSaveFilePicker?: (options: { suggestedName: string }) => Promise<FileHandle>;
      };
      const handle = pickerWindow.showSaveFilePicker
        ? await pickerWindow.showSaveFilePicker({ suggestedName: file.filename })
        : undefined;
      const access = await getFileAccess(file);
      const passphrase = getFilePassphrase(file);
      if (file.encrypted && !passphrase) throw new Error('A passphrase is required to decrypt this file.');
      if (file.encrypted && (!file.encryptionSalt || !file.encryptionNoncePrefix)) {
        throw new Error('Encryption metadata is missing for this file.');
      }

      if (handle) {
        const writer: DownloadWriter = await handle.createWritable();
        await streamDriveFileToWriter(access, file, writer, passphrase);
        return;
      }

      const blob = await fetchDriveFileBlob(access, file);
      let output = blob;
      if (file.encrypted) {
        if (!passphrase || !file.encryptionSalt || !file.encryptionNoncePrefix) {
          throw new Error('Encryption passphrase or metadata is missing for this file.');
        }
        output = await decryptFileBlob(
          blob,
          passphrase,
          { salt: file.encryptionSalt, noncePrefix: file.encryptionNoncePrefix },
          file.mimeType
        );
      }
      const url = URL.createObjectURL(output);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = file.filename;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
    [getFileAccess, getFilePassphrase]
  );

  const moveAccountPriority = useCallback((accountId: string, direction: 'up' | 'down') => {
    const sorted = [...accountsRef.current].sort((a, b) => a.priorityOrder - b.priorityOrder);
    const idx = sorted.findIndex((a) => a.id === accountId);
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (idx < 0 || swapIdx < 0 || swapIdx >= sorted.length) return;
    [sorted[idx], sorted[swapIdx]] = [sorted[swapIdx], sorted[idx]];
    const reordered = sorted.map((account, order) => ({ ...account, priorityOrder: order }));
    setAccounts(reordered);

    if (isLiveBackendConfigured && supabase) {
      void supabase.auth.getSession().then(({ data, error }) => {
        const userId = data.session?.user.id;
        if (error || !userId) {
          pushToast(error?.message || 'Your session expired before account priority could be saved.', 'error');
          return;
        }
        return Promise.all(
          reordered.map((account) =>
            supabase!
              .from('connected_google_accounts')
              .update({ priority_order: account.priorityOrder })
              .eq('id', account.id)
              .eq('user_id', userId),
          ),
        ).then((results) => {
          const failure = results.find((result) => result.error)?.error;
          if (failure) pushToast(`Could not save account priority: ${failure.message}`, 'error');
        });
      });
    }
  }, [pushToast]);

  const signOut = useCallback(async () => {
    if (supabase) {
      await supabase.auth.signOut();
      setAccounts([]);
      setFiles([]);
      setUserEmail(null);
      pushToast('Signed out.', 'info');
    } else if (isLocalGoogleMode) {
      clearBrowserGoogleTokens();
      setEncryptionPassphrase('');
      pushToast('Local Google access tokens cleared. Reconnect accounts to continue.', 'info');
    }
  }, [pushToast, setEncryptionPassphrase]);

  const requestMagicLink = useCallback(async (email: string) => {
    if (!supabase) throw new Error('Supabase authentication is not configured.');
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: window.location.origin },
    });
    if (error) throw error;
  }, []);

  return (
    <CloudPoolContext.Provider
      value={{
        isLiveMode: isLiveBackendConfigured,
        isLocalGoogleMode,
        authReady,
        hasEncryptionPassphrase: encryptionPassphrase.length >= 12,
        isOnline,
        activeTab,
        setActiveTab,
        accounts,
        files,
        queue,
        settings,
        toasts,
        dismissToast,
        pushToast,
        updateSettings,
        setEncryptionPassphrase,
        attachFileToUpload,
        getFileBlob,
        loadPhotoThumbnail,
        downloadFile,
        enqueueFiles,
        enqueueSimulatedBatch,
        pauseUpload,
        resumeUpload,
        retryUpload,
        cancelUpload,
        clearFinishedQueue,
        refreshAccount,
        connectGoogleAccount,
        disconnectAccount,
        reconnectAccount,
        simulateAccountExpired,
        deleteFileMetadata,
        scanCloudPoolFolder,
        importGooglePhotosPicker,
        moveAccountPriority,
        signOut,
        requestMagicLink,
        userEmail,
      }}
    >
      {children}
    </CloudPoolContext.Provider>
  );
}

export function useCloudPool() {
  const ctx = useContext(CloudPoolContext);
  if (!ctx) throw new Error('useCloudPool must be used inside CloudPoolProvider');
  return ctx;
}
