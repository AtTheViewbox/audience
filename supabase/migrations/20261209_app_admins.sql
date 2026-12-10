-- App admins can read every study (and the series those studies use).
-- Writes stay with the study owner. Membership is assigned in the database,
-- not in user-editable JWT metadata.

create table public.app_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.app_admins enable row level security;

create policy "Users read their own admin row"
  on public.app_admins
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

grant select on public.app_admins to authenticated;
revoke all on public.app_admins from anon;

create or replace function public.is_app_admin()
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (
    select 1
    from public.app_admins
    where user_id = (select auth.uid())
  );
$$;

revoke all on function public.is_app_admin() from public;
grant execute on function public.is_app_admin() to authenticated;

create policy "Admins can view all studies"
  on public.studies
  for select
  to authenticated
  using ((select public.is_app_admin()));

create policy "Admins can view all series"
  on public.dicom_series
  for select
  to authenticated
  using ((select public.is_app_admin()));

insert into public.app_admins (user_id)
select id
from auth.users
where lower(email) = 'mkf55412@creighton.edu'
on conflict (user_id) do nothing;
