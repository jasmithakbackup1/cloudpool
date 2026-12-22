/**
 * Largest picked photo the serverless transfer relays (it must finish inside the function
 * time limit); bigger items and videos use the browser path.
 */
export const MAX_SERVER_TRANSFER_BYTES = 15 * 1024 * 1024;

/**
 * Picker `baseUrl`s are always HTTPS links on Google's content hosts. Rejecting anything else
 * stops the transfer function from being used to fetch arbitrary URLs (SSRF).
 */
export function isGooglePhotosContentUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      /(^|\.)(googleusercontent|ggpht)\.com$/.test(url.hostname)
    );
  } catch {
    return false;
  }
}

/** SHA-256 hex digests are used as-is; this keeps names safe for Drive and the catalog. */
export function safeTransferFilename(name: unknown, fallback: string): string {
  const cleaned =
    typeof name === 'string' ? name.replace(/[/\\:*?"<>|\u0000-\u001f]/g, '_').replace(/\.\./g, '_').trim() : '';
  return (cleaned || fallback).slice(0, 255);
}
