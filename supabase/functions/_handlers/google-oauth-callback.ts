import { env } from 'node:process';
import {
  createServiceSupabase,
  encryptToken,
  getEnv,
  type ApiRequestEvent,
} from './_shared.ts';

function redirect(location: string) {
  return {
    statusCode: 302,
    headers: { Location: location, 'Cache-Control': 'no-store' },
    body: '',
  };
}

/**
 * Handles Google OAuth 2.0 callback:
 * 1. Validates CSRF state + expiry
 * 2. Exchanges authorization code + PKCE verifier for tokens
 * 3. Encrypts refresh token with AES-256-GCM and stores in google_account_tokens (service_role only)
 * 4. Fetches initial Drive storageQuota
 * 5. Redirects browser back to /accounts (never exposing tokens in URL)
 */
export async function handler(event: ApiRequestEvent) {
  const appOrigin = (env.APP_ORIGIN || '/').replace(/\/$/, '');
  const params = event.queryStringParameters || {};
  const { code, state, error: oauthError } = params;

  if (oauthError) {
    return redirect(`${appOrigin}?tab=accounts&oauth_error=${encodeURIComponent(oauthError.slice(0, 80))}`);
  }
  if (!code || !state) {
    return redirect(`${appOrigin}?tab=accounts&oauth_error=missing_parameters`);
  }

  try {
    const supabase = createServiceSupabase();

    const { data: stateRow, error: stateErr } = await supabase
      .from('oauth_states')
      .select('state, user_id, code_verifier, include_photos_scope, expires_at')
      .eq('state', state)
      .single();

    if (stateErr || !stateRow || new Date(stateRow.expires_at).getTime() < Date.now()) {
      return redirect(`${appOrigin}?tab=accounts&oauth_error=invalid_or_expired_state`);
    }

    // One-time use state deletion
    await supabase.from('oauth_states').delete().eq('state', state);

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: getEnv('GOOGLE_CLIENT_ID'),
        client_secret: getEnv('GOOGLE_CLIENT_SECRET'),
        redirect_uri: getEnv('GOOGLE_REDIRECT_URI'),
        grant_type: 'authorization_code',
        code_verifier: stateRow.code_verifier,
      }),
    });

    if (!tokenRes.ok) {
      return redirect(`${appOrigin}?tab=accounts&oauth_error=token_exchange_failed`);
    }

    const tokenData = (await tokenRes.json()) as {
      access_token: string;
      refresh_token?: string;
      scope?: string;
    };

    const userInfoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    if (!userInfoRes.ok) {
      return redirect(`${appOrigin}?tab=accounts&oauth_error=userinfo_failed`);
    }

    const userInfo = (await userInfoRes.json()) as {
      sub: string;
      email: string;
      name?: string;
      picture?: string;
    };

    const scopes = (tokenData.scope || '').split(' ').filter(Boolean);
    const photosEnabled = scopes.includes('https://www.googleapis.com/auth/photoslibrary.appendonly');

    const { data: existingAccounts } = await supabase
      .from('connected_google_accounts')
      .select('id, google_account_id, priority_order')
      .eq('user_id', stateRow.user_id);
    // Reconnecting an account must keep its place in the priority order.
    const reconnecting = existingAccounts?.find((row) => row.google_account_id === userInfo.sub);

    const { data: accountRow, error: upsertErr } = await supabase
      .from('connected_google_accounts')
      .upsert(
        {
          user_id: stateRow.user_id,
          google_account_id: userInfo.sub,
          google_email: userInfo.email,
          display_name: userInfo.name || userInfo.email,
          avatar_url: userInfo.picture || null,
          scopes,
          photos_mode_enabled: photosEnabled,
          status: 'connected',
          priority_order: reconnecting?.priority_order ?? existingAccounts?.length ?? 0,
          last_checked_at: new Date().toISOString(),
          last_error: null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id,google_account_id' }
      )
      .select('id')
      .single();

    if (upsertErr || !accountRow) {
      return redirect(`${appOrigin}?tab=accounts&oauth_error=account_save_failed`);
    }

    if (tokenData.refresh_token) {
      const enc = encryptToken(tokenData.refresh_token);
      const { error: tokenSaveError } = await supabase.from('google_account_tokens').upsert(
        {
          connected_account_id: accountRow.id,
          user_id: stateRow.user_id,
          encrypted_refresh_token: enc.encrypted,
          encryption_iv: enc.iv,
          encryption_tag: enc.tag,
          key_version: enc.keyVersion,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'connected_account_id' }
      );
      if (tokenSaveError) {
        return redirect(`${appOrigin}?tab=accounts&oauth_error=token_save_failed`);
      }
    } else if (!reconnecting) {
      // Without a refresh token a brand-new account could never be used after this session.
      await supabase.from('connected_google_accounts').delete().eq('id', accountRow.id);
      return redirect(`${appOrigin}?tab=accounts&oauth_error=no_refresh_token`);
    }

    // Fetch initial Drive storage quota
    const aboutRes = await fetch(
      'https://www.googleapis.com/drive/v3/about?fields=storageQuota',
      { headers: { Authorization: `Bearer ${tokenData.access_token}` } }
    );
    if (aboutRes.ok) {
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
      const pct = limit > 0 ? usage / limit : 0;

      await supabase.from('storage_accounts').upsert(
        {
          user_id: stateRow.user_id,
          connected_account_id: accountRow.id,
          total_bytes: limit,
          used_bytes: usage,
          available_bytes: available,
          usage_in_drive_bytes: Number(about.storageQuota?.usageInDrive || 0),
          usage_in_trash_bytes: Number(about.storageQuota?.usageInDriveTrash || 0),
          last_synced_at: new Date().toISOString(),
          status: pct >= 0.98 ? 'full' : pct >= 0.85 ? 'low' : 'ok',
        },
        { onConflict: 'connected_account_id' }
      );
      await supabase
        .from('connected_google_accounts')
        .update({ status: pct >= 0.98 ? 'full' : 'connected' })
        .eq('id', accountRow.id)
        .eq('user_id', stateRow.user_id);
    }

    return redirect(`${appOrigin}?tab=accounts&oauth_success=1`);
  } catch {
    return redirect(`${appOrigin}?tab=accounts&oauth_error=unexpected_server_error`);
  }
}
