import {
  corsHeaders,
  createServiceSupabase,
  errorResponse,
  json,
  mintGoogleAccessToken,
  parseBody,
  requireAuthenticatedUser,
  type ApiRequestEvent,
} from './_shared.ts';

export async function handler(event: ApiRequestEvent) {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: corsHeaders(), body: '' };
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed' });

  try {
    const supabase = createServiceSupabase();
    const user = await requireAuthenticatedUser(event, supabase);
    const body = parseBody<{ fileId: string }>(event);
    if (!body.fileId) return json(400, { error: 'fileId is required' });

    const { data: file, error } = await supabase
      .from('uploaded_files')
      .select(
        'id, connected_account_id, google_file_id, filename, file_size, mime_type, encrypted, encryption_salt, encryption_nonce_prefix'
      )
      .eq('id', body.fileId)
      .eq('user_id', user.id)
      .eq('upload_status', 'completed')
      .single();
    if (error || !file?.connected_account_id || !file.google_file_id) {
      return json(404, { error: 'Uploaded file was not found in your catalog' });
    }

    const accessToken = await mintGoogleAccessToken(supabase, user.id, file.connected_account_id);
    return json(200, {
      accessToken,
      googleFileId: file.google_file_id,
      filename: file.filename,
      fileSize: Number(file.file_size),
      mimeType: file.mime_type,
      encrypted: Boolean(file.encrypted),
      encryptionSalt: file.encryption_salt || undefined,
      encryptionNoncePrefix: file.encryption_nonce_prefix || undefined,
    });
  } catch (err) {
    return errorResponse(err, 'Could not access file');
  }
}
