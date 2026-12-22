export type TabId = 'home' | 'photos' | 'files' | 'accounts' | 'uploads' | 'activity' | 'settings' | 'about';

export type StorageStrategy = 'fill_first' | 'largest_free' | 'round_robin' | 'smart';

export type AccountStatus = 'connected' | 'expired' | 'revoked' | 'error' | 'full';

export type StorageTarget = 'google_drive' | 'google_photos';

export type FileCategory = 'photo' | 'video' | 'document' | 'archive' | 'other';

export type UploadStatus =
  | 'queued'
  | 'hashing'
  | 'uploading'
  | 'paused'
  | 'retrying'
  | 'completed'
  | 'duplicate'
  | 'failed'
  | 'needs_file'
  | 'cancelled';

export interface ConnectedAccount {
  id: string;
  googleEmail: string;
  googleAccountId: string;
  displayName: string;
  avatarUrl?: string;
  scopes: string[];
  photosModeEnabled: boolean;
  status: AccountStatus;
  priorityOrder: number;
  totalBytes: number;
  usedBytes: number;
  availableBytes: number;
  reservedBytes: number;
  usageInDriveBytes: number;
  usageInTrashBytes: number;
  lastSyncedAt: string;
  lastError?: string;
  /** Upload failures in a row; reset by any successful upload. */
  consecutiveFailures?: number;
  /** While in the future, the account is skipped by the allocator. */
  cooldownUntil?: string;
  cooldownReason?: 'rate_limited' | 'api_quota' | 'failures';
}

export interface StoredFile {
  id: string;
  filename: string;
  virtualPath: string;
  fileSize: number;
  mimeType: string;
  category: FileCategory;
  sha256: string;
  accountId: string;
  accountEmail: string;
  googleFileId?: string;
  driveParentId?: string;
  googlePhotoMediaId?: string;
  storageTarget: StorageTarget;
  uploadStatus: 'completed' | 'deleted' | 'failed';
  previewColor?: string;
  takenAt?: string;
  encrypted?: boolean;
  encryptionSalt?: string;
  encryptionNoncePrefix?: string;
  thumbnailBlob?: Blob;
  createdAt: string;
}

export interface UploadQueueItem {
  id: string;
  file?: File;
  filename: string;
  fileSize: number;
  mimeType: string;
  category: FileCategory;
  storageTarget: StorageTarget;
  virtualPath: string;
  sha256?: string;
  status: UploadStatus;
  progress: number; // 0..100
  bytesUploaded: number;
  accountId?: string;
  accountEmail?: string;
  attempts: number;
  notice?: string;
  error?: string;
  sessionUri?: string;
  reservationId?: string;
  uploadClaimToken?: string;
  sessionOffset?: number;
  googleFileId?: string;
  driveParentId?: string;
  fileLastModified?: number;
  encrypted?: boolean;
  encryptionSalt?: string;
  encryptionNoncePrefix?: string;
  thumbnailBlob?: Blob;
  createdAt: string;
}

export interface AppSettings {
  storageStrategy: StorageStrategy;
  organizeFolders: boolean;
  rootFolderName: string;
  reserveBufferBytes: number;
  /** Accounts are never filled past this percentage (protects Gmail, which stops at 100%). */
  maxUsagePercent: number;
  roundRobinIndex: number;
  theme: 'system' | 'light' | 'dark';
  defaultTarget: StorageTarget;
  encryptUploads: boolean;
  storageSaver: boolean;
}

export interface AllocationResult {
  account: ConnectedAccount | null;
  /** Human-readable explanation of why this account was chosen (or why none was). */
  reason: string;
  skippedAccounts: Array<{ account: ConnectedAccount; reason: string }>;
  notice?: string;
}
