const PICKER_SCOPE = 'https://www.googleapis.com/auth/photospicker.mediaitems.readonly';
const PICKER_API = 'https://photospicker.googleapis.com/v1';

interface PickerSession {
  id: string;
  pickerUri: string;
  mediaItemsSet?: boolean;
  expireTime?: string;
  pollingConfig?: { pollInterval?: string; timeoutIn?: string };
}

interface PickedMediaItem {
  id: string;
  type: 'PHOTO' | 'VIDEO' | 'TYPE_UNSPECIFIED';
  mediaFile?: {
    baseUrl?: string;
    mimeType?: string;
    filename?: string;
    mediaFileMetadata?: {
      videoMetadata?: { processingStatus?: string };
    };
  };
}

function durationMilliseconds(value?: string, fallback = 5000, allowZero = false): number {
  const seconds = Number.parseFloat(value || '');
  if (!Number.isFinite(seconds) || seconds < 0) return fallback;
  if (seconds === 0 && !allowZero) return fallback;
  return seconds * 1000;
}

async function pickerRequest<T>(
  path: string,
  accessToken: string,
  init: RequestInit = {}
): Promise<T> {
  const response = await fetch(`${PICKER_API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...init.headers,
    },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: { message?: string } };
    throw new Error(body.error?.message || `Google Photos Picker request failed (${response.status}).`);
  }
  if (response.status === 204 || init.method === 'DELETE') return undefined as T;
  return (await response.json()) as T;
}

async function listPickedMediaItems(sessionId: string, accessToken: string): Promise<PickedMediaItem[]> {
  const items: PickedMediaItem[] = [];
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({ sessionId, pageSize: '100' });
    if (pageToken) params.set('pageToken', pageToken);
    const page = await pickerRequest<{ mediaItems?: PickedMediaItem[]; nextPageToken?: string }>(
      `/mediaItems?${params}`,
      accessToken
    );
    items.push(...(page.mediaItems || []));
    pageToken = page.nextPageToken;
  } while (pageToken);
  return items;
}

async function downloadPickedMediaItem(
  item: PickedMediaItem,
  accessToken: string
): Promise<File> {
  const mediaFile = item.mediaFile;
  if (!mediaFile?.baseUrl || !mediaFile.filename || !mediaFile.mimeType) {
    throw new Error('Google Photos returned an incomplete selected media item.');
  }
  if (
    item.type === 'VIDEO' &&
    mediaFile.mediaFileMetadata?.videoMetadata?.processingStatus !== 'READY'
  ) {
    throw new Error(`${mediaFile.filename} is still processing in Google Photos.`);
  }
  const parameter = item.type === 'VIDEO' ? '=dv' : '=d';
  const response = await fetch(`${mediaFile.baseUrl}${parameter}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) {
    throw new Error(`Could not download ${mediaFile.filename} from Google Photos (${response.status}).`);
  }
  const blob = await response.blob();
  return new File([blob], mediaFile.filename, { type: mediaFile.mimeType, lastModified: Date.now() });
}

export interface PickedItemInfo {
  baseUrl: string;
  filename: string;
  mimeType: string;
  isVideo: boolean;
}

export type TransferOutcome = 'transferred' | 'duplicate' | 'busy' | 'fallback';

export interface PickerImportResult {
  transferred: number;
  duplicates: number;
  queued: number;
}

export async function importFromGooglePhotosPicker(
  accessToken: string,
  openPicker: (url: string) => void,
  addPickedFile: (file: File) => Promise<void>,
  onProgress: (message: string) => void,
  /** Optional server-side copy (no phone upload). Return 'fallback' to download in the browser instead. */
  transferItem?: (item: PickedItemInfo) => Promise<TransferOutcome>
): Promise<PickerImportResult> {
  const session = await pickerRequest<PickerSession>('/sessions', accessToken, {
    method: 'POST',
    body: JSON.stringify({ pickingConfig: { maxItemCount: '100' } }),
  });
  if (!session.id || !session.pickerUri) throw new Error('Google Photos did not create a picker session.');

  try {
    openPicker(`${session.pickerUri.replace(/\/$/, '')}/autoclose`);
    let pollInterval = durationMilliseconds(session.pollingConfig?.pollInterval);
    const pollTimeout = durationMilliseconds(
      session.pollingConfig?.timeoutIn,
      10 * 60 * 1000,
      true
    );
    const expiresAt = Math.min(
      Date.now() + Math.min(pollTimeout, 10 * 60 * 1000),
      session.expireTime ? Date.parse(session.expireTime) : Number.POSITIVE_INFINITY
    );
    let ready = Boolean(session.mediaItemsSet);
    while (!ready && Date.now() < expiresAt) {
      await new Promise((resolve) => window.setTimeout(resolve, pollInterval));
      const current = await pickerRequest<PickerSession>(
        `/sessions/${encodeURIComponent(session.id)}`,
        accessToken
      );
      ready = Boolean(current.mediaItemsSet);
      if (current.pollingConfig?.pollInterval) {
        pollInterval = durationMilliseconds(current.pollingConfig.pollInterval);
      }
    }
    if (!ready) throw new Error('Google Photos selection timed out. Start a new import and finish picking sooner.');

    const picked = await listPickedMediaItems(session.id, accessToken);
    const result: PickerImportResult = { transferred: 0, duplicates: 0, queued: 0 };
    for (let index = 0; index < picked.length; index += 1) {
      const item = picked[index];
      onProgress(`Copying selected Google Photos items (${index + 1}/${picked.length})…`);
      let outcome: TransferOutcome = 'fallback';
      const media = item.mediaFile;
      if (transferItem && item.type === 'PHOTO' && media?.baseUrl && media.filename && media.mimeType) {
        outcome = await transferItem({
          baseUrl: media.baseUrl,
          filename: media.filename,
          mimeType: media.mimeType,
          isVideo: false,
        });
      }
      if (outcome === 'transferred') result.transferred += 1;
      else if (outcome === 'duplicate') result.duplicates += 1;
      else {
        // Videos, large photos, or a failed server copy: download here and use the normal upload queue.
        const file = await downloadPickedMediaItem(item, accessToken);
        await addPickedFile(file);
        result.queued += 1;
      }
    }
    const cleanup = await pickerRequest<void>(`/sessions/${encodeURIComponent(session.id)}`, accessToken, {
      method: 'DELETE',
    }).then(() => null, (err: unknown) => err);
    if (cleanup) onProgress(`Items were copied, but the Google Photos picker session could not be closed: ${cleanup instanceof Error ? cleanup.message : 'unknown error'}`);
    return result;
  } catch (operationError) {
    try {
      await pickerRequest<void>(`/sessions/${encodeURIComponent(session.id)}`, accessToken, {
        method: 'DELETE',
      });
    } catch (cleanupError) {
      const primary = operationError instanceof Error ? operationError.message : 'Google Photos import failed.';
      const cleanup = cleanupError instanceof Error ? cleanupError.message : 'Picker session cleanup failed.';
      throw new Error(`${primary} Also, ${cleanup}`);
    }
    throw operationError;
  }
}

export { PICKER_SCOPE };
