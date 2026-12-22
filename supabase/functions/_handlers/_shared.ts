import crypto from 'node:crypto';
import { Buffer } from 'node:buffer';
import { env } from 'node:process';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface ApiRequestEvent {
  httpMethod: string;
  headers: Record<string, string | undefined>;
  queryStringParameters?: Record<string, string | undefined> | null;
  body?: string | null;
}

export interface ApiResponse {
  statusCode: number;
  headers?: Record<string, string>;
  body: string;
}

export function getEnv(name: string): string {
  const value = env[name];
  if (!value) {
    throw new Error(`Missing required server environment variable: ${name}`);
  }
  return value;
}

export function createServiceSupabase(): SupabaseClient {
  return createClient(getEnv('SUPABASE_URL'), getEnv('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/**
 * The edge dispatcher enforces the allowed browser origins. These headers also keep the
 * handlers usable when invoked directly during development; `*` is never sent.
 */
export function corsHeaders(): Record<string, string> {
  const origin = env.APP_ORIGIN?.split(',')[0].trim();
  return {
    ...(origin
      ? {
          'Access-Control-Allow-Origin': origin,
          'Access-Control-Allow-Headers': 'Authorization, apikey, Content-Type, X-Client-Info',
          'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
          Vary: 'Origin',
        }
      : {}),
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
}

export function json(statusCode: number, data: unknown): ApiResponse {
  return {
    statusCode,
    headers: corsHeaders(),
    body: JSON.stringify(data),
  };
}

/**
 * Turns a thrown error into a response. Only errors that carry a `statusCode` were raised on
 * purpose with a user-safe message; anything else is logged (message only, never tokens)
 * and replaced by a generic message so internals such as env var names never reach the browser.
 */
export function errorResponse(err: unknown, fallbackMessage: string): ApiResponse {
  const { statusCode, code, message } = err as { statusCode?: number; code?: string; message?: string };
  if (statusCode) {
    return json(statusCode, { error: message || fallbackMessage, code });
  }
  console.error(fallbackMessage, message);
  return json(500, { error: fallbackMessage });
}

export async function requireAuthenticatedUser(
  event: ApiRequestEvent,
  supabase: SupabaseClient
): Promise<{ id: string; email?: string }> {
  const authHeader = event.headers.authorization || event.headers.Authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    throw Object.assign(new Error('Authentication required'), { statusCode: 401 });
  }
  const token = authHeader.slice(7).trim();
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) {
    throw Object.assign(new Error('Invalid or expired session'), { statusCode: 401 });
  }
  return { id: data.user.id, email: data.user.email };
}

function getEncryptionKey(version: number): Buffer {
  const keyName = version === 1 ? 'TOKEN_ENCRYPTION_KEY' : `TOKEN_ENCRYPTION_KEY_V${version}`;
  const hex = getEnv(keyName);
  const key = Buffer.from(hex, 'hex');
  if (key.length !== 32) {
    throw new Error(`${keyName} must be 64 hex characters (32 bytes)`);
  }
  return key;
}

function getActiveEncryptionKeyVersion(): number {
  const value = Number(env.TOKEN_ENCRYPTION_KEY_VERSION || '1');
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error('TOKEN_ENCRYPTION_KEY_VERSION must be a positive integer');
  }
  return value;
}

export function encryptToken(plaintext: string): {
  encrypted: string;
  iv: string;
  tag: string;
  keyVersion: number;
} {
  const keyVersion = getActiveEncryptionKeyVersion();
  const key = getEncryptionKey(keyVersion);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    encrypted: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    keyVersion,
  };
}

