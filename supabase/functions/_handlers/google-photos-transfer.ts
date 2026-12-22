import { createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import {
  corsHeaders,
  createServiceSupabase,
  ensureDriveFolder,
  errorResponse,
  json,
  mintGoogleAccessToken,
  parseBody,
  requireAuthenticatedUser,
  type ApiRequestEvent,
} from './_shared.ts';
import { classifyDriveFailure, driveFailureCode, isAccountLevelFailure } from '../../../src/storage/driveErrors.ts';
import {
  isGooglePhotosContentUrl,
  MAX_SERVER_TRANSFER_BYTES,
  safeTransferFilename,
} from '../../../src/storage/photosTransfer.ts';

interface TransferBody {
  baseUrl?: string;
  filename?: string;
  mimeType?: string;
  photosAccessToken?: string;
}

const MIME_PATTERN = /^image\/[\w.+-]+$/;
const VIRTUAL_PATH = '/CloudPool/Photos';

class TransferError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly statusCode = 409
  ) {
    super(message);
  }
}

/**
 * Copies ONE picked Google Photos image into the pool without the phone uploading anything:
 * Google Photos -> this function -> Google Drive. The bytes are held in memory only for the
 * request and never stored. Videos and larger files return USE_BROWSER so the client falls back.
 */
