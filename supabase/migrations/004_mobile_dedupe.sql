-- Cross-device idempotency claims for camera-roll sync.
-- Claims prevent two workers from uploading the same file at the same time.
alter table public.application_settings
  add column if not exists max_usage_percent integer not null default 98
  check (max_usage_percent between 50 and 99);

-- Enforce the storage reserve and usage ceiling atomically, not just in clients.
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
  v_total bigint;
  v_used bigint;
  v_reserve bigint;
  v_max_percent integer;
  v_reservation_id uuid;
begin
  if p_bytes < 0 then
    return null;
  end if;

  perform public.expire_upload_reservations();

  select available_bytes, reserved_bytes, total_bytes, used_bytes
    into v_available, v_reserved, v_total, v_used
    from public.storage_accounts
    where connected_account_id = p_account_id
      and user_id = p_user_id
    for update;

  if not found then
    return null;
  end if;

  select coalesce(reserve_buffer_bytes, 524288000),
         coalesce(max_usage_percent, 98)
    into v_reserve, v_max_percent
    from public.application_settings
    where user_id = p_user_id;
  if not found then
    v_reserve := 524288000;
    v_max_percent := 98;
  end if;

  if (v_available - v_reserved) < (p_bytes + v_reserve)
     or v_total <= 0
     or (v_used + v_reserved + p_bytes)::numeric / v_total > v_max_percent::numeric / 100 then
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

create table if not exists public.upload_dedupe_claims (
  user_id uuid not null references auth.users(id) on delete cascade,
  sha256 text not null,
  file_size bigint not null check (file_size >= 0),
  claim_token uuid not null default gen_random_uuid(),
  uploaded_file_id uuid references public.uploaded_files(id) on delete set null,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (user_id, sha256, file_size)
);

alter table public.upload_dedupe_claims enable row level security;

-- Only service-role functions claim fingerprints. Authenticated browser/mobile clients
-- cannot read or mutate these records directly.

create or replace function public.claim_upload_fingerprint(
  p_user_id uuid,
  p_sha256 text,
  p_file_size bigint
)
returns table (outcome text, claim_token uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token uuid;
begin
  if exists (
    select 1 from public.uploaded_files f
    where f.user_id = p_user_id
      and f.sha256 = p_sha256
      and f.file_size = p_file_size
      and f.upload_status = 'completed'
  ) then
    return query select 'duplicate'::text, null::uuid;
    return;
  end if;

  insert into public.upload_dedupe_claims as claims (
    user_id, sha256, file_size, claim_token, expires_at
  ) values (
    p_user_id, p_sha256, p_file_size, gen_random_uuid(), now() + interval '30 days'
  )
  on conflict (user_id, sha256, file_size) do update
    set claim_token = excluded.claim_token,
        expires_at = excluded.expires_at,
        created_at = now()
    where claims.uploaded_file_id is null
      and claims.expires_at is not null
      and claims.expires_at <= now()
  returning claims.claim_token into v_token;

  if v_token is not null then
    return query select 'claimed'::text, v_token;
    return;
  end if;

  select claims.claim_token into v_token
  from public.upload_dedupe_claims claims
  where claims.user_id = p_user_id
    and claims.sha256 = p_sha256
    and claims.file_size = p_file_size;

  if exists (
    select 1 from public.upload_dedupe_claims claims
    where claims.user_id = p_user_id
      and claims.sha256 = p_sha256
      and claims.file_size = p_file_size
      and claims.uploaded_file_id is not null
  ) then
    return query select 'duplicate'::text, null::uuid;
  else
    return query select 'busy'::text, v_token;
  end if;
end;
$$;

revoke all on function public.claim_upload_fingerprint(uuid, text, bigint) from public, anon, authenticated;
grant execute on function public.claim_upload_fingerprint(uuid, text, bigint) to service_role;
