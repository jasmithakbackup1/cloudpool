import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
const edgeApiUrl = supabaseUrl ? `${supabaseUrl.replace(/\/$/, '')}/functions/v1/cloudpool-api` : undefined;

export const isLiveBackendConfigured = Boolean(supabaseUrl && supabaseAnonKey);
export const isLocalGoogleMode = !isLiveBackendConfigured && Boolean(import.meta.env.VITE_GOOGLE_CLIENT_ID);

export const supabase: SupabaseClient | null = isLiveBackendConfigured
  ? createClient(supabaseUrl!, supabaseAnonKey!, {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
      },
    })
  : null;

export async function getAccessToken(): Promise<string | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

export async function callServerless<T>(
  functionName: string,
  options: { method?: 'GET' | 'POST' | 'DELETE'; body?: unknown } = {}
): Promise<T> {
  const token = await getAccessToken();
  if (!edgeApiUrl || !supabaseAnonKey) {
    throw new Error('Supabase Edge Functions are not configured.');
  }
  if (!token) {
    throw Object.assign(new Error('Sign in to CloudPool before using this feature.'), { status: 401 });
  }
  const res = await fetch(`${edgeApiUrl}/${encodeURIComponent(functionName)}`, {
    method: options.method || 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      apikey: supabaseAnonKey,
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const data = (await res.json().catch(() => ({}))) as T & { error?: string; code?: string };
  if (!res.ok) {
    throw Object.assign(new Error(data.error || `Request failed (${res.status})`), {
      status: res.status,
      code: data.code,
    });
  }
  return data;
}
