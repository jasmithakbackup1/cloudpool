import { env } from 'node:process';
import type { ApiRequestEvent, ApiResponse } from '../_handlers/_shared.ts';
import { handler as disconnectAccount } from '../_handlers/google-disconnect-account.ts';
import { handler as finalizeUpload } from '../_handlers/google-finalize-upload.ts';
import { handler as getDownloadUrl } from '../_handlers/google-get-download-url.ts';
import { handler as initUpload } from '../_handlers/google-init-upload.ts';
import { handler as claimUpload } from '../_handlers/google-claim-upload.ts';
import { handler as mobileBootstrap } from '../_handlers/google-mobile-bootstrap.ts';
import { handler as oauthCallback } from '../_handlers/google-oauth-callback.ts';
import { handler as oauthStart } from '../_handlers/google-oauth-start.ts';
import { handler as photosTransfer } from '../_handlers/google-photos-transfer.ts';
import { handler as releaseUpload } from '../_handlers/google-release-upload.ts';
import { handler as scanDriveFolder } from '../_handlers/google-scan-drive-folder.ts';
import { handler as syncQuota } from '../_handlers/google-sync-quota.ts';
import { handler as trashFile } from '../_handlers/google-trash-file.ts';

const routes: Record<string, (event: ApiRequestEvent) => Promise<ApiResponse>> = {
  'google-disconnect-account': disconnectAccount,
  'google-finalize-upload': finalizeUpload,
  'google-get-download-url': getDownloadUrl,
  'google-init-upload': initUpload,
  'google-claim-upload': claimUpload,
  'google-mobile-bootstrap': mobileBootstrap,
  'google-oauth-callback': oauthCallback,
  'google-oauth-start': oauthStart,
  'google-photos-transfer': photosTransfer,
  'google-release-upload': releaseUpload,
  'google-scan-drive-folder': scanDriveFolder,
  'google-sync-quota': syncQuota,
  'google-trash-file': trashFile,
};

function allowedOrigins(): Set<string> {
  return new Set(
    (env.APP_ORIGINS || env.APP_ORIGIN || '')
      .split(',')
      .map((origin) => origin.trim().replace(/\/$/, ''))
      .filter(Boolean)
  );
}

function corsHeaders(origin: string | null): Headers {
  const headers = new Headers({
    'Access-Control-Allow-Headers': 'Authorization, apikey, Content-Type, X-Client-Info',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Max-Age': '86400',
    'Cache-Control': 'no-store',
    'Vary': 'Origin',
  });
  if (origin && allowedOrigins().has(origin)) {
    headers.set('Access-Control-Allow-Origin', origin);
  }
  return headers;
}

Deno.serve(async (request) => {
  const url = new URL(request.url);
  const origin = request.headers.get('origin');
  const headers = corsHeaders(origin);
  const configuredOrigins = allowedOrigins();

  if (origin && !configuredOrigins.has(origin)) {
    return new Response('Origin not allowed', { status: 403, headers });
  }
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers });
  }

  const routeName = url.pathname.split('/').filter(Boolean).pop() || '';
  const route = routes[routeName];
  if (!route) {
    return Response.json({ error: 'Function not found' }, { status: 404, headers });
  }

  const event: ApiRequestEvent = {
    httpMethod: request.method,
    headers: Object.fromEntries(request.headers.entries()),
    queryStringParameters: Object.fromEntries(url.searchParams.entries()),
    body: ['GET', 'HEAD'].includes(request.method) ? null : await request.text(),
  };

  try {
    const result = await route(event);
    const responseHeaders = new Headers(result.headers);
    for (const [name, value] of headers.entries()) {
      if (!responseHeaders.has(name) || name.toLowerCase() === 'access-control-allow-origin') {
        responseHeaders.set(name, value);
      }
    }
    return new Response(result.body, { status: result.statusCode, headers: responseHeaders });
  } catch (error) {
    console.error('CloudPool Edge Function failed', error);
    return Response.json({ error: 'CloudPool request failed' }, { status: 500, headers });
  }
});
