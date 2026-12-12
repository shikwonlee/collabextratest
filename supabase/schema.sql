-- Run this in your Supabase SQL Editor to persist VOD video card view counts globally.
-- (Live page realtime viewer counts work automatically via Supabase Realtime Presence.)

create table if not exists public.video_views (
  video_id text primary key,
  views bigint not null default 0,
  updated_at timestamptz not null default now()
);

alter table public.video_views enable row level security;

drop policy if exists "Allow public read on video_views" on public.video_views;
create policy "Allow public read on video_views"
  on public.video_views for select
  to anon, authenticated
  using (true);

drop policy if exists "Allow public insert on video_views" on public.video_views;
create policy "Allow public insert on video_views"
  on public.video_views for insert
  to anon, authenticated
  with check (true);

drop policy if exists "Allow public update on video_views" on public.video_views;
create policy "Allow public update on video_views"
  on public.video_views for update
  to anon, authenticated
  using (true)
  with check (true);

create or replace function public.increment_video_view(p_video_id text)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  new_views bigint;
begin
  insert into public.video_views (video_id, views, updated_at)
  values (p_video_id, 1, now())
  on conflict (video_id)
  do update set
    views = public.video_views.views + 1,
    updated_at = now()
  returning views into new_views;

  return new_views;
end;
$$;

grant execute on function public.increment_video_view(text) to anon, authenticated;

do $$
begin
  alter publication supabase_realtime add table public.video_views;
exception
  when duplicate_object then null;
end;
$$;
