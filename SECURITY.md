# Security Policy

## Reporting a vulnerability

Please **do not open a public issue** for security problems. Use GitHub's
**Security → Report a vulnerability** (private advisory) on this repository, and include
steps to reproduce and the affected version. You can expect an acknowledgement within a
few days.

## What is sensitive in a CloudPool deployment

| Secret | Where it lives | Never |
| --- | --- | --- |
| `SUPABASE_SERVICE_ROLE_KEY`, `GOOGLE_CLIENT_SECRET`, `TOKEN_ENCRYPTION_KEY*` | Supabase Edge Function secrets only | in `VITE_*` variables, the Android app, or git |
| Google refresh tokens | Supabase, AES‑256‑GCM encrypted, service role only | returned to any client |
| `VITE_*`, Supabase anon key, Google *client ID* | Public by design | — |

Contributors: never commit `.env*`, `android/local.properties`, keystores or tokens. If you
accidentally commit a secret, rotate it immediately; removing it from history is not enough.

## Design guarantees worth preserving in pull requests

- Every protected Edge API handler verifies the Supabase session and scopes queries to `user_id`.
- File bytes never pass through the server, with one documented exception: the Google Photos
  transfer function relays a single image (≤ 15 MB) in memory per request.
- Request bodies are validated; errors returned to clients are generic.
- Outbound fetches take URLs only from a validated allow-list (see `src/storage/photosTransfer.ts`).
