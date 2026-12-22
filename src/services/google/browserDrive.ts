import type { ConnectedAccount } from '@/types';
import type { FileEncryptionMetadata } from '@/services/crypto/fileEncryption';
import { classifyDriveFailure, createDriveError } from '@/storage/driveErrors';

interface DriveAbout {
  user?: { emailAddress?: string; displayName?: string; photoLink?: string };
  storageQuota?: { limit?: string; usage?: string; usageInDrive?: string; usageInDriveTrash?: string };
}

function safeDriveName(value: string): string {
  return value.replace(/[/\\:*?"<>|]/g, '_').replace(/\.\./g, '_').trim().slice(0, 120) || 'file';
}

async function driveRequest(
  url: string,
  accessToken: string,
  init: RequestInit = {}
): Promise<Response> {
  return fetch(url, {
    ...init,
    headers: {
      ...init.headers,
      Authorization: `Bearer ${accessToken}`,
    },
  });
}

export async function readBrowserDriveAccount(
  accessToken: string,
  googleAccountId: string,
  priorityOrder: number
): Promise<ConnectedAccount> {
  const response = await driveRequest(
    'https://www.googleapis.com/drive/v3/about?fields=user,storageQuota',
    accessToken
  );
  if (!response.ok) throw new Error(`Could not read Google Drive quota (${response.status}).`);
  const about = (await response.json()) as DriveAbout;
  const quota = about.storageQuota;
  const totalBytes = Number(quota?.limit || 15 * 1024 * 1024 * 1024);
  const usedBytes = Number(quota?.usage || 0);
  const availableBytes = Math.max(0, totalBytes - usedBytes);
  const ratio = totalBytes > 0 ? usedBytes / totalBytes : 0;

  return {
    id: `local-google-${googleAccountId}`,
    googleEmail: about.user?.emailAddress || '',
    googleAccountId,
    displayName: about.user?.displayName || about.user?.emailAddress || 'Google account',
    avatarUrl: about.user?.photoLink,
    scopes: ['openid', 'email', 'profile', 'https://www.googleapis.com/auth/drive.file'],
    photosModeEnabled: false,
    status: availableBytes <= 0 ? 'full' : ratio >= 0.98 ? 'full' : 'connected',
    priorityOrder,
    totalBytes,
    usedBytes,
    availableBytes,
    reservedBytes: 0,
    usageInDriveBytes: Number(quota?.usageInDrive || 0),
    usageInTrashBytes: Number(quota?.usageInDriveTrash || 0),
    lastSyncedAt: new Date().toISOString(),
  };
}

async function ensureFolder(
  accessToken: string,
  name: string,
  parentId?: string
): Promise<string> {
  const safeName = safeDriveName(name);
  const query = [
    "mimeType = 'application/vnd.google-apps.folder'",
    `name = '${safeName.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`,
    'trashed = false',
  ];
  if (parentId) query.push(`'${parentId}' in parents`);
  const search = new URL('https://www.googleapis.com/drive/v3/files');
  search.searchParams.set('q', query.join(' and '));
  search.searchParams.set('fields', 'files(id)');
  search.searchParams.set('pageSize', '1');
  const searchResponse = await driveRequest(search.toString(), accessToken);
  if (!searchResponse.ok) throw new Error(`Could not search Drive folders (${searchResponse.status}).`);
  const existing = (await searchResponse.json()) as { files?: Array<{ id: string }> };
  if (existing.files?.[0]) return existing.files[0].id;

  const createResponse = await driveRequest('https://www.googleapis.com/drive/v3/files', accessToken, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: safeName,
      mimeType: 'application/vnd.google-apps.folder',
      ...(parentId ? { parents: [parentId] } : {}),
    }),
  });
  if (!createResponse.ok) throw new Error(`Could not create Drive folder (${createResponse.status}).`);
  const created = (await createResponse.json()) as { id: string };
  return created.id;
}

export async function beginBrowserDriveUpload(
  accessToken: string,
  filename: string,
  mimeType: string,
  fileSize: number,
  folderSegments: string[],
  encrypted: boolean,
  encryptionMetadata?: FileEncryptionMetadata
): Promise<{ sessionUri: string; parentFolderId?: string }> {
  if (encrypted && !encryptionMetadata) {
    throw new Error('Encryption metadata is required for encrypted uploads.');
  }
  let parentId: string | undefined;
  for (const segment of folderSegments.slice(0, 5)) {
    if (segment) parentId = await ensureFolder(accessToken, segment, parentId);
  }

  const safeFilename = safeDriveName(filename);
  const driveFilename = encrypted ? `${safeFilename}.cloudpool.enc` : safeFilename;
  const uploadType = encrypted ? 'application/octet-stream' : mimeType || 'application/octet-stream';
  const response = await driveRequest(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,size,mimeType',
    accessToken,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': uploadType,
        'X-Upload-Content-Length': String(fileSize),
      },
      body: JSON.stringify({
        name: driveFilename,
        mimeType: uploadType,
        ...(encrypted && encryptionMetadata
          ? {
              appProperties: {
                cloudpoolEncrypted: '1',
                cloudpoolSalt: encryptionMetadata.salt,
                cloudpoolNoncePrefix: encryptionMetadata.noncePrefix,
              },
            }
          : {}),
        ...(parentId ? { parents: [parentId] } : {}),
      }),
    }
  );
  if (!response.ok) {
    const body = await response.json().catch(() => undefined);
    throw createDriveError(classifyDriveFailure(response.status, body), response.status);
  }
  const sessionUri = response.headers.get('Location');
  if (!sessionUri) throw new Error('Google Drive did not return a resumable session URI.');
  return { sessionUri, parentFolderId: parentId };
}

export interface BrowserDriveFile {
  id: string;
  name: string;
  mimeType: string;
  trashed?: boolean;
  parents?: string[];
}

export async function inspectBrowserDriveFile(
  accessToken: string,
  googleFileId: string
): Promise<BrowserDriveFile | null> {
  const response = await driveRequest(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(googleFileId)}?fields=id,name,mimeType,trashed,parents`,
    accessToken
  );
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Could not scan Google Drive file (${response.status}).`);
  return (await response.json()) as BrowserDriveFile;
}

export async function readBrowserDriveFolderPath(
  accessToken: string,
  parentId?: string
): Promise<string> {
  const folders: string[] = [];
  let currentId = parentId;
  for (let depth = 0; currentId && depth < 12; depth += 1) {
    const response = await driveRequest(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(currentId)}?fields=name,mimeType,parents`,
      accessToken
    );
    if (!response.ok) throw new Error(`Could not read Drive parent folder (${response.status}).`);
    const folder = (await response.json()) as { name?: string; mimeType?: string; parents?: string[] };
    if (folder.mimeType !== 'application/vnd.google-apps.folder') break;
    if (folder.name) folders.unshift(folder.name);
    currentId = folder.parents?.[0];
  }
  return `/${folders.join('/')}`;
}

export async function trashBrowserDriveFile(accessToken: string, googleFileId: string): Promise<void> {
  const response = await driveRequest(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(googleFileId)}`,
    accessToken,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trashed: true }),
    }
  );
  if (!response.ok) throw new Error(`Google Drive rejected the trash request (${response.status}).`);
}

export async function downloadBrowserDriveFile(
  accessToken: string,
  googleFileId: string
): Promise<Blob> {
  const response = await driveRequest(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(googleFileId)}?alt=media`,
    accessToken
  );
  if (!response.ok) throw new Error(`Could not download file from Google Drive (${response.status}).`);
  return response.blob();
}
