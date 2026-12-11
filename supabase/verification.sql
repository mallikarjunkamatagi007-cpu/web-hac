create table if not exists public.verification_admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);

alter table public.verification_admins enable row level security;

drop policy if exists "Verification admins can read their own role"
  on public.verification_admins;

create policy "Verification admins can read their own role"
  on public.verification_admins
  for select
  to authenticated
  using (user_id = auth.uid());

grant select on public.verification_admins to authenticated;

create table if not exists public.verification_policy (
  singleton boolean primary key default true check (singleton),
  required_after timestamptz not null default now()
);

insert into public.verification_policy (singleton)
values (true)
on conflict (singleton) do nothing;

revoke all on public.verification_policy from anon, authenticated;

create or replace function public.account_requires_verification()
returns boolean
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  required boolean;
begin
  select u.created_at >= p.required_after
  into required
  from auth.users u
  join public.verification_policy p on p.singleton
  where u.id = auth.uid();

  return coalesce(required, true);
end;
$$;

revoke all on function public.account_requires_verification() from public, anon;
grant execute on function public.account_requires_verification() to authenticated;

create table if not exists public.verification_requests (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  method text not null check (method in ('webcam', 'document')),
  evidence_path text not null unique,
  status text not null default 'pending' check (status in ('pending', 'verified', 'rejected')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  delete_after timestamptz
);

create index if not exists verification_requests_user_created_idx
  on public.verification_requests (user_id, created_at desc);

create unique index if not exists verification_requests_one_pending_per_user
  on public.verification_requests (user_id)
  where status = 'pending';

alter table public.verification_requests enable row level security;

drop policy if exists "Users and reviewers can read verification requests"
  on public.verification_requests;

create policy "Users and reviewers can read verification requests"
  on public.verification_requests
  for select
  to authenticated
  using (
    user_id = auth.uid()
    or exists (
      select 1
      from public.verification_admins
      where user_id = auth.uid()
    )
  );

drop policy if exists "Users can submit pending verification requests"
  on public.verification_requests;

create policy "Users can submit pending verification requests"
  on public.verification_requests
  for insert
  to authenticated
  with check (
    user_id = auth.uid()
    and status = 'pending'
    and reviewed_at is null
    and delete_after is null
    and evidence_path like auth.uid()::text || '/%'
  );

drop policy if exists "Designated reviewers can decide verification requests"
  on public.verification_requests;

create policy "Designated reviewers can decide verification requests"
  on public.verification_requests
  for update
  to authenticated
  using (
    exists (
      select 1
      from public.verification_admins
      where user_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1
      from public.verification_admins
      where user_id = auth.uid()
    )
    and status in ('pending', 'verified', 'rejected')
  );

grant select, insert, update on public.verification_requests to authenticated;

create or replace function public.set_verification_retention()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if old.status = 'pending' and new.status in ('verified', 'rejected') then
    new.reviewed_at := now();
    new.delete_after := now() + interval '30 days';
  end if;
  return new;
end;
$$;

drop trigger if exists set_verification_retention
  on public.verification_requests;

create trigger set_verification_retention
  before update of status on public.verification_requests
  for each row
  execute function public.set_verification_retention();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'verification-evidence',
  'verification-evidence',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
on conflict (id) do update
set public = false,
    file_size_limit = 10485760,
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

drop policy if exists "Users can upload evidence to their own folder"
  on storage.objects;

create policy "Users can upload evidence to their own folder"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'verification-evidence'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Designated reviewers can read evidence"
  on storage.objects;

create policy "Designated reviewers can read evidence"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'verification-evidence'
    and exists (
      select 1
      from public.verification_admins
      where user_id = auth.uid()
    )
  );

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'post-photos',
  'post-photos',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set public = true,
    file_size_limit = 5242880,
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

drop policy if exists "Users can upload photos to their own post folder"
  on storage.objects;

create policy "Users can upload photos to their own post folder"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'post-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Users can delete their own post photos"
  on storage.objects;

create policy "Users can delete their own post photos"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'post-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

alter table public.posts
  add column if not exists user_id uuid references auth.users(id) on delete set null;

alter table public.posts
  add column if not exists photo_path text,
  add column if not exists human_attested boolean not null default false;

create or replace function public.require_verified_post_author()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or (
    public.account_requires_verification()
    and not exists (
      select 1
      from public.verification_requests
      where user_id = auth.uid()
        and status = 'verified'
    )
  ) then
    raise exception 'A verified account is required to publish posts'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists require_verified_author_on_post_insert
  on public.posts;

create trigger require_verified_author_on_post_insert
  before insert on public.posts
  for each row
  execute function public.require_verified_post_author();

drop trigger if exists require_verified_author_on_post_edit
  on public.posts;

create trigger require_verified_author_on_post_edit
  before update of content, photo_path, human_attested on public.posts
  for each row
  when (
    old.content is distinct from new.content
    or old.photo_path is distinct from new.photo_path
    or old.human_attested is distinct from new.human_attested
  )
  execute function public.require_verified_post_author();
