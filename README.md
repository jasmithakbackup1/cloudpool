# CloudPool

**Combine several free Google accounts into one logical pool of Google Drive storage.**
When one account fills up, new uploads automatically go to the next healthy account, with
duplicate protection, an Android camera-roll sync app, and no server to run.

[MIT licensed](LICENSE) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

> **Honest limitation:** this is *logical* pooling. Every Google account keeps its own quota.
> CloudPool decides which account receives each new file and gives you one place to browse,
> search and download them. It uses only official, supported Google APIs.

## Contents

1. [What you get](#1-what-you-get)
2. [How it works](#2-how-it-works)
3. [Google Drive vs Google Photos (read this)](#3-google-drive-vs-google-photos-read-this)
4. [Quick start: demo mode](#4-quick-start-demo-mode)
5. [Full setup (Supabase + Google + Cloudflare Pages)](#5-full-setup)
6. [Android camera-roll sync](#6-android-camera-roll-sync)
7. [Importing existing Google Photos](#7-importing-existing-google-photos)
8. [Environment variables](#8-environment-variables)
9. [Account selection and failure handling](#9-account-selection-and-failure-handling)
10. [Security model](#10-security-model)
11. [Development and tests](#11-development-and-tests)
12. [Maintenance](#12-maintenance)
13. [Troubleshooting](#13-troubleshooting)

## 1. What you get

- Storage dashboard (combined and per-account usage), add / remove / reconnect accounts, priority ordering.
- Smart upload queue: pause, resume, retry, resumable uploads, duplicate detection, offline-friendly UI.
- Unified file browser and search across every account; photo grid with thumbnails and lightbox.
- Account health badges and alerts (connected, token expired, storage full, rate limited, API quota).
- Activity history (which account received each file), JSON index export, Drive reconciliation scan.
- Optional client-side AES-256-GCM encryption, optional Storage Saver (WebP), installable PWA, Android Share Target.
- **Android companion:** background backup of *new* camera-roll photos/videos with automatic account failover.
- **Google Photos import:** bulk copy of photos you pick in Google's official picker, without your phone uploading them.

## 2. How it works

```
Browser (React + Vite PWA)
  ├─ File bytes go DIRECTLY to Google Drive (resumable upload), never through a server
  ├─ OAuth, token refresh, quota sync, upload sessions ──► Supabase Edge Functions (stateless)
  └─ Metadata (accounts, file catalog, duplicate claims) ──► Supabase Postgres + RLS

Android companion (WorkManager)
  ├─ Finds new camera-roll items, uploads bytes directly to Google Drive
  └─ Same Supabase Edge Function API chooses quota-safe accounts and prevents duplicates
```

| Piece | Where | Notes |
| --- | --- | --- |
| UI | `src/pages`, `src/components`, `src/context` | Mobile-first, lazy-loaded pages |
| Account selection | `src/storage/allocator.ts` | Pure and tested: `selectBestStorageAccount(fileSize, options)` |
| Account health | `src/storage/accountHealth.ts` | Status, cooldowns, failure tracking |
| Drive errors | `src/storage/driveErrors.ts` | Shared by browser and functions |
| Google API code (browser) | `src/services/google/*` | The only browser code that talks to Google |
| Serverless API | `supabase/functions/cloudpool-api/` | OAuth, encrypted refresh tokens, quota, upload sessions, Photos transfer |
| Database | `supabase/migrations/*` | Metadata, quota reservations, duplicate claims. No file bytes |
| Android app | `android/` | Kotlin, WorkManager, direct Drive uploads |

### Three ways to run

| Mode | Needs | Good for |
| --- | --- | --- |
| **Demo** | Nothing | Looking around; simulated accounts and uploads |
| **Local-first Google** | `VITE_GOOGLE_CLIENT_ID` only | One device, real Drive, no server or database. Tokens stay in memory |
| **Live** | Supabase + Google + static hosting | Multi-device, encrypted refresh tokens, quota reservations, Android sync |

## 3. Google Drive vs Google Photos (read this)

| Capability | Status |
| --- | --- |
| **Drive API** (`drive.file`) | ✅ Used for all pooling. Only files created by CloudPool are visible to it. |
| **Drive storage quota** | ✅ Drive, Gmail and Google Photos share **one quota per account**. CloudPool reads it to choose where to upload. |
| **Photos Library API** | ⚠️ Since March 2025 only `photoslibrary.appendonly` remains. CloudPool **cannot** list, move or scan an existing Google Photos library. |
| **Photos Picker API** | ✅ You choose items in Google's picker; CloudPool copies only those. |
| **Redirecting Google Photos' own auto-backup** | ❌ Impossible. Google Photos backs up to the one account it is signed in to. |

**Consequence:** if you leave Google Photos backup on for several accounts, each one stores its own
copy and CloudPool cannot see or prevent it. The supported fix is to turn Google Photos backup
**off** and let the [Android companion](#6-android-camera-roll-sync) back up new photos into the pool.
Photos backed up this way are Drive files (`CloudPool/Photos`), viewed in CloudPool, not in the Google Photos app.

## 4. Quick start: demo mode

Requires Node 20+.

```bash
git clone <this-repo-url> cloudpool
cd cloudpool
npm install
npm run dev          # http://localhost:5173
```

Open the app and click **Test Failover** to see a 500 MB file skip a nearly full account.

## 5. Full setup

Do these in order. The website can use Cloudflare Pages or any static host; the API, database
and authentication run on Supabase. No Netlify account, VPS, Docker or always-on server is needed.

### Step 1: Supabase

1. Create a project at [supabase.com](https://supabase.com).
2. Keep the numbered migrations in `supabase/migrations/` in order. **Do not paste them into
   the SQL Editor for a new project**; the Supabase CLI applies them in order in Step 4. If
   you already ran any migration files manually in SQL Editor, first link the project and run
   `npx supabase migration repair --status applied 001 002 003` for the files already applied
   (include `004` only if you already ran that one too). This records their history without
   re-running schema changes.
3. **Authentication → Providers:** enable **Email** (magic link).
4. **Authentication → URL Configuration:** add your site URL (and `http://localhost:5173` for local frontend work) and, for the Android app, `cloudpool://auth/callback` to the allowed redirect URLs.
5. **Project Settings → API:** copy the Project URL and `anon` key. The service-role key is provided to hosted Edge Functions by Supabase; do not copy it into client settings.

> Free Supabase projects pause after a week of inactivity. Use **Export Index** in the app to keep a JSON copy of your file map.

### Step 2: Google Cloud

1. Create a project and enable **Google Drive API** and **Google Photos Picker API**.
2. **OAuth consent screen:** add scopes `openid`, `email`, `profile`, `https://www.googleapis.com/auth/drive.file` (optional: `photoslibrary.appendonly`, `photospicker.mediaitems.readonly`). While the app is in *Testing*, add every Google account you want to pool as a **test user**.
3. **Credentials → OAuth client ID → Web application:**
   - Authorized JavaScript origins: `https://YOUR-SITE.pages.dev` and `http://localhost:5173` for local frontend development.
   - Authorized redirect URI: the exact Supabase Edge Function callback URL set in `GOOGLE_REDIRECT_URI`.
4. Copy the client ID and client secret.

### Step 3: Generate the token-encryption key

```bash
openssl rand -hex 32      # 64 hex characters → TOKEN_ENCRYPTION_KEY
```

### Step 4: Deploy the Supabase API

1. Install the Supabase CLI (see the [official CLI install guide](https://supabase.com/docs/guides/cli)).
2. From the repository root, sign in and link the project:
   ```bash
   npx supabase login
   npx supabase link --project-ref YOUR_PROJECT_REF
   ```
3. Add the server-only Google credentials and encryption key:
   ```bash
   npx supabase secrets set \
     GOOGLE_CLIENT_ID=YOUR_GOOGLE_CLIENT_ID \
     GOOGLE_CLIENT_SECRET=YOUR_GOOGLE_CLIENT_SECRET \
     GOOGLE_REDIRECT_URI=https://YOUR_PROJECT_REF.supabase.co/functions/v1/cloudpool-api/google-oauth-callback \
     TOKEN_ENCRYPTION_KEY=YOUR_64_HEX_KEY \
     TOKEN_ENCRYPTION_KEY_VERSION=1 \
     APP_ORIGIN=https://YOUR-SITE.pages.dev \
     APP_ORIGINS=https://YOUR-SITE.pages.dev
   ```
   Supabase supplies `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` inside Edge Functions.
4. Deploy the migrations and API:
   ```bash
   npx supabase db push
   npx supabase functions deploy cloudpool-api
   ```
   The single API function dispatches named routes internally. Its gateway JWT check is disabled
   only so the OAuth callback can be reached without a session; all other routes validate the
   user's bearer token themselves.
5. In Google Cloud, set the OAuth **authorized redirect URI** to the exact
   `GOOGLE_REDIRECT_URI` above. In Supabase Auth URL Configuration, allow your frontend URL and
   `cloudpool://auth/callback`.

### Step 5: Deploy the frontend

1. Import the Git repository into Cloudflare Pages (or another static Vite host).
2. Set build command `npm run build`, output folder `dist`, and these **build-time** variables:
   `VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co` and
   `VITE_SUPABASE_ANON_KEY=YOUR_SUPABASE_ANON_KEY`.
3. If you also use a local frontend, allow both origins with
   `npx supabase secrets set APP_ORIGINS=https://YOUR-SITE.pages.dev,http://localhost:5173`.
   Keep `APP_ORIGIN` set to the production site so OAuth callbacks return there.
4. Open the site, sign in with your email magic link, then **Accounts → Add Google Account**.

### Run the frontend locally against the deployed Supabase project

Create `.env.local` with the two `VITE_SUPABASE_*` values and start `npm run dev`. For local
frontend access, include both production and local origins in `APP_ORIGINS` as shown above. Keep
`APP_ORIGIN` set to the production site so Google OAuth callbacks return there. Set
`VITE_GOOGLE_CLIENT_ID` only if you also use local-first Google mode or the Picker fallback.

## 6. Android camera-roll sync

The Android app backs up **new** photos/videos to the pool in the background, switches accounts
when one is full, and skips files CloudPool already has.

**Prerequisites:** Live mode deployed (Steps 1–5), migration `004` applied, your Google accounts already linked in the web app, `cloudpool://auth/callback` allowed in Supabase.

### For users: install the app

1. Download the latest `CloudPool-vX.Y.Z.apk` from this repo's **Releases** page (a `.sha256` checksum is next to it) and install it. Android will ask you to allow installs from your browser or file manager.
2. Open the app, enter **your own** Supabase project URL and anon (public) key, and tap **Save server settings**. These stay on your phone; the published APK contains no one's keys. The app rejects a service-role key.
3. Enter your CloudPool email, open the emailed link on the phone, then **Enable auto sync** and grant photo/video access.
4. **Turn off backup in the Google Photos app** for every pooled account, otherwise Google makes its own extra copy.
5. Optional: **Choose start date…** to back up everything taken from a given day onward (for example, the day your first account filled up).

Don't want a native app? Open your deployed web app in Chrome and use **Install app** (it is a PWA), though it cannot sync the camera roll in the background.

### For maintainers: publish a release

Releases are signed with one permanent key so every update installs over the previous one. The key never goes in the repo (`*.jks` is git-ignored); it lives only in GitHub repository secrets.

1. Once, create the key and keep a private backup of it (if you lose it, users must uninstall and reinstall):
   ```bash
   keytool -genkeypair -v -keystore cloudpool.jks -alias cloudpool -keyalg RSA -keysize 2048 -validity 10000
   base64 -w0 cloudpool.jks     # PowerShell: [Convert]::ToBase64String([IO.File]::ReadAllBytes("cloudpool.jks"))
   ```
2. Add repository secrets: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` (`cloudpool`), `ANDROID_KEY_PASSWORD`.
3. Publish by pushing a tag: `git tag v1.0.0 && git push origin v1.0.0`. The **Release Android APK** workflow tests, builds, signs and attaches the APK to a GitHub Release.

### Build it yourself

1. Install JDK 17 and the Android SDK 35 (Android Studio includes both).
2. Optionally pre-fill your server by creating `android/local.properties` from [`android/local.properties.example`](android/local.properties.example) (public values only; never the service-role key or Google client secret). Otherwise enter them in the app.
3. Build and test:
   ```bash
   cd android
   ./gradlew testDebugUnitTest assembleDebug      # Windows: gradlew.bat
   ```
   The APK is at `android/app/build/outputs/apk/debug/app-debug.apk`.

Good to know:
- On first enablement only items from that moment on are backed up. Older items are assumed already backed up, because Google gives no way to check.
- Android schedules background work roughly every six hours and may delay it for battery or network reasons. **Sync now** runs immediately.
- Duplicate protection uses a SHA-256 fingerprint (sampled for files over 128 MB) claimed on the server, so the web app, the phone and the Photos import cannot race into duplicates.

## 7. Importing existing Google Photos

On the **Photos** page click **Import from Google Photos** and pick items in Google's own picker.

- In Live mode, picked **photos up to 15 MB** are copied by the `google-photos-transfer` route straight from Google Photos to the best Drive account, so your phone uploads nothing. Bytes pass through memory for one request and are never stored; the short-lived picker token is used only for that download and is never logged.
- **Videos and larger photos** are downloaded in the browser and added to the normal upload queue (to stay within serverless request time and memory limits).
- Duplicates are skipped using the same shared fingerprint check.
- Google Photos keeps its own copies. Delete them there if you want that space back.

## 8. Environment variables

Set the `VITE_*` values in your static host's build settings. Set the server-only secrets with
`npx supabase secrets set` (see [`supabase/functions/secrets.template`](supabase/functions/secrets.template)).

| Variable | Scope | Required | Description |
| --- | --- | --- | --- |
| `VITE_SUPABASE_URL` | build (public) | Live | Supabase project URL |
| `VITE_SUPABASE_ANON_KEY` | build (public) | Live | Supabase anon key |
| `VITE_GOOGLE_CLIENT_ID` | build (public) | Local mode, Photos picker | OAuth client ID |
| `VITE_APP_NAME` | build (public) | Optional | Display name (default `CloudPool`) |
| `SUPABASE_URL` | Edge Functions | Supabase-provided | Project URL, provided in the Edge runtime |
| `SUPABASE_SERVICE_ROLE_KEY` | Edge Functions | Supabase-provided | **Secret.** Provided in Edge runtime; never expose to browser or Android |
| `GOOGLE_CLIENT_ID` | Edge Function secret | Live | OAuth client ID |
| `GOOGLE_CLIENT_SECRET` | Edge Function secret | Live | **Secret** |
| `GOOGLE_REDIRECT_URI` | Edge Function secret | Live | `https://YOUR_PROJECT_REF.supabase.co/functions/v1/cloudpool-api/google-oauth-callback` |
| `TOKEN_ENCRYPTION_KEY` | Edge Function secret | Live | 64 hex chars (`openssl rand -hex 32`) |
| `TOKEN_ENCRYPTION_KEY_VERSION` | Edge Function secret | Optional | Active key version (default `1`) |
| `TOKEN_ENCRYPTION_KEY_V2` … | Edge Function secret | Rotation | Additional versioned keys |
| `APP_ORIGIN` | Edge Function secret | Live | Production site origin; used after Google OAuth |
| `APP_ORIGINS` | Edge Function secret | Live | Comma-separated allowed browser origins (production and optional localhost) |

For Android, users enter their own Supabase project URL and anon (public) key in the app.
Developers may optionally pre-fill these public values in `android/local.properties`; they
are not required to build or publish the generic release APK.

## 9. Account selection and failure handling

`selectBestStorageAccount(fileSize, options)` returns `{ account, reason, skippedAccounts, notice }`.
An account is **eligible** only if it is healthy (not expired/revoked/full/erroring), is not cooling
down, has not just failed for this file, can hold the file **plus** the reserve (default 500 MB,
adjustable up to 1 GB, protects Gmail delivery), and stays under the usage limit (default 98%)
including the incoming file. Among eligible accounts your strategy decides: priority order,
fill first, largest free, round robin, or smart. The server re-checks reserve and usage limits
atomically when it reserves space, so concurrent uploads cannot overshoot.

| Google response | Meaning | Behaviour |
| --- | --- | --- |
| 403 `storageQuotaExceeded`, 507 | Account full | Mark **full**, switch to next account |
| 403 `userRateLimitExceeded`, 429 | Rate limited | Back off and retry; persistent ⇒ 2-minute cooldown and switch |
| 403 `dailyLimitExceeded` / `quotaExceeded` | API quota | 1-hour cooldown and switch |
| 401 / `invalid_grant` | Token expired or revoked | Mark **expired**, ask to reconnect, switch |
| 5xx, network | Temporary | Exponential backoff (2 s → 15 s, 4 retries), resume from Google's offset; 3 failures ⇒ 5-minute cooldown |
| Other 4xx | Permanent | Fail with a clear message |

## 10. Security model

- OAuth 2.0 Authorization Code + PKCE with one-time `state`; no passwords are requested. Least-privilege scopes (`drive.file`).
- Refresh tokens are AES-256-GCM encrypted (`TOKEN_ENCRYPTION_KEY`, versioned) and readable only by the service role. Access tokens are minted on demand and never logged.
- Every function verifies the Supabase session and scopes all queries to `user_id`; RLS protects tables. Bodies are validated; non-user-facing errors return a generic message.
- No CORS wildcard. The Edge Function checks an explicit origin allow-list; Cloudflare Pages headers are configured in `public/_headers`.
- Previews render only inert types (images, video, PDF); HTML/SVG are never rendered from `blob:` URLs.
- Only `VITE_*` values (public by design) reach the frontend; the Android app holds only public values and a Keystore-encrypted session.
- The Photos transfer function fetches only validated HTTPS Google content URLs (SSRF protection).

Report vulnerabilities privately; see [SECURITY.md](SECURITY.md).

## 11. Development and tests

```bash
npm run dev          # demo mode
npm test             # Vitest; Google APIs are mocked, no real accounts needed
npm run typecheck
npm run build
cd android && ./gradlew testDebugUnitTest
```

Tests cover account selection and thresholds, A → B → C → none switching, cooldowns, retry and
backoff, error classification, duplicate detection, token expiry, the preview allow-list and
Photos-transfer URL validation. See [CONTRIBUTING.md](CONTRIBUTING.md) for layout and guidelines.

## 12. Maintenance

**Rotate the token-encryption key**
1. Back up the database.
2. Deploy with `TOKEN_ENCRYPTION_KEY` unchanged, `TOKEN_ENCRYPTION_KEY_V2` set to a new 64-hex key, and `TOKEN_ENCRYPTION_KEY_VERSION=2`.
3. Run `npm run rotate:token-key` with `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `TOKEN_ENCRYPTION_KEY` and `TOKEN_ENCRYPTION_KEY_V2` set. It re-encrypts rows and verifies none remain on version 1.
4. Remove the old key only after verifying production.

**Other behaviour**
- Keep the tab open during large browser uploads; uploads resume from Google's offset after a reload (re-select the same file when asked).
- *Remove from catalog* leaves the Drive file untouched; *Move to Google Drive Trash* is a separate confirmed action.
- *Scan CloudPool Folder* reconciles files renamed, moved or deleted directly in Drive.
- The encryption passphrase is never stored; losing it makes encrypted files unrecoverable.

## 13. Troubleshooting

| Symptom | Likely cause / fix |
| --- | --- |
| `redirect_uri_mismatch` when adding an account | The URI in Google Cloud must exactly match `GOOGLE_REDIRECT_URI` |
| "Access blocked" in Google sign-in | App is in *Testing*: add the account as a test user |
| Magic link does not open the Android app | Add `cloudpool://auth/callback` to Supabase redirect URLs; open the link on the phone |
| Android says to link accounts first | Add Google accounts in the web app with the same email login |
| Android sync runs late or stops | Allow background data; disable battery optimization for the app; tap **Sync now** |
| Photos import falls back to the upload queue | Item is a video or over 15 MB, or the function timed out; this is expected |
| Everything duplicates in Google Photos | Google Photos backup is still on; turn it off for pooled accounts |
| Build fails: SDK not found | Set `sdk.dir` in `android/local.properties` or `ANDROID_HOME` |

## License

[MIT](LICENSE)
