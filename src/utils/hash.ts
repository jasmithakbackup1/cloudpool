/**
 * Client-side SHA-256 fingerprint for duplicate detection.
 * For very large files (> 128 MB) we sample header + middle + tail chunks plus file size
 * to avoid loading multi-gigabyte videos into mobile browser memory.
 */
const FULL_HASH_LIMIT_BYTES = 128 * 1024 * 1024;
const SAMPLE_CHUNK_BYTES = 4 * 1024 * 1024;

function toHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export async function computeFileFingerprint(file: File): Promise<string> {
  if (!crypto?.subtle) {
    // Fallback for non-secure contexts during local dev
    return `fallback-${file.name}-${file.size}-${file.lastModified}`;
  }

  if (file.size <= FULL_HASH_LIMIT_BYTES) {
    const buffer = await file.arrayBuffer();
    const digest = await crypto.subtle.digest('SHA-256', buffer);
    return toHex(digest);
  }

  // Memory-safe sampled fingerprint for huge files (>128 MB)
  const head = await file.slice(0, SAMPLE_CHUNK_BYTES).arrayBuffer();
  const midStart = Math.max(0, Math.floor(file.size / 2) - SAMPLE_CHUNK_BYTES / 2);
  const mid = await file.slice(midStart, midStart + SAMPLE_CHUNK_BYTES).arrayBuffer();
  const tail = await file.slice(Math.max(0, file.size - SAMPLE_CHUNK_BYTES)).arrayBuffer();
  const sizeBytes = new TextEncoder().encode(`size:${file.size}:type:${file.type}`);

  const combined = new Uint8Array(
    head.byteLength + mid.byteLength + tail.byteLength + sizeBytes.byteLength
  );
  let offset = 0;
  for (const part of [head, mid, tail, sizeBytes.buffer]) {
    combined.set(new Uint8Array(part), offset);
    offset += part.byteLength;
  }

  const digest = await crypto.subtle.digest('SHA-256', combined.buffer);
  return `partial-${toHex(digest)}`;
}
