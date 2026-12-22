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
      .select('id, connected_account_id, google_file_id')
      .eq('id', body.fileId)
      .eq('user_id', user.id)
      .eq('upload_status', 'completed')
      .single();
    if (error || !file?.connected_account_id || !file.google_file_id) {
      return json(404, { error: 'Uploaded file was not found in your catalog' });
    }

    const accessToken = await mintGoogleAccessToken(supabase, user.id, file.connected_account_id);
    const driveResponse = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.google_file_id)}`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ trashed: true }),
      }
    );
    if (!driveResponse.ok) return json(502, { error: `Google Drive rejected the trash request (${driveResponse.status})` });

    const { error: updateError } = await supabase
      .from('uploaded_files')
      .update({ upload_status: 'deleted' })
      .eq('id', file.id)
      .eq('user_id', user.id);
    if (updateError) {
      return json(500, { error: 'Drive file was moved to Trash, but CloudPool metadata could not be updated' });
    }
    return json(200, { ok: true });
  } catch (err) {
    return errorResponse(err, 'Could not move file to Drive Trash');
  }
}