export async function handler(event: ApiRequestEvent) {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: corsHeaders(), body: '' };
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed' });

  let claimToken: string | undefined;
  const supabase = createServiceSupabase();
  try {
    const user = await requireAuthenticatedUser(event, supabase);
    const body = parseBody<TransferBody>(event);
    if (
      !isGooglePhotosContentUrl(body.baseUrl) ||
      typeof body.photosAccessToken !== 'string' ||
      !body.photosAccessToken ||
      typeof body.mimeType !== 'string' ||
      !MIME_PATTERN.test(body.mimeType)
    ) {
      throw new TransferError('Only picked Google Photos images can be transferred here.', 'USE_BROWSER', 400);
    }
    const filename = safeTransferFilename(body.filename, 'photo.jpg');

    const download = await fetch(`${body.baseUrl}=d`, {
      headers: { Authorization: `Bearer ${body.photosAccessToken}` },
      signal: AbortSignal.timeout(12_000),
    });
    if (!download.ok) {
      throw new TransferError(`Google Photos refused the download (${download.status}).`, 'USE_BROWSER', 502);
    }
    const declared = Number(download.headers.get('content-length') || 0);
    if (declared > MAX_SERVER_TRANSFER_BYTES) {
      throw new TransferError('Item is too large for server transfer.', 'USE_BROWSER', 413);
    }
    const bytes = Buffer.from(await download.arrayBuffer());
    if (bytes.length === 0 || bytes.length > MAX_SERVER_TRANSFER_BYTES) {
      throw new TransferError('Item is too large for server transfer.', 'USE_BROWSER', 413);
    }
    const sha256 = createHash('sha256').update(bytes).digest('hex');

    const { data: claimData, error: claimError } = await supabase.rpc('claim_upload_fingerprint', {
      p_user_id: user.id,
      p_sha256: sha256,
      p_file_size: bytes.length,
    });
    if (claimError) throw new Error('Could not check for duplicates');
    const claim = Array.isArray(claimData) ? claimData[0] : claimData;
    if (claim?.outcome === 'duplicate') return json(200, { outcome: 'duplicate', filename });
    if (claim?.outcome === 'busy') return json(200, { outcome: 'busy', filename });
    if (claim?.outcome !== 'claimed' || !claim.claim_token) throw new Error('Could not claim the upload');
    claimToken = claim.claim_token as string;

    const { data: accounts, error: accountsError } = await supabase
      .from('connected_google_accounts')
      .select('id, google_email')
      .eq('user_id', user.id)
      .eq('status', 'connected')
      .order('priority_order', { ascending: true });
    if (accountsError) throw new Error('Could not load connected accounts');

    let lastFailure = 'No connected Google account has enough free space.';
    for (const account of accounts || []) {
      const { data: reservationId, error: reserveError } = await supabase.rpc('reserve_storage_bytes', {
        p_account_id: account.id,
        p_user_id: user.id,
        p_bytes: bytes.length,
      });
      if (reserveError) throw new Error('Could not reserve storage');
      if (!reservationId) continue; // quota, reserve buffer or usage limit would be violated

      const release = () =>
        supabase.rpc('release_storage_reservation', { p_reservation_id: reservationId, p_user_id: user.id });
      try {
        const accessToken = await mintGoogleAccessToken(supabase, user.id, account.id);
        let parentId: string | undefined;
        for (const segment of VIRTUAL_PATH.split('/').filter(Boolean)) {
          parentId = await ensureDriveFolder(accessToken, segment, parentId);
        }

        const init = await fetch(
          'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id',
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json; charset=UTF-8',
              'X-Upload-Content-Type': body.mimeType,
              'X-Upload-Content-Length': String(bytes.length),
            },
            body: JSON.stringify({ name: filename, mimeType: body.mimeType, parents: parentId ? [parentId] : [] }),
          }
        );
        const sessionUri = init.headers.get('location');
        if (!init.ok || !sessionUri) {
          throw Object.assign(new Error('init'), {
            driveStatus: init.status,
            driveBody: await init.json().catch(() => undefined),
          });
        }
        const put = await fetch(sessionUri, {
          method: 'PUT',
          headers: { 'Content-Length': String(bytes.length), 'Content-Type': body.mimeType },
          body: bytes,
          signal: AbortSignal.timeout(15_000),
        });
        if (!put.ok) {
          throw Object.assign(new Error('put'), {
            driveStatus: put.status,
            driveBody: await put.json().catch(() => undefined),
          });
        }
        const uploaded = (await put.json()) as { id?: string };
        if (!uploaded.id) throw new Error('Google Drive did not return a file ID');

        const { data: fileRow, error: saveError } = await supabase
          .from('uploaded_files')
          .insert({
            user_id: user.id,
            connected_account_id: account.id,
            filename,
            virtual_path: VIRTUAL_PATH,
            file_size: bytes.length,
            mime_type: body.mimeType,
            category: 'photo',
            sha256,
            google_file_id: uploaded.id,
            drive_parent_id: parentId || null,
            storage_target: 'google_drive',
            upload_status: 'completed',
            encrypted: false,
          })
          .select('id')
          .single();
        if (saveError || !fileRow) throw new Error('Could not save uploaded file metadata');

        await release();
        await supabase
          .from('upload_dedupe_claims')
          .update({ uploaded_file_id: fileRow.id, expires_at: null })
          .eq('user_id', user.id)
          .eq('claim_token', claimToken);
        claimToken = undefined;
        return json(200, { outcome: 'transferred', filename, accountEmail: account.google_email });
      } catch (accountError) {
        await release();
        const status = (accountError as { driveStatus?: number }).driveStatus;
        if (status) {
          const kind = classifyDriveFailure(status, (accountError as { driveBody?: unknown }).driveBody);
          const code = driveFailureCode(kind);
          if (isAccountLevelFailure(code)) {
            lastFailure = `${account.google_email}: Google rejected the upload (${code}).`;
            continue; // fail over to the next account
          }
          throw new TransferError(`Google Drive rejected the upload (${status}).`, 'DRIVE_REJECTED', 502);
        }
        if ((accountError as { code?: string }).code === 'GOOGLE_TOKEN_EXPIRED') {
          lastFailure = `${account.google_email}: authentication expired.`;
          continue;
        }
        throw accountError;
      }
    }
    throw new TransferError(lastFailure, 'INSUFFICIENT_STORAGE', 409);
  } catch (err) {
    if (claimToken) {
      await supabase
        .from('upload_dedupe_claims')
        .delete()
        .eq('claim_token', claimToken)
        .is('uploaded_file_id', null);
    }
    if (err instanceof TransferError) return json(err.statusCode, { error: err.message, code: err.code });
    return errorResponse(err, 'Could not transfer this Google Photos item');
  }
}
