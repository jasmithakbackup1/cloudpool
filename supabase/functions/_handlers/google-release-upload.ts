import {
  corsHeaders,
  createServiceSupabase,
  errorResponse,
  json,
  parseBody,
  requireAuthenticatedUser,
  type ApiRequestEvent,
} from './_shared.ts';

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
    const body = parseBody<{ reservationId: string; claimToken: string }>(event);
    if (!body.reservationId && !body.claimToken) {
      return json(400, { error: 'reservationId or claimToken is required' });
    }

    if (body.reservationId) {
      const { error } = await supabase.rpc('release_storage_reservation', {
        p_reservation_id: body.reservationId,
        p_user_id: user.id,
      });
      if (error) {
        return json(500, { error: 'Failed to release upload reservation' });
      }
    }
    if (body.claimToken) {
      const { error } = await supabase
        .from('upload_dedupe_claims')
        .delete()
        .eq('user_id', user.id)
        .eq('claim_token', body.claimToken)
        .is('uploaded_file_id', null);
      if (error) return json(500, { error: 'Failed to release duplicate-protection claim' });
    }

    return json(200, { ok: true });
  } catch (err) {
    return errorResponse(err, 'Reservation release failed');
  }
}
