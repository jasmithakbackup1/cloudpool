import crypto from 'node:crypto';
import {
  corsHeaders,
  createServiceSupabase,
  errorResponse,
  generatePkcePair,
  getEnv,
  json,
  parseBody,
  requireAuthenticatedUser,
  type ApiRequestEvent,
} from './_shared.ts';

/**
 * Initiates Google OAuth 2.0 + PKCE flow for connecting an additional Google storage account.
 * Refresh tokens are NEVER returned to the browser.
 *
 * Scopes requested (least privilege):
 * - openid email profile: identify connected Google account
 * - https://www.googleapis.com/auth/drive.file: access only files/folders created by CloudPool
 * - https://www.googleapis.com/auth/drive.metadata.readonly: optional if reading full quota (note: about.get works with drive.file on storageQuota)
 * - https://www.googleapis.com/auth/photoslibrary.appendonly (optional): upload-only to Google Photos
 */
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

    const payload = parseBody<{ includePhotosScope: boolean }>(event);
    const includePhotosScope = Boolean(payload.includePhotosScope);

    const state = crypto.randomBytes(24).toString('base64url');
    const { verifier, challenge } = generatePkcePair();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    const { error: stateError } = await supabase.from('oauth_states').insert({
      state,
      user_id: user.id,
      code_verifier: verifier,
      include_photos_scope: includePhotosScope,
      expires_at: expiresAt,
    });

    if (stateError) {
      return json(500, { error: 'Failed to create OAuth state' });
    }

    const scopes = [
      'openid',
      'email',
      'profile',
      'https://www.googleapis.com/auth/drive.file',
    ];
    if (includePhotosScope) {
      scopes.push('https://www.googleapis.com/auth/photoslibrary.appendonly');
    }

    const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authUrl.searchParams.set('client_id', getEnv('GOOGLE_CLIENT_ID'));
    authUrl.searchParams.set('redirect_uri', getEnv('GOOGLE_REDIRECT_URI'));
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('scope', scopes.join(' '));
    authUrl.searchParams.set('access_type', 'offline');
    authUrl.searchParams.set('prompt', 'consent select_account');
    authUrl.searchParams.set('state', state);
    authUrl.searchParams.set('code_challenge', challenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');

    return json(200, { url: authUrl.toString() });
  } catch (err) {
    return errorResponse(err, 'Could not start Google sign-in');
  }
}
