# Contributing to CloudPool

Thanks for helping! CloudPool is deliberately small: a static React app, one Supabase Edge
Function API, Supabase for metadata, and an optional Android companion. Please keep it that way
(no Docker, no always-on servers, minimal dependencies).

## Setup

```bash
git clone <your fork>
cd cloudpool
npm install
npm run dev          # demo mode, no accounts or keys needed
```

Requirements: Node 20+. Deno 2 is needed to check Edge Functions. For Android: JDK 17 and the Android SDK 35 (see the README).

## Before opening a pull request

```bash
npm run typecheck
npm test
npm run build
npx deno check --config supabase/functions/deno.json supabase/functions/cloudpool-api/index.ts
# Android changes only:
cd android && ./gradlew testDebugUnitTest assembleDebug   # Windows: gradlew.bat
```

CI runs the same commands.

## Project layout

| Path | Purpose |
| --- | --- |
| `src/storage/` | Pure, tested logic: account selection, health, errors, duplicates |
| `src/services/google/` | The only browser code that talks to Google |
| `src/context/`, `src/pages/`, `src/components/` | React state and UI |
| `supabase/functions/cloudpool-api/` | Edge API dispatcher for auth, tokens, quota, uploads and transfer |
| `supabase/functions/_handlers/` | API handlers routed by the Edge Function |
| `supabase/migrations/` | Numbered, forward-only SQL migrations |
| `android/` | Kotlin camera-roll sync companion |

## Guidelines

- **Tests:** add focused tests for new logic, especially anything in `src/storage/`. Mock Google;
  tests must never need real accounts.
- **Migrations:** add a new numbered file; never edit an applied migration.
- **Edge API:** all HTTP routes pass through the single `cloudpool-api` function. Add new routes
  to its allow-listed dispatch table and require user authentication in the handler.
- **Security:** read [SECURITY.md](SECURITY.md). No secrets in client code or logs.
- **Google policy:** do not add features that need unsupported or policy-violating API use
  (for example scraping Google Photos or reading libraries without the Picker).
- **Style:** match the surrounding code; comment only non-obvious behavior.
- Keep pull requests small and describe the user-visible change and how you tested it.

By contributing you agree your work is released under the [MIT License](LICENSE).
