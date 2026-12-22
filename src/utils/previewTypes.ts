const SAFE_PREVIEW_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/bmp',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/ogg',
]);

/**
 * Only inert media types may be previewed in the app. HTML, SVG and similar types can run
 * script when opened from a blob URL, which shares this app's origin and its stored session.
 */
export function isSafePreviewType(mimeType: string): boolean {
  return SAFE_PREVIEW_TYPES.has(mimeType.split(';')[0].trim().toLowerCase());
}
