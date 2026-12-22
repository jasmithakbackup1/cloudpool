import { expiryFromNow, isTokenUsable } from '@/services/google/tokenExpiry';

interface GoogleTokenResponse {
  access_token: string;
  expires_in: number;
  error?: string;
  error_description?: string;
}

interface GoogleTokenClient {
  requestAccessToken(options?: { prompt?: string; login_hint?: string }): void;
}

interface GoogleAccountsOAuth2 {
  initTokenClient(options: {
    client_id: string;
    scope: string;
    callback: (response: GoogleTokenResponse) => void;
    error_callback?: (error: { type: string; message?: string }) => void;
  }): GoogleTokenClient;
}

declare global {
  interface Window {
    google?: { accounts?: { oauth2?: GoogleAccountsOAuth2 } };
  }
}

export interface GoogleProfile {
  sub: string;
  email: string;
  name?: string;
  picture?: string;
}

const TOKEN_SCOPES = ['openid', 'email', 'profile', 'https://www.googleapis.com/auth/drive.file'];
const tokenByAccountId = new Map<string, { token: string; expiresAt: number }>();
let scriptPromise: Promise<void> | null = null;

function getClientId(): string {
  const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID;
  if (!clientId) throw new Error('Set VITE_GOOGLE_CLIENT_ID to enable local-first Google mode.');
  return clientId;
}

async function loadGoogleIdentityServices(): Promise<void> {
  if (window.google?.accounts?.oauth2) return;
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.onload = () => resolve();
      script.onerror = () => {
        scriptPromise = null;
        reject(new Error('Could not load Google Identity Services.'));
      };
      document.head.appendChild(script);
    });
  }
  await scriptPromise;
  if (!window.google?.accounts?.oauth2) {
    throw new Error('Google Identity Services did not initialize.');
  }
}

export async function prepareGoogleIdentityServices(): Promise<void> {
  await loadGoogleIdentityServices();
}

function requestToken(
  prompt: string,
  loginHint?: string,
  scope = TOKEN_SCOPES.join(' ')
): Promise<GoogleTokenResponse> {
  return loadGoogleIdentityServices().then(
    () =>
      new Promise<GoogleTokenResponse>((resolve, reject) => {
        const oauth2 = window.google?.accounts?.oauth2;
        if (!oauth2) {
          reject(new Error('Google Identity Services did not initialize.'));
          return;
        }
        const client = oauth2.initTokenClient({
          client_id: getClientId(),
          scope,
          callback: (response) => {
            if (response.error || !response.access_token) {
              reject(new Error(response.error_description || response.error || 'Google authorization failed.'));
              return;
            }
            resolve(response);
          },
          error_callback: (error) => reject(new Error(error.message || 'Google authorization failed.')),
        });
        client.requestAccessToken({ prompt, ...(loginHint ? { login_hint: loginHint } : {}) });
      })
  );
}

export async function requestGoogleAccessToken(scope: string): Promise<string> {
  const token = await requestToken('consent', undefined, scope);
  return token.access_token;
}

export async function connectBrowserGoogleAccount(): Promise<{
  profile: GoogleProfile;
  accessToken: string;
}> {
  const token = await requestToken('select_account consent');
  const profileResponse = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${token.access_token}` },
  });
  if (!profileResponse.ok) throw new Error(`Could not read Google profile (${profileResponse.status}).`);
  const profile = (await profileResponse.json()) as GoogleProfile;
  if (!profile.sub || !profile.email) throw new Error('Google did not return an account identity.');
  tokenByAccountId.set(profile.sub, {
    token: token.access_token,
    expiresAt: expiryFromNow(token.expires_in),
  });
  return { profile, accessToken: token.access_token };
}

export async function getBrowserGoogleAccessToken(
  accountId: string,
  loginHint: string,
  interactive = false
): Promise<string> {
  const cached = tokenByAccountId.get(accountId);
  if (cached && isTokenUsable(cached.expiresAt)) return cached.token;

  let token: GoogleTokenResponse;
  try {
    token = await requestToken(interactive ? 'select_account consent' : '', loginHint);
  } catch (err) {
    if (!interactive) {
      throw Object.assign(
        new Error('Google access expired. Reconnect this account to continue.'),
        { code: 'GOOGLE_TOKEN_EXPIRED' }
      );
    }
    throw err;
  }
  tokenByAccountId.set(accountId, {
    token: token.access_token,
    expiresAt: expiryFromNow(token.expires_in),
  });
  return token.access_token;
}

export function forgetBrowserGoogleAccount(accountId: string): void {
  tokenByAccountId.delete(accountId);
}

export function clearBrowserGoogleTokens(): void {
  tokenByAccountId.clear();
}
