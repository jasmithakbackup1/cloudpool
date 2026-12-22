import {
  createServiceSupabase,
  errorResponse,
  json,
  mintGoogleAccessToken,
  parseBody,
  requireAuthenticatedUser,
  sanitizeVirtualPath,
  type ApiRequestEvent,
} from './_shared.ts';

interface FinalizeUploadBody {
  accountId?: string;
  reservationId?: string;
  googleFileId?: string;
  filename?: string;
  virtualPath?: string;
  fileSize?: number;
  mimeType?: string;
  category?: 'photo' | 'video' | 'document' | 'archive' | 'other';
  sha256?: string;
  claimToken?: string;
  encrypted?: boolean;
  encryptionSalt?: string;
  encryptionNoncePrefix?: string;
}

export async function handler(event: ApiRequestEvent) {
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed' });

  try {
    const supabase = createServiceSupabase();
    const user = await requireAuthenticatedUser(event, supabase);
    const body = parseBody<FinalizeUploadBody>(event);
    if (
      typeof body.accountId !== 'string' ||
      typeof body.googleFileId !== 'string' ||
      typeof body.filename !== 'string' ||
      !body.accountId ||
      !body.googleFileId ||
      !body.filename ||
      body.filename.length > 255 ||
      !Number.isSafeInteger(body.fileSize) ||
      Number(body.fileSize) < 0 ||
      typeof body.mimeType !== 'string' ||
      !body.mimeType ||
      body.mimeType.length > 255 ||
      typeof body.sha256 !== 'string' ||
      !body.sha256 ||
      body.sha256.length > 300 ||
      !body.category ||
      !['photo', 'video', 'document', 'archive', 'other'].includes(body.category)
    ) {
      return json(400, { error: 'Missing or invalid upload metadata' });
    }
    if (body.encrypted && (!body.encryptionSalt || !body.encryptionNoncePrefix)) {
      return json(400, { error: 'Encrypted upload metadata is incomplete' });
    }

    if (body.claimToken) {
      const { data: claim, error: claimError } = await supabase
        .from('upload_dedupe_claims')
        .select('uploaded_file_id, expires_at')
        .eq('user_id', user.id)
        .eq('sha256', body.sha256)
        .eq('file_size', body.fileSize)
        .eq('claim_token', body.claimToken)
        .maybeSingle();
      if (claimError) return json(500, { error: 'Could not verify the upload fingerprint claim' });
      if (
        !claim ||
        (!claim.uploaded_file_id && claim.expires_at && new Date(claim.expires_at).getTime() < Date.now())
      ) {
        return json(409, { error: 'Upload fingerprint claim expired. Check for an existing upload before retrying.' });
      }
      if (claim.uploaded_file_id) {
        const { data: claimedFile, error: claimedFileError } = await supabase
          .from('uploaded_files')
          .select('google_file_id')
          .eq('id', claim.uploaded_file_id)
          .eq('user_id', user.id)
          .maybeSingle();
        if (claimedFileError) return json(500, { error: 'Could not verify completed upload claim' });
        if (claimedFile?.google_file_id !== body.googleFileId) {
          return json(409, { error: 'This file fingerprint is already backed up in CloudPool.' });
        }
      }
    }

    if (body.reservationId) {
      const { data: reservation, error: reservationError } = await supabase
        .from('upload_reservations')
        .select('id')
        .eq('id', body.reservationId)
        .eq('user_id', user.id)
        .eq('connected_account_id', body.accountId)
        .maybeSingle();
      if (reservationError) return json(500, { error: 'Could not verify upload reservation' });
      if (!reservation) {
        return json(403, { error: 'Upload reservation does not belong to this user or account' });
      }
    }

    const accessToken = await mintGoogleAccessToken(supabase, user.id, body.accountId);
    const driveResponse = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(body.googleFileId)}?fields=id,trashed,parents`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (!driveResponse.ok) {
      return json(502, { error: 'Could not verify the uploaded Google Drive file' });
    }
    const driveFile = (await driveResponse.json()) as { id?: string; trashed?: boolean; parents?: string[] };
    if (driveFile.id !== body.googleFileId || driveFile.trashed) {
      return json(400, { error: 'Google Drive file is missing or in the trash' });
    }

    const fileMetadata = {
      user_id: user.id,
      connected_account_id: body.accountId,
      filename: body.filename,
      virtual_path: sanitizeVirtualPath(body.virtualPath),
      file_size: body.fileSize,
      mime_type: body.mimeType,
      category: body.category,
      sha256: body.sha256,
      google_file_id: body.googleFileId,
      drive_parent_id: driveFile.parents?.[0] || null,
      storage_target: 'google_drive',
      upload_status: 'completed',
      encrypted: Boolean(body.encrypted),
      encryption_salt: body.encrypted ? body.encryptionSalt : null,
      encryption_nonce_prefix: body.encrypted ? body.encryptionNoncePrefix : null,
    };
    const { data: existingFile, error: existingError } = await supabase
      .from('uploaded_files')
      .select('id')
      .eq('user_id', user.id)
      .eq('connected_account_id', body.accountId)
      .eq('google_file_id', body.googleFileId)
      .limit(1)
      .maybeSingle();
    if (existingError) return json(500, { error: 'Could not check existing upload metadata' });

    const { data: fileRow, error: saveError } = existingFile
      ? await supabase
          .from('uploaded_files')
          .update(fileMetadata)
          .eq('id', existingFile.id)
          .eq('user_id', user.id)
          .select('id')
          .single()
      : await supabase.from('uploaded_files').insert(fileMetadata).select('id').single();
    if (saveError || !fileRow) {
      return json(500, { error: 'Could not save uploaded file metadata' });
    }

    if (body.reservationId) {
      const { error: releaseError } = await supabase.rpc('release_storage_reservation', {
        p_reservation_id: body.reservationId,
        p_user_id: user.id,
      });
      if (releaseError) {
        return json(500, { error: 'File saved, but its quota reservation could not be released' });
      }
    }
    if (body.claimToken) {
      const { error: claimError } = await supabase
        .from('upload_dedupe_claims')
        .update({ uploaded_file_id: fileRow.id, expires_at: null })
        .eq('user_id', user.id)
        .eq('sha256', body.sha256)
        .eq('file_size', body.fileSize)
        .eq('claim_token', body.claimToken);
      if (claimError) {
        return json(500, { error: 'File saved, but duplicate protection could not be finalized' });
      }
    }
    return json(200, { fileId: fileRow.id, driveParentId: driveFile.parents?.[0] || null });
  } catch (err) {
    return errorResponse(err, 'Could not finalize upload');
  }
}
