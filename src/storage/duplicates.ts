import type { StoredFile } from '@/types';

/**
 * Finds an already-backed-up file with the same fingerprint and size.
 * Size is compared as well so a rare partial-hash collision cannot hide a different file.
 */
export function findDuplicateFile(
  files: StoredFile[],
  candidate: { sha256: string; fileSize: number }
): StoredFile | undefined {
  if (!candidate.sha256) return undefined;
  return files.find(
    (file) =>
      file.uploadStatus === 'completed' &&
      file.sha256 === candidate.sha256 &&
      file.fileSize === candidate.fileSize
  );
}
