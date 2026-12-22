import {
  createServiceSupabase,
  errorResponse,
  json,
  parseBody,
  requireAuthenticatedUser,
  type ApiRequestEvent,
} from './_shared.ts';

interface ClaimBody {
  sha256?: string;
  fileSize?: number;
}

export async function handler(event: ApiRequestEvent) {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: {}, body: '' };
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed' });

  try {
    const supabase = createServiceSupabase();
    const user = await requireAuthenticatedUser(event, supabase);
    const body = parseBody<ClaimBody>(event);
    if (
      typeof body.sha256 !== 'string' ||
      body.sha256.length < 8 ||
      body.sha256.length > 300 ||
      !Number.isSafeInteger(body.fileSize) ||
      Number(body.fileSize) < 0
    ) {
      return json(400, { error: 'A valid file fingerprint and size are required' });
    }

    const { data, error } = await supabase.rpc('claim_upload_fingerprint', {
      p_user_id: user.id,
      p_sha256: body.sha256,
      p_file_size: body.fileSize,
    });
    if (error) return json(500, { error: 'Could not check the upload fingerprint' });

    const result = Array.isArray(data) ? data[0] : data;
    if (!result?.outcome) return json(500, { error: 'Could not claim the upload fingerprint' });
    return json(200, {
      outcome: result.outcome as 'claimed' | 'duplicate' | 'busy',
      claimToken: result.outcome === 'claimed' ? result.claim_token || undefined : undefined,
    });
  } catch (err) {
    return errorResponse(err, 'Could not claim the upload fingerprint');
  }
}
