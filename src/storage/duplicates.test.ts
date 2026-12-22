import { describe, expect, it } from 'vitest';
import { findDuplicateFile } from '@/storage/duplicates';
import type { StoredFile } from '@/types';

const file = (overrides: Partial<StoredFile>): StoredFile => ({
  id: 'f1',
  filename: 'a.jpg',
  virtualPath: '/CloudPool',
  fileSize: 1000,
  mimeType: 'image/jpeg',
  category: 'photo',
  sha256: 'abc',
  accountId: 'acc',
  accountEmail: 'a@example.com',
  storageTarget: 'google_drive',
  uploadStatus: 'completed',
  createdAt: new Date(0).toISOString(),
  ...overrides,
});

describe('findDuplicateFile', () => {
  const files = [file({}), file({ id: 'f2', sha256: 'zzz', uploadStatus: 'deleted' })];

  it('finds a completed file with the same hash and size', () => {
    expect(findDuplicateFile(files, { sha256: 'abc', fileSize: 1000 })?.id).toBe('f1');
  });

  it('ignores a matching hash if the size differs', () => {
    expect(findDuplicateFile(files, { sha256: 'abc', fileSize: 999 })).toBeUndefined();
  });

  it('does not report deleted files or unknown hashes as duplicates', () => {
    expect(findDuplicateFile(files, { sha256: 'zzz', fileSize: 1000 })).toBeUndefined();
    expect(findDuplicateFile(files, { sha256: 'nope', fileSize: 1000 })).toBeUndefined();
  });

  it('never matches an empty fingerprint', () => {
    expect(findDuplicateFile([file({ sha256: '' })], { sha256: '', fileSize: 1000 })).toBeUndefined();
  });
});
