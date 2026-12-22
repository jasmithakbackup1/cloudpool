-- ============================================================================
-- CloudPool Supabase Schema & Row Level Security (RLS)
-- Metadata ONLY — NO photos, videos, or file binaries are stored in Supabase.
-- OAuth refresh tokens are encrypted server-side (AES-256-GCM) and kept in a
-- separate table with NO client read/write policies (service_role only).
-- ============================================================================

create extension if not exists pgcrypto;

-- 1. Application settings per user
create table if not exists public.application_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  storage_strategy text not null default 'fill_first'
    check (storage_strategy in ('fill_first', 'largest_free', 'round_robin', 'smart')),
  organize_folders boolean not null default true,
  root_folder_name text not null default 'CloudPool',
  reserve_buffer_bytes bigint not null default 524288000, -- 500 MB Gmail safety buffer
  round_robin_index integer not null default 0,
  updated_at timestamptz not null default now()
);

-- 2. Connected Google accounts (safe metadata visible to owner)
create table if not exists public.connected_google_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  google_email text not null,
  google_account_id text not null,
  display_name text,
  avatar_url text,
  scopes text[] not null default '{}',
  drive_root_folder_id text,
  photos_mode_enabled boolean not null default false,
  status text not null default 'connected'
    check (status in ('connected', 'expired', 'revoked', 'error', 'full')),
  priority_order integer not null default 0,
  last_checked_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, google_account_id)
);

-- 3. Encrypted OAuth tokens (SERVERLESS SERVICE_ROLE ONLY)
-- Zero RLS policies for anon/authenticated => completely inaccessible from browser.
create table if not exists public.google_account_tokens (
  connected_account_id uuid primary key references public.connected_google_accounts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  encrypted_refresh_token text not null,
  encryption_iv text not null,
  encryption_tag text not null,
  key_version integer not null default 1,
  updated_at timestamptz not null default now()
);

-- 4. Latest synced quota per connected Google account
create table if not exists public.storage_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  connected_account_id uuid not null unique references public.connected_google_accounts(id) on delete cascade,
  total_bytes bigint not null default 0,
  used_bytes bigint not null default 0,
  available_bytes bigint not null default 0,
  usage_in_drive_bytes bigint not null default 0,
  usage_in_trash_bytes bigint not null default 0,
  reserved_bytes bigint not null default 0, -- In-flight upload reservations
  last_synced_at timestamptz not null default now(),
  status text not null default 'ok'
    check (status in ('ok', 'low', 'full', 'error'))
);

