import type { AppSettings } from '@/types';
import { MB } from '@/utils/format';

export const STORAGE_KEY_SETTINGS = 'cloudpool_settings_v1';
export const STORAGE_KEY_DEMO_ACCOUNTS = 'cloudpool_demo_accounts_v1';
export const STORAGE_KEY_DEMO_FILES = 'cloudpool_demo_files_v1';

export const DEFAULT_SETTINGS: AppSettings = {
  storageStrategy: 'fill_first',
  organizeFolders: true,
  rootFolderName: 'CloudPool',
  reserveBufferBytes: 500 * MB,
  maxUsagePercent: 98,
  roundRobinIndex: 0,
  theme: 'system',
  defaultTarget: 'google_drive',
  encryptUploads: false,
  storageSaver: false,
};

export function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

/** Keeps the percentage in a range that always leaves Gmail some headroom. */
export function clampUsagePercent(value: unknown): number {
  const percent = Number(value);
  if (!Number.isFinite(percent)) return DEFAULT_SETTINGS.maxUsagePercent;
  return Math.min(99, Math.max(50, Math.round(percent)));
}

export function loadSettings(): AppSettings {
  const saved = loadJson<Partial<AppSettings>>(STORAGE_KEY_SETTINGS, {});
  return {
    ...DEFAULT_SETTINGS,
    ...saved,
    // 50 MB was the old default and is too small to protect Gmail.
    reserveBufferBytes:
      saved.reserveBufferBytes === 50 * MB
        ? DEFAULT_SETTINGS.reserveBufferBytes
        : saved.reserveBufferBytes ?? DEFAULT_SETTINGS.reserveBufferBytes,
    maxUsagePercent: clampUsagePercent(saved.maxUsagePercent ?? DEFAULT_SETTINGS.maxUsagePercent),
  };
}
