import type { StoredFile } from '@/types';
import {
  deriveFileEncryptionKey,
  encryptedFileSize,
  ENCRYPTED_PLAIN_CHUNK_SIZE,
} from '@/services/crypto/fileEncryption';

const ENCRYPTED_CHUNK_SIZE = 4 * 1024 * 1024;
const MAX_IN_MEMORY_DOWNLOAD_BYTES = 256 * 1024 * 1024;

export interface DownloadWriter {
  write(data: Uint8Array): Promise<void>;
  close(): Promise<void>;
  abort(reason?: unknown): Promise<void>;
}

export interface GoogleFileAccess {
  accessToken: string;
  googleFileId: string;
}

export async function fetchDriveFileBlob(access: GoogleFileAccess, file: StoredFile): Promise<Blob> {
  if (file.fileSize > MAX_IN_MEMORY_DOWNLOAD_BYTES) {
    throw new Error('This file is too large for in-browser preview. Use Download on a browser that supports saving streamed files.');
  }
  const response = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(access.googleFileId)}?alt=media`,
    { headers: { Authorization: `Bearer ${access.accessToken}` } }
  );
  if (!response.ok) throw new Error(`Could not download file from Google Drive (${response.status}).`);
  return response.blob();
}

async function readExactChunk(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  requiredBytes: number,
  initialBuffer: Uint8Array<ArrayBuffer>
): Promise<{ chunk: Uint8Array<ArrayBuffer>; remainder: Uint8Array<ArrayBuffer> }> {
  let buffer = initialBuffer;
  while (buffer.length < requiredBytes) {
    const { done, value } = await reader.read();
    if (done || !value) throw new Error('Google Drive returned an incomplete file.');
    const merged = new Uint8Array(buffer.length + value.length);
    merged.set(buffer);
    merged.set(value, buffer.length);
    buffer = merged;
  }
  return {
    chunk: buffer.slice(0, requiredBytes),
    remainder: buffer.slice(requiredBytes),
  };
}

export async function streamDriveFileToWriter(
  access: GoogleFileAccess,
  file: StoredFile,
  writer: DownloadWriter,
  passphrase?: string
): Promise<void> {
  const response = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(access.googleFileId)}?alt=media`,
    { headers: { Authorization: `Bearer ${access.accessToken}` } }
  );
  if (!response.ok || !response.body) {
    throw new Error(`Could not stream file from Google Drive (${response.status}).`);
  }

  const reader = response.body.getReader();
  try {
    if (!file.encrypted) {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) await writer.write(value);
      }
    } else {
      if (!passphrase || !file.encryptionSalt || !file.encryptionNoncePrefix) {
        throw new Error('Encryption metadata or passphrase is missing for this file.');
      }
      const key = await deriveFileEncryptionKey(passphrase, {
        salt: file.encryptionSalt,
        noncePrefix: file.encryptionNoncePrefix,
      });
      const totalEncryptedBytes = encryptedFileSize(file.fileSize);
      const chunkCount = Math.max(1, Math.ceil(file.fileSize / ENCRYPTED_PLAIN_CHUNK_SIZE));
      let buffer = new Uint8Array(0);

      for (let index = 0; index < chunkCount; index += 1) {
        const requiredBytes = Math.min(ENCRYPTED_CHUNK_SIZE, totalEncryptedBytes - index * ENCRYPTED_CHUNK_SIZE);
        const read = await readExactChunk(reader, requiredBytes, buffer);
        buffer = read.remainder;
        const nonce = new Uint8Array(12);
        const prefix = Uint8Array.from(atob(file.encryptionNoncePrefix), (char) => char.charCodeAt(0));
        nonce.set(prefix, 0);
        new DataView(nonce.buffer).setUint32(8, index, false);
        const plaintext = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: nonce },
          key,
          read.chunk
        );
        await writer.write(new Uint8Array(plaintext));
      }
      if (buffer.length > 0) throw new Error('Google Drive returned unexpected extra file data.');
    }
    await writer.close();
  } catch (err) {
    await writer.abort(err);
    throw err;
  } finally {
    reader.releaseLock();
  }
}
