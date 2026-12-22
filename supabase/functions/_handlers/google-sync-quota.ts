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
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: corsHeaders(), body: '' };
  }
  if (event.httpMethod !== 'POST') {
    return json(405, { error: 'Method not allowed' });
  }

  try {
    const supabase = createServiceSupabase();
    const user = await requireAuthenticatedUser(event, supabase);
    const body = parseBody<{ accountId: string }>(event);

    const { error: cleanupError } = await supabase.rpc('expire_upload_reservations');
    if (cleanupError) {
      return json(500, { error: 'Failed to clean up expired upload reservations' });
    }

    let query = supabase
      .from('connected_google_accounts')
      .select('id, google_email, status')
      .eq('user_id', user.id);

    if (body.accountId) {
      query = query.eq('id', body.accountId);
    }

    const { data: accounts, error } = await query;
    if (error) return json(500, { error: 'Failed to load connected accounts' });

    const results: Array<{ accountId: string; ok: boolean; error?: string }> = [];

    for (const account of accounts || []) {
      try {
        const accessToken = await mintGoogleAccessToken(supabase, user.id, account.id);
        const aboutRes = await fetch(
          'https://www.googleapis.com/drive/v3/about?fields=storageQuota',
          { headers: { Authorization: `Bearer ${accessToken}` } }
        );

        if (!aboutRes.ok) {
          throw new Error(`Drive API returned ${aboutRes.status}`);
        }

        const about = (await aboutRes.json()) as {
          storageQuota?: {
            limit?: string;
            usage?: string;
            usageInDrive?: string;
            usageInDriveTrash?: string;
          };
        };

        const limit = Number(about.storageQuota?.limit || 15 * 1024 * 1024 * 1024);
        const usage = Number(about.storageQuota?.usage || 0);
        const available = Math.max(0, limit - usage);
        const ratio = limit > 0 ? usage / limit : 0;

        await supabase.from('storage_accounts').upsert(
          {
            user_id: user.id,
            connected_account_id: account.id,
            total_bytes: limit,
            used_bytes: usage,
            available_bytes: available,
            usage_in_drive_bytes: Number(about.storageQuota?.usageInDrive || 0),
            usage_in_trash_bytes: Number(about.storageQuota?.usageInDriveTrash || 0),
            last_synced_at: new Date().toISOString(),
            status: ratio >= 0.98 ? 'full' : ratio >= 0.85 ? 'low' : 'ok',
          },
          { onConflict: 'connected_account_id' }
        );

        await supabase
          .from('connected_google_accounts')
          .update({
            status: ratio >= 0.98 ? 'full' : 'connected',
            last_checked_at: new Date().toISOString(),
            last_error: null,
          })
          .eq('id', account.id)
          .eq('user_id', user.id);

        results.push({ accountId: account.id, ok: true });
      } catch (accountErr) {
        const message = accountErr instanceof Error ? accountErr.message : 'Sync failed';
        results.push({ accountId: account.id, ok: false, error: message });
      }
    }

    return json(200, { results });
  } catch (err) {
    return errorResponse(err, 'Quota sync failed');
  }
}
