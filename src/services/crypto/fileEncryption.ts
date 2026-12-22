const AES_TAG_BYTES = 16;
const ENCRYPTED_CHUNK_SIZE = 4 * 1024 * 1024;
export const ENCRYPTED_PLAIN_CHUNK_SIZE = ENCRYPTED_CHUNK_SIZE - AES_TAG_BYTES;
const PBKDF2_ITERATIONS = 310_000;

export interface FileEncryptionMetadata {
  salt: string;
  noncePrefix: string;
}

export function encryptedFileSize(fileSize: number): number {
  const chunkCount = Math.max(1, Math.ceil(fileSize / ENCRYPTED_PLAIN_CHUNK_SIZE));
  return fileSize + chunkCount * AES_TAG_BYTES;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export function createFileEncryptionMetadata(): FileEncryptionMetadata {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const noncePrefix = crypto.getRandomValues(new Uint8Array(8));
  return { salt: toBase64(salt), noncePrefix: toBase64(noncePrefix) };
}

export async function deriveFileEncryptionKey(
  passphrase: string,
  metadata: FileEncryptionMetadata
): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: fromBase64(metadata.salt),
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

function chunkNonce(noncePrefix: string, chunkIndex: number): Uint8Array<ArrayBuffer> {
  const nonce = new Uint8Array(12);
  nonce.set(fromBase64(noncePrefix), 0);
  new DataView(nonce.buffer).setUint32(8, chunkIndex, false);
  return nonce;
}

export async function encryptFileChunk(
  key: CryptoKey,
  noncePrefix: string,
  chunkIndex: number,
  plaintext: Blob
): Promise<Blob> {
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: chunkNonce(noncePrefix, chunkIndex) },
    key,
    await plaintext.arrayBuffer()
  );
  return new Blob([ciphertext], { type: 'application/octet-stream' });
}

export async function decryptFileBlob(
  ciphertext: Blob,
  passphrase: string,
  metadata: FileEncryptionMetadata,
  mimeType: string
): Promise<Blob> {
  const key = await deriveFileEncryptionKey(passphrase, metadata);
  const output: BlobPart[] = [];
  const chunkCount = Math.max(1, Math.ceil(ciphertext.size / ENCRYPTED_CHUNK_SIZE));

  for (let index = 0; index < chunkCount; index += 1) {
    const start = index * ENCRYPTED_CHUNK_SIZE;
    const encryptedChunk = ciphertext.slice(start, Math.min(start + ENCRYPTED_CHUNK_SIZE, ciphertext.size));
    try {
      output.push(
        await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: chunkNonce(metadata.noncePrefix, index) },
          key,
          await encryptedChunk.arrayBuffer()
        )
      );
    } catch {
      throw new Error('Could not decrypt this file. Check the passphrase or file integrity.');
    }
  }

  return new Blob(output, { type: mimeType });
}
