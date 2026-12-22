import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { uploadFileResumable } from '@/services/google/driveUpload';
import { MAX_CHUNK_RETRIES } from '@/utils/retry';

const SESSION = 'https://upload.example/session';
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });
const reason = (value: string) => ({ error: { errors: [{ reason: value }] } });

function makeFile(size = 1024) {
  return new File([new Uint8Array(size)], 'photo.jpg', { type: 'image/jpeg' });
}

function callbacks() {
  return {
    signal: new AbortController().signal,
    onProgress: vi.fn(),
    onStatus: vi.fn(),
    onOffset: vi.fn(),
  };
}

/** Distinguishes progress queries (Content-Range "bytes STAR/total") from real chunk uploads. */
const isProgressQuery = (init?: RequestInit) =>
  String((init?.headers as Record<string, string>)['Content-Range']).startsWith('bytes */');

describe('uploadFileResumable', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    vi.useFakeTimers();
  });

  afterEach(() => {
    fetchMock.mockReset();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('uploads a small file in one request', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { id: 'drive-1', name: 'photo.jpg', size: '1024' }));
    const cb = callbacks();
    const result = await uploadFileResumable(makeFile(), SESSION, 0, cb);
    expect(result.googleFileId).toBe('drive-1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(cb.onProgress).toHaveBeenLastCalledWith(1024, 100);
  });

  it('retries a temporary 503, re-checks the session offset, and then succeeds without duplicating', async () => {
    fetchMock.mockImplementation(async (_url, init) => {
      if (isProgressQuery(init)) return new Response(null, { status: 308 });
      return chunkCalls++ === 0 ? json(503, {}) : json(200, { id: 'drive-2' });
    });
    let chunkCalls = 0;
    const cb = callbacks();
    const promise = uploadFileResumable(makeFile(), SESSION, 0, cb);
    await vi.runAllTimersAsync();
    await expect(promise).resolves.toMatchObject({ googleFileId: 'drive-2' });
    expect(chunkCalls).toBe(2);
    expect(cb.onStatus).toHaveBeenCalledWith('Connection lost — retrying...');
  });

  it('retries after a network error', async () => {
    let chunkCalls = 0;
    fetchMock.mockImplementation(async (_url, init) => {
      if (isProgressQuery(init)) return new Response(null, { status: 308 });
      if (chunkCalls++ === 0) throw new TypeError('Failed to fetch');
      return json(200, { id: 'drive-3' });
    });
    const promise = uploadFileResumable(makeFile(), SESSION, 0, callbacks());
    await vi.runAllTimersAsync();
    await expect(promise).resolves.toMatchObject({ googleFileId: 'drive-3' });
  });

  it('stops immediately with INSUFFICIENT_STORAGE when the account is full', async () => {
    fetchMock.mockResolvedValue(json(403, reason('storageQuotaExceeded')));
    await expect(uploadFileResumable(makeFile(), SESSION, 0, callbacks())).rejects.toMatchObject({
      code: 'INSUFFICIENT_STORAGE',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not retry an expired token', async () => {
    fetchMock.mockResolvedValue(json(401, {}));
    await expect(uploadFileResumable(makeFile(), SESSION, 0, callbacks())).rejects.toMatchObject({
      code: 'GOOGLE_TOKEN_EXPIRED',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not retry permanent client errors', async () => {
    fetchMock.mockResolvedValue(json(400, {}));
    await expect(uploadFileResumable(makeFile(), SESSION, 0, callbacks())).rejects.toThrow(/\(400\)/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('gives up on a persistent rate limit after the maximum retries and reports RATE_LIMITED', async () => {
    let chunkCalls = 0;
    fetchMock.mockImplementation(async (_url, init) => {
      if (isProgressQuery(init)) return new Response(null, { status: 308 });
      chunkCalls += 1;
      return json(403, reason('userRateLimitExceeded'));
    });
    const promise = uploadFileResumable(makeFile(), SESSION, 0, callbacks());
    const assertion = expect(promise).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    await vi.runAllTimersAsync();
    await assertion;
    expect(chunkCalls).toBe(MAX_CHUNK_RETRIES + 1);
  });

  it('stops without retrying when the user pauses the upload', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      uploadFileResumable(makeFile(), SESSION, 0, { ...callbacks(), signal: controller.signal })
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('resumes from the offset Google reports and finishes if Drive already has the file', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { id: 'drive-4', size: '1024' }));
    const result = await uploadFileResumable(makeFile(), SESSION, 512, callbacks());
    expect(result.googleFileId).toBe('drive-4');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
