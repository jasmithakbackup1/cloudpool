import {
  corsHeaders,
  createServiceSupabase,
  decryptToken,
  errorResponse,
  json,
  parseBody,
  requireAuthenticatedUser,
  type ApiRequestEvent,
} from './_shared.ts';

/**
 * Revokes Google OAuth token and disconnects the account from CloudPool.
 * Files already uploaded to Google Drive remain safely inside the user's Google account.
 */
export async function handler(event: ApiRequestEvent) {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: corsHeaders(), body: '' };
  }
  if (event.httpMethod !== 'POST' && event.httpMethod !== 'DELETE') {
    return json(405, { error: 'Method not allowed' });
  }

  try {
    const supabase = createServiceSupabase();
    const user = await requireAuthenticatedUser(event, supabase);
    const body = parseBody<{ accountId: string }>(event);
    if (!body.accountId) {
      return json(400, { error: 'accountId is required' });
    }

    const { data: tokenRow } = await supabase
      .from('google_account_tokens')
      .select('encrypted_refresh_token, encryption_iv, encryption_tag, key_version')
      .eq('connected_account_id', body.accountId)
      .eq('user_id', user.id)
      .single();

    if (tokenRow) {
      try {
        const refreshToken = decryptToken(
          tokenRow.encrypted_refresh_token,
          tokenRow.encryption_iv,
          tokenRow.encryption_tag,
          tokenRow.key_version
        );
        await fetch('https://oauth2.googleapis.com/revoke', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token: refreshToken }),
        });
      } catch {
        // Proceed with local removal even if remote revoke fails (e.g., already revoked)
      }
    }

    await supabase
      .from('connected_google_accounts')
      .delete()
      .eq('id', body.accountId)
      .eq('user_id', user.id);

    return json(200, { ok: true });
  } catch (err) {
    return errorResponse(err, 'Could not disconnect the account');
  }
}