export function decryptToken(
  encryptedB64: string,
  ivB64: string,
  tagB64: string,
  keyVersion = 1
): string {
  const key = getEncryptionKey(keyVersion);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(encryptedB64, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function generatePkcePair(): { verifier: string; challenge: string } {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

export async function mintGoogleAccessToken(
  supabase: SupabaseClient,
  userId: string,
  connectedAccountId: string
): Promise<string> {
  const { data: tokenRow, error } = await supabase
    .from('google_account_tokens')
    .select('encrypted_refresh_token, encryption_iv, encryption_tag, key_version')
    .eq('connected_account_id', connectedAccountId)
    .eq('user_id', userId)
    .single();

  if (error || !tokenRow) {
    throw Object.assign(new Error('Google account token not found. Please reconnect.'), {
      statusCode: 401,
    });
  }

  const refreshToken = decryptToken(
    tokenRow.encrypted_refresh_token,
    tokenRow.encryption_iv,
    tokenRow.encryption_tag,
    tokenRow.key_version
  );

  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: getEnv('GOOGLE_CLIENT_ID'),
      client_secret: getEnv('GOOGLE_CLIENT_SECRET'),
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });

  if (!response.ok) {
    const failure = (await response.json().catch(() => ({}))) as { error?: string };
    // Only a revoked/expired grant means the user must reconnect; 5xx or network trouble must not.
    if (response.status === 401 || failure.error === 'invalid_grant') {
      await supabase
        .from('connected_google_accounts')
        .update({
          status: 'expired',
          last_error: 'Google authorization expired or was revoked. Please reconnect.',
          updated_at: new Date().toISOString(),
        })
        .eq('id', connectedAccountId)
        .eq('user_id', userId);

      throw Object.assign(new Error('Google account authentication expired.'), {
        statusCode: 401,
        code: 'GOOGLE_TOKEN_EXPIRED',
      });
    }
    throw Object.assign(new Error('Could not refresh Google access right now. Try again shortly.'), {
      statusCode: 502,
      code: 'RATE_LIMITED',
    });
  }

  const tokens = (await response.json()) as { access_token: string };
  return tokens.access_token;
}

export function sanitizeSegment(segment: string): string {
  return segment
    .replace(/[/\\:*?"<>|]/g, '_')
    .replace(/\.\./g, '_')
    .trim()
    .slice(0, 120);
}

/** Finds or creates a Drive folder by name (optionally under a parent) and returns its ID. */
export async function ensureDriveFolder(
  accessToken: string,
  name: string,
  parentId?: string
): Promise<string> {
  const safeName = sanitizeSegment(name);
  const qParts = [
    `mimeType = 'application/vnd.google-apps.folder'`,
    `name = '${safeName.replace(/'/g, "\\'")}'`,
    'trashed = false',
  ];
  if (parentId) qParts.push(`'${parentId}' in parents`);

  const searchUrl = new URL('https://www.googleapis.com/drive/v3/files');
  searchUrl.searchParams.set('q', qParts.join(' and '));
  searchUrl.searchParams.set('fields', 'files(id, name)');
  searchUrl.searchParams.set('pageSize', '1');

  const searchRes = await fetch(searchUrl.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (searchRes.ok) {
    const data = (await searchRes.json()) as { files?: Array<{ id: string }> };
    if (data.files && data.files.length > 0) return data.files[0].id;
  }

  const createRes = await fetch('https://www.googleapis.com/drive/v3/files', {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: safeName,
      mimeType: 'application/vnd.google-apps.folder',
      ...(parentId ? { parents: [parentId] } : {}),
    }),
  });
  if (!createRes.ok) throw new Error('Failed to create folder in Google Drive');
  return ((await createRes.json()) as { id: string }).id;
}

/** Parses a JSON request body, answering 400 (not 500) for malformed input. */
export function parseBody<T extends object>(event: ApiRequestEvent): Partial<T> {
  if (!event.body) return {};
  try {
    const parsed: unknown = JSON.parse(event.body);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Partial<T>;
  } catch {
    // fall through
  }
  throw Object.assign(new Error('Request body must be a JSON object'), { statusCode: 400 });
}

/** Normalises a client-supplied virtual folder path so it can never contain `..` or odd segments. */
export function sanitizeVirtualPath(path: unknown): string {
  if (typeof path !== 'string') return '/';
  const segments = path
    .split('/')
    .map((segment) => sanitizeSegment(segment))
    .filter((segment) => segment && segment !== '.' && segment !== '_')
    .slice(0, 8);
  return `/${segments.join('/')}`;
}