-- 5. Uploaded files metadata (unified virtual filesystem + duplicate detection)
create table if not exists public.uploaded_files (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  connected_account_id uuid references public.connected_google_accounts(id) on delete set null,
  filename text not null,
  virtual_path text not null default '/',
  file_size bigint not null check (file_size >= 0),
  mime_type text not null,
  category text not null default 'other'
    check (category in ('photo', 'video', 'document', 'archive', 'other')),
  sha256 text not null,
  google_file_id text,
  drive_parent_id text,
  google_photo_media_id text,
  storage_target text not null default 'google_drive'
    check (storage_target in ('google_drive', 'google_photos')),
  upload_status text not null default 'completed'
    check (upload_status in ('completed', 'deleted', 'failed')),
  encrypted boolean not null default false,
  encryption_salt text,
  encryption_nonce_prefix text,
  taken_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_uploaded_files_google_file
  on public.uploaded_files(user_id, connected_account_id, google_file_id);

create index if not exists idx_uploaded_files_user_sha256
  on public.uploaded_files(user_id, sha256)
  where upload_status = 'completed';

create index if not exists idx_uploaded_files_user_category
  on public.uploaded_files(user_id, category, created_at desc);

-- 6. Upload jobs (supports cross-session visibility & account reservation locking)
create table if not exists public.upload_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  connected_account_id uuid references public.connected_google_accounts(id) on delete set null,
  filename text not null,
  file_size bigint not null,
  mime_type text not null,
  sha256 text,
  storage_target text not null default 'google_drive'
    check (storage_target in ('google_drive', 'google_photos')),
  virtual_path text not null default '/',
  status text not null default 'queued'
    check (status in ('queued', 'uploading', 'paused', 'retrying', 'completed', 'failed', 'cancelled')),
  bytes_uploaded bigint not null default 0,
  attempts integer not null default 0,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 7. Upload parts / resumable chunk checkpoints
create table if not exists public.upload_parts (
  id uuid primary key default gen_random_uuid(),
  upload_job_id uuid not null references public.upload_jobs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  part_number integer not null,
  start_byte bigint not null,
  end_byte bigint not null,
  status text not null default 'pending'
    check (status in ('pending', 'completed', 'failed')),
  created_at timestamptz not null default now(),
  unique (upload_job_id, part_number)
);

-- Upload quota reservations expire automatically if a browser disappears.
create table if not exists public.upload_reservations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  connected_account_id uuid not null references public.connected_google_accounts(id) on delete cascade,
  reserved_bytes bigint not null check (reserved_bytes >= 0),
  expires_at timestamptz not null,
  released_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists idx_upload_reservations_expiry
  on public.upload_reservations(expires_at)
  where released_at is null;

-- ============================================================================
-- OAuth CSRF state nonce table (SERVERLESS SERVICE_ROLE ONLY)
-- ============================================================================
create table if not exists public.oauth_states (
  state text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  code_verifier text not null,
  include_photos_scope boolean not null default false,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

-- ============================================================================
-- Row Level Security (RLS)
-- ============================================================================
alter table public.application_settings enable row level security;
alter table public.connected_google_accounts enable row level security;
alter table public.google_account_tokens enable row level security;
alter table public.storage_accounts enable row level security;
alter table public.uploaded_files enable row level security;
alter table public.upload_jobs enable row level security;
alter table public.upload_parts enable row level security;
alter table public.upload_reservations enable row level security;
alter table public.oauth_states enable row level security;

-- application_settings
create policy "Users manage own settings"
  on public.application_settings for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- connected_google_accounts (read/update priority/delete; inserts happen via serverless)
create policy "Users read own Google accounts"
  on public.connected_google_accounts for select
  using (auth.uid() = user_id);

create policy "Users update own Google account order"
  on public.connected_google_accounts for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "Users delete own Google accounts"
  on public.connected_google_accounts for delete
  using (auth.uid() = user_id);

-- storage_accounts (read-only from client; refreshed by serverless)
create policy "Users read own storage quotas"
  on public.storage_accounts for select
  using (auth.uid() = user_id);

-- uploaded_files
create policy "Users manage own file metadata"
  on public.uploaded_files for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- upload_jobs
create policy "Users manage own upload jobs"
  on public.upload_jobs for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- upload_parts
create policy "Users manage own upload parts"
  on public.upload_parts for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- NOTE: google_account_tokens and oauth_states intentionally have ZERO policies
-- for anon/authenticated roles. Only the Edge Functions service_role key can
-- access them.

-- Atomic quota reservations avoid over-allocation and can be released exactly once.
create or replace function public.expire_upload_reservations()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_reservation record;
  v_expired integer := 0;
begin
  for v_reservation in
    select id, connected_account_id, user_id, reserved_bytes
      from public.upload_reservations
      where released_at is null and expires_at <= now()
      for update skip locked
  loop
    update public.upload_reservations
      set released_at = now()
      where id = v_reservation.id;
    update public.storage_accounts
      set reserved_bytes = greatest(0, reserved_bytes - v_reservation.reserved_bytes)
      where connected_account_id = v_reservation.connected_account_id
        and user_id = v_reservation.user_id;
    v_expired := v_expired + 1;
  end loop;
  return v_expired;
end;
$$;

create or replace function public.reserve_storage_bytes(
  p_account_id uuid,
  p_user_id uuid,
  p_bytes bigint
) returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_available bigint;
  v_reserved bigint;
  v_reservation_id uuid;
begin
  perform public.expire_upload_reservations();

  select available_bytes, reserved_bytes
    into v_available, v_reserved
    from public.storage_accounts
    where connected_account_id = p_account_id
      and user_id = p_user_id
    for update;

  if not found then
    return null;
  end if;

  if (v_available - v_reserved) < p_bytes then
    return null;
  end if;

  insert into public.upload_reservations (
    user_id, connected_account_id, reserved_bytes, expires_at
  ) values (
    p_user_id, p_account_id, p_bytes, now() + interval '7 days'
  ) returning id into v_reservation_id;

  update public.storage_accounts
    set reserved_bytes = reserved_bytes + p_bytes
    where connected_account_id = p_account_id
      and user_id = p_user_id;

  return v_reservation_id;
end;
$$;

create or replace function public.release_storage_reservation(
  p_reservation_id uuid,
  p_user_id uuid
) returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_reservation public.upload_reservations%rowtype;
begin
  select * into v_reservation
    from public.upload_reservations
    where id = p_reservation_id and user_id = p_user_id
    for update;

  if not found or v_reservation.released_at is not null then
    return false;
  end if;

  update public.upload_reservations
    set released_at = now()
    where id = p_reservation_id;

  update public.storage_accounts
    set reserved_bytes = greatest(0, reserved_bytes - v_reservation.reserved_bytes)
    where connected_account_id = v_reservation.connected_account_id
      and user_id = p_user_id;

  return true;
end;
$$;

revoke all on function public.expire_upload_reservations() from public, anon, authenticated;
revoke all on function public.reserve_storage_bytes(uuid, uuid, bigint) from public, anon, authenticated;
revoke all on function public.release_storage_reservation(uuid, uuid) from public, anon, authenticated;
grant execute on function public.expire_upload_reservations() to service_role;
grant execute on function public.reserve_storage_bytes(uuid, uuid, bigint) to service_role;
grant execute on function public.release_storage_reservation(uuid, uuid) to service_role;
