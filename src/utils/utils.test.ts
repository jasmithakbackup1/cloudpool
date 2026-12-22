import { describe, expect, it } from 'vitest';
import { backoffDelayMs } from '@/utils/retry';
import { expiryFromNow, isTokenUsable } from '@/services/google/tokenExpiry';
import { isSafePreviewType } from '@/utils/previewTypes';

describe('backoffDelayMs', () => {
  it('doubles per attempt and is capped at 15 seconds', () => {
    const none = () => 0;
    expect([1, 2, 3, 4].map((n) => backoffDelayMs(n, none))).toEqual([2000, 4000, 8000, 15000]);
    expect(backoffDelayMs(10, none)).toBe(15000);
  });

  it('adds up to 400 ms of jitter', () => {
    expect(backoffDelayMs(1, () => 1)).toBe(2400);
  });
});

describe('token expiry', () => {
  const now = 1_000_000;

  it('reuses a token that is valid for more than the safety margin', () => {
    expect(isTokenUsable(expiryFromNow(3600, now), now)).toBe(true);
  });

  it('refreshes a token that expires within the margin or has expired', () => {
    expect(isTokenUsable(now + 30_000, now)).toBe(false);
    expect(isTokenUsable(now + 60_000, now)).toBe(false);
    expect(isTokenUsable(now - 1, now)).toBe(false);
  });
});

describe('isSafePreviewType', () => {
  it('allows inert media and PDFs only', () => {
    expect(isSafePreviewType('image/png')).toBe(true);
    expect(isSafePreviewType('video/mp4; codecs="avc1"')).toBe(true);
    expect(isSafePreviewType('application/pdf')).toBe(true);
  });

  it('blocks types that can run script from a same-origin blob URL', () => {
    expect(isSafePreviewType('text/html')).toBe(false);
    expect(isSafePreviewType('image/svg+xml')).toBe(false);
    expect(isSafePreviewType('application/xhtml+xml')).toBe(false);
    expect(isSafePreviewType('')).toBe(false);
  });
});
