/**
 * Direct-to-Google Drive resumable chunked upload client.
 * Never loads the entire file into memory — slices 4 MB chunks (multiple of 256 KB
 * as required by Google's resumable upload protocol).
 * Supports exponential backoff for 429/5xx, abort/pause, and byte-range resume.
 */
import {
  classifyDriveFailure,
  createDriveError,
  type DriveFailureKind,
} from '@/storage/driveErrors';
import { backoffDelayMs, MAX_CHUNK_RETRIES, sleep } from '@/utils/retry';

async function driveResponseError(res: Response): Promise<Error> {
  const body = await res.json().catch(() => undefined);
  return createDriveError(classifyDriveFailure(res.status, body), res.status);
}

export interface ResumableUploadCallbacks {
  onProgress: (bytesUploaded: number, percent: number) => void;
  onOffset?: (offset: number) => void;
  onStatus?: (message: string) => void;
  signal: AbortSignal;
}

export interface ResumableUploadOptions {
  uploadSize?: number;
  chunkSize?: number;
  transformChunk?: (chunk: Blob, chunkIndex: number) => Promise<Blob>;
  mapOffsetToFileBytes?: (offset: number) => number;
}

export interface ResumableUploadResult {
  googleFileId: string;
  name?: string;
  size?: number;
}

interface UploadCheckpoint {
  offset: number;
  completed?: ResumableUploadResult;
}

async function queryUploadCheckpoint(sessionUri: string, totalSize: number): Promise<UploadCheckpoint> {
  const res = await fetch(sessionUri, {
    method: 'PUT',
    headers: {
      'Content-Range': `bytes */${totalSize}`,
    },
  });

  if (res.status === 308) {
    const range = res.headers.get('Range') || res.headers.get('range');
    if (range) {
      const match = range.match(/bytes=0-(\d+)/);
      if (match) return { offset: Number(match[1]) + 1 };
    }
    return { offset: 0 };
  }
  if (res.ok) {
    const data = (await res.json()) as { id?: string; name?: string; size?: string };
    if (!data.id) throw new Error('Google Drive completed the upload but returned no file ID.');
    return {
      offset: totalSize,
      completed: {
        googleFileId: data.id,
        name: data.name,
        size: data.size ? Number(data.size) : totalSize,
      },
    };
  }
  throw await driveResponseError(res);
}

export async function uploadFileResumable(
  file: File,
  sessionUri: string,
  initialOffset: number,
  callbacks: ResumableUploadCallbacks,
  options: ResumableUploadOptions = {}
): Promise<ResumableUploadResult> {
  let offset = initialOffset;
  const total = options.uploadSize ?? file.size;
  const chunkSize = options.chunkSize ?? 4 * 1024 * 1024;
  const fileBytesAtOffset = options.mapOffsetToFileBytes ?? ((uploaded) => uploaded);

  if (offset > 0) {
    const checkpoint = await queryUploadCheckpoint(sessionUri, total);
    if (checkpoint.completed) {
      callbacks.onOffset?.(total);
      callbacks.onProgress(file.size, 100);
      return checkpoint.completed;
    }
    offset = checkpoint.offset;
    callbacks.onOffset?.(offset);
    callbacks.onProgress(fileBytesAtOffset(offset), Math.round((offset / total) * 100));
  }

  // Handle zero-byte files cleanly
  if (file.size === 0 && !options.transformChunk) {
    const res = await fetch(sessionUri, {
      method: 'PUT',
      headers: {
        'Content-Type': options.transformChunk
          ? 'application/octet-stream'
          : file.type || 'application/octet-stream',
        'Content-Length': '0',
      },
      signal: callbacks.signal,
    });
    if (!res.ok) throw await driveResponseError(res);
    const data = (await res.json()) as { id: string; name?: string };
    callbacks.onProgress(0, 100);
    return { googleFileId: data.id, name: data.name, size: 0 };
  }

  while (offset < total) {
    if (callbacks.signal.aborted) {
      throw new DOMException('Upload paused', 'AbortError');
    }

    if (offset % chunkSize !== 0) {
      throw new Error('Upload checkpoint is not aligned to a resumable chunk; restart this upload.');
    }
    const chunkIndex = Math.floor(offset / chunkSize);
    const fileStart = options.transformChunk
      ? chunkIndex * (chunkSize - 16)
      : offset;
    const fileEnd = Math.min(
      fileStart + (options.transformChunk ? chunkSize - 16 : chunkSize),
      file.size
    );
    const chunk = file.slice(fileStart, fileEnd);
    const uploadChunk = options.transformChunk
      ? await options.transformChunk(chunk, chunkIndex)
      : chunk;
    const end = Math.min(offset + uploadChunk.size, total);

    let attempt = 0;
    let chunkDone = false;

    while (!chunkDone) {
      try {
        const res = await fetch(sessionUri, {
          method: 'PUT',
          headers: {
            'Content-Range': `bytes ${offset}-${end - 1}/${total}`,
            'Content-Type': file.type || 'application/octet-stream',
          },
          body: uploadChunk,
          signal: callbacks.signal,
        });

        if (res.status === 308) {
          const range = res.headers.get('Range') || res.headers.get('range');
          if (range) {
            const match = range.match(/bytes=0-(\d+)/);
            offset = match ? Number(match[1]) + 1 : end;
          } else {
            offset = end;
          }
          callbacks.onOffset?.(offset);
          const fileBytes = Math.min(file.size, fileBytesAtOffset(offset));
          callbacks.onProgress(fileBytes, Math.round((offset / total) * 100));
          chunkDone = true;
        } else if (res.ok) {
          const data = (await res.json()) as { id: string; name?: string; size?: string };
          callbacks.onOffset?.(total);
          callbacks.onProgress(file.size, 100);
          return {
            googleFileId: data.id,
            name: data.name,
            size: data.size ? Number(data.size) : total,
          };
        } else {
          throw await driveResponseError(res);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') throw err;
        const kind = (err as { kind?: DriveFailureKind }).kind;
        // Only rate limits, 5xx and network errors are worth retrying on the same session.
        if (kind && kind !== 'rate_limited' && kind !== 'transient') throw err;

        attempt += 1;
        if (attempt > MAX_CHUNK_RETRIES) {
          throw err;
        }

        callbacks.onStatus?.(kind === 'rate_limited' ? 'Google rate limit — waiting to retry...' : 'Connection lost — retrying...');
        await sleep(backoffDelayMs(attempt));

        // Recover exact offset from Google before retrying
        try {
          const checkpoint = await queryUploadCheckpoint(sessionUri, total);
          if (checkpoint.completed) {
            callbacks.onOffset?.(total);
            callbacks.onProgress(file.size, 100);
            return checkpoint.completed;
          }
          offset = checkpoint.offset;
          callbacks.onOffset?.(offset);
        } catch {
          // Keep current offset
        }
      }
    }
  }

  throw new Error('Upload ended before receiving Drive file ID');
}
