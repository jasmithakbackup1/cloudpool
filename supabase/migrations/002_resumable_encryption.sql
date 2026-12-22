alter table public.uploaded_files
  add column if not exists encrypted boolean not null default false,
  add column if not exists encryption_salt text,
  add column if not exists encryption_nonce_prefix text;

create index if not exists idx_uploaded_files_google_file
  on public.uploaded_files(user_id, connected_account_id, google_file_id);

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
alter table public.upload_reservations enable row level security;

update public.storage_accounts as accounts
  set reserved_bytes = coalesce((
    select sum(reservations.reserved_bytes)
      from public.upload_reservations as reservations
      where reservations.connected_account_id = accounts.connected_account_id
        and reservations.user_id = accounts.user_id
        and reservations.released_at is null
        and reservations.expires_at > now()
  ), 0);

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

drop function if exists public.reserve_storage_bytes(uuid, uuid, bigint);
drop function if exists public.release_storage_bytes(uuid, uuid, bigint);
create function public.reserve_storage_bytes(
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
  if p_bytes < 0 then
    return null;
  end if;

  perform public.expire_upload_reservations();

  select available_bytes, reserved_bytes
    into v_available, v_reserved
    from public.storage_accounts
    where connected_account_id = p_account_id
      and user_id = p_user_id
    for update;

  if not found or (v_available - v_reserved) < p_bytes then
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
