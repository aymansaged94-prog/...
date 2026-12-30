-- StudySync — PostgreSQL schema for Supabase
-- Run this file FIRST in Supabase Dashboard → SQL Editor → New query → Run.
-- All tables are private by default; apply security-policies.sql right after.

create extension if not exists pgcrypto;

-- 1. User profile mirror (auth.users is managed by Supabase Auth)
create table if not exists public.users (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  created_at timestamptz not null default now()
);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.users (id, email) values (new.id, new.email)
  on conflict (id) do update set email = excluded.email;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 2. Subjects
create table if not exists public.subjects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  color text not null default '#3f51c8',
  icon text not null default 'subjects',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, name)
);

-- 3. Lessons
create table if not exists public.lessons (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subject_id uuid references public.subjects(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 160),
  teacher text not null default '',
  notes text not null default '',
  lesson_date date,
  lesson_time time,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 4. Whiteboard images (metadata only; original bytes live in private Storage)
create table if not exists public.images (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  lesson_id uuid references public.lessons(id) on delete cascade,
  subject_id uuid references public.subjects(id) on delete set null,
  storage_path text not null unique,
  original_filename text not null,
  title text not null default '',
  mime_type text not null,
  file_size bigint not null default 0 check (file_size > 0 and file_size <= 52428800),
  ocr_text text not null default '',
  favorite boolean not null default false,
  device_id text,
  created_at timestamptz not null default now(),
  uploaded_at timestamptz not null default now()
);

-- 5. Linked devices
create table if not exists public.devices (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  device_name text not null check (char_length(device_name) between 1 and 60),
  device_type text not null default 'phone' check (device_type in ('phone', 'tablet')),
  last_seen timestamptz not null default now(),
  created_at timestamptz not null default now()
);

-- 6. Short-lived pairing codes (10 minutes, single use)
create table if not exists public.pairing_codes (
  code text primary key check (code ~ '^[A-Z0-9]{6}$'),
  user_id uuid not null references auth.users(id) on delete cascade,
  device_type text not null default 'phone' check (device_type in ('phone', 'tablet')),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

-- Indexes for fast phone/tablet queries
create index if not exists idx_subjects_user on public.subjects(user_id);
create index if not exists idx_lessons_user_subject on public.lessons(user_id, subject_id);
create index if not exists idx_images_user_created on public.images(user_id, created_at desc);
create index if not exists idx_images_user_lesson on public.images(user_id, lesson_id);
create index if not exists idx_images_user_subject on public.images(user_id, subject_id);
create index if not exists idx_devices_user on public.devices(user_id, last_seen desc);
create index if not exists idx_pairing_codes_user on public.pairing_codes(user_id, created_at desc);

-- updated_at maintenance
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_subjects_updated on public.subjects;
create trigger trg_subjects_updated before update on public.subjects
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_lessons_updated on public.lessons;
create trigger trg_lessons_updated before update on public.lessons
  for each row execute function public.touch_updated_at();

-- 7. PRIVATE storage bucket (public = false).
-- Supabase Free: 1 GB total, 50 MB max per file.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'whiteboard-photos',
  'whiteboard-photos',
  false,
  52428800,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/bmp', 'image/avif']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Delete expired pairing codes older than 1 day (optional maintenance)
create or replace function public.cleanup_expired_pairing_codes()
returns void language sql security definer set search_path = public as $$
  delete from public.pairing_codes where expires_at < now() - interval '1 day';
$$;
