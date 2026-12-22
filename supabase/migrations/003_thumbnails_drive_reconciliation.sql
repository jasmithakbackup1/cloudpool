alter table public.uploaded_files
  add column if not exists drive_parent_id text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('cloudpool-thumbnails', 'cloudpool-thumbnails', false, 30720, array['image/webp'])
on conflict (id) do update
set public = false,
    file_size_limit = 30720,
    allowed_mime_types = array['image/webp'];

drop policy if exists "Users read own CloudPool thumbnails" on storage.objects;
create policy "Users read own CloudPool thumbnails"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'cloudpool-thumbnails'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Users upload own CloudPool thumbnails" on storage.objects;
create policy "Users upload own CloudPool thumbnails"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'cloudpool-thumbnails'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Users update own CloudPool thumbnails" on storage.objects;
create policy "Users update own CloudPool thumbnails"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'cloudpool-thumbnails'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'cloudpool-thumbnails'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Users delete own CloudPool thumbnails" on storage.objects;
create policy "Users delete own CloudPool thumbnails"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'cloudpool-thumbnails'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
