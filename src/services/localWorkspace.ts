import type { ConnectedAccount, StoredFile, UploadQueueItem } from '@/types';

interface PersistedUpload extends Omit<UploadQueueItem, 'file'> {}

export interface LocalWorkspace {
  accounts: ConnectedAccount[];
  files: StoredFile[];
  queue: PersistedUpload[];
}

const DATABASE_NAME = 'cloudpool-local';
const STORE_NAME = 'workspace';
const WORKSPACE_KEY = 'current';
const SHARED_FILES_STORE = 'shared-files';

function openWorkspaceDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 3);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME);
      }
      if (!request.result.objectStoreNames.contains('thumbnails')) {
        request.result.createObjectStore('thumbnails');
      }
      if (!request.result.objectStoreNames.contains(SHARED_FILES_STORE)) {
        request.result.createObjectStore(SHARED_FILES_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open local workspace storage.'));
  });
}

export async function consumeSharedFiles(): Promise<File[]> {
  const db = await openWorkspaceDatabase();
  try {
    const records = await new Promise<Array<{ name: string; type: string; lastModified: number; blob: Blob }>>(
      (resolve, reject) => {
        const transaction = db.transaction(SHARED_FILES_STORE, 'readwrite');
        const store = transaction.objectStore(SHARED_FILES_STORE);
        let result: Array<{ name: string; type: string; lastModified: number; blob: Blob }> = [];
        const request = store.getAll();
        request.onsuccess = () => {
          result = request.result as typeof result;
          store.clear();
        };
        request.onerror = () => reject(request.error || new Error('Could not read shared files.'));
        transaction.oncomplete = () => resolve(result);
        transaction.onerror = () => reject(transaction.error || new Error('Could not consume shared files.'));
        transaction.onabort = () => reject(transaction.error || new Error('Shared-file import was interrupted.'));
      }
    );
    return records.map(
      (record) => new File([record.blob], record.name, { type: record.type, lastModified: record.lastModified })
    );
  } finally {
    db.close();
  }
}

export async function saveThumbnailBlob(key: string, thumbnail: Blob): Promise<void> {
  const db = await openWorkspaceDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('thumbnails', 'readwrite');
      transaction.objectStore('thumbnails').put(thumbnail, key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error || new Error('Could not cache photo thumbnail.'));
      transaction.onabort = () => reject(transaction.error || new Error('Thumbnail cache write was aborted.'));
    });
  } finally {
    db.close();
  }
}

export async function loadThumbnailBlob(key: string): Promise<Blob | null> {
  const db = await openWorkspaceDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction('thumbnails', 'readonly').objectStore('thumbnails').get(key);
      request.onsuccess = () => resolve((request.result as Blob | undefined) || null);
      request.onerror = () => reject(request.error || new Error('Could not load cached photo thumbnail.'));
    });
  } finally {
    db.close();
  }
}

export async function deleteThumbnailBlob(key: string): Promise<void> {
  const db = await openWorkspaceDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('thumbnails', 'readwrite');
      transaction.objectStore('thumbnails').delete(key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error || new Error('Could not remove cached photo thumbnail.'));
    });
  } finally {
    db.close();
  }
}

export async function loadLocalWorkspace(key = WORKSPACE_KEY): Promise<LocalWorkspace | null> {
  const db = await openWorkspaceDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(key);
      request.onsuccess = () => resolve((request.result as LocalWorkspace | undefined) || null);
      request.onerror = () => reject(request.error || new Error('Could not load local workspace.'));
    });
  } finally {
    db.close();
  }
}

export async function saveLocalWorkspace(
  accounts: ConnectedAccount[],
  files: StoredFile[],
  queue: UploadQueueItem[],
  key = WORKSPACE_KEY
): Promise<void> {
  const db = await openWorkspaceDatabase();
  try {
    const persistedQueue: PersistedUpload[] = queue.map(({ file: _file, ...item }) => item);
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite');
      transaction.objectStore(STORE_NAME).put({ accounts, files, queue: persistedQueue }, key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error || new Error('Could not save local workspace.'));
      transaction.onabort = () => reject(transaction.error || new Error('Local workspace save was aborted.'));
    });
  } finally {
    db.close();
  }
}
