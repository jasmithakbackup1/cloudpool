import {
  corsHeaders,
  createServiceSupabase,
  errorResponse,
  json,
  mintGoogleAccessToken,
  parseBody,
  requireAuthenticatedUser,
  ensureDriveFolder,
  sanitizeSegment,
  type ApiRequestEvent,
} from './_shared.ts';
import { env } from 'node:process';
import { classifyDriveFailure, createDriveError } from '../../../src/storage/driveErrors.ts';

const MAX_UPLOAD_BYTES = 50 * 1024 ** 3;
const MIME_TYPE_PATTERN = /^[\w.+-]+\/[\w.+-]+$/;

/**
 * Initiates a Google Drive v3 resumable upload session.
 * The browser uploads chunks DIRECTLY to the returned Google session URI,
 * so file payloads never touch Supabase Edge Functions or Supabase.
 */
export async function handler(event: ApiRequestEvent) {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: corsHeaders(), body: '' };
  }
  if (event.httpMethod !== 'POST') {
    return json(405, { error: 'Method not allowed' });
  }

  try {
    const supabase = createServiceSupabase();
    const user = await requireAuthenticatedUser(event, supabase);

    const body = parseBody<{
      accountId: string;
      filename: string;
      mimeType: string;
      fileSize: number;
      folderSegments: string[];
      origin: string;
      encrypted: boolean;
      encryptionSalt: string;
      encryptionNoncePrefix: string;
    }>(event);

    if (
      typeof body.accountId !== 'string' ||
      !body.accountId ||
      typeof body.filename !== 'string' ||
      !body.filename ||
      body.filename.length > 255 ||
      !Number.isSafeInteger(body.fileSize) ||
      (body.fileSize as number) < 0 ||
      (body.fileSize as number) > MAX_UPLOAD_BYTES
    ) {
      return json(400, { error: 'Missing or invalid upload parameters' });
    }
    if (body.mimeType !== undefined && (typeof body.mimeType !== 'string' || !MIME_TYPE_PATTERN.test(body.mimeType))) {
      return json(400, { error: 'Invalid MIME type' });
    }
    const fileSize = body.fileSize as number;
    if (body.encrypted && (!body.encryptionSalt || !body.encryptionNoncePrefix)) {
      return json(400, { error: 'Encrypted uploads require encryption metadata' });
    }

    // Reserve bytes atomically to prevent concurrent uploads over-allocating quota
    const { data: reservationId, error: reserveError } = await supabase.rpc('reserve_storage_bytes', {
      p_account_id: body.accountId,
      p_user_id: user.id,
      p_bytes: fileSize,
    });

    if (reserveError) {
      throw new Error('Could not reserve storage for upload');
    }
    if (!reservationId) {
      return json(409, {
        error: 'Insufficient available storage on selected account.',
        code: 'INSUFFICIENT_STORAGE',
      });
    }

    try {
      const accessToken = await mintGoogleAccessToken(supabase, user.id, body.accountId);

      // Ensure optional virtual folder hierarchy inside the Drive account
      let parentId: string | undefined;
      if (Array.isArray(body.folderSegments) && body.folderSegments.length > 0) {
        for (const seg of body.folderSegments.slice(0, 5)) {
          if (typeof seg !== 'string' || !seg) continue;
          parentId = await ensureDriveFolder(accessToken, seg, parentId);
        }
      }

      const safeFilename = sanitizeSegment(body.filename) || 'file';
      const uploadFilename = body.encrypted ? `${safeFilename}.cloudpool.enc` : safeFilename;
      const uploadMimeType = body.encrypted ? 'application/octet-stream' : body.mimeType || 'application/octet-stream';
      const initHeaders: Record<string, string> = {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': uploadMimeType,
        'X-Upload-Content-Length': String(fileSize),
      };

      // Google ties the session to this origin for CORS; prefer the configured one.
      const requestOrigin = env.APP_ORIGIN || body.origin;
      if (requestOrigin && /^https?:\/\/[^\s/]+$/.test(requestOrigin)) {
        initHeaders.Origin = requestOrigin;
      }

      const initRes = await fetch(
        'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,size,mimeType',
        {
          method: 'POST',
          headers: initHeaders,
          body: JSON.stringify({
            name: uploadFilename,
            mimeType: uploadMimeType,
            ...(body.encrypted
              ? {
                  appProperties: {
                    cloudpoolEncrypted: '1',
                    cloudpoolSalt: body.encryptionSalt,
                    cloudpoolNoncePrefix: body.encryptionNoncePrefix,
                  },
                }
              : {}),
            ...(parentId ? { parents: [parentId] } : {}),
          }),
        }
      );

      if (!initRes.ok) {
        const failureBody = await initRes.json().catch(() => undefined);
        const kind = classifyDriveFailure(initRes.status, failureBody);
        const statusByKind = { storage_full: 507, rate_limited: 429, api_quota: 429, auth_expired: 401 } as const;
        throw Object.assign(createDriveError(kind, initRes.status), {
          statusCode: statusByKind[kind as keyof typeof statusByKind] ?? 502,
        });
      }

      const sessionUri = initRes.headers.get('location') || initRes.headers.get('Location');
      if (!sessionUri) {
        throw new Error('Google Drive did not return a resumable session URI');
      }

      return json(200, { sessionUri, reservationId, parentFolderId: parentId || null });
    } catch (innerErr) {
      // Release reserved bytes if session initiation failed
      await supabase.rpc('release_storage_reservation', {
        p_reservation_id: reservationId,
        p_user_id: user.id,
      });
      throw innerErr;
    }
  } catch (err) {
    return errorResponse(err, 'Could not initialize upload session');
  }
}
