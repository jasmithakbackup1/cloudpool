import {
  createServiceSupabase,
  errorResponse,
  json,
  requireAuthenticatedUser,
  type ApiRequestEvent,
} from './_shared.ts';

const DEFAULT_RESERVE_BYTES = 500 * 1024 * 1024;
const DEFAULT_MAX_USAGE_PERCENT = 98;

export async function handler(event: ApiRequestEvent) {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: {}, body: '' };
  if (event.httpMethod !== 'GET' && event.httpMethod !== 'POST') {
    return json(405, { error: 'Method not allowed' });
  }

  try {
    const supabase = createServiceSupabase();
    const user = await requireAuthenticatedUser(event, supabase);
    const [{ data: accounts, error: accountError }, { data: quotas, error: quotaError }, { data: settings }] =
      await Promise.all([
        supabase
          .from('connected_google_accounts')
          .select('id, google_email, display_name, status, priority_order, scopes')
          .eq('user_id', user.id)
          .order('priority_order', { ascending: true }),
        supabase
          .from('storage_accounts')
          .select('connected_account_id, total_bytes, used_bytes, available_bytes, reserved_bytes, last_synced_at, status')
          .eq('user_id', user.id),
        supabase
          .from('application_settings')
          .select('storage_strategy, reserve_buffer_bytes, max_usage_percent')
          .eq('user_id', user.id)
          .maybeSingle(),
      ]);

    if (accountError || quotaError) {
      return json(500, { error: 'Could not load CloudPool mobile settings' });
    }

    const quotaByAccount = new Map((quotas || []).map((quota) => [quota.connected_account_id, quota]));
    return json(200, {
      accounts: (accounts || []).map((account) => {
        const quota = quotaByAccount.get(account.id);
        return {
          id: account.id,
          email: account.google_email,
          displayName: account.display_name || account.google_email,
          status: quota?.status === 'full' ? 'full' : account.status,
          priorityOrder: account.priority_order,
          totalBytes: Number(quota?.total_bytes || 0),
          usedBytes: Number(quota?.used_bytes || 0),
          availableBytes: Number(quota?.available_bytes || 0),
          reservedBytes: Number(quota?.reserved_bytes || 0),
          lastSyncedAt: quota?.last_synced_at || null,
        };
      }),
      settings: {
        strategy: settings?.storage_strategy || 'fill_first',
        reserveBufferBytes: Number(settings?.reserve_buffer_bytes ?? DEFAULT_RESERVE_BYTES),
        maxUsagePercent: Number(settings?.max_usage_percent ?? DEFAULT_MAX_USAGE_PERCENT),
      },
    });
  } catch (err) {
    return errorResponse(err, 'Could not load CloudPool mobile settings');
  }
}
