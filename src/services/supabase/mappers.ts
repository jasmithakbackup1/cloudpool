import type { ConnectedAccount, StoredFile } from '@/types';
import { GB } from '@/utils/format';

// Row shapes come from `select('*')` on tables defined in supabase/migrations.
type Row = Record<string, any>;

export function mapAccountRow(row: Row, quota?: Row): ConnectedAccount {
  return {
    id: row.id,
    googleEmail: row.google_email,
    googleAccountId: row.google_account_id,
    displayName: row.display_name || row.google_email,
    avatarUrl: row.avatar_url || undefined,
    scopes: row.scopes || [],
    photosModeEnabled: Boolean(row.photos_mode_enabled),
    status: quota?.status === 'full' ? 'full' : row.status,
    priorityOrder: row.priority_order ?? 0,
    totalBytes: Number(quota?.total_bytes ?? 15 * GB),
    usedBytes: Number(quota?.used_bytes ?? 0),
    availableBytes: Number(quota?.available_bytes ?? 0),
    reservedBytes: Number(quota?.reserved_bytes ?? 0),
    usageInDriveBytes: Number(quota?.usage_in_drive_bytes ?? 0),
    usageInTrashBytes: Number(quota?.usage_in_trash_bytes ?? 0),
    lastSyncedAt: quota?.last_synced_at ?? row.last_checked_at ?? row.created_at,
    lastError: row.last_error || undefined,
  };
}

export function mapFileRow(row: Row, accountEmailById: Map<string, string>): StoredFile {
  return {
    id: row.id,
    filename: row.filename,
    virtualPath: row.virtual_path,
    fileSize: Number(row.file_size),
    mimeType: row.mime_type,
    category: row.category,
    sha256: row.sha256,
    accountId: row.connected_account_id || '',
    accountEmail: accountEmailById.get(row.connected_account_id) || 'Unknown account',
    googleFileId: row.google_file_id || undefined,
    driveParentId: row.drive_parent_id || undefined,
    googlePhotoMediaId: row.google_photo_media_id || undefined,
    storageTarget: row.storage_target,
    uploadStatus: row.upload_status,
    takenAt: row.taken_at || undefined,
    encrypted: Boolean(row.encrypted),
    encryptionSalt: row.encryption_salt || undefined,
    encryptionNoncePrefix: row.encryption_nonce_prefix || undefined,
    createdAt: row.created_at,
  };
}
