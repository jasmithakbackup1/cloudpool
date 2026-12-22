import type { FileCategory } from '@/types';

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];

export function formatBytes(bytes: number, decimals = 1): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const k = 1024;
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), UNITS.length - 1);
  const value = bytes / Math.pow(k, i);
  return `${value.toFixed(i === 0 ? 0 : decimals)} ${UNITS[i]}`;
}

export function formatPercent(used: number, total: number): number {
  if (!total || total <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((used / total) * 100)));
}

export function formatRelativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

export function detectCategory(mimeType: string, filename: string): FileCategory {
  const mime = mimeType.toLowerCase();
  const ext = filename.toLowerCase().split('.').pop() || '';
  if (mime.startsWith('image/') || ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif', 'gif', 'raw', 'dng'].includes(ext)) {
    return 'photo';
  }
  if (mime.startsWith('video/') || ['mp4', 'mov', 'mkv', 'webm', 'avi', '3gp'].includes(ext)) {
    return 'video';
  }
  if (
    mime.includes('zip') ||
    mime.includes('tar') ||
    mime.includes('gzip') ||
    mime.includes('7z') ||
    ['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)
  ) {
    return 'archive';
  }
  if (
    mime.includes('pdf') ||
    mime.includes('document') ||
    mime.includes('text') ||
    mime.includes('spreadsheet') ||
    mime.includes('presentation') ||
    ['pdf', 'doc', 'docx', 'txt', 'md', 'csv', 'xlsx', 'pptx'].includes(ext)
  ) {
    return 'document';
  }
  return 'other';
}

export function buildVirtualPath(
  category: FileCategory,
  date: Date,
  organizeFolders: boolean,
  rootFolderName = 'CloudPool'
): string {
  if (!organizeFolders) return `/${rootFolderName}`;
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const safeRoot = rootFolderName.replace(/[/\\:*?"<>|]/g, '_').trim() || 'CloudPool';
  if (category === 'photo') return `/${safeRoot}/Photos/${year}/${month}`;
  if (category === 'video') return `/${safeRoot}/Videos/${year}/${month}`;
  if (category === 'document') return `/${safeRoot}/Documents/${year}`;
  if (category === 'archive') return `/${safeRoot}/Archives/${year}`;
  return `/${safeRoot}/Files/${year}`;
}

export function validateFilename(name: string): string {
  return name.replace(/[/\\:*?"<>|]/g, '_').replace(/\.\./g, '_').trim() || 'untitled';
}

export const MAX_SINGLE_FILE_BYTES = 50 * 1024 * 1024 * 1024; // 50 GB safety cap
export const GB = 1024 * 1024 * 1024;
export const MB = 1024 * 1024;
