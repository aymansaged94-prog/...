-- StudySync — Row Level Security + private Storage policies
-- Run this file AFTER schema.sql in Supabase Dashboard → SQL Editor.
-- Result: every user can read/write ONLY their own rows and files in their own folder.

alter table public.users enable row level security;
alter table public.subjects enable row level security;
alter table public.lessons enable row level security;
alter table public.images enable row level security;
alter table public.devices enable row level security;
alter table public.pairing_codes enable row level security;

-- Helper for storage folder checks
-- Uploaded object path format: <user_id>/<YYYY>/<MM>/<image_id>.<ext>
create or replace function public.is_owner_of_storage_path(path text)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null
    and (storage.foldername(path))[1] = auth.uid()::text;
$$;

-- ---------- Public tables: strict per-user policies ----------
drop policy if exists "users_select_own" on public.users;
create policy "users_select_own" on public.users
  for select to authenticated using (id = auth.uid());

drop policy if exists "users_insert_own" on public.users;
create policy "users_insert_own" on public.users
  for insert to authenticated with check (id = auth.uid());

-- subjects
drop policy if exists "subjects_select_own" on public.subjects;
create policy "subjects_select_own" on public.subjects for select to authenticated
  using (user_id = auth.uid());
drop policy if exists "subjects_insert_own" on public.subjects;
create policy "subjects_insert_own" on public.subjects for insert to authenticated
  with check (user_id = auth.uid());
drop policy if exists "subjects_update_own" on public.subjects;
create policy "subjects_update_own" on public.subjects for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "subjects_delete_own" on public.subjects;
create policy "subjects_delete_own" on public.subjects for delete to authenticated
  using (user_id = auth.uid());

-- lessons
drop policy if exists "lessons_select_own" on public.lessons;
create policy "lessons_select_own" on public.lessons for select to authenticated
  using (user_id = auth.uid());
drop policy if exists "lessons_insert_own" on public.lessons;
create policy "lessons_insert_own" on public.lessons for insert to authenticated
  with check (user_id = auth.uid());
drop policy if exists "lessons_update_own" on public.lessons;
create policy "lessons_update_own" on public.lessons for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "lessons_delete_own" on public.lessons;
create policy "lessons_delete_own" on public.lessons for delete to authenticated
  using (user_id = auth.uid());

-- images
drop policy if exists "images_select_own" on public.images;
create policy "images_select_own" on public.images for select to authenticated
  using (user_id = auth.uid());
drop policy if exists "images_insert_own" on public.images;
create policy "images_insert_own" on public.images for insert to authenticated
  with check (user_id = auth.uid());
drop policy if exists "images_update_own" on public.images;
create policy "images_update_own" on public.images for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "images_delete_own" on public.images;
create policy "images_delete_own" on public.images for delete to authenticated
  using (user_id = auth.uid());

-- devices
drop policy if exists "devices_select_own" on public.devices;
create policy "devices_select_own" on public.devices for select to authenticated
  using (user_id = auth.uid());
drop policy if exists "devices_insert_own" on public.devices;
create policy "devices_insert_own" on public.devices for insert to authenticated
  with check (user_id = auth.uid());
drop policy if exists "devices_update_own" on public.devices;
create policy "devices_update_own" on public.devices for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "devices_delete_own" on public.devices;
create policy "devices_delete_own" on public.devices for delete to authenticated
  using (user_id = auth.uid());

-- pairing_codes: users can create and view/delete only their own codes.
-- Redemption goes through the SECURITY DEFINER function below.
drop policy if exists "pairing_select_own" on public.pairing_codes;
create policy "pairing_select_own" on public.pairing_codes for select to authenticated
  using (user_id = auth.uid());
drop policy if exists "pairing_insert_own" on public.pairing_codes;
create policy "pairing_insert_own" on public.pairing_codes for insert to authenticated
  with check (user_id = auth.uid() and expires_at > now());
drop policy if exists "pairing_delete_own" on public.pairing_codes;
create policy "pairing_delete_own" on public.pairing_codes for delete to authenticated
  using (user_id = auth.uid());

-- ---------- Private Storage: object-level ownership ----------
drop policy if exists "whiteboard_select_own" on storage.objects;
create policy "whiteboard_select_own" on storage.objects for select to authenticated
  using (bucket_id = 'whiteboard-photos' and public.is_owner_of_storage_path(name));

drop policy if exists "whiteboard_insert_own" on storage.objects;
create policy "whiteboard_insert_own" on storage.objects for insert to authenticated
  with check (bucket_id = 'whiteboard-photos' and public.is_owner_of_storage_path(name));

drop policy if exists "whiteboard_update_own" on storage.objects;
create policy "whiteboard_update_own" on storage.objects for update to authenticated
  using (bucket_id = 'whiteboard-photos' and public.is_owner_of_storage_path(name))
  with check (bucket_id = 'whiteboard-photos' and public.is_owner_of_storage_path(name));

drop policy if exists "whiteboard_delete_own" on storage.objects;
create policy "whiteboard_delete_own" on storage.objects for delete to authenticated
  using (bucket_id = 'whiteboard-photos' and public.is_owner_of_storage_path(name));

-- ---------- Atomic, same-account pairing code redemption ----------
create or replace function public.redeem_pairing_code(
  p_code text,
  p_device_name text,
  p_device_type text,
  p_client_id text
)
returns setof public.devices
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.pairing_codes%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  select * into v_row
  from public.pairing_codes
  where code = upper(trim(p_code))
    and used_at is null
    and expires_at > now()
  for update skip locked;

  if not found then
    raise exception 'Invalid or expired pairing code';
  end if;

  if v_row.user_id <> auth.uid() then
    raise exception 'Pairing code does not belong to this account';
  end if;

  update public.pairing_codes set used_at = now() where code = v_row.code;

  return query
  insert into public.devices (id, user_id, device_name, device_type, last_seen)
  values (p_client_id, auth.uid(), left(coalesce(nullif(trim(p_device_name), ''), 'My Device'), 60),
          case when p_device_type = 'tablet' then 'tablet' else 'phone' end, now())
  on conflict (id) do update
    set user_id = excluded.user_id,
        device_name = excluded.device_name,
        device_type = excluded.device_type,
        last_seen = now()
  where public.devices.user_id = auth.uid()
  returning *;

  if not found then
    raise exception 'This device identifier is already linked to another account';
  end if;
end;
$$;

revoke all on function public.redeem_pairing_code(text, text, text, text) from public;
grant execute on function public.redeem_pairing_code(text, text, text, text) to authenticated;
